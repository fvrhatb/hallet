const {DateTime}=require('luxon');
const {fail,id}=require('./common.cjs');

const timeZone='Europe/Istanbul';
const firstSqlTimestamp='1000-01-01 00:00:00.000';
const statuses=['all','completed','cancelled','no_show'];
const counts=['total','completed','cancelled','no_show','other'];
const countColumns=counts.join(',');
const sumColumns=counts.map(key=>`SUM(${key}) ${key}`).join(',');
const rankedColumns=counts.map(key=>`t.${key}`).join(',');
const businessSummary=({id,name,slug})=>({id:String(id),name,slug});
const countSummary=(row={})=>Object.fromEntries(counts.map(key=>[key,Number(row[key]??0)]));
const utcTimestamp=date=>date.toJSDate().toISOString().slice(0,-1).replace('T',' ');

function trafficDate(value) {
  if(!/^[1-9]\d{3}-\d\d-\d\d$/.test(value))fail(400,'Geçerli bir randevu tarihi seçin.');
  const date=DateTime.fromISO(value,{zone:timeZone});
  if(date.toISODate()!==value)fail(400,'Geçerli bir randevu tarihi seçin.');
  return date.startOf('day');
}

function trafficCalendar(from,to) {
  if((from===undefined)!==(to===undefined))fail(400,'Başlangıç ve bitiş tarihlerini birlikte seçin.');
  const last=to===undefined?DateTime.now().setZone(timeZone).startOf('day'):trafficDate(to);
  const first=from===undefined?last.minus({days:29}).startOf('day'):trafficDate(from);
  const days=DateTime.utc(last.year,last.month,last.day).diff(DateTime.utc(first.year,first.month,first.day),'days').days+1;
  if(days<1 || days>366)fail(400,'Tarih aralığı 1 ile 366 gün arasında olmalıdır.');

  const groupBy=days<=45?'day':days<=180?'week':'month';
  const until=last.plus({days:1}).startOf('day');
  const buckets=[];
  for(let at=first;at<until;){
    const boundary=at.startOf(groupBy).plus({[groupBy]:1}).startOf('day');
    const end=DateTime.min(boundary,until);
    buckets.push({from:at.toISODate(),to:end.minus({days:1}).toISODate(),untilUtc:utcTimestamp(end)});
    at=end;
  }
  // The first local day supported by DATETIME can start in the previous UTC year.
  const firstUtc=utcTimestamp(first);
  const sinceUtc=firstUtc<firstSqlTimestamp?firstSqlTimestamp:firstUtc;
  return {range:{from:first.toISODate(),to:last.toISODate(),timeZone,groupBy},buckets,sinceUtc};
}

async function platformAppointmentTraffic(conn,{from,to,businessId,status='all'}) {
  if(!statuses.includes(status))fail(400,'Geçerli bir randevu durumu seçin.');
  const scope=businessId===undefined?null:BigInt(id(businessId));
  const {range,buckets,sinceUtc}=trafficCalendar(from,to);
  const selectedCount=status==='all'?'total':status;
  const boundaries=buckets.slice(0,-1).map(bucket=>bucket.untilUtc);
  // Precompute UTC cutoffs with Luxon so historical Istanbul offsets do not depend on SQL time zone tables.
  const bucketIndex=boundaries.length===0?'0':`CASE ${boundaries.map((_,index)=>
    `WHEN a.starts_at_utc<CAST(? AS DATETIME(6)) THEN ${index}`).join(' ')} ELSE ${boundaries.length} END`;
  const selectedBusiness=scope===null?'':`UNION ALL
    SELECT 'selection',NULL,id,name,slug,NULL,NULL,NULL,NULL,NULL,NULL,NULL FROM businesses WHERE id=?`;
  const args=[...boundaries,sinceUtc,buckets.at(-1).untilUtc,...(scope===null?[]:[scope,scope])];
  const rows=await conn.query(`WITH traffic_counts AS (
      SELECT br.business_id,${bucketIndex} bucket,COUNT(*) total,
        COUNT(CASE WHEN a.status='completed' THEN 1 END) completed,
        COUNT(CASE WHEN a.status='cancelled' THEN 1 END) cancelled,
        COUNT(CASE WHEN a.status='no_show' THEN 1 END) no_show,
        COUNT(CASE WHEN a.status IN ('pending','confirmed') THEN 1 END) other
      FROM branches br STRAIGHT_JOIN appointments a FORCE INDEX (ix_appointments_calendar)
        ON a.business_id=br.business_id AND a.branch_id=br.id
      WHERE a.starts_at_utc>=CAST(? AS DATETIME(6)) AND a.starts_at_utc<CAST(? AS DATETIME(6))${scope===null?'':' AND br.business_id=?'}
      GROUP BY br.business_id,bucket
    ), traffic_businesses AS (
      SELECT business_id,${sumColumns} FROM traffic_counts GROUP BY business_id
      HAVING ${selectedCount}>0
    ), traffic_ranked AS (
      SELECT 'business' kind,NULL bucket,b.id,b.name,b.slug,${rankedColumns},
        COUNT(*) OVER() businessCount,t.${selectedCount} filtered
      FROM traffic_businesses t JOIN businesses b ON b.id=t.business_id
      ORDER BY filtered DESC,b.id DESC LIMIT 12
    )
    SELECT 'point' kind,bucket,NULL id,NULL name,NULL slug,${sumColumns},NULL businessCount,NULL filtered
      FROM traffic_counts GROUP BY bucket
    UNION ALL SELECT kind,bucket,id,name,slug,${countColumns},businessCount,filtered FROM traffic_ranked
    ${selectedBusiness}
    ORDER BY filtered DESC,id DESC`,args);

  const selected=rows.find(row=>row.kind==='selection');
  if(scope!==null && !selected)fail(404,'İşletme bulunamadı.');
  const pointRows=new Map(rows.filter(row=>row.kind==='point').map(row=>[Number(row.bucket),row]));
  const points=buckets.map(({from,to},index)=>({from,to,...countSummary(pointRows.get(index))}));
  const totals=countSummary();
  for(const point of points)for(const key of counts)totals[key]+=point[key];
  const ranking=rows.filter(row=>row.kind==='business');
  return {range,status,business:selected?businessSummary(selected):null,totals:{...totals,filtered:totals[selectedCount]},points,
    businesses:ranking.map(row=>({...businessSummary(row),...countSummary(row)})),businessCount:Number(ranking[0]?.businessCount??0)};
}

module.exports={platformAppointmentTraffic};
