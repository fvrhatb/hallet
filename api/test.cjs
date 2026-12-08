const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const { instant, id } = require('./common.cjs');
const { hashPassword, matches } = require('./staff.cjs');
const {sessionDigest}=require('./browser-auth.cjs');
const { createServer } = require('../app.cjs');
const { settleOwnerBooking } = require('./bookings.cjs');
const { ownerApi } = require('./owner.cjs');
const { changePlatformBusiness } = require('./platform-business-detail.cjs');
test('reject ambiguous instants and malformed identifiers', () => {
  for(const value of ['2027-03-01','2027-02-30T12:00:00Z','2027-03-01T12:00']) assert.throws(() => instant(value));
  assert.equal(instant('2027-03-01T12:00:00+03:00').toISOString(),'2027-03-01T09:00:00.000Z');
  assert.throws(() => id('0'));
});
test('staff passwords use salted hashes and verify correctly', async () => {
  const hash = await hashPassword('test-only-password');
  assert.ok(await matches('test-only-password',hash));
  assert.equal(await matches('different',hash),false);
});

const packageOwnerToken=Buffer.alloc(32,32).toString('base64url');
const packageOwnerBrowser=Buffer.alloc(32,10);
function packageOwnerDatabase({planCode='starter',staffLimit=1,reportsEnabled=0,financeEnabled=0,brandingEnabled=0}={}){
  const resources=new Map([
    [1n,{businessId:11n,kind:'staff',name:'Aktif çalışan',active:1}],
    [2n,{businessId:11n,kind:'staff',name:'Etkinliği kapalı çalışan',active:0}],
    [3n,{businessId:12n,kind:'staff',name:'Başka işletme',active:1}],
    [4n,{businessId:11n,kind:'chair',name:'Koltuk',active:1}]
  ]);
  let locked=false, nextId=5n;
  const conn={
    async beginTransaction(){},async commit(){locked=false;},async rollback(){locked=false;},
    async query(sql,params){
      if(sql.includes('FROM staff_auth_sessions'))return [{id:13n,business_id:11n,role:'owner',businessSlug:'salon'}];
      if(sql.startsWith('SELECT') && sql.includes(' FROM businesses WHERE id=?') && sql.endsWith('FOR UPDATE')){
        assert.equal(params[0],11n);locked=true;return [{id:11n,slug:'salon',active:1,timeZone:'Europe/Istanbul'}];
      }
      if(sql.includes('LEFT JOIN business_plan_selections')){
        assert.equal(params[0],11n);
        return [{timeZone:'Europe/Istanbul',selectedPlanCode:planCode}];
      }
      if(sql.includes('FROM business_subscription_periods'))return [];
      if(sql.includes('FROM platform_plan_catalog')){
        assert.deepEqual(params,[planCode]);
        return [{code:planCode,monthlyMinor:100,yearlyMinor:1000,branchLimit:1,staffLimit,reportsEnabled,financeEnabled,brandingEnabled,revision:1,updatedAt:null}];
      }
      if(sql.includes('COUNT(*)') && sql.includes('FROM resources')){
        assert.equal(locked,true);
        assert.notEqual(planCode,null);
        assert.notEqual(staffLimit,null);
        assert.match(sql,/kind='staff'/);
        assert.match(sql,/is_active/);
        const count=[...resources.values()].filter(row=>row.businessId===params[0] && row.kind==='staff' && row.active).length;
        return [{count:BigInt(count)}];
      }
      if(sql.includes('FROM resources') && sql.includes("kind='staff'")){
        const row=resources.get(params[1]);
        return row?.businessId===params[0] && row.kind==='staff'?[{id:params[1],active:row.active,is_active:row.active}]:[];
      }
      if(sql.startsWith('UPDATE resources')){
        const [name,active,businessId,id]=params;
        assert.equal(resources.get(id).businessId,businessId);
        Object.assign(resources.get(id),{name,active});
        return {};
      }
      if(sql.startsWith('INSERT INTO resources')){
        const [businessId,name,active]=params, insertId=nextId++;
        resources.set(insertId,{businessId,name,active,kind:'staff'});
        return {insertId};
      }
      if(sql.startsWith('INSERT INTO platform_business_audit'))return {insertId:1n};
      if(sql.startsWith('UPDATE branch_resources') || sql.startsWith('INSERT INTO platform_business_event_context') ||
        sql.startsWith('INSERT INTO platform_audit_diffs'))return {};
      if(sql.includes('LEFT JOIN business_logos'))return [{name:'Salon',profileBusinessId:null,logoDigest:'existing-logo',coverDigest:'existing-cover',useCover:1}];
      if(sql.startsWith('SELECT time_zone timeZone FROM businesses'))return [{timeZone:'Europe/Istanbul'}];
      if(sql.includes('FROM businesses b LEFT JOIN branches br'))return [{name:'Salon',zone:'Europe/Istanbul',branchName:null}];
      if(sql.includes('SELECT period.idx'))return Array.from({length:31},(_,index)=>({total:index===0?1n:0n,web:index===0?1n:0n}));
      if(sql.includes("AND a.source='web'"))return [{customers:1n}];
      if(sql.includes('cancelledCustomers'))return [{total:1n,completed:1n,customers:1n}];
      if(sql.includes('repeatCustomers'))return [{customers:1n,repeatCustomers:0n}];
      if(sql.includes('WITH selections AS'))return [{serviceId:23n,name:'Kesim',bookings:1n,completed:1n}];
      if(sql.includes('LIMIT 20'))return [];
      if(/FROM (?:branches br|branch_resources ba|services|offerings|offering_resources er|memberships m|business_onboarding)\b/.test(sql))return [];
      throw Error('Unexpected owner query '+sql);
    }
  };
  return {conn,resources,call:(route,method='GET',input={})=>ownerApi(conn,packageOwnerToken,route,method,input,'test-secret',null,packageOwnerBrowser)};
}

