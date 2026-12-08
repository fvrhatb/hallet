const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {createIntegrationControl,integrationScope,createIntegrationProviders}=require('./platform-integrations.cjs');
const {createServer}=require('../app.cjs');

const email='operator@example.test';
const profiles={
  sms:{configured:true,defaultEnabled:false},whatsapp:{configured:false,defaultEnabled:false,configurationReason:'missing_configuration'},
  smtp:{configured:true,defaultEnabled:true},google:{configured:true,defaultEnabled:true},
  telegram:{configured:true,defaultEnabled:false,mode:'polling'}
};
function memoryRows(){
  let records=new Map(),before=null,failAudit=false,failDiff=false,nextAuditId=1,nextRunSecond=1;
  const history=[],details=[];
  return {history,details,failNextAudit(){failAudit=true;},failNextDiff(){failDiff=true;},
    workerResult(scope,at,status){
      Object.assign(records.get(scope+'/telegram'),{lastWorkerAt:at,lastWorkerStatus:status});
    },async beginTransaction(){
    assert.equal(before,null);before={records:structuredClone(records),historySize:history.length,detailsSize:details.length};
  },async commit(){assert.ok(before);before=null;},async rollback(){
    assert.ok(before);records=before.records;history.length=before.historySize;details.length=before.detailsSize;before=null;
  },async query(sql,args){
    if(sql.startsWith('INSERT INTO platform_settings_audit')){
      assert.ok(before);
      if(failAudit){failAudit=false;throw Error('audit write failed');}
      const [sourceKey,label,scope,key]=args;
      const row=records.get(scope+'/'+key);
      const testRun=sourceKey.endsWith('.test');
      const actor=testRun?row?.testedBy:row?.changedBy;
      if(actor&&(!sql.includes('NOT EXISTS')||!history.some(entry=>args.slice(4).includes(entry.sourceKey)))){
        const eventId=nextAuditId++;
        history.push({sourceKey,label,actor,value:testRun?row.testStatus:row.requestedEnabled,eventId});
        return {affectedRows:1,insertId:BigInt(eventId)};
      }
      return {affectedRows:0,insertId:0n};
    }
    if(sql.startsWith('INSERT INTO platform_audit_diffs')){
      assert.ok(before);
      if(failDiff){failDiff=false;throw Error('audit detail write failed');}
      const [source,eventId,changes]=args;
      assert.equal(source,'settings');
      assert.equal(eventId,String(history.at(-1).eventId));
      details.push(JSON.parse(changes));
      return {affectedRows:1};
    }
    const updated=/^UPDATE (platform_integration_settings|telegram_platform_integration)/.test(sql);
    const [scope,key,...values]=updated?[...args.slice(-2),...args.slice(0,-2)]:args;
    const mapKey=scope+'/'+key;
    if(sql.includes('platform_integration_settings'))assert.ok(![key,...values].includes('telegram'));
    if(sql.startsWith('SELECT'))return [key,...values].map(id=>records.get(scope+'/'+id)).filter(Boolean);
    const row=records.get(mapKey)??{key};
    if(values.length){
      if(sql.includes('tested_at_utc')){
        [row.testStatus,row.testCode,row.testedBy]=values;
        row.testedAt=new Date(Date.UTC(2026,11,2,9,0,nextRunSecond++));
      }else{
        [row.requestedEnabled,row.changedBy]=values;
        row.changedAt=new Date('2026-12-02T09:00:00Z');
      }
    }
    records.set(mapKey,row);
  }};
}

