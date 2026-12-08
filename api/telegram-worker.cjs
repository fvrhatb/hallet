const { randomBytes } = require('node:crypto');
const { DateTime } = require('luxon');
const { transaction } = require('./common.cjs');
const { unbannedAccount } = require('./account-bans.cjs');
const { fullAdminGrant } = require('./admin-grants.cjs');
const { nextLocalDay, readWorkHours, startOfLocalDay, workHoursFor } = require('./working-hours.cjs');

const eventMasks = { booking: 1, reminder: 2, opening: 4, closing: 8 };
const windowMillis = 15 * 60_000;
const leadMillis = 60 * 60_000;
const attemptLimit = 4;
const validScope = /^[a-z0-9][a-z0-9-]{0,31}$/;
const activeAppointment = `a.status IN ('pending','confirmed')`;
const fullAccess = `(aud.audience='owner' AND (m.role='owner' OR (m.role='staff' AND g.membership_id IS NOT NULL AND ${fullAdminGrant})))`;
const ownBranch = `(aud.audience='staff' AND m.role='staff' AND brs.resource_id IS NOT NULL)`;

const branchJoins = `JOIN businesses b ON b.id=p.business_id AND b.is_active
  JOIN branches br ON br.business_id=b.id AND br.is_active
  LEFT JOIN telegram_platform_preferences tp ON tp.environment_scope=p.environment_scope`;
const recipientJoins = `JOIN telegram_links l ON l.environment_scope=p.environment_scope AND l.business_id=p.business_id
  JOIN telegram_link_audiences aud ON aud.environment_scope=l.environment_scope AND aud.business_id=l.business_id AND aud.membership_id=l.membership_id
  JOIN memberships m ON m.business_id=l.business_id AND m.id=l.membership_id AND m.is_active
  LEFT JOIN business_admin_grants g ON g.business_id=m.business_id AND g.membership_id=m.id
  LEFT JOIN resources r ON r.business_id=m.business_id AND r.membership_id=m.id AND r.is_active AND r.kind='staff'
  LEFT JOIN branch_resources brs ON brs.business_id=r.business_id AND brs.resource_id=r.id AND brs.branch_id=br.id AND brs.is_active`;
const appointmentJoin = `JOIN appointments a ON a.business_id=br.business_id AND a.branch_id=br.id`;
const originJoin = `LEFT JOIN telegram_appointment_scope origin ON origin.business_id=a.business_id
  AND origin.branch_id=a.branch_id AND origin.appointment_id=a.id`;
const matchesOrigin = `(origin.environment_scope=? OR (origin.appointment_id IS NULL AND ?='production'))`;

function assignedTo(resource, item) {
  return `EXISTS (SELECT 1 FROM appointment_item_resources ar WHERE ar.business_id=a.business_id AND ar.branch_id=a.branch_id
    AND ar.appointment_id=a.id AND ar.resource_id=${resource}${item ? ` AND ar.item_id=${item}` : ''})`;
}

function enabledMask(mask) {
  return `p.enabled AND (p.event_mask & COALESCE(tp.event_mask,15) & ${mask})<>0`;
}

function availableToRecipient(due) {
  return `p.enabled_at_utc<=${due} AND l.linked_at_utc<=${due}`;
}

function existingDeliveryJoin(eventKey) {
  return `LEFT JOIN telegram_deliveries previous ON previous.environment_scope=p.environment_scope
    AND previous.event_key=${eventKey} AND previous.membership_id=l.membership_id`;
}

const queueDelivery = `INSERT INTO telegram_deliveries
  (environment_scope,event_key,business_id,branch_id,membership_id,status,available_at_utc,expires_at_utc,created_at_utc)`;
const deduplicate = `ON DUPLICATE KEY UPDATE event_key=VALUES(event_key)`;

