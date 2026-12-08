const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runTelegramNotifications } = require('./telegram-worker.cjs');

const utc = value => new Date(value);
const scope = 'test';
const branch = { business_id: 10n, branch_id: 20n, time_zone: 'Europe/Istanbul', event_mask: 12 };
const recipient = { chat_id: '42', business_name: 'İşletme', branch_name: 'Merkez', time_zone: 'Europe/Istanbul', full_access: 0, resource_id: 40n };

function memory({ job, appointment, recipientRow = recipient, summaryBranch, weekly = [], overrides = [], counts } = {}) {
  const sqls = [];
  const state = { status: 'pending', available: null, code: null, sends: [] };
  const conn = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    async query(sql, args) {
      sqls.push({ sql, args });
      assert.equal(sql.match(/\?/g)?.length ?? 0, args.length);
      if (sql.startsWith('INSERT INTO telegram_deliveries')) return { affectedRows: 0 };
      if (sql.includes('SELECT br.business_id,br.id branch_id')) return summaryBranch ? [summaryBranch] : [];
      if (sql.includes('FROM branch_weekly_hours')) return weekly;
      if (sql.includes('FROM branch_date_overrides')) return overrides;
      if (sql.startsWith('UPDATE telegram_deliveries SET status=\'unknown\'')) return { affectedRows: 0 };
      if (sql.startsWith('UPDATE telegram_deliveries SET status=\'cancelled\'')) return { affectedRows: 0 };
      if (sql.startsWith('SELECT event_key,business_id,branch_id,membership_id')) {
        return job && state.status === 'pending' && (!state.available || state.available <= args[1]) ? [job] : [];
      }
      if (sql.startsWith('UPDATE telegram_deliveries SET status=\'processing\'')) {
        state.status = 'processing';
        return { affectedRows: 1 };
      }
      if (sql.startsWith('SELECT id FROM businesses WHERE')) return [{ id: 10n }];
      if (sql.startsWith('SELECT a.version,a.status,a.starts_at_utc')) return appointment ? [appointment] : [];
      if (sql.startsWith('SELECT attempts,')) {
        return state.status === 'processing' ? [{ attempts: 1, expires_at_utc: job.expires_at_utc }] : [];
      }
      if (sql.startsWith('SELECT l.chat_id,b.name business_name')) return recipientRow ? [recipientRow] : [];
      if (sql.startsWith('SELECT COUNT(*) total')) return [counts];
      if (sql.startsWith('UPDATE telegram_deliveries SET status=\'pending\'')) {
        state.status = 'pending';
        return { affectedRows: 1 };
      }
      if (sql.startsWith('UPDATE telegram_deliveries SET status=?')) {
        [state.status, state.code, state.available] = args;
        return { affectedRows: 1 };
      }
      assert.fail(`Unexpected query ${sql}`);
    }
  };
  const bot = { async sendMessage(chatId, message) { state.sends.push([chatId, message]); } };
  return { conn, bot, state, sqls };
}

function run(storage, at, options = {}) {
  return runTelegramNotifications(storage.conn, { bot: storage.bot, environmentScope: scope,
    isEnabled: async () => true, now: utc(at), ...options });
}

function reminder() {
  return {
    job: { event_key: 'reminder:30:2', business_id: 10n, branch_id: 20n, membership_id: 50n,
      available_at_utc: utc('2026-12-04T13:00:00Z'), expires_at_utc: utc('2026-12-04T13:15:00Z') },
    appointment: { version: 2, status: 'confirmed', starts_at_utc: utc('2026-12-04T14:00:00Z') },
    recipientRow: { ...recipient, customer_name: 'İpek Örnek', phone_e164: '+905001234567', email: 'customer@example.test',
      service_name: 'Saç kesimi', appointment_start: utc('2026-12-04T14:00:00Z') }
  };
}

test('disabled integration never reads or sends Telegram jobs', async () => {
  const storage = memory();
  await run(storage, '2026-12-04T13:02:00Z', { isEnabled: async () => false });
  assert.deepEqual(storage.sqls, []);
  assert.deepEqual(storage.state.sends, []);
});

test('a reminder already queued for an earlier appointment version is cancelled', async () => {
  const input = reminder();
  input.appointment.version = 3;
  const storage = memory(input);
  await run(storage, '2026-12-04T13:02:00Z');
  assert.equal(storage.state.status, 'cancelled');
  assert.deepEqual(storage.state.sends, []);
});

test('new booking delivery shares only the customer first name and marks success once', async () => {
  const input = reminder();
  input.job.event_key = 'booking:30';
  input.appointment.booked_at_utc = utc('2026-12-04T13:00:00Z');
  const storage = memory(input);
  await run(storage, '2026-12-04T13:02:00Z');
  await run(storage, '2026-12-04T13:03:00Z');
  assert.equal(storage.state.sends.length, 1);
  assert.match(storage.state.sends[0][1], /İpek randevu aldı/);
  assert.doesNotMatch(storage.state.sends[0][1], /Örnek|905001234567|customer@example\.test/);
});

test('a revoked private connection stops a queued reminder before using the bot', async () => {
  const storage = memory({ ...reminder(), recipientRow: null });
  await run(storage, '2026-12-04T13:02:00Z');
  assert.equal(storage.state.code, 'recipient_ineligible');
  assert.deepEqual(storage.state.sends, []);
});

