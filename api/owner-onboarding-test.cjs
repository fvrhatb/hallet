const test=require('node:test');
const assert=require('node:assert/strict');
const {readOwnerOnboarding,completeOwnerOnboarding}=require('./owner-onboarding.cjs');

const member={role:'owner',business_id:41n,businessSlug:'merkez-studyo'};
const interval=(rid,weekday=0,start_minute=540,end_minute=1080)=>({rid,weekday,start_minute,end_minute});
const worker=(resourceId=70n,duration=null,bufferBefore=0,bufferAfter=0)=>({resourceId,duration,bufferBefore,bufferAfter});
const officeHours=[interval(null),interval(71n)];

function fixture({enrolled=true,weekly=[],people=[]}={}){
  let completed=false;
  const queries=[];
  return {
    queries,get completed(){return completed;},
    async query(sql,params){
      queries.push({sql,params});
      if(sql.includes('FROM business_onboarding')){
        assert.deepEqual(params,[41n]);
        assert.match(sql,/br\.business_id=p\.business_id AND br\.is_active/);
        if(!enrolled)return [];
        return completed?[{completed:1,branchId:null}]:[{completed:0,branchId:57n,branchName:'Merkez',stepMinutes:15}];
      }
      if(sql.includes('FROM branch_weekly_hours')){
        assert.deepEqual(params,[41n,57n,41n,57n]);
        return weekly;
      }
      if(sql.includes('FROM branch_resources')){
        assert.deepEqual(params,[41n,57n]);
        assert.match(sql,/a\.business_id=br\.business_id AND a\.branch_id=br\.branch_id AND a\.resource_id=br\.resource_id/);
        return people;
      }
      if(sql.startsWith('UPDATE business_onboarding')){
        assert.deepEqual(params,[41n]);
        completed=true;
        return {affectedRows:1};
      }
      assert.fail(sql);
    }
  };
}

test('a signup guide reports persisted progress in the business first active branch',async()=>{
  const initial=fixture();
  assert.deepEqual(await readOwnerOnboarding(initial,member),
    {branchId:'57',branchName:'Merkez',resourceId:null,hours:false,staff:false,shift:false,service:false});
  const staffing=fixture({weekly:[interval(null)],people:[worker()]});
  assert.deepEqual(await readOwnerOnboarding(staffing,member),
    {branchId:'57',branchName:'Merkez',resourceId:'70',hours:true,staff:true,shift:false,service:false});
  const ready=fixture({weekly:officeHours,people:[worker(71n,30)]});
  assert.deepEqual(await readOwnerOnboarding(ready,member),
    {branchId:'57',branchName:'Merkez',resourceId:'71',hours:true,staff:true,shift:true,service:true});
});

test('completion validates setup and returns the same public booking path on later visits',async()=>{
  const incomplete=fixture({weekly:officeHours,people:[worker(71n,600)]});
  await assert.rejects(completeOwnerOnboarding(incomplete,member),{status:409});
  assert.equal(incomplete.completed,false);
  const ready=fixture({weekly:officeHours,people:[worker(71n,30)]});
  const result={completed:true,bookingPath:'/s/merkez-studyo'};
  assert.deepEqual(await completeOwnerOnboarding(ready,member),result);
  assert.deepEqual(await completeOwnerOnboarding(ready,member),result);
  assert.equal(ready.queries.filter(({sql})=>sql.startsWith('UPDATE')).length,1);
  assert.deepEqual(await readOwnerOnboarding(ready,member),result);
  assert.equal(await readOwnerOnboarding(ready,{...member,role:'staff'}),null);
});

test('service readiness accounts for rounding, buffers and touching hours across midnight',async()=>{
  const weekly=[interval(null,6,1425,1440),interval(null,0,0,30),
    interval(71n,6,1425,1440),interval(71n,0,0,30)];
  const ready=fixture({weekly,people:[worker(71n,30,0,10)]});
  assert.equal((await readOwnerOnboarding(ready,member)).service,true);
  const buffered=fixture({weekly,people:[worker(71n,30,1,1)]});
  assert.equal((await readOwnerOnboarding(buffered,member)).service,false);
});

test('existing businesses and non-owner logins are excluded from the guide',async()=>{
  const existing=fixture({enrolled:false});
  assert.equal(await readOwnerOnboarding(existing,member),null);
  assert.equal(existing.queries.length,1);
  const staff=fixture();
  assert.equal(await readOwnerOnboarding(staff,{...member,role:'staff'}),null);
  await assert.rejects(completeOwnerOnboarding(staff,{...member,role:'staff'}),{status:403});
  assert.equal(staff.queries.length,0);
});
