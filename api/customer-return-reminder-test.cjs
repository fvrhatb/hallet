const {test}=require('node:test');
const assert=require('node:assert/strict');
const {customerApi}=require('./customer-routes.cjs');
const {createVerificationMailer}=require('./mailer.cjs');
const {saveCommunication,queueReturnReminders,runCustomerReturnMail}=require('./customer-return-reminders.cjs');
const {connect}=require('../database/connection.cjs');
const {randomBytes,randomUUID}=require('node:crypto');

test('communication preferences require a customer session',async()=>{
  await assert.rejects(()=>customerApi(null,{headers:{},method:'GET'},null,'customerCommunication',{},
    {environmentScope:'local'}),{status:401});
});

test('return reminder uses the account-owned repeat link and includes an email preferences link',async()=>{
  let mail;
  const mailer=createVerificationMailer({SMTP_HOST:'smtp.example.com',SMTP_USER:'noreply@example.com',SMTP_PASS:'test',HALLET_PUBLIC_ORIGIN:'https://randevu.example.com'},
    {createTransport:()=>({sendMail:message=>{mail=message;}})});
  const reminder={email:'customer@example.com',appointmentId:'42',businessSlug:'ornek-salon',
    businessName:'Örnek & Co',branchName:'Merkez Şube',staffName:'Örnek Personel',serviceName:'Saç Kesimi'};
  await mailer.sendReturnReminder(reminder);
  assert.equal(mail.to,'customer@example.com');
  for(const value of ['Örnek & Co','Merkez Şube','Örnek Personel','Saç Kesimi'])assert.ok(mail.text.includes(value));
  assert.ok(mail.html.includes('Örnek &amp; Co'));
  assert.ok(mail.text.includes('https://randevu.example.com/s/ornek-salon?repeat=42'));
  assert.ok(mail.text.includes('https://randevu.example.com/hesabim#iletisim'));
  assert.equal(mail.attachments[0].filename,'hallet-wordmark.png');
  assert.match(mail.attachments[0].path,/public[/\\]brand[/\\]hallet-wordmark\.png$/);
  await mailer.sendReturnReminder(reminder,{local:true});
  assert.ok(mail.text.includes('http://127.0.0.1:3000/s/ornek-salon?repeat=42'));
});

