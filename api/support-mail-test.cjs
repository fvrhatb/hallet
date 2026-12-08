const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createVerificationMailer}=require('./mailer.cjs');
const {dispatchSupportReply,runSupportMailQueue}=require('./support-mail.cjs');

const messageInput={email:'fixture@example.test',ticketId:'14',subject:'Randevu & <ayarlar>',businessSlug:'fixture-salon'};

test('support SMTP uses the existing sender, escaped HTML, logo and a safe ticket link',async()=>{
  let delivered;
  const config={SMTP_HOST:'smtp.example.test',SMTP_USER:'noreply@example.test',SMTP_PASS:'test-only',HALLET_PUBLIC_ORIGIN:'https://randevu.example.com'};
  const mailer=createVerificationMailer(config,{createTransport:options=>{
    assert.equal(options.host,config.SMTP_HOST);
    return {async sendMail(message){delivered=message;return {accepted:[messageInput.email]};}};
  }});
  await mailer.sendSupportReply({...messageInput,body:'Private thread text'});
  assert.deepEqual(delivered.from,{name:'Hallet',address:'noreply@example.test'});
  assert.equal(delivered.to,messageInput.email);
  assert.match(delivered.subject,/Destek talebiniz yanıtlandı.*#14/);
  assert.match(delivered.html,/Randevu &amp; &lt;ayarlar&gt;/);
  assert.match(delivered.html,/cid:hallet-logo@hallet\.local/);
  assert.match(delivered.html,/https:\/\/randevu\.example\.com\/isletme\/fixture-salon\?destek=14#destek/);
  assert.match(delivered.text,/https:\/\/randevu\.example\.com\/isletme\/fixture-salon\?destek=14#destek/);
  assert.doesNotMatch(delivered.html+delivered.text,/Private thread text/);
  await assert.rejects(mailer.sendSupportReply({...messageInput,businessSlug:'//evil.example'}));
  await assert.rejects(mailer.sendSupportReply({...messageInput,email:'fixture@example.test,extra@example.test'}));
});

function queue(){
  const job={id:1n,status:'pending',attempts:0,ready:true,lastError:null,eligibleEmail:messageInput.email,...messageInput};
  const conn={async query(sql,args=[]){
    if(sql.includes("status='unknown',last_error_code='lease_expired'")){
      if(job.status==='processing'&&job.expired){
        job.status='unknown';
        job.lastError='lease_expired';
        return {affectedRows:1};
      }
      return {affectedRows:0};
    }
    if(sql.includes("SET status='processing'")){
      if(args[0]!==job.id||job.status!=='pending'||!job.ready)return {affectedRows:0};
      job.status='processing';
      job.attempts++;
      return {affectedRows:1};
    }
    if(sql.includes('JOIN support_messages'))return [{...job}];
    if(sql.includes('FROM memberships m JOIN support_tickets t'))return [{email:job.eligibleEmail}];
    if(sql.includes('SET status=?,last_error_code=?')){
      const [status,code,retryDelay,,,attempts]=args;
      if(job.status!=='processing'||job.attempts!==attempts)return {affectedRows:0};
      Object.assign(job,{status,lastError:code,retryDelay,ready:false});
      return {affectedRows:1};
    }
    if(sql.includes('SELECT status FROM support_reply_mail')){
      return args[0]===job.id?[{status:job.status}]:[];
    }
    if(sql.includes('ORDER BY available_at_utc,message_id'))return job.status==='pending'&&job.ready?[{id:job.id}]:[];
    assert.fail('Unexpected SQL: '+sql);
  }};
  return {conn,job};
}

test('direct and queued delivery claim each reply once and distinguish accepted from delivered',async()=>{
  const {conn,job}=queue();
  let release;
  const waiting=new Promise(resolve=>{release=resolve;});
  let calls=0;
  const mailer={ready:true,async sendSupportReply(input){
    calls++;
    assert.deepEqual(input,messageInput);
    await waiting;
    return {accepted:[messageInput.email]};
  }};
  const sending=dispatchSupportReply(conn,mailer,1n);
  assert.equal(await dispatchSupportReply(conn,mailer,1n),'processing');
  const during=await runSupportMailQueue(conn,{mailer,limit:4});
  assert.equal(during.sent,0);
  release();
  assert.equal(await sending,'sent');
  assert.equal(await dispatchSupportReply(conn,mailer,1n),'sent');
  assert.equal(await dispatchSupportReply(conn,mailer,82n),null);
  assert.equal(job.attempts,1);
  assert.equal(calls,1);
});

test('known SMTP rejection is retried at most twice and permanent failure is retained',async()=>{
  const {conn,job}=queue();
  const mailer={ready:true,async sendSupportReply(){throw Object.assign(Error('SMTP details'),{responseCode:451});}};
  assert.equal((await runSupportMailQueue(conn,{mailer})).pending,1);
  assert.equal(job.retryDelay,60);
  assert.equal(job.lastError,'smtp_451');
  assert.equal(await dispatchSupportReply(conn,mailer,1n),'pending');
  assert.equal(job.attempts,1);
  job.ready=true;
  assert.equal((await runSupportMailQueue(conn,{mailer})).pending,1);
  assert.equal(job.retryDelay,120);
  job.ready=true;
  assert.equal((await runSupportMailQueue(conn,{mailer})).failed,1);
  assert.equal(job.attempts,3);
  const permanent=queue();
  assert.equal(await dispatchSupportReply(permanent.conn,{ready:true,async sendSupportReply(){
    throw Object.assign(Error('SMTP details'),{responseCode:550});
  }},1n),'failed');
  assert.equal(permanent.job.lastError,'smtp_550');
});

test('unknown SMTP outcomes and expired leases never send again',async()=>{
  const {conn,job}=queue();
  const mailer={ready:true,async sendSupportReply(){throw new Error('socket timed out: private value');}};
  assert.equal(await dispatchSupportReply(conn,mailer,1n),'unknown');
  assert.equal(job.lastError,'smtp_unconfirmed');
  assert.equal(await dispatchSupportReply(conn,mailer,1n),'unknown');
  assert.equal(job.attempts,1);
  Object.assign(job,{status:'processing',expired:true});
  assert.equal((await runSupportMailQueue(conn,{mailer})).unknown,1);
  assert.equal(job.lastError,'lease_expired');
  assert.equal(job.attempts,1);
  const disabled=queue();
  assert.equal(await dispatchSupportReply(disabled.conn,{ready:false},1n),'pending');
  assert.equal(disabled.job.attempts,0);
});

test('support mail stops if the queued recipient no longer manages the business',async()=>{
  const {conn,job}=queue();
  job.eligibleEmail='another@example.test';
  const mailer={ready:true,async sendSupportReply(){assert.fail('Old recipient received a notification');}};
  assert.equal(await dispatchSupportReply(conn,mailer,1n),'failed');
  assert.equal(job.lastError,'recipient_changed');
});
