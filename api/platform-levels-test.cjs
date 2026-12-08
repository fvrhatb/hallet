const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const {createServer}=require('../app.cjs');
const {readLevelConfig,saveLevelConfig,readLevelDetails,setBusinessLevelPreference,adjustLevelPoints,
  readLevelBadgeCatalog,saveLevelBadgeCatalog}=require('./platform-levels.cjs');

const actor='root@example.test';
const rules={appointmentPoints:10,activeDayPoints:2,thresholds:[{name:'Başlangıç',points:0},{name:'İvme',points:1000}]};

function fixture(){
  let config,overrides,prefs={},adjustments=new Map();
  let transactions=0;
  let scoreQueries=0;
  let businessLocked=false;
  const db={async beginTransaction(){transactions++;},async commit(){businessLocked=false;},
    async rollback(){businessLocked=false;},async end(){},async query(sql,args){
    if(sql.includes('FROM platform_admin_sessions'))return db.delegated?[{id:5n,email:'delegate@example.test',permissions:{}}]:[{id:null}];
      if(sql.includes('FROM staff_auth_sessions'))return [{id:3n,business_id:2n,role:db.staff?'staff':'owner'}];
      if(sql.includes('FROM business_admin_grants'))return db.businessAdmin?[{allowed:1}]:[];
    if(sql.includes('FROM level_program_settings'))return config?[config]:[];
    if(sql.includes('FROM level_badge_settings'))return overrides?[{overrides}]:[];
    if(sql.startsWith('INSERT INTO level_badge_settings')){overrides=args[0];return {};}
    if(sql.startsWith('INSERT INTO level_program_settings')){
      config??={enabled:0,revision:0,businessRules:JSON.parse(args[0]),staffRules:JSON.parse(args[1])};return {};
    }
    if(sql.startsWith('UPDATE level_program_settings')){
      if(sql.startsWith('UPDATE level_program_settings SET revision=')){config.revision++;return {};}
      config={enabled:args[0],businessRules:args[1],staffRules:args[2],revision:config.revision+1};return {};
    }
    if(sql.startsWith('SELECT id FROM businesses')&&sql.includes('FOR UPDATE')){
      businessLocked=true;
      return args[0]===2n?[{id:2n}]:[];
    }
    if(sql.includes('FROM businesses b LEFT JOIN business_level_preferences')){
      const business={id:2n,name:'Örnek Salon',slug:'ornek-salon',timeZone:'Europe/Istanbul',active:1,...(prefs['2']??{})};
      if(sql.includes('WHERE b.id=?'))return args[0]===2n?[business]:[];
      return [business];
    }
    if(sql.includes('FROM business_level_preferences'))return prefs[String(args[0])]?[prefs[String(args[0])]]:[];
    if(sql.startsWith('INSERT INTO business_level_preferences')){
      const key=String(args[0]); prefs[key]={enabled:args[1],revision:(prefs[key]?.revision??0)+1};return {};
    }
    if(sql.startsWith('SELECT id FROM resources'))return args[0]===2n&&args[1]===7n?[{id:7n}]:[];
    if(sql.startsWith('INSERT INTO level_point_adjustments')){
      const [businessId,staffId,points,reason,actorEmail,requestId]=args;
      adjustments.set(String(businessId)+requestId,{id:1n,staffId,points,reason,actorEmail,requestId});return {insertId:1n};
    }
    if(sql.includes('FROM level_point_adjustments')&&sql.includes('request_id=?')){
      const match=adjustments.get(String(args[0])+args[1]);return match?[match]:[];
    }
    if(sql.startsWith('WITH completed AS')){
      assert.equal(businessLocked,false);
      scoreQueries++;
      assert.ok(args.filter(arg=>arg===2n).length>=2);
      return [{isStaff:0,completedAppointments:600,activeDays:43,adjustmentPoints:0,invalidDays:0},
        {isStaff:1,resourceId:7n,name:'Birinci',active:1,completedAppointments:500,activeDays:33,adjustmentPoints:0},
        {isStaff:1,resourceId:8n,name:'İkinci',active:1,completedAppointments:100,activeDays:10,adjustmentPoints:0}];
    }
    scoreQueries++;
    throw Error('Unexpected scoring or other query in fixture: '+sql);
  }};
  return {db,counts:()=>({transactions,scoreQueries,adjustments:adjustments.size})};
}

test('level program validates rule weights and ordered thresholds, and rejects stale edits',async()=>{
  const {db}=fixture();
  const init=await readLevelConfig(db);
  assert.equal(init.enabled,false);
  const input={enabled:true,revision:0,business:rules,staff:rules};
  for(const bad of [{...input,enabled:1},{...input,business:{...rules,appointmentPoints:-1}},
    {...input,staff:{...rules,thresholds:[{name:'Başlangıç',points:1},{name:'Bitiş',points:1}]}},
    {...input,staff:{...rules,thresholds:[{name:'Başlangıç',points:0},{name:'Başlangıç',points:999}]}}]){
    await assert.rejects(saveLevelConfig(db,bad,actor),{status:400});
  }
  const saved=await saveLevelConfig(db,input,actor);
  assert.deepEqual(saved,{...input,revision:1});
  await assert.rejects(saveLevelConfig(db,input,actor),{status:409});
  assert.equal((await saveLevelConfig(db,saved,actor)).revision,1);
});

