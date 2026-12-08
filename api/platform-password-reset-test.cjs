const assert=require('node:assert/strict');
const test=require('node:test');
const {sessionDigest}=require('./browser-auth.cjs');
const {createPlatformAdmin}=require('./platform-admin.cjs');
const {hashPassword}=require('./staff.cjs');

const primary='primary@gmail.com',delegate='delegated@gmail.com';
const original='original-test-password',replacement='replacement-test-password';
const browserToken=Buffer.alloc(32,24).toString('base64url'),browser=sessionDigest(browserToken);
const platformCookie='hallet_platform_session=';
const hex=buffer=>buffer.toString('hex');

function request(token){
  return {socket:{remoteAddress:'127.0.0.1'},headers:{host:'127.0.0.1:4387',
    cookie:'hallet_browser_session='+browserToken+(token?'; hallet_platform_session='+token:'')}};
}

function response(){
  const headers={};
  return {getHeader:name=>headers[name],setHeader:(name,value)=>{headers[name]=value;},
    token:()=>[].concat(headers['Set-Cookie']??[]).find(value=>value.startsWith(platformCookie))?.split(';')[0].slice(platformCookie.length)};
}

function fixture({passwordHash,googleSub}={}){
  const platform=createPlatformAdmin({HALLET_PLATFORM_ADMIN_EMAIL:primary,HALLET_PLATFORM_ADMIN_PASSWORD_HASH:passwordHash,
    HALLET_PLATFORM_ADMIN_GOOGLE_SUB:googleSub});
  const operator={id:5n,email:delegate,name:'Destek yöneticisi',permissions:'{"destek":"read"}',googleSub:null,revision:1n,active:true};
  const established=new Map(),delegated=new Map(),primaryCredentials=new Map();
  const linkedSessions={staff:new Map(),customer:new Map()};
  let inTransaction=false,operatorHash=null;
  let beforeRenewal;
  const conn={
    async beginTransaction(){assert.equal(inTransaction,false);inTransaction=true;},
    async commit(){inTransaction=false;},
    async rollback(){inTransaction=false;},
    async query(sql,args=[]){
      if(sql.endsWith('FOR UPDATE'))assert.equal(inTransaction,true);
      const [first,second,third,fourth]=args;
      if(sql.includes('FROM platform_primary_credentials')){
        const passwordHash=primaryCredentials.get(hex(first));
        return passwordHash===undefined?[]:[{passwordHash}];
      }
      if(sql.startsWith('INSERT INTO platform_primary_credentials')){
        assert.equal(inTransaction,true);
        if(!primaryCredentials.has(hex(first)))primaryCredentials.set(hex(first),null);
        return {affectedRows:1};
      }
      if(sql.startsWith('UPDATE platform_primary_credentials')){
        assert.equal(inTransaction,true);
        assert.ok(primaryCredentials.has(hex(second)));
        primaryCredentials.set(hex(second),first);
        return {affectedRows:1};
      }
      if(sql.startsWith('INSERT INTO platform_operator_credentials')){
        assert.equal(inTransaction,true);
        assert.equal(first,operator.id);
        operatorHash=second;
        return {affectedRows:1};
      }
      if(sql.includes('FROM platform_operators')){
        const expected=sql.includes('o.id=?')?operator.id:operator.email;
        const protectedIdentity=operator.email===second||(operator.googleSub!==null&&operator.googleSub===third);
        return expected===first&&operator.active&&!protectedIdentity?[{...operator,passwordHash:operatorHash}]:[];
      }
      if(sql.startsWith('UPDATE platform_operators')){
        if(sql.includes('SET google_sub='))operator.googleSub=first;
        return {affectedRows:1};
      }
      if(sql.startsWith('UPDATE browser_auth_sessions SET expires_at=')){
        const hook=beforeRenewal;
        beforeRenewal=undefined;
        await hook?.();
        return {affectedRows:Number(browser.equals(second))};
      }
      if(sql.startsWith('SELECT customer_token_hash'))return browser.equals(first)?[{customerTokenHash:null}]:[];
      if(sql.startsWith('SELECT id FROM customer_accounts')||sql.includes('FROM user_accounts a JOIN memberships'))return [];
      if(sql.startsWith('INSERT INTO platform_admin_sessions')){
        established.set(hex(first),{browser:second,key:third});
        return {affectedRows:1};
      }
      if(sql.startsWith('INSERT INTO platform_operator_sessions')){
        delegated.set(hex(first),{browser:second,id:third,key:fourth});
        return {affectedRows:1};
      }
      if(sql.startsWith('SELECT')&&sql.includes('FROM platform_admin_sessions')){
        const matching=entry=>entry?.browser.equals(second)&&entry.key.equals(third);
        if(matching(established.get(hex(first))))return [{id:null}];
        const delegateSession=delegated.get(hex(first));
        const credentialMatches=operator.googleSub!==null||(operatorHash!==null&&sql.includes('c.operator_id IS NOT NULL'));
        const protectedIdentity=operator.email===args[6]||
          (operator.googleSub===args[7]&&(operator.googleSub!==null||!sql.includes('o.google_sub IS NULL OR NOT')));
        return matching(delegateSession)&&operator.active&&credentialMatches&&!protectedIdentity?[operator]:[];
      }
      for(const [table,sessions] of [['platform_admin_sessions',established],['platform_operator_sessions',delegated]]){
        if(!sql.startsWith('DELETE FROM '+table))continue;
        if(sql.includes('WHERE operator_id=?')){
          assert.equal(inTransaction,true);
          for(const [token,session] of sessions)if(session.id===first)sessions.delete(token);
        }
        if(sql.includes('WHERE operator_key=?')){
          assert.equal(inTransaction,true);
          for(const [token,session] of sessions)if(session.key.equals(first))sessions.delete(token);
        }
        if(sql.includes('WHERE token_hash=?')&&sessions.get(hex(first))?.browser.equals(second))sessions.delete(hex(first));
        if(sql.includes('WHERE browser_id=?')){
          for(const [token,session] of sessions)if(session.browser.equals(first)&&session.key.equals(second))sessions.delete(token);
        }
        return {affectedRows:0};
      }
      if(sql.startsWith('DELETE s FROM staff_auth_sessions')||sql.startsWith('DELETE s FROM customer_sessions')){
        if(!sql.includes('platform_admin_sessions'))return {affectedRows:0};
        assert.equal(inTransaction,true);
        const realm=sql.includes('staff_auth_sessions')?'staff':'customer';
        assert.match(sql,/p\.operator_key=\? AND p\.expires_at>UTC_TIMESTAMP\(6\)/);
        assert.match(sql,/h\.expires_at>UTC_TIMESTAMP\(6\)/);
        assert.match(sql,/s\.expires_at>UTC_TIMESTAMP\(6\)/);
        if(realm==='customer')assert.match(sql,/h\.customer_token_hash=s\.token_hash/);
        assert.match(sql,realm==='staff'?/a\.google_email=\? AND a\.google_sub=\?/:/c\.email=\? AND c\.google_sub=\?/);
        const sessions=linkedSessions[realm];
        for(const [token,session] of sessions){
          if(session.active&&session.email===second&&session.googleSub===third&&[...established.values()].some(primarySession=>
            primarySession.browser.equals(session.browser)&&primarySession.key.equals(first)&&!primarySession.expired))sessions.delete(token);
        }
        return {affectedRows:0};
      }
      assert.fail('Unexpected query '+sql);
    }
  };
  const signIn=(email,password,res=response())=>platform.signInPassword(conn,request(),res,{email,password});
  async function replacePassword(accountId,newHash){
    await conn.beginTransaction();
    try{
      const account=await platform.lookupResetAccount(conn,{accountId,lock:true});
      assert.ok(account);
      await platform.setResetPassword(conn,account,newHash);
    }finally{
      await conn.commit();
    }
  }
  return {platform,operator,conn,replacePassword,signIn,established,linkedSessions,onBrowserRenewal:hook=>{beforeRenewal=hook;}};
}

