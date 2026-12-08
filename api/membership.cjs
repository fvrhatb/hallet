const {DateTime} = require('luxon');
const {fail, salonSlug, transaction} = require('./common.cjs');
const {plans} = require('../public/landing/plans.js');
const milestones = require('../public/booking/membership-levels.js');
const ageLevels = require('../public/booking/account-age-levels.js');
const {readSpecialBadgeProgress}=require('./special-badges.cjs');
const {tenureCode,readBadgeOverrides}=require('./badge-overrides.cjs');

const day = value => DateTime.fromISO(value, {zone:'UTC'});
const dateInZone = (date,zone) => DateTime.fromJSDate(date,{zone}).toISODate();
const daysBetween = (from, to) => Math.round(day(to).diff(day(from), 'days').days);
const validPeriod = value => value === 'monthly' || value === 'yearly';
const planName = code => Object.hasOwn(plans,code)?plans[code].name:code;
const periodStatus = ({startsOn,endsOn},today) => today<startsOn?'scheduled':today<endsOn?'active':'ended';
const badgeAnniversary = (joined, months) => joined.plus({months}).toISODate();
const honoraryBadge = (badge,reason) => ({...badge,title:'Onursal Hallet üyesi',description:reason,honorary:true});
const manualBadgeReason='Hallet tarafından onursal olarak verilen kıdem rozeti.';

function tenureBadges(joined,today,{grantedMonths,grantReason,badgeOverrides=[]}){
  const overrides=new Map(badgeOverrides.map(row=>[row.code,row.state]));
  const legacyGrant=Number(grantedMonths);
  const highestGrant=milestones.findLast(({months})=>{
    const state=overrides.get(tenureCode(months));
    return state!=='revoked' && (months===legacyGrant || state==='granted');
  });
  return milestones.map(badge=>{
    const on=badgeAnniversary(joined,badge.months),state=overrides.get(tenureCode(badge.months));
    if(state==='revoked')return {...badge,on,earned:false,revoked:true,daysUntil:0};
    if(today>=on)return {...badge,on,earned:true,daysUntil:0};
    const legacy=badge.months===legacyGrant;
    if(legacy || state==='granted')return {...honoraryBadge(badge,legacy?grantReason:manualBadgeReason),on,earned:true,daysUntil:0};
    if(badge.months<highestGrant?.months){
      return {...badge,title:'Üst rozetle açıldı',description:highestGrant.name+' rozetiyle birlikte açıldı.',
        unlockedBy:highestGrant.months,on,earned:true,daysUntil:0};
    }
    return {...badge,on,earned:false,daysUntil:Math.max(0,daysBetween(today,on))};
  });
}

function publicMembershipBadge({createdAt,zone,...grants}, now = new Date()) {
  return publicMembershipOverview({createdAt,zone,...grants},now).membershipBadge;
}

function publicMembershipOverview({createdAt,zone,...grants}, now = new Date()) {
  const empty={membershipBadge:null,earnedTenureMonths:[],tenureUnlockedBy:{},tenureProgress:null,accountAge:null};
  if (!(createdAt instanceof Date)) return empty;
  const joined = DateTime.fromJSDate(createdAt,{zone});
  const today = DateTime.fromJSDate(now,{zone}).toISODate();
  if (!joined.isValid || !today) return empty;
  const badges=tenureBadges(joined,today,grants);
  const earned=badges.filter(badge=>badge.earned);
  const featured=earned.at(-1);
  let membershipBadge=null;
  if(featured){
    const {on,daysUntil,earned:visible,...details}=featured;
    membershipBadge=details;
  }
  const joinedOn=joined.toISODate();
  const months=completedMonths(day(joinedOn),day(today));
  const years=Math.floor(months/12);
  const days=daysBetween(badgeAnniversary(joined,months),today);
  const daysUntilNext=years<ageLevels.at(-1).years?daysBetween(today,badgeAnniversary(joined,(years+1)*12)):null;
  const tenureUnlockedBy=Object.fromEntries(earned.filter(badge=>badge.unlockedBy).map(badge=>[badge.months,badge.unlockedBy]));
  return {membershipBadge,earnedTenureMonths:earned.map(badge=>badge.months),tenureUnlockedBy,tenureProgress:nextTenureProgress(badges,joinedOn,today),
    accountAge:today>=joinedOn?{years,months:months%12,days,daysUntilNext}:null};
}

function completedMonths(joined,date){
  const estimated=(date.year-joined.year)*12+date.month-joined.month;
  return Math.max(0,estimated-Number(joined.plus({months:estimated})>date));
}

function nextTenureProgress(badges,joinedOn,today){
  const nextIndex=badges.findIndex(badge=>!badge.earned&&!badge.revoked);
  if(nextIndex<0)return null;
  const next=badges[nextIndex];
  const previousOn=badges.slice(0,nextIndex).findLast(badge=>!badge.revoked)?.on||joinedOn;
  return {nextMonths:next.months,daysUntil:next.daysUntil,elapsedDays:Math.max(0,daysBetween(previousOn,today)),
    totalDays:daysBetween(previousOn,next.on)};
}

function periodEnd(start, period) {
  if (typeof start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !day(start).isValid ||
      Number(start.slice(0,4)) < 1000 || !validPeriod(period)) fail(400,'Geçerli başlangıç tarihi ve dönem gerekli.');
  const end = day(start).plus({months:period === 'yearly' ? 12 : 1}).toISODate();
  if (end.length !== 10) fail(400,'Dönem bitiş tarihi geçersiz.');
  return end;
}