test('owner staff limit rejects increases while existing staff and inactive records remain editable',async()=>{
  const {call,resources}=packageOwnerDatabase();
  const save=(options={})=>call('ownerStaff','PUT',{name:'Çalışan',active:true,branchIds:[],...options});
  await assert.rejects(save(),{status:409});
  await assert.rejects(save({id:'2'}),{status:409});
  await assert.rejects(save({id:'3'}),{status:404});
  assert.equal(resources.size,4);
  assert.equal(resources.get(2n).active,0);
  assert.deepEqual(await save({id:'1',name:'Yeni ad'}),{id:'1'});
  assert.deepEqual(await save({active:false}),{id:'5'});
  assert.equal(resources.get(5n).active,0);
  await save({id:'1',active:false});
  assert.deepEqual(await save({id:'2'}),{id:'2'});
  assert.equal(resources.get(2n).active,1);
});

test('operator staff edit enforces the same limit and allows a tenant to reduce staff',async()=>{
  const {conn,resources}=packageOwnerDatabase();
  const save=(id,active)=>changePlatformBusiness(conn,'11','staff',{id,active,name:'Çalışan',branchIds:[]},'operator@example.test');
  await assert.rejects(save('2',true),{status:409});
  resources.get(2n).active=1; // A package change can leave the tenant above its new limit.
  assert.deepEqual(await save('2',true),{id:'2'});
  assert.deepEqual(await save('1',false),{id:'1'});
  assert.equal(resources.get(1n).active,0);
});

test('an unlimited or legacy package permits new active staff',async()=>{
  for(const options of [{staffLimit:null},{planCode:null}]){
    const {call}=packageOwnerDatabase(options);
    assert.deepEqual(await call('ownerStaff','PUT',{name:'Çalışan',active:true,branchIds:[]}),{id:'5'});
  }
});

test('owner package restrictions cover reports, cash and branding endpoints',async()=>{
  const {call}=packageOwnerDatabase();
  for(const [route,method,input] of [
    ['ownerReports','GET'],['ownerCash','GET'],['ownerAppointmentCash','GET',{appointmentId:'10'}],
    ['ownerCash','POST'],['ownerCashVoid','POST'],['ownerLogo','PUT',Buffer.alloc(0)],['ownerLogo','DELETE'],
    ['ownerCover','PUT',Buffer.alloc(0)],['ownerCover','DELETE'],['ownerCard','PUT',{mode:'logo'}]
  ]){
    await assert.rejects(call(route,method,input),{status:403},route+' '+method);
  }
});

test('owner overview reports entitlements while preserving published branding',async()=>{
  const restricted=await packageOwnerDatabase().call('ownerOverview');
  assert.deepEqual(restricted.entitlements,{staffLimit:1,branchLimit:1,features:{reports:false,finance:false,branding:false}});
  assert.equal(restricted.profile.cardMode,'cover');
  assert.equal(restricted.profile.coverImage,'/api/v1/salons/salon/cover?v=existing-cover');
  const legacy=await packageOwnerDatabase({planCode:null}).call('ownerOverview');
  assert.deepEqual(legacy.entitlements,{staffLimit:null,branchLimit:null,features:{reports:true,finance:true,branding:true}});
  assert.equal(legacy.onboarding,null);
});

