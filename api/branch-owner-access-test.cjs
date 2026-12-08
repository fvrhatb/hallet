const test=require('node:test');
const assert=require('node:assert/strict');
const {ownerApi,requireOwner}=require('./owner.cjs');

const staff={id:13n,business_id:11n,role:'staff',businessSlug:'salon',businessName:'Salon'};
const token=Buffer.alloc(32,16).toString('base64url');
const browser=Buffer.alloc(32,8);
const scope=[
  {branchId:'31',agenda:true,cash:false,reports:true},
  {branchId:'32',agenda:false,cash:true,reports:true}
];
const branches=[
  {id:31n,name:'Merkez',active:1,timeZone:'Europe/Istanbul'},
  {id:32n,name:'Sahil',active:1,timeZone:'Europe/Istanbul'},
  {id:33n,name:'Gizli Şube',active:1,timeZone:'Europe/Istanbul'}
];
const range={from:'2026-12-02T00:00:00Z',to:'2026-12-03T00:00:00Z'};
const date={date:'2026-12-02',period:'day'};

function panel({finance=true,mode='scoped',revoked=false}={}){
  let transaction=false,locked=false;
  let savedStatus='confirmed',voided=false;
  const conn={
    async beginTransaction(){transaction=true;},
    async commit(){transaction=false;locked=false;},
    async rollback(){transaction=false;locked=false;},
    async query(sql,params){
      if(sql.includes('FROM staff_auth_sessions'))return [staff];
      if(sql.startsWith('SELECT id FROM businesses') && sql.endsWith('FOR UPDATE')){
        assert.deepEqual(params,[11n]);
        assert.equal(transaction,true);
        locked=true;
        return [{id:11n}];
      }
      if(sql.includes('FROM business_admin_grants')){
        if(revoked && locked)return [];
        if(mode==='scoped')return scope.map(branch=>({...branch,primaryGrant:0,scopedGrant:1}));
        return [{primaryGrant:Number(mode==='primary'),scopedGrant:0,branchId:null}];
      }
      assert.equal(transaction,true,'Owner data must use the same transaction as authorization');
      if(sql.includes('LEFT JOIN business_plan_selections'))return [{timeZone:'Europe/Istanbul',selectedPlanCode:'multi'}];
      if(sql.includes('FROM business_subscription_periods'))return [];
      if(sql.includes('FROM platform_plan_catalog'))return [{
        code:'multi',branchLimit:5,staffLimit:null,reportsEnabled:1,financeEnabled:Number(finance),brandingEnabled:1,revision:1
      }];
      if(sql.includes('LEFT JOIN business_logos'))return [{name:'Salon',profileBusinessId:11n,phone:'+905000000000',address:'İşletme adresi'}];
      if(sql.includes('FROM memberships m JOIN users u'))return [];
      if(sql.includes('SELECT time_zone timeZone FROM businesses'))return [{timeZone:'Europe/Istanbul'}];
      if(sql.includes('FROM branches br JOIN businesses b'))return branches.filter(branch=>!sql.includes(' IN (') || params.slice(1).map(String).includes(String(branch.id)));
      if(sql.includes('FROM resources') && sql.includes("kind='staff'"))return [{id:1n,name:'Ortak Çalışan',active:1},{id:2n,name:'Gizli Çalışan',active:1}];
      if(sql.includes('FROM branch_resources ba'))return [{resourceId:1n,branchId:31n},{resourceId:2n,branchId:33n},{resourceId:1n,branchId:33n}];
      if(sql.includes('FROM services WHERE'))return [
        {id:3n,name:'Kesim',active:1,description:'Makasla kesim.',imageVersion:'c'.repeat(64)},
        {id:4n,name:'Gizli Hizmet',active:1,description:null,imageVersion:null}
      ];
      if(sql.includes('FROM offerings WHERE'))return [
        {id:5n,serviceId:3n,branchId:31n,priceMode:'fixed',price:'100',active:1},
        {id:6n,serviceId:3n,branchId:33n,priceMode:'fixed',price:'200',active:1},
        {id:7n,serviceId:4n,branchId:33n,priceMode:'fixed',price:'300',active:1}
      ];
      if(sql.includes('FROM offering_resources er'))return [
        {offeringId:5n,resourceId:1n},{offeringId:6n,resourceId:2n},{offeringId:7n,resourceId:2n}
      ];
      if(/^SELECT branch_id FROM (appointments|business_cash_entries) WHERE/.test(sql)){
        assert.match(sql,/WHERE business_id=\? AND id=\? AND branch_id IN/);
        const [businessId,recordId,...allowedBranches]=params.map(String);
        assert.equal(businessId,'11');
        const branchId={'41':'31','42':'32','43':'33','44':null}[recordId];
        return allowedBranches.includes(branchId)?[{branch_id:branchId}]:[];
      }
      if(sql.includes('SELECT a.*,b.slug')){
        assert.equal(locked,true);
        assert.deepEqual(params,[11n,'41']);
        return [{id:41n,business_id:11n,branch_id:31n,version:1,status:savedStatus,
          starts_at_utc:new Date('2026-11-30T08:00:00Z'),ends_at_utc:new Date('2026-11-30T08:30:00Z')}];
      }
      if(sql.startsWith('UPDATE appointments SET status=')){
        assert.deepEqual(params,['no_show',2,11n,31n,41n]);
        savedStatus=params[0];
        return {affectedRows:1};
      }
      if(sql.startsWith('INSERT INTO appointment_events') || sql.startsWith('UPDATE reminder_outbox'))return {affectedRows:1};
      if(sql.includes('void_reason voidReason') && sql.includes('FROM business_cash_entries WHERE')){
        assert.equal(locked,true);
        assert.deepEqual(params,[11n,'42']);
        return [{kind:'expense',voidReason:voided?'Çift kayıt':null}];
      }
      if(sql.startsWith('UPDATE business_cash_entries SET voided_by=')){
        assert.deepEqual(params,[13n,'Çift kayıt',11n,'42']);
        voided=true;
        return {affectedRows:1};
      }
      if(sql.includes('phone_e164 phone')){
        assert.match(sql,/AND a\.branch_id=\?/);
        assert.equal(String(params.at(-1)),'31');
        return [];
      }
      if(sql.includes('SELECT COALESCE(br.time_zone,b.time_zone) zone FROM businesses b JOIN branches br')){
        assert.deepEqual(params,['32',11n]);
        return [{zone:'Europe/Istanbul'}];
      }
      if(sql.includes('a.starts_at_utc startUtc')){
        assert.match(sql,/a\.business_id=\? AND a\.branch_id=\?/);
        assert.deepEqual(params,[11n,'32',new Date('2026-12-01T21:00:00Z'),new Date('2026-12-02T21:00:00Z')]);
        return [{id:'42',status:'completed',serviceName:'Kesim'}];
      }
      if(sql.includes('FROM businesses b LEFT JOIN branches br')){
        assert.equal(String(params[1]),'11');
        assert.ok(['31','32'].includes(String(params[0])));
        return [{name:'Salon',zone:'Europe/Istanbul',branchName:'Şube'}];
      }
      if(sql.includes('SELECT period.idx'))return Array.from({length:24},()=>({total:0,web:0}));
      if(sql.includes("AND a.source='web'"))return [{customers:0}];
      if(sql.includes('cancelledCustomers'))return [{total:1,completed:1,customers:1}];
      if(sql.includes('repeatCustomers')){
        assert.match(sql,/past\.branch_id=\?/);
        assert.equal(String(params[1]),String(params.at(-1)));
        return [{customers:1,repeatCustomers:0}];
      }
      if(sql.includes('WITH selections AS')){
        const priced=finance && String(params.at(-1))==='32';
        assert.equal(sql.includes('i.price_amount'),priced);
        return [{serviceId:3n,name:'Kesim',bookings:1n,completed:1n,...(priced?{amount:'100',currency:'TRY',unpriced:0,minimumPriced:0}:{})}];
      }
      if(sql.includes('LIMIT 20'))return [];
      if(sql.includes('FROM business_cash_entries e')){
        assert.match(sql,/e\.branch_id=\?/);
        assert.equal(String(params.at(-1)),'32');
        return [];
      }
      assert.fail('Unexpected owner query '+sql);
    }
  };
  return {conn,call:(route,method='GET',input={})=>ownerApi(conn,token,route,method,input,'test-secret',{queue:async()=>{}},browser)};
}

