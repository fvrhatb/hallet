const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {createServer}=require('../app.cjs');
const {readPlatformSettings,updatePlatformSettings,createPlatformSettingsCache,maintenanceActive}=require('./platform-settings.cjs');

const primary='root@example.test';
const profile={section:'profile',revision:0,name:' Yeni Hallet ',description:' İşletmelere randevu ',supportEmail:'DESTEK@EXAMPLE.TEST'};
const maintenance={section:'maintenance',revision:1,maintenanceEnabled:true,maintenanceMessage:'Planlı çalışma'};

function fakeDatabase(){
  let saved=new Map(),snapshot;
  const stats={settingsReads:0,signInReads:0,updates:0};
  const db={async beginTransaction(){snapshot=structuredClone(saved);},async commit(){snapshot=null;},
    async rollback(){saved=snapshot;snapshot=null;},async end(){},async query(sql,args){
      if(sql.includes('FROM platform_admin_sessions')){
        stats.signInReads++;
        return db.delegated?[{id:2n,email:'other@example.test',permissions:{}}]:[{id:null}];
      }
      if(sql.includes('FROM platform_integration_settings'))return [];
      if(sql.startsWith('UPDATE browser_auth_sessions'))return {affectedRows:db.browserExpired?0:1};
      if(sql.startsWith('DELETE FROM browser_auth_sessions'))return {affectedRows:0};
      if(sql.startsWith('INSERT INTO browser_auth_sessions')){db.createdBrowser=args[0];return {affectedRows:1};}
      if(sql.includes('FROM platform_general_settings')){
        stats.settingsReads++;
        return saved.has(args[0])?[saved.get(args[0])]:[];
      }
      if(sql.includes('FROM platform_primary_credentials'))return [];
      if(sql.startsWith('SELECT photo.avatar_png'))return [];
      if(sql.startsWith('INSERT INTO platform_general_settings')){
        if(!saved.has(args[0]))saved.set(args[0],{name:'Hallet',description:'',supportEmail:'',maintenanceEnabled:0,maintenanceMessage:'',revision:0n});
        return {};
      }
      if(sql.startsWith('INSERT INTO platform_maintenance_schedule')){
        Object.assign(saved.get(args[0]),{maintenanceStartsAt:args[1],maintenanceEndsAt:args[2]});
        return {};
      }
      if(sql.startsWith('DELETE FROM platform_maintenance_schedule')){
        Object.assign(saved.get(args[0]),{maintenanceStartsAt:null,maintenanceEndsAt:null});
        return {};
      }
      if(sql.startsWith('UPDATE platform_general_settings')){
        stats.updates++;
        const row=saved.get(args.at(-1));
        const changed=sql.includes('support_email=')?{name:args[0],description:args[1],supportEmail:args[2]}:
          sql.includes('maintenance_enabled=')?{maintenanceEnabled:args[0],maintenanceMessage:args[1]}:{};
        Object.assign(row,changed,{revision:row.revision+1n,updatedBy:args.at(-2),updatedAt:new Date('2026-12-02T10:00:00Z')});
        return {};
      }
      throw Error('Unexpected fixture query: '+sql);
    }};
  return {db,stats};
}

