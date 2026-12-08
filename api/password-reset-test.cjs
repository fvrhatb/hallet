const {test}=require('node:test');
const assert=require('node:assert/strict');
const {matches}=require('./staff.cjs');
const {createVerificationMailer}=require('./mailer.cjs');
const {requestPasswordReset,confirmPasswordReset}=require('./password-reset.cjs');

const password='a sufficiently long new test password';
const email='registered@example.test';
const secret='password reset test signing secret only';
const fixedTime=Date.parse('2026-12-03T08:00:00Z');

function fixture() {
  const challenges=new Map();
  const account={id:7n,email,revision:'existing-credential'};
  const calls=[];
  const conn={
    beginTransaction:async()=>{}, commit:async()=>{}, rollback:async()=>{},
    async query(sql,params) {
      calls.push({sql,params});
      if(sql.startsWith('DELETE FROM password_reset_challenges'))return {};
      if(sql.startsWith('INSERT INTO password_reset_challenges')){
        const key=params[0].toString('hex');
        if(!challenges.has(key))challenges.set(key,{addressKey:params[0],attempts:0});
        return {};
      }
      if(sql.startsWith('SELECT') && sql.includes('FROM password_reset_challenges')){
        if(sql.includes('WHERE address_key'))return [challenges.get(params[0].toString('hex'))];
        return [...challenges.values()].filter(row=>row.requestHash?.equals(params[0]));
      }
      if(sql.startsWith('UPDATE password_reset_challenges SET request_hash=?')){
        const [requestHash,codeHash,panel,slug,accountId,credentialKey,expiresAt,sentAt,windowStart,sendCount,addressKey]=params;
        Object.assign(challenges.get(addressKey.toString('hex')),{requestHash,codeHash,panel,slug,accountId,credentialKey,
          expiresAt,sentAt,windowStart,sendCount,attempts:0});
        return {};
      }
      if(sql.startsWith('UPDATE password_reset_challenges SET attempts=')){
        challenges.get(params[0].toString('hex')).attempts++;
        return {};
      }
      if(sql.startsWith('UPDATE password_reset_challenges SET request_hash=NULL')){
        Object.assign(challenges.get(params[0].toString('hex')),{requestHash:null,codeHash:null,accountId:null,credentialKey:null});
        return {};
      }
      if(sql.includes('FROM customer_accounts a') || sql.includes('FROM users a')){
        if((params[0]===email || params[0]===account.id) && !account.disabled) return [account];
        if(sql.includes('r.google_email=?') && account.linkedSubject && params[1]===account.linkedEmail && !account.disabled){
          return [account];
        }
        return [];
      }
      if(sql.startsWith('UPDATE customer_accounts') || sql.startsWith('UPDATE users')){
        assert.equal(params[1],account.id);
        account.revision=params[0];
        return {affectedRows:1};
      }
      if(/^DELETE .* FROM (?:staff_auth_sessions|customer_sessions)/.test(sql) ||
        sql.startsWith('DELETE FROM customer_sessions'))return {};
      throw new Error('Unexpected SQL: '+sql);
    }
  };
  const platform={
    async lookupResetAccount(_conn,{email:inputEmail,accountId}) {
      if(inputEmail===email || accountId===String(account.id))return {...account,id:String(account.id)};
      return null;
    },
    async setResetPassword(_conn,match,hash) {
      assert.equal(match.id,String(account.id));
      account.revision=hash;
    }
  };
  let currentTime=fixedTime;
  const options={secret,platform,now:()=>currentTime};
  return {account,calls,advance:ms=>{currentTime+=ms;},
    request:(panel='customer',address=email,slug)=>requestPasswordReset(conn,{panel,email:address,slug},options),
    confirm:(requestId,code,newPassword=password,extras)=>confirmPasswordReset(conn,{requestId,code,password:newPassword},{...options,...extras})};
}

test('reset requests for unknown and existing accounts expose the same fields and throttling',async()=>{
  const f=fixture();
  const known=await f.request();
  const unknown=await f.request('customer','unknown@example.test');
  const contract=result=>{
    assert.match(result.response.requestId,/^[A-Za-z0-9_-]{43}$/);
    return {...result.response,requestId:'redacted'};
  };
  assert.deepEqual(contract(known),{requestId:'redacted',expiresIn:600,resendAfter:60});
  assert.deepEqual(contract(unknown),contract(known));
  assert.match(known.mail.code,/^\d{6}$/);
  assert.equal(known.mail.email,email);
  assert.equal(unknown.mail,null);
  await assert.rejects(f.request(),{status:429,code:'PASSWORD_RESET_THROTTLED'});
  await assert.rejects(f.request('customer','unknown@example.test'),{status:429,code:'PASSWORD_RESET_THROTTLED'});
  await assert.rejects(f.confirm(unknown.response.requestId,known.mail.code),{status:400,code:'PASSWORD_RESET_INVALID_CODE'});
});

test('only the current code changes the password, consumes the challenge and revokes account sessions',async()=>{
  const f=fixture();
  const first=await f.request();
  f.advance(61_000);
  const second=await f.request();
  await assert.rejects(f.confirm(first.response.requestId,first.mail.code),{status:400,code:'PASSWORD_RESET_INVALID_CODE'});
  const result=await f.confirm(second.response.requestId,second.mail.code);
  assert.equal(result.email,email);
  assert.equal(await matches(password,f.account.revision),true);
  assert.ok(f.calls.some(({sql})=>sql.startsWith('DELETE FROM customer_sessions')));
  assert.ok(f.calls.some(({sql})=>sql.startsWith('DELETE linked FROM staff_auth_sessions') &&
    sql.includes('source.token_hash=h.customer_token_hash') && sql.includes('a.google_sub=c.google_sub')));
  await assert.rejects(f.confirm(second.response.requestId,second.mail.code),{status:400,code:'PASSWORD_RESET_INVALID_CODE'});
});

