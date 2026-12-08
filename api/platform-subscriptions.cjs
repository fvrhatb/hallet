const {createHash}=require('node:crypto');
const {DateTime}=require('luxon');
const {fail,id}=require('./common.cjs');
const {recordBusinessPeriod}=require('./membership.cjs');
const {withPlatformBusinessChange}=require('./platform-business-detail.cjs');
const {plans}=require('../public/landing/plans.js');

const pageSize=30;
const defaultDueDays=14;
const statuses=['active','scheduled','ended','none'];
const validDate=value=>typeof value==='string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) && DateTime.fromISO(value,{zone:'UTC'}).isValid;

function platformDate(now=DateTime.now()) {
  return now.setZone('Europe/Istanbul').startOf('day');
}

// The selected term is active when this condition is used.
function renewalDueCondition(cutoff) {
  return `t.ends_on<=${cutoff} AND NOT EXISTS (
    SELECT 1 FROM business_subscription_periods renewal
    WHERE renewal.business_id=t.business_id AND renewal.starts_on=t.ends_on)`;
}

function renewalStart(now,timeZone,latestEndsOn) {
  const today=now.setZone(timeZone).toISODate();
  return latestEndsOn && latestEndsOn>today?latestEndsOn:today;
}

function decodeCursor(value,scope,sortByEnd) {
  if(typeof value!=='string' || !/^[A-Za-z0-9_-]{1,160}$/.test(value))fail(400,'Geçersiz sayfa işareti.');
  let cursor;
  try{
    const data=Buffer.from(value,'base64url');
    if(data.toString('base64url')===value)cursor=JSON.parse(data.toString('utf8'));
  }catch{}
  if(!Array.isArray(cursor) || cursor.length!==3 || cursor[0]!==scope ||
      !(sortByEnd?validDate(cursor[1]):cursor[1]===null) || typeof cursor[2]!=='string')fail(400,'Geçersiz sayfa işareti.');
  return {endsOn:cursor[1],businessId:BigInt(id(cursor[2]))};
}