test('the database worker honors the three-week window, consent and later bookings, and sends only once',
  {skip:process.env.HALLET_RETURN_DB_TEST!=='1'},async()=>{
    const conn=await connect();
    const scope='rt-'+randomBytes(9).toString('hex');
    const slug='return-test-'+randomUUID();
    const email=slug+'@example.invalid';
    const sent=[];
    let concurrentBooking;
    let competitor;
    const mailer={ready:true,async sendReturnReminder(message){
      if(concurrentBooking)await assert.rejects(concurrentBooking,{code:'ER_LOCK_WAIT_TIMEOUT'});
      sent.push(message);
      return {accepted:[message.email]};
    }};
    const run=()=>runCustomerReturnMail(conn,{mailer,environmentScope:scope});
    const insert=async(sql,args)=>(await conn.query(sql,args)).insertId;
    let business;
    try{
      business=await insert('INSERT INTO businesses (slug,name) VALUES (?,?)',[slug,'Dönüş testi']);
      const branch=await insert("INSERT INTO branches (business_id,slug,name) VALUES (?,'merkez','Merkez')",[business]);
      const service=await insert("INSERT INTO services (business_id,name) VALUES (?,'Saç Kesimi')",[business]);
      const offering=await insert(`INSERT INTO offerings (business_id,branch_id,service_id,duration_minutes,price_amount)
        VALUES (?,?,?,30,100)`,[business,branch,service]);
      const resource=await insert("INSERT INTO resources (business_id,kind,name) VALUES (?,'staff','Test Kuaför')",[business]);
      await conn.query('INSERT INTO branch_resources (business_id,branch_id,resource_id) VALUES (?,?,?)',[business,branch,resource]);
      await conn.query('INSERT INTO offering_resources (business_id,branch_id,offering_id,resource_id) VALUES (?,?,?,?)',[business,branch,offering,resource]);
      const customer=await insert("INSERT INTO customers (business_id,display_name) VALUES (?,'Test Müşteri')",[business]);
      const account=await insert('INSERT INTO customer_accounts (email,google_sub) VALUES (?,?)',[email,slug]);
      async function book(status,age,withAccount=true,tag=scope){
        const end=new Date(Date.now()-age*3_600_000),start=new Date(+end-1_800_000);
        const appointment=await insert(`INSERT INTO appointments (business_id,branch_id,customer_id,source,status,idempotency_key,request_hash,starts_at_utc,ends_at_utc)
          VALUES (?,?,?,'web',?,?,?,?,?)`,[business,branch,customer,status,randomBytes(32),randomBytes(32),start,end]);
        if(withAccount)await conn.query('INSERT INTO customer_appointments (appointment_id,account_id) VALUES (?,?)',[appointment,account]);
        if(tag)await conn.query(`INSERT INTO telegram_appointment_scope (business_id,branch_id,appointment_id,environment_scope)
          VALUES (?,?,?,?)`,[business,branch,appointment,tag]);
        const item=await insert(`INSERT INTO appointment_items (business_id,branch_id,appointment_id,offering_id,position,service_name,
          duration_minutes,price_mode,price_amount,starts_at_utc,ends_at_utc) VALUES (?,?,?,?,1,'Saç Kesimi',30,'fixed',100,?,?)`,
        [business,branch,appointment,offering,start,end]);
        await conn.query(`INSERT INTO appointment_item_resources (business_id,branch_id,appointment_id,item_id,offering_id,resource_id,
          starts_at_utc,ends_at_utc) VALUES (?,?,?,?,?,?,?,?)`,[business,branch,appointment,item,offering,resource,start,end]);
        return appointment;
      }
      const due=await book('completed',505);
      const newerCompleted=await book('completed',502);
      await book('completed',530);
      await book('completed',505,false);
      await book('cancelled',505);
      await book('completed',505,true,null);
      await book('completed',505,true,'other-test-environment');
      assert.equal((await run()).sent,0);
      const allow=async()=>{
        await saveCommunication(conn,account,scope,{returnReminderEmail:true});
        await conn.query(`UPDATE customer_communication_preferences SET return_email_enabled_at_utc=TIMESTAMPADD(DAY,-2,UTC_TIMESTAMP(6))
          WHERE account_id=? AND environment_scope=?`,[account,scope]);
      };
      await allow();
      assert.equal((await run()).sent,0,'a completed later visit supersedes the due reminder');
      await conn.query("UPDATE appointments SET status='cancelled' WHERE id=?",[newerCompleted]);
      const next=await book('confirmed',-24);
      assert.equal((await run()).pending,1,'a later booking must pause the reminder even if it already exists when due');
      assert.equal(sent.length,0);
      await conn.query("UPDATE appointments SET status='cancelled' WHERE id=?",[next]);
      await conn.query('UPDATE customer_return_mail SET available_at_utc=UTC_TIMESTAMP(6) WHERE appointment_id=?',[due]);
      await saveCommunication(conn,account,scope,{returnReminderEmail:false});
      assert.equal((await run()).cancelled,1);
      assert.equal(sent.length,0);
      await allow();
      await conn.query('DELETE FROM customer_return_mail WHERE appointment_id=?',[due]);
      await queueReturnReminders(conn,scope,12);
      const rebooked=await book('confirmed',-0.25);
      assert.equal((await run()).pending,1,'a visit already in progress pauses an existing reminder');
      assert.equal(sent.length,0);
      await conn.query('UPDATE appointments SET starts_at_utc=TIMESTAMPADD(HOUR,-531,UTC_TIMESTAMP(6)),ends_at_utc=TIMESTAMPADD(HOUR,-530,UTC_TIMESTAMP(6)) WHERE id=?',[due]);
      await conn.query("UPDATE appointments SET status='cancelled' WHERE id=?",[rebooked]);
      await conn.query('UPDATE customer_return_mail SET available_at_utc=UTC_TIMESTAMP(6) WHERE appointment_id=?',[due]);
      const unlinked=await book('confirmed',-72,false);
      competitor=await connect();
      await competitor.query('SET SESSION innodb_lock_wait_timeout=1');
      concurrentBooking=()=>competitor.query('INSERT INTO customer_appointments (appointment_id,account_id) VALUES (?,?)',[unlinked,account]);
      assert.equal((await run()).sent,1,'a previously paused reminder becomes eligible even after the normal discovery window');
      concurrentBooking=undefined;
      assert.equal((await run()).sent,0);
      const [delivery]=await conn.query('SELECT status,attempts FROM customer_return_mail WHERE appointment_id=?',[due]);
      assert.deepEqual(delivery,{status:'sent',attempts:1});
      assert.deepEqual(sent,[{appointmentId:due,email,businessSlug:slug,businessName:'Dönüş testi',branchName:'Merkez',
        serviceName:'Saç Kesimi',staffName:'Test Kuaför'}]);
      await conn.query('DELETE FROM customer_return_mail WHERE appointment_id=?',[due]);
      await conn.query('UPDATE appointments SET version=2,created_at_utc=TIMESTAMPADD(DAY,-3,UTC_TIMESTAMP(6)) WHERE id=?',[rebooked]);
      await conn.query(`INSERT INTO appointment_events (business_id,branch_id,appointment_id,appointment_version,event_type,status,
        starts_at_utc,ends_at_utc,actor_kind) SELECT business_id,branch_id,id,version,'status_changed','cancelled',starts_at_utc,ends_at_utc,'customer'
        FROM appointments WHERE id=?`,[rebooked]);
      await queueReturnReminders(conn,scope,12);
      const [recovered]=await conn.query('SELECT status FROM customer_return_mail WHERE appointment_id=?',[due]);
      assert.equal(recovered?.status,'pending','a recent cancellation can recover a reminder that missed its original discovery window');
    }finally{
      try{
        if(business){
          for(const table of ['appointment_item_resources','appointment_items','appointment_events','appointments','customers','offering_resources',
            'branch_resources','resources','offerings','services','branches']){
            await conn.query('DELETE FROM '+table+' WHERE business_id=?',[business]);
          }
          await conn.query('DELETE FROM businesses WHERE id=? AND slug=?',[business,slug]);
        }
        await conn.query('DELETE FROM customer_accounts WHERE email=?',[email]);
      }finally{await Promise.all([conn.end(),competitor?.end()]);}
    }
  });
