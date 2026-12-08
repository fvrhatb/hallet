const {DateTime}=require('luxon');
const {fail,salonSlug}=require('./common.cjs');
const specifications=require('../public/booking/special-badges.js');
const targetOf=code=>specifications.find(badge=>badge.code===code).target;
const webCode='hundred-bookings', repeatCode='returning-customers';
const campaignDate=()=>DateTime.now().setZone('Europe/Istanbul').toISODate();

function earlySupporterWindow(startsOn) {
  if(typeof startsOn!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || Number(startsOn.slice(0,4))<1000)fail(400,'Geçerli lansman tarihi gerekli.');
  const start=DateTime.fromISO(startsOn,{zone:'UTC'});
  const endsOn=start.plus({months:5}).toISODate();
  if(!endsOn || endsOn.length!==10)fail(400,'Geçerli lansman tarihi gerekli.');
  return {startsOn,endsOn};
}

async function readCampaign(conn) {
  const [row]=await conn.query(`SELECT DATE_FORMAT(starts_on,'%Y-%m-%d') startsOn,
    DATE_FORMAT(ends_on,'%Y-%m-%d') endsOn FROM early_supporter_campaign WHERE id=1`);
  return row || null;
}

async function openEarlySupporterCampaign(conn,startsOn) {
  const window=earlySupporterWindow(startsOn);
  await conn.query('INSERT INTO early_supporter_campaign(id,starts_on,ends_on) VALUES (1,?,?) ON DUPLICATE KEY UPDATE id=id',
    [window.startsOn,window.endsOn]);
  const saved=await readCampaign(conn);
  if(saved.startsOn!==startsOn)fail(409,'Erken Destekçi dönemi daha önce sabitlendi.');
  return saved;
}

async function grantPilotBadge(conn,slug) {
  const [business]=await conn.query('SELECT id FROM businesses WHERE slug=? AND is_active',[salonSlug(slug)]);
  if(!business)fail(404,'İşletme bulunamadı.');
  await grant(conn,business.id,'pilot-partner');
}

async function grant(conn,businessId,code) {
  await conn.query('INSERT INTO business_special_badges (business_id,badge_code) VALUES (?,?) ON DUPLICATE KEY UPDATE badge_code=badge_code',
    [businessId,code]);
}

async function readNaturalSpecialBadges(conn,businessIds,today=campaignDate()) {
  if(!businessIds.length)return [];
  const params=businessIds.map(()=>'?').join(',');
  return conn.query(`SELECT business_id businessId,badge_code code FROM business_special_badges WHERE business_id IN (${params})
    UNION ALL SELECT DISTINCT p.business_id,'early-supporter' FROM early_supporter_campaign c
    JOIN business_subscription_periods p ON p.starts_on>=c.starts_on AND p.starts_on<c.ends_on
    WHERE c.id=1 AND p.business_id IN (${params}) AND p.starts_on<=?
      AND CONVERT_TZ(p.created_at,'+00:00','+03:00')<c.ends_on`,[...businessIds,...businessIds,today]);
}

function resolveSpecialBadges(earned,badgeOverrides=[]){
  const statuses=new Map(badgeOverrides.map(row=>[row.code,row.state]));
  return specifications.map(({code})=>code).filter(code=>{
    const natural=earned.includes(code),state=statuses.get(code);
    return state!=='revoked'&&(natural||(state==='granted'&&code!=='early-supporter'));
  });
}

async function readPublicSpecialBadges(conn,businessId,today=campaignDate(),badgeOverrides=[]) {
  const rows=await readNaturalSpecialBadges(conn,[businessId],today);
  return resolveSpecialBadges(rows.map(row=>row.code),badgeOverrides);
}

async function engagementCounts(conn,businessId) {
  const [web]=await conn.query("SELECT COUNT(*) n FROM appointments WHERE business_id=? AND status='completed' AND source='web'",[businessId]);
  const [returning]=await conn.query(`SELECT COUNT(*) n FROM (
    SELECT customer_id FROM appointments WHERE business_id=? AND status='completed' AND customer_id IS NOT NULL
    GROUP BY customer_id HAVING COUNT(*)>=2
  ) repeat_customers`,[businessId]);
  return {webCount:Number(web.n),repeatCount:Number(returning.n)};
}

function earnedEngagementBadges({webCount,repeatCount}) {
  return [[webCode,webCount],[repeatCode,repeatCount]].filter(([code,value])=>value>=targetOf(code)).map(([code])=>code);
}

async function awardEngagementBadges(conn,businessId) {
  const stored=await conn.query('SELECT badge_code code FROM business_special_badges WHERE business_id=?',[businessId]);
  if([webCode,repeatCode].every(code=>stored.some(row=>row.code===code)))return;
  for(const code of earnedEngagementBadges(await engagementCounts(conn,businessId))){
    if(!stored.some(row=>row.code===code))await grant(conn,businessId,code);
  }
}

async function readSpecialBadgeProgress(conn,businessId,badgeOverrides=[]) {
  const today=campaignDate();
  const earned=await readPublicSpecialBadges(conn,businessId,today,badgeOverrides);
  const campaign=await readCampaign(conn);
  const {webCount,repeatCount}=await engagementCounts(conn,businessId);
  return {
    earned,revoked:specifications.filter(badge=>badgeOverrides.some(row=>row.code===badge.code&&row.state==='revoked')).map(badge=>badge.code),
    campaign:campaign?{...campaign,status:today<campaign.startsOn?'scheduled':today<campaign.endsOn?'open':'closed'}:null,
    counts:{[webCode]:webCount,[repeatCode]:repeatCount}
  };
}

module.exports={earlySupporterWindow,openEarlySupporterCampaign,grantPilotBadge,readPublicSpecialBadges,
  earnedEngagementBadges,awardEngagementBadges,readSpecialBadgeProgress,readNaturalSpecialBadges,resolveSpecialBadges};
