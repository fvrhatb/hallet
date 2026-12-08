const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAppointmentNotifications, saveNotificationPreference } = require('./appointment-notifications.cjs');
const { createTwilioWhatsApp } = require('./providers/twilio-whatsapp.cjs');
const { runNotificationWorker } = require('./notification-worker.cjs');

const phone = '+905551112233';
const now = new Date('2026-11-08T09:00:00Z');
const start = new Date('2026-11-09T12:00:00Z');
const scope = [1n, 2n, 3n];
const provider = { send: async () => ({ outcome: 'accepted', id: 'event-123' }) };

test('notifications require an enabled provider, exact pilot match, and explicit approval', async () => {
  const conn = { query: () => assert.fail('ineligible appointment made a database call') };
  const request = { scope, version: 1, type: 'created', status: 'confirmed', start, phone, optIn: true };
  const off = createAppointmentNotifications({ env: {} });
  assert.equal(off.enabled, false);
  assert.equal(off.allows(phone), false);
  await off.queue(conn, request);
  const active = createAppointmentNotifications({ env: { HALLET_WHATSAPP_PILOT_PHONES: phone }, provider });
  assert.equal(active.allows(phone), true);
  assert.equal(active.allows(phone + ' '), false);
  await active.queue(conn, { ...request, optIn: 'true' });
  await active.queue(conn, { ...request, phone: '+905554445566' });
  await active.queue(conn, { ...request, status: 'cancelled' });
  await saveNotificationPreference(conn, scope, { phone, optIn: false });
});

test('opt-in persists the exact phone and scheduling skips offsets already passed', async () => {
  const calls = [];
  const conn = { query: async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes('SELECT')) return [{ phone_e164: phone, now_utc: now }];
  } };
  const notifications = createAppointmentNotifications({ env: {}, provider });
  await saveNotificationPreference(conn, scope, { phone, optIn: true });
  assert.match(calls[0].sql, /appointment_notification_preferences/);
  assert.deepEqual(calls[0].values, [...scope, phone]);
  const request = { scope, version: 1, type: 'created', status: 'confirmed', start };
  const jobs = await notifications.queue(conn, request);
  assert.equal(jobs, 3);
  assert.ok(calls.at(-1).sql.includes("'whatsapp'"));
  assert.deepEqual(calls.at(-1).values, [
    ...scope, 1, 'confirmation', now,
    ...scope, 1, 'day_before', new Date('2026-11-08T12:00:00Z'),
    ...scope, 1, 'hour_before', new Date('2026-11-09T11:00:00Z')
  ]);
  assert.equal(await notifications.queue(conn, { ...request, start: new Date('2026-11-08T09:30:00Z') }), 1);
  assert.deepEqual(calls.at(-1).values, [...scope, 1, 'confirmation', now]);
  assert.equal(await notifications.queue(conn, { ...request, version: 2, type: 'rescheduled' }), 2);
  assert.deepEqual(calls.at(-1).values, [
    ...scope, 2, 'day_before', new Date('2026-11-08T12:00:00Z'),
    ...scope, 2, 'hour_before', new Date('2026-11-09T11:00:00Z')
  ]);
  assert.equal(await notifications.queue(conn, { ...request, version: 2, type: 'rescheduled', start: new Date('2026-11-08T09:30:00Z') }), 0);
  assert.match(calls.at(-1).sql, /SELECT/);
});

const productionEnv = {
  HALLET_WHATSAPP_PROVIDER: 'twilio',
  TWILIO_ACCOUNT_SID: 'AC' + 'a'.repeat(32),
  TWILIO_AUTH_TOKEN: 'dev-token',
  TWILIO_WHATSAPP_FROM: 'whatsapp:+905551110000',
  TWILIO_WHATSAPP_CONFIRMATION_CONTENT_SID: 'HX' + 'b'.repeat(32),
  TWILIO_WHATSAPP_REMINDER_DAY_CONTENT_SID: 'HX' + 'c'.repeat(32),
  TWILIO_WHATSAPP_REMINDER_HOUR_CONTENT_SID: 'HX' + 'd'.repeat(32)
};
const messageId = 'SM' + 'e'.repeat(32);
const appointment = { reminderKey: 'hour_before', phone, start, timeZone: 'Europe/Istanbul',
  businessName: 'Örnek Salon Berber', branchName: 'Merkez', serviceName: 'Saç Kesimi', staffName: 'Deniz', validitySeconds: 600 };

