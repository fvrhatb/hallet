const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { connect } = require('./connection.cjs');

// Only the small calendar needed by both sessions is committed. All other
// samples run inside transactions that are rolled back, even after failure.
async function verify() {
  const db = await connect();
  let other;
  let fixtureCommitted = false;
  let business;
  let branch;
  let resource;
  const token = randomUUID();
  const s = '2035-03-02 10:00:00';
  const middle = '2035-03-02 10:15:00';
  const e = '2035-03-02 10:30:00';
  const later = '2035-03-02 11:00:00';
  try {
    other = await connect();
    await db.beginTransaction();
    business = (await db.query("INSERT INTO businesses (slug,name) VALUES (?,?)", ['check-' + token,'Doğrulama'])).insertId;
    branch = (await db.query("INSERT INTO branches (business_id,slug,name) VALUES (?,'merkez','Merkez')", [business])).insertId;
    resource = (await db.query("INSERT INTO resources (business_id,kind,name) VALUES (?,'staff','Test çalışanı')", [business])).insertId;
    await db.query('INSERT INTO branch_resources (business_id,branch_id,resource_id) VALUES (?,?,?)', [business,branch,resource]);
    await db.commit();
    fixtureCommitted = true;

    await db.beginTransaction();
    const otherSalon = (await db.query('INSERT INTO businesses (slug,name) VALUES (?,?)', ['other-' + token,'İkinci salon'])).insertId;
    const customer = (await db.query("INSERT INTO customers (business_id,display_name) VALUES (?,?)", [otherSalon,'Örnek 💈'])).insertId;
    const key = 'check-' + token;
    const booking = 'INSERT INTO appointments (business_id,branch_id,customer_id,source,idempotency_key,request_hash,starts_at_utc,ends_at_utc) VALUES (?,?,?,\'walk_in\',?,UNHEX(SHA2(?,256)),?,?)';
    await assert.rejects(db.query(booking,[business,branch,customer,key,key,s,e]), err => err.errno === 1452);
    const appointment = (await db.query(booking,[business,branch,null,key,key,s,e])).insertId;
    await assert.rejects(db.query(booking,[business,branch,null,key,key,s,e]), err => err.errno === 1062);
    const service = (await db.query("INSERT INTO services (business_id,name) VALUES (?,'Kesim')",[business])).insertId;
    const offering = (await db.query('INSERT INTO offerings (business_id,branch_id,service_id,duration_minutes,price_amount) VALUES (?,?,?,30,250)',[business,branch,service])).insertId;
    const rule = "INSERT INTO offering_capacity_rules (business_id,branch_id,offering_id,resource_kind,start_offset_minutes,end_offset_minutes,units_required) VALUES (?,?,?,'staff',?,?,1)";
    await db.query(rule,[business,branch,offering,0,10]);
    await db.query(rule,[business,branch,offering,20,30]);
    await assert.rejects(db.query(rule,[business,branch,offering,30,20]), err => err.errno === 4025);
    const foreignPolicy = (await db.query("INSERT INTO business_policy_versions (business_id,policy_kind,revision,body,effective_at_utc) VALUES (?,'cancellation',1,'Test koşulu',?)",[otherSalon,s])).insertId;
    await assert.rejects(db.query('INSERT INTO appointment_policy_records (business_id,branch_id,appointment_id,policy_version_id) VALUES (?,?,?,?)',[business,branch,appointment,foreignPolicy]), err => err.errno === 1452);
    const tokenSql = 'INSERT INTO appointment_manage_tokens (business_id,branch_id,appointment_id,token_digest,created_at_utc,expires_at_utc) VALUES (?,?,?,UNHEX(SHA2(?,256)),?,?)';
    await db.query(tokenSql,[business,branch,appointment,token,s,e]);
    await assert.rejects(db.query(tokenSql,[business,branch,appointment,token,s,e]), err => err.errno === 1062);
    await db.query('INSERT INTO offering_resources (business_id,branch_id,offering_id,resource_id) VALUES (?,?,?,?)',[business,branch,offering,resource]);
    const item = (await db.query("INSERT INTO appointment_items (business_id,branch_id,appointment_id,offering_id,position,service_name,duration_minutes,price_mode,price_amount,starts_at_utc,ends_at_utc) VALUES (?,?,?,?,1,?,30,'fixed',250,?,?)",[business,branch,appointment,offering,'Saç kesimi 💈',s,e])).insertId;
    await db.query('INSERT INTO appointment_item_resources (business_id,branch_id,appointment_id,item_id,offering_id,resource_id,starts_at_utc,ends_at_utc) VALUES (?,?,?,?,?,?,?,?)',[business,branch,appointment,item,offering,resource,s,e]);
    await db.query("INSERT INTO resource_occupancies (business_id,branch_id,resource_id,occupancy_kind,appointment_id,item_id,starts_at_utc,ends_at_utc) VALUES (?,?,?,'appointment',?,?,?,?)",[business,branch,resource,appointment,item,s,e]);
    await db.query("INSERT INTO appointment_events (business_id,branch_id,appointment_id,appointment_version,event_type,status,starts_at_utc,ends_at_utc,actor_kind) VALUES (?,?,?,1,'created','confirmed',?,?,'system')",[business,branch,appointment,s,e]);
    const remind = "INSERT INTO reminder_outbox (business_id,branch_id,appointment_id,appointment_version,reminder_key,channel,available_at_utc) VALUES (?,?,?,?, 'day_before','sms',?)";
    await db.query(remind,[business,branch,appointment,1,s]);
    await assert.rejects(db.query(remind,[business,branch,appointment,1,s]), err => err.errno === 1062);
    await assert.rejects(db.query(remind,[business,branch,appointment,2,s]), err => err.errno === 1452);
    await db.query('UPDATE offerings SET price_amount=350 WHERE business_id=? AND id=?',[business,offering]);
    const [snapshot] = await db.query('SELECT service_name,price_amount FROM appointment_items WHERE business_id=? AND id=?',[business,item]);
    assert.equal(snapshot.service_name,'Saç kesimi 💈');
    assert.equal(Number(snapshot.price_amount),250);
    const block = "INSERT INTO resource_occupancies (business_id,branch_id,resource_id,occupancy_kind,starts_at_utc,ends_at_utc) VALUES (?,?,?,'time_off',?,?)";
    const blockSlot = (conn, where, start, end) => conn.query(block,[business,where,resource,start,end]);
    await blockSlot(db,branch,e,later);
    const secondBranch = (await db.query("INSERT INTO branches (business_id,slug,name) VALUES (?,'diger','Diğer')",[business])).insertId;
    await db.query('INSERT INTO branch_resources (business_id,branch_id,resource_id) VALUES (?,?,?)',[business,secondBranch,resource]);
    await assert.rejects(blockSlot(db,secondBranch,middle,e), err => err.errno === 1062);
    await db.query('SAVEPOINT before_move');
    await db.query('DELETE FROM resource_occupancies WHERE business_id=? AND appointment_id=?',[business,appointment]);
    await assert.rejects(blockSlot(db,branch,middle,later), err => err.errno === 1062);
    await db.query('ROLLBACK TO SAVEPOINT before_move');
    const [kept] = await db.query('SELECT COUNT(*) AS n FROM resource_occupancies WHERE business_id=? AND appointment_id=?',[business,appointment]);
    assert.equal(Number(kept.n),1);
    await db.rollback();
    console.log('PASS: salon yalıtımı, tekrarlanan istek, hizmet ve kaynak zinciri, Türkçe/emoji, bitişik saat, şubeler arası çakışma, başarısız taşımada eski yer, hatırlatma sürümü ve tekrarı.');
    console.log('PASS: iki parçalı hizmet kapasitesi, ters aralık, işletmeye özgü koşullar, yönetim anahtarı benzersizliği ve ilk alınan fiyat.');

    // Two transactions competing for the same resource, with different starts.
    await db.beginTransaction();
    await other.beginTransaction();
    await blockSlot(db,branch,s,e);
    const competing = blockSlot(other,branch,middle,later).then(
      () => ({ accepted: true }), error => ({ error })
    );
    await db.commit();
    const result = await competing;
    assert.equal(result.error?.errno,1062,'İkinci oturumun çakışan kaydı reddedilmeli.');
    await other.rollback();
    console.log('PASS: iki ayrı TLS oturumunda çakışan zaman aralığı reddedildi.');
  } finally {
    try {
      if (other) await other.rollback();
      await db.rollback();
      if (fixtureCommitted) {
        await db.beginTransaction();
        await db.query('DELETE FROM resource_occupancies WHERE business_id=?',[business]);
        await db.query('DELETE FROM branch_resources WHERE business_id=?',[business]);
        await db.query('DELETE FROM resources WHERE business_id=? AND id=?',[business,resource]);
        await db.query('DELETE FROM branches WHERE business_id=? AND id=?',[business,branch]);
        const removed = await db.query('DELETE FROM businesses WHERE id=? AND slug=?',[business,'check-' + token]);
        assert.equal(removed.affectedRows,1);
        await db.commit();
        console.log('PASS: deneme kayıtları temizlendi.');
      }
    } finally {
      if (other) await other.end();
      await db.end();
    }
  }
}

verify().catch(error => {
  console.error(error.code || 'VERIFY_ERROR', error.text || error.message);
  process.exitCode = 1;
});