async function queueAppointments(conn, scope, now) {
  const bookingKey = `CONCAT('booking:',a.id)`;
  const recent = new Date(+now - windowMillis);
  await conn.query(`${queueDelivery}
    SELECT p.environment_scope,${bookingKey},p.business_id,br.id,l.membership_id,'pending',e.occurred_at_utc,
      LEAST(DATE_ADD(e.occurred_at_utc,INTERVAL 15 MINUTE),a.starts_at_utc),?
    FROM telegram_appointment_scope origin
    JOIN telegram_business_preferences p ON p.environment_scope=origin.environment_scope AND p.business_id=origin.business_id
    ${branchJoins}
    JOIN appointments a ON a.business_id=origin.business_id AND a.branch_id=origin.branch_id AND a.id=origin.appointment_id AND a.branch_id=br.id
    JOIN appointment_events e ON e.business_id=a.business_id AND e.branch_id=a.branch_id AND e.appointment_id=a.id
      AND e.appointment_version=1 AND e.event_type='created'
    ${recipientJoins} ${existingDeliveryJoin(bookingKey)}
    WHERE origin.environment_scope=? AND origin.created_at_utc>? AND origin.created_at_utc<=?
      AND e.occurred_at_utc>? AND e.occurred_at_utc<=? AND a.starts_at_utc>?
      AND ${activeAppointment} AND ${enabledMask(eventMasks.booking)} AND ${availableToRecipient('e.occurred_at_utc')}
      AND (${fullAccess} OR (${ownBranch} AND ${assignedTo('r.id')})) AND previous.event_key IS NULL
    ${deduplicate}`, [now, scope, recent, now, recent, now, now]);

  const reminderKey = `CONCAT('reminder:',a.id,':',a.version)`;
  const reminderDue = `DATE_SUB(a.starts_at_utc,INTERVAL 60 MINUTE)`;
  await conn.query(`${queueDelivery}
    SELECT p.environment_scope,${reminderKey},p.business_id,br.id,l.membership_id,'pending',${reminderDue},
      DATE_SUB(a.starts_at_utc,INTERVAL 45 MINUTE),?
    FROM telegram_business_preferences p ${branchJoins} ${appointmentJoin} ${originJoin}
    ${recipientJoins} ${existingDeliveryJoin(reminderKey)}
    WHERE p.environment_scope=? AND ${matchesOrigin} AND a.starts_at_utc>? AND a.starts_at_utc<=?
      AND a.status='confirmed' AND a.created_at_utc<=${reminderDue} AND ${enabledMask(eventMasks.reminder)}
      AND ${availableToRecipient(reminderDue)} AND (${fullAccess} OR (${ownBranch} AND ${assignedTo('r.id')}))
      AND previous.event_key IS NULL ${deduplicate}`,
    [now, scope, scope, scope, new Date(+now + leadMillis - windowMillis), new Date(+now + leadMillis)]);
}

function daySummary(hours, day) {
  const { intervals } = workHoursFor(hours, null, day);
  if (!intervals.length) return null;
  const opening = Math.min(...intervals.map(([start]) => start));
  const closing = Math.max(...intervals.map(([, end]) => end));
  return { opening, closing, starts: day.toJSDate(), ends: nextLocalDay(day).toJSDate() };
}

async function queueSummaries(conn, scope, now) {
  const branches = await conn.query(`SELECT br.business_id,br.id branch_id,COALESCE(br.time_zone,b.time_zone) time_zone,
    p.event_mask & COALESCE(tp.event_mask,15) event_mask FROM telegram_business_preferences p ${branchJoins}
    WHERE p.environment_scope=? AND ${enabledMask(eventMasks.opening | eventMasks.closing)}
    AND EXISTS (SELECT 1 FROM telegram_links l JOIN memberships m
      ON m.business_id=l.business_id AND m.id=l.membership_id AND m.is_active
      WHERE l.environment_scope=p.environment_scope AND l.business_id=p.business_id)`, [scope]);
  for (const branch of branches) {
    const local = DateTime.fromJSDate(now, { zone: branch.time_zone });
    if (!local.isValid) continue;
    const first = startOfLocalDay(local.minus({ milliseconds: windowMillis }));
    const last = local.toISODate();
    const branchScope = [branch.business_id, branch.branch_id];
    const hours = await readWorkHours(conn, branchScope, [first.toISODate(), last]);
    for (let day = first; day.toISODate() <= last; day = nextLocalDay(day)) {
      const summary = daySummary(hours, day);
      if (!summary) continue;
      for (const kind of ['opening', 'closing']) {
        const scheduled = summary[kind];
        if (!(Number(branch.event_mask) & eventMasks[kind]) || scheduled > +now || scheduled <= +now - windowMillis) continue;
        const key = `${kind}:${branch.branch_id}:${day.toISODate()}`;
        const due = new Date(scheduled);
        await conn.query(`${queueDelivery}
          SELECT p.environment_scope,?,p.business_id,br.id,l.membership_id,'pending',?,?,?
          FROM telegram_business_preferences p ${branchJoins} ${recipientJoins} ${existingDeliveryJoin('?')}
          WHERE p.environment_scope=? AND p.business_id=? AND br.id=? AND ${enabledMask(eventMasks[kind])}
            AND p.enabled_at_utc<=? AND l.linked_at_utc<=? AND (${fullAccess} OR ${ownBranch})
            AND previous.event_key IS NULL ${deduplicate}`,
        [key, due, new Date(scheduled + windowMillis), now, key, scope, ...branchScope, due, due]);
      }
    }
  }
}

