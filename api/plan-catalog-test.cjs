const assert=require('node:assert/strict');
const test=require('node:test');
const {Settings}=require('luxon');
const {createServer}=require('../app.cjs');
const {updatePlan}=require('./plan-catalog.cjs');
const {sessionDigest}=require('./browser-auth.cjs');

const email='catalog-operator@example.test';
const platformToken=Buffer.alloc(32,1).toString('base64url');
const browserToken=Buffer.alloc(32,2).toString('base64url');
const operatorCookie=`hallet_platform_session=${platformToken}`;
const cookie=`${operatorCookie}; hallet_browser_session=${browserToken}`;
const features={reports:true,finance:true,branding:true};
const defaults=[
  {code:'starter',name:'Başlangıç',monthlyMinor:29900,yearlyMinor:299000,branchLimit:1,staffLimit:null,features,revision:0},
  {code:'multi',name:'Çok Şubeli',monthlyMinor:49900,yearlyMinor:499000,branchLimit:3,staffLimit:null,features,revision:0}
];
const change={monthlyMinor:37525,yearlyMinor:390000,branchLimit:2,staffLimit:8,
  features:{reports:false,finance:true,branding:false},revision:0};

function catalogDatabase(){
  const rows=new Map(), queues=new Map(), audit=[], auditDiffs=[];
  let failAudit=false,failDiff=false,nextAuditId=1;
  function open(){
    let transaction=false, lockedCode, stagedRow, unlock;
    const stagedAudit=[],stagedDiffs=[];
    function end(commit){
      if(commit && stagedRow)rows.set(stagedRow.code,stagedRow);
      if(commit)audit.push(...stagedAudit);
      if(commit)auditDiffs.push(...stagedDiffs);
      unlock?.();
      transaction=false;
    }
    return {
      async beginTransaction(){transaction=true;},async commit(){end(true);},async rollback(){end(false);},async end(){},
      async query(sql,params){
        if(sql.includes('FROM platform_admin_sessions')){
          return params[0].equals(sessionDigest(platformToken)) && params[1].equals(sessionDigest(browserToken))?[{1:1}]:[];
        }
        if(sql.startsWith('INSERT INTO platform_settings_audit')){
          assert.equal(transaction,true);
          if(failAudit && !sql.includes('NOT EXISTS')){failAudit=false;throw Error('audit write failed');}
          const [sourceKey,label,reason,code]=params;
          assert.equal(code,lockedCode);
          if(stagedRow.revision && (!sql.includes('NOT EXISTS')||
            ![...audit,...stagedAudit].some(row=>params.slice(4).includes(row.sourceKey)))){
            const eventId=nextAuditId++;
            stagedAudit.push({sourceKey,label,reason,actorEmail:stagedRow.actorEmail,eventId});
            return {affectedRows:1,insertId:BigInt(eventId)};
          }
          return {affectedRows:0,insertId:0n};
        }
        if(sql.startsWith('INSERT INTO platform_audit_diffs')){
          assert.equal(transaction,true);
          if(failDiff){failDiff=false;throw Error('audit detail write failed');}
          const [source,eventId,changes]=params;
          assert.equal(source,'settings');
          assert.equal(eventId,String(stagedAudit.at(-1).eventId));
          stagedDiffs.push(JSON.parse(changes));
          return {affectedRows:1};
        }
        if(sql.includes('FROM platform_plan_catalog')){
          const view=new Map(rows);
          if(stagedRow)view.set(stagedRow.code,stagedRow);
          return params?[...view.values()].filter(row=>params.includes(row.code)):[...view.values()];
        }
        if(sql.startsWith('INSERT INTO platform_plan_catalog')){
          assert.equal(transaction,true);
          assert.match(sql,/ON DUPLICATE KEY UPDATE/);
          const [code,monthlyMinor,yearlyMinor,branchLimit]=params;
          const queued=queues.get(code);
          queues.set(code,new Promise(resolve=>{unlock=resolve;}));
          await queued;
          lockedCode=code;
          stagedRow=rows.get(code)??{code,monthlyMinor,yearlyMinor,branchLimit,staffLimit:null,revision:0,
            reportsEnabled:1,financeEnabled:1,brandingEnabled:1,updatedAt:null,actorEmail:null};
          return {};
        }
        if(sql.startsWith('UPDATE platform_plan_catalog')){
          const [monthlyMinor,yearlyMinor,branchLimit,staffLimit,reportsEnabled,financeEnabled,brandingEnabled,actorEmail,code]=params;
          assert.equal(code,lockedCode);
          stagedRow={code,monthlyMinor,yearlyMinor,branchLimit,staffLimit,reportsEnabled,financeEnabled,brandingEnabled,actorEmail,
            revision:stagedRow.revision+1,updatedAt:new Date('2026-12-02T09:00:00Z')};
          return {affectedRows:1};
        }
        throw Error('Unexpected catalog query '+sql);
      }
    };
  }
  return {rows,open,audit,auditDiffs,failNextAudit(){failAudit=true;},failNextDiff(){failDiff=true;}};
}

