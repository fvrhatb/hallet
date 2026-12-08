const assert=require('node:assert/strict');
const test=require('node:test');
const {createHash}=require('node:crypto');
const {DateTime}=require('luxon');
const {createServer}=require('../app.cjs');
const {ownerApi}=require('./owner.cjs');
const {createBooking,createOwnerBooking,readBooking,readCustomerBooking,replacementSlots,accountReplacementSlots,
  moveBooking,changeCustomerBooking,cancelBooking}=require('./bookings.cjs');

const secret='booking-mode-test-secret-only-use-in-tests';
const token=Buffer.alloc(32,1).toString('base64url');
const phone='+902125551234';
const on={phoneOnly:true,phone};
const off={phoneOnly:false,phone:null};
const blocked={status:409,code:'ONLINE_BOOKING_PAUSED',bookingMode:on};
const day=DateTime.now().setZone('Europe/Istanbul').plus({days:1}).startOf('day');
const start=day.plus({hours:10}).toUTC().toISO();
const customer={name:'Test Müşteri',phone:'+905550000001'};
const request={slug:'salon',branchId:'2',offeringId:'3',staffId:'4',startsAt:start,idempotencyKey:token,customer};

function fixture({role='owner',primary=false,initialPhoneOnly=false}={}) {
  const modeByBusiness=new Map(initialPhoneOnly?[[1n,{phone_only:1,phone}]]:[]);
  const member={role,id:7n,business_id:1n,businessSlug:'salon'};
  const appointment={id:8n,business_id:1n,branch_id:2n,starts_at_utc:new Date(start),ends_at_utc:new Date(+new Date(start)+1800000),
    status:'confirmed',version:1,slug:'salon',offering_id:3n,staff_id:4n,cancel_notice:60,change_notice:60};
  let inTransaction=false,businessLock=false,prior;
  const calls=[];
  const conn={
    async beginTransaction(){inTransaction=true;},
    async commit(){inTransaction=false;businessLock=false;},
    async rollback(){inTransaction=false;businessLock=false;},
    async end(){},
    async query(sql,params){
      calls.push(sql);
      if(sql.includes('FROM platform_integration_settings'))return [];
      if(sql.includes('FROM staff_auth_sessions'))return [member];
      if(sql.includes('FROM business_admin_grants'))return [{primaryGrant:Number(primary),scopedGrant:0,branchId:null}];
      if(sql.startsWith('SELECT id FROM businesses') && sql.endsWith('FOR UPDATE')){
        assert.equal(inTransaction,true);
        businessLock=true;
        return [{id:params[0]==='other'?2n:1n}];
      }
      if(sql.startsWith('INSERT INTO business_booking_modes')){
        assert.equal(businessLock,true);
        const [businessId,phoneOnly,phone]=params;
        modeByBusiness.set(businessId,{phone_only:Number(phoneOnly),phone});
        return {};
      }
      if(sql.startsWith('SELECT phone_only,phone FROM business_booking_modes')){
        const mode=modeByBusiness.get(params[0]);
        return mode?[mode]:[];
      }
      if(sql.includes('FROM businesses') && sql.includes('business_booking_modes')){
        if(params[0]==='missing')return [];
        const businessId=params[0]==='other'?2n:1n;
        return [{id:businessId,...modeByBusiness.get(businessId)}];
      }
      if(sql.includes('SELECT id,source,request_hash FROM appointments'))return prior?[prior]:[];
      if(sql.includes('SELECT business_id FROM appointment_manage_tokens') || sql.includes('SELECT a.business_id FROM appointments')){
        return [{business_id:appointment.business_id}];
      }
      if(sql.includes('SELECT 1 FROM appointment_manage_tokens'))return [{active:1}];
      if(sql.includes('SELECT a.*,b.slug')){
        return [{...appointment,booking_phone_only:modeByBusiness.get(1n)?.phone_only,booking_phone:modeByBusiness.get(1n)?.phone}];
      }
      if(sql.startsWith('UPDATE appointments SET status=')){
        appointment.status='cancelled';appointment.version=params[0];return {};
      }
      if(sql.includes('FROM businesses b JOIN branches br'))return [{id:3n,business_id:1n,branch_id:2n,
        service_name:'Saç Kesimi',zone:day.zoneName,step_minutes:15,notice_minutes:0,horizon:60,
        duration_minutes:30,buffer_before_minutes:0,buffer_after_minutes:0}];
      if(sql.includes('SELECT r.id,r.kind FROM offering_resources'))return [{id:4n,kind:'staff'}];
      if(sql.includes('FROM branch_weekly_hours'))return [null,4n].map(rid=>({rid,weekday:day.weekday-1,start_minute:540,end_minute:1080}));
      if(['FROM offering_capacity_rules','FROM branch_date_overrides','FROM resource_occupancies oc','SELECT id,is_booking_blocked FROM customers']
        .some(pattern=>sql.includes(pattern)))return [];
      if(sql.startsWith('INSERT INTO customers'))return {insertId:9n};
      if(sql.startsWith('INSERT INTO appointments')){
        assert.equal(params[3],'phone');
        return {insertId:8n};
      }
      if(sql.startsWith('INSERT INTO appointment_items'))return {insertId:10n};
      if(['INSERT INTO appointment_item_resources','INSERT INTO resource_occupancies','INSERT INTO appointment_manage_tokens']
        .some(pattern=>sql.startsWith(pattern)))return {};
      if(sql.startsWith('DELETE FROM resource_occupancies') || sql.includes('appointment_events') || sql.includes('UPDATE reminder_outbox'))return {};
      throw Error('Unexpected SQL '+sql);
    }
  };
  const replay=source=>{prior={id:appointment.id,source,request_hash:createHash('sha256')
    .update(JSON.stringify(['2','3','4',start,customer.name,customer.phone])).digest()};};
  return {conn,calls,replay,member};
}

