// Run with the same DB environment as integration.cjs. PLAYWRIGHT_MODULE and
// PLAYWRIGHT_CHROMIUM_EXECUTABLE optionally point to an existing installation.
const assert = require('node:assert/strict');
const {randomBytes, randomUUID} = require('node:crypto');
const {DateTime} = require('luxon');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {connect} = require('../database/connection.cjs');
const {createServer} = require('../app.cjs');

const zone = 'Europe/Istanbul';
const serviceName = 'Tarayıcı testi kesimi';
const customerName = 'Tarayıcı Test Müşterisi';
const customerPhone = '+905550000001';
const slug = 'ui-' + randomUUID();

async function createFixture(db, today) {
  await db.beginTransaction();
  try {
    const insert = async (sql, values) => String((await db.query(sql, values)).insertId);
    const business = await insert('INSERT INTO businesses (slug,name,time_zone) VALUES (?,?,?)', [slug, 'Tarayıcı test salonu', zone]);
    const branch = await insert("INSERT INTO branches (business_id,slug,name) VALUES (?,'merkez','Merkez')", [business]);
    const service = await insert('INSERT INTO services (business_id,name) VALUES (?,?)', [business, serviceName]);
    const offer = await insert('INSERT INTO offerings (business_id,branch_id,service_id,duration_minutes,price_amount) VALUES (?,?,?,30,250)', [business, branch, service]);
    const staff = [];
    const weekdays = [2, 3].map(days => today.plus({days}).weekday - 1);
    for (const weekday of weekdays) {
      await db.query('INSERT INTO branch_weekly_hours (business_id,branch_id,weekday,start_minute,end_minute) VALUES (?,?,?,540,720)', [business, branch, weekday]);
    }
    for (const name of ['Ada Test', 'Bora Test']) {
      const id = await insert("INSERT INTO resources (business_id,kind,name) VALUES (?,'staff',?)", [business, name]);
      await db.query('INSERT INTO branch_resources (business_id,branch_id,resource_id) VALUES (?,?,?)', [business, branch, id]);
      await db.query('INSERT INTO offering_resources (business_id,branch_id,offering_id,resource_id) VALUES (?,?,?,?)', [business, branch, offer, id]);
      for (const weekday of weekdays) {
        await db.query('INSERT INTO resource_weekly_hours (business_id,branch_id,resource_id,weekday,start_minute,end_minute) VALUES (?,?,?,?,540,720)', [business, branch, id, weekday]);
      }
      staff.push(id);
    }
    await db.commit();
    return {business, branch, offer, staff};
  } catch (error) {
    await db.rollback();
    throw error;
  }
}

async function removeFixture(db, business) {
  await db.beginTransaction();
  try {
    const owners = await db.query('SELECT id FROM businesses WHERE id=? AND slug=? FOR UPDATE', [business, slug]);
    assert.equal(owners.length, 1, 'Test işletmesi doğrulanamadı');
    for (const table of ['reminder_outbox', 'appointment_manage_tokens', 'appointment_events',
      'resource_occupancies', 'appointment_item_resources', 'appointment_items', 'appointments', 'customers',
      'offering_resources', 'resource_weekly_hours', 'branch_weekly_hours', 'branch_resources',
      'resources', 'offerings', 'services', 'branches']) {
      await db.query('DELETE FROM ' + table + ' WHERE business_id=?', [business]);
    }
    const deleted = await db.query('DELETE FROM businesses WHERE id=? AND slug=?', [business, slug]);
    assert.equal(deleted.affectedRows, 1);
    await db.commit();
    console.log('PASS Test salonu ve bu salona ait veriler temizlendi.');
  } catch (error) {
    await db.rollback();
    throw error;
  }
}

async function assertBooking(db, fixture, startsAt, staff, version, status) {
  const rows = await db.query(`SELECT a.id,a.status,a.version,a.starts_at_utc,c.display_name,c.phone_e164
    FROM appointments a JOIN customers c ON c.business_id=a.business_id AND c.id=a.customer_id
    WHERE a.business_id=? AND a.branch_id=?`, [fixture.business, fixture.branch]);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.status, status);
  assert.equal(row.version, version);
  assert.equal(+row.starts_at_utc, startsAt);
  assert.equal(row.display_name, customerName);
  assert.equal(row.phone_e164, customerPhone);
  const occupied = await db.query('SELECT resource_id,starts_at_utc FROM resource_occupancies WHERE business_id=? AND appointment_id=?', [fixture.business, row.id]);
  if (status === 'cancelled') {
    assert.equal(occupied.length, 0);
  } else {
    assert.equal(occupied.length, 1);
    assert.equal(String(occupied[0].resource_id), staff);
    assert.equal(+occupied[0].starts_at_utc, startsAt);
  }
}

const action = (page, name) => page.locator('[data-act="' + name + '"]:visible').first().click();
const apiReply = (page, suffix, method, date) => page.waitForResponse(response => {
  const url = new URL(response.url());
  return url.pathname === '/api/v1/' + suffix && response.request().method() === method &&
    (!date || url.searchParams.get('date') === date);
});