test('primary recovery replaces the bootstrap password and revokes the old platform session',async()=>{
  const {platform,conn,replacePassword,signIn}=fixture({passwordHash:await hashPassword(original)});
  const res=response();
  assert.deepEqual(await signIn(primary,original,res),{email:primary});
  assert.ok(res.token());
  assert.deepEqual(await platform.operator(conn,request(res.token())),{email:primary});
  const account=await platform.lookupResetAccount(conn,{email:'Pri.mary+tag@googlemail.com'});
  assert.deepEqual({id:account.id,email:account.email},{id:'0',email:primary});
  assert.equal((await platform.lookupResetAccount(conn,{accountId:'0'})).revision,account.revision);
  await replacePassword(account.id,await hashPassword(replacement));
  assert.notEqual((await platform.lookupResetAccount(conn,{accountId:'0'})).revision,account.revision);
  assert.equal(await platform.operator(conn,request(res.token())),null);
  await assert.rejects(signIn(primary,original),{status:401});
  assert.deepEqual(await signIn(primary,replacement),{email:primary});
});

test('primary reset revokes the exact linked sessions in browsers with an active primary session',async()=>{
  const googleSub='primary-google-subject';
  const {conn,platform,established,linkedSessions,replacePassword,signIn}=fixture({passwordHash:await hashPassword(original),googleSub});
  const res=response();
  await signIn(primary,original,res);
  const affectedKey=established.get(hex(sessionDigest(res.token()))).key;
  const otherBrowser=Buffer.alloc(32,39),expiredBrowser=Buffer.alloc(32,40),otherConfigBrowser=Buffer.alloc(32,41);
  established.set('expired',{browser:expiredBrowser,key:affectedKey,expired:true});
  established.set('other-config',{browser:otherConfigBrowser,key:Buffer.alloc(32,50)});
  const matching={email:primary,googleSub,browser,active:true};
  for(const sessions of Object.values(linkedSessions)){
    sessions.set('affected',matching);
    sessions.set('other-account',{...matching,email:delegate});
    sessions.set('other-subject',{...matching,googleSub:'unrelated-subject'});
    sessions.set('other-browser',{...matching,browser:otherBrowser});
    sessions.set('expired-primary',{...matching,browser:expiredBrowser});
    sessions.set('other-config',{...matching,browser:otherConfigBrowser});
  }
  await replacePassword('0',await hashPassword(replacement));
  assert.equal(await platform.operator(conn,request(res.token())),null);
  for(const sessions of Object.values(linkedSessions)){
    assert.deepEqual([...sessions.keys()],['other-account','other-subject','other-browser','expired-primary','other-config']);
  }
});

