const test = require('node:test');
const assert = require('node:assert/strict');
const {membershipSnapshot, periodEnd, publicMembershipBadge} = require('./membership.cjs');

test('calendar anniversaries award only completed badge months', () => {
  const before=membershipSnapshot({joinedOn:'2025-12-31',today:'2026-02-27'});
  assert.equal(before.months,1);
  assert.equal(before.badges[0].earned,false);
  assert.equal(before.badges[0].on,'2026-02-28');
  const after=membershipSnapshot({joinedOn:'2025-12-31',today:'2026-02-28'});
  assert.equal(after.months,2);
  assert.deepEqual(after.badges.map(b=>b.earned),[true,false,false,false,false]);
  for (const [index, anniversary] of ['2026-02-28','2026-04-30','2026-06-30','2026-08-31','2026-12-31'].entries()) {
    const snapshot=membershipSnapshot({joinedOn:'2025-12-31',today:anniversary});
    assert.equal(snapshot.badges.filter(b=>b.earned).length,index+1);
  }
});

test('plan selection is independent of an actual period', () => {
  const input={joinedOn:'2025-12-01',today:'2026-11-30',selection:{planCode:'starter',period:'monthly'}};
  assert.equal(membershipSnapshot(input).term,null);
  const term={planCode:'multi',period:'yearly',startsOn:'2025-12-01',endsOn:'2026-12-01'};
  const active=membershipSnapshot({...input,term});
  assert.equal(active.term.status,'active');
  assert.equal(active.term.remainingDays,1);
  assert.equal(active.plan.name,'Çok Şubeli');
  const ended=membershipSnapshot({...input,term,today:'2026-12-01'});
  assert.equal(ended.term.status,'ended');
  assert.equal(ended.term.remainingDays,0);
  assert.equal(ended.badges.at(-1).earned,true);
  assert.equal(membershipSnapshot({...input,term:{...term,startsOn:'2026-12-01',endsOn:'2027-12-01'}}).term.status,'scheduled');
});

test('manual periods clamp month end and reject an invalid civil date', () => {
  assert.equal(periodEnd('2024-01-31','monthly'),'2024-02-29');
  assert.equal(periodEnd('2024-02-29','yearly'),'2025-02-28');
  assert.throws(()=>periodEnd('2025-02-29','monthly'),{status:400});
});

test('next badge shows calendar days and progress since the previous milestone', () => {
  const before=membershipSnapshot({joinedOn:'2026-01-31',today:'2026-03-30'});
  assert.equal(before.badges[0].daysUntil,1);
  assert.deepEqual(before.progress,{elapsedDays:58,totalDays:59});
  const after=membershipSnapshot({joinedOn:'2026-01-31',today:'2026-03-31'});
  assert.equal(after.badges[0].daysUntil,0);
  assert.equal(after.badges[1].daysUntil,61);
  assert.deepEqual(after.progress,{elapsedDays:0,totalDays:61});
  assert.equal(membershipSnapshot({joinedOn:'2026-01-31',today:'2027-01-31'}).progress,null);
});

test('public badge matches the highest completed milestone in the business time zone', () => {
  const business={createdAt:new Date('2026-01-31T09:00:00Z'),zone:'Europe/Istanbul'};
  assert.equal(publicMembershipBadge(business,new Date('2026-03-30T20:59:00Z')),null);
  const bronze=publicMembershipBadge(business,new Date('2026-03-30T21:00:00Z'));
  assert.equal(bronze.name,'Bronz');
  assert.equal(bronze.months,2);
  const diamond=publicMembershipBadge(business,new Date('2027-01-31T12:00:00Z'));
  assert.equal(diamond.name,'Elmas');
  assert.equal(diamond.months,12);
  assert.match(diamond.title,/Seçkin/);
  assert.deepEqual(Object.keys(diamond).sort(),['description','months','name','title']);
});

test('granted Elmas unlocks all lower tiers while preserving actual tenure', () => {
  const grant={grantedMonths:12,grantReason:'İlk işletme rozeti'};
  const snapshot=membershipSnapshot({joinedOn:'2026-11-30',today:'2026-12-01',...grant});
  assert.equal(snapshot.months,0);
  assert.equal(snapshot.days,1);
  assert.deepEqual(snapshot.badges.map(b=>b.earned),[true,true,true,true,true]);
  assert.deepEqual(snapshot.badges.slice(0,-1).map(b=>[b.unlockedBy,b.daysUntil]),[[12,0],[12,0],[12,0],[12,0]]);
  assert.equal(snapshot.progress,null);
  const badge=publicMembershipBadge({createdAt:new Date('2026-11-30T10:00:00Z'),zone:'Europe/Istanbul',...grant},new Date('2026-12-01T12:00:00Z'));
  assert.equal(badge.name,'Elmas');
  assert.equal(badge.honorary,true);
  assert.equal(badge.description,'İlk işletme rozeti');
});

test('granted Platin unlocks lower tiers and leaves the Elmas countdown', () => {
  const snapshot=membershipSnapshot({joinedOn:'2026-11-30',today:'2026-12-01',
    badgeOverrides:[{code:'tenure-8',state:'granted'},{code:'tenure-4',state:'revoked'}]});
  assert.deepEqual(snapshot.badges.map(b=>b.earned),[true,false,true,true,false]);
  assert.equal(snapshot.badges[1].revoked,true);
  assert.equal(snapshot.badges[4].daysUntil,364);
  assert.ok(snapshot.progress);
});
