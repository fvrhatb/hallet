const { randomBytes } = require('node:crypto');
const { transaction } = require('./common.cjs');
const { createAppointmentNotifications, reminderKeys, notificationDeadline } = require('./appointment-notifications.cjs');
const { createIntegrationProviders, createIntegrationControl, integrationScope } = require('./platform-integrations.cjs');
const { jobScope } = require('./integration-job-scope.cjs');
const { runTrackedCron } = require('./system-cron.cjs');
const { runSupportMailQueue } = require('./support-mail.cjs');
const { runCustomerReturnMail } = require('./customer-return-reminders.cjs');
const {createTelegramBot}=require('./telegram-provider.cjs');
const {runTelegramCron}=require('./telegram-cron.cjs');

const jobsFilter = `channel='whatsapp' AND reminder_key IN (${reminderKeys.map(key => `'${key}'`).join(',')})`;
const attemptLimit = 4;

function providerCode(code) {
  return typeof code === 'string' && /^[a-z0-9_]{1,64}$/.test(code) ? code : null;
}

function providerKey(provider) {
  return typeof provider.status === 'function' && /^[a-z][a-z0-9]{0,30}$/.test(provider.key) ? provider.key : null;
}

async function claim(conn, scope) {
  return transaction(conn, async () => {
    const [job] = await conn.query(`SELECT id,business_id,branch_id,appointment_id FROM reminder_outbox
      WHERE ${jobsFilter} AND status='pending' AND available_at_utc<=UTC_TIMESTAMP(6)${scope.filter}
      ORDER BY available_at_utc,id LIMIT 1 FOR UPDATE SKIP LOCKED`, scope.params);
    if (!job) return null;
    job.token = randomBytes(16);
    await conn.query(`UPDATE reminder_outbox SET status='processing',attempts=attempts+1,lease_token=?,
      lease_until_utc=TIMESTAMPADD(SECOND,120,UTC_TIMESTAMP(6)) WHERE id=?`, [job.token, job.id]);
    return job;
  });
}

async function finish(conn, job, status, { code = null, id = null, next = null } = {}) {
  await conn.query(`UPDATE reminder_outbox SET status=?,last_error_code=?,provider_message_id=?,
    available_at_utc=COALESCE(?,available_at_utc),sent_at_utc=IF(? IN ('sent','delivered'),UTC_TIMESTAMP(6),NULL),
    delivered_at_utc=IF(?='delivered',UTC_TIMESTAMP(6),NULL),lease_token=NULL,lease_until_utc=NULL
    WHERE id=? AND lease_token=?`, [status, code, id, next, status, status, job.id, job.token]);
  return status;
}

