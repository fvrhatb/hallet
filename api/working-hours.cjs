const {DateTime}=require('luxon');

function startOfLocalDay(date) {
  // An offset change at midnight can produce two starts for the same local date.
  return DateTime.min(...date.startOf('day').getPossibleOffsets());
}

function nextLocalDay(date) {
  return startOfLocalDay(date.plus({days:1}));
}

function mergeIntervals(ranges) {
  const result=[];
  for(const [start,end] of ranges.sort((left,right)=>left[0]-right[0])) {
    const last=result.at(-1);
    if(last && start<=last[1])last[1]=Math.max(last[1],end);
    else result.push([start,end]);
  }
  return result;
}

function readWeeklyWorkHours(conn,scope) {
  return conn.query(`SELECT NULL rid,weekday,start_minute,end_minute FROM branch_weekly_hours WHERE business_id=? AND branch_id=?
    UNION ALL SELECT resource_id,weekday,start_minute,end_minute FROM resource_weekly_hours WHERE business_id=? AND branch_id=?`,[...scope,...scope]);
}

async function readWorkHours(conn,scope,bounds) {
  const weekly=await readWeeklyWorkHours(conn,scope);
  const overrides=await conn.query(`SELECT NULL rid,DATE_FORMAT(d.local_date,'%Y-%m-%d') day_key,h.start_minute,h.end_minute,0 day_off
    FROM branch_date_overrides d LEFT JOIN branch_override_hours h USING(business_id,branch_id,local_date)
    WHERE d.business_id=? AND d.branch_id=? AND d.local_date BETWEEN ? AND ?
    UNION ALL SELECT d.resource_id,DATE_FORMAT(d.local_date,'%Y-%m-%d'),h.start_minute,h.end_minute,h.start_minute IS NULL
    FROM resource_date_overrides d LEFT JOIN resource_override_hours h USING(business_id,branch_id,resource_id,local_date)
    WHERE d.business_id=? AND d.branch_id=? AND d.local_date BETWEEN ? AND ?
    AND NOT EXISTS (SELECT 1 FROM resource_days_off x WHERE x.business_id=d.business_id AND x.branch_id=d.branch_id
      AND x.resource_id=d.resource_id AND x.local_date=d.local_date)
    UNION ALL SELECT resource_id,DATE_FORMAT(local_date,'%Y-%m-%d'),NULL,NULL,1 FROM resource_days_off
    WHERE business_id=? AND branch_id=? AND local_date BETWEEN ? AND ?`,[...scope,...bounds,...scope,...bounds,...scope,...bounds]);
  return {weekly,overrides};
}

function workHoursFor({weekly,overrides},resourceId,date) {
  const matching=row=>String(row.rid)===String(resourceId);
  const special=overrides.filter(row=>matching(row) && row.day_key===date.toISODate());
  const rows=special.length ? special : weekly.filter(row=>matching(row) && row.weekday===date.weekday-1);
  const boundary=minute=>minute===1440 ? nextLocalDay(date) : date.set({hour:Math.floor(minute/60),minute:minute%60});
  return {
    dayOff:special.some(row=>Boolean(row.day_off)),
    intervals:rows.filter(row=>row.start_minute!==null).map(row=>[+boundary(row.start_minute),+boundary(row.end_minute)])
  };
}

module.exports={startOfLocalDay,nextLocalDay,readWorkHours,readWeeklyWorkHours,mergeIntervals,workHoursFor};