test('plan catalog exposes public product data and accepts only current operator edits',async t=>{
  const db=catalogDatabase();
  const server=createServer({secret:'test-only-plan-catalog-secret-is-long-enough',open:db.open,platformEnv:{
    HALLET_PLATFORM_ADMIN_EMAIL:email,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'test-catalog-operator'
  }});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  async function request(path,{body,auth,source=origin,method=body?'PUT':'GET'}={}){
    const res=await fetch(origin+'/api/v1/'+path,{method,
      headers:{Origin:source,...(body?{'Content-Type':'application/json'}:{}),...(auth?{Cookie:auth}:{})},
      body:body?JSON.stringify(body):undefined});
    return {status:res.status,body:await res.json()};
  }

  await t.test('public catalog exposes the fixed plans and current default terms',async()=>{
    const result=await request('plans');
    assert.equal(result.status,200);
    assert.deepEqual(result.body.plans,defaults);
    assert.deepEqual(result.body.features.map(feature=>feature.key),['reports','finance','branding']);
    assert.deepEqual(result.body.benefits,{starter:{customDomain:false,marketGiftCredits:0,branchAdmins:false},
      multi:{customDomain:true,marketGiftCredits:250,branchAdmins:true}});
    assert.ok(result.body.features.every(feature=>feature.label && feature.description));
  });

  await t.test('operator routes require a browser-bound session and same-origin writes',async()=>{
    assert.equal((await request('platform/plans')).status,401);
    assert.equal((await request('platform/plans',{auth:operatorCookie})).status,401);
    assert.equal((await request('platform/plans/starter',{body:change})).status,401);
    assert.equal((await request('platform/plans/starter',{body:change,auth:cookie,source:'https://elsewhere.example'})).status,403);
    assert.equal((await request('platform/plans/starter',{body:change,auth:cookie,source:''})).status,403);
    assert.equal((await request('platform/plans/starter',{body:change,auth:cookie,method:'POST'})).status,405);
    assert.equal((await request('platform/plans',{auth:cookie})).status,200);
  });

  await t.test('invalid edits cannot create or change a plan',async()=>{
    const {staffLimit,...missingField}=change;
    const inputs=[missingField,{...change,name:'Untrusted'},{...change,monthlyMinor:'30000'},{...change,monthlyMinor:0},
      {...change,monthlyMinor:4294967296},{...change,yearlyMinor:2.5},{...change,branchLimit:0},{...change,branchLimit:101},
      {...change,staffLimit:0},{...change,staffLimit:10001},{...change,revision:-1},{...change,revision:4294967295},
      {...change,features:{reports:true,branding:true}},{...change,features:{...features,extra:true}},
      {...change,features:{...features,reports:1}}];
    for(const body of inputs){
      assert.equal((await request('platform/plans/starter',{body,auth:cookie})).status,400,JSON.stringify(body));
    }
    assert.equal((await request('platform/plans/unknown',{body:change,auth:cookie})).status,404);
    assert.deepEqual((await request('plans')).body.plans,defaults);
  });

  await t.test('only one first edit for the same revision wins and its operator stays private',async()=>{
    const responses=await Promise.all(['platform/plans/starter','platform/plans/starter'].map(path=>request(path,{auth:cookie,body:change})));
    assert.deepEqual(responses.map(result=>result.status).sort(),[200,409]);
    const saved={code:'starter',name:'Başlangıç',...change,revision:1};
    const updated={...saved,updatedAt:'2026-12-02T09:00:00.000Z'};
    assert.deepEqual(responses.find(result=>result.status===200).body,updated);
    assert.equal(responses.find(result=>result.status===409).body.code,'PLAN_CHANGED');
    assert.equal(db.rows.get('starter').actorEmail,email);
    assert.deepEqual((await request('platform/plans',{auth:cookie})).body.plans,[updated,defaults[1]]);
    assert.deepEqual((await request('plans')).body.plans,[saved,defaults[1]]);
    const next=await request('platform/plans/starter',{auth:cookie,body:{...change,staffLimit:null,revision:1}});
    assert.equal(next.status,200);
    assert.equal(next.body.staffLimit,null);
    assert.equal(next.body.revision,2);
    assert.deepEqual(db.audit.map(({sourceKey,actorEmail})=>[sourceKey,actorEmail]),[['plan.starter',email],['plan.starter',email]]);
    assert.match(db.audit[0].reason,/Aylık ücret/);
    assert.equal(db.audit[1].reason,'Personel sınırı');
    assert.deepEqual(db.auditDiffs,[
      [
        {field:'Aylık ücret',before:'₺299,00',after:'₺375,25'},
        {field:'Yıllık ücret',before:'₺2.990,00',after:'₺3.900,00'},
        {field:'Şube sınırı',before:'1',after:'2'},
        {field:'Personel sınırı',before:'Sınırsız',after:'8'},
        {field:'Raporlar',before:'Dahil',after:'Dahil değil'},
        {field:'Marka görünümü',before:'Dahil',after:'Dahil değil'}
      ],
      [{field:'Personel sınırı',before:'8',after:'Sınırsız'}]
    ]);
    const unchanged=await request('platform/plans/starter',{auth:cookie,body:{...change,staffLimit:null,revision:2}});
    assert.equal(unchanged.status,200);
    assert.equal(unchanged.body.revision,2);
    assert.equal(db.audit.length,2);
    assert.equal(db.auditDiffs.length,2);
  });
});

