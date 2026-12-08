const assert=require('node:assert/strict');
const test=require('node:test');
const {createPlatformAdmin}=require('./platform-admin.cjs');
const {createGoogleLogin}=require('./google-login.cjs');
const {sessionDigest}=require('./browser-auth.cjs');

const primary='primary@gmail.com', primarySubject='primary-subject';
const email='delegated@gmail.com', subject='delegated-verified-subject';
const browserToken=Buffer.alloc(32,71).toString('base64url'), browser=sessionDigest(browserToken);
const otherToken=Buffer.alloc(32,72).toString('base64url'), otherBrowser=sessionDigest(otherToken);
const identity={email,sub:subject,linkEmail:true};
const photo=Buffer.from('profile-photo');

function request(platformToken,browserCookie=browserToken){
  return {socket:{remoteAddress:'127.0.0.1'},headers:{host:'127.0.0.1:4387',
    cookie:'hallet_browser_session='+browserCookie+(platformToken?'; hallet_platform_session='+platformToken:'')}};
}

function response(){
  const headers={};
  return {headers,getHeader:key=>headers[key],setHeader:(key,value)=>{headers[key]=value;},
    writeHead(_status,values){Object.assign(headers,values);},end(){},
    token:()=>[].concat(headers['Set-Cookie']||[]).find(value=>value.startsWith('hallet_platform_session='))?.split(';')[0].split('=')[1]};
}

function fixture(){
  const row={id:5n,email,name:'Destek yöneticisi',googleSub:null,permissions:'{"destek":"read"}',active:true};
  const sessions=new Map();
  const browsers=new Set([browser.toString('hex'),otherBrowser.toString('hex')]);
  const primarySessions=new Map();
  const clearedLinks=[];
  let activeCustomer=false, activeStaff=false;
  const conn={
    async beginTransaction(){},
    async commit(){},
    async rollback(){},
    async end(){},
    async query(sql,params){
      if(sql.includes('SELECT photo.avatar_png')){
        assert.match(sql,/photo\.google_email=\? AND photo\.google_sub=\?/);
        assert.match(sql,/account_kind='staff'/);
        return params[0]===email&&params[1]===subject?[{avatarPng:photo}]:[];
      }
      if(sql.startsWith('DELETE s FROM platform_operator_sessions')){
        assert.match(sql,/s\.operator_key=\?/);
        assert.match(sql,/google_sub=o\.google_sub/);
        const connected=sql.includes('FROM customer_accounts')?activeCustomer:activeStaff;
        if(!connected){
          for(const [digest,s] of sessions)if(s.browser.equals(params[0])&&s.key.equals(params[1]))sessions.delete(digest);
        }
        return {affectedRows:0};
      }
      if(sql.startsWith('SELECT') && sql.includes('FROM platform_admin_sessions')){
        const current=primarySessions.get(params[0].toString('hex'));
        if(current && !current.expired && current.browser.equals(params[1])&&current.key.equals(params[2]))return [{}];
        if(!sql.includes('FROM platform_operator_sessions'))return [];
        const [digest,currentBrowser,key]=params;
        const session=sessions.get(digest.toString('hex'));
        if(!session||!session.browser.equals(currentBrowser)||!session.key.equals(key)||!row.active||!row.googleSub)return [];
        return [row];
      }
      if(sql.startsWith('SELECT customer_token_hash')){
        return browsers.has(params[0].toString('hex'))?[{}]:[];
      }
      if(sql.includes('FROM platform_operators')){
        assert.match(sql,/FOR UPDATE/);
        return params[0]===row.email&&row.active?[row]:[];
      }
      if(sql.startsWith('UPDATE platform_operators')){
        if(sql.includes('google_sub='))row.googleSub=params[0];
        return {affectedRows:1};
      }
      if(sql.startsWith('INSERT INTO platform_operator_sessions')){
        sessions.set(params[0].toString('hex'),{browser:params[1],key:params[3]});
        return {affectedRows:1};
      }
      if(sql.startsWith('DELETE FROM platform_operator_sessions WHERE token_hash=')){
        const key=params[0].toString('hex');
        const session=sessions.get(key);
        return {affectedRows:Number(session?.browser.equals(params[1])&&sessions.delete(key))};
      }
      if(sql.startsWith('DELETE FROM platform_admin_sessions WHERE token_hash=')){
        const key=params[0].toString('hex');
        const current=primarySessions.get(key);
        const matches=current?.browser.equals(params[1])&&(!params[2]||(!current.expired&&current.key.equals(params[2])));
        return {affectedRows:matches?Number(primarySessions.delete(key)):0};
      }
      if(sql.startsWith('DELETE FROM platform_admin_sessions WHERE browser_id=')){
        for(const [digest,active] of primarySessions){
          if(active.browser.equals(params[0])&&active.key.equals(params[1]))primarySessions.delete(digest);
        }
        return {affectedRows:0};
      }
      if(sql.startsWith('DELETE s FROM staff_auth_sessions')||sql.startsWith('DELETE s FROM customer_sessions')){
        assert.ok(browsers.has(params[0].toString('hex')));
        assert.deepEqual(params.slice(1),[primary,primarySubject]);
        clearedLinks.push(sql.startsWith('DELETE s FROM staff_auth_sessions')?'staff':'customer');
        return {affectedRows:1};
      }
      if(sql.startsWith('UPDATE browser_auth_sessions SET customer_token_hash=NULL')){
        assert.ok(browsers.has(params[0].toString('hex')));
        clearedLinks.push('browser');
        return {affectedRows:1};
      }
      if(sql.startsWith('DELETE FROM platform_operator_sessions')||sql.startsWith('DELETE FROM platform_admin_sessions'))return {affectedRows:0};
      assert.fail('Unexpected SQL: '+sql);
    }
  };
  return {row,sessions,conn,primarySessions,clearedLinks,linkCustomer:()=>{activeCustomer=true;},linkStaff:()=>{activeStaff=true;}};
}