function jobId(scope, job) {
  return [scope, job.event_key, job.membership_id];
}

async function claim(conn, scope, now) {
  return transaction(conn, async () => {
    const [job] = await conn.query(`SELECT event_key,business_id,branch_id,membership_id FROM telegram_deliveries
      WHERE environment_scope=? AND status='pending' AND available_at_utc<=? AND expires_at_utc>?
      ORDER BY available_at_utc,event_key,membership_id LIMIT 1 FOR UPDATE SKIP LOCKED`, [scope, now, now]);
    if (!job) return null;
    job.token = randomBytes(16);
    await conn.query(`UPDATE telegram_deliveries SET status='processing',attempts=attempts+1,lease_token=?,lease_until_utc=?
      WHERE environment_scope=? AND event_key=? AND membership_id=?`, [job.token, new Date(+now + 120_000), ...jobId(scope, job)]);
    return job;
  });
}

async function finish(conn, scope, job, now, status, code = null, next = null) {
  await conn.query(`UPDATE telegram_deliveries SET status=?,last_error_code=?,available_at_utc=COALESCE(?,available_at_utc),
    sent_at_utc=?,lease_token=NULL,lease_until_utc=NULL
    WHERE environment_scope=? AND event_key=? AND membership_id=? AND lease_token=? AND status='processing'`,
  [status, code, next, status === 'sent' ? now : null, ...jobId(scope, job), job.token]);
  return status;
}

async function readRecipient(conn, scope, job, kind, due, appointmentId) {
  const appointment = appointmentId !== undefined;
  const service = `,c.display_name customer_name,a.starts_at_utc appointment_start,
    (SELECT i.service_name FROM appointment_items i WHERE i.business_id=a.business_id AND i.branch_id=a.branch_id
      AND i.appointment_id=a.id AND (${fullAccess} OR ${assignedTo('r.id', 'i.id')})
      ORDER BY i.position LIMIT 1) service_name`;
  const query = `SELECT l.chat_id,b.name business_name,br.name branch_name,COALESCE(br.time_zone,b.time_zone) time_zone,
    ${fullAccess} full_access,brs.resource_id${appointment ? service : ''}
    FROM telegram_business_preferences p ${branchJoins} ${recipientJoins}
    ${appointment ? `${appointmentJoin} ${originJoin} LEFT JOIN customers c ON c.business_id=a.business_id AND c.id=a.customer_id` : ''}
    WHERE p.environment_scope=? AND p.business_id=? AND br.id=? AND l.membership_id=?
    AND ${enabledMask(eventMasks[kind])} AND p.enabled_at_utc<=? AND l.linked_at_utc<=?
    AND ${unbannedAccount('staff', 'm.user_id', true)}
    AND (${fullAccess} OR (${ownBranch}${appointment ? ` AND ${assignedTo('r.id')}` : ''}))
    ${appointment ? `AND a.id=? AND ${matchesOrigin}` : ''} FOR UPDATE`;
  const args = [scope, job.business_id, job.branch_id, job.membership_id, due, due];
  if (appointment) args.push(appointmentId, scope, scope);
  const [recipient] = await conn.query(query, args);
  return recipient;
}

