const { createTwilioWhatsApp } = require('./providers/twilio-whatsapp.cjs');

const minute = 60_000;
const reminderSchedule = {
  confirmation: { lead: 0, window: 15 * minute },
  day_before: { lead: 24 * 60 * minute, window: 60 * minute },
  hour_before: { lead: 60 * minute, window: 15 * minute }
};
const reminderKeys = Object.keys(reminderSchedule);

function notificationDeadline(key, createdAt, startsAt) {
  const rule = reminderSchedule[key];
  if (!Object.hasOwn(reminderSchedule,key) || !Number.isFinite(+createdAt) || !Number.isFinite(+startsAt)) return NaN;
  const start = +startsAt;
  return Math.min(start, (rule.lead ? start - rule.lead : +createdAt) + rule.window);
}

function validPhone(phone) {
  return typeof phone === 'string' && /^\+[1-9]\d{6,14}$/.test(phone);
}

async function saveNotificationPreference(conn, scope, { phone, optIn }) {
  if (optIn !== true || !validPhone(phone)) return;
  await conn.query(`INSERT INTO appointment_notification_preferences (business_id,branch_id,appointment_id,phone_e164)
    VALUES (?,?,?,?)`, [...scope, phone]);
}

function createAppointmentNotifications({ env = process.env, provider, environmentScope } = {}) {
  const selection = env.HALLET_WHATSAPP_PROVIDER || 'off';
  let configurationIssue;
  if (!provider && selection !== 'off') {
    if (selection === 'twilio') {
      provider = createTwilioWhatsApp(env);
      if (!provider) configurationIssue = 'invalid_twilio_configuration';
    } else configurationIssue = 'unknown_whatsapp_provider';
  }
  const pilot = env.HALLET_WHATSAPP_PILOT_PHONES?.trim();
  const pilotPhones = pilot ? pilot.split(',').map(phone => phone.trim()) : [];
  const allowedPhones = new Set(pilotPhones);
  if (provider && (!pilotPhones.every(validPhone) || (provider.requiresPilot && !pilotPhones.length))) {
    configurationIssue = 'invalid_whatsapp_pilot_phones';
  }
  const enabled = Boolean(provider && !configurationIssue);
  const allows = phone => enabled && validPhone(phone) && (pilot === undefined || allowedPhones.has(phone));

  async function queue(conn, { scope, version, type, status, start, phone, optIn }) {
    if (!enabled || status !== 'confirmed' || !['created', 'rescheduled', 'status_changed'].includes(type)) return 0;
    if (optIn !== undefined && optIn !== true) return 0;
    if (phone !== undefined && !allows(phone)) return 0;
    const [preference] = await conn.query(`SELECT phone_e164,UTC_TIMESTAMP(6) now_utc FROM appointment_notification_preferences
      WHERE business_id=? AND branch_id=? AND appointment_id=?`, scope);
    if (!preference || !allows(preference.phone_e164) || (phone !== undefined && phone !== preference.phone_e164)) return 0;
    const now = +preference.now_utc, startsAt = +start;
    if (!Number.isFinite(startsAt) || startsAt <= now) return 0;

    const jobs = [];
    for (const key of reminderKeys) {
      const { lead } = reminderSchedule[key];
      if (lead ? startsAt - lead >= now : type === 'created') jobs.push([key, new Date(lead ? startsAt - lead : now)]);
    }
    if (!jobs.length) return 0;
    const rows = jobs.map(() => "(?,?,?,?,?,'whatsapp',?)").join(',');
    await conn.query(`INSERT INTO reminder_outbox (business_id,branch_id,appointment_id,appointment_version,reminder_key,channel,available_at_utc)
      VALUES ${rows}`, jobs.flatMap(job => [...scope, version, ...job]));
    if(environmentScope)await conn.query(`INSERT INTO integration_job_scope (environment_scope,whatsapp_job_id)
      SELECT ?,id FROM reminder_outbox WHERE business_id=? AND branch_id=? AND appointment_id=? AND appointment_version=? AND channel='whatsapp'
      AND reminder_key IN (${jobs.map(()=>'?').join(',')})`,[environmentScope,...scope,version,...jobs.map(([key])=>key)]);
    return jobs.length;
  }

  return { enabled, configurationIssue, allows, queue, provider, environmentScope };
}

module.exports = { createAppointmentNotifications, saveNotificationPreference, reminderKeys, reminderSchedule, notificationDeadline };
