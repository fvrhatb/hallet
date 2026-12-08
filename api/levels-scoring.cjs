const {fail,id}=require('./common.cjs');
const {DateTime}=require('luxon');

const compareName=new Intl.Collator('tr',{sensitivity:'base'}).compare;
const dateBatchSize=200;
const dayError='İşletmenin saat diliminde aktif günler hesaplanamadı.';
// Older MariaDB versions skip CONVERT_TZ outside the range of TIMESTAMP.
const localDaySql=`CASE WHEN a.starts_at_utc>='1971-01-01' AND a.starts_at_utc<'2038-01-01'
  THEN DATE(CONVERT_TZ(a.starts_at_utc,'+00:00',?)) END`;
const staffAssignmentSql=`EXISTS (SELECT 1 FROM appointment_item_resources ar
  WHERE ar.business_id=a.business_id AND ar.branch_id=a.branch_id AND ar.appointment_id=a.id AND ar.resource_id=?)`;

function scoreLevels(metrics,rules){
  const completedAppointments=Number(metrics.completedAppointments);
  const activeDays=Number(metrics.activeDays);
  const adjustmentPoints=Number(metrics.adjustmentPoints);
  const points=Math.max(0,completedAppointments*rules.appointmentPoints+activeDays*rules.activeDayPoints+adjustmentPoints);
  const index=rules.thresholds.findLastIndex(threshold=>threshold.points<=points);
  const threshold=rules.thresholds[index];
  const level={number:index+1,name:threshold.name,minimumPoints:threshold.points,
    nextPoints:rules.thresholds[index+1]?.points??null};
  return {completedAppointments,activeDays,adjustmentPoints,points,level};
}

async function countDaysWithIntl(conn,businessId,zone,staffId=null){
  if(!DateTime.fromMillis(0,{zone}).isValid)fail(503,dayError);
  const days=new Map([[null,new Set()]]);
  const scoped=staffId!==null;
  const calendarRows=scoped?'SELECT appointmentId,startsAt,NULL staffId FROM visits ORDER BY appointmentId':
    `SELECT v.appointmentId,v.startsAt,r.id staffId FROM visits v
    LEFT JOIN appointment_item_resources ar
      ON ar.business_id=v.businessId AND ar.branch_id=v.branchId AND ar.appointment_id=v.appointmentId
    LEFT JOIN resources r ON r.business_id=v.businessId AND r.id=ar.resource_id AND r.kind='staff'
    GROUP BY v.appointmentId,v.startsAt,r.id ORDER BY v.appointmentId`;
  let cursor=0n;
  for(;;){
    const rows=await conn.query(`WITH visits AS (
      SELECT a.id appointmentId,a.business_id businessId,a.branch_id branchId,
        DATE_FORMAT(a.starts_at_utc,'%Y-%m-%dT%H:%i:%s.%fZ') startsAt
      FROM appointments a WHERE a.business_id=? AND a.id>? AND a.status='completed'
      ${scoped?'AND '+staffAssignmentSql:''}
      ORDER BY a.id LIMIT ${dateBatchSize}
    )
    ${calendarRows}`,[businessId,cursor,...(scoped?[staffId]:[])]);
    let previousAppointment,day;
    for(const row of rows){
      const staffId=row.staffId==null?null:String(row.staffId);
      if(previousAppointment!==row.appointmentId){
        const local=DateTime.fromISO(row.startsAt,{zone});
        if(!local.isValid)fail(503,dayError);
        day=local.toISODate();
        days.get(null).add(day);
        previousAppointment=row.appointmentId;
      }
      if(staffId!==null){
        if(!days.has(staffId))days.set(staffId,new Set());
        days.get(staffId).add(day);
      }
    }
    if(rows.length<dateBatchSize)return days;
    cursor=BigInt(rows.at(-1).appointmentId);
  }
}

async function readLevelScores(conn,business,config){
  const businessId=BigInt(id(business.id));
  const timeZone=business.timeZone==='UTC'?'+00:00':business.timeZone;
  const rows=await conn.query(`WITH completed AS (
    SELECT a.id appointmentId,a.business_id businessId,a.branch_id branchId,${localDaySql} localDay
    FROM appointments a WHERE a.business_id=? AND a.status='completed'
  ), staff_visits AS (
    SELECT ar.resource_id resourceId,COUNT(DISTINCT c.appointmentId) completedAppointments,
      COUNT(DISTINCT c.localDay) activeDays
    FROM completed c JOIN appointment_item_resources ar
      ON ar.business_id=c.businessId AND ar.branch_id=c.branchId AND ar.appointment_id=c.appointmentId
    GROUP BY ar.resource_id
  ), adjustments AS (
    SELECT resource_id resourceId,SUM(points_delta) adjustmentPoints
    FROM level_point_adjustments WHERE business_id=? GROUP BY resource_id
  )
  SELECT 0 isStaff,NULL resourceId,NULL name,NULL active,
    COUNT(*) completedAppointments,COUNT(DISTINCT localDay) activeDays,
    COALESCE((SELECT adjustmentPoints FROM adjustments WHERE resourceId IS NULL),0) adjustmentPoints,
    COUNT(*)-COUNT(localDay) invalidDays
  FROM completed
  UNION ALL
  SELECT 1,r.id,r.name,r.is_active,COALESCE(v.completedAppointments,0),COALESCE(v.activeDays,0),
    COALESCE(adj.adjustmentPoints,0),0
  FROM resources r LEFT JOIN staff_visits v ON v.resourceId=r.id
  LEFT JOIN adjustments adj ON adj.resourceId=r.id
  WHERE r.business_id=? AND r.kind='staff'
    AND (r.is_active=1 OR v.resourceId IS NOT NULL OR adj.resourceId IS NOT NULL)`,[timeZone,businessId,businessId,businessId]);

  const totals=rows.find(row=>Number(row.isStaff)===0);
  const recoveredDays=Number(totals.invalidDays)>0?await countDaysWithIntl(conn,businessId,business.timeZone):null;
  const metrics=(row,key)=>recoveredDays?{...row,activeDays:recoveredDays.get(key)?.size??0}:row;
  const staff=rows.filter(row=>Number(row.isStaff)===1).map(row=>({id:String(row.resourceId),name:row.name,
    active:Number(row.active)===1,...scoreLevels(metrics(row,String(row.resourceId)),config.staff)}));
  staff.sort((a,b)=>b.points-a.points||b.completedAppointments-a.completedAppointments||compareName(a.name,b.name)||
    (BigInt(a.id)<BigInt(b.id)?-1:1));
  return {business:{...business,...scoreLevels(metrics(totals,null),config.business)},staff};
}

async function readStaffLevelScore(conn,businessId,staffId,zone,rules){
  const [totals]=await conn.query(`WITH completed AS (
    SELECT ${localDaySql} localDay FROM appointments a
    WHERE a.business_id=? AND a.status='completed' AND ${staffAssignmentSql}
  )
  SELECT COUNT(*) completedAppointments,COUNT(DISTINCT localDay) activeDays,COUNT(*)-COUNT(localDay) invalidDays,
    COALESCE((SELECT SUM(points_delta) FROM level_point_adjustments WHERE business_id=? AND resource_id=?),0) adjustmentPoints
  FROM completed`,[zone==='UTC'?'+00:00':zone,businessId,staffId,businessId,staffId]);
  if(Number(totals.invalidDays)>0)totals.activeDays=(await countDaysWithIntl(conn,businessId,zone,staffId)).get(null).size;
  return scoreLevels(totals,rules);
}

module.exports={scoreLevels,readLevelScores,readStaffLevelScore};