test('a recovered primary password survives restart and deployment credential changes',async()=>{
  const originalHash=await hashPassword(original);
  const {conn,replacePassword}=fixture({passwordHash:originalHash,googleSub:'original-google-subject'});
  await replacePassword('0',await hashPassword(replacement));
  const restart=createPlatformAdmin({HALLET_PLATFORM_ADMIN_EMAIL:'Pri.mary+deploy@googlemail.com',
    HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'new-google-subject',HALLET_PLATFORM_ADMIN_PASSWORD_HASH:originalHash});
  await assert.rejects(restart.signInPassword(conn,request(),response(),{email:primary,password:original}),{status:401});
  assert.deepEqual(await restart.signInPassword(conn,request(),response(),{email:primary,password:replacement}),{email:primary});
});

test('primary password availability includes a stored override after the environment password is removed',async()=>{
  const {conn,platform,replacePassword}=fixture({googleSub:'original-google-subject'});
  assert.equal(await platform.hasPrimaryPassword(conn),false);
  await replacePassword('0',await hashPassword(replacement));
  const restart=createPlatformAdmin({HALLET_PLATFORM_ADMIN_EMAIL:primary,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'new-google-subject'});
  assert.equal(await restart.hasPrimaryPassword(conn),true);
  assert.deepEqual(await restart.signInPassword(conn,request(),response(),{email:primary,password:replacement}),{email:primary});
});