async function workClaim(conn, notifications, job, isEnabled) {
  const scope = [job.business_id, job.branch_id, job.appointment_id];
  return transaction(conn, async () => {
    // Booking changes take the appointment lock before updating its outbox. Holding
    // the same lock through the bounded request serializes dispatch with a change.
    const [appointment] = await conn.query(`SELECT version,status,starts_at_utc FROM appointments
      WHERE business_id=? AND branch_id=? AND id=? FOR UPDATE`, scope);
    const [work] = await conn.query(`SELECT o.appointment_version,o.reminder_key,o.attempts,o.created_at_utc,
      e.starts_at_utc,UTC_TIMESTAMP(6) now_utc FROM reminder_outbox o
      JOIN appointment_events e ON e.business_id=o.business_id AND e.branch_id=o.branch_id AND
        e.appointment_id=o.appointment_id AND e.appointment_version=o.appointment_version
      WHERE o.id=? AND o.lease_token=? AND o.status='processing' AND o.lease_until_utc>UTC_TIMESTAMP(6)
      FOR UPDATE`, [job.id, job.token]);
    if (!work) return 'skipped';
    if (!appointment || appointment.version !== work.appointment_version || appointment.status !== 'confirmed' ||
      +appointment.starts_at_utc !== +work.starts_at_utc) return finish(conn, job, 'cancelled', { code: 'stale_appointment' });

    const deadline = notificationDeadline(work.reminder_key, work.created_at_utc, work.starts_at_utc);
    const validitySeconds = Math.floor((deadline - +work.now_utc) / 1000);
    if (validitySeconds < 1) return finish(conn, job, 'cancelled', { code: 'notification_expired' });

    const [details] = await conn.query(`SELECT p.phone_e164,c.phone_e164 customer_phone,b.name business_name,
      br.name branch_name,COALESCE(br.time_zone,b.time_zone) time_zone,i.service_name,
      (SELECT r.name FROM appointment_item_resources ar JOIN resources r ON r.business_id=ar.business_id AND r.id=ar.resource_id
        WHERE ar.business_id=a.business_id AND ar.branch_id=a.branch_id AND ar.appointment_id=a.id AND ar.item_id=i.id AND r.kind='staff'
        ORDER BY ar.starts_at_utc,ar.resource_id LIMIT 1) staff_name
      FROM appointment_notification_preferences p
      JOIN appointments a ON a.id=p.appointment_id AND a.business_id=p.business_id AND a.branch_id=p.branch_id
      JOIN businesses b ON b.id=a.business_id
      JOIN branches br ON br.id=a.branch_id AND br.business_id=a.business_id
      JOIN customers c ON c.id=a.customer_id AND c.business_id=a.business_id
      JOIN appointment_items i ON i.appointment_id=a.id AND i.business_id=a.business_id AND i.branch_id=a.branch_id AND i.position=1
      WHERE p.business_id=? AND p.branch_id=? AND p.appointment_id=? AND b.is_active AND br.is_active`, scope);
    if (!details || details.phone_e164 !== details.customer_phone || !notifications.allows(details.phone_e164)) {
      return finish(conn, job, 'cancelled', { code: 'recipient_ineligible' });
    }
    if (!await isEnabled()) {
      await conn.query(`UPDATE reminder_outbox SET status='pending',attempts=attempts-1,
        lease_token=NULL,lease_until_utc=NULL WHERE id=? AND lease_token=?`,[job.id,job.token]);
      return 'pending';
    }

    let result;
    try {
      result = await notifications.provider.send({ reminderKey: work.reminder_key, phone: details.phone_e164,
        start: work.starts_at_utc, timeZone: details.time_zone, businessName: details.business_name,
        branchName: details.branch_name, serviceName: details.service_name, staffName: details.staff_name, validitySeconds });
    } catch {
      result = { outcome: 'unknown', code: 'provider_exception' };
    }
    const key = providerKey(notifications.provider);
    const idLimit = key ? 159 - key.length : 160;
    const hasId = typeof result?.id === 'string' && result.id.length <= idLimit && /^[\w.-]+$/.test(result.id);
    const id = hasId ? (key ? `${key}:${result.id}` : result.id) : null;
    const code = providerCode(result?.code);
    if (result?.outcome === 'accepted' && id) {
      const next = key ? new Date(+work.now_utc + 60_000) : null;
      return finish(conn, job, 'sent', { id, next });
    }
    if (result?.outcome === 'delivered' && id) return finish(conn, job, 'delivered', { id });
    if (result?.outcome === 'failed') return finish(conn, job, 'failed', { code, id });
    if (result?.outcome === 'retry' && !id) {
      const next = new Date(+work.now_utc + 30_000 * 2 ** (work.attempts - 1));
      if (work.attempts < attemptLimit && +next + 1000 <= deadline) return finish(conn, job, 'pending', { code, next });
      return finish(conn, job, 'failed', { code });
    }
    return finish(conn, job, 'unknown', { code: code ?? 'provider_unconfirmed', id });
  });
}

async function reserveStatusCheck(conn, key, scope) {
  return transaction(conn, async () => {
    const [job] = await conn.query(`SELECT id,provider_message_id FROM reminder_outbox
      WHERE ${jobsFilter} AND status='sent' AND provider_message_id LIKE ?
      AND available_at_utc<=UTC_TIMESTAMP(6) AND sent_at_utc>=TIMESTAMPADD(DAY,-1,UTC_TIMESTAMP(6))${scope.filter}
      ORDER BY available_at_utc,id LIMIT 1 FOR UPDATE SKIP LOCKED`, [`${key}:%`,...scope.params]);
    if (job) await conn.query('UPDATE reminder_outbox SET available_at_utc=TIMESTAMPADD(MINUTE,5,UTC_TIMESTAMP(6)) WHERE id=?', [job.id]);
    return job;
  });
}

