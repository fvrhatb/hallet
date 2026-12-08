const test=require('node:test');
const assert=require('node:assert/strict');
const {PNG}=require('pngjs');
const {readAccount,saveAccount,requestGoogleEmail,confirmGoogleEmail,normalizeGoogleEmail}=require('./account.cjs');

const member={id:'31',business_id:'41'};
const otherMember={id:'32',business_id:'42'};
const secret='personel-hesabi-icin-ornek-test-anahtari';
const alternate='testuser@gmail.com';
const pngUrl=bytes=>'data:image/png;base64,'+bytes.toString('base64');

function fixture() {
  const profiles=new Map(),challenges=new Map();
  const users=new Map([
    ['31',{id:'51',businessId:'41',email:'personel@example.test',fallback:'Deneme Personel'}],
    ['32',{id:'52',businessId:'42',email:'admin@example.test',fallback:'Deneme Yönetici'}]
  ]);
  let inTransaction=false;
  const conn={
    async beginTransaction(){assert.ok(!inTransaction);inTransaction=true;},
    async commit(){assert.ok(inTransaction);inTransaction=false;},
    async rollback(){assert.ok(inTransaction);inTransaction=false;},
    async query(sql,args) {
      if(sql.includes('FROM memberships')) {
        const user=users.get(String(args[0]));
        if(!user || user.businessId!==String(args[1]))return [];
        const profile=profiles.get(user.id);
        return [{id:user.id,email_key:user.email,displayName:profile?.displayName || user.fallback,
          primaryEmail:user.email,googleEmail:profile?.googleEmail || null,avatarPng:profile?.avatar || null}];
      }
      const current=String(args[0]);
      if(sql.includes('INSERT INTO user_accounts')){
        const previous=profiles.get(current) || {};
        if(args.length===4)profiles.set(current,{...previous,displayName:args[1],avatar:args[3]?args[2]:previous.avatar});
        else profiles.set(current,previous);
        return {};
      }
      if(sql.includes('SELECT google_email')){
        return [{googleEmail:profiles.get(current)?.googleEmail || null}];
      }
      if(sql.includes('UPDATE user_accounts')){
        const email=args[1],userId=String(args[2]);
        const duplicate=[...profiles].some(([id,row])=>id!==userId && row.googleEmail===email);
        if(duplicate)throw Object.assign(new Error('duplicate'),{errno:1062});
        const previous=profiles.get(userId);
        profiles.set(userId,{...previous,googleEmail:email,googleSub:previous.googleEmail===args[0]?previous.googleSub:null});
        return {};
      }
      if(sql.includes('FROM user_google_challenges')){
        return challenges.has(current)?[{...challenges.get(current)}]:[];
      }
      if(sql.includes('INSERT INTO user_google_challenges')){
        assert.ok(inTransaction);
        const [,email,nonce,codeHash,expiresAt,sentAt,windowStart,sendCount]=args;
        challenges.set(current,{email,nonce,codeHash,expiresAt,sentAt,windowStart,sendCount,attempts:0});
        return {};
      }
      if(sql.includes('UPDATE user_google_challenges SET attempts')){
        assert.ok(inTransaction);
        challenges.get(current).attempts++;
        return {};
      }
      if(sql.includes('UPDATE user_google_challenges SET code_hash=NULL')){
        const pending=challenges.get(current);
        if(args.length===1 || pending?.nonce.equals(args[1]))pending.codeHash=null;
        return {};
      }
      throw new Error('Beklenmeyen sorgu: '+sql);
    }
  };
  return {conn,profiles,challenges,assertOutsideTransaction:()=>assert.ok(!inTransaction)};
}

test('profile only edits the signed-in user and validates/re-encodes the avatar',async()=>{
  const {conn}=fixture();
  const initial=await readAccount(conn,member);
  assert.deepEqual(initial,{displayName:'Deneme Personel',primaryEmail:'personel@example.test',googleEmail:null,avatar:null});
  const bytes=PNG.sync.write(new PNG({width:256,height:256}));
  const saved=await saveAccount(conn,member,{displayName:'  Örnek Ad  ',avatar:pngUrl(bytes)});
  assert.equal(saved.displayName,'Örnek Ad');
  assert.equal(saved.primaryEmail,initial.primaryEmail);
  assert.match(saved.avatar,/^data:image\/png;base64,/);
  assert.equal((await saveAccount(conn,member,{displayName:'Yeni Ad'})).avatar,saved.avatar);
  assert.equal((await saveAccount(conn,member,{displayName:'Yeni Ad',avatar:null})).avatar,null);
  assert.equal((await readAccount(conn,otherMember)).primaryEmail,'admin@example.test');
  await assert.rejects(saveAccount(conn,member,{displayName:' ',googleEmail:alternate}),{status:400});
  await assert.rejects(readAccount(conn,{...member,business_id:'42'}),{status:401});
  await assert.rejects(saveAccount(conn,member,{displayName:'Örnek',avatar:pngUrl(PNG.sync.write(new PNG({width:64,height:64})))}),{status:400});
  const twoHeaders=Buffer.concat([bytes.subarray(0,33),bytes.subarray(8)]);
  await assert.rejects(saveAccount(conn,member,{displayName:'Örnek',avatar:pngUrl(twoHeaders)}),{status:400});
});

