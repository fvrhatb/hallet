const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const {actionExpiration,watchActionDeadlines}=require('../public/booking/action-deadlines.js');

test('online actions expire separately and remain valid at the exact positive cutoff',()=>{
  const booking={startsAt:'2030-01-05T12:00:00.000Z',appointmentDeadlines:{cancelAt:'2030-01-05T11:00:00.000Z',
    changeAt:'2030-01-05T10:00:00.000Z'}};
  assert.equal(actionExpiration(booking,'cancel'),Date.parse('2030-01-05T11:00:00.001Z'));
  assert.equal(actionExpiration(booking,'change'),Date.parse('2030-01-05T10:00:00.001Z'));
  booking.appointmentDeadlines.cancelAt=booking.startsAt;
  booking.appointmentDeadlines.changeAt=null;
  assert.equal(actionExpiration(booking,'cancel'),Date.parse(booking.startsAt));
  assert.equal(actionExpiration(booking,'change'),null);
  assert.equal(actionExpiration({startsAt:booking.startsAt},'change'),null);
});

function clock(){
  let time=100,current;
  return {
    timing:{now:()=>time,setTimer(callback,delay){current={callback,delay};return current;},clearTimer(timer){if(current===timer)current=null;}},
    advance(value){time=value;},
    get current(){return current;}
  };
}

test('the timer only expires the due action and schedules the next one',()=>{
  const fake=clock(),expired=[];
  const watcher=watchActionDeadlines({edit:150,cancel:200},action=>expired.push(action),fake.timing);
  assert.equal(fake.current.delay,50);
  fake.advance(150);fake.current.callback();
  assert.deepEqual(expired,['edit']);
  assert.equal(fake.current.delay,50);
  fake.advance(200);fake.current.callback();
  assert.deepEqual(expired,['edit','cancel']);
  assert.equal(fake.current,null);
  watcher.refresh();
  assert.deepEqual(expired,['edit','cancel']);
});

test('returning to a throttled tab catches up, and stopping prevents stale updates',()=>{
  const fake=clock(),expired=[];
  const watcher=watchActionDeadlines({edit:150,cancel:200},action=>expired.push(action),fake.timing);
  const oldCallback=fake.current.callback;
  fake.advance(205);watcher.refresh();
  assert.deepEqual(expired,['edit','cancel']);
  assert.equal(fake.current,null);
  watcher.stop();oldCallback();
  assert.deepEqual(expired,['edit','cancel']);
  const another=watchActionDeadlines({cancel:250},action=>expired.push(action),fake.timing);
  const queued=fake.current.callback;
  another.stop();fake.advance(300);queued();another.refresh();
  assert.deepEqual(expired,['edit','cancel']);
  assert.equal(fake.current,null);
});

test('far future expirations are scheduled within the platform timeout range',()=>{
  const fake=clock(),expired=[];
  const watcher=watchActionDeadlines({edit:3_000_000_000},action=>expired.push(action),fake.timing);
  assert.equal(fake.current.delay,2_147_483_647);
  fake.advance(2_147_483_747);fake.current.callback();
  assert.deepEqual(expired,[]);
  assert.equal(fake.current.delay,852_516_253);
  watcher.stop();
  assert.equal(fake.current,null);
});

test('an open booking follows server time even when the device wall clock changes',async()=>{
  let elapsed=10,deviceTime=1000;
  const source=fs.readFileSync(require.resolve('../public/booking/client.js'),'utf8');
  const context={performance:{now:()=>elapsed},Date:{now:()=>deviceTime},
    fetch:async()=>({ok:true,json:async()=>({serverTime:5000})})};
  vm.runInNewContext(source,context);
  const booking=await context.bookingApi.get({appointmentId:'1'});
  assert.equal(context.bookingApi.timeFor(booking),5000);
  deviceTime=100000;elapsed=40;
  assert.equal(context.bookingApi.timeFor(booking),5030);
});