test('settings validate, retain unrelated fields, isolate environments and reject stale writes',async()=>{
  const {db,stats}=fakeDatabase();
  assert.deepEqual(await readPlatformSettings(db,'local'),{name:'Hallet',description:'',supportEmail:'',maintenanceEnabled:false,
    maintenanceMessage:'',maintenanceSchedule:null,revision:0,updatedAt:null,updatedBy:null,environmentScope:'local'});
  for(const input of [{...profile,name:''},{...profile,supportEmail:'a@b\nsubject:'},{...profile,extra:'false'},
    {...maintenance,maintenanceEnabled:1},{...maintenance,maintenanceMessage:'a'.repeat(501)},{...profile,revision:'0'},
    {...profile,section:['profile']}]){
    await assert.rejects(updatePlatformSettings(db,'local',input,primary),{status:400});
  }
  const changed=await updatePlatformSettings(db,'local',profile,primary);
  assert.equal(changed.name,'Yeni Hallet');
  assert.equal(changed.supportEmail,'destek@example.test');
  assert.equal(changed.revision,1);
  const unchanged=await updatePlatformSettings(db,'local',{...profile,revision:1},primary);
  assert.equal(unchanged.revision,1);
  const enabled=await updatePlatformSettings(db,'local',maintenance,primary);
  assert.equal(enabled.name,'Yeni Hallet');
  assert.equal(enabled.maintenanceEnabled,true);
  assert.equal(enabled.maintenanceMessage,'Planlı çalışma');
  assert.equal(enabled.updatedBy,primary);
  await assert.rejects(updatePlatformSettings(db,'local',profile,primary),{status:409});
  assert.equal((await readPlatformSettings(db,'production')).maintenanceEnabled,false);
  assert.equal(stats.updates,2);
});

test('maintenance schedule parses İstanbul time, validates conflicts, can be edited and removed',async()=>{
  const {db,stats}=fakeDatabase();
  let clock=Date.parse('2026-12-02T10:00:00Z');
  const put=(input)=>updatePlatformSettings(db,'local',input,primary,()=>clock);
  const plan={section:'schedule',revision:0,startsAt:'2026-12-02T14:00',endsAt:'2026-12-02T15:00'};
  for(const invalid of [{startsAt:null},{startsAt:'2026-02-30T14:00'},{startsAt:'2026-12-02T12:59'},
    {endsAt:'2026-12-02T14:00'},{startsAt:'2026-12-02T14:00+02:00'},{endsAt:'1000-12-02T15:00'}]){
    await assert.rejects(put({...plan,...invalid}),{status:400});
  }
  const saved=await put(plan);
  assert.equal(saved.maintenanceSchedule.startsAt.toISOString(),'2026-12-02T11:00:00.000Z');
  assert.equal(saved.maintenanceSchedule.endsAt.toISOString(),'2026-12-02T12:00:00.000Z');
  assert.equal(saved.maintenanceEnabled,false);
  assert.equal(saved.revision,1);
  assert.equal((await readPlatformSettings(db,'production')).maintenanceSchedule,null);
  const start=+saved.maintenanceSchedule.startsAt,end=+saved.maintenanceSchedule.endsAt;
  assert.deepEqual([start-1,start,end-1,end].map(time=>maintenanceActive(saved,time)),[false,true,true,false]);
  assert.equal(maintenanceActive({...saved,maintenanceEnabled:true},end),true);
  await assert.rejects(put({...plan,startsAt:null,endsAt:null}),{status:409});
  clock=start+60000;
  const extended=await put({...plan,revision:1,endsAt:'2026-12-02T16:00'});
  assert.equal(extended.maintenanceSchedule.endsAt.toISOString(),'2026-12-02T13:00:00.000Z');
  const cleared=await put({...plan,revision:2,startsAt:null,endsAt:null});
  assert.equal(cleared.revision,3);
  assert.equal(cleared.maintenanceSchedule,null);
  assert.equal(stats.updates,3);
});

test('maintenance cache shares reads and an in-flight read cannot overwrite a committed update',async()=>{
  let time=10,reads=0,finish;
  const cache=createPlatformSettingsCache(async()=>{
    reads++;
    if(reads===1)return new Promise(resolve=>{finish=resolve;});
    throw Error('fixture unavailable');
  },{ttl:5,now:()=>time});
  const first=cache.load(), second=cache.load();
  assert.equal(reads,1);
  const saved={maintenanceEnabled:true,revision:2};
  cache.remember(saved);
  cache.remember({maintenanceEnabled:false,revision:1});
  finish({maintenanceEnabled:false});
  assert.equal(await first,saved);
  assert.equal(await second,saved);
  assert.equal(await cache.load(),saved);
  assert.equal(reads,1);
  time+=6;
  assert.equal(await cache.load(),saved);
  assert.equal(reads,2);
});