test('production sends only WhatsApp approved template variables in branch-local time', async () => {
  const twilio = createTwilioWhatsApp(productionEnv, { fetchImpl: async (url, request) => {
    assert.match(url, /https:\/\/api\.twilio\.com\/2010-04-01\/Accounts\/ACa+\/Messages\.json/);
    assert.equal(request.redirect, 'error');
    assert.equal(request.body.get('To'), `whatsapp:${phone}`);
    assert.equal(request.body.get('From'), productionEnv.TWILIO_WHATSAPP_FROM);
    assert.equal(request.body.get('ContentSid'), productionEnv.TWILIO_WHATSAPP_REMINDER_HOUR_CONTENT_SID);
    assert.equal(request.body.get('ValidityPeriod'), '600');
    assert.equal(request.body.has('Body'), false);
    assert.deepEqual(JSON.parse(request.body.get('ContentVariables')), {
      1: 'Örnek Salon Berber', 2: 'Merkez', 3: 'Saç Kesimi', 4: '9 Kasım 2026, 15:00', 5: 'Deniz'
    });
    return Response.json({ sid: messageId, status: 'queued' }, { status: 201 });
  } });
  assert.deepEqual(await twilio.send(appointment), { outcome: 'accepted', id: messageId });
});

test('Sandbox requires a real pilot match and supplies only its built-in appointment variables', async () => {
  const env = { ...productionEnv, TWILIO_WHATSAPP_MODE: 'sandbox', TWILIO_WHATSAPP_FROM: 'whatsapp:+14155238886',
    TWILIO_WHATSAPP_SANDBOX_CONTENT_SID: 'HX' + '0'.repeat(32) };
  assert.equal(createAppointmentNotifications({ env }).enabled, false);
  assert.equal(createAppointmentNotifications({ env: { ...env, HALLET_WHATSAPP_PILOT_PHONES: 'invalid' } }).enabled, false);
  assert.equal(createAppointmentNotifications({ env: { ...env, HALLET_WHATSAPP_PILOT_PHONES: phone } }).allows(phone), true);
  const twilio = createTwilioWhatsApp(env, { fetchImpl: async (_url, request) => {
    assert.equal(request.body.get('ContentSid'), env.TWILIO_WHATSAPP_SANDBOX_CONTENT_SID);
    assert.deepEqual(JSON.parse(request.body.get('ContentVariables')), { 1: '9 Kasım 2026', 2: '15:00' });
    assert.equal(request.body.has('ValidityPeriod'), false);
    return Response.json({ sid: messageId, status: 'queued' }, { status: 201 });
  } });
  assert.deepEqual(await twilio.send(appointment), { outcome: 'accepted', id: messageId });
});

test('provider classifies known rejections, accepted failures, and ambiguous outcomes safely', async () => {
  const cases = [
    [async () => Response.json({ code: 20429 }, { status: 429 }), 'retry', 'twilio_20429'],
    [async () => Response.json({ code: 63015, message: phone }, { status: 400 }), 'failed', 'twilio_63015'],
    [async () => Response.json({ sid: messageId, status: 'undelivered', error_code: 63016 }, { status: 201 }), 'failed', 'twilio_63016'],
    [async () => Response.json({ sid: messageId, status: 'delivered' }, { status: 201 }), 'delivered', undefined],
    [async () => Response.json({}, { status: 500 }), 'unknown', 'twilio_http_500'],
    [async () => new Response('malformed', { status: 201 }), 'unknown', 'twilio_response'],
    [async () => { throw Error(phone); }, 'unknown', 'twilio_transport']
  ];
  for (const [fetchImpl, outcome, code] of cases) {
    const result = await createTwilioWhatsApp(productionEnv, { fetchImpl }).send(appointment);
    assert.equal(result.outcome, outcome);
    assert.equal(result.code, code);
    assert.doesNotMatch(JSON.stringify(result), /905551112233/);
  }
});

test('Twilio reads delivery status without resending the message', async () => {
  const twilio = createTwilioWhatsApp(productionEnv, { fetchImpl: async (url, request) => {
    assert.ok(url.endsWith(`/Messages/${messageId}.json`));
    assert.equal(request.method, 'GET');
    assert.equal(request.body, undefined);
    assert.ok(request.headers.authorization.startsWith('Basic '));
    return Response.json({ sid: messageId, status: 'undelivered', error_code: 63016 });
  } });
  assert.deepEqual(await twilio.status(messageId), { outcome: 'failed', id: messageId, code: 'twilio_63016' });
});

