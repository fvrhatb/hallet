const {DateTime}=require('luxon');
const {fail}=require('./common.cjs');
const {readFinanceReport}=require('./finance.cjs');

function reportRange(period, anchor, zone, now=new Date()) {
  if(!['day','week','month','year','last12'].includes(period))fail(400,'Geçerli bir rapor dönemi seçin.');
  if(anchor!==undefined && (typeof anchor!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(anchor) || Number(anchor.slice(0,4))<1001 || Number(anchor.slice(0,4))>9998)){
    fail(400,'Geçerli bir rapor tarihi seçin.');
  }
  const date=anchor===undefined?DateTime.fromJSDate(now,{zone}):DateTime.fromISO(anchor,{zone});
  if(!date.isValid || (anchor!==undefined && date.toISODate()!==anchor))fail(400,'Geçerli bir rapor tarihi seçin.');
  const rolling=period==='last12';
  const start=rolling?date.startOf('month').minus({months:11}):date.startOf(period);
  const end=rolling?date.startOf('month').plus({months:1}):start.plus({[period]:1});
  const step=period==='day'?{hours:1}:period==='year'||rolling?{months:1}:{days:1};
  const format=period==='day'?'HH:mm':period==='year'||rolling?'LLL':'d LLL';
  const buckets=[];
  for(let at=start;at<end;at=at.plus(step)) {
    const next=at.plus(step);
    buckets.push({label:at.setLocale('tr').toFormat(format),start:at.toJSDate(),end:new Date(Math.min(+next,+end))});
  }
  return {period,anchor:date.toISODate(),zone,start:start.toISO(),end:end.toISO(),
    first:start.toISODate(),last:end.minus({days:1}).toISODate(),buckets};
}

const statuses=['pending','confirmed','completed','cancelled','no_show'];
const sources=['web','phone','whatsapp','walk_in'];
const startFilter='a.business_id=? AND a.starts_at_utc>=? AND a.starts_at_utc<?';
// Bind UTC DATETIME text so CAST and comparisons stay independent of the Node host time zone.
const utcTimestamp=value=>value.toISOString().slice(0,-1).replace('T',' ');