function singleLine(value) {
  return String(value ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
}

function branchLabel(recipient) {
  return `${singleLine(recipient.business_name)} · ${singleLine(recipient.branch_name)}`;
}

function appointmentMessage(kind, recipient) {
  const local = DateTime.fromJSDate(recipient.appointment_start, { zone: recipient.time_zone, locale: 'tr' });
  if (!local.isValid) return null;
  const first = singleLine(recipient.customer_name).split(' ')[0];
  const name = /^[\p{L}\p{M}][\p{L}\p{M}'’-]{0,39}$/u.test(first) ? first : null;
  const heading = kind === 'reminder'
    ? `${name ? `${name} için planlanan randevuya` : 'Bir müşterinin randevusuna'} yaklaşık 1 saat kaldı.`
    : `${name ?? 'Bir müşteri'} randevu aldı.`;
  const details = [heading, branchLabel(recipient), local.toFormat('dd LLLL yyyy, HH:mm')];
  if (recipient.service_name) details.push(singleLine(recipient.service_name));
  return details.join('\n');
}

async function summaryMessage(conn, scope, job, kind, dayKey, recipient, due) {
  const day = startOfLocalDay(DateTime.fromISO(dayKey, { zone: recipient.time_zone, locale: 'tr' }));
  if (!day.isValid) return null;
  const hours = await readWorkHours(conn, [job.business_id, job.branch_id], [dayKey, dayKey]);
  const summary = daySummary(hours, day);
  if (!summary || summary[kind] !== +due) return null;
  const opening = kind === 'opening';
  const full = Number(recipient.full_access) === 1;
  const [counts] = await conn.query(`SELECT COUNT(*) total,
    COUNT(CASE WHEN a.status='completed' THEN 1 END) completed,
    COUNT(CASE WHEN a.status='no_show' THEN 1 END) no_show,
    COUNT(CASE WHEN a.status='cancelled' THEN 1 END) cancelled
    FROM appointments a ${originJoin} WHERE a.business_id=? AND a.branch_id=?
      AND a.starts_at_utc>=? AND a.starts_at_utc<? AND ${matchesOrigin}
      ${full ? '' : `AND ${assignedTo('?')}`} ${opening ? `AND a.created_at_utc<? AND ${activeAppointment}` : ''}`,
  [job.business_id, job.branch_id, summary.starts, summary.ends, scope, scope,
    ...(full ? [] : [recipient.resource_id]), ...(opening ? [due] : [])]);
  if (opening && Number(counts.total) === 0) return null;
  const date = day.toFormat('dd LLLL yyyy');
  const prefix = full ? '' : 'Kendi randevularınız · ';
  if (opening) return `Açılış özeti · ${date}\n${branchLabel(recipient)}\n${prefix}Planlanan ${counts.total}`;
  return `Kapanış özeti · ${date}\n${branchLabel(recipient)}\n${prefix}Toplam ${counts.total}\nTamamlanan ${counts.completed} · Gelmeyen ${counts.no_show} · İptal ${counts.cancelled}`;
}

async function workClaim(conn, { scope, job, bot, isEnabled, clock }) {
  return transaction(conn, async () => {
    const [kind, keyId, suffix] = job.event_key.split(':');
    const appointmentEvent = kind === 'booking' || kind === 'reminder';
    // Match booking changes' lock order. Retain the locks through the bounded
    // provider call so a concurrent move or cancellation cannot race dispatch.
    const [business] = await conn.query('SELECT id FROM businesses WHERE id=? AND is_active FOR UPDATE', [job.business_id]);
    let appointment;
    if (business && appointmentEvent) {
      [appointment] = await conn.query(`SELECT a.version,a.status,a.starts_at_utc,
        (SELECT e.occurred_at_utc FROM appointment_events e WHERE e.business_id=a.business_id AND e.branch_id=a.branch_id
          AND e.appointment_id=a.id AND e.appointment_version=1 AND e.event_type='created') booked_at_utc
        FROM appointments a WHERE a.business_id=? AND a.branch_id=? AND a.id=? FOR UPDATE`,
      [job.business_id, job.branch_id, keyId]);
    }
    let now = clock();
    const [work] = await conn.query(`SELECT attempts,expires_at_utc FROM telegram_deliveries
      WHERE environment_scope=? AND event_key=? AND membership_id=? AND lease_token=? AND status='processing'
        AND lease_until_utc>? FOR UPDATE`, [...jobId(scope, job), job.token, now]);
    if (!work) return 'skipped';
    if (+work.expires_at_utc <= +now) return finish(conn, scope, job, now, 'cancelled', 'notification_expired');
    if (!business) return finish(conn, scope, job, now, 'cancelled', 'recipient_ineligible');

    let due;
    if (appointmentEvent) {
      if (!appointment || +appointment.starts_at_utc <= +now ||
          (kind === 'reminder' && (appointment.status !== 'confirmed' || String(appointment.version) !== suffix)) ||
          (kind === 'booking' && (!appointment.booked_at_utc || !['pending', 'confirmed'].includes(appointment.status)))) {
        return finish(conn, scope, job, now, 'cancelled', 'stale_appointment');
      }
      due = kind === 'reminder' ? new Date(+appointment.starts_at_utc - leadMillis) : appointment.booked_at_utc;
      if (+due > +now || +due <= +now - windowMillis) return finish(conn, scope, job, now, 'cancelled', 'stale_appointment');
    } else {
      if (!['opening', 'closing'].includes(kind) || keyId !== String(job.branch_id)) {
        return finish(conn, scope, job, now, 'cancelled', 'invalid_event');
      }
      due = new Date(+work.expires_at_utc - windowMillis);
    }
    const recipient = await readRecipient(conn, scope, job, kind, due, appointmentEvent ? keyId : undefined);
    if (!recipient) return finish(conn, scope, job, now, 'cancelled', 'recipient_ineligible');
    const message = appointmentEvent ? appointmentMessage(kind, recipient) : await summaryMessage(conn, scope, job, kind, suffix, recipient, due);
    if (!message) return finish(conn, scope, job, now, 'cancelled', 'event_ineligible');
    if (!await isEnabled()) {
      await conn.query(`UPDATE telegram_deliveries SET status='pending',attempts=attempts-1,lease_token=NULL,lease_until_utc=NULL
        WHERE environment_scope=? AND event_key=? AND membership_id=? AND lease_token=? AND status='processing'`,
      [...jobId(scope, job), job.token]);
      return 'pending';
    }
    now = clock();
    if (+work.expires_at_utc <= +now || (appointmentEvent && +appointment.starts_at_utc <= +now)) {
      return finish(conn, scope, job, now, 'cancelled', 'notification_expired');
    }
    try {
      await bot.sendMessage(String(recipient.chat_id), message);
    } catch (error) {
      const code = typeof error?.code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(error.code) ? error.code : null;
      if (error?.definitive !== true) return finish(conn, scope, job, now, 'unknown', code ?? 'provider_unconfirmed');
      if (Number.isSafeInteger(error.retryAfter) && error.retryAfter >= 0 && Number(work.attempts) < attemptLimit) {
        const next = new Date(+clock() + 1000 * Math.max(error.retryAfter, 1));
        if (+next < +work.expires_at_utc) return finish(conn, scope, job, now, 'pending', code, next);
      }
      return finish(conn, scope, job, now, 'failed', code ?? 'provider_rejected');
    }
    return finish(conn, scope, job, clock(), 'sent');
  });
}

async function runTelegramNotifications(conn, { bot, environmentScope: scope, isEnabled, now, limit = 20 }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Telegram worker limit must be 1–100');
  if (typeof scope !== 'string' || !validScope.test(scope)) throw new Error('Invalid Telegram worker environment scope');
  const counts = { sent: 0, pending: 0, failed: 0, unknown: 0, cancelled: 0, skipped: 0 };
  if (!bot || bot.configured === false || !await isEnabled()) return counts;
  const clock = now === undefined ? () => new Date() : () => new Date(now);
  const current = clock();
  if (!Number.isFinite(+current)) throw new Error('Invalid Telegram worker timestamp');

  // A process can lose its lease after issuing a request. Reclaiming that job could
  // send the same message twice because Telegram provides no idempotency key.
  const lost = await conn.query(`UPDATE telegram_deliveries SET status='unknown',last_error_code='lease_expired',
    lease_token=NULL,lease_until_utc=NULL WHERE environment_scope=? AND status='processing' AND lease_until_utc<=?`, [scope, current]);
  counts.unknown = lost.affectedRows;
  const expired = await conn.query(`UPDATE telegram_deliveries SET status='cancelled',last_error_code='notification_expired'
    WHERE environment_scope=? AND status='pending' AND expires_at_utc<=?`, [scope, current]);
  counts.cancelled = expired.affectedRows;
  await queueAppointments(conn, scope, current);
  await queueSummaries(conn, scope, current);
  for (let processed = 0; processed < limit; processed++) {
    if (!await isEnabled()) break;
    const job = await claim(conn, scope, clock());
    if (!job) break;
    const status = await workClaim(conn, { scope, job, bot, isEnabled, clock });
    counts[status]++;
    if (status === 'pending') break;
  }
  return counts;
}

module.exports = { runTelegramNotifications };