test('both scheduling and dispatch constrain grants to the panel used to link the chat', async () => {
  const storage = memory(reminder());
  await run(storage, '2026-12-04T13:02:00Z');
  const recipientQueries = storage.sqls.filter(({ sql }) =>
    sql.startsWith('INSERT INTO telegram_deliveries') || sql.startsWith('SELECT l.chat_id,b.name business_name'));
  assert.equal(recipientQueries.length, 3);
  for (const { sql } of recipientQueries) {
    assert.match(sql, /JOIN telegram_link_audiences/);
    assert.match(sql, /audience='owner' AND /);
    assert.match(sql, /audience='staff' AND /);
  }
});

test('switching off the integration after a claim releases it without calling the bot', async () => {
  const storage = memory(reminder());
  let checks = 0;
  await run(storage, '2026-12-04T13:02:00Z', { isEnabled: async () => ++checks < 3 });
  assert.equal(storage.state.status, 'pending');
  assert.deepEqual(storage.state.sends, []);
});

test('delivery serializes with salon booking changes by taking the business lock first', async () => {
  const storage = memory(reminder());
  await run(storage, '2026-12-04T13:02:00Z');
  const businessLock = storage.sqls.findIndex(({ sql }) => sql.startsWith('SELECT id FROM businesses WHERE') && sql.endsWith('FOR UPDATE'));
  const appointmentLock = storage.sqls.findIndex(({ sql }) => sql.startsWith('SELECT a.version,a.status,a.starts_at_utc'));
  assert.ok(businessLock >= 0 && businessLock < appointmentLock);
});

test('an uncertain send remains terminal on the next worker run', async () => {
  const storage = memory(reminder());
  let sends = 0;
  storage.bot.sendMessage = async () => {
    sends++;
    throw Object.assign(new Error('private provider response'), { code: 'invalid +905000000000', definitive: false });
  };
  await run(storage, '2026-12-04T13:02:00Z');
  await run(storage, '2026-12-04T13:03:00Z');
  assert.equal(sends, 1);
  assert.equal(storage.state.status, 'unknown');
  assert.equal(storage.state.code, 'provider_unconfirmed');
});

test('a rejected rate-limited message waits until Telegram’s next allowed time', async () => {
  const storage = memory(reminder());
  const send = storage.bot.sendMessage;
  storage.bot.sendMessage = async (...args) => {
    if (!storage.state.available) throw { definitive: true, code: 'rate_limited', retryAfter: 90 };
    return send(...args);
  };
  await run(storage, '2026-12-04T13:02:00Z');
  assert.equal(storage.state.available.toISOString(), '2026-12-04T13:03:30.000Z');
  await run(storage, '2026-12-04T13:03:00Z');
  assert.deepEqual(storage.state.sends, []);
  await run(storage, '2026-12-04T13:04:00Z');
  assert.equal(storage.state.status, 'sent');
  assert.equal(storage.state.sends[0][0], '42');
  assert.match(storage.state.sends[0][1], /17:00/);
  assert.match(storage.state.sends[0][1], /Saç kesimi/);
});

test('a date override closing at local midnight summarizes the preceding local day', async () => {
  const storage = memory({ summaryBranch: branch, weekly: [{ rid: null, weekday: 4, start_minute: 540, end_minute: 1080 }],
    overrides: [{ rid: null, day_key: '2026-12-04', start_minute: 900, end_minute: 1440 }],
    counts: { completed: 2n, no_show: 1n, cancelled: 3n, total: 8n },
    job: { event_key: 'closing:20:2026-12-04', business_id: 10n, branch_id: 20n, membership_id: 50n,
      available_at_utc: utc('2026-12-04T21:00:00Z'), expires_at_utc: utc('2026-12-04T21:15:00Z') }
  });
  await run(storage, '2026-12-04T21:02:00Z');
  const digest = storage.sqls.find(({ args }) => args.includes('closing:20:2026-12-04'));
  assert.ok(digest);
  assert.match(digest.sql, /^INSERT INTO telegram_deliveries/);
  const aggregate = storage.sqls.find(({ sql }) => sql.startsWith('SELECT COUNT(*) total'));
  assert.deepEqual(aggregate.args.filter(value => value instanceof Date).map(value => value.toISOString()),
    ['2026-12-03T21:00:00.000Z', '2026-12-04T21:00:00.000Z']);
  assert.ok(aggregate.args.includes(40n));
  assert.match(storage.state.sends[0][1], /Toplam 8/);
  assert.match(storage.state.sends[0][1], /Tamamlanan 2/);
  assert.match(storage.state.sends[0][1], /Gelmeyen 1/);
  assert.match(storage.state.sends[0][1], /İptal 3/);
});

test('opening digest counts pre-opening bookings only and sends nothing for zero appointments', async () => {
  const storage = memory({ summaryBranch: branch,
    weekly: [{ rid: null, weekday: 4, start_minute: 540, end_minute: 1080 }],
    overrides: [{ rid: null, day_key: '2026-12-04', start_minute: 660, end_minute: 1200 }],
    counts: { total: 0n },
    job: { event_key: 'opening:20:2026-12-04', business_id: 10n, branch_id: 20n, membership_id: 50n,
      available_at_utc: utc('2026-12-04T08:00:00Z'), expires_at_utc: utc('2026-12-04T08:15:00Z') }
  });
  await run(storage, '2026-12-04T08:02:00Z');
  const aggregate = storage.sqls.find(({ sql }) => sql.startsWith('SELECT COUNT(*) total'));
  assert.match(aggregate.sql, /a\.created_at_utc<\?/);
  assert.equal(aggregate.args.filter(value => value instanceof Date).at(-1).toISOString(), '2026-12-04T08:00:00.000Z');
  assert.deepEqual(storage.state.sends, []);
  assert.equal(storage.state.status, 'cancelled');
});