async function platformSubscriptions(conn,{status='all',days=String(defaultDueDays),q='',before}) {
  if(!['all','due',...statuses].includes(status))fail(400,'Geçerli abonelik durumu gerekli.');
  if(!['7','14','30'].includes(days))fail(400,'Yenileme aralığı 7, 14 veya 30 gün olmalıdır.');
  if(typeof q!=='string' || q.trim().length>100)fail(400,'Arama en fazla 100 karakter olabilir.');

  const now=DateTime.now(),today=platformDate(now),asOf=today.toISODate(),search=q.trim(),sortByEnd=status==='due';
  const scope=createHash('sha256').update(JSON.stringify([asOf,status,days,search])).digest('base64url');
  const filters=[],args=[asOf,today.plus({days:Number(days)}).toISODate()];
  if(sortByEnd)filters.push('isDue=1');
  else if(status!=='all'){filters.push('status=?');args.push(status);}
  if(search){filters.push('(LOCATE(?,name)>0 OR LOCATE(?,slug)>0)');args.push(search,search);}
  if(before!==undefined){
    const {endsOn,businessId}=decodeCursor(before,scope,sortByEnd);
    filters.push(sortByEnd?'(endsOn>? OR (endsOn=? AND id<?))':'id<?');
    args.push(...(sortByEnd?[endsOn,endsOn,businessId]:[businessId]));
  }
  const where=filters.length?' WHERE '+filters.join(' AND '):'';
  const order=sortByEnd?'endsOn ASC,id DESC':'id DESC';
  const rows=await conn.query(`WITH subscription_calendar AS (SELECT CAST(? AS DATE) asOf,CAST(? AS DATE) dueUntil),
    subscription_rows AS (
      SELECT b.id,b.slug,b.name,b.is_active businessActive,b.time_zone timeZone,
        COALESCE(t.plan_code,p.plan_code) planCode,COALESCE(t.billing_period,p.billing_period) period,
        COALESCE(l.plan_code,p.plan_code) renewalPlanCode,COALESCE(l.billing_period,p.billing_period) renewalPeriod,
        CASE WHEN t.id IS NULL THEN 'none' WHEN t.starts_on>c.asOf THEN 'scheduled'
          WHEN t.ends_on>c.asOf THEN 'active' ELSE 'ended' END status,
        DATE_FORMAT(t.starts_on,'%Y-%m-%d') startsOn,DATE_FORMAT(t.ends_on,'%Y-%m-%d') endsOn,
        DATEDIFF(t.ends_on,c.asOf) remainingDays,DATE_FORMAT(l.ends_on,'%Y-%m-%d') latestEndsOn,
        DATE_FORMAT(n.starts_on,'%Y-%m-%d') nextStartsOn,DATE_FORMAT(n.ends_on,'%Y-%m-%d') nextEndsOn,
        CASE WHEN t.starts_on<=c.asOf AND t.ends_on>c.asOf AND ${renewalDueCondition('c.dueUntil')}
          THEN 1 ELSE 0 END isDue
      FROM subscription_calendar c CROSS JOIN businesses b
      LEFT JOIN business_plan_selections p ON p.business_id=b.id
      LEFT JOIN business_subscription_periods t ON t.id=(SELECT s.id FROM business_subscription_periods s WHERE s.business_id=b.id
        ORDER BY CASE WHEN s.starts_on<=c.asOf AND s.ends_on>c.asOf THEN 0 WHEN s.starts_on>c.asOf THEN 1 ELSE 2 END,
          CASE WHEN s.starts_on>c.asOf THEN s.starts_on END ASC,s.ends_on DESC,s.id DESC LIMIT 1)
      LEFT JOIN business_subscription_periods l ON l.id=(SELECT s.id FROM business_subscription_periods s WHERE s.business_id=b.id
        ORDER BY s.starts_on DESC LIMIT 1)
      LEFT JOIN business_subscription_periods n ON n.id=(SELECT s.id FROM business_subscription_periods s
        WHERE s.business_id=b.id AND s.starts_on>t.starts_on ORDER BY s.starts_on LIMIT 1)
    ), subscription_summary AS (
      SELECT COUNT(*) total,COALESCE(SUM(status='active'),0) active,COALESCE(SUM(isDue),0) due,
        COALESCE(SUM(status='scheduled'),0) scheduled,COALESCE(SUM(status='ended'),0) ended,COALESCE(SUM(status='none'),0) none
      FROM subscription_rows
    ), subscription_page AS (
      SELECT * FROM subscription_rows${where} ORDER BY ${order} LIMIT ${pageSize+1}
    )
    SELECT p.*,s.* FROM subscription_summary s LEFT JOIN subscription_page p ON 1=1 ORDER BY ${order}`,args);
  const summary=Object.fromEntries(['total','active','due','scheduled','ended','none'].map(key=>[key,Number(rows[0][key])]));
  const subscriptions=rows.slice(0,pageSize).filter(row=>row.id!==null).map(row=>{
    const renewalPlan=Object.hasOwn(plans,row.renewalPlanCode)?plans[row.renewalPlanCode]:null;
    return {
      id:String(row.id),slug:row.slug,name:row.name,businessActive:Number(row.businessActive)===1,
      planCode:row.planCode,planName:Object.hasOwn(plans,row.planCode)?plans[row.planCode].name:row.planCode,
      period:row.period,status:row.status,startsOn:row.startsOn,endsOn:row.endsOn,
      remainingDays:row.remainingDays===null?null:Math.max(0,Number(row.remainingDays)),latestEndsOn:row.latestEndsOn,
      renewalPlanCode:renewalPlan?row.renewalPlanCode:null,renewalPlanName:renewalPlan?.name??null,
      renewalPeriod:renewalPlan?row.renewalPeriod:null,
      renewalStartsOn:renewalStart(now,row.timeZone,row.latestEndsOn),nextStartsOn:row.nextStartsOn,nextEndsOn:row.nextEndsOn
    };
  });
  const last=subscriptions.at(-1);
  const nextCursor=rows.length>pageSize?Buffer.from(JSON.stringify([scope,sortByEnd?last.endsOn:null,last.id])).toString('base64url'):null;
  return {asOf,summary,subscriptions,nextCursor};
}

async function renewPlatformSubscription(conn,{businessId,period,expectedLatestEndsOn},actorEmail) {
  if(!['monthly','yearly'].includes(period))fail(400,'Geçerli abonelik dönemi gerekli.');
  if(expectedLatestEndsOn!==null && !validDate(expectedLatestEndsOn))fail(400,'Son abonelik bitiş tarihi geçersiz.');
  return withPlatformBusinessChange(conn,businessId,'subscription',actorEmail,async (scopedId,{timeZone})=>{
    const [latest]=await conn.query(`SELECT plan_code planCode,DATE_FORMAT(ends_on,'%Y-%m-%d') endsOn
      FROM business_subscription_periods WHERE business_id=? ORDER BY starts_on DESC LIMIT 1 FOR UPDATE`,[scopedId]);
    const latestEndsOn=latest?.endsOn??null;
    if(latestEndsOn!==expectedLatestEndsOn)fail(409,'Son abonelik dönemi değişti. Listeyi yenileyip tekrar deneyin.');

    const [selection]=latest?[]:await conn.query('SELECT plan_code planCode FROM business_plan_selections WHERE business_id=? FOR UPDATE',[scopedId]);
    const planCode=latest?.planCode??selection?.planCode;
    if(!Object.hasOwn(plans,planCode))fail(400,'Yenilemek için önce işletme detayından bir abonelik paketiyle dönem kaydedin.');
    return recordBusinessPeriod(conn,scopedId,{planCode,period,startsOn:renewalStart(DateTime.now(),timeZone,latestEndsOn)});
  });
}

module.exports={platformDate,defaultDueDays,renewalDueCondition,platformSubscriptions,renewPlatformSubscription};