test('maintenance protects user pages and APIs and keeps recovery reachable for the primary operator',async t=>{
  const {db}=fakeDatabase();
  const env={HALLET_BIND_HOST:'127.0.0.1',HALLET_INTEGRATION_SCOPE:'production'};
  const google={enabled:true,isAvailable:()=>true,
    start(_req,res,input){assert.equal(input.panel,'platform');res.writeHead(302,{Location:'/fixture-google'});res.end();},
    callback(_req,res,input,_open,enabled){assert.equal(input.state,'pa.fixture');assert.equal(enabled,true);
      res.writeHead(302,{Location:'/hallet-admin?google=ready'});res.end();}};
  const server=createServer({secret:'settings-fixture-secret-at-least-32-bytes',open:async()=>db,settingsEnabled:true,
    integrationEnv:env,google,platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:primary,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'fixture-primary'}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const token=()=>randomBytes(32).toString('base64url');
  const headers={Cookie:'hallet_browser_session='+token()+'; hallet_platform_session='+token()};
  const settingsPath='/api/v1/platform/settings';
  const get=(path,init)=>fetch(origin+path,init);
  const put=(body,extra)=>get(settingsPath,{method:'PUT',headers:{...headers,Origin:origin,'Content-Type':'application/json',...extra},body:JSON.stringify(body)});
  assert.equal((await get(settingsPath)).status,401);
  db.delegated=true;
  assert.equal((await get(settingsPath,{headers})).status,403);
  assert.equal((await put(profile)).status,403);
  db.delegated=false;
  const status=await get(settingsPath,{headers});
  assert.equal((await status.json()).settings.environmentScope,'local');
  assert.equal((await put(profile,{Origin:'https://elsewhere.example'})).status,403);
  assert.equal((await put(profile)).status,200);
  assert.equal((await get('/')).status,200);
  assert.equal((await put(maintenance)).status,200);
  for(const path of ['/','/s/ornek-salon','/isletme','/panel','/hesabim','/isletme-kayit','/sifre-sifirla?panel=owner']){
    const response=await get(path);
    assert.equal(response.status,503,path);
    assert.equal(response.headers.get('Retry-After'),'60');
    assert.match(await response.text(),/Planlı çalışma/);
  }
  const blocked=await get('/api/v1/owner/bookings',{method:'POST'});
  assert.equal(blocked.status,503);
  assert.equal(blocked.headers.get('Retry-After'),'60');
  assert.deepEqual(await blocked.json(),{error:'Planlı çalışma',code:'PLATFORM_MAINTENANCE'});
  for(const path of ['/api/v1/staff/google/start?panel=customer','/api/v1/staff/google/callback?state=customer',
    '/api/v1/staff/google/start?panel=platform&panel=customer','/api/v1/staff/google/callback?state=pa.fake&state=customer']){
    const response=await get(path);
    assert.equal(response.status,503);
    assert.equal((await response.json()).code,'PLATFORM_MAINTENANCE');
  }
  assert.equal((await get('/healthz')).status,200);
  assert.equal((await get('/hallet-admin')).status,200);
  assert.equal((await get('/sifre-sifirla?panel=platform')).status,200);
  const recovery=await get('/api/v1/password-reset/request',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({panel:'staff',email:'user@example.test'})});
  assert.equal(recovery.status,503);
  assert.equal((await recovery.json()).code,'PLATFORM_MAINTENANCE');
  assert.equal((await get('/hallet-logo.png')).status,200);
  assert.equal((await get(settingsPath,{headers})).status,200);
  assert.equal((await get('/api/v1/platform/session',{headers})).status,200);
  const start=await get('/api/v1/staff/google/start?panel=platform',{headers,redirect:'manual'});
  assert.equal(start.status,302);
  assert.equal(start.headers.get('Location'),'/fixture-google');
  const callback=await get('/api/v1/staff/google/callback?state=pa.fixture',{headers,redirect:'manual'});
  assert.equal(callback.status,302);
  assert.equal(callback.headers.get('Location'),'/hallet-admin?google=ready');
  const disabled=await put({...maintenance,revision:2,maintenanceEnabled:false});
  assert.equal(disabled.status,200);
  assert.equal((await get('/')).status,200);
});

