const {createHash, createHmac, randomBytes, timingSafeEqual}=require('node:crypto');
const {fail, salonSlug, canonicalSalonSlug, transaction}=require('./common.cjs');
const {canManageBusiness}=require('./admin-grants.cjs');
const {normalizeGoogleEmail}=require('./account.cjs');
const {unbannedAccount,lockActiveAccount}=require('./account-bans.cjs');
const {staffSession,latestBrowserMember,linkedPanelMemberships,linkedCustomer}=require('./staff.cjs');
const {normalizeCustomerEmail,signInGoogle,setCustomerSession,readCustomerSession}=require('./customer-account.cjs');
const {browserId,ensureBrowser,requireBrowser}=require('./browser-auth.cjs');

// Google OpenID Connect server flow: https://developers.google.com/identity/openid-connect/openid-connect
const provider='https://accounts.google.com';
const callbackPath='/api/v1/staff/google/callback';
const customerAppointments='/hesabim#randevularim';
const customerReturnError='/hesabim?google=linked-error#randevularim';
const loopbackAliases=['localhost','127.0.0.1'];
const loginPanels=['staff','owner','customer'];
const stateLifetime=10*60;
const handoffLifetime=60;
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const googleSubjectPattern=/^[\x21-\x7e]{1,255}$/;
const randomToken=()=>randomBytes(32).toString('base64url');
const hash=value=>createHash('sha256').update(value).digest();
const handoffDigest=(origin,token,browser,customerId)=>hash(origin+'\0'+token+'\0'+browser.toString('hex')+(customerId?'\0customer:'+customerId:''));

function readConfig(env) {
  const clientId=env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret=env.GOOGLE_CLIENT_SECRET?.trim();
  if(!clientId || !clientSecret || !env.GOOGLE_REDIRECT_URI) return null;
  let redirect;
  try {redirect=new URL(env.GOOGLE_REDIRECT_URI);}catch{return null;}
  const secure=redirect.protocol==='https:';
  const loopback=redirect.protocol==='http:' && [...loopbackAliases,'[::1]'].includes(redirect.hostname);
  if((!secure && !loopback) || redirect.username || redirect.password || redirect.search || redirect.hash ||
    redirect.pathname!==callbackPath) return null;
  const redirects=new Map([[redirect.host,redirect]]);
  if(loopback && loopbackAliases.includes(redirect.hostname)){
    const alias=new URL(redirect);
    alias.hostname=loopbackAliases.find(name=>name!==redirect.hostname);
    redirects.set(alias.host,alias);
  }
  return {clientId,clientSecret,redirects,secure};
}

function panelPath(panel,slug) {
  if(panel==='customer') return '/hesabim';
  if(panel==='platform') return '/hallet-admin';
  return (panel==='owner'?'/isletme/':'/panel/')+slug;
}

function panelType(value,allowCustomer=false) {
  if(value!=='staff' && value!=='owner' && !(allowCustomer && (value==='customer' || value==='platform'))) fail(400,'Geçersiz giriş paneli.');
  return value;
}

function cookieValue(req,name) {
  const prefix=name+'=';
  const matches=(req.headers.cookie||'').split(';').map(value=>value.trim()).filter(value=>value.startsWith(prefix));
  return matches.length===1?matches[0].slice(prefix.length):'';
}

function equal(left,right) {
  if(typeof left!=='string' || typeof right!=='string') return false;
  const a=Buffer.from(left), b=Buffer.from(right);
  return a.length===b.length && timingSafeEqual(a,b);
}

function combinedCookies(res,cookies){
  return [...new Set([].concat(res.getHeader('Set-Cookie')||[],cookies))];
}
function redirectTo(res,location,cookies) {
  res.writeHead(303,{
    Location:location,
    'Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',
    'Set-Cookie':combinedCookies(res,cookies)
  });
  res.end();
}

