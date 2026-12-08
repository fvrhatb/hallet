const assert=require('node:assert/strict');
const test=require('node:test');
const {DateTime,Settings}=require('luxon');
const {createServer}=require('../app.cjs');
const {hashPassword}=require('./staff.cjs');

const email='operator@gmail.com', password='test-platform-password', subject='test-platform-google-subject';
const secret='test-only-platform-secret-at-least-32-bytes';
const linkedPhoto=Buffer.from('primary-avatar');

test('platform routes require their own revocable browser credentials',async t=>{
  const platformEnv={HALLET_PLATFORM_ADMIN_EMAIL:email,HALLET_PLATFORM_ADMIN_PASSWORD_HASH:await hashPassword(password),
    HALLET_PLATFORM_ADMIN_GOOGLE_SUB:subject};
  const browsers=new Set(),sessions=new Map();
  const customerHash=await hashPassword('test-customer-password');
  const startsAt=new Date('2099-01-16T10:00:00Z'),createdAt=new Date('2026-12-01T10:00:00Z');
  let data={
    businesses:new Map([
      [2n,{slug:'test-salon',active:1,timeZone:'Europe/Istanbul',name:'Test Salon',phone:null,address:null}],
      [3n,{slug:'other-salon',active:1,timeZone:'Europe/Istanbul',name:'Other Salon',phone:null,address:null}]
    ]),
    branches:new Map([
      [11n,{businessId:2n,slug:'main',name:'Merkez',address:null,active:1,timeZone:'Europe/Istanbul',slotStepMinutes:15}],
      [12n,{businessId:3n,slug:'other',name:'Diğer',address:null,active:1,timeZone:'Europe/Istanbul',slotStepMinutes:15}]
    ]),
    hours:new Map([[11n,[{weekday:0,startMinute:600,endMinute:1080}]]]),
    staff:new Map([[21n,{businessId:2n,name:'Deniz',active:1}],[22n,{businessId:3n,name:'Ege',active:1}]]),
    services:new Map([[31n,{businessId:2n,name:'Saç kesimi',active:1}],[32n,{businessId:3n,name:'Başka hizmet',active:1}]]),
    staffSessions:new Set([2n,3n]),terms:new Map(),selections:new Map(),policies:new Map(),audit:[]
  };
  let snapshot,auditFailure=false;
  let trafficResponse;
  const db={async beginTransaction(){snapshot=structuredClone(data);},async commit(){snapshot=undefined;},
    async rollback(){data=snapshot;snapshot=undefined;},async end(){},async query(sql,params=[]){
    const value=index=>params[index].toString('hex');
    const scope=()=>BigInt(params[0]);
    const rows=(collection,scope)=>[...collection].filter(([,row])=>row.businessId===scope)
      .map(([id,{businessId,...row}])=>({id,...row}));
    if(sql.startsWith('INSERT INTO browser_auth_sessions')){browsers.add(value(0));return {affectedRows:1};}
    if(sql.startsWith('UPDATE browser_auth_sessions'))return {affectedRows:Number(browsers.has(value(1)))};
    if(sql.startsWith('SELECT customer_token_hash'))return browsers.has(value(0))?[{customerTokenHash:null}]:[];
    if(sql.includes('FROM platform_primary_credentials'))return [];
    if(sql.startsWith('SELECT photo.avatar_png')){
      assert.deepEqual(params,[email,subject]);
      return [{avatarPng:linkedPhoto}];
    }
    if(sql.startsWith('INSERT INTO platform_primary_credentials'))return {affectedRows:1};
    if(sql.startsWith('DELETE FROM browser_auth_sessions WHERE id=')){browsers.delete(value(0));return {};}
    if(sql.startsWith('INSERT INTO platform_admin_sessions')){sessions.set(value(0),[value(1),value(2)]);return {affectedRows:1};}
    if(sql.startsWith('DELETE FROM platform_admin_sessions WHERE token_hash=')){sessions.delete(value(0));return {};}
    if(sql.startsWith('DELETE FROM platform_admin_sessions WHERE browser_id=')){
      assert.deepEqual(params.slice(2),[email,subject]);
      const before=sessions.size;
      if(params[1]!==42n)for(const [token,[browser]] of sessions)if(browser===value(0))sessions.delete(token);
      return {affectedRows:before-sessions.size};
    }
    if(sql.startsWith('DELETE FROM browser_auth_sessions') || sql.startsWith('DELETE FROM platform_admin_sessions'))return {};
    if(sql.startsWith('DELETE s FROM platform_operator_sessions')||sql.startsWith('DELETE FROM platform_operator_sessions'))return {affectedRows:0};
    if(sql.includes('FROM platform_admin_sessions')){
      const existing=sessions.get(value(0));
      return existing && browsers.has(value(1)) && existing[0]===value(1) && existing[1]===value(2)?[{}]:[];
    }
    if(sql.startsWith('SELECT id FROM customer_accounts') || sql.includes('FROM user_accounts a JOIN memberships'))return [];
    if(sql.includes('FROM customer_accounts a WHERE a.email=?'))return [{id:params[0]===email?42n:43n,email:params[0],passwordHash:customerHash}];
    if(sql.includes('FROM customer_accounts a WHERE a.id=?'))return [42n,43n].includes(params[0])?[{id:params[0]}]:[];
    if(sql.startsWith('INSERT INTO customer_sessions') || sql.startsWith('DELETE FROM staff_auth_sessions') || sql.startsWith('DELETE FROM customer_sessions'))return {};
    if(sql.startsWith('DELETE s FROM memberships m STRAIGHT_JOIN staff_auth_sessions')){
      data.staffSessions.delete(scope());
      return {affectedRows:1};
    }
    if(sql.startsWith('DELETE s FROM staff_auth_sessions') || sql.startsWith('DELETE s FROM customer_sessions')){
      assert.deepEqual(params.slice(1),[email,subject]);
      return {affectedRows:0};
    }
    if(sql.includes('FROM customer_accounts c JOIN user_accounts') || sql.includes('FROM staff_auth_sessions'))return [];
    if(sql.includes('COUNT(*) businesses'))return [{businesses:2,activeBusinesses:1,activeSubscriptions:1,renewalsDue:1}];
    if(sql.startsWith('WITH traffic_counts'))return trafficResponse(params);
    if(sql.startsWith('WITH subscription_calendar')){
      const [today,cutoff,...filters]=params;
      const asOf=DateTime.fromISO(today,{zone:'Europe/Istanbul'});
      const counts={total:3,active:1,due:0,scheduled:1,ended:0,none:1};
      if(filters[0]==='missing'){
        assert.equal(cutoff,asOf.plus({days:7}).toISODate());
        assert.deepEqual(filters,['missing','missing']);
        return [{id:null,...counts}];
      }
      assert.equal(cutoff,asOf.plus({days:14}).toISODate());
      assert.deepEqual(filters,['active','Other','Other']);
      const [current,next]=data.terms.get(3n);
      return [{id:3n,slug:'other-salon',name:'Other Salon',businessActive:1,timeZone:'Europe/Istanbul',planCode:current.planCode,
        period:current.period,status:'active',startsOn:current.startsOn,endsOn:current.endsOn,remainingDays:21,
        latestEndsOn:next.endsOn,nextStartsOn:next.startsOn,nextEndsOn:next.endsOn,renewalPlanCode:next.planCode,
        renewalPeriod:next.period,...counts}];
    }
    if(sql.includes('ORDER BY b.id DESC'))return [{id:2n,slug:'test-salon',name:'Test Salon',active:1,branchCount:2,
      planCode:null,period:null,subscriptionStatus:'none',endsOn:null}];
    if(sql.startsWith('SELECT id,slug,is_active active,time_zone timeZone FROM businesses WHERE id=')){
      const business=data.businesses.get(scope());
      return business?[{id:scope(),...business}]:[];
    }
    if(sql.includes('p.business_id profileBusinessId')){
      const business=data.businesses.get(scope());
      return business && business.slug===params[1]?[{profileBusinessId:scope(),...business}]:[];
    }
    if(sql.startsWith('UPDATE businesses SET name=')){data.businesses.get(params[1]).name=params[0];return {};}
    if(sql.startsWith('UPDATE businesses SET is_active=')){data.businesses.get(params[1]).active=params[0];return {};}
    if(sql.startsWith('INSERT INTO business_profiles')){Object.assign(data.businesses.get(scope()),{phone:params[1],address:params[2]});return {};}
    if(sql.includes('FROM memberships m JOIN users u') && sql.includes("m.role='owner'")){
      return scope()===2n?[
        {name:'İşletme sahibi',email:'owner@example.test',active:1,memberRole:'owner',password_hash:'private'},
        {name:'Yetkili çalışan',email:'admin@example.test',active:0,memberRole:'admin'}
      ]:[];
    }
    if(sql.includes('FROM branches br JOIN businesses b') && sql.includes('slotStepMinutes'))return rows(data.branches,scope());
    if(/^SELECT id(?:,name(?:,address)?)? FROM branches WHERE business_id=\?/.test(sql)){
      if(params.length===1)return rows(data.branches,scope());
      return rows(data.branches,scope()).filter(row=>params.slice(1).map(BigInt).includes(row.id));
    }
    if(sql.startsWith('UPDATE branches SET name=')){
      assert.equal(data.branches.get(params[3]).businessId,params[2]);
      Object.assign(data.branches.get(params[3]),{name:params[0],address:params[1]});
      return {};
    }
    if(sql.includes('FROM branch_weekly_hours')){
      if(sql.startsWith('DELETE')){data.hours.delete(BigInt(params[1]));return {};}
      if(params.length===2)return data.branches.get(params[1])?.businessId===scope()?data.hours.get(params[1])??[]:[];
      return rows(data.branches,scope()).flatMap(row=>(data.hours.get(row.id)??[]).map(hour=>({branchId:row.id,...hour})));
    }
    if(sql.startsWith('INSERT INTO branch_weekly_hours')){
      for(let i=0;i<params.length;i+=5){
        const [businessId,branchId,weekday,startMinute,endMinute]=params.slice(i,i+5), key=BigInt(branchId);
        assert.equal(data.branches.get(key).businessId,businessId);
        data.hours.set(key,[...(data.hours.get(key)??[]),{weekday,startMinute,endMinute}]);
      }
      return {};
    }
    if(sql.includes('p.billing_period period,p.amount_minor amountMinor'))return [{createdAt,zone:'Europe/Istanbul',planCode:null}];
    if(sql.startsWith('SELECT plan_code planCode FROM business_plan_selections')){
      const planCode=data.selections.get(scope());
      return planCode?[{planCode}]:[];
    }
    if(sql.includes('FROM business_subscription_periods WHERE business_id=?')){
      const terms=data.terms.get(scope())??[];
      if(sql.includes('AND starts_on=?'))return terms.filter(term=>term.startsOn===params[1]);
      if(params.length===3)return terms.filter(term=>term.startsOn<params[1] && term.endsOn>params[2]).slice(0,1);
      const newest=[...terms].sort((a,b)=>b.startsOn.localeCompare(a.startsOn));
      if(sql.includes('LIMIT 1 FOR UPDATE'))return newest.slice(0,1);
      if(params.length===1)return newest.slice(0,30);
      const today=params[1];
      const term=newest.find(term=>term.startsOn<=today && term.endsOn>today)
        ?? newest.findLast(term=>term.startsOn>today) ?? newest[0];
      return term?[term]:[];
    }
    if(sql.startsWith('INSERT INTO business_subscription_periods')){
      const [businessId,planCode,period,startsOn,endsOn]=params;
      data.terms.set(businessId,[...data.terms.get(businessId)??[],{planCode,period,startsOn,endsOn}]);
      return {};
    }
    if(sql.includes('FROM business_special_badges') || sql.includes('FROM early_supporter_campaign') || sql.includes('FROM platform_badge_overrides'))return [];
    if(sql.startsWith('SELECT COUNT(*) n FROM'))return [{n:0}];
    if(sql.includes('usesBranchOverrides'))return [data.policies.get(scope())??{cancel_notice:60,change_notice:60,usesBranchOverrides:1}];
    if(sql.startsWith('INSERT INTO business_appointment_policies')){
      data.policies.set(scope(),{cancel_notice:params[1],change_notice:params[2],usesBranchOverrides:0});
      return {};
    }
    if(sql.includes('FROM resources') && sql.includes("kind='staff'")){
      return rows(data.staff,scope()).filter(row=>params.length===1 || row.id===params[1]);
    }
    if(sql.startsWith('UPDATE resources SET')){Object.assign(data.staff.get(params[3]),{name:params[0],active:params[1]});return {};}
    if(sql.startsWith('SELECT id') && sql.includes('FROM services WHERE business_id=?')){
      return rows(data.services,scope()).filter(row=>params.length===1 || row.id===params[1]);
    }
    if(sql.startsWith('UPDATE services SET')){Object.assign(data.services.get(params[3]),{name:params[0],active:params[1]});return {};}
    if(sql.startsWith('UPDATE branch_resources') || sql.startsWith('INSERT INTO branch_resources') || sql.startsWith('UPDATE offerings'))return {};
    if(sql.includes('FROM offerings WHERE business_id=?') || sql.includes('FROM branch_resources ba') || sql.includes('FROM offering_resources er'))return [];
    if(sql.includes('FROM appointments') && sql.includes('starts_at_utc>=UTC_TIMESTAMP')){
      assert.match(sql,/LIMIT 20/);
      return scope()===2n?['Saç kesimi','Sakal kesimi'].map(service=>({appointmentId:50n,startsAt,branchName:data.branches.get(11n).name,
        timeZone:'Europe/Istanbul',status:'confirmed',service,customerEmail:'private@example.test'})):[];
    }
    if(sql.startsWith('INSERT INTO platform_business_audit')){
      if(auditFailure)throw Object.assign(Error('test audit failure'),{status:503});
      const [businessId,actorEmail,action]=params;
      data.audit.unshift({businessId,actorEmail,action,createdAt});
      return {insertId:BigInt(data.audit.length)};
    }
    if(sql.startsWith('INSERT INTO platform_business_event_context')){
      assert.equal(params[0],BigInt(data.audit.length));
      assert.equal(typeof params[1],'string');
      return {};
    }
    if(sql.startsWith('INSERT INTO platform_audit_diffs')){
      assert.deepEqual(params.slice(0,2),['business',String(data.audit.length)]);
      data.audit[0].changes=JSON.parse(params[2]);
      return {};
    }
    if(sql.includes('FROM platform_business_audit'))return data.audit.filter(row=>row.businessId===scope());
    throw Error('Unexpected query '+sql);
  }};
  const server=createServer({secret,platformEnv,open:async()=>db});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  async function req(path,{body,cookie,source=origin,token,method=body?'POST':'GET'}={}){
    const res=await fetch(origin+'/api/v1/'+path,{method,
      headers:{Origin:source,...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...(token?{Authorization:'Bearer '+token}:{})},
      body:body?JSON.stringify(body):undefined});
    return {status:res.status,data:await res.json(),cookies:res.headers.getSetCookie()};
  }
  assert.deepEqual((await req('platform/session')).data,{configured:true,passwordEnabled:true,googleEnabled:false,operator:null});
  assert.equal((await req('platform/overview',{token:Buffer.alloc(32,1).toString('base64url')})).status,401);
  assert.equal((await req('platform/login',{body:{email,password},source:'https://elsewhere.example'})).status,403);
  assert.equal((await req('platform/login',{body:{email,password:'wrong-password'}})).status,401);
  const login=await req('platform/login',{body:{email,password}});
  assert.equal(login.status,200);
  assert.deepEqual(login.data.operator,{email,avatar:'data:image/png;base64,'+linkedPhoto.toString('base64')});
  const cookies=login.cookies.map(value=>value.split(';')[0]);
  assert.ok(login.cookies.some(value=>value.startsWith('hallet_platform_session=') && /HttpOnly; SameSite=Lax/.test(value)));
  assert.equal(sessions.size,1);
  const cookie=cookies.join('; ');
  assert.deepEqual((await req('platform/access',{cookie})).data,{available:true});
  assert.equal((await req('platform/overview',{cookie:cookies.find(c=>c.startsWith('hallet_platform_session='))})).status,401);
  assert.equal((await req('platform/overview',{cookie})).data.metrics.activeBusinesses,1);
  assert.equal((await req('platform/businesses',{cookie})).data.businesses[0].name,'Test Salon');
  const trafficPath='platform/appointment-traffic';
  await t.test('appointment traffic requires a browser-bound platform session and supports only reads',async()=>{
    assert.equal((await req(trafficPath)).status,401);
    const operatorCookie=cookies.find(value=>value.startsWith('hallet_platform_session='));
    const otherBrowser=await req('browser/session',{body:{}});
    const mismatched=[operatorCookie,otherBrowser.cookies[0].split(';')[0]].join('; ');
    assert.equal((await req(trafficPath,{cookie:operatorCookie})).status,401);
    assert.equal((await req(trafficPath,{cookie:mismatched})).status,401);
    assert.equal((await req(trafficPath,{cookie,body:{}})).status,405);
  });
  await t.test('appointment traffic rejects invalid dates, ranges, filters and ambiguous queries',async()=>{
    for(const query of ['from=2026-12-01','to=2026-12-02','from=&to=',
      'from=2099-02-29&to=2099-03-01','from=2026-12-2&to=2026-12-03',
      'from=2026-12-03&to=2026-12-01','from=2024-01-01&to=2025-01-01',
      'status=confirmed','status=all&status=no_show','businessId=0','businessId=01',
      'businessId=18446744073709551616','customerId=1']){
      assert.equal((await req(trafficPath+'?'+query,{cookie})).status,400,query);
    }
  });
  const zeroTraffic={total:0,completed:0,cancelled:0,no_show:0,other:0};
  await t.test('appointment traffic preserves Istanbul DST boundaries and fills calendar gaps',async()=>{
    trafficResponse=params=>{
      assert.deepEqual(params,['2015-11-07 21:00:00.000','2015-11-08 22:00:00.000',
        '2015-11-06 21:00:00.000','2015-11-09 22:00:00.000']);
      return [
        {kind:'point',bucket:0,total:'2',completed:'1',cancelled:'0',no_show:'0',other:'1'},
        {kind:'point',bucket:2,total:'2',completed:'0',cancelled:'1',no_show:'1',other:'0'},
        {kind:'business',id:3n,name:'Historical Salon',slug:'historical-salon',businessCount:1n,
          total:'4',completed:'1',cancelled:'1',no_show:'1',other:'1',customerEmail:'private@example.test'}
      ];
    };
    const result=await req(trafficPath+'?from=2015-11-07&to=2015-11-09&status=completed',{cookie});
    assert.equal(result.status,200);
    assert.deepEqual(result.data,{
      range:{from:'2015-11-07',to:'2015-11-09',timeZone:'Europe/Istanbul',groupBy:'day'},status:'completed',business:null,
      totals:{total:4,completed:1,cancelled:1,no_show:1,other:1,filtered:1},
      points:[{from:'2015-11-07',to:'2015-11-07',...zeroTraffic,total:2,completed:1,other:1},
        {from:'2015-11-08',to:'2015-11-08',...zeroTraffic},
        {from:'2015-11-09',to:'2015-11-09',...zeroTraffic,total:2,cancelled:1,no_show:1}],
      businesses:[{id:'3',name:'Historical Salon',slug:'historical-salon',total:4,completed:1,cancelled:1,no_show:1,other:1}],
      businessCount:1
    });
  });
  await t.test('appointment traffic defaults to 30 Istanbul calendar days including today',async()=>{
    trafficResponse=()=>[];
    const clock=Settings.now;
    Settings.now=()=>Date.parse('2026-12-01T22:00:00Z');
    try{
      const result=await req(trafficPath,{cookie});
      assert.equal(result.status,200);
      assert.deepEqual(result.data.range,{from:'2026-11-03',to:'2026-12-02',timeZone:'Europe/Istanbul',groupBy:'day'});
      assert.deepEqual(result.data.totals,{...zeroTraffic,filtered:0});
      assert.equal(result.data.status,'all');
      assert.equal(result.data.points.length,30);
      assert.equal(result.data.businessCount,0);
    }finally{Settings.now=clock;}
  });
  await t.test('appointment traffic switches grouping at the inclusive 45 and 180 day thresholds',async()=>{
    trafficResponse=()=>[];
    for(const [to,groupBy] of [['2028-02-17','day'],['2028-02-18','week'],['2028-07-01','week'],['2028-07-02','month']]){
      const result=await req(trafficPath+'?from=2028-01-04&to='+to,{cookie});
      assert.equal(result.status,200,to);
      assert.equal(result.data.range.groupBy,groupBy,to);
      assert.equal(result.data.points[0].from,'2028-01-04');
      assert.equal(result.data.points.at(-1).to,to);
      if(groupBy==='week'){
        assert.equal(result.data.points[0].to,'2028-01-09');
        assert.equal(result.data.points[1].from,'2028-01-10');
      }
      if(groupBy==='month'){
        assert.equal(result.data.points[0].to,'2028-01-31');
        assert.deepEqual(result.data.points[1],{from:'2028-02-01',to:'2028-02-29',...zeroTraffic});
      }
    }
    const result=await req(trafficPath+'?from=2024-01-01&to=2024-12-31',{cookie});
    assert.equal(result.status,200);
    assert.equal(result.data.points.length,12);
  });
  await t.test('appointment traffic preserves a scoped business with zero filtered visits and validates uint64 IDs',async()=>{
    trafficResponse=params=>{
      assert.deepEqual(params,['2026-12-01 21:00:00.000','2026-12-02 21:00:00.000',18446744073709551615n,18446744073709551615n]);
      return [{kind:'selection',id:18446744073709551615n,name:'Former Salon',slug:'former-salon'},
        {kind:'point',bucket:0,total:1,completed:0,cancelled:0,no_show:0,other:1}];
    };
    const result=await req(trafficPath+'?from=2026-12-02&to=2026-12-02&businessId=18446744073709551615&status=no_show',{cookie});
    assert.equal(result.status,200);
    assert.deepEqual(result.data.business,{id:'18446744073709551615',name:'Former Salon',slug:'former-salon'});
    assert.deepEqual(result.data.totals,{...zeroTraffic,total:1,other:1,filtered:0});
    assert.deepEqual(result.data.businesses,[]);
    trafficResponse=()=>[];
    assert.equal((await req(trafficPath+'?businessId=99',{cookie})).status,404);
  });
  await t.test('appointment traffic binds valid SQL timestamps at both ends of the supported calendar',async()=>{
    for(const [day,start,end] of [
      ['1000-01-01','1000-01-01 00:00:00.000','1000-01-01 22:04:08.000'],
      ['9999-12-31','9999-12-30 21:00:00.000','9999-12-31 21:00:00.000']
    ]){
      trafficResponse=params=>{
        assert.deepEqual(params,[start,end]);
        return [];
      };
      const result=await req(trafficPath+`?from=${day}&to=${day}`,{cookie});
      assert.equal(result.status,200);
      assert.deepEqual(result.data.points,[{from:day,to:day,...zeroTraffic}]);
    }
  });
  await t.test('business detail requires the operator cookie and matching browser',async()=>{
    const path='platform/businesses/2';
    assert.equal((await req(path)).status,401);
    assert.equal((await req(path,{token:Buffer.alloc(32,1).toString('base64url')})).status,401);
    assert.equal((await req(path,{cookie:cookies.find(c=>c.startsWith('hallet_platform_session='))})).status,401);
    const otherBrowser=await req('browser/session',{body:{}});
    const mismatched=[cookies.find(c=>c.startsWith('hallet_platform_session=')),otherBrowser.cookies[0].split(';')[0]].join('; ');
    assert.equal((await req(path,{cookie:mismatched})).status,401);
    assert.equal((await req(path+'/status',{method:'PUT',body:{active:false,expectedActive:true},cookie:mismatched})).status,401);
  });
  await t.test('detail writes enforce same origin and an explicit endpoint allowlist',async()=>{
    const path='platform/businesses/2';
    const status={active:false,expectedActive:true};
    assert.equal((await req(path+'/status',{cookie,method:'PUT',body:status,source:'https://elsewhere.example'})).status,403);
    assert.equal((await req(path+'/status',{cookie,method:'PUT',body:status,source:''})).status,403);
    assert.equal((await req(path+'/status',{cookie,body:status})).status,405);
    assert.equal((await req(path+'/admins',{cookie,method:'PUT',body:{membershipId:'5',admin:true}})).status,404);
    assert.equal((await req(path+'?customerId=10',{cookie})).status,400);
    assert.equal((await req(path+'/status',{cookie,method:'PUT',body:{...status,businessId:'3'}})).status,400);
    assert.equal((await req(path+'/status',{cookie,method:'PUT',body:{...status,expectedActive:1}})).status,400);
    assert.equal((await req('platform/businesses/18446744073709551616',{cookie})).status,400);
    assert.equal((await req('platform/businesses/0',{cookie})).status,400);
    assert.equal((await req('platform/businesses/18446744073709551615',{cookie})).status,404);
  });
  const detail=async (id=2)=>req('platform/businesses/'+id,{cookie});
  const update=async (action,body,id=2)=>req('platform/businesses/'+id+'/'+action,{cookie,method:'PUT',body});
  await t.test('business detail returns the scoped configuration and activity without customer data',async()=>{
    const result=await detail();
    assert.equal(result.status,200);
    const value=result.data;
    assert.deepEqual([value.id,value.slug,value.active,value.timeZone],['2','test-salon',true,'Europe/Istanbul']);
    assert.equal(value.profile.name,'Test Salon');
    assert.deepEqual(value.owners,[{name:'İşletme sahibi',email:'owner@example.test',active:true,role:'owner'},
      {name:'Yetkili çalışan',email:'admin@example.test',active:false,role:'admin'}]);
    assert.deepEqual(value.branches,[{id:'11',slug:'main',name:'Merkez',address:null,active:true,timeZone:'Europe/Istanbul',
      slotStepMinutes:15,hours:[{weekday:0,startMinute:600,endMinute:1080}]}]);
    assert.equal(value.membership.businessId,'2');
    assert.equal(value.membership.term,null);
    assert.deepEqual(value.plans,[{code:'starter',name:'Başlangıç'},{code:'multi',name:'Çok Şubeli'}]);
    assert.deepEqual(value.policy,{cancelNoticeMinutes:60,changeNoticeMinutes:60,usesBranchOverrides:true});
    assert.deepEqual(value.staff,[{id:'21',name:'Deniz',active:true,branchIds:[]}]);
    assert.deepEqual(value.services,[{id:'31',name:'Saç kesimi',active:true,offers:[]}]);
    assert.deepEqual(value.activity,[{startsAt:'2099-01-16T10:00:00.000Z',branchName:'Merkez',timeZone:'Europe/Istanbul',
      status:'confirmed',services:['Saç kesimi','Sakal kesimi']}]);
    assert.deepEqual(value.audit,[]);
  });
  await t.test('invalid and other-business branch, staff and service IDs cannot be changed',async()=>{
    assert.equal((await update('branch',{branchId:'12',name:'Taşınan şube',address:null})).status,404);
    assert.equal((await update('hours',{branchId:'12',hours:[]})).status,404);
    assert.equal((await update('staff',{id:'22',name:'Değişen çalışan',active:false,branchIds:[]})).status,404);
    assert.equal((await update('staff',{id:'21',name:'Deniz',active:true,branchIds:['12']})).status,404);
    assert.equal((await update('services',{id:'32',name:'Değişen hizmet',active:false,offers:[]})).status,404);
    assert.equal((await update('profile',{name:'Eksik',phone:null})).status,400);
    const {data:value}=await detail(3);
    assert.equal(value.branches[0].name,'Diğer');
    assert.equal(value.staff[0].name,'Ege');
    assert.equal(value.services[0].name,'Başka hizmet');
    assert.deepEqual(value.activity,[]);
    assert.deepEqual(value.audit,[]);
  });
  await t.test('inactive businesses are editable and successful updates are attributed to the operator',async()=>{
    const changes=[
      ['status',{active:false,expectedActive:true}],
      ['profile',{name:' Yeni Ad ',phone:'0555 010 10 10',address:null}],
      ['branch',{branchId:'11',name:'Güncel Şube',address:'Merkez cadde'}],
      ['hours',{branchId:'11',hours:[{weekday:1,startMinute:540,endMinute:900}]}],
      ['policy',{cancelNoticeMinutes:null,changeNoticeMinutes:120}],
      ['staff',{id:'21',name:'Deniz Hanım',active:true,branchIds:[]}],
      ['services',{id:'31',name:'Yeni hizmet',active:false,offers:[]}],
      ['subscription',{planCode:'multi',period:'monthly',startsOn:'2099-01-30'}]
    ];
    for(const [action,input] of changes){
      const result=await update(action,input);
      assert.equal(result.status,200,action+' '+JSON.stringify(result.data));
    }
    assert.equal((await update('status',{active:true,expectedActive:true})).status,409);
    assert.equal((await update('status',{active:false,expectedActive:false})).status,200);
    assert.equal((await update('subscription',{...changes.at(-1)[1],startsOn:'2099-02-02'})).status,409);
    const duplicate=await update('subscription',changes.at(-1)[1]);
    assert.equal(duplicate.status,200);
    assert.equal(duplicate.data.endsOn,'2099-02-28');
    assert.deepEqual([...data.staffSessions],[3n]);
    const {data:value}=await detail();
    assert.equal(value.active,false);
    assert.equal(value.profile.name,'Yeni Ad');
    assert.equal(value.profile.phone,'0555 010 10 10');
    assert.equal(value.branches[0].name,'Güncel Şube');
    assert.deepEqual(value.branches[0].hours,[{weekday:1,startMinute:540,endMinute:900}]);
    assert.deepEqual(value.policy,{cancelNoticeMinutes:null,changeNoticeMinutes:120,usesBranchOverrides:false});
    assert.equal(value.staff[0].name,'Deniz Hanım');
    assert.equal(value.services[0].active,false);
    assert.equal(value.membership.plan.name,'Çok Şubeli');
    assert.equal(value.membership.term.startsOn,'2099-01-30');
    assert.equal(value.activity.length,1);
    assert.deepEqual(value.audit,changes.map(([action])=>({action,actorEmail:email,createdAt:createdAt.toISOString()})).reverse());
    assert.equal((await update('status',{active:true,expectedActive:false})).status,200);
    assert.deepEqual([...data.staffSessions],[3n]);
  });
  await t.test('a failed audit rolls back a business change',async()=>{
    auditFailure=true;
    try{
      assert.equal((await update('profile',{name:'Kaydedilmemeli',phone:null,address:null})).status,503);
    }finally{auditFailure=false;}
    assert.equal((await detail()).data.profile.name,'Yeni Ad');
  });
  await t.test('the history shows a scheduled renewal alongside the current term',async()=>{
    const today=DateTime.now().setZone('Europe/Istanbul').startOf('day');
    const activeStart=today.minus({days:10}).toISODate(),renewalStart=today.plus({days:40}).toISODate();
    const active=await update('subscription',{planCode:'starter',period:'monthly',startsOn:activeStart},3);
    const renewal=await update('subscription',{planCode:'multi',period:'yearly',startsOn:renewalStart},3);
    assert.equal(active.status,200);
    assert.equal(renewal.status,200);

    const result=await detail(3);
    assert.equal(result.status,200);
    assert.equal(result.data.membership.term.status,'active');
    assert.equal(result.data.membership.term.startsOn,activeStart);
    assert.deepEqual(result.data.subscriptionPeriods,[
      {planName:'Çok Şubeli',period:'yearly',startsOn:renewalStart,endsOn:renewal.data.endsOn,status:'scheduled'},
      {planName:'Başlangıç',period:'monthly',startsOn:activeStart,endsOn:active.data.endsOn,status:'active'}
    ]);
  });
  await t.test('subscription routes enforce a browser-bound operator session and same-origin writes',async()=>{
    const path='platform/subscriptions';
    const renewal={businessId:'2',period:'monthly',expectedLatestEndsOn:null};
    assert.equal((await req(path)).status,401);
    assert.equal((await req(path,{cookie:cookies.find(c=>c.startsWith('hallet_platform_session='))})).status,401);
    assert.equal((await req(path+'/renew',{body:renewal})).status,401);
    assert.equal((await req(path+'/renew',{cookie,body:renewal,source:'https://elsewhere.example'})).status,403);
    assert.equal((await req(path+'/renew',{cookie,body:renewal,source:''})).status,403);
    assert.equal((await req(path+'/renew',{cookie})).status,405);
  });
  await t.test('subscription filters and renewal payload reject unsupported values',async()=>{
    for(const query of ['status=unknown','days=8','days=07','days=7&days=30','before=invalid','plan=starter',`q=${'x'.repeat(101)}`]){
      assert.equal((await req('platform/subscriptions?'+query,{cookie})).status,400,query);
    }
    for(const body of [{businessId:'0',period:'monthly',expectedLatestEndsOn:null},
      {businessId:'2',period:'weekly',expectedLatestEndsOn:null},{businessId:'2',period:'yearly'},
      {businessId:'2',period:'yearly',expectedLatestEndsOn:'2099-02-29'},
      {businessId:'2',period:'yearly',expectedLatestEndsOn:null,planCode:'starter'}]){
      assert.equal((await req('platform/subscriptions/renew',{cookie,body})).status,400,JSON.stringify(body));
    }
  });
  await t.test('manual renewal appends after the latest scheduled term and rejects a stale second request',async()=>{
    const body={businessId:'2',period:'monthly',expectedLatestEndsOn:'2099-02-28'};
    const renew=()=>req('platform/subscriptions/renew',{cookie,body});
    const oldTerms=structuredClone(data.terms.get(2n));
    const result=await renew();
    assert.equal(result.status,200);
    assert.deepEqual(result.data,{startsOn:'2099-02-28',endsOn:'2099-03-28'});
    assert.deepEqual(data.terms.get(2n),[...oldTerms,{planCode:'multi',period:'monthly',...result.data}]);
    const {changes,...event}=data.audit[0];
    assert.deepEqual(event,{businessId:2n,actorEmail:email,action:'subscription',createdAt});
    assert.deepEqual(changes,[{field:'Yeni dönemin paketi',before:null,after:'Çok Şubeli'},
      {field:'Faturalandırma dönemi',before:null,after:'Aylık'},
      {field:'Dönem başlangıcı',before:null,after:'2099-02-28'},
      {field:'Dönem bitişi',before:null,after:'2099-03-28'}]);
    assert.equal((await renew()).status,409);
  });
  await t.test('renewal requires a known plan and rolls back a term when audit fails',async()=>{
    const renew=(body)=>req('platform/subscriptions/renew',{cookie,body});
    data.businesses.set(4n,{slug:'unplanned',active:1,timeZone:'America/Los_Angeles',name:'Unplanned'});
    assert.equal((await renew({businessId:'4',period:'yearly',expectedLatestEndsOn:null})).status,400);
    assert.equal((await renew({businessId:'99',period:'yearly',expectedLatestEndsOn:null})).status,404);
    const terms=structuredClone(data.terms.get(2n));
    auditFailure=true;
    try{
      assert.equal((await renew({businessId:'2',period:'yearly',expectedLatestEndsOn:'2099-03-28'})).status,503);
    }finally{auditFailure=false;}
    assert.deepEqual(data.terms.get(2n),terms);
  });
  await t.test('subscription search returns the global summary even when no rows match',async()=>{
    const result=await req('platform/subscriptions?status=all&days=7&q=missing',{cookie});
    assert.equal(result.status,200);
    assert.match(result.data.asOf,/^\d{4}-\d\d-\d\d$/);
    assert.deepEqual(result.data.summary,{total:3,active:1,due:0,scheduled:1,ended:0,none:1});
    assert.deepEqual(result.data.subscriptions,[]);
    assert.equal(result.data.nextCursor,null);
  });
  await t.test('subscription rows identify the next reserved dates and the plan that renewal will extend',async()=>{
    const result=await req('platform/subscriptions?status=active&q=Other',{cookie});
    assert.equal(result.status,200);
    const [current,next]=data.terms.get(3n);
    assert.deepEqual(result.data.subscriptions,[{
      id:'3',slug:'other-salon',name:'Other Salon',businessActive:true,planCode:'starter',planName:'Başlangıç',period:'monthly',
      renewalPlanCode:'multi',renewalPlanName:'Çok Şubeli',renewalPeriod:'yearly',status:'active',startsOn:current.startsOn,endsOn:current.endsOn,
      remainingDays:21,latestEndsOn:next.endsOn,renewalStartsOn:next.endsOn,nextStartsOn:next.startsOn,nextEndsOn:next.endsOn
    }]);
  });
  await t.test('a selected plan starts its first recorded term on the business calendar date',async()=>{
    data.selections.set(4n,'starter');
    const clock=Settings.now;
    Settings.now=()=>Date.parse('2026-12-01T02:00:00Z');
    try{
      const result=await req('platform/subscriptions/renew',{cookie,body:{businessId:'4',period:'yearly',expectedLatestEndsOn:null}});
      assert.equal(result.status,200);
      assert.deepEqual(result.data,{startsOn:'2026-11-30',endsOn:'2027-11-30'});
      assert.deepEqual(data.terms.get(4n),[{planCode:'starter',period:'yearly',...result.data}]);
    }finally{Settings.now=clock;}
  });
  assert.equal((await req('customer/login',{body:{email,password:'test-customer-password'},cookie})).status,200);
  assert.equal((await req('platform/overview',{cookie})).status,200);
  assert.equal((await req('customer/login',{body:{email:'outsider@example.test',password:'test-customer-password'},cookie})).status,200);
  assert.equal((await req('platform/overview',{cookie})).status,401);
  assert.deepEqual((await req('platform/access',{cookie})).data,{available:false});
  const again=await req('platform/login',{body:{email,password},cookie});
  assert.equal(again.status,200);
  const refreshed=again.cookies.map(value=>value.split(';')[0]).join('; ');
  assert.equal((await req('customer/logout',{body:{},cookie:refreshed})).status,200);
  assert.equal((await req('platform/overview',{cookie:refreshed})).status,401);
  assert.equal((await req('platform/businesses/2',{cookie:refreshed})).status,401);
  assert.equal((await req('platform/businesses/2/status',{method:'PUT',body:{active:false,expectedActive:true},cookie:refreshed})).status,401);
  assert.equal((await req('platform/subscriptions',{cookie:refreshed})).status,401);
  assert.equal((await req(trafficPath,{cookie:refreshed})).status,401);
  assert.equal((await req('platform/subscriptions/renew',{body:{businessId:'2',period:'monthly',expectedLatestEndsOn:null},cookie:refreshed})).status,401);
});