test('Gmail verification is scoped, rate-limited and consumed after success',async()=>{
  const {conn,challenges,assertOutsideTransaction}=fixture();
  assert.equal(normalizeGoogleEmail(' T.EstUser+Alerts@Gmail.com '),alternate);
  assert.equal(normalizeGoogleEmail('testuser@example.com'),null);
  let code;
  const send=message=>{
    assertOutsideTransaction();
    assert.equal(message.email,alternate);
    assert.equal(message.expiresInMinutes,10);
    code=message.code;
  };
  assert.deepEqual(await requestGoogleEmail(conn,member,{email:'T.EstUser+Alerts@gmail.com'},secret,send),{
    email:alternate,expiresInSeconds:600,resendAfterSeconds:60
  });
  assert.match(code,/^\d{6}$/);
  assert.equal(challenges.get('51').codeHash.length,32);
  assert.equal((await readAccount(conn,member)).googleEmail,null);
  await assert.rejects(requestGoogleEmail(conn,member,{email:'different@gmail.com'},secret,send),{status:429});
  await assert.rejects(confirmGoogleEmail(conn,otherMember,{email:alternate,code},secret),{status:400});
  const wrong=code==='123456'?'654321':'123456';
  await assert.rejects(confirmGoogleEmail(conn,member,{email:alternate,code:wrong},secret),{status:400});
  assert.equal(challenges.get('51').attempts,1);
  assert.equal((await confirmGoogleEmail(conn,member,{email:alternate,code},secret)).googleEmail,alternate);
  await assert.rejects(confirmGoogleEmail(conn,member,{email:alternate,code},secret),{status:400});
  let otherCode;
  await requestGoogleEmail(conn,otherMember,{email:alternate},secret,message=>{otherCode=message.code;});
  await assert.rejects(confirmGoogleEmail(conn,otherMember,{email:alternate,code:otherCode},secret),{status:409});
  assert.equal((await readAccount(conn,otherMember)).googleEmail,null);
});

test('failed delivery invalidates only that challenge and incorrect codes hit the attempt limit',async()=>{
  const {conn,challenges,assertOutsideTransaction}=fixture();
  let undelivered;
  await assert.rejects(requestGoogleEmail(conn,member,{email:alternate},secret,message=>{
    assertOutsideTransaction();
    undelivered=message.code;
    throw new Error('Example failed delivery');
  }),{status:503});
  await assert.rejects(confirmGoogleEmail(conn,member,{email:alternate,code:undelivered},secret),{status:400});
  challenges.get('51').sentAt=new Date(Date.now()-61_000);
  let code;
  await requestGoogleEmail(conn,member,{email:alternate},secret,message=>{code=message.code;});
  const wrong=code==='123456'?'654321':'123456';
  for(let index=0;index<5;index++){
    await assert.rejects(confirmGoogleEmail(conn,member,{email:alternate,code:wrong},secret),{status:400});
  }
  await assert.rejects(confirmGoogleEmail(conn,member,{email:alternate,code},secret),{status:429});
  assert.equal((await readAccount(conn,member)).googleEmail,null);
});

test('an older delivery failure cannot invalidate the new code',async()=>{
  const {conn,challenges}=fixture();
  let failOlder;
  let notify;
  const firstStarted=new Promise(resolve=>{notify=resolve;});
  const first=requestGoogleEmail(conn,member,{email:alternate},secret,()=>{
    notify();
    return new Promise((_,reject)=>{failOlder=reject;});
  });
  await firstStarted;
  challenges.get('51').sentAt=new Date(Date.now()-61_000);
  let currentCode;
  await requestGoogleEmail(conn,member,{email:'othergmail@gmail.com'},secret,message=>{currentCode=message.code;});
  failOlder(new Error('Example delayed failure'));
  await assert.rejects(first,{status:503});
  assert.equal((await confirmGoogleEmail(conn,member,{email:'othergmail@gmail.com',code:currentCode},secret)).googleEmail,'othergmail@gmail.com');

  const pending=challenges.get('51');
  pending.sentAt=new Date(Date.now()-61_000);
  pending.sendCount=5;
  await assert.rejects(requestGoogleEmail(conn,member,{email:alternate},secret,()=>assert.fail('rate-limited mail sent')),{status:429});
  pending.windowStart=new Date(Date.now()-3_601_000);
  await requestGoogleEmail(conn,member,{email:alternate},secret,message=>{currentCode=message.code;});
  challenges.get('51').expiresAt=new Date(Date.now()-1000);
  await assert.rejects(confirmGoogleEmail(conn,member,{email:alternate,code:currentCode},secret),{status:400});
});