test('delegated sign-in binds verified Gmail to its immutable subject and uses current permissions',async()=>{
  const {row,sessions,conn}=fixture();
  const platform=createPlatformAdmin({HALLET_PLATFORM_ADMIN_EMAIL:primary,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:primarySubject});
  assert.equal(platform.primaryEmail,primary);
  assert.equal(platform.primaryGoogleConfigured,true);
  for(const invalid of [
    {...identity,linkEmail:false},{...identity,sub:primarySubject},{...identity,email:primary},
    {...identity,email:'unknown@gmail.com'},{...identity,sub:'invalid\nsubject'}
  ])assert.equal(await platform.signInGoogle(conn,request(),response(),invalid,browser),null);
  assert.equal(sessions.size,0);
  const res=response();
  assert.deepEqual(await platform.signInGoogle(conn,request(),res,{...identity,email:'Del.egated+tag@googlemail.com'},browser),
    {id:'5',email,name:row.name,permissions:{destek:'read'}});
  const token=res.token();
  assert.equal(row.googleSub,subject);
  assert.ok(token);
  assert.deepEqual(await platform.operator(conn,request(token)),{id:'5',email,name:row.name,permissions:{destek:'read'}});
  assert.equal((await platform.operator(conn,request(token),{includeAvatar:true})).avatar,'data:image/png;base64,'+photo.toString('base64'));
  row.googleSub='reassigned-subject';
  assert.equal((await platform.operator(conn,request(token),{includeAvatar:true})).avatar,undefined);
  row.googleSub=subject;
  assert.equal(await platform.operator(conn,request(token,otherToken)),null);
  assert.equal(await platform.signInGoogle(conn,request(),response(),{...identity,sub:'old-or-reassigned-subject'},browser),null);
  row.permissions={destek:'write'};
  assert.equal((await platform.operator(conn,request(token))).permissions.destek,'write');
  row.active=false;
  assert.equal(await platform.operator(conn,request(token)),null);
  assert.equal(await platform.signInGoogle(conn,request(),response(),identity,browser),null);
  assert.deepEqual(await platform.panelLinks(conn,{id:'5',email,permissions:{destek:'write'}}),{customer:false,businesses:[]});
});

test('a password-only primary setup can still use delegated Google, scoped to its platform configuration',async()=>{
  const {conn}=fixture();
  const passwordHash='s1$'+'0'.repeat(32)+'$'+'0'.repeat(128);
  const platform=createPlatformAdmin({HALLET_PLATFORM_ADMIN_EMAIL:primary,HALLET_PLATFORM_ADMIN_PASSWORD_HASH:passwordHash});
  assert.equal(platform.googleConfigured,true);
  assert.equal(platform.primaryGoogleConfigured,false);
  const res=response();
  const signedIn=await platform.signInGoogle(conn,request(),res,identity,browser);
  assert.equal(signedIn.id,'5');
  const other=createPlatformAdmin({HALLET_PLATFORM_ADMIN_EMAIL:'other@gmail.com',HALLET_PLATFORM_ADMIN_PASSWORD_HASH:passwordHash});
  assert.equal(await other.operator(conn,request(res.token())),null);
  assert.equal(await platform.operator(conn,request(res.token(),otherToken)),null);
  assert.equal(await platform.signInGoogle(conn,request(),response(),{...identity,email:primary},otherBrowser),null);
});