test('an owner or founding admin can switch modes, with a valid dialable Turkish number',async()=>{
  const {conn}=fixture();
  const owner=(method,input)=>ownerApi(conn,token,'ownerBookingMode',method,input,secret,null,Buffer.alloc(32));
  assert.deepEqual(await owner('GET',{}),off);
  for(const invalid of [null,'12345','+906125551234','+90212ABC1234','+902125551234 dahili 5']){
    await assert.rejects(()=>owner('PUT',{phoneOnly:true,phone:invalid}),{status:400});
  }
  await assert.rejects(()=>owner('PUT',{phoneOnly:'true',phone}),{status:400});
  assert.deepEqual(await owner('PUT',{phoneOnly:true,phone:'0 (212) 555-12-34'}),on);
  assert.deepEqual(await owner('GET',{}),on);
  assert.deepEqual(await owner('PUT',{phoneOnly:false,phone}),{phoneOnly:false,phone});
  assert.deepEqual(await owner('PUT',{phoneOnly:true,phone:'0090 555 000 00 01'}),{phoneOnly:true,phone:'+905550000001'});
  const staff=fixture({role:'staff'}).conn;
  for(const method of ['GET','PUT'])await assert.rejects(()=>ownerApi(staff,token,'ownerBookingMode',method,on,secret,null,Buffer.alloc(32)),{status:403});
  const primary=fixture({role:'staff',primary:true}).conn;
  assert.deepEqual(await ownerApi(primary,token,'ownerBookingMode','PUT',on,secret,null,Buffer.alloc(32)),on);
});

test('online booking stops before SMS proof is consumed, and completed requests can be replayed',async()=>{
  const {conn,calls,replay}=fixture({initialPhoneOnly:true});
  let verified=false;
  const options={verifyContact:async()=>{verified=true;}};
  await assert.rejects(()=>createBooking(conn,request,secret,undefined,options),blocked);
  assert.equal(verified,false);
  assert.ok(calls.findIndex(sql=>sql.endsWith('FOR UPDATE'))<calls.findIndex(sql=>sql.includes('FROM business_booking_modes')));
  replay('web');
  assert.equal((await createBooking(conn,request,secret,undefined,options)).id,'8');
  assert.equal(verified,false);
});