test('badge catalog keeps legacy defaults and safely changes the name, visual and unlocking tier',async()=>{
  const {db}=fixture();
  const config=await saveLevelConfig(db,{enabled:true,revision:0,business:rules,staff:rules},actor);
  const catalog=await readLevelBadgeCatalog(db);
  assert.equal(catalog.revision,config.revision);
  assert.deepEqual(catalog.badges[0],{id:1,name:'Başlangıç',visual:'auto',unlockLevel:1});
  const body={revision:config.revision,badges:[{id:1,name:' Yeni Rozet ',visual:'aurora',unlockLevel:2},catalog.badges[1]]};
  for(const changed of [{visual:'https://example.test/image'},{unlockLevel:0},{unlockLevel:3},{id:2},{name:'  '}]){
    await assert.rejects(saveLevelBadgeCatalog(db,{...body,badges:[{...body.badges[0],...changed},body.badges[1]]},actor),{status:400});
  }
  const saved=await saveLevelBadgeCatalog(db,body,actor);
  assert.equal(saved.revision,config.revision+1);
  assert.deepEqual(saved.badges[0],{id:1,name:'Yeni Rozet',visual:'aurora',unlockLevel:2});
  assert.deepEqual(await readLevelBadgeCatalog(db),saved);
  await assert.rejects(saveLevelBadgeCatalog(db,body,actor),{status:409});
  await assert.rejects(saveLevelConfig(db,{...config,enabled:false},actor),{status:409});
  assert.equal((await saveLevelBadgeCatalog(db,{revision:saved.revision,badges:saved.badges},actor)).revision,saved.revision);
});

test('business opt-in defaults off and disabled owner views avoid reading employee scores',async()=>{
  const {db,counts}=fixture();
  const before=await readLevelDetails(db,'2');
  assert.equal(before.business.enabled,false);
  assert.deepEqual(before.staff,[]);
  assert.equal(before.business.points,undefined);
  await setBusinessLevelPreference(db,'2',{enabled:true,revision:0});
  const after=await readLevelDetails(db,'2');
  assert.equal(after.business.enabled,true);
  assert.equal(after.config.enabled,false);
  assert.deepEqual(after.staff,[]);
  assert.equal(counts().scoreQueries,0);
  await assert.rejects(setBusinessLevelPreference(db,'2',{enabled:false,revision:0}),{status:409});
});

test('point adjustments are scoped and idempotent and cannot touch another business member',async()=>{
  const {db,counts}=fixture();
  const entry={staffId:'7',points:-35,reason:'  Düzeltme  ',requestId:randomUUID()};
  await assert.rejects(adjustLevelPoints(db,'2',{...entry,staffId:'8'},actor),{status:404});
  await assert.rejects(adjustLevelPoints(db,'2',{...entry,points:0},actor),{status:400});
  await adjustLevelPoints(db,'2',entry,actor);
  await adjustLevelPoints(db,'2',entry,actor);
  await assert.rejects(adjustLevelPoints(db,'2',{...entry,points:35},actor),{status:409});
  assert.equal(counts().adjustments,1);
});

test('level administration requires the primary platform account',async t=>{
  const {db}=fixture();
  const app=createServer({secret:'test-level-program-secret-at-least-32-characters',open:async()=>db,integrationEnv:{},
    platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:actor,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'fixture-levels'}});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  const origin='http://127.0.0.1:'+app.address().port;
  const token=()=>randomBytes(32).toString('base64url');
  const headers={Cookie:'hallet_browser_session='+token()+'; hallet_platform_session='+token()};
  const badgeUrl=origin+'/api/v1/platform/levels/badges';
  const putBadge=(body,from=origin)=>fetch(badgeUrl,{method:'PUT',body:JSON.stringify(body),
    headers:{...headers,Origin:from,'Content-Type':'application/json'}});
  assert.equal((await fetch(origin+'/api/v1/platform/levels')).status,401);
  assert.equal((await fetch(badgeUrl)).status,401);
  db.delegated=true;
  assert.equal((await fetch(origin+'/api/v1/platform/levels',{headers})).status,403);
  assert.equal((await fetch(origin+'/api/v1/platform/levels/2',{headers})).status,403);
  assert.equal((await fetch(badgeUrl,{headers})).status,403);
  assert.equal((await putBadge({})).status,403);
  db.delegated=false;
  const response=await fetch(origin+'/api/v1/platform/levels',{headers});
  assert.equal(response.status,200);
  assert.equal((await response.json()).businesses[0].name,'Örnek Salon');
  assert.equal((await fetch(origin+'/api/v1/platform/levels?q=x&q=y',{headers})).status,400);
  const original=await fetch(badgeUrl,{headers});
  assert.equal(original.status,200);
  const {badges,revision}=await original.json();
  const input={badges,revision};
  input.badges[0].visual='gold';
  assert.equal((await putBadge(input,'https://elsewhere.example')).status,403);
  const changed=await putBadge(input);
  assert.equal(changed.status,200);
  assert.equal((await changed.json()).badges[0].visual,'gold');
  assert.equal((await putBadge(input)).status,409);
});