test('integration history keeps previous toggle and test snapshots, excludes no-ops and rolls back together',async()=>{
  const db=memoryRows();
  const local=createIntegrationControl({profiles,scope:'local',probe:async()=>({status:'passed',code:'fixture_ready'})});
  await db.query('legacy update',['local','sms',1,'previous@example.test']);
  await db.query('legacy tested_at_utc',['local','sms','limited','fixture_previous','previous@example.test']);
  await local.change(db,'sms',false,email);
  await local.change(db,'sms',false,email);
  await local.test(db,'sms',email,{});
  await local.test(db,'sms',email,{});
  assert.deepEqual(db.history.map(({actor,value})=>[actor,value]),[
    ['previous@example.test',1],[email,0],['previous@example.test','limited'],[email,'passed'],[email,'passed']
  ]);
  assert.equal(db.details.length,3);
  assert.deepEqual(db.details[0],[{field:'Entegrasyon durumu',before:'Açık',after:'Kapalı'}]);
  assert.deepEqual(db.details[1][0],{field:'Bağlantı testi sonucu',before:'Sınırlı doğrulama',after:'Başarılı'});
  assert.deepEqual(db.details[2].map(change=>change.field),['Son bağlantı testi']);
  assert.notEqual(db.details[2][0].before,db.details[2][0].after);
  assert.doesNotMatch(JSON.stringify(db.details),/fixture_(ready|previous)/);
  db.failNextAudit();
  await assert.rejects(local.change(db,'sms',true,email),/audit write failed/);
  assert.equal((await local.runtime(db,['sms'])).sms,false);
  assert.equal(db.history.length,5);
  db.failNextDiff();
  await assert.rejects(local.change(db,'sms',true,email),/audit detail write failed/);
  assert.equal((await local.runtime(db,['sms'])).sms,false);
  assert.equal(db.history.length,5);
  assert.equal(db.details.length,3);
});

test('integration switches survive reload and are isolated by environment',async()=>{
  const db=memoryRows(),config={profiles,probe:async()=>({status:'limited',code:'google_discovery_reachable'})};
  const local=createIntegrationControl({...config,scope:'local'});
  assert.equal((await local.runtime(db,['sms','smtp'])).smtp,true);
  assert.equal((await local.change(db,'sms',true,email)).enabled,true);
  assert.equal((await createIntegrationControl({...config,scope:'local'}).runtime(db,['sms'])).sms,true);
  assert.equal((await createIntegrationControl({...config,scope:'production'}).runtime(db,['sms'])).sms,false);
  assert.equal((await local.change(db,'smtp',false,email)).enabled,false);
  await assert.rejects(local.change(db,'whatsapp',true,email),{status:409});
  assert.equal((await local.test(db,'google',email,{})).lastTest.code,'google_discovery_reachable');
  assert.equal((await local.list(db)).length,5);
  assert.equal(integrationScope({HALLET_BIND_HOST:'127.0.0.1'}),'local');
  assert.equal(integrationScope({HALLET_INTEGRATION_SCOPE:'stage',HALLET_BIND_HOST:'127.0.0.1'}),'stage');
});

test('Telegram remains off until enabled in its own environment and exposes the worker result',async()=>{
  const db=memoryRows(), probe=async()=>({status:'passed',code:'telegram_polling_ready'});
  const local=createIntegrationControl({profiles,probe,scope:'local'});
  const production=createIntegrationControl({profiles,probe,scope:'production'});
  const telegram=() => local.list(db).then(rows=>rows.find(row=>row.key==='telegram'));
  assert.equal((await telegram()).requestedEnabled,false);
  assert.equal((await telegram()).mode,'polling');
  assert.equal((await telegram()).lastWorkerAt,null);
  assert.equal((await telegram()).lastWorkerStatus,null);
  assert.equal((await local.change(db,'telegram',true,email)).enabled,true);
  assert.deepEqual(await local.runtime(db,['sms','telegram']),{sms:false,telegram:true});
  assert.equal((await production.runtime(db,['telegram'])).telegram,false);
  assert.equal((await local.test(db,'telegram',email,{})).lastTest.code,'telegram_polling_ready');
  assert.deepEqual(db.history.map(row=>row.label),['Telegram','Telegram']);
  const workerAt=new Date('2026-12-02T10:00:00Z');
  db.workerResult('local',workerAt,'failed');
  assert.equal((await telegram()).lastWorkerAt,workerAt);
  assert.equal((await telegram()).lastWorkerStatus,'failed');
});

test('Google-only platform accounts preserve their login path',async()=>{
  const db=memoryRows();
  await createIntegrationControl({profiles,scope:'production'}).change(db,'google',false,email);
  const secured=createIntegrationControl({profiles,scope:'production',googleRequired:true});
  const google=(await secured.list(db)).find(row=>row.key==='google');
  assert.equal(google.enabled,true);
  assert.equal(google.canDisable,false);
  await assert.rejects(secured.change(db,'google',false,email),{status:409});
});