async function reconcileStatus(conn, provider, limit, counts, scope, isEnabled) {
  const key = providerKey(provider);
  if (!key) return;
  for (let checked = 0; checked < limit; checked++) {
    if(!await isEnabled())break;
    const job = await reserveStatusCheck(conn, key, scope);
    if (!job) break;
    let result;
    try {
      result = await provider.status(job.provider_message_id.toString().slice(key.length + 1));
    } catch {
      continue;
    }
    const status = result?.outcome;
    if (status !== 'delivered' && status !== 'failed') continue;
    const updated = await conn.query(`UPDATE reminder_outbox SET status=?,last_error_code=?,
      delivered_at_utc=IF(?='delivered',UTC_TIMESTAMP(6),NULL)
      WHERE id=? AND provider_message_id=? AND status='sent'`, [status, providerCode(result.code), status, job.id, job.provider_message_id]);
    counts[status] += updated.affectedRows;
  }
}

async function runNotificationWorker(conn, { notifications = createAppointmentNotifications(), limit = 20, isEnabled = async () => true,
  environmentScope=notifications.environmentScope } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Notification worker limit must be 1–100');
  const counts = { sent: 0, delivered: 0, pending: 0, failed: 0, unknown: 0, cancelled: 0, skipped: 0 };
  if (!notifications.enabled) return counts;
  const scope=jobScope('whatsapp',environmentScope,'reminder_outbox.id');

  // A worker may have submitted the request before losing its lease. Do not resend it.
  const expired = await conn.query(`UPDATE reminder_outbox SET status='unknown',last_error_code='lease_expired',
    lease_token=NULL,lease_until_utc=NULL WHERE ${jobsFilter} AND status='processing' AND lease_until_utc<=UTC_TIMESTAMP(6)${scope.filter}`,scope.params);
  counts.unknown = expired.affectedRows;
  for (let processed = 0; processed < limit; processed++) {
    if (!await isEnabled()) return counts;
    const job = await claim(conn,scope);
    if (!job) break;
    counts[await workClaim(conn, notifications, job,isEnabled)]++;
  }
  await reconcileStatus(conn, notifications.provider, Math.min(10, limit), counts, scope,isEnabled);
  return counts;
}

async function main() {
  const environmentScope=integrationScope();
  const { connect } = require('../database/connection.cjs');
  const conn = await connect();
  try {
    await runTrackedCron(conn,environmentScope,'notification_worker',async()=>{
      const {profiles,whatsapp:notifications,smtp:mailer}=createIntegrationProviders({secret:process.env.HALLET_API_SECRET});
      const controls=createIntegrationControl({profiles,scope:environmentScope});
      const isEnabled=async key=>(await controls.runtime(conn,[key],{current:true}))[key];
      async function runChannel(job,channel,integration,work){
        try{
          const send=async()=>{
            if(!await isEnabled(integration))return 'skipped';
            const counts=await work();
            if(Object.values(counts).some(Boolean))console.log(JSON.stringify({channel,...counts}));
          };
          if(job)await runTrackedCron(conn,environmentScope,job,send);
          else await send();
          return true;
        }catch{
          console.error(channel+'_worker_error');
          return false;
        }
      }
      const whatsapp=await runChannel('whatsapp','whatsapp','whatsapp',
        ()=>runNotificationWorker(conn,{notifications,environmentScope,isEnabled:()=>isEnabled('whatsapp')}));
      const support=await runChannel('support_email','support_mail','smtp',
        ()=>runSupportMailQueue(conn,{mailer,environmentScope,isEnabled:()=>isEnabled('smtp')}));
      const customerReturn=await runChannel(null,'customer_return_mail','smtp',
        ()=>runCustomerReturnMail(conn,{mailer,environmentScope,isEnabled:()=>isEnabled('smtp')}));
      let telegram=true;
      const bot=createTelegramBot();
      if(bot.configured){
        try{
          const {runTelegramNotifications}=require('./telegram-worker.cjs');
          const counts=await runTelegramCron(conn,{bot,environmentScope,isEnabled:()=>isEnabled('telegram'),deliver:runTelegramNotifications});
          if(counts!=='skipped' && Object.values(counts).some(Boolean))console.log(JSON.stringify({channel:'telegram',...counts}));
        }catch{
          console.error('telegram_worker_error');
          telegram=false;
        }
      }
      if(!whatsapp||!support||!customerReturn||!telegram)throw new Error('notification_stage_error');
    });
  } finally {
    await conn.end();
  }
}

if (require.main === module) main().catch(() => {
  console.error('notification_worker_error');
  process.exitCode = 1;
});

module.exports = { runNotificationWorker };