test('platform Google navigation can replace an expired browser session without a preparatory request',async t=>{
  const {db}=fakeDatabase();
  db.browserExpired=true;
  const {sessionDigest}=require('./browser-auth.cjs');
  const google={enabled:true,isAvailable:()=>true,start(_req,res,input,_linked,browser){
    assert.equal(input.panel,'platform');
    assert.deepEqual(browser,db.createdBrowser);
    res.writeHead(303,{Location:'/fixture-google'});
    res.end();
  }};
  const server=createServer({secret:'settings-fixture-secret-at-least-32-bytes',open:async()=>db,google,
    platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:primary,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'fixture-primary'}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const url=origin+'/api/v1/staff/google/start?panel=platform';
  const expired=randomBytes(32).toString('base64url');
  const headers={Cookie:'hallet_browser_session='+expired};
  const denied=await fetch(url,{headers:{...headers,'Sec-Fetch-Site':'cross-site'},redirect:'manual'});
  assert.equal(denied.status,403);
  assert.equal(db.createdBrowser,undefined);
  const start=await fetch(url,{headers,redirect:'manual'});
  assert.equal(start.status,303);
  assert.equal(start.headers.get('Location'),'/fixture-google');
  const fresh=/^hallet_browser_session=([^;]+)/.exec(start.headers.get('Set-Cookie'))?.[1];
  assert.ok(fresh && fresh!==expired);
  assert.deepEqual(sessionDigest(fresh),db.createdBrowser);
  const expiredPrepare=await fetch(origin+'/api/v1/browser/session',{
    method:'POST',headers:{...headers,Origin:origin,'Content-Type':'application/json'},body:'{}'
  });
  assert.equal(expiredPrepare.status,401);
});

test('cached maintenance automatically starts and ends for both HTTP pages and APIs',async t=>{
  const {db,stats}=fakeDatabase();
  let now=Date.parse('2026-12-02T10:59:59.999Z');
  const server=createServer({secret:'settings-schedule-fixture-secret-32-bytes',open:async()=>db,settingsEnabled:true,
    settingsNow:()=>now,integrationEnv:{HALLET_BIND_HOST:'127.0.0.1'},
    platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:primary,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'fixture-primary'}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const token=()=>randomBytes(32).toString('base64url');
  const headers={Cookie:'hallet_browser_session='+token()+'; hallet_platform_session='+token()};
  const put=body=>fetch(origin+'/api/v1/platform/settings',{method:'PUT',
    headers:{...headers,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const plan={section:'schedule',revision:0,startsAt:'2026-12-02T14:00',endsAt:'2026-12-02T15:00'};
  const created=await put(plan);
  assert.equal(created.status,200);
  const settings=(await created.json()).settings;
  assert.equal(settings.maintenanceActive,false);
  assert.equal(settings.serverTime,now);
  const reads=stats.settingsReads;
  const status=async()=>[
    (await fetch(origin+'/s/ornek-salon')).status,
    (await fetch(origin+'/api/v1/customer/session')).status
  ];
  assert.deepEqual(await status(),[200,200]);
  now++;
  assert.deepEqual(await status(),[503,503]);
  assert.equal((await fetch(origin+'/hallet-admin')).status,200);
  now+=60*60*1000;
  assert.deepEqual(await status(),[200,200]);
  assert.equal(stats.settingsReads,reads);
});