test('worker polls only the active provider’s accepted messages and records delivery or failure', async () => {
  for (const result of [{ outcome: 'delivered' }, { outcome: 'failed', code: 'twilio_63016' }, { outcome: 'unknown' }]) {
    let pending = true;
    let polls = 0;
    const record = Buffer.from(`twilio:${messageId}`);
    const writes = [];
    const conn = {
      beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {},
      async query(sql, values = []) {
        if (sql.includes("last_error_code='lease_expired'")) return { affectedRows: 0 };
        if (sql.includes("status='pending'")) return [];
        if (sql.includes('SKIP LOCKED')) {
          assert.match(sql, /status='sent'/);
          assert.match(sql, /provider_message_id LIKE \?/);
          assert.deepEqual(values, ['twilio:%']);
          return pending ? [{ id: 5n, provider_message_id: record }] : [];
        }
        if (sql.includes('SET available_at_utc=')) {
          pending = false;
          return { affectedRows: 1 };
        }
        writes.push(values);
        return { affectedRows: 1 };
      }
    };
    const notifications = createAppointmentNotifications({ env: {}, provider: {
      key: 'twilio', send: async () => assert.fail('accepted message dispatched again'),
      status: async sid => { assert.equal(sid, messageId); polls++; return result; }
    } });
    const counts = await runNotificationWorker(conn, { notifications });
    assert.equal(polls, 1);
    if (result.outcome === 'unknown') assert.equal(writes.length, 0);
    else {
      assert.equal(counts[result.outcome], 1);
      assert.deepEqual(writes, [[result.outcome, result.code ?? null, result.outcome, 5n, record]]);
    }
  }
});

function workerConnection({ appointmentVersion = 1, phoneE164 = phone, appointmentStatus = 'confirmed',
  eventStart = start, nowUtc = now, reminderKey = 'confirmation', attempts = 1, requestStart = start, expiredLeases = 0 } = {}) {
  let pending = true;
  let leaseToken;
  const writes = [];
  const conn = {
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {},
    async query(sql, values = []) {
      if (sql.includes("last_error_code='lease_expired'")) return { affectedRows: expiredLeases };
      if (sql.includes('SKIP LOCKED')) {
        assert.match(sql, /channel='whatsapp'/);
        if (pending) return [{ id: 5n, business_id: scope[0], branch_id: scope[1], appointment_id: scope[2] }];
        return [];
      }
      if (sql.includes("SET status='processing'")) {
        pending = false;
        leaseToken = values[0];
        return { affectedRows: 1 };
      }
      if (sql.includes('FROM appointments') && sql.includes('FOR UPDATE')) {
        return [{ version: appointmentVersion, status: appointmentStatus, starts_at_utc: requestStart }];
      }
      if (sql.includes('FROM reminder_outbox') && sql.includes('FOR UPDATE')) {
        assert.deepEqual(values, [5n, leaseToken]);
        return [{ appointment_version: 1, reminder_key: reminderKey, starts_at_utc: eventStart,
          now_utc: nowUtc, created_at_utc: now, attempts }];
      }
      if (sql.includes('FROM appointment_notification_preferences')) {
        return phoneE164 ? [{ phone_e164: phoneE164, customer_phone: phoneE164, time_zone: 'Europe/Istanbul',
          business_name: 'Örnek Salon Berber', branch_name: 'Merkez', service_name: 'Saç Kesimi', staff_name: 'Deniz' }] : [];
      }
      if (sql.includes('SET status=?')) {
        writes.push(values);
        assert.deepEqual(values.slice(-2), [5n, leaseToken]);
        return { affectedRows: 1 };
      }
      assert.fail(`unexpected SQL ${sql}`);
    }
  };
  return { conn, writes };
}

test('worker checks appointment version, status, time, and durable opt-in before dispatch', async () => {
  const notifications = createAppointmentNotifications({ env: {}, provider: { send: async () => assert.fail('stale job sent') } });
  const scenarios = [
    { appointmentVersion: 2 }, { appointmentStatus: 'cancelled' }, { phoneE164: null },
    { requestStart: new Date(+start + 1000) }, { nowUtc: start },
    { reminderKey: 'day_before', nowUtc: new Date('2026-11-09T06:00:00Z') }
  ];
  for (const options of scenarios) {
    const { conn, writes } = workerConnection(options);
    const counts = await runNotificationWorker(conn, { notifications });
    assert.equal(counts.cancelled, 1);
    assert.equal(writes[0][0], 'cancelled');
  }
});

test('worker treats expired leases and transport ambiguity as terminal and retries only a confirmed rejection', async () => {
  const scenarios = [
    [{ outcome: 'accepted', id: messageId }, 1, 'sent'],
    [{ outcome: 'delivered', id: messageId }, 1, 'delivered'],
    [{ outcome: 'unknown', code: 'transport' }, 1, 'unknown'],
    [{ outcome: 'retry', code: 'rate_limited' }, 1, 'pending'],
    [{ outcome: 'retry', code: 'rate_limited' }, 4, 'failed']
  ];
  for (const [result, attempts, expected] of scenarios) {
    const { conn, writes } = workerConnection({ attempts, expiredLeases: 1 });
    let sends = 0;
    const notifications = createAppointmentNotifications({ env: {}, provider: { send: async value => {
      assert.equal(value.phone, phone);
      assert.equal(value.reminderKey, 'confirmation');
      sends++;
      return result;
    } } });
    const counts = await runNotificationWorker(conn, { notifications });
    assert.equal(sends, 1);
    assert.equal(counts[expected], expected === 'unknown' ? 2 : 1);
    assert.equal(writes[0][0], expected);
  }
});
