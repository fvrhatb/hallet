const assert=require('node:assert/strict');
const test=require('node:test');
const {listCustomerBookings,readCustomerBooking,changeCustomerBooking,readBooking,replacementSlots,moveBooking,cancelBooking,
  accountReplacementSlots,changeOwnerBooking,createBooking}=require('./bookings.cjs');

function fixture() {
  const calls=[];
  const row={id:31n,business_id:9n,branch_id:20n,starts_at_utc:new Date(Date.now()+86400000),
    ends_at_utc:new Date(Date.now()+88200000),status:'confirmed',version:1,slug:'salon',cancel_notice:60,change_notice:60};
  const query=async(sql,params)=>{
    calls.push({sql,params});
    if(sql.includes('SELECT a.business_id') && sql.includes('customer_appointments')){
      return params[0]==='7' && params[1]==='31'?[{business_id:row.business_id}]:[];
    }
    if(sql.includes('SELECT a.starts_at_utc') && sql.includes('customer_appointments')){
      return params[0]==='7' && params[1]==='31'?[row]:[];
    }
    if(sql.includes('FROM appointments a') && sql.includes('customer_appointments')){
      return params[0]==='7' && (params[1]===undefined || params[1]==='31' || params[1] instanceof Date)?[{...row}]:[];
    }
    if(sql.includes('SELECT business_id FROM appointment_manage_tokens'))return [{business_id:row.business_id}];
    if(sql.includes('FROM appointments a') && sql.includes('JOIN appointment_manage_tokens'))return [{...row}];
    if(sql.includes('FROM appointments a') && sql.includes('WHERE a.business_id=? AND a.id=?'))return [{...row}];
    if(sql.includes('FROM businesses') && sql.includes('FOR UPDATE'))return [{id:row.business_id}];
    if(sql.startsWith('DELETE FROM resource_occupancies') || sql.includes('appointment_events') ||
      sql.includes('UPDATE reminder_outbox'))return {affectedRows:1};
    if(sql.startsWith('UPDATE appointments SET status=')){
      row.status='cancelled';row.version=params[0];return {affectedRows:1};
    }
    throw new Error('Unexpected SQL: '+sql);
  };
  const conn={query,async beginTransaction(){},async commit(){},async rollback(){}};
  return {conn,calls,row};
}

test('customer reads only linked appointments and history cursors are account-scoped',async()=>{
  const {conn,calls}=fixture();
  assert.equal((await readCustomerBooking(conn,'7','31')).id,'31');
  await assert.rejects(()=>readCustomerBooking(conn,'8','31'),{status:404});
  assert.deepEqual(await listCustomerBookings(conn,'8',{kind:'upcoming'}),{bookings:[],nextCursor:null});
  assert.equal((await listCustomerBookings(conn,'7',{kind:'upcoming'})).bookings[0].id,'31');
  await assert.rejects(()=>listCustomerBookings(conn,'8',{kind:'past',cursor:'31'}),{status:404});
  await assert.rejects(()=>listCustomerBookings(conn,'7',{kind:'invalid'}),{status:400});
  assert.ok(calls.some(({sql})=>sql.includes('ORDER BY a.starts_at_utc ASC, a.id ASC')));
});

test('guest links and customer accounts enforce separate cutoffs at the exact remaining time',async t=>{
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {conn,calls,row}=fixture();
  const token=Buffer.alloc(32,1).toString('base64url');
  row.change_notice=5;
  row.starts_at_utc=new Date(now+60*60000);
  let booking=await readBooking(conn,token);
  assert.equal(booking.canCancel,true);
  assert.equal(booking.canChange,true);
  row.starts_at_utc=new Date(now+5*60000);
  booking=await readCustomerBooking(conn,'7','31');
  assert.equal(booking.canCancel,false);
  assert.equal(booking.canChange,true);
  assert.deepEqual(booking.appointmentPolicy,{cancelNoticeMinutes:60,changeNoticeMinutes:5});
  await assert.rejects(()=>cancelBooking(conn,token,{version:1}),error=>error.status===409 && /iptal/.test(error.message));
  await assert.rejects(()=>changeCustomerBooking(conn,'7','31',{version:1},false),{status:409});

  row.starts_at_utc=new Date(now+5*60000-1);
  assert.equal((await readBooking(conn,token)).canChange,false);
  await assert.rejects(()=>replacementSlots(conn,token,{}),{status:409});
  await assert.rejects(()=>accountReplacementSlots(conn,'7','31',{}),{status:409});
  await assert.rejects(()=>moveBooking(conn,token,{version:1}),{status:409});
  await assert.rejects(()=>changeCustomerBooking(conn,'7','31',{version:1},true),{status:409});
  assert.equal(calls.some(({sql})=>sql.startsWith('DELETE FROM resource_occupancies')),false);

  row.cancel_notice=0;
  row.change_notice=null;
  booking=await readBooking(conn,token);
  assert.equal(booking.canCancel,true);
  assert.equal(booking.canChange,false);
  row.starts_at_utc=new Date(now);
  assert.equal((await readBooking(conn,token)).canCancel,false);

  row.starts_at_utc=new Date(now+60000);
  row.cancel_notice=null;
  await assert.rejects(()=>cancelBooking(conn,token,{version:1}),{status:409});
  const result=await changeOwnerBooking(conn,{id:6n,business_id:9n},{appointmentId:'31',version:1},false,{queue:async()=>0});
  assert.equal(result.status,'cancelled');
});