test('owner page skips the initial session request only when the browser cookie is absent',async t=>{
  const server=createServer({secret:'test-only-secret-at-least-32-bytes',open:async()=>assert.fail('unexpected database connection')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const guest=await fetch(origin+'/isletme');
  assert.equal(guest.headers.get('cache-control'),'no-store');
  assert.match(await guest.text(),/<html lang="tr" data-owner-session-absent>/);
  const returning=await fetch(origin+'/isletme/salon',{headers:{Cookie:'hallet_browser_session='+Buffer.alloc(32,7).toString('base64url')}});
  assert.equal(returning.headers.get('cache-control'),'no-store');
  assert.doesNotMatch(await returning.text(),/data-owner-session-absent/);
  assert.doesNotMatch(await (await fetch(origin+'/panel')).text(),/data-owner-session-absent/);
});

test('owner resume can return fresh scoped overview with the browser-verified session',async t=>{
  const browserToken=Buffer.alloc(32,10).toString('base64url');
  const browser=sessionDigest(browserToken),tokenHash=sessionDigest(packageOwnerToken);
  const {conn}=packageOwnerDatabase();
  let overviewReads=0;
  let overviewError;
  const db={...conn,async end(){},async query(sql,params){
    if(sql.includes('TIMESTAMPDIFF') && sql.includes('FROM staff_auth_sessions')){
      return params[0].equals(browser) && params[1]==='salon'?[{tokenHash,id:13n,business_id:11n,
        role:'owner',slug:'salon',active:1,validCredential:1,expiresIn:100}]:[];
    }
    if(sql.includes('FROM staff_auth_sessions')){
      overviewReads++;
      assert.deepEqual(params,[tokenHash,browser]);
      if(overviewError)throw overviewError;
    }
    return conn.query(sql,params);
  }};
  const server=createServer({secret:'test-only-secret-at-least-32-bytes',open:async()=>db});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const resume=(payload,{from=origin,cookie=browserToken}={})=>fetch(origin+'/api/v1/staff/resume',{method:'POST',
    headers:{Origin:from,'Content-Type':'application/json',Authorization:'Bearer '+packageOwnerToken,
      ...(cookie?{Cookie:'hallet_browser_session='+cookie}:{})},body:JSON.stringify(payload)});
  const input={slug:'salon',panel:'owner',includeOwnerOverview:true};
  const result=await resume(input);
  assert.equal(result.status,200);
  assert.equal(result.headers.get('cache-control'),'no-store');
  const {session,overview}=await result.json();
  assert.equal(session.accessToken,packageOwnerToken);
  assert.equal(overview.entitlements.staffLimit,1);
  assert.equal(overviewReads,1);
  assert.deepEqual(await (await resume(input,{cookie:null})).json(),{session:null});
  assert.deepEqual(await (await resume({...input,slug:'other-tenant'})).json(),{session:null});
  assert.deepEqual(await (await resume(input,{cookie:Buffer.alloc(32,11).toString('base64url')})).json(),{session:null});
  assert.equal((await resume(input,{from:'https://other.example'})).status,403);
  assert.equal((await resume({...input,panel:'staff'})).status,400);
  assert.equal((await resume({...input,includeOwnerOverview:'yes'})).status,400);
  assert.deepEqual(Object.keys(await (await resume({slug:'salon',panel:'owner'})).json()),['session']);
  assert.equal(overviewReads,1);
  overviewError=Object.assign(new Error('temporary overview outage'),{status:503});
  const retry=await resume(input);
  assert.equal(retry.status,200);
  const retryData=await retry.json();
  assert.equal(retryData.session.accessToken,packageOwnerToken);
  assert.equal(retryData.overview,undefined);
  overviewError=Object.assign(new Error('owner access removed'),{status:403});
  assert.deepEqual(await (await resume(input)).json(),{session:null});
});

test('owner reports stay available when only the cash feature is disabled',async()=>{
  const {call}=packageOwnerDatabase({reportsEnabled:1,brandingEnabled:1});
  const report=await call('ownerReports','GET',{period:'month',date:'2026-12-02'});
  assert.equal(report.scheduled.statuses.completed,1);
  assert.equal('finance' in report,false);
});

test('password entry opens only linked accounts and current panel roles in fresh tabs',async t=>{
  const staffPassword='test-staff-password', customerPassword='test-customer-password';
  const staffEmail='staff@salon.example',customerEmail='customer@gmail.com';
  const member={id:7n,business_id:5n,user_id:9n,role:'staff',slug:'salon',password_hash:await hashPassword(staffPassword)};
  const second={...member,id:8n,business_id:6n,role:'owner',slug:'second'};
  const customer={id:52n,email:customerEmail,passwordHash:await hashPassword(customerPassword)};
  const otherCustomer={...customer,id:53n,email:'other@example.test'};
  const browsers=new Map(), customers=new Map(), sessions=new Map();
  let hasLink=true,hasGrant=true;
  const hex=value=>value.toString('hex');
  const db={async beginTransaction(){},async commit(){},async rollback(){},async end(){},async query(sql,values=[]){
    if(sql.includes('AND b.slug=? AND u.email_key=?'))return values[1]===staffEmail?[member]:[];
    if(sql.includes('u.id=? AND u.password_hash=?'))return values[0]===member.user_id && values[1]===member.password_hash?[member,second]:[];
    if(sql.includes('FROM customer_accounts a WHERE a.email=?'))return [customer,otherCustomer].filter(account=>account.email===values[0]);
    if(sql.includes('FROM customer_accounts a WHERE a.id=?'))return [customer,otherCustomer].filter(account=>account.id===values[0]);
    if(sql.includes('FROM users a WHERE a.id=?'))return [member,second].some(account=>account.user_id===values[0])?[{id:values[0]}]:[];
    if(sql.includes('JOIN customer_accounts c ON c.google_sub=a.google_sub'))return hasLink?[{id:customer.id}]:[];
    if(sql.includes('FROM customer_accounts c JOIN user_accounts a')){
      assert.match(sql,/a\.google_sub=c\.google_sub/);
      assert.doesNotMatch(sql,/OR a\.google_sub IS NULL/);
      return hasLink && values[0]===customer.id?[member,second]:[];
    }
    if(sql.includes('FROM business_admin_grants'))return hasGrant?[{allowed:1}]:[];
    if(sql.startsWith('INSERT INTO browser_auth_sessions')){browsers.set(hex(values[0]),null);return {affectedRows:1};}
    if(sql.startsWith('UPDATE browser_auth_sessions SET expires_at'))return {affectedRows:Number(browsers.has(hex(values[1])))};
    if(sql.startsWith('UPDATE browser_auth_sessions SET customer_token_hash')){browsers.set(hex(values[1]),values[0]);return {affectedRows:1};}
    if(sql.startsWith('SELECT customer_token_hash') && browsers.has(hex(values[0])))return [{customerTokenHash:browsers.get(hex(values[0]))}];
    if(sql.startsWith('DELETE FROM browser_auth_sessions WHERE id=')){
      browsers.delete(hex(values[0]));
      return {};
    }
    if(sql.startsWith('DELETE FROM staff_auth_sessions WHERE browser_id=')){
      for(const [token,entry] of sessions)if(entry.browser===hex(values[0]))sessions.delete(token);
      return {};
    }
    if(sql.startsWith('DELETE FROM staff_auth_sessions') || sql.startsWith('DELETE FROM browser_auth_sessions'))return {};
    if(sql.startsWith('DELETE FROM customer_sessions'))return customers.delete(hex(values[0]));
    if(sql.startsWith('INSERT INTO customer_sessions')){customers.set(hex(values[0]),values[1]);return {};}
    if(sql.includes('FROM customer_sessions'))return [customer,otherCustomer].filter(account=>account.id===customers.get(hex(values[0])));
    if(sql.startsWith('INSERT INTO staff_auth_sessions')){
      const entry=values.length===2?sessions.get(hex(values[1])):{browser:hex(values[4]),member:values[1]===member.id?member:second};
      sessions.set(hex(values[0]),entry);
      return {affectedRows:1};
    }
    if(sql.includes('FROM staff_auth_sessions')){
      const browser=hex(values[0]);
      if(!browsers.has(browser))return [];
      const found=[...sessions].reverse().find(([,entry])=>entry.browser===browser && entry.member.slug===values[1]);
      return found?[{...found[1].member,userId:found[1].member.user_id,tokenHash:Buffer.from(found[0],'hex'),active:1,validCredential:1,expiresIn:120}]:[];
    }
    throw Error('Unexpected query: '+sql);
  }};
  const server=createServer({secret:'test-only-secret-at-least-32-bytes',open:async()=>db});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  async function request(path,body,cookies=''){
    const response=await fetch(origin+'/api/v1/'+path,{method:body?'POST':'GET',
      headers:{Origin:origin,Cookie:cookies,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    return {status:response.status,data:await response.json(),cookies:response.headers.getSetCookie().map(cookie=>cookie.split(';')[0]).join('; ')};
  }
  const staffSignIn=cookies=>request('staff/login',{slug:'salon',email:staffEmail,password:staffPassword,panel:'staff'},cookies);
  const customerSignIn=(password=customerPassword,cookies)=>request('customer/login',{email:customerEmail,password},cookies);
  const resume=async(cookies,panel,slug='salon')=>(await request('staff/resume',{slug,panel},cookies)).data.session;
  const staff=await staffSignIn();
  assert.equal(staff.status,200);
  assert.equal((await request('customer/session',null,staff.cookies)).data.profile?.email,customerEmail);
  assert.equal((await resume(staff.cookies,'owner')).role,'staff');
  assert.equal((await resume(staff.cookies,'owner','second')).role,'owner');
  assert.equal((await customerSignIn(staffPassword)).status,401);
  const client=await customerSignIn();
  assert.equal(client.status,200);
  assert.equal((await resume(client.cookies,'owner')).role,'staff');
  assert.equal((await resume(client.cookies,'staff')).role,'staff');
  assert.equal((await resume(client.cookies,'owner','second')).role,'owner');
  assert.equal(await resume('','owner'),null);
  const independent=await request('customer/login',{email:otherCustomer.email,password:customerPassword});
  const joined=await staffSignIn(independent.cookies);
  assert.equal(joined.status,200);
  assert.doesNotMatch(joined.cookies,/hallet_customer_session=/);
  assert.equal((await request('customer/session',null,independent.cookies)).data.profile?.email,otherCustomer.email);
  hasGrant=false;
  assert.equal(await resume(client.cookies,'owner'),null);
  assert.equal((await resume(client.cookies,'staff')).role,'staff');
  hasLink=false;
  const unrelated=await customerSignIn(customerPassword,client.cookies);
  assert.equal(unrelated.status,200);
  assert.equal(await resume(unrelated.cookies,'staff'),null);
  assert.equal((await request('customer/session',null,(await staffSignIn()).cookies)).data.profile,null);
  await request('customer/logout',{},staff.cookies);
  assert.equal(await resume(staff.cookies,'staff'),null);
  assert.equal((await request('customer/session',null,staff.cookies)).data.profile,null);
});

test('marking an ended appointment as no-show records the actor without awarding completion badges', async () => {
  const now=Date.now(), start=new Date(now-3_600_000), end=new Date(now-1_000);
  const row={business_id:11n,branch_id:31n,id:41n,version:1,status:'confirmed',starts_at_utc:start,ends_at_utc:end};
  const writes=[];
  const conn={async query(sql,params){
    if(sql.includes('FROM appointments a'))return [row];
    assert.doesNotMatch(sql,/business_special_badges/);
    writes.push(params);
    return [];
  }};
  const member={id:21n,business_id:11n};
  const result=await settleOwnerBooking(conn,member,{appointmentId:'41',version:1},'no_show',{queue:async()=>0});
  assert.deepEqual(result,{id:'41',version:2,status:'no_show'});
  assert.deepEqual(writes[0],['no_show',2,11n,31n,41n]);
  assert.deepEqual(writes[1],[11n,31n,41n,2,'status_changed','no_show',start,end,'member',21n]);
  row.ends_at_utc=new Date(now+3_600_000);
  await assert.rejects(settleOwnerBooking(conn,member,{appointmentId:'41',version:1},'no_show'),{status:409});
});

test('the SaaS homepage, public booking and legacy guest links serve their own pages', async t => {
  const server = createServer({secret:'test-only-secret-at-least-32-bytes'});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const pages = [
    ['/', /id="page-title"/],
    ['/index.html', /id="page-title"/],
    ['/isletme-kayit?plan=multi&period=yearly', /id="signup-form"/],
    ['/landing/signup.css', /\.signup-progress/],
    ['/owner/onboarding.css', /\.owner-onboarding/],
    ['/owner/onboarding.js', /createOwnerOnboarding/],
    ['/owner/services.css', /\.service-card/],
    ['/isletme/ornek-isletme', /href="\/booking\/skeleton\.css"[\s\S]*id="overview-state"/],
    ['/isletme/ornek-isletme?kurulum=1', /id="workspace">[\s\S]*id="owner-setup-loading" class="surface owner-onboarding owner-setup-placeholder loading-sheen"/],
    ['/owner/campaigns.js', /campaign-editor/],
    ['/owner/campaigns.css', /\.campaign-editor/],
    ['/booking/campaigns.css', /\.booking-offer/],
    ['/booking/skeleton.css', /@keyframes booking-skeleton-shimmer/],
    ['/isletme', /id="owner-opening"[\s\S]*data-owner-skeleton="agenda"[\s\S]*id="workspace" hidden[\s\S]*id="owner-views"[\s\S]*globalThis\.halletPanelLoading[\s\S]*id="owner-setup-loading"/],
    ['/hesabim', /id="account-loading"[^>]*aria-hidden="true"[\s\S]*class="booking-list booking-loading loading-sheen"[\s\S]*class="surface panel profile loading-sheen"[\s\S]*class="surface panel communication loading-sheen"/],
    ['/booking/service-art.js', /halletServiceArt/],
    ['/salonlar', /id="flow"/],
    ['/s/ornek-isletme', /id="flow"[^>]*aria-busy="true"[\s\S]*class="content booking-skeleton"/],
    ['/s/ornek-isletme?appointment=7', /data-booking-view="detail"[\s\S]*class="manage appointment-detail-skeleton loading-sheen"/],
    ['/?randevularim=1', /id="flow"/]
  ];
  for (const [pathname, content] of pages) {
    const response = await fetch(origin + pathname);
    assert.equal(response.status, 200, pathname);
    assert.match(await response.text(), content, pathname);
  }
});

test('a direct platform business detail link serves the protected administration shell', async t => {
  const server = createServer({secret:'test-only-secret-at-least-32-bytes'});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const path of ['/hallet-admin/isletmeler/42', '/hallet-admin/isletmeler/42/']) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    const policy = response.headers.get('content-security-policy');
    const html = await response.text();
    assert.match(policy, /frame-ancestors 'none'/);
    assert.match(html, /id="platform-opening"[\s\S]*id="dashboard-view" hidden/);
    const inline = html.match(/<script>([\s\S]*?halletPanelLoading[\s\S]*?)<\/script>/);
    assert.ok(inline);
    assert.ok(inline.index < html.indexOf('id="platform-route-loading"'));
    const hash = createHash('sha256').update(inline[1]).digest('base64');
    assert.ok(policy.includes(`script-src 'self' 'sha256-${hash}'`));
    assert.doesNotMatch(policy, /unsafe-inline/);
  }
  assert.equal((await fetch(origin + '/hallet-admin/isletmeler/abc')).status, 404);
});

test('platform subscription workspace and scripts are served under the platform CSP', async t => {
  const server = createServer({secret:'test-only-secret-at-least-32-bytes'});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(origin + '/hallet-admin?abonelik=due');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
  const html = await response.text();
  assert.match(html, /id="subscriptions-view"/);
  assert.match(html, /id="platform-route-loading"/);
  assert.match(html, /href="\/booking\/skeleton\.css"/);
  assert.match(html, /href="\/hallet-admin\?abonelik=due#abonelikler"/);
  for (const [file,type] of [['subscriptions.js','text/javascript'],['subscriptions.css','text/css']]) {
    const asset = await fetch(origin + '/platform/' + file);
    assert.equal(asset.status, 200);
    assert.ok(asset.headers.get('content-type').startsWith(type));
    assert.ok((await asset.text()).length > 0);
  }
});

test('the platform plan editor has an active section and serves its own assets', async t => {
  const server = createServer({secret:'test-only-secret-at-least-32-bytes'});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(origin + '/hallet-admin');
  assert.equal(response.status,200);
  const html = await response.text();
  assert.match(html,/href="#paketler"><svg/);
  assert.match(html,/id="plans-view"/);
  for (const [file,type] of [['plans.js','text/javascript'],['plans.css','text/css']]) {
    const asset = await fetch(origin + '/platform/' + file);
    assert.equal(asset.status,200);
    assert.ok(asset.headers.get('content-type').startsWith(type));
  }
});

test('the platform appointment traffic view serves its active workspace and chart assets', async t => {
  const server = createServer({secret:'test-only-secret-at-least-32-bytes'});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(origin + '/hallet-admin');
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-security-policy'),/default-src 'self'/);
  const html = await response.text();
  assert.match(html,/href="#randevu-trafigi"><svg/);
  assert.match(html,/id="traffic-view"/);
  for (const [file,type] of [['traffic.js','text/javascript'],['traffic.css','text/css']]) {
    const asset = await fetch(origin + '/platform/' + file);
    assert.equal(asset.status,200);
    assert.ok(asset.headers.get('content-type').startsWith(type));
  }
});

test('typed platform user detail links and directory assets serve the protected workspace shell', async t => {
  const server = createServer({secret:'test-only-secret-at-least-32-bytes'});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const path of ['/hallet-admin/kullanicilar/customer/42','/hallet-admin/kullanicilar/staff/42/']) {
    const response = await fetch(origin + path);
    assert.equal(response.status,200,path);
    assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
    const html = await response.text();
    assert.ok(html.includes('id="users-view"'));
    assert.ok(html.includes('id="user-detail-view"'));
    assert.ok(html.includes('href="#kullanicilar"><svg'));
  }
  assert.equal((await fetch(origin + '/hallet-admin/kullanicilar/owner/42')).status,404);
  for (const [file,type] of [['users.js','text/javascript'],['users.css','text/css']]) {
    const response = await fetch(origin + '/platform/' + file);
    assert.equal(response.status,200);
    assert.ok(response.headers.get('content-type').startsWith(type));
  }
});

test('schedule HTTP scopes management changes and keeps staff access read-only', async (t) => {
  const secret = 'test-only-secret-at-least-32-bytes';
  const hash = 'fixture-password-hash';
  const makeToken=membership=>Buffer.alloc(32,membership).toString('base64url');
  const tokenMembers=new Map([21,22,23,24].map(member=>[sessionDigest(makeToken(member)).toString('hex'),String(member)]));
  const browserCookie='hallet_browser_session='+Buffer.alloc(32,90).toString('base64url');
  const assignment = { branchId: 31n, resourceId: 41n, branchName: 'Merkez', staffName: 'Çalışan', timeZone: 'Europe/Istanbul' };
  let hours = [{ weekday: 0, startMinute: 600, endMinute: 720 }];
  const daysOff = new Set();
  const overrides = new Map([['2028-02-29', []]]);
  const businessLocks = [];
  let adminGranted=true;
  const conn = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    async end() {},
    async query(sql, bindings) {
      if (sql.includes('FROM staff_auth_sessions')) {
        const member=tokenMembers.get(bindings[0].toString('hex'));
        if(!member)return [];
        const businessId = member === '23' ? 12n : 11n;
        const role = ['21', '24'].includes(member) ? 'staff' : 'owner';
        return [{ id: member, business_id: businessId, role, password_hash: hash, businessName: 'Salon', businessSlug: 'test-salon', panelEmail: 'panel@example.test' }];
      }
      if (sql.includes('LEFT JOIN business_logos')) return [{name:'Salon',profileBusinessId:null,logoDigest:null}];
      if (sql.includes('FROM business_admin_grants')) return adminGranted && bindings[1] === '24' ? [{ allowed: 1 }] : [];
      if (sql.includes('FROM businesses') && sql.endsWith('FOR UPDATE')) {
        businessLocks.push(bindings[0]);
        return [{ id: bindings[0] }];
      }
      if (sql.includes('FROM resources')) {
        const [businessId, branchId, resourceId] = bindings;
        return businessId === 11n && (bindings.length === 2 || (branchId === 31n && resourceId === 41n)) ? [assignment] : [];
      }
      if (sql.includes('DELETE FROM resource_weekly_hours')) {
        hours = [];
        return {};
      }
      if (sql.includes('INSERT INTO resource_weekly_hours')) {
        for (let i = 0; i < bindings.length; i += 6) {
          const [,,,weekday,startMinute,endMinute] = bindings.slice(i, i + 6);
          hours.push({ weekday, startMinute, endMinute });
        }
        return {};
      }
      if (sql.includes('FROM resource_weekly_hours')) return hours;
      if (sql.includes('INSERT INTO resource_days_off')) {
        if (sql.includes('SELECT')) {
          if (overrides.get(bindings[3])?.length === 0) daysOff.add(bindings[3]);
        } else daysOff.add(bindings[3]);
        return {};
      }
      if (sql.includes('DELETE FROM resource_days_off')) {
        daysOff.delete(bindings[3]);
        return {};
      }
      if (sql.includes('FROM resource_days_off')) {
        return [...new Set([...daysOff, ...Array.from(overrides).filter(([, intervals]) => !intervals.length).map(([date]) => date)])]
          .sort().map(localDate => ({ localDate }));
      }
      if (sql.includes('INSERT INTO resource_date_overrides') || sql.includes('DELETE FROM resource_override_hours')) {
        overrides.set(bindings[3], []);
        return {};
      }
      if (sql.includes('INSERT INTO resource_override_hours')) {
        for (let i = 0; i < bindings.length; i += 6) {
          const [,,,date,startMinute,endMinute] = bindings.slice(i, i + 6);
          overrides.get(date).push({ startMinute, endMinute });
        }
        return {};
      }
      if (sql.includes('DELETE d FROM resource_date_overrides')) {
        const date = bindings[3];
        const intervals = overrides.get(date);
        if (intervals && (sql.includes('LEFT JOIN') ? !intervals.length : intervals.length)) overrides.delete(date);
        return {};
      }
      if (sql.includes('FROM resource_override_hours')) {
        return Array.from(overrides).flatMap(([localDate, intervals]) => intervals.map(interval => ({ localDate, ...interval })));
      }
      throw new Error('Unexpected test query: ' + sql);
    }
  };
  const server = createServer({ secret, open: async () => conn });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  const request = async ({ method = 'GET', token = makeToken(21), path = '/staff/schedule', query = '', body } = {}) => {
    const response = await fetch(url + path + query, {
      method,
      headers: {Authorization:'Bearer '+token,'Content-Type':'application/json',Cookie:browserCookie},
      body: body && JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() };
  };
  assert.equal((await request({ token: 'invalid' })).status, 401);
  const panels=token=>request({ path:'/staff/panels', token });
  assert.equal((await panels('invalid')).status,401);
  assert.deepEqual(await panels(makeToken(21)),{status:200,data:{slug:'test-salon',businessName:'Salon',email:'panel@example.test',panels:['staff']}});
  assert.deepEqual((await panels(makeToken(22))).data.panels,['owner']);
  assert.deepEqual((await panels(makeToken(24))).data.panels,['admin','staff']);
  assert.equal((await request({ token: makeToken(22) })).status, 403);
  const scope = { branchId: '31', resourceId: '41' };
  const query = '?' + new URLSearchParams(scope);
  const owner = options => request({ path: '/owner/schedule', token: makeToken(22), ...options });
  for (const [method, body] of [['PUT', { ...scope, hours }], ['POST', { ...scope, date: '2028-02-29' }], ['DELETE', { ...scope, date: '2028-02-29' }]]) {
    assert.equal((await request({ method, body })).status, 403);
    assert.equal((await owner({ method, body, token: makeToken(21) })).status, 403);
  }
  assert.deepEqual(businessLocks, []);
  const listing = { businessName: 'Salon', assignments: [{ ...assignment, branchId: '31', resourceId: '41' }] };
  assert.deepEqual(await request(), { status: 200, data: listing });
  assert.deepEqual((await request({ query })).data, { ...listing, hours, daysOff: ['2028-02-29'], overrides: [] });
  assert.equal((await request({ query: '?branchId=31&resourceId=42' })).status, 404);
  assert.equal((await request({ query: '?resourceId=41' })).status, 400);
  assert.deepEqual(await owner({ query }), { status: 200, data: { hours, daysOff: ['2028-02-29'], overrides: [] } });
  assert.equal((await owner({ query, token: makeToken(24) })).status, 200);
  assert.equal((await request({ method: 'PUT', body: { ...scope, hours }, token: makeToken(24) })).status, 403);
  assert.equal((await owner({ query, token: makeToken(21) })).status, 403);
  assert.equal((await owner({ query, token: makeToken(23) })).status, 404);
  assert.equal((await owner({ method: 'PUT', body: { ...scope, hours }, token: makeToken(23) })).status, 404);
  assert.equal((await owner({ method: 'POST', body: { ...scope, date: '2027-02-29' } })).status, 400);
  const overlapping = [{ weekday: 3, startMinute: 600, endMinute: 720 }, { weekday: 3, startMinute: 719, endMinute: 800 }];
  assert.equal((await owner({ method: 'PUT', body: { ...scope, hours: overlapping } })).status, 400);
  const schedule = [{ weekday: 3, startMinute: 0, endMinute: 720 }, { weekday: 3, startMinute: 720, endMinute: 1440 }];
  assert.deepEqual((await owner({ method: 'PUT', body: { ...scope, hours: schedule.toReversed() } })).data.hours, schedule);
  const day = { ...scope, date: '2028-02-29' };
  const shift = [{ startMinute: 660, endMinute: 720 }, { startMinute: 720, endMinute: 780 }];
  assert.equal((await owner({ method: 'PUT', body: { ...day, hours: [] } })).status, 400);
  assert.equal((await owner({ method: 'PUT', body: { ...day, hours: schedule } })).status, 400);
  assert.equal((await owner({ method: 'PUT', body: { ...day, hours: [...shift, { startMinute: 700, endMinute: 725 }] } })).status, 400);
  assert.deepEqual(await owner({ method: 'PUT', body: { ...day, hours: shift.toReversed() } }), {
    status: 200, data: { hours: schedule, daysOff: [day.date], overrides: [{ date: day.date, hours: shift }] }
  });
  assert.deepEqual(await owner({ method: 'DELETE', body: { ...day, kind: 'shift' } }), {
    status: 200, data: { hours: schedule, daysOff: [day.date], overrides: [] }
  });
  assert.deepEqual(await owner({ method: 'DELETE', body: day }), {
    status: 200, data: { hours: schedule, daysOff: [], overrides: [] }
  });
  assert.ok(businessLocks.includes(11n));
  adminGranted=false;
  assert.deepEqual((await panels(makeToken(24))).data.panels,['staff']);
});

test('customer cookie discovers only its linked panel roles across active businesses',async t=>{
  const cookie='hallet_customer_session='+'A'.repeat(43);
  let linked=true;
  const conn={async end(){},async query(sql,params){
    if(sql.includes('FROM customer_sessions'))return [{id:5n,email:'test@gmail.com',firstName:'Test',lastName:'User',phone:null}];
    if(sql.includes('FROM customer_accounts c')){
      assert.deepEqual(params,[5n]);
      assert.match(sql,/a\.google_email=c\.email/);
      assert.match(sql,/a\.google_sub=c\.google_sub OR a\.google_sub IS NULL/);
      assert.match(sql,/m\.is_active AND b\.is_active/);
      return linked?[
        {slug:'salon-a',businessName:'Birinci',role:'staff',admin:1},
        {slug:'salon-b',businessName:'İkinci',role:'owner',admin:0},
        {slug:'salon-c',businessName:'Üçüncü',role:'staff',admin:0}
      ]:[];
    }
    throw new Error('Unexpected query');
  }};
  const server=createServer({secret:'test-only-secret-at-least-32-bytes',open:async()=>conn});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url='http://127.0.0.1:'+server.address().port;
  const req=(signedIn=false)=>fetch(url+'/api/v1/customer/panels',{headers:signedIn?{Cookie:cookie}:{}});
  const response=await req(true);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{businesses:[
    {slug:'salon-a',businessName:'Birinci',panels:['admin','staff']},
    {slug:'salon-b',businessName:'İkinci',panels:['owner']},
    {slug:'salon-c',businessName:'Üçüncü',panels:['staff']}
  ]});
  assert.deepEqual(await (await req()).json(),{businesses:[]});
  linked=false;
  assert.deepEqual(await (await req(true)).json(),{businesses:[]});
  assert.equal((await fetch(url+'/api/v1/owner/overview',{headers:{Cookie:cookie}})).status,401);
});


test('shared logout closes the customer cookie and bearer sessions in the current browser only',async t=>{
  const {createHash}=require('node:crypto');
  const token=value=>Buffer.alloc(32,value).toString('base64url');
  const key=value=>createHash('sha256').update(value).digest('hex');
  const browsers=new Set([key(token(1)),key(token(2))]);
  const staff=new Map([[key(token(3)),key(token(1))],[key(token(4)),key(token(1))],[key(token(5)),key(token(2))]]);
  const customers=new Set([key(token(6)),key(token(7))]);
  const db={
    async beginTransaction(){},async commit(){},async rollback(){},async end(){},
    async query(sql,params){
      if(sql.includes('FROM users a WHERE a.id=?'))return params[0]===1n?[{id:1n}]:[];
      const hash=params?.[0]?.toString('hex');
      if(sql.includes('TIMESTAMPDIFF') && sql.includes('FROM staff_auth_sessions')){
        assert.equal(params[1],'ornek-salon');
        const found=[...staff].find(([,browser])=>browser===hash);
        return browsers.has(hash) && found?[{tokenHash:Buffer.from(found[0],'hex'),userId:1n,role:'owner',slug:'ornek-salon',
          active:1,validCredential:1,expiresIn:100}]:[];
      }
      if(sql.startsWith('INSERT INTO staff_auth_sessions')){
        const browser=staff.get(params[1].toString('hex'));
        if(!browsers.has(browser))return {affectedRows:0};
        staff.set(hash,browser);
        return {affectedRows:1};
      }
      if(sql.includes('FROM staff_auth_sessions'))return browsers.has(staff.get(hash)) && staff.get(hash)===params[1].toString('hex')?
        [{id:'1',business_id:1n,role:'owner',businessSlug:'ornek-salon',businessName:'Örnek Salon'}]:[];
      if(sql.includes('FROM customer_sessions') && sql.startsWith('SELECT'))return customers.has(hash)?
        [{id:1n,email:'customer@example.test',firstName:'A',lastName:'B',phone:null}]:[];
      if(sql.includes('FROM browser_auth_sessions') && sql.startsWith('SELECT'))return browsers.has(hash)?[{customerTokenHash:null}]:[];
      if(sql.startsWith('DELETE FROM browser_auth_sessions')){browsers.delete(hash);return {};}
      if(sql.startsWith('DELETE FROM customer_sessions')){customers.delete(hash);return {};}
      throw Error('Unexpected query '+sql);
    }
  };
  const server=createServer({secret:'test-only-secret-at-least-32-bytes',open:async()=>db});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const customer=value=>'hallet_customer_session='+token(value);
  const cookie='hallet_browser_session='+token(1)+'; '+customer(6);
  const panels=(value,browser=value===5?2:1)=>fetch(origin+'/api/v1/staff/panels',{headers:{Authorization:'Bearer '+token(value),
    Cookie:'hallet_browser_session='+token(browser)}});
  const profile=async value=>(await (await fetch(origin+'/api/v1/customer/session',{headers:{Cookie:customer(value)}})).json()).profile;
  const logout=from=>fetch(origin+'/api/v1/customer/logout',{method:'POST',
    headers:{Cookie:cookie,Origin:from,'Content-Type':'application/json'},body:'{}'});
  const resume=(browser,from=origin,panel='owner')=>fetch(origin+'/api/v1/staff/resume',{method:'POST',
    headers:{...(browser?{Cookie:'hallet_browser_session='+token(browser)}:{}),Origin:from,'Content-Type':'application/json'},
    body:JSON.stringify({slug:'ornek-salon',panel})});
  assert.equal((await resume(1,'https://elsewhere.example')).status,403);
  assert.deepEqual(await (await resume(null)).json(),{session:null});
  assert.deepEqual(await (await resume(1,origin,'staff')).json(),{session:null});
  assert.equal((await (await resume(1)).json()).session.role,'owner');
  assert.equal((await panels(3)).status,200);
  assert.equal((await panels(4)).status,200);
  assert.equal((await panels(4,2)).status,401);
  assert(await profile(6));
  assert.equal((await logout('https://elsewhere.example')).status,403);
  assert.equal((await panels(3)).status,200);
  const closed=await logout(origin);
  assert.equal(closed.status,200);
  assert(closed.headers.getSetCookie().some(value=>value.startsWith('hallet_browser_session=;')));
  assert(closed.headers.getSetCookie().some(value=>value.startsWith('hallet_customer_session=;')));
  assert.equal((await panels(3)).status,401);
  assert.equal((await panels(4)).status,401);
  assert.equal(await profile(6),null);
  assert.equal((await panels(5)).status,200);
  assert.deepEqual(await (await resume(1)).json(),{session:null});
  assert.equal((await (await resume(2)).json()).session.role,'owner');
  assert(await profile(7));
});
