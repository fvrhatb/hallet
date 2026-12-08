const assert=require('node:assert/strict');
const {test}=require('node:test');
const {DateTime}=require('luxon');
const {listSlots}=require('./availability.cjs');

const day=DateTime.now().setZone('Europe/Istanbul').plus({days:1}).startOf('day');
const date=day.toISODate();
const weekday=day.weekday-1;
const interval=(rid,start_minute=540,end_minute=600)=>({rid,weekday,start_minute,end_minute});
const dayOff=rid=>({rid,day_key:date,start_minute:null,end_minute:null,day_off:1});

function fixture({
  weekly=[interval(null),interval(21n),interval(22n)], overrides=[], eligible=[21n,22n],
  activeStaff=[21n,22n], occupied=[], branchTimeOff=[], duration=30, campaignRows=[]
}={}){
  const conn={async query(sql,params){
    if(sql.includes('FROM businesses b JOIN branches br'))return [{
      business_id:1n,branch_id:11n,zone:day.zoneName,business_time_zone:day.zoneName,step_minutes:15,notice_minutes:0,horizon:60,
      id:12n,service_id:13n,price_mode:'fixed',price_amount:'650.00',currency_code:'TRY',
      duration_minutes:duration,buffer_before_minutes:0,buffer_after_minutes:0
    }];
    if(sql.includes('FROM business_campaigns c'))return campaignRows;
    if(sql.includes('SELECT r.id,r.kind FROM offering_resources'))return eligible.map(id=>({id,kind:'staff'}));
    if(sql.includes('FROM offering_capacity_rules'))return [];
    if(sql.includes('FROM branch_weekly_hours'))return weekly;
    if(sql.includes('FROM branch_date_overrides'))return overrides;
    if(sql.includes('FROM resource_occupancies oc'))return occupied;
    if(sql.includes('FROM branch_resources br')){
      assert.deepEqual(params.slice(-2),[1n,11n]);
      return activeStaff.flatMap(id=>{
        const blocked=branchTimeOff.filter(row=>row.resource_id===id);
        return blocked.length?blocked.map(row=>({...row,id})):[{id,starts_at_utc:null,ends_at_utc:null}];
      });
    }
    throw new Error('Unexpected availability query: '+sql);
  }};
  return function request(details={},options={includeStatus:true}){
    return listSlots(conn,{slug:'fixture',branchId:'11',offeringId:'12',date,...details},options);
  };
}

const conflict=(id,kind='appointment')=>({
  resource_id:id,occupancy_kind:kind,starts_at_utc:day.plus({hours:9}).toJSDate(),ends_at_utc:day.plus({hours:10}).toJSDate()
});

test('opening hours distinguish a configured closed day from an unpublished schedule',async()=>{
  const closed=fixture({overrides:[{...dayOff(null),day_off:0}]});
  assert.deepEqual(await closed(),{date,timeZone:day.zoneName,slots:[],status:'branch_closed'});
  assert.equal((await fixture({weekly:[]})()).status,'schedule_unpublished');
});

test('staff duty distinguishes a closed team, selected stylist, and service without eligible staff',async()=>{
  assert.equal((await fixture({overrides:[dayOff(21n),dayOff(22n)]})()).status,'staff_unavailable');
  assert.equal((await fixture({eligible:[],activeStaff:[]})()).status,'staff_unavailable');
  assert.equal((await fixture({overrides:[dayOff(21n)]})({staffId:'21'})).status,'selected_staff_unavailable');
  assert.equal((await fixture({eligible:[21n],overrides:[dayOff(21n)]})()).status,'service_staff_unavailable');
  assert.equal((await fixture({eligible:[],branchTimeOff:[conflict(21n,'time_off'),conflict(22n,'time_off')]})()).status,
    'staff_unavailable');
});

test('a booked-out date can become available on the next query after a cancellation',async()=>{
  const occupied=[conflict(21n),conflict(22n)];
  const request=fixture({occupied});
  assert.equal((await request()).status,'fully_booked');
  occupied.pop();
  const updated=await request();
  assert.equal(updated.status,'available');
  assert.ok(updated.slots.length>0);
});

test('short shifts, booking horizon and internal responses retain accurate semantics',async()=>{
  const request=fixture({duration:75});
  assert.equal((await request()).status,'no_slots');
  assert.equal((await request({date:day.plus({days:90}).toISODate()})).status,'outside_booking_window');
  assert.equal(Object.hasOwn(await request({},{}),'status'),false);
});

test('public availability enriches only qualifying slots and keeps replacement slot responses unchanged',async()=>{
  const request=fixture({campaignRows:[{id:2n,title:'Sabah',description:'',kind:'percent',discountValue:'20.00',basis:'appointment',
    startsAt:day.toJSDate(),endsAt:day.plus({days:1}).toJSDate(),weekdaysMask:0,startMinute:555,endMinute:570,
    state:'published',branchId:11n,serviceId:null}]});
  const publicSlots=(await request({}, {includeStatus:true,includeCampaignPrices:true})).slots;
  const existingSlots=(await request()).slots;
  assert.deepEqual(publicSlots.map(({campaignPrice,...slot})=>slot),existingSlots);
  assert.deepEqual(publicSlots.map(slot=>slot.campaignPrice?.price??null),[null,'520.00',null]);
});