test('customer cancellation enforces ownership, customer notice and version and keeps the event actor',async()=>{
  const {conn,calls,row}=fixture();
  await assert.rejects(()=>changeCustomerBooking(conn,'8','31',{version:1},false),{status:404});
  await assert.rejects(()=>changeCustomerBooking(conn,'7','31',{version:2},false),{status:409});
  row.starts_at_utc=new Date(Date.now()+1800000);
  await assert.rejects(()=>changeCustomerBooking(conn,'7','31',{version:1},false),{status:409});
  assert.equal(calls.some(({sql})=>sql.startsWith('DELETE FROM resource_occupancies')),false);
  row.starts_at_utc=new Date(Date.now()+86400000);
  const result=await changeCustomerBooking(conn,'7','31',{version:1},false);
  assert.equal(result.status,'cancelled');
  assert.equal(result.version,2);
  const event=calls.find(({sql})=>sql.includes('INSERT INTO appointment_events'));
  assert.deepEqual(event.params.slice(-2),['customer',null]);
});

test('appointment details expose the two exact deadlines, including a cutoff on the previous day',async()=>{
  const {conn,row}=fixture();
  const token=Buffer.alloc(32,2).toString('base64url');
  row.starts_at_utc=new Date('2035-05-05T22:15:00Z');
  row.cancel_notice=60;
  row.change_notice=120;
  const expected={cancelAt:'2035-05-05T21:15:00.000Z',changeAt:'2035-05-05T20:15:00.000Z'};
  assert.deepEqual((await readBooking(conn,token)).appointmentDeadlines,expected);
  assert.deepEqual((await readCustomerBooking(conn,'7','31')).appointmentDeadlines,expected);
  row.starts_at_utc=new Date('2035-05-06T19:00:00Z');
  row.cancel_notice=0;
  row.change_notice=null;
  assert.deepEqual((await readBooking(conn,token)).appointmentDeadlines,{cancelAt:'2035-05-06T19:00:00.000Z',changeAt:null});
});

test('a changed policy asks the customer to review it before reserving or consuming phone proof',async()=>{
  const calls=[];
  const conn={async beginTransaction(){calls.push('begin');},async commit(){calls.push('commit');},async rollback(){calls.push('rollback');},
    async query(sql,params){
      if(sql.includes('SELECT id FROM businesses') && sql.includes('FOR UPDATE'))return [{id:9n}];
      if(sql.includes('idempotency_key'))return [];
      if(sql.includes('FROM business_booking_modes'))return [];
      if(sql.includes('FROM branches br') && sql.includes('business_appointment_policies')){
        assert.deepEqual(params,[9n,'20']);
        return [{cancel_notice:60,change_notice:120}];
      }
      throw new Error('Unexpected SQL: '+sql);
    }};
  const input={slug:'salon',branchId:'20',offeringId:'8',startsAt:'2035-05-05T22:15:00Z',
    idempotencyKey:Buffer.alloc(32,3).toString('base64url'),customer:{name:'Test',phone:'+905550000000'},
    appointmentPolicy:{cancelNoticeMinutes:60,changeNoticeMinutes:5}};
  await assert.rejects(()=>createBooking(conn,input,'test-secret',undefined,{
    verifyContact:async()=>assert.fail('phone proof must be left intact')
  }),error=>{
    assert.equal(error.status,409);
    assert.equal(error.code,'APPOINTMENT_POLICY_CHANGED');
    assert.deepEqual(error.appointmentPolicy,{cancelNoticeMinutes:60,changeNoticeMinutes:120});
    return true;
  });
  assert.deepEqual(calls,['begin','rollback']);
});