test('provider readiness does not require enabling it at process startup',()=>{
  const secret='test-secret-for-integrations-at-least-32-bytes';
  const env={HALLET_PHONE_VERIFICATION_PROVIDER:'off',TWILIO_ACCOUNT_SID:'AC'+'1'.repeat(32),
    TWILIO_AUTH_TOKEN:'fixture-only',TWILIO_VERIFY_SERVICE_SID:'VA'+'2'.repeat(32)};
  const configured=createIntegrationProviders({secret,env});
  assert.equal(configured.profiles.sms.configured,true);
  assert.equal(configured.profiles.sms.defaultEnabled,false);
  assert.equal(configured.sms.enabled,true);
  assert.equal(configured.profiles.whatsapp.configured,false);
  const invalid=createIntegrationProviders({secret,env:{...env,TWILIO_VERIFY_SERVICE_SID:'invalid'}});
  assert.equal(invalid.profiles.sms.configured,false);
  assert.equal(invalid.profiles.sms.configurationReason,'invalid_configuration');
});

test('Telegram token readiness never makes the integration enabled by default',()=>{
  const configured=createIntegrationProviders({env:{HALLET_TELEGRAM_BOT_TOKEN:'123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi'}});
  assert.deepEqual(configured.profiles.telegram,{configured:true,defaultEnabled:false,configurationReason:null,mode:'polling'});
  const unconfigured=createIntegrationProviders({env:{}});
  assert.equal(unconfigured.profiles.telegram.configured,false);
  assert.equal(unconfigured.profiles.telegram.configurationReason,'missing_configuration');
});

test('operator switches guard provider entry points immediately and require same-origin requests',async t=>{
  const secret='test-integrations-http-at-least-32-bytes';
  const rows=memoryRows();
  const conn={...rows,async end(){},query:(sql,args)=>sql.includes('FROM platform_admin_sessions')?[{ok:1}]:rows.query(sql,args)};
  const smtp={ready:true,async sendCode(){assert.fail('Paused SMTP sent an email');}};
  const google={enabled:true,isAvailable:()=>true,start:()=>assert.fail('Paused Google started an OAuth flow')};
  const sms={enabled:true,required:()=>true};
  const whatsApp={enabled:true};
  const server=createServer({secret,open:async()=>conn,google,mailer:smtp,phoneVerification:sms,notifications:whatsApp,
    integrationProbe:async()=>({status:'passed',code:'smtp_connection_ready'}),
    platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:email,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'fixture',
      HALLET_PLATFORM_ADMIN_PASSWORD_HASH:'s1$'+'a'.repeat(32)+'$'+'a'.repeat(128)}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const token=()=>randomBytes(32).toString('base64url');
  const cookie='hallet_browser_session='+token()+'; hallet_platform_session='+token();
  const ask=async(path,{method='GET',body,auth=true,source=origin}={})=>{
    const response=await fetch(origin+'/api/v1'+path,{method,headers:{...(auth?{Cookie:cookie}:{}),
      ...(body?{Origin:source,'Content-Type':'application/json'}:{})},body:body&&JSON.stringify(body)});
    return {status:response.status,data:await response.json()};
  };
  const integrations='/platform/integrations';
  const off=key=>ask(integrations+'/'+key,{method:'PUT',body:{enabled:false}});
  assert.equal((await ask(integrations,{auth:false})).status,401);
  assert.equal((await ask(integrations+'/smtp',{method:'PUT',body:{enabled:false},source:'https://external.invalid'})).status,403);
  assert.equal((await ask(integrations)).data.integrations.filter(row=>row.enabled).length,4);
  assert.equal((await off('smtp')).data.integration.enabled,false);
  assert.equal((await ask('/business/signup/code',{method:'POST',body:{email}})).status,503);
  assert.equal((await ask(integrations+'/smtp/test',{method:'POST',body:{}})).data.integration.lastTest.status,'passed');
  assert.equal((await off('google')).data.integration.enabled,false);
  assert.deepEqual((await ask('/staff/google/status')).data,{enabled:false});
  assert.equal((await ask('/staff/google/start?panel=customer')).status,503);
  assert.equal((await off('sms')).data.integration.enabled,false);
  assert.deepEqual((await ask('/phone/status')).data,{verificationEnabled:false,whatsappEnabled:false});
  assert.equal((await ask(integrations)).data.integrations.find(row=>row.key==='whatsapp').enabled,true);
});