test('branch manager overview exposes only managed branches and matching catalog entries',async()=>{
  const {call}=panel();
  const result=await call('ownerOverview');
  assert.deepEqual(result.access,{full:false,canManageAdmins:false,branches:scope});
  assert.equal(result.businessName,'Salon');
  assert.equal(Object.hasOwn(result,'adminMembers'),false);
  assert.deepEqual(Object.keys(result.profile??{}).filter(key=>key!=='name'),[]);
  assert.deepEqual(result.branches.map(branch=>String(branch.id)),['31','32']);
  assert.deepEqual(result.staff.map(({id,branchIds})=>({id,branchIds})),[{id:'1',branchIds:['31']}]);
  assert.deepEqual(result.services.map(({id,description,imageVersion,offers})=>({id,description,imageVersion,
    offers:offers.map(({id,branchId,staffIds})=>({id,branchId,staffIds}))})),
  [{id:'3',description:'Makasla kesim.',imageVersion:'c'.repeat(64),offers:[{id:'5',branchId:'31',staffIds:['1']}]}]);
});

test('branch managers cannot use business-wide routes or omit the branch from list reads',async()=>{
  const {conn,call}=panel();
  await assert.rejects(requireOwner(conn,staff),{status:403});
  for(const [route,method,input] of [
    ['ownerAnnouncements','GET'],['ownerSupportDetail','GET'],['ownerSupport','GET'],['ownerSupport','POST'],
    ['ownerMarketWelcome','POST'],['ownerMarket','GET'],['ownerAdmins','PUT'],['ownerStaff','PUT'],['ownerOnboarding','PUT'],
    ['ownerAppointmentPolicy','GET'],['ownerHours','GET',{branchId:'31'}],['ownerFutureRoute','GET'],
    ['ownerAgenda','GET',range],['ownerReports','GET',date],['ownerCash','GET',date],
    ['ownerCash','POST',{kind:'expense'}]
  ])await assert.rejects(call(route,method,input),{status:403});
});