test('Google callback grants only the verified identity and an existing browser',async()=>{
  const {conn,row,sessions}=fixture();
  const passwordHash='s1$'+'1'.repeat(32)+'$'+'1'.repeat(128);
  const platform=createPlatformAdmin({HALLET_PLATFORM_ADMIN_EMAIL:primary,HALLET_PLATFORM_ADMIN_PASSWORD_HASH:passwordHash});
  const env={GOOGLE_CLIENT_ID:'fixture.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'fixture-secret',
    GOOGLE_REDIRECT_URI:'http://127.0.0.1:4387/api/v1/staff/google/callback'};
  let claims;
  const client={getToken:async()=>({tokens:{id_token:'fixture-token'}}),verifyIdToken:async()=>({getPayload:()=>claims})};
  const google=createGoogleLogin({secret:'fixture-secret-at-least-32-bytes',env,client,platform});
  async function callback(overrides={},browserCookie=browserToken){
    const start=response();
    google.start(request(),start,{panel:'platform'});
    const url=new URL(start.headers.Location);
    claims={email,sub:subject,nonce:url.searchParams.get('nonce'),aud:env.GOOGLE_CLIENT_ID,
      email_verified:true,iss:'https://accounts.google.com',exp:Date.now()/1000+600,...overrides};
    const stateCookie=start.headers['Set-Cookie'].find(value=>value.startsWith('hallet_google_state_platform=')).split(';')[0];
    const req=request(null,browserCookie);
    req.headers.cookie+='; '+stateCookie;
    const finish=response();
    await google.callback(req,finish,{state:url.searchParams.get('state'),code:'fixture-code'},async()=>conn);
    return finish;
  }
  for(const attempt of [
    await callback({email_verified:false}),await callback({nonce:'unexpected'}),await callback({},otherToken)
  ])assert.equal(attempt.headers.Location,'/hallet-admin?google=error');
  assert.equal(sessions.size,0);
  const accepted=await callback();
  assert.equal(accepted.headers.Location,'/hallet-admin?google=ready');
  assert.equal(row.googleSub,subject);
  assert.equal((await platform.operator(conn,request(accepted.token()))).id,'5');
});

test('another panel login can preserve matching delegation but cannot create or transfer a privileged session',async()=>{
  const {conn,sessions,linkCustomer,linkStaff}=fixture();
  const platform=createPlatformAdmin({HALLET_PLATFORM_ADMIN_EMAIL:primary,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:primarySubject});
  const first=response(), second=response();
  await platform.reconcileCustomer(conn,browser,11);
  assert.equal(sessions.size,0);
  await platform.signInGoogle(conn,request(),first,identity,browser);
  await platform.signInGoogle(conn,request(null,otherToken),second,identity,otherBrowser);
  linkCustomer();
  await platform.reconcileCustomer(conn,browser,11);
  assert.equal((await platform.operator(conn,request(first.token()))).id,'5');
  await platform.reconcileStaff(conn,browser,13);
  assert.equal(await platform.operator(conn,request(first.token())),null);
  assert.equal((await platform.operator(conn,request(second.token(),otherToken))).id,'5');
  linkStaff();
  await platform.reconcileStaff(conn,otherBrowser,14);
  assert.equal((await platform.operator(conn,request(second.token(),otherToken))).id,'5');
  assert.equal(sessions.size,1);
});

test('delegated Google sign-in clears primary linked access even when the old platform cookie is gone',async()=>{
  const {conn,primarySessions,clearedLinks}=fixture();
  const platform=createPlatformAdmin({HALLET_PLATFORM_ADMIN_EMAIL:primary,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:primarySubject});
  const key=sessionDigest(JSON.stringify(['hallet-platform-admin-v1',primary,null,primarySubject]));
  const otherKey=sessionDigest('different-platform-configuration');
  const previous=Buffer.alloc(32,82).toString('base64url');
  const digest=sessionDigest(previous).toString('hex');
  for(const stored of [{browser:otherBrowser,key},{browser,key:otherKey},{browser,key,expired:true}]){
    primarySessions.set(digest,stored);
    const fresh=response();
    assert.equal((await platform.signInGoogle(conn,request(previous),fresh,identity,browser)).id,'5');
    assert.deepEqual(clearedLinks.splice(0),['staff','customer','browser']);
    assert.equal(primarySessions.get(digest),stored.expired?undefined:stored);
  }
  primarySessions.set(digest,{browser,key});
  assert.equal(await platform.signInGoogle(conn,request(previous),response(),{...identity,sub:'wrong-subject'},browser),null);
  assert.deepEqual(clearedLinks,[]);
  assert.equal((await platform.operator(conn,request(previous))).email,primary);
  const accepted=response();
  assert.equal((await platform.signInGoogle(conn,request(previous),accepted,identity,browser)).id,'5');
  assert.deepEqual(clearedLinks,['staff','customer','browser']);
  assert.equal(await platform.operator(conn,request(previous)),null);
  assert.equal((await platform.operator(conn,request(accepted.token()))).id,'5');
  clearedLinks.length=0;
  primarySessions.set(digest,{browser,key,expired:true});
  assert.equal((await platform.signInGoogle(conn,request(),response(),identity,browser)).id,'5');
  assert.deepEqual(clearedLinks,['staff','customer','browser']);
  assert.equal(primarySessions.has(digest),false);
});