test('owner levels are tied to the authenticated business and hidden behind both switches',async t=>{
  const {db}=fixture();
  await saveLevelConfig(db,{enabled:true,revision:0,business:rules,staff:rules},actor);
  const app=createServer({secret:'test-level-owner-secret-at-least-32-characters',open:async()=>db,integrationEnv:{},platformEnv:{}});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  const origin='http://127.0.0.1:'+app.address().port;
  const token=()=>randomBytes(32).toString('base64url');
  const headers={Cookie:'hallet_browser_session='+token(),Authorization:'Bearer '+token()};
  const url=origin+'/api/v1/owner/levels';
  const put=(body,requestOrigin=origin)=>fetch(url,{method:'PUT',body:JSON.stringify(body),
    headers:{...headers,Origin:requestOrigin,'Content-Type':'application/json'}});
  assert.equal((await fetch(url)).status,401);
  db.staff=true;
  assert.equal((await fetch(url,{headers})).status,403);
  assert.equal((await put({enabled:true,revision:0})).status,403);
  db.businessAdmin=true;
  assert.equal((await fetch(url,{headers})).status,200);
  db.staff=false;
  assert.equal((await fetch(url+'?businessId=3',{headers})).status,400);
  assert.equal((await put({enabled:true,revision:0,businessId:'3'})).status,400);
  assert.equal((await put({enabled:true,revision:0},'https://other.example')).status,403);
  const enabled=await put({enabled:true,revision:0});
  assert.equal(enabled.status,200);
  const content=await enabled.json();
  assert.equal(content.business.id,'2');
  assert.deepEqual(content.staff.map(row=>row.completedAppointments),[500,100]);
  assert.equal(Object.hasOwn(content,'adjustments'),false);
  const off=await put({enabled:false,revision:1});
  assert.equal(off.status,200);
  assert.deepEqual((await off.json()).staff,[]);
});

test('staff levels expose only the authenticated staff resource and show earned and locked badges',async t=>{
  let enabled=true,linked=true,role='staff',scoreReads=0,custom=false;
  const db={async beginTransaction(){},async commit(){},async rollback(){},async end(){},async query(sql,args){
    if(sql.includes('FROM staff_auth_sessions'))return [{id:11n,business_id:2n,role}];
    if(sql.includes('FROM level_program_settings'))return [{enabled:1,revision:1,businessRules:rules,staffRules:rules}];
    if(sql.includes('FROM level_badge_settings'))return custom?[{overrides:[{id:1,name:'Bakır Yol',visual:'copper',unlockLevel:2}]}]:[];
    if(sql.includes('FROM businesses')&&sql.includes('business_level_preferences')){
      assert.deepEqual(args,[11n,2n]);
      return linked?[{resourceId:7n,timeZone:'Europe/Istanbul',enabled:Number(enabled)}]:[];
    }
    if(sql.includes('FROM appointments')){
      scoreReads++;
      assert.deepEqual(args,['Europe/Istanbul',2n,7n,2n,7n]);
      assert.match(sql,/ar\.resource_id=\?/);
      return [{completedAppointments:75n,activeDays:14n,adjustmentPoints:5,invalidDays:0}];
    }
    throw Error('Unexpected staff levels fixture query '+sql);
  }};
  const app=createServer({secret:'test-staff-level-secret-at-least-32-characters',open:async()=>db,integrationEnv:{},platformEnv:{}});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  const url='http://127.0.0.1:'+app.address().port+'/api/v1/staff/levels';
  const token=()=>randomBytes(32).toString('base64url');
  const headers={Cookie:'hallet_browser_session='+token(),Authorization:'Bearer '+token()};
  assert.equal((await fetch(url)).status,401);
  role='owner';
  assert.equal((await fetch(url,{headers})).status,403);
  role='staff';
  assert.equal((await fetch(url+'?staffId=8',{headers})).status,400);
  enabled=false;
  assert.deepEqual(await (await fetch(url,{headers})).json(),{available:false});
  enabled=true;linked=false;
  assert.deepEqual(await (await fetch(url,{headers})).json(),{available:false});
  linked=true;
  const response=await fetch(url,{headers});
  assert.equal(response.status,200);
  const data=await response.json();
  assert.deepEqual(data,{available:true,levelCount:2,score:{points:783,completedAppointments:75,activeDays:14,adjustmentPoints:5,
    level:{number:1,name:'Başlangıç',minimumPoints:0,nextPoints:1000}},
    badges:[{id:1,number:1,name:'Başlangıç',visual:'auto',points:0,earned:true},{id:2,number:2,name:'İvme',visual:'auto',points:1000,earned:false}]});
  custom=true;
  const after=await (await fetch(url,{headers})).json();
  assert.deepEqual(after.badges[0],{id:1,number:2,name:'Bakır Yol',visual:'copper',points:1000,earned:false});
  assert.equal(scoreReads,2);
});