test('an active delegate can use a recovered password without a Google subject and retains limited permissions',async()=>{
  const {platform,operator,conn,replacePassword,signIn}=fixture({googleSub:'primary-google-subject'});
  const account=await platform.lookupResetAccount(conn,{email:'Deleg.ated+tag@googlemail.com'});
  assert.equal(account.email,delegate);
  assert.equal(account.id,'5');
  assert.equal(await platform.lookupResetAccount(conn,{email:'uninvited@gmail.com'}),null);
  await assert.rejects(signIn(delegate,replacement),{status:401});
  await replacePassword(account.id,await hashPassword(replacement));
  const res=response();
  const expected={id:'5',email:delegate,name:operator.name,permissions:{destek:'read'}};
  assert.deepEqual(await signIn(delegate,replacement,res),expected);
  assert.deepEqual(await platform.operator(conn,request(res.token())),expected);
  operator.permissions='{"destek":"write"}';
  assert.equal((await platform.operator(conn,request(res.token()))).permissions.destek,'write');
  assert.equal(operator.googleSub,null);
  await replacePassword(account.id,await hashPassword(original));
  assert.equal(await platform.operator(conn,request(res.token())),null);
  await assert.rejects(signIn(delegate,replacement),{status:401});
  const beforeRevoke=await platform.lookupResetAccount(conn,{accountId:account.id});
  operator.active=false;
  operator.revision+=1n;
  assert.equal(await platform.lookupResetAccount(conn,{email:delegate}),null);
  assert.equal(await platform.lookupResetAccount(conn,{accountId:account.id}),null);
  await assert.rejects(signIn(delegate,original),{status:401});
  operator.active=true;
  operator.revision+=1n;
  assert.notEqual((await platform.lookupResetAccount(conn,{accountId:account.id})).revision,beforeRevoke.revision);
});

test('a Google-only primary can recover a password without changing the configuration of existing sessions for delegates',async()=>{
  const {platform,conn,replacePassword,signIn}=fixture({googleSub:'primary-google-subject'});
  const res=response();
  assert.equal((await platform.signInGoogle(conn,request(),res,{email:delegate,sub:'delegated-subject',linkEmail:true},browser)).id,'5');
  await replacePassword('0',await hashPassword(replacement));
  assert.deepEqual(await signIn(primary,replacement),{email:primary});
  assert.equal((await platform.operator(conn,request(res.token()))).id,'5');
});

test('a password verified before its reset cannot open a primary platform session',async()=>{
  const {replacePassword,signIn,onBrowserRenewal}=fixture({passwordHash:await hashPassword(original)});
  const newHash=await hashPassword(replacement);
  onBrowserRenewal(()=>replacePassword('0',newHash));
  const res=response();
  await assert.rejects(signIn(primary,original,res),{status:401});
  assert.equal(res.token(),undefined);
  assert.deepEqual(await signIn(primary,replacement),{email:primary});
});

test('a delegate cannot sign in with a verified password replaced before its session opens',async()=>{
  const {platform,conn,replacePassword,signIn,onBrowserRenewal}=fixture({passwordHash:await hashPassword(original)});
  await replacePassword('5',await hashPassword(original));
  const newHash=await hashPassword(replacement);
  onBrowserRenewal(()=>replacePassword('5',newHash));
  const stale=response();
  await assert.rejects(signIn(delegate,original,stale),{status:401});
  assert.equal(stale.token(),undefined);
  const fresh=response();
  assert.equal((await signIn(delegate,replacement,fresh)).id,'5');
  assert.equal((await platform.operator(conn,request(fresh.token()))).id,'5');
});