async function selectSlot(page, endpoint, day, index) {
  const key = day.toISODate();
  const [result] = await Promise.all([apiReply(page, endpoint, 'GET', key), page.locator('[data-day="' + key + '"]').click()]);
  assert.equal(result.status(), 200, 'Müsaitlik isteği');
  const {slots} = await result.json();
  assert.ok(slots.length > index, 'Test vardiyası için beklenen saat dönmedi');
  const start = DateTime.fromISO(slots[index].startsAt, {zone});
  const slot = page.locator('[data-time="' + slots[index].startsAt + '"]');
  assert.equal((await slot.innerText()).trim(), start.toFormat('HH:mm'));
  await slot.click();
  return start.toMillis();
}

async function run() {
  const launchOptions = {headless:true, executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined};
  const today = DateTime.now().setZone(zone).startOf('day');
  const errors = [];
  const firstBrowser = await chromium.launch(launchOptions);
  let db, fixture, server, secondBrowser;
  try {
    db = await connect();
    fixture = await createFixture(db, today);
    server = createServer({secret:randomBytes(32).toString('hex')});
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/s/' + slug;
    const catalog = 'salons/' + slug;
    const createPage = async (browser, width) => {
      const page = await browser.newPage({locale:'tr-TR', timezoneId:'Pacific/Honolulu', viewport:{width, height:900}});
      page.on('pageerror', error => errors.push(error.name));
      return page;
    };
    const page = await createPage(firstBrowser, 390);
    await page.goto(base);
    const service = page.locator('[data-service="' + fixture.offer + '"]');
    assert.ok((await service.innerText()).includes(serviceName));
    await service.click();
    await action(page, 'next');
    await page.locator('[data-staff="' + fixture.staff[0] + '"]').click();
    await action(page, 'next');
    assert.equal(await page.locator('[data-day]').first().getAttribute('data-day'), today.toISODate());
    assert.equal(await page.locator('[data-time]').count(), 0, 'Tarih seçilmeden saat gösterildi');
    const firstStart = await selectSlot(page, catalog + '/availability', today.plus({days:2}), 0);
    await action(page, 'next');
    await page.locator('input[name=name]').fill(customerName);
    await page.locator('input[name=phone]').fill(customerPhone);
    // Lose the first confirmation after the server commits. The next click
    // must recover the original reservation and management link.
    let firstKey;
    await page.route('**/api/v1/salons/*/bookings', async route => {
      firstKey = route.request().headers()['idempotency-key'];
      const result = await route.fetch();
      assert.equal(result.status(), 201);
      await route.abort('failed');
    }, {times:1});
    await action(page, 'next');
    await page.getByRole('alert').waitFor();
    const [creation] = await Promise.all([apiReply(page, catalog + '/bookings', 'POST'), action(page, 'next')]);
    assert.equal(creation.status(), 201, 'Randevu oluşturma');
    assert.ok(firstKey && creation.request().headers()['idempotency-key'] === firstKey, 'Aynı oluşturma isteği için anahtar korundu');
    await page.waitForURL(url => /^#r=[\w-]+$/.test(url.hash));
    const link = page.url();
    await assertBooking(db, fixture, firstStart, fixture.staff[0], 1, 'confirmed');
    console.log('PASS Salonun güncel yerel tarihinden başlayan takvim, müsaitlik ve veritabanına randevu kaydı.');

    secondBrowser = await chromium.launch(launchOptions);
    const other = await createPage(secondBrowser, 1280);
    const [read] = await Promise.all([apiReply(other, 'me/booking', 'GET'), other.goto(link)]);
    assert.equal(read.status(), 200, 'Yeni tarayıcıda yönetim bağlantısı');
    await action(other, 'edit');
    await other.locator('[data-staff="' + fixture.staff[1] + '"]').click();
    await action(other, 'next');
    const movedStart = await selectSlot(other, 'me/booking/availability', today.plus({days:3}), 2);
    await action(other, 'next');
    const [move] = await Promise.all([apiReply(other, 'me/booking', 'PATCH'), action(other, 'next')]);
    assert.equal(move.status(), 200, 'Randevu taşıma');
    await assertBooking(db, fixture, movedStart, fixture.staff[1], 2, 'confirmed');
    assert.ok(other.url() === link, 'Yönetim bağlantısı değişti');
    await action(other, 'cancel');
    const [cancel] = await Promise.all([apiReply(other, 'me/booking', 'DELETE'), action(other, 'confirm-cancel')]);
    assert.equal(cancel.status(), 200, 'Randevu iptali');
    await assertBooking(db, fixture, movedStart, fixture.staff[1], 3, 'cancelled');
    await page.reload();
    await page.getByRole('heading', {name:/iptal edildi/i}).waitFor();
    assert.deepEqual(errors, [], 'Tarayıcı JavaScript hataları');
    console.log('PASS Bağımsız tarayıcıda yönetim bağlantısı, tarih ve kuaför değişikliği, iptal ve kapasitenin serbest bırakılması.');
  } finally {
    try {
      await Promise.all([firstBrowser.close(), secondBrowser?.close()]);
    } finally {
      try {
        if (server?.listening) await new Promise(resolve => server.close(resolve));
        if (fixture) await removeFixture(db, fixture.business);
      } finally {
        if (db) await db.end();
      }
    }
  }
}

run().catch(error => {
  console.error(String(error.message).replace(/#r=[\w-]+/g, '#r=[gizli]'));
  process.exitCode = 1;
});
