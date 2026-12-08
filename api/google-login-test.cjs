const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const test=require('node:test');
const {createGoogleLogin}=require('./google-login.cjs');
const {createPlatformAdmin}=require('./platform-admin.cjs');
const {authenticate,hashPassword,resumeStaffSession,verifyStaffPassword}=require('./staff.cjs');

const origin='http://127.0.0.1:4387';
const redirectUri=origin+'/api/v1/staff/google/callback';
const host=new URL(origin).host;
const env={GOOGLE_CLIENT_ID:'fake.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:'secret-test-only',GOOGLE_REDIRECT_URI:redirectUri};
const secret='s'.repeat(48);
const slug='ornek-salon';
const email='personel@gmail.com';
const sub='1987456123456';
const browserCookie='hallet_browser_session='+Buffer.alloc(32,1).toString('base64url');
const request=(cookie='',overrides={})=>({headers:{host,cookie:[browserCookie,cookie].filter(Boolean).join('; '),...overrides},
  socket:{remoteAddress:'127.0.0.1'}});
const response=()=>({
  headers:{},statusCode:null,
  getHeader(name){return this.headers[name];},
  setHeader(name,value){this.headers[name]=value;},
  writeHead(status,headers){this.statusCode=status;Object.assign(this.headers,headers);},
  end(){}
});
const cookie=(res,name)=>res.headers['Set-Cookie'].find(value=>value.startsWith(name+'=')).split(';')[0];

function mockDatabase() {
  const handoffs=new Map();
  const member={id:7n,business_id:5n,role:'staff',userId:8n,password_hash:'test-password-hash',google_sub:null};
  let admin=false,browserActive=true,banned=false,restoredAfterHandoff=false;
  const db={
    async beginTransaction(){},
    async commit(){},
    async rollback(){},
    async end(){},
    async query(sql,params=[]){
      if(sql.includes('FROM browser_auth_sessions') && sql.startsWith('SELECT'))return browserActive?[{customerTokenHash:null}]:[];
      if(sql.includes('JOIN customer_accounts c') || sql.includes('TIMESTAMPDIFF'))return [];
      if(sql.startsWith('UPDATE browser_auth_sessions') || sql.startsWith('INSERT INTO staff_auth_sessions'))return {affectedRows:1};
      if(sql.startsWith('DELETE FROM staff_auth_sessions'))return {};
      if(sql.startsWith('DELETE FROM google_signin_handoffs WHERE expires_at')) return {affectedRows:0};
      if(sql.includes('INSERT INTO google_signin_handoffs')) {
        const [hash,email,google_sub,slug,panel,expires_at]=params;
        assert.match(sql,/TIMESTAMPADD\(SECOND,\?,UTC_TIMESTAMP\(6\)\)/);
        assert.equal(expires_at,60);
        handoffs.set(hash.toString('hex'),{email,google_sub,slug,panel,expires_at,issuedUtc:'2026-12-02 09:00:00.000000'});
        return {affectedRows:1};
      }
      if(sql.includes('FROM google_signin_handoffs') && sql.startsWith('SELECT')){
        return [handoffs.get(params[0].toString('hex'))].filter(Boolean);
      }
      if(sql.startsWith('DELETE FROM google_signin_handoffs WHERE token_hash')) {
        return {affectedRows:Number(handoffs.delete(params[0].toString('hex')))};
      }
      if(sql.includes('FROM user_accounts')) return params[0]===email && params[1]===slug &&
        !(banned && sql.includes("ban.account_kind='staff'")) && !(restoredAfterHandoff && sql.includes('platform_account_actions'))?[{...member}]:[];
      if(sql.includes('FROM business_admin_grants')) return admin?[{allowed:1}]:[];
      if(sql.startsWith('UPDATE user_accounts SET google_sub')){
        if(member.google_sub===null) {member.google_sub=params[0];return {affectedRows:1};}
        return {affectedRows:0};
      }
      throw new Error('Unexpected test query');
    }
  };
  return {db,member,grantAdmin:()=>{admin=true;},closeBrowser:()=>{browserActive=false;},suspend:()=>{banned=true;},
    liftSuspension:()=>{banned=false;restoredAfterHandoff=true;}};
}

function mockProvider() {
  let claims;
  const client={
    async getToken(options){client.exchange=options;return {tokens:{id_token:'fake-token'}};},
    async verifyIdToken(options){client.verify=options;return {getPayload:()=>claims};}
  };
  return {client,updateClaims:value=>{claims=value;}};
}

test('a suspended staff account cannot authenticate with a password or an existing browser token',async()=>{
  const password='example-password-123';
  const member={id:7n,user_id:8n,userId:8n,role:'staff',slug,active:1,validCredential:1,expiresIn:300,
    password_hash:await hashPassword(password)};
  const token=Buffer.alloc(32,2).toString('base64url');
  const browser=Buffer.alloc(32,1);
  let suspended=false;
  const db={async query(sql){
    return suspended && sql.includes("ban.account_kind='staff'")?[]:[{...member,tokenHash:createHash('sha256').update(token).digest()}];
  }};
  assert.equal((await verifyStaffPassword(db,{slug,email,password})).member.id,7n);
  assert.equal((await authenticate(db,token,browser)).id,7n);
  assert.equal((await resumeStaffSession(db,browser,{slug,panel:'staff'},token)).accessToken,token);
  suspended=true;
  await assert.rejects(verifyStaffPassword(db,{slug,email,password}),{status:401});
  await assert.rejects(authenticate(db,token,browser),{status:401});
  assert.equal(await resumeStaffSession(db,browser,{slug,panel:'staff'},token),null);
});

test('a staff Google handoff cannot sign in after suspension',async()=>{
  const {db,member,suspend}=mockDatabase();
  const {client,updateClaims}=mockProvider();
  const google=createGoogleLogin({secret,env,client});
  const start=response();
  google.start(request(),start,{slug,panel:'staff'});
  const url=new URL(start.headers.Location);
  updateClaims({sub,email,email_verified:true,nonce:url.searchParams.get('nonce'),iss:'https://accounts.google.com',
    aud:env.GOOGLE_CLIENT_ID,exp:Date.now()/1000+600});
  const cb=response();
  await google.callback(request(cookie(start,'hallet_google_state_staff')),cb,{state:url.searchParams.get('state'),code:'test'},async()=>db);
  suspend();
  await assert.rejects(google.finish(db,request(cookie(cb,'hallet_google_handoff_staff'),{origin}),response(),{slug,panel:'staff'}),{status:401});
  assert.equal(member.google_sub,null);
});

test('staff Google handoffs issued before a suspension require a fresh login after restoration',async()=>{
  const {db,member,suspend,liftSuspension}=mockDatabase();
  const {client,updateClaims}=mockProvider();
  const google=createGoogleLogin({secret,env,client});
  const start=response();
  google.start(request(),start,{slug,panel:'staff'});
  const url=new URL(start.headers.Location);
  updateClaims({sub,email,email_verified:true,nonce:url.searchParams.get('nonce'),iss:'https://accounts.google.com',
    aud:env.GOOGLE_CLIENT_ID,exp:Date.now()/1000+600});
  const cb=response();
  await google.callback(request(cookie(start,'hallet_google_state_staff')),cb,{state:url.searchParams.get('state'),code:'test'},async()=>db);
  suspend();
  liftSuspension();
  await assert.rejects(google.finish(db,request(cookie(cb,'hallet_google_handoff_staff'),{origin}),response(),{slug,panel:'staff'}),{status:401});
  assert.equal(member.google_sub,null);
});

test('platform protection matches the canonical email or the exact verified Google subject',()=>{
  const platform=createPlatformAdmin({HALLET_PLATFORM_ADMIN_EMAIL:email,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:sub});
  assert.equal(platform.isProtectedAccount({email:' PER.SONEL+alias@googlemail.com '}),true);
  assert.equal(platform.isProtectedAccount({email:'other@example.test',googleEmail:email}),true);
  assert.equal(platform.isProtectedAccount({email:'other@example.test',googleSub:sub}),true);
  assert.equal(platform.isProtectedAccount({email:'other@example.test',googleSub:sub+'1'}),false);
  assert.equal(createPlatformAdmin({}).isProtectedAccount({email,googleSub:sub}),false);
});

test('Google platform sign-in only opens the pinned administrator in the same browser',async()=>{
  const platform=createPlatformAdmin({HALLET_PLATFORM_ADMIN_EMAIL:email,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:sub});
  const {client,updateClaims}=mockProvider();
  const google=createGoogleLogin({secret,env,client,platform});
  let sessions=0;
  const db={async beginTransaction(){},async commit(){},async rollback(){},async end(){},async query(sql){
    if(sql.startsWith('SELECT customer_token_hash'))return [{customerTokenHash:null}];
    if(sql.startsWith('SELECT id FROM customer_accounts') || sql.includes('FROM user_accounts a JOIN memberships'))return [];
    if(sql.startsWith('DELETE FROM platform_admin_sessions'))return {};
    if(sql.startsWith('INSERT INTO platform_admin_sessions')){sessions++;return {affectedRows:1};}
    throw Error('Unexpected query '+sql);
  }};
  const finish=async override=>{
    const authorization=response();
    google.start(request(),authorization,{panel:'platform'});
    const url=new URL(authorization.headers.Location),state=url.searchParams.get('state'),nonce=url.searchParams.get('nonce');
    updateClaims({sub,email,email_verified:true,nonce,iss:'https://accounts.google.com',aud:env.GOOGLE_CLIENT_ID,
      exp:Date.now()/1000+600,...override});
    const result=response();
    await google.callback(request(cookie(authorization,'hallet_google_state_platform')),result,{state,code:'platform-test'},async()=>db);
    return result;
  };
  assert.equal((await finish({sub:'unapproved-google-subject'})).headers.Location,'/hallet-admin?google=error');
  assert.equal((await finish({email:'someone@gmail.com'})).headers.Location,'/hallet-admin?google=error');
  assert.equal(sessions,0);
  const ready=await finish({});
  assert.equal(ready.headers.Location,'/hallet-admin?google=ready');
  assert.match(cookie(ready,'hallet_platform_session'),/^hallet_platform_session=[A-Za-z0-9_-]{43}$/);
  assert.equal(sessions,1);
});

test('customer Google start needs no salon and callback rejects an unhosted address before database access',async()=>{
  const {client,updateClaims}=mockProvider();
  const google=createGoogleLogin({secret,env,client});
  const start=response();
  google.start(request(),start,{panel:'customer'});
  const provider=new URL(start.headers.Location);
  const state=provider.searchParams.get('state'),nonce=provider.searchParams.get('nonce');
  updateClaims({sub,email:'mail@example.test',email_verified:true,nonce,
    iss:'https://accounts.google.com',aud:env.GOOGLE_CLIENT_ID,exp:Date.now()/1000+600});
  const cb=response();
  await google.callback(request(cookie(start,'hallet_google_state_customer')),cb,{state,code:'the-code'},async()=>{
    assert.fail('An unhosted Google email must not open a customer account');
  });
  assert.equal(cb.headers.Location,'/hesabim?google=error');
});

test('verified customer Google callback establishes browser access only for linked staff identities', async()=>{
  const {client,updateClaims}=mockProvider();
  const google=createGoogleLogin({secret,env,client});
  const start=response();
  google.start(request(),start,{panel:'customer'});
  const provider=new URL(start.headers.Location);
  assert.equal(provider.searchParams.get('redirect_uri'),redirectUri);
  const state=provider.searchParams.get('state'),nonce=provider.searchParams.get('nonce');
  const account={id:52n,email:'musteri@gmail.com',firstName:'',lastName:'',phone:''};
  updateClaims({sub,email:account.email,email_verified:true,nonce,
    iss:'https://accounts.google.com',aud:env.GOOGLE_CLIENT_ID,exp:Date.now()/1000+600});
  const queries=[];
  const linkedMember={id:7n,role:'staff',password_hash:'linked-password-hash'};
  let staffSuspended=false;
  const db={async beginTransaction(){},async commit(){},async rollback(){},async end(){},async query(sql,params){
    queries.push(sql);
    if(sql.startsWith('SELECT a.id FROM customer_accounts a WHERE a.id=?'))return params[0]===account.id?[account]:[];
    if(sql.startsWith('SELECT') && sql.includes('FROM browser_auth_sessions'))return [{customerTokenHash:null}];
    if(sql.startsWith('UPDATE browser_auth_sessions'))return {affectedRows:1};
    if(sql.includes('FROM user_accounts a')){
      assert.deepEqual(params,[account.email,sub]);
      assert.match(sql,/a\.google_email=\? AND \(a\.google_sub=\? OR a\.google_sub IS NULL\)/);
      return staffSuspended && sql.includes("ban.account_kind='staff'")?[]:[linkedMember];
    }
    if(sql.startsWith('DELETE FROM staff_auth_sessions'))return {};
    if(sql.startsWith('INSERT INTO staff_auth_sessions')){
      assert.equal(params[1],linkedMember.id);
      return {affectedRows:1};
    }
    if(sql.includes('FROM customer_accounts') && sql.includes('google_sub=?')){
      assert.deepEqual(params,[sub]);
      return [account];
    }
    if(sql.startsWith('INSERT INTO customer_sessions')){
      assert.equal(params[0].length,32);
      assert.equal(params[1],account.id);
      return {affectedRows:1};
    }
    throw new Error('Unexpected query: '+sql);
  }};
  const req=request(cookie(start,'hallet_google_state_customer'));
  req.socket={remoteAddress:'127.0.0.1'};
  const cb=response();
  await google.callback(req,cb,{state,code:'the-code'},async()=>db);
  assert.equal(cb.headers.Location,'/hesabim?google=ready');
  assert.match(cb.headers['Set-Cookie'].find(value=>value.startsWith('hallet_customer_session=')),/HttpOnly; SameSite=Lax/);
  assert.equal(queries.filter(sql=>sql.startsWith('INSERT INTO staff_auth_sessions')).length,1);
  assert.equal(queries.filter(sql=>sql.startsWith('DELETE FROM staff_auth_sessions WHERE browser_id')).length,1);
  staffSuspended=true;
  const customerOnly=response();
  await google.callback(req,customerOnly,{state,code:'another-code'},async()=>db);
  assert.equal(customerOnly.headers.Location,'/hesabim?google=ready');
  assert.match(cookie(customerOnly,'hallet_customer_session'),/^hallet_customer_session=/);
  assert.equal(queries.filter(sql=>sql.startsWith('INSERT INTO staff_auth_sessions')).length,1);
});

test('Google redirect is browser-bound and exchanges the verified Gmail once for the same panel and salon',async()=>{
  const {db,member}=mockDatabase();
  const {client,updateClaims}=mockProvider();
  const google=createGoogleLogin({secret,env,client});
  const start=response();
  assert.equal(google.isAvailable(request()),true);
  assert.equal(google.isAvailable(request('',{host:'elsewhere.test'})),false);
  google.start(request(),start,{slug:'ornek-salon',panel:'staff'});
  const stateCookie=cookie(start,'hallet_google_state_staff');
  const provider=new URL(start.headers.Location);
  const state=provider.searchParams.get('state');
  const nonce=provider.searchParams.get('nonce');
  assert.equal(provider.origin,'https://accounts.google.com');
  assert.equal(provider.searchParams.get('scope'),'openid email');
  assert.equal(provider.searchParams.get('code_challenge_method'),'S256');
  assert.equal(provider.searchParams.get('redirect_uri'),redirectUri);
  assert.ok(start.headers['Set-Cookie'].every(value=>value.includes('HttpOnly') && value.includes('SameSite=Lax')));
  assert.equal(start.headers['Cache-Control'],'no-store');
  updateClaims({sub,email,email_verified:true,nonce,iss:'https://accounts.google.com',aud:env.GOOGLE_CLIENT_ID,exp:Date.now()/1000+600});
  const forged=response();
  await google.callback(request(stateCookie),forged,{state:'bad',code:'the-code'},async()=>db);
  assert.equal(forged.headers.Location,'/panel?google=error');
  assert.equal(client.exchange,undefined);
  const cb=response();
  await google.callback(request(stateCookie),cb,{state,code:'the-code'},async()=>db);
  assert.equal(cb.headers.Location,'/panel/'+slug+'?google=ready');
  assert.equal(client.verify.audience,env.GOOGLE_CLIENT_ID);
  assert.equal(client.exchange.code,'the-code');
  assert.equal(createHash('sha256').update(client.exchange.codeVerifier).digest('base64url'),provider.searchParams.get('code_challenge'));
  const handoff=cookie(cb,'hallet_google_handoff_staff');
  await assert.rejects(()=>google.finish(db,request(handoff,{origin:'https://another.test'}),response(),{slug,panel:'staff'}),
    err=>err.status===403);
  await assert.rejects(()=>google.finish(db,request(handoff,{host:'localhost:4387',origin:'http://localhost:4387'}),response(),{slug,panel:'staff'}),
    err=>err.status===401);
  const originalQuery=db.query.bind(db);
  db.query=async(sql,params)=>{
    if(sql.includes('JOIN customer_accounts c'))return [{id:52n,subject:sub}];
    if(sql.startsWith('SELECT a.id FROM customer_accounts a WHERE a.id=?'))return params[0]===52n?[{id:52n}]:[];
    if(sql.startsWith('INSERT INTO customer_sessions')){
      assert.equal(params[1],52n);
      return {affectedRows:1};
    }
    return originalQuery(sql,params);
  };
  const finished=response();
  const result=await google.finish(db,request(handoff,{origin}),finished,{slug,panel:'staff'});
  assert.match(cookie(finished,'hallet_customer_session'),/^hallet_customer_session=[A-Za-z0-9_-]{43}$/);
  assert.equal(result.role,'staff');
  assert.equal(result.canManageBusiness,false);
  assert.equal(result.tokenType,'Bearer');
  assert.match(result.accessToken,/^[A-Za-z0-9_-]{43}$/);
  assert.equal(member.google_sub,sub);
  await assert.rejects(()=>google.finish(db,request(handoff,{origin}),response(),{slug,panel:'staff'}),
    err=>err.status===401);
});

test('Google rejects non-verified Gmail, mismatched nonce and mismatched linked subject',async()=>{
  const {db,member,grantAdmin}=mockDatabase();
  const {client,updateClaims}=mockProvider();
  const google=createGoogleLogin({secret,env,client});
  const issue=async(claim={})=>{
    const start=response();
    google.start(request(),start,{slug,panel:'owner'});
    const url=new URL(start.headers.Location);
    updateClaims({sub,email,email_verified:true,nonce:url.searchParams.get('nonce'),iss:'https://accounts.google.com',
      aud:env.GOOGLE_CLIENT_ID,exp:Date.now()/1000+600,...claim});
    const callback=response();
    await google.callback(request(cookie(start,'hallet_google_state_owner')),callback,
      {state:url.searchParams.get('state'),code:'the-code'},async()=>db);
    return callback;
  };
  for(const claim of [{email_verified:false},{nonce:'different'},{email:'other@example.test'},{iss:'https://evil.test'}]){
    assert.equal((await issue(claim)).headers.Location,'/isletme/'+slug+'?google=error');
  }
  const finish=async claims=>{
    const callback=await issue(claims);
    return google.finish(db,request(cookie(callback,'hallet_google_handoff_owner'),{origin}),response(),{slug,panel:'owner'});
  };
  await assert.rejects(()=>finish(),{status:403,message:/Personel girişini kullanın/});
  assert.equal(member.google_sub,null);
  grantAdmin();
  assert.equal((await finish()).canManageBusiness,true);
  await assert.rejects(()=>finish({sub:'98761234'}),{status:401,message:/bağlantısıyla eşleşmedi/});
  await assert.rejects(()=>finish({email:'baska@gmail.com'}),{status:401,message:/giriş hesabına bağlı değil/});
  assert.equal(member.google_sub,sub);
});


test('staff and owner Google sign-ins can overlap in the same browser',async()=>{
  const {db,grantAdmin}=mockDatabase();
  grantAdmin();
  const {client,updateClaims}=mockProvider();
  const google=createGoogleLogin({secret,env,client});
  const jar=new Map();
  const store=out=>{
    for(const entry of out.headers['Set-Cookie']){
      const [pair]=entry.split(';');
      const index=pair.indexOf('='), key=pair.slice(0,index);
      if(pair.endsWith('='))jar.delete(key);else jar.set(key,pair);
    }
  };
  const send=()=>request([...jar.values()].join('; '),{origin});
  const authorizations=[];
  for(const panel of ['staff','owner']){
    const start=response();
    google.start(send(),start,{slug,panel});
    store(start);
    authorizations.push(new URL(start.headers.Location));
  }
  for(const url of authorizations){
    updateClaims({sub,email,email_verified:true,nonce:url.searchParams.get('nonce'),iss:'https://accounts.google.com',
      aud:env.GOOGLE_CLIENT_ID,exp:Date.now()/1000+600});
    const out=response();
    await google.callback(send(),out,{state:url.searchParams.get('state'),code:'the-code'},async()=>db);
    store(out);
  }
  for(const panel of ['staff','owner']){
    const out=response();
    assert.equal((await google.finish(db,send(),out,{slug,panel})).canManageBusiness,true);
    store(out);
  }
});

test('Google configuration requires an exact callback path and HTTPS outside loopback',()=>{
  for(const bad of ['http://example.test/api/v1/staff/google/callback','https://example.test/other',
    'https://user@example.test/api/v1/staff/google/callback','https://example.test/api/v1/staff/google/callback?x=1']){
    assert.equal(createGoogleLogin({secret,env:{...env,GOOGLE_REDIRECT_URI:bad}}).enabled,false);
  }
  const {client}=mockProvider();
  const google=createGoogleLogin({secret,env,client});
  assert.throws(()=>google.start(request(),response(),{slug:'x/../',panel:'owner'}),err=>err.status===400);
  assert.throws(()=>google.start(request(),response(),{slug,panel:'//example.test'}),err=>err.status===400);
});

test('Google accepts either registered IPv4 loopback alias at the configured port',()=>{
  const {client}=mockProvider();
  for(const primaryHost of ['127.0.0.1','localhost']){
    const primary='http://'+primaryHost+':4387/api/v1/staff/google/callback';
    const google=createGoogleLogin({secret,env:{...env,GOOGLE_REDIRECT_URI:primary},client});
    for(const alias of ['127.0.0.1','localhost']){
      const req=request('',{host:alias+':4387'});
      assert.equal(google.isAvailable(req),true);
      const res=response();
      google.start(req,res,{slug,panel:'staff'});
      assert.equal(new URL(res.headers.Location).searchParams.get('redirect_uri'),
        'http://'+alias+':4387/api/v1/staff/google/callback');
    }
    assert.equal(google.isAvailable(request('',{host:'localhost:4388'})),false);
    assert.equal(google.isAvailable(request('',{host:'external.test','x-forwarded-host':'localhost:4387'})),false);
  }
  const google=createGoogleLogin({secret,env:{...env,GOOGLE_REDIRECT_URI:'https://randevu.example.com/api/v1/staff/google/callback'},client});
  assert.equal(google.isAvailable(request('',{host:'randevu.example.com'})),true);
  assert.equal(google.isAvailable(request('',{host:'localhost:4387'})),false);
});

test('linked customer shortcuts use silent Google for the exact account without broadening the grant',async()=>{
  const {client,updateClaims}=mockProvider();
  const google=createGoogleLogin({secret,env,client});
  const {db}=mockDatabase();
  const cust={id:52n,email,firstName:'',lastName:'',phone:null};
  const googleSub=sub;
  let grants=1, activeCustomer=52n, currentMember=null;
  const query=db.query.bind(db);
  db.query=async(sql,args)=>{
    if(sql.includes('FROM customer_sessions'))return activeCustomer?[{...cust,id:activeCustomer}]:[];
    if(sql.startsWith('SELECT a.id FROM customer_accounts a WHERE a.id=?'))return args[0]===activeCustomer?[{id:activeCustomer}]:[];
    if(sql.includes('FROM customer_accounts c')){
      assert.deepEqual(args,[52n,slug]);
      return [{slug,businessName:'Test',role:'staff',admin:grants,googleSub,membershipId:7n}];
    }
    if(sql.includes('TIMESTAMPDIFF'))return currentMember?[{id:currentMember,active:1,validCredential:1,expiresIn:20}]:[];
    if(sql.includes('FROM business_admin_grants'))return grants?[{allowed:1}]:[];
    return query(sql,args);
  };
  const browserCookie='hallet_customer_session='+Buffer.alloc(32,2).toString('base64url');
  const loopbackRequest=(cookies='',headers)=>({...request(cookies,headers),socket:{remoteAddress:'127.0.0.1'}});
  const direct=response();
  currentMember=7n;
  await google.startLinked(db,loopbackRequest(browserCookie),direct,{slug,panel:'owner'});
  assert.equal(direct.headers.Location,'/isletme/'+slug);
  const noProvider=createGoogleLogin({secret,env:{}}),passwordShortcut=response();
  await noProvider.startLinked(db,loopbackRequest(browserCookie),passwordShortcut,{slug,panel:'owner'});
  assert.equal(passwordShortcut.headers.Location,'/isletme/'+slug);
  currentMember=8n;
  const issue=async(panel='owner')=>{
    const start=response();
    await google.startLinked(db,loopbackRequest(browserCookie),start,{slug,panel});
    const oauth=new URL(start.headers.Location);
    assert.equal(oauth.searchParams.get('prompt'),'none');
    assert.equal(oauth.searchParams.get('login_hint'),sub);
    return {oauth,stateCookie:cookie(start,'hallet_google_state_'+panel+'_linked')};
  };
  const callback=async({oauth,stateCookie},claims={})=>{
    updateClaims({sub,email,email_verified:true,nonce:oauth.searchParams.get('nonce'),iss:'https://accounts.google.com',
      aud:env.GOOGLE_CLIENT_ID,exp:Date.now()/1000+600,...claims});
    const out=response();
    await google.callback(loopbackRequest(browserCookie+'; '+stateCookie),out,{state:oauth.searchParams.get('state'),code:'test'},async()=>db);
    return out;
  };
  const different=await callback(await issue(),{sub:'other-subject'});
  assert.equal(different.headers.Location,'/isletme/'+slug+'?google=linked-error');
  const linked=await callback(await issue());
  assert.equal(linked.headers.Location,'/isletme/'+slug+'?google=linked-ready');
  const handoff=cookie(linked,'hallet_google_handoff_owner_linked');
  const ready=loopbackRequest(browserCookie+'; '+handoff,{origin});
  await assert.rejects(()=>google.finish(db,ready,response(),{slug,panel:'owner'}),{status:401});
  await assert.rejects(()=>google.finish(db,request(handoff,{origin}),response(),{slug,panel:'owner',linked:true}),{status:401});
  activeCustomer=53n;
  await assert.rejects(()=>google.finish(db,ready,response(),{slug,panel:'owner',linked:true}),{status:401});
  activeCustomer=52n;
  grants=0;
  await assert.rejects(()=>google.finish(db,ready,response(),{slug,panel:'owner',linked:true}),{status:403});
  await assert.rejects(()=>issue(),{status:403});
  const staff=await callback(await issue('staff'));
  assert.equal(staff.headers.Location,'/panel/'+slug+'?google=linked-ready');
  assert.equal((await google.finish(db,loopbackRequest(browserCookie+'; '+cookie(staff,'hallet_google_handoff_staff_linked'),{origin}),response(),
    {slug,panel:'staff',linked:true})).role,'staff');
  const pending=await issue('staff');
  activeCustomer=null;
  assert.equal((await callback(pending)).headers.Location,'/panel/'+slug+'?google=linked-error');
  const guest=response();
  await google.startLinked(db,request(),guest,{slug,panel:'staff'});
  assert.equal(guest.headers.Location,'/panel/'+slug+'?google=linked-error');
});

test('panel return reuses the current customer session or silently verifies its existing linked account', async()=>{
  const {client,updateClaims}=mockProvider();
  const google=createGoogleLogin({secret,env,client});
  const member={id:7n,business_id:5n};
  const customer={id:52n,email,firstName:'',lastName:'',phone:null};
  let active=null,linked=true,created=false;
  const conn={async beginTransaction(){},async commit(){},async rollback(){},async end(){},async query(sql,params){
    if(sql.includes('FROM customer_sessions'))return active?[active]:[];
    if(sql.startsWith('SELECT a.id FROM customer_accounts a WHERE a.id=?'))return params[0]===customer.id?[{id:customer.id}]:[];
    if(sql.includes('FROM browser_auth_sessions'))return [{customerTokenHash:null}];
    if(sql.startsWith('UPDATE browser_auth_sessions'))return {affectedRows:1};
    if(sql.includes('JOIN customer_accounts c')){
      assert.deepEqual(params,[member.id,member.business_id]);
      return linked?[{id:customer.id,subject:sub}]:[];
    }
    if(sql.startsWith('INSERT INTO customer_sessions')){
      assert.equal(params[1],customer.id);
      created=true;
      return {};
    }
    throw new Error('Unexpected query');
  }};
  const req=(cookies='')=>({...request(cookies,{origin}),socket:{remoteAddress:'127.0.0.1'}});
  const cookieName='hallet_customer_session';
  const matchesCurrent=req(cookieName+'='+Buffer.alloc(32,2).toString('base64url'));
  active=customer;
  const reuse=response();
  assert.deepEqual(await google.customerReturn(conn,matchesCurrent,reuse,member),{destination:'/hesabim#randevularim'});
  assert.equal(reuse.headers['Set-Cookie'],undefined);
  assert.equal(created,false);

  active=null;linked=false;
  assert.deepEqual(await google.customerReturn(conn,req(),response(),member),{destination:'/hesabim#randevularim'});
  linked=true;
  const start=response();
  const {destination}=await google.customerReturn(conn,req(),start,member);
  const auth=new URL(destination);
  assert.equal(auth.searchParams.get('prompt'),'none');
  assert.equal(auth.searchParams.get('login_hint'),sub);
  const browserState=cookie(start,'hallet_google_state_customer_linked');
  const state=auth.searchParams.get('state');
  const nonce=auth.searchParams.get('nonce');
  const missingState=response();
  await google.callback(req(),missingState,{state,code:'test'},async()=>assert.fail('Missing state must not use the database'));
  assert.equal(missingState.headers.Location,'/hesabim?google=linked-error#randevularim');
  const callback=async claims=>{
    updateClaims({sub,email,email_verified:true,nonce,iss:'https://accounts.google.com',
      aud:env.GOOGLE_CLIENT_ID,exp:Date.now()/1000+600,...claims});
    const out=response();
    await google.callback(req(browserState),out,{state,code:'test'},async()=>conn);
    return out;
  };
  assert.equal((await callback({sub:'wrong-account'})).headers.Location,'/hesabim?google=linked-error#randevularim');
  assert.equal(created,false);
  linked=false;
  assert.equal((await callback({})).headers.Location,'/hesabim?google=linked-error#randevularim');
  assert.equal(created,false);
  linked=true;
  active={...customer,id:99n};
  const alreadySignedIn=response();
  await google.callback(req(browserState+'; '+cookieName+'='+Buffer.alloc(32,3).toString('base64url')),
    alreadySignedIn,{state,code:'test'},async()=>conn);
  assert.equal(alreadySignedIn.headers.Location,'/hesabim#randevularim');
  assert.equal(alreadySignedIn.headers['Set-Cookie'].length,1);
  assert.equal(created,false);
  active=null;
  const successful=await callback({});
  assert.equal(successful.headers.Location,'/hesabim#randevularim');
  assert.ok(successful.headers['Set-Cookie'].some(value=>value.startsWith(cookieName+'=')));
  assert.equal(created,true);
});

test('a pending Google redirect cannot restore a revoked browser session',async()=>{
  const {db,closeBrowser}=mockDatabase();
  const {client,updateClaims}=mockProvider();
  const google=createGoogleLogin({secret,env,client});
  const start=response();
  google.start(request(),start,{slug,panel:'owner'});
  const url=new URL(start.headers.Location);
  const state=url.searchParams.get('state'),nonce=url.searchParams.get('nonce');
  updateClaims({sub,email,email_verified:true,nonce,iss:'https://accounts.google.com',
    aud:env.GOOGLE_CLIENT_ID,exp:Date.now()/1000+600});
  closeBrowser();
  const out=response();
  await google.callback(request(cookie(start,'hallet_google_state_owner')),out,{state,code:'valid'},async()=>db);
  assert.equal(out.headers.Location,'/isletme/'+slug+'?google=error');
  assert.equal(out.headers['Set-Cookie'].some(value=>value.startsWith('hallet_google_handoff_owner=')),false);
});
