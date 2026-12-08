const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('../app.cjs');
const {listPlatformNotifications,retryPlatformNotification,trackVerificationMail}=require('./platform-notifications.cjs');

const date=new Date('2026-12-02T10:00:00Z');
const allowedPhone='+905551234567';
const outbound={id:9n,source:'appointment',channel:'whatsapp',status:'failed',purpose:'confirmation',
  businessId:1n,businessName:'Örnek',businessSlug:'ornek',appointmentId:8n,branchId:2n,recipient:'•••• 4567',
  appointmentVersion:1,currentVersion:1,appointmentStatus:'confirmed',eventStart:new Date(+date+3600000),
  currentStart:new Date(+date+3600000),createdAt:new Date(+date-60000),availableAt:date,nowUtc:date,
  phone:allowedPhone,customerPhone:allowedPhone,errorCode:'twilio_63016',attempts:1,retryCount:0};
const notifications={enabled:true,allows:phone=>phone===allowedPhone};

test('notification directory validates filters and exposes only masked data',async()=>{
  const conn={query:async(sql,args)=>{
    assert.match(sql,/verification_delivery_history/);
    assert.match(sql,/status IN \('sent','delivered'\)/);
    assert.ok(args.includes('Örn'));
    assert.ok(args.includes('whatsapp'));
    return [outbound];
  }};
  const page=await listPlatformNotifications(conn,{channel:'whatsapp',status:'sent',q:'Örn',scope:'business'},notifications);
  assert.equal(page.items[0].businessId,'1');
  assert.equal(page.items[0].recipient,'•••• 4567');
  assert.equal(page.items[0].retryable,true);
  assert.equal(JSON.stringify(page).includes(allowedPhone),false);
  await assert.rejects(listPlatformNotifications(conn,{before:'bad'},notifications),{status:400});
  await assert.rejects(listPlatformNotifications(conn,{channel:'im'},notifications),{status:400});
});

test('manual WhatsApp retry locks the current booking and preserves old failure in history',async()=>{
  let job={...outbound};
  const changes=[];
  const conn={beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},query:async(sql,args)=>{
    if(sql.includes('INSERT INTO platform_notification_retries')){changes.push(args);return {affectedRows:1};}
    if(sql.includes('UPDATE reminder_outbox')){job.status='pending';return {affectedRows:1};}
    if(sql.includes('JOIN appointments'))return [job];
    if(sql.includes('FROM appointments'))return [{id:job.appointmentId}];
    return [job];
  }};
  assert.deepEqual(await retryPlatformNotification(conn,'9','operator@example.test',notifications),{status:'pending'});
  assert.equal(changes.length,1);
  assert.ok(changes[0].includes('twilio_63016'));
  await assert.rejects(retryPlatformNotification(conn,'9','operator@example.test',notifications),{status:409});
  for(const patch of [{status:'unknown'},{currentVersion:2},{customerPhone:'+905551234568'},
    {createdAt:new Date(+date-3600000)},{retryCount:3}]){
    job={...outbound,...patch};
    await assert.rejects(retryPlatformNotification(conn,'9','operator@example.test',notifications),{status:409});
  }
  assert.equal(changes.length,1);
});

test('email history never stores raw recipients or verification codes',async()=>{
  const rows=[];
  const conn={query:async(sql,args)=>{assert.match(sql,/verification_delivery_history/);rows.push(args);}};
  const message={email:'operator@example.test',code:'123456',purpose:'business-signup',expiresInMinutes:5};
  await trackVerificationMail(conn,async()=>({accepted:[message.email]}))(message);
  await assert.rejects(trackVerificationMail(conn,async()=>{
    throw Object.assign(new Error('private SMTP details'),{responseCode:550});
  },'1')(message));
  await assert.rejects(trackVerificationMail(conn,async()=>{throw new Error('private transport error');})(message));
  const data=JSON.stringify(rows);
  assert.match(data,/business_signup_email/);
  assert.match(data,/sent.*failed.*unknown/);
  assert.doesNotMatch(data,/operator@|123456|private/);
});

test('notification history and retry require a platform session with same-origin writes',async t=>{
  const server=createServer({secret:'fixture-only-secret-at-least-32-bytes',
    open:async()=>assert.fail('Unauthorized request opened the database')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const url=origin+'/api/v1/platform/notifications';
  assert.equal((await fetch(url)).status,401);
  const submit=source=>fetch(url+'/9/retry',{method:'POST',headers:{Origin:source,'Content-Type':'application/json'},body:'{}'});
  assert.equal((await submit('https://external.example')).status,403);
  assert.equal((await submit(origin)).status,401);
});