test('legacy administrators keep business access and primary administrators can also manage grants',async()=>{
  const legacy=panel({mode:'legacy'});
  assert.equal(await requireOwner(legacy.conn,staff),staff);
  const overview=await legacy.call('ownerOverview');
  assert.deepEqual(overview.access,{full:true,canManageAdmins:false,branches:null});
  assert.equal(overview.profile.phone,'+905000000000');
  assert.equal(overview.branches.length,3);
  await assert.rejects(legacy.call('ownerAdmins','PUT'),{status:403});

  const primary=panel({mode:'primary'});
  assert.deepEqual((await primary.call('ownerOverview')).access,{full:true,canManageAdmins:true,branches:null});
  await assert.rejects(primary.call('ownerAdmins','PUT'),{status:400});
});

test('branch module scopes control lists and addressed records before details are loaded',async()=>{
  const {call}=panel();
  assert.deepEqual(await call('ownerAgenda','GET',{...range,branchId:'31'}),{appointments:[]});
  assert.deepEqual((await call('ownerCash','GET',{...date,branchId:'32'})).entries,[]);
  assert.deepEqual((await call('ownerCashAppointments','GET',{date:date.date,branchId:'32'})).appointments,
    [{id:'42',status:'completed',serviceName:'Kesim'}]);
  for(const [route,method,input] of [
    ['ownerAgenda','GET',{...range,branchId:'32'}],
    ['ownerAgenda','GET',{...range,branchId:'33'}],
    ['ownerAgenda','GET',{...range,branchId:'999'}],
    ['ownerCalendarSlots','GET',{branchId:'33',offeringId:'6'}],
    ['ownerBookingSlots','GET',{branchId:'33',offeringId:'6'}],
    ['ownerBookingSlots','GET',{branchId:'31',appointmentId:'43'}],
    ['ownerMoveSlots','GET',{appointmentId:'42'}],
    ['ownerBookings','POST',{branchId:'33'}],
    ['ownerBookings','PATCH',{appointmentId:'42'}],
    ['ownerBookings','DELETE',{appointmentId:'43'}],
    ['ownerBookingComplete','POST',{appointmentId:'43'}],
    ['ownerBookingNoShow','POST',{appointmentId:'43'}],
    ['ownerCash','GET',{...date,branchId:'31'}],
    ['ownerCashAppointments','GET',{date:date.date,branchId:'31'}],
    ['ownerCash','POST',{kind:'expense',branchId:'31'}],
    ['ownerCash','POST',{kind:'payment',branchId:'32',appointmentId:'41'}],
    ['ownerCash','POST',{kind:'refund',appointmentId:'43'}],
    ['ownerAppointmentCash','GET',{appointmentId:'41'}],
    ['ownerCashVoid','POST',{entryId:'44'}],
    ['ownerCashVoid','POST',{entryId:'43'}],
    ['ownerReports','GET',{...date,branchId:'33'}]
  ])await assert.rejects(call(route,method,input),{status:404});
});

test('reports expose financial figures only with cash permission on the report branch and plan access',async()=>{
  const {call}=panel();
  const report=await call('ownerReports','GET',{...date,branchId:'31'});
  assert.equal('finance' in report,false);
  assert.deepEqual(report.retention,{customers:1,repeatCustomers:0});
  assert.equal('amount' in report.services[0],false);
  assert.ok((await call('ownerReports','GET',{...date,branchId:'32'})).finance);
  const locked=panel({finance:false});
  assert.equal('finance' in await locked.call('ownerReports','GET',{...date,branchId:'32'}),false);
  await assert.rejects(locked.call('ownerCash','GET',{...date,branchId:'32'}),{status:403});
});

test('a branch manager write rechecks grant after acquiring the business lock',async()=>{
  const {call}=panel({revoked:true});
  await assert.rejects(call('ownerBookings','POST',{branchId:'31'}),{status:403});
});

test('a manager can update records when the record branch grants the operation',async()=>{
  const {call}=panel();
  assert.deepEqual(await call('ownerBookingNoShow','POST',{appointmentId:'41',version:1}),
    {id:'41',status:'no_show',version:2});
  assert.deepEqual(await call('ownerCashVoid','POST',{entryId:'42',reason:'Çift kayıt'}),{id:'42'});
});