function membershipSnapshot({joinedOn,today,selection=null,term=null,...grants}) {
  const joined = day(joinedOn), date = day(today);
  const months = completedMonths(joined,date);
  const days = Math.max(0, daysBetween(joined.plus({months}).toISODate(), today));
  const badges=tenureBadges(joined,today,grants);
  const next=nextTenureProgress(badges,joinedOn,today);
  const progress=next?{elapsedDays:next.elapsedDays,totalDays:next.totalDays}:null;
  const plan = term || selection;
  const selectedAmount = selection?.planCode === plan?.planCode && selection?.period === plan?.period
    ? selection?.amountMinor ?? null : null;
  return {
    joinedOn,months,days,
    plan:plan ? {name:planName(plan.planCode),period:plan.period,amountMinor:selectedAmount} : null,
    term:term ? {
      startsOn:term.startsOn,endsOn:term.endsOn,
      status:periodStatus(term,today),
      remainingDays:Math.max(0,daysBetween(today,term.endsOn))
    } : null,
    badges,progress
  };
}

async function readMembership(conn, businessId, now = new Date(), {summaryOnly=false}={}) {
  const [record] = await conn.query(`SELECT b.created_at createdAt,b.time_zone zone,
      p.plan_code planCode,p.billing_period period,p.amount_minor amountMinor,
      g.badge_months grantedMonths,g.reason grantReason
    FROM businesses b LEFT JOIN business_plan_selections p ON p.business_id=b.id
    LEFT JOIN business_badge_grants g ON g.business_id=b.id WHERE b.id=?`,[businessId]);
  if (!record) fail(404,'İşletme bulunamadı.');
  const {createdAt,zone,planCode,period,amountMinor,grantedMonths,grantReason} = record;
  const today = dateInZone(now,zone);
  const joinedOn = dateInZone(createdAt,zone);
  const [term] = await conn.query(`SELECT plan_code planCode,billing_period period,
      DATE_FORMAT(starts_on,'%Y-%m-%d') startsOn,DATE_FORMAT(ends_on,'%Y-%m-%d') endsOn
    FROM business_subscription_periods WHERE business_id=?
    ORDER BY CASE WHEN starts_on<=? AND ends_on>? THEN 0 WHEN starts_on>? THEN 1 ELSE 2 END,
      CASE WHEN starts_on>? THEN starts_on END ASC,ends_on DESC LIMIT 1`,
    [businessId,today,today,today,today]);
  const selection=planCode?{planCode,period,amountMinor}:null;
  if(summaryOnly){
    const {plan,term:currentTerm}=membershipSnapshot({joinedOn,today,selection,term});
    return {plan,term:currentTerm};
  }
  const badgeOverrides=await readBadgeOverrides(conn,[businessId]);
  return {businessId:String(businessId),...membershipSnapshot({joinedOn,today,selection,term,grantedMonths,grantReason,badgeOverrides}),
    specialBadges:await readSpecialBadgeProgress(conn,businessId,badgeOverrides)};
}

async function readSubscriptionPeriods(conn,businessId,zone,now = new Date()) {
  const today=dateInZone(now,zone);
  const rows=await conn.query(`SELECT plan_code planCode,billing_period period,
      DATE_FORMAT(starts_on,'%Y-%m-%d') startsOn,DATE_FORMAT(ends_on,'%Y-%m-%d') endsOn
    FROM business_subscription_periods WHERE business_id=? ORDER BY starts_on DESC LIMIT 30`,[businessId]);
  return rows.map(({planCode,...term})=>({planName:planName(planCode),...term,status:periodStatus(term,today)}));
}

function validatedPeriod({planCode,period,startsOn}) {
  if (typeof planCode !== 'string' || !Object.hasOwn(plans,planCode)) fail(400,'Geçerli paket gerekli.');
  return {planCode,period,startsOn,endsOn:periodEnd(startsOn,period)};
}

// The caller must hold the business row lock until the period is committed.
async function insertBusinessPeriod(conn,businessId,{planCode,period,startsOn,endsOn}) {
  const [overlap] = await conn.query(`SELECT plan_code planCode,billing_period period,
      DATE_FORMAT(starts_on,'%Y-%m-%d') startsOn,DATE_FORMAT(ends_on,'%Y-%m-%d') endsOn
    FROM business_subscription_periods WHERE business_id=? AND starts_on<? AND ends_on>? LIMIT 1`,[businessId,endsOn,startsOn]);
  if (overlap) {
    if (overlap.planCode===planCode && overlap.period===period && overlap.startsOn===startsOn && overlap.endsOn===endsOn) {
      return {startsOn,endsOn,changed:false};
    }
    fail(409,'Bu tarihlerde kayıtlı bir abonelik dönemi var.');
  }
  await conn.query(`INSERT INTO business_subscription_periods(business_id,plan_code,billing_period,starts_on,ends_on)
    VALUES (?,?,?,?,?)`,[businessId,planCode,period,startsOn,endsOn]);
  return {startsOn,endsOn,changed:true};
}

function recordBusinessPeriod(conn,businessId,input) {
  return insertBusinessPeriod(conn,businessId,validatedPeriod(input));
}

async function recordPeriod(conn, {slug,...input}) {
  salonSlug(slug);
  const period=validatedPeriod(input);
  return transaction(conn,async()=>{
    const [business] = await conn.query('SELECT id FROM businesses WHERE slug=? FOR UPDATE',[slug]);
    if (!business) fail(404,'İşletme bulunamadı.');
    const {startsOn,endsOn}=await insertBusinessPeriod(conn,business.id,period);
    return {startsOn,endsOn};
  });
}

module.exports = {membershipSnapshot,periodEnd,readMembership,readSubscriptionPeriods,recordPeriod,recordBusinessPeriod,publicMembershipBadge,
  publicMembershipOverview,tenureBadges};
