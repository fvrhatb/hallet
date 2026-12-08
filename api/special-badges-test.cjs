const test=require('node:test');
const assert=require('node:assert/strict');
const {earlySupporterWindow,earnedEngagementBadges}=require('./special-badges.cjs');

test('early supporter enrollment closes exactly five calendar months after launch',()=>{
  assert.deepEqual(earlySupporterWindow('2027-01-31'),{startsOn:'2027-01-31',endsOn:'2027-06-30'});
  assert.throws(()=>earlySupporterWindow('2027-02-29'),{status:400});
});

test('engagement badges are independent and require their exact thresholds',()=>{
  assert.deepEqual(earnedEngagementBadges({webCount:99,repeatCount:24}),[]);
  assert.deepEqual(earnedEngagementBadges({webCount:100,repeatCount:24}),['hundred-bookings']);
  assert.deepEqual(earnedEngagementBadges({webCount:0,repeatCount:25}),['returning-customers']);
  assert.deepEqual(earnedEngagementBadges({webCount:121,repeatCount:26}),['hundred-bookings','returning-customers']);
});
