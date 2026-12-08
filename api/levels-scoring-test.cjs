const {test}=require('node:test');
const assert=require('node:assert/strict');
const {scoreLevels,readLevelScores}=require('./levels-scoring.cjs');

const staffRules={appointmentPoints:10,activeDayPoints:5,thresholds:[
  {name:'Başlangıç',points:0},{name:'Deneyimli',points:1200},{name:'Usta',points:5200}
]};
const businessRules={...staffRules,appointmentPoints:12};

test('score separates 500 and 100 completed appointments across distinct levels',()=>{
  const popular=scoreLevels({completedAppointments:500n,activeDays:50n,adjustmentPoints:10n},staffRules);
  const steady=scoreLevels({completedAppointments:100n,activeDays:40n,adjustmentPoints:0n},staffRules);
  assert.deepEqual(popular,{completedAppointments:500,activeDays:50,adjustmentPoints:10,points:5260,
    level:{number:3,name:'Usta',minimumPoints:5200,nextPoints:null}});
  assert.deepEqual(steady,{completedAppointments:100,activeDays:40,adjustmentPoints:0,points:1200,
    level:{number:2,name:'Deneyimli',minimumPoints:1200,nextPoints:5200}});
});

test('score keeps the adjustment visible when total points reach the zero floor',()=>{
  const score=scoreLevels({completedAppointments:2,activeDays:1,adjustmentPoints:-27},staffRules);
  assert.deepEqual(score,{completedAppointments:2,activeDays:1,adjustmentPoints:-27,points:0,
    level:{number:1,name:'Başlangıç',minimumPoints:0,nextPoints:1200}});
});

test('level metrics use completed visits and distinct owned staff assignments and rank their results',async()=>{
  const business={id:'21',name:'Örnek',slug:'ornek',active:true,enabled:true,revision:3,timeZone:'Europe/Istanbul'};
  let calls=0;
  const conn={query:async(sql,args)=>{
    calls++;
    assert.match(sql,/FROM appointments a\s+WHERE a\.business_id=\? AND a\.status='completed'/);
    assert.match(sql,/COUNT\(DISTINCT c\.appointmentId\)/);
    assert.match(sql,/COUNT\(DISTINCT c\.localDay\)/);
    assert.match(sql,/COUNT\(\*\) completedAppointments/);
    assert.match(sql,/ar\.business_id=c\.businessId AND ar\.branch_id=c\.branchId AND ar\.appointment_id=c\.appointmentId/);
    assert.match(sql,/r\.business_id=\? AND r\.kind='staff'/);
    assert.match(sql,/FROM level_point_adjustments WHERE business_id=\?/);
    assert.doesNotMatch(sql,/actor_membership_id|customer_id/);
    assert.deepEqual(args,['Europe/Istanbul',21n,21n,21n]);
    return [
      {isStaff:0,completedAppointments:600n,activeDays:55n,adjustmentPoints:-5n,invalidDays:0n},
      {isStaff:1,resourceId:10n,name:'Zeynep',active:0,completedAppointments:100n,activeDays:40n,adjustmentPoints:0n},
      {isStaff:1,resourceId:11n,name:'Ayşe',active:1,completedAppointments:500n,activeDays:50n,adjustmentPoints:0n},
      {isStaff:1,resourceId:13n,name:'Çetin',active:1,completedAppointments:0n,activeDays:0n,adjustmentPoints:0n},
      {isStaff:1,resourceId:12n,name:'Can',active:1,completedAppointments:0n,activeDays:0n,adjustmentPoints:0n}
    ];
  }};
  const result=await readLevelScores(conn,business,{business:businessRules,staff:staffRules});
  assert.equal(calls,1);
  assert.equal(result.business.id,'21');
  assert.equal(result.business.points,7470);
  assert.deepEqual(result.staff.map(person=>[person.id,person.points,person.active]),[
    ['11',5250,true],['10',1200,false],['12',0,true],['13',0,true]
  ]);
});

test('score query fails explicitly when conversion could not resolve local days',async()=>{
  const conn={query:async()=>[{isStaff:0,completedAppointments:1n,activeDays:0n,adjustmentPoints:0n,invalidDays:1n}]};
  await assert.rejects(readLevelScores(conn,{id:'21',timeZone:'Invalid/Zone'},{business:businessRules,staff:staffRules}),{status:503});
});

test('fallback deduplicates local days with Intl time zone data for dates outside MariaDB timestamp range',async()=>{
  const business={id:'21',timeZone:'Europe/Istanbul'};
  let calls=0;
  const conn={query:async(sql,args)=>{
    calls++;
    if(calls===1)return [
      {isStaff:0,completedAppointments:3n,activeDays:0n,adjustmentPoints:0n,invalidDays:3n},
      {isStaff:1,resourceId:10n,name:'Zeynep',active:1,completedAppointments:2n,activeDays:0n,adjustmentPoints:0n}
    ];
    assert.match(sql,/a\.id>\? AND a\.status='completed'/);
    assert.match(sql,/ORDER BY a\.id LIMIT 200/);
    assert.deepEqual(args,[21n,0n]);
    return [
      {appointmentId:7n,startsAt:'2099-01-02T20:59:00.000000Z',staffId:10n},
      {appointmentId:8n,startsAt:'2099-01-02T21:00:00.000000Z',staffId:10n},
      {appointmentId:9n,startsAt:'2099-01-03T20:00:00.000000Z',staffId:null}
    ];
  }};
  const result=await readLevelScores(conn,business,{business:businessRules,staff:staffRules});
  assert.equal(result.business.activeDays,2);
  assert.equal(result.staff[0].activeDays,2);
  assert.equal(calls,2);
});