test('first audited plan update keeps the earlier operator and both writes roll back on failure',async()=>{
  const db=catalogDatabase();
  const older='previous@example.test';
  db.rows.set('starter',{code:'starter',monthlyMinor:35000,yearlyMinor:350000,branchLimit:1,staffLimit:null,
    reportsEnabled:1,financeEnabled:1,brandingEnabled:1,revision:3,updatedAt:new Date('2026-12-01T09:00:00Z'),actorEmail:older});
  await updatePlan(db.open(),'starter',{...change,revision:3},email);
  assert.deepEqual(db.audit.map(({sourceKey,actorEmail})=>[sourceKey,actorEmail]),[['legacy:plan.starter',older],['plan.starter',email]]);
  assert.equal(db.audit[0].reason,null);
  const saved=db.rows.get('starter');
  assert.equal(saved.revision,4);
  db.failNextAudit();
  await assert.rejects(updatePlan(db.open(),'starter',{...change,staffLimit:9,revision:4},email),/audit write failed/);
  assert.deepEqual(db.rows.get('starter'),saved);
  assert.equal(db.audit.length,2);
  assert.equal(db.auditDiffs.length,1);
  db.failNextDiff();
  await assert.rejects(updatePlan(db.open(),'starter',{...change,staffLimit:9,revision:4},email),/audit detail write failed/);
  assert.deepEqual(db.rows.get('starter'),saved);
  assert.equal(db.audit.length,2);
  assert.equal(db.auditDiffs.length,1);
});

test('business entitlements keep the latest started known plan over the original selection',async t=>{
  const {readBusinessPlan}=require('./plan-catalog.cjs');
  const now=Settings.now;
  Settings.now=()=>Date.parse('2026-12-01T21:15:00Z');
  t.after(()=>{Settings.now=now;});
  const selection={timeZone:'Europe/Istanbul',selectedPlanCode:'starter'};
  const periods=[
    {planCode:'multi',startsOn:'2026-12-03',endsOn:'2027-01-03'},
    {planCode:'multi',startsOn:'2026-12-02',endsOn:'2027-01-02'},
    {planCode:'starter',startsOn:'2026-11-02',endsOn:'2026-12-02'},
    {planCode:'legacy',startsOn:'2026-12-02',endsOn:'2027-12-02'}
  ];
  const conn={async query(sql,params){
    if(sql.includes('FROM businesses'))return [selection];
    if(sql.includes('FROM business_subscription_periods')){
      const [businessId,on,...codes]=params;
      assert.equal(businessId,5n);
      const newest=periods.filter(row=>row.startsOn<=on && codes.includes(row.planCode))
        .sort((a,b)=>b.startsOn.localeCompare(a.startsOn))[0];
      return newest?[newest]:[];
    }
    if(sql.includes('FROM platform_plan_catalog')){
      return params[0]==='multi'?[{code:'multi',monthlyMinor:50000,yearlyMinor:490000,branchLimit:4,staffLimit:10,
        reportsEnabled:0,financeEnabled:1,brandingEnabled:0,revision:3,updatedAt:new Date('2026-11-30T12:00:00Z')}]:[];
    }
    throw Error('Unexpected entitlement query '+sql);
  }};
  const active=await readBusinessPlan(conn,5n);
  assert.equal(active.code,'multi');
  assert.equal(active.branchLimit,4);
  assert.deepEqual(active.features,{reports:false,finance:true,branding:false});
  periods.splice(1,1);
  selection.selectedPlanCode='multi';
  assert.equal((await readBusinessPlan(conn,5n)).code,'starter');
  selection.selectedPlanCode='legacy';
  assert.equal((await readBusinessPlan(conn,5n)).code,'starter');
  periods.splice(1,1);
  assert.equal(await readBusinessPlan(conn,5n),null);
  selection.selectedPlanCode='multi';
  assert.equal((await readBusinessPlan(conn,5n)).code,'multi');
});