function createGoogleLogin({secret,env=process.env,client,platform}={}) {
  const config=readConfig(env);
  const clients=new Map();
  const secure=config?.secure;
  const prefix=secure?'__Host-':'';
  const stateName=(panel,linked)=>prefix+'hallet_google_state_'+panel+(linked?'_linked':'');
  const handoffName=(panel,linked)=>prefix+'hallet_google_handoff_'+panel+(linked?'_linked':'');
  const statePath=secure?'/':callbackPath;
  const finishPath=secure?'/':'/api/v1/staff/google/finish';
  const serialize=(name,value,path,maxAge)=>name+'='+value+'; Path='+path+'; HttpOnly; SameSite=Lax; Max-Age='+maxAge+(secure?'; Secure':'');
  const stateCookie=(panel,value,maxAge,linked)=>serialize(stateName(panel,linked),value,statePath,maxAge);
  const handoffCookie=(panel,value,maxAge,linked)=>serialize(handoffName(panel,linked),value,finishPath,maxAge);
  const sign=body=>createHmac('sha256',secret).update('hallet-google-state-v1:').update(body).digest('base64url');
  const redirectFor=req=>typeof req.headers.host==='string'?config?.redirects.get(req.headers.host.toLowerCase()):undefined;
  const isAvailable=req=>Boolean(redirectFor(req));

  function requireRedirect(req) {
    const redirect=redirectFor(req);
    if(!redirect) fail(503,'Google ile giriş bu adreste kullanılamıyor.');
    return redirect;
  }

  function stateFromCookie(req,panel,state,linked) {
    const value=cookieValue(req,stateName(panel,linked));
    if(value.length>1536) return null;
    const [body,signature,extra]=value.split('.');
    if(!body || !signature || extra!==undefined || !equal(sign(body),signature)) return null;
    try {
      const data=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));
      if(data.panel!==panel || Boolean(data.linked)!==linked || !equal(data.state,state)) return null;
      if(panel==='customer' || panel==='platform'){
        if(data.slug!==null) return null;
      } else salonSlug(data.slug);
      return data.expires>Date.now() && tokenPattern.test(data.nonce) &&
        tokenPattern.test(data.verifier)?data:null;
    }catch{return null;}
  }

  function prepareAuthorization(req,input,linked,browser) {
    const redirect=requireRedirect(req);
    const panel=panelType(input.panel,true);
    const standalone=panel==='customer' || panel==='platform';
    if(standalone && input.slug!==undefined)fail(400,'Bu giriş için salon adresi gerekmez.');
    if(panel==='platform' && (!platform?.googleConfigured || linked))fail(503,'Hallet yönetimi için Google girişi kullanılamıyor.');
    const slug=standalone?null:canonicalSalonSlug(input.slug);
    const state=(panel==='platform'?'pa.':panel==='customer' && linked?'cr.':'')+randomToken(),nonce=randomToken(),verifier=randomToken();
    if(!browser)fail(401,'Tarayıcı oturumu sona erdi. Yeniden giriş yapın.');
    const data={slug,panel,state,nonce,verifier,linked,browser:browser.toString('hex'),origin:redirect.origin,expires:Date.now()+stateLifetime*1000};
    const body=Buffer.from(JSON.stringify(data)).toString('base64url');
    const authorization=new URL('/o/oauth2/v2/auth',provider);
    authorization.search=new URLSearchParams({
      client_id:config.clientId,redirect_uri:redirect.href,response_type:'code',scope:'openid email',
      state,nonce,code_challenge:hash(verifier).toString('base64url'),code_challenge_method:'S256',
      ...(linked?{prompt:'none',login_hint:linked.subject}:{prompt:'select_account'})
    }).toString();
    return {destination:authorization.href,cookies:[stateCookie(panel,body+'.'+sign(body),stateLifetime,linked),handoffCookie(panel,'',0,linked)]};
  }

  function start(req,res,input,linked,browser=browserId(req)){
    const {destination,cookies}=prepareAuthorization(req,input,linked,browser);
    return redirectTo(res,destination,cookies);
  }

  async function customerReturn(conn,req,res,member,oauthEnabled=true){
    const destination=customerAppointments;
    if(!oauthEnabled || await readCustomerSession(conn,req) || !isAvailable(req))return {destination};
    const customer=await linkedCustomer(conn,member.id,member.business_id);
    if(typeof customer?.subject!=='string' || !googleSubjectPattern.test(customer.subject))return {destination};
    const authorization=prepareAuthorization(req,{panel:'customer'},{subject:customer.subject,customerId:String(customer.id),
      memberId:String(member.id),businessId:String(member.business_id)},browserId(req));
    res.setHeader('Set-Cookie',combinedCookies(res,authorization.cookies));
    return {destination:authorization.destination};
  }

  async function startLinked(conn,req,res,input,oauthEnabled=true){
    const slug=canonicalSalonSlug(input.slug),panel=panelType(input.panel);
    const destination=panelPath(panel,slug)+'?google=linked-error';
    if(req.headers['sec-fetch-site']==='cross-site')return redirectTo(res,destination,[]);
    const customer=await readCustomerSession(conn,req);
    if(!customer)return redirectTo(res,destination,[]);
    const [membership]=await linkedPanelMemberships(conn,customer.id,slug);
    const needed=panel==='owner'?['owner','admin']:['staff'];
    if(!membership || !needed.some(role=>membership.panels.includes(role)))fail(403,'Bu panel için yetkiniz bulunmuyor.');
    if(typeof membership.googleSub!=='string' || !googleSubjectPattern.test(membership.googleSub))return redirectTo(res,destination,[]);
    const current=await latestBrowserMember(conn,browserId(req),slug);
    if(current && current.id===membership.membershipId)return redirectTo(res,panelPath(panel,slug),[]);
    if(!oauthEnabled || !isAvailable(req))return redirectTo(res,destination,[]);
    return start(req,res,{slug,panel},{customerId:String(customer.id),subject:membership.googleSub},await ensureBrowser(conn,req,res));
  }

  async function readIdentity(code,state,redirect) {
    if(!client && !clients.has(redirect.origin)){
      const {OAuth2Client}=require('google-auth-library');
      clients.set(redirect.origin,new OAuth2Client({
        clientId:config.clientId,clientSecret:config.clientSecret,redirectUri:redirect.href,
        transporterOptions:{timeout:8000,retryConfig:{retry:0}}
      }));
    }
    const auth=client || clients.get(redirect.origin);
    const {tokens}=await auth.getToken({code,codeVerifier:state.verifier,redirect_uri:redirect.href});
    if(!tokens.id_token) return null;
    const ticket=await auth.verifyIdToken({idToken:tokens.id_token,audience:config.clientId});
    const claims=ticket.getPayload();
    // The library validates the signature and standard claims. Check the browser nonce and linked Gmail as well.
    if(!claims || ![provider,'accounts.google.com'].includes(claims.iss) || claims.aud!==config.clientId ||
      claims.exp<=Date.now()/1000 || !Number.isFinite(claims.exp) || !equal(claims.nonce,state.nonce) ||
      claims.email_verified!==true || typeof claims.sub!=='string' || !googleSubjectPattern.test(claims.sub)) return null;
    const gmail=normalizeGoogleEmail(claims.email);
    if(state.panel!=='customer' && state.panel!=='platform')return gmail?{email:gmail,sub:claims.sub}:null;
    const workspace=typeof claims.hd==='string' && claims.hd.length>0;
    const email=gmail || (workspace && normalizeCustomerEmail(claims.email));
    // Link an existing verified mailbox only for Gmail. Workspace addresses can be reissued.
    return email?{email,sub:claims.sub,linkEmail:Boolean(gmail)}:null;
  }

  async function callback(req,res,input,open,oauthEnabled=true) {
    const redirect=requireRedirect(req);
    const startedCustomerReturn=typeof input.state==='string' && input.state.startsWith('cr.') && tokenPattern.test(input.state.slice(3));
    const startedPlatform=typeof input.state==='string' && input.state.startsWith('pa.') && tokenPattern.test(input.state.slice(3));
    const state=startedPlatform?stateFromCookie(req,'platform',input.state,false):startedCustomerReturn?stateFromCookie(req,'customer',input.state,true):
      typeof input.state==='string' && tokenPattern.test(input.state)?loginPanels.map(panel=>stateFromCookie(req,panel,input.state,false) ||
        (panel==='customer'?null:stateFromCookie(req,panel,input.state,true))).find(Boolean):null;
    if(!state || state.origin!==redirect.origin)return redirectTo(res,startedPlatform?'/hallet-admin?google=error':startedCustomerReturn?customerReturnError:'/panel?google=error',[]);
    const clear=stateCookie(state.panel,'',0,state.linked);
    const destination=panelPath(state.panel,state.slug);
    const returningCustomer=Boolean(state.linked && state.panel==='customer');
    const error=()=>redirectTo(res,returningCustomer?customerReturnError:destination+(state.linked?'?google=linked-error':'?google=error'),[clear]);
    if(!oauthEnabled)return error();
    const browser=browserId(req);
    if(!browser || browser.toString('hex')!==state.browser)return error();
    if(input.error || typeof input.code!=='string' || !/^[\x21-\x7e]{1,4096}$/.test(input.code)) return error();
    let identity;
    try {identity=await readIdentity(input.code,state,redirect);}catch{return error();}
    if(!identity || state.expires<=Date.now() || (state.linked && !equal(identity.sub,state.linked.subject))) return error();
    if(state.panel==='platform'){
      if(!platform?.googleConfigured)return error();
      const conn=await open();
      try{
        if(!await platform.signInGoogle(conn,req,res,identity,browser))return error();
        return redirectTo(res,destination+'?google=ready',[clear]);
      }catch(failure){
        if(failure.status===401)return error();
        throw failure;
      }finally{await conn.end().catch(()=>{});}
    }
    if(state.panel==='customer'){
      const conn=await open();
      try {
        await requireBrowser(conn,browser);
        if(returningCustomer){
          if(await readCustomerSession(conn,req))return redirectTo(res,customerAppointments,[clear]);
          const {memberId,businessId,customerId}=state.linked;
          const target=await linkedCustomer(conn,BigInt(memberId),BigInt(businessId));
          if(!target || String(target.id)!==customerId || !equal(target.subject,identity.sub))return error();
          const sessionCookie=await setCustomerSession(conn,req,res,target.id,browser,{onlyIfMissing:true,onOpen:async()=>{
            const current=await linkedCustomer(conn,BigInt(memberId),BigInt(businessId),true);
            if(!current || String(current.id)!==customerId || !equal(current.subject,identity.sub))fail(401,'Google oturumu açılamadı.');
            await platform?.reconcileCustomer(conn,browser,target.id);
          }});
          return redirectTo(res,customerAppointments,sessionCookie?[clear,sessionCookie]:[clear]);
        }
        const profile=await signInGoogle(conn,identity);
        const sessionCookie=await setCustomerSession(conn,req,res,profile.id,browser,{onOpen:async()=>{
          const members=identity.linkEmail?await conn.query(`SELECT m.id,m.role,u.password_hash FROM user_accounts a
            JOIN users u ON u.id=a.user_id JOIN memberships m ON m.user_id=u.id JOIN businesses b ON b.id=m.business_id
            WHERE a.google_email=? AND (a.google_sub=? OR a.google_sub IS NULL)
              AND m.is_active AND b.is_active AND u.password_hash IS NOT NULL AND m.role IN ('owner','staff')
              AND ${unbannedAccount('staff','u.id',true)}
            ORDER BY m.id FOR UPDATE`,[identity.email,identity.sub]):[];
          // Explicit customer Google sign-in replaces the browser's previous panel identities.
          await platform?.reconcileCustomer(conn,browser,profile.id);
          await conn.query('DELETE FROM staff_auth_sessions WHERE browser_id=?',[browser]);
          for(const member of members)await staffSession(conn,member,browser,false);
        }});
        return redirectTo(res,destination+'?google=ready',[clear,sessionCookie]);
      }catch(e){
        if(e.status===401 || e.status===409) return error();
        throw e;
      }finally{await conn.end().catch(()=>{});}
    }
    const handoff=randomToken();
    const conn=await open();
    try {
      try {await requireBrowser(conn,browser);}catch(failure){if(failure.status===401)return error();throw failure;}
      if(state.linked){
        const customer=await readCustomerSession(conn,req);
        if(!customer || String(customer.id)!==state.linked.customerId) return error();
      }
      await conn.query('DELETE FROM google_signin_handoffs WHERE expires_at<=UTC_TIMESTAMP(6) LIMIT 100');
      await conn.query(`INSERT INTO google_signin_handoffs (token_hash,email,google_sub,slug,panel,expires_at) VALUES (?,?,?,?,?,TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)))`,
        [handoffDigest(redirect.origin,handoff,browser,state.linked?.customerId),identity.email,identity.sub,state.slug,state.panel,handoffLifetime]);
    }finally{await conn.end();}
    redirectTo(res,destination+(state.linked?'?google=linked-ready':'?google=ready'),[clear,handoffCookie(state.panel,handoff,handoffLifetime,state.linked)]);
  }

  async function finish(conn,req,res,input) {
    const redirect=requireRedirect(req);
    if(req.headers.origin!==redirect.origin) fail(403,'Google oturumu geçerli değil.');
    const slug=canonicalSalonSlug(input.slug),panel=panelType(input.panel);
    const expired='Google giriş oturumu artık geçerli değil. Google ile yeniden giriş yapın.';
    if(input.linked!==undefined && typeof input.linked!=='boolean') fail(400,'Geçersiz giriş türü.');
    const linked=input.linked===true;
    const handoff=cookieValue(req,handoffName(panel,linked));
    res.setHeader('Set-Cookie',handoffCookie(panel,'',0,linked));
    const browser=browserId(req);
    if(!browser || !tokenPattern.test(handoff)) fail(401,expired);
    const customer=linked?await readCustomerSession(conn,req):null;
    if(linked && !customer)fail(401,expired);
    const digest=handoffDigest(redirect.origin,handoff,browser,customer?.id);
    const result=await transaction(conn,async()=>{
      await requireBrowser(conn,browser,true);
      const [ticket]=await conn.query(`SELECT email,google_sub,slug,panel,
        DATE_FORMAT(TIMESTAMPADD(SECOND,-${handoffLifetime},expires_at),'%Y-%m-%d %H:%i:%s.%f') issuedUtc FROM google_signin_handoffs
        WHERE token_hash=? AND expires_at>UTC_TIMESTAMP(6) FOR UPDATE`,[digest]);
      if(!ticket || ticket.slug!==slug || ticket.panel!==panel) return {error:expired};
      await conn.query('DELETE FROM google_signin_handoffs WHERE token_hash=?',[digest]);
      if(linked && (!await lockActiveAccount(conn,'customer',customer.id) ||
          (await readCustomerSession(conn,req))?.id!==customer.id))return {error:expired};
      const [member]=await conn.query(`SELECT m.id,m.business_id,m.role,u.id userId,u.password_hash,a.google_sub
        FROM user_accounts a JOIN users u ON u.id=a.user_id JOIN memberships m ON m.user_id=u.id
        JOIN businesses b ON b.id=m.business_id WHERE a.google_email=? AND b.slug=? AND m.is_active AND b.is_active
          AND ${unbannedAccount('staff','u.id',true)} AND NOT EXISTS (
            SELECT 1 FROM platform_account_actions change_event WHERE change_event.account_kind='staff'
              AND change_event.account_id=u.id AND change_event.created_at_utc>=CAST(? AS DATETIME(6)) FOR UPDATE)
        FOR UPDATE`,[ticket.email,slug,ticket.issuedUtc]);
      if(!member?.password_hash){
        return {error:'Seçtiğiniz Gmail bu işletmedeki giriş hesabına bağlı değil. Profilinizde doğruladığınız Gmail ile tekrar deneyin.'};
      }
      if(member.google_sub!==null && member.google_sub!==ticket.google_sub){
        return {error:'Seçtiğiniz Google hesabı kayıtlı Google bağlantısıyla eşleşmedi. Parolanızla giriş yapıp profilinizdeki bağlantıyı kontrol edin.'};
      }
      const canManage=await canManageBusiness(conn,member);
      if(panel==='owner' && !canManage) return {status:403,error:'Bu hesabın işletme paneli yetkisi yok. Personel girişini kullanın.'};
      if(panel==='staff' && member.role!=='staff') return {status:403,error:'Bu hesabın personel paneli yetkisi yok. İşletme girişini kullanın.'};
      if(member.google_sub===null) {
        try {
          const updated=await conn.query(`UPDATE user_accounts SET google_sub=?
            WHERE user_id=? AND google_email=? AND google_sub IS NULL`,[ticket.google_sub,member.userId,ticket.email]);
          if(updated.affectedRows!==1) return {error:'Google bağlantısı değişti. Yeniden giriş yapın.'};
        }catch(error){
          if(error.errno===1062) return {error:'Google bağlantısı değişti. Yeniden giriş yapın.'};
          throw error;
        }
      }
      await platform?.reconcileStaff(conn,browser,member.userId);
      return {session:await staffSession(conn,member,browser,canManage),member,subject:ticket.google_sub};
    });
    if(!result.session) fail(result.status??401,result.error);
    if(!linked && !await readCustomerSession(conn,req)){
      const target=await linkedCustomer(conn,result.member.id,result.member.business_id);
      if(target && equal(target.subject,result.subject))await setCustomerSession(conn,req,res,target.id,browser,{onlyIfMissing:true,allowUnavailable:true});
    }
    return {...result.session,slug};
  }

  return {enabled:Boolean(config),isAvailable,start,startLinked,customerReturn,callback,finish};
}

module.exports={createGoogleLogin};