test('expired, rate limited and superseded credentials do not change the password',async()=>{
  const f=fixture();
  let current=await f.request();
  const wrong=current.mail.code==='000000'?'000001':'000000';
  for(let attempt=0;attempt<5;attempt++){
    await assert.rejects(f.confirm(current.response.requestId,wrong),{status:400,code:'PASSWORD_RESET_INVALID_CODE'});
  }
  await assert.rejects(f.confirm(current.response.requestId,current.mail.code),{status:429,code:'PASSWORD_RESET_ATTEMPTS'});
  f.advance(61_000);
  current=await f.request();
  f.advance(600_000);
  await assert.rejects(f.confirm(current.response.requestId,current.mail.code),{status:400,code:'PASSWORD_RESET_INVALID_CODE'});
  current=await f.request();
  f.account.revision='changed since request';
  await assert.rejects(f.confirm(current.response.requestId,current.mail.code),{status:400,code:'PASSWORD_RESET_INVALID_CODE'});
  assert.equal(f.account.revision,'changed since request');
});

test('personnel and owner share a recovery cooldown, while platform credentials use their own scope',async()=>{
  const f=fixture();
  const staff=await f.request('staff',email,'ornek-salon');
  await assert.rejects(f.request('owner',email,'other'),{status:429,code:'PASSWORD_RESET_THROTTLED'});
  await f.confirm(staff.response.requestId,staff.mail.code);
  assert.ok(f.calls.some(({sql})=>sql.includes("m.role='staff'") && sql.includes('b.slug=?')));
  assert.ok(f.calls.some(({sql})=>sql.includes('DELETE s FROM staff_auth_sessions')));
  assert.ok(f.calls.some(({sql})=>sql.startsWith('DELETE linked FROM customer_sessions') &&
    sql.includes('source.browser_id=h.id') && sql.includes('a.google_sub=c.google_sub')));
  const platform=await f.request('platform');
  await f.confirm(platform.response.requestId,platform.mail.code);
  assert.equal(await matches(password,f.account.revision),true);
});

test('an owner can receive a recovery code at their verified linked Gmail, including Gmail aliases',async()=>{
  const f=fixture();
  f.account.linkedEmail='recoverymail@gmail.com';
  f.account.linkedSubject='verified-google-identity';
  const first=await f.request('owner','Recovery.Mail+test@googlemail.com','ornek-salon');
  assert.equal(first.mail?.email,f.account.linkedEmail);
  await assert.rejects(f.request('staff','recoverymail@gmail.com','ornek-salon'),{status:429,code:'PASSWORD_RESET_THROTTLED'});
  assert.deepEqual(await f.confirm(first.response.requestId,first.mail.code),{email:f.account.linkedEmail});
  assert.equal(await matches(password,f.account.revision),true);
});

test('unlinking Gmail invalidates its recovery code and the primary login email still works',async()=>{
  const f=fixture();
  f.account.linkedEmail='recoverymail@gmail.com';
  const pending=await f.request('staff',f.account.linkedEmail);
  assert.equal(pending.mail,null);
  f.account.linkedSubject='verified-google-identity';
  f.advance(61_000);
  const linked=await f.request('staff',f.account.linkedEmail);
  assert.equal(linked.mail?.email,f.account.linkedEmail);
  f.account.linkedSubject=null;
  await assert.rejects(f.confirm(linked.response.requestId,linked.mail.code),{status:400,code:'PASSWORD_RESET_INVALID_CODE'});
  const primary=await f.request('staff',email);
  assert.equal(primary.mail?.email,email);
  assert.deepEqual(await f.confirm(primary.response.requestId,primary.mail.code),{email});
});

test('a customer challenge stays unused when maintenance blocks recovery',async()=>{
  const f=fixture();
  const started=await f.request();
  await assert.rejects(f.confirm(started.response.requestId,started.mail.code,password,{maintenanceMessage:'Planlı bakım'}),
    {status:503,code:'PLATFORM_MAINTENANCE'});
  await f.confirm(started.response.requestId,started.mail.code);
  assert.equal(await matches(password,f.account.revision),true);
});

test('legacy personnel mailboxes keep their internationalized identity and reject address lists',async()=>{
  const f=fixture();
  assert.match((await f.request('staff','çalışan@example.test')).response.requestId,/^[A-Za-z0-9_-]{43}$/);
  await assert.rejects(f.request('staff','x@example.test,registered@example.test'),{status:400});
});

test('Hallet recovery mail includes an inline logo and the temporary code, and the change notice contains neither secret',async()=>{
  const sent=[];
  const mailer=createVerificationMailer({SMTP_HOST:'smtp.example.test',SMTP_USER:'test@example.test',SMTP_PASS:'fixture'},
    {createTransport:()=>({sendMail:async message=>sent.push(message)})});
  await mailer.sendCode({email,code:'001245',expiresInMinutes:10,purpose:'password-reset'});
  await mailer.sendPasswordChanged({email});
  assert.match(sent[0].subject,/parola sıfırlama/i);
  assert.match(sent[0].text,/001245/);
  assert.match(sent[0].html,/10 dakika/);
  assert.match(sent[0].attachments[0].cid,/hallet-logo/);
  assert.doesNotMatch(sent[1].text,/001245|a sufficiently long/);
  assert.match(sent[1].subject,/parolanız değiştirildi/i);
});
