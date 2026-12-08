const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('../app.cjs');
const {membershipSnapshot,publicMembershipBadge}=require('./membership.cjs');
const {resolveBusinessBadges,changePlatformBadge}=require('./platform-badges.cjs');

const now=new Date('2026-12-02T10:00:00Z');
const business={id:2n,name:'Deneme',slug:'deneme',active:1,createdAt:new Date('2026-01-01T10:00:00Z'),
  zone:'Europe/Istanbul',grantedMonths:12,grantReason:'Pilot tanımı'};
const rows=resolveBusinessBadges;
const override=(code,state,reason='İç not')=>({code,state,reason});

test('badge administration keeps natural eligibility and existing honorary badges',()=>{
  const detail=new Map(rows(business,['early-supporter','hundred-bookings','pilot-partner'],[
    override('tenure-12','revoked'),override('hundred-bookings','revoked'),override('returning-customers','granted')
  ],now).map(row=>[row.code,row]));
  assert.equal(detail.get('tenure-12').source,'legacy');
  assert.equal(detail.get('tenure-12').visible,false);
  assert.equal(detail.get('tenure-8').source,'automatic');
  assert.equal(detail.get('tenure-8').visible,true);
  assert.equal(detail.get('hundred-bookings').visible,false);
  assert.equal(detail.get('returning-customers').source,'manual');
  assert.equal(detail.get('pilot-partner').source,'legacy');
  assert.equal(detail.get('early-supporter').canGrant,false);
  assert.equal(rows(business,[],[],now).find(row=>row.code==='early-supporter').canGrant,false);
  assert.equal(rows(business,['early-supporter'],[override('early-supporter','revoked')],now).find(row=>row.code==='early-supporter').canGrant,true);
});

test('public and owner membership show effective badges and keep administrative reasons private',()=>{
  const badgeOverrides=[override('tenure-12','revoked'),override('tenure-8','revoked')];
  assert.equal(publicMembershipBadge({...business,badgeOverrides},now).months,6);
  const honorary=publicMembershipBadge({...business,createdAt:new Date('2026-12-01T10:00:00Z'),badgeOverrides:[override('tenure-8','granted'),override('tenure-12','revoked')]},now);
  assert.equal(honorary.months,8);
  assert.equal(honorary.honorary,true);
  assert.doesNotMatch(JSON.stringify(honorary),/İç not/);
  const snapshot=membershipSnapshot({joinedOn:'2026-01-01',today:'2026-12-02',grantedMonths:12,badgeOverrides});
  assert.equal(snapshot.badges.find(badge=>badge.months===8).revoked,true);
  assert.equal(snapshot.badges.find(badge=>badge.months===12).earned,false);
  assert.equal(snapshot.progress,null);
  const next=membershipSnapshot({joinedOn:'2026-09-01',today:'2026-10-01',badgeOverrides:[override('tenure-2','revoked')]});
  assert.deepEqual(next.progress,{elapsedDays:30,totalDays:122});
});

test('badge administration reflects inherited tiers and removes them when the granting badge is revoked',()=>{
  const young={...business,createdAt:new Date('2026-12-01T10:00:00Z'),grantedMonths:12};
  const active=rows(young,[],[override('tenure-4','revoked')],now);
  assert.deepEqual(active.filter(row=>row.visible).map(row=>row.code),['tenure-2','tenure-6','tenure-8','tenure-12']);
  assert.equal(active.find(row=>row.code==='tenure-2').canRevoke,true);
  const revoked=rows(young,[],[override('tenure-12','revoked'),override('tenure-6','granted')],now);
  assert.deepEqual(revoked.filter(row=>row.visible).map(row=>row.code),['tenure-2','tenure-4','tenure-6']);
});

test('writes reject stale state and preserve the early supporter rule',async()=>{
  let current=[],audit=[];
  const conn={async beginTransaction(){},async commit(){},async rollback(){},async query(sql,args){
    if(sql==='SELECT id FROM businesses WHERE id=? FOR UPDATE')return [business];
    if(sql.includes('LEFT JOIN business_badge_grants'))return [business];
    if(sql.includes('FROM business_special_badges'))return [{businessId:2n,code:'pilot-partner'}];
    if(sql.includes('FROM platform_badge_overrides'))return current;
    if(sql.includes('INSERT INTO platform_badge_overrides')){
      current=[{businessId:2n,code:args[1],state:args[2],reason:args[3],revision:BigInt(audit.length+1)}];return;
    }
    if(sql.includes('INSERT INTO platform_badge_actions')){
      audit.push({code:args[1],action:args[2],reason:args[3]});return;
    }
    if(sql.includes('FROM platform_badge_actions'))return audit;
    assert.fail(sql);
  }};
  const change=(code,input)=>changePlatformBadge(conn,'2',code,{expectedRevision:null,...input},'operator@example.test',now);
  await assert.rejects(change('early-supporter',{action:'grant',expectedOverride:null,reason:'Özel'}),{status:409});
  const revoked=await change('pilot-partner',{action:'revoke',expectedOverride:null,reason:'Düzeltme'});
  assert.equal(revoked.badges.find(row=>row.code==='pilot-partner').visible,false);
  await assert.rejects(change('pilot-partner',{action:'grant',expectedOverride:null,reason:'İade'}),{status:409});
  assert.equal(audit.length,1);
  const restored=await change('pilot-partner',{action:'grant',expectedOverride:'revoked',expectedRevision:'1',reason:'İade'});
  assert.equal(restored.badges.find(row=>row.code==='pilot-partner').visible,true);
  assert.equal(audit.length,2);
  await change('pilot-partner',{action:'revoke',expectedOverride:'granted',expectedRevision:'2',reason:'Yeniden geri al'});
  await assert.rejects(change('pilot-partner',{action:'grant',expectedOverride:'revoked',expectedRevision:'1',reason:'Eski işlem'}),{status:409});
  assert.equal(audit.length,3);
});

test('badge reads and writes require a current browser-bound operator',async t=>{
  const server=createServer({secret:'test-only-badge-secret-at-least-32-bytes',open:async()=>assert.fail('Authorization opened DB')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port,path=origin+'/api/v1/platform/badges';
  assert.equal((await fetch(path)).status,401);
  assert.equal((await fetch(path+'/2')).status,401);
  for(const [source,status] of [[origin,401],['https://external.invalid',403]]){
    assert.equal((await fetch(path+'/2/pilot-partner',{method:'PUT',headers:{Origin:source,'Content-Type':'application/json'},body:'{}'})).status,status);
  }
});