async function readOwnerReport(conn,businessId,input,branchId,now,{includeFinance=true,limitRetentionToBranch=false}={}) {
  const [business]=await conn.query(`SELECT b.name, COALESCE(br.time_zone,b.time_zone) zone, br.name branchName
    FROM businesses b LEFT JOIN branches br ON br.business_id=b.id AND br.id=? WHERE b.id=?`,[branchId??null,businessId]);
  if(!business)fail(404,'İşletme bulunamadı.');
  const {buckets,...range}=reportRange(input.period??'last12',input.date,business.zone,now);
  const start=buckets[0].start,end=buckets.at(-1).end;
  const scope=branchId===undefined?'':' AND a.branch_id=?';
  const filter=startFilter+scope;
  const values=[businessId,utcTimestamp(start),utcTimestamp(end),...(branchId===undefined?[]:[branchId])];
  const bars=buckets.map((_,index)=>'SELECT '+index+' idx,CAST(? AS DATETIME(6)) from_utc,CAST(? AS DATETIME(6)) to_utc').join(' UNION ALL ');
  const created=await conn.query(`SELECT period.idx,COUNT(a.id) total,SUM(a.source='web') web
    FROM (${bars}) period LEFT JOIN appointments a ON a.business_id=?
      AND a.created_at_utc>=period.from_utc AND a.created_at_utc<period.to_utc${scope}
    GROUP BY period.idx ORDER BY period.idx`,[...buckets.flatMap(bucket=>[utcTimestamp(bucket.start),utcTimestamp(bucket.end)]),businessId,...values.slice(3)]);
  const [webAudience]=await conn.query(`SELECT COUNT(DISTINCT a.customer_id) customers FROM appointments a
    WHERE a.business_id=? AND a.created_at_utc>=? AND a.created_at_utc<? AND a.source='web'${scope}`,values);
  const [visits]=await conn.query(`SELECT COUNT(*) total,COUNT(DISTINCT a.customer_id) customers,
    ${statuses.map(status=>`COUNT(CASE WHEN a.status='${status}' THEN 1 END) \`${status}\``).join(',')},
    ${sources.map(source=>`COUNT(CASE WHEN a.source='${source}' THEN 1 END) \`${source}\``).join(',')},
    COUNT(DISTINCT CASE WHEN a.status='cancelled' THEN a.customer_id END) cancelledCustomers,
    COUNT(DISTINCT CASE WHEN a.status='no_show' THEN a.customer_id END) noShowCustomers,
    COUNT(CASE WHEN a.status IN ('pending','confirmed') AND a.ends_at_utc<=UTC_TIMESTAMP(6) THEN 1 END) unmarked
    FROM appointments a WHERE ${filter}`,values);
  const retentionScope=limitRetentionToBranch?' AND past.branch_id=?':'';
  const [returning]=await conn.query(`SELECT COUNT(*) customers, COUNT(CASE WHEN EXISTS (
    SELECT 1 FROM appointments past WHERE past.business_id=?${retentionScope} AND past.customer_id=visits.customer_id
      AND past.status='completed' AND past.starts_at_utc<visits.latest
  ) THEN 1 END) repeatCustomers
    FROM (SELECT a.customer_id,MAX(a.starts_at_utc) latest FROM appointments a
          WHERE ${filter} AND a.status='completed' AND a.customer_id IS NOT NULL GROUP BY a.customer_id) visits`,
    [businessId,...(limitRetentionToBranch?[branchId]:[]),...values]);
  const priceFields=includeFinance?',i.currency_code currency,i.price_mode mode,i.price_amount price':'';
  const currency=includeFinance?',x.currency':'';
  const priceTotals=includeFinance?`,
      COUNT(CASE WHEN x.status='completed' AND x.mode='quote' THEN 1 END) unpriced,
      COUNT(CASE WHEN x.status='completed' AND x.mode='from' THEN 1 END) minimumPriced,
      SUM(CASE WHEN x.status='completed' THEN x.price END) amount`:'';
  const services=await conn.query(`WITH selections AS (
    SELECT a.id appointmentId,a.status,s.id serviceId,s.name${priceFields}
    FROM appointments a JOIN appointment_items i ON (i.business_id,i.branch_id,i.appointment_id)=(a.business_id,a.branch_id,a.id)
    JOIN offerings o ON (o.business_id,o.branch_id,o.id)=(i.business_id,i.branch_id,i.offering_id)
    JOIN services s ON (s.business_id,s.id)=(o.business_id,o.service_id) WHERE ${filter}
  ), totals AS (SELECT serviceId,COUNT(DISTINCT appointmentId) bookings FROM selections GROUP BY serviceId)
    SELECT x.serviceId,x.name${currency},t.bookings,
      COUNT(CASE WHEN x.status='completed' THEN 1 END) completed${priceTotals}
    FROM selections x JOIN totals t USING(serviceId)
    GROUP BY x.serviceId,x.name${currency},t.bookings ORDER BY t.bookings DESC,x.name${currency}`,values);
  const recent=await conn.query(`SELECT a.id,a.starts_at_utc startsAt,a.status,a.source,c.display_name customerName,br.name branchName,
    (SELECT GROUP_CONCAT(i.service_name ORDER BY i.position SEPARATOR ' · ')
     FROM appointment_items i WHERE (i.business_id,i.branch_id,i.appointment_id)=(a.business_id,a.branch_id,a.id)) services
    FROM appointments a LEFT JOIN customers c ON (c.business_id,c.id)=(a.business_id,a.customer_id)
    JOIN branches br ON (br.business_id,br.id)=(a.business_id,a.branch_id)
    WHERE ${filter} ORDER BY a.starts_at_utc DESC,a.id DESC LIMIT 20`,values);
  const split=keys=>Object.fromEntries(keys.map(key=>[key,Number(visits[key])]));
  const series=buckets.map((bucket,index)=>({label:bucket.label,total:Number(created[index].total),web:Number(created[index].web||0)}));
  const finance=includeFinance?{finance:await readFinanceReport(conn,businessId,branchId,range.first,range.last)}:{};
  return {range,...finance,
    businessName:business.name,branchName:business.branchName,series,
    created:series.reduce((sum,point)=>sum+point.total,0),
    webCreated:series.reduce((sum,point)=>sum+point.web,0),webCustomers:Number(webAudience.customers),
    scheduled:{total:Number(visits.total),customers:Number(visits.customers),statuses:split(statuses),sources:split(sources),
      cancelledCustomers:Number(visits.cancelledCustomers),noShowCustomers:Number(visits.noShowCustomers),unmarked:Number(visits.unmarked)},
    retention:{customers:Number(returning.customers),repeatCustomers:Number(returning.repeatCustomers)},
    services:services.map(({serviceId,bookings,completed,unpriced,minimumPriced,...row})=>({
      ...row,serviceId:String(serviceId),bookings:Number(bookings),completed:Number(completed),
      ...(includeFinance?{unpriced:Number(unpriced),minimumPriced:Number(minimumPriced)}:{})
    })),recent};
}

module.exports={reportRange,readOwnerReport};