test('an owner can create a new manual booking while the customer site is paused',async()=>{
  const {conn,calls,member}=fixture({initialPhoneOnly:true});
  const result=await createOwnerBooking(conn,member,request,secret,{queue:async()=>0});
  assert.equal(result.status,'confirmed');
  assert.equal(result.canChange,true);
  assert.ok(calls.some(sql=>sql.startsWith('INSERT INTO appointments')));
});

test('guest and registered customers can still read and cancel, but cannot pull new times or reschedule',async()=>{
  const {conn,calls}=fixture({initialPhoneOnly:true});
  const noNotifications={queue:async()=>0};
  const guests=[await readBooking(conn,token),await readCustomerBooking(conn,'9','8')];
  for(const result of guests){
    assert.deepEqual(result.bookingMode,on);
    assert.equal(result.canChange,false);
    assert.equal(result.canCancel,true);
  }
  await assert.rejects(()=>replacementSlots(conn,token,{}),blocked);
  await assert.rejects(()=>accountReplacementSlots(conn,'9','8',{}),blocked);
  await assert.rejects(()=>moveBooking(conn,token,{version:1}),blocked);
  await assert.rejects(()=>changeCustomerBooking(conn,'9','8',{version:1},true),blocked);
  assert.ok(!calls.some(sql=>sql.startsWith('DELETE FROM resource_occupancies')));
  const account=fixture({initialPhoneOnly:true}).conn;
  for(const result of [await cancelBooking(conn,token,{version:1},noNotifications),
    await changeCustomerBooking(account,'9','8',{version:1},false,noNotifications)]){
    assert.equal(result.status,'cancelled');
    assert.deepEqual(result.bookingMode,on);
    assert.equal(result.canCancel,false);
  }
});

test('public time, quote and booking SMS routes return the phone-mode response for the affected business',async t=>{
  const {conn}=fixture({initialPhoneOnly:true});
  const sms={enabled:true,required:()=>true,async begin(){assert.fail('Booking SMS must not start');},
    async check(){assert.fail('Booking SMS must not be verified');}};
  const server=createServer({secret,open:async()=>conn,phoneVerification:sms});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const dates='?branchId=2&offeringId=3&date='+start.slice(0,10);
  const body={purpose:'booking',slug:'salon',phone:customer.phone,bookingKey:token};
  for(const [path,options] of [['salons/salon/availability'+dates],['salons/salon/quote'],
    ['salons/salon/bookings',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','Idempotency-Key':token},
      body:JSON.stringify({branchId:request.branchId,offeringId:request.offeringId,staffId:request.staffId,startsAt:start,customer})}],
    ...['start','check'].map(route=>['phone/'+route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}])]){
    const response=await fetch(origin+'/api/v1/'+path,options);
    const payload=await response.json();
    assert.equal(response.status,409,path);
    assert.equal(payload.code,blocked.code);
    assert.deepEqual(payload.bookingMode,on);
  }
  const quote=await fetch(origin+'/api/v1/salons/other/quote');
  assert.deepEqual(await quote.json(),{priceQuote:null});

  const settings=origin+'/api/v1/owner/booking-mode';
  assert.equal((await fetch(settings)).status,401);
  const auth={Authorization:'Bearer '+token,Cookie:'hallet_browser_session='+token};
  const current=await fetch(settings,{headers:auth});
  assert.deepEqual(await current.json(),on);
  assert.equal(current.headers.get('cache-control'),'no-store');
  const updated=await fetch(settings,{method:'PUT',headers:{...auth,Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({phoneOnly:false,phone})});
  assert.deepEqual(await updated.json(),{phoneOnly:false,phone});
  assert.deepEqual(await (await fetch(origin+'/api/v1/salons/salon/quote')).json(),{priceQuote:null});
});
