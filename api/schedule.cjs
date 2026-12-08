const {DateTime}=require('luxon');
const {fail,id,transaction}=require('./common.cjs');
const {authenticate}=require('./staff.cjs');
const {readProfile}=require('./profile.cjs');

function weeklyIntervals(value) {
  if(!Array.isArray(value)) fail(400,'Haftalık çalışma saatleri gerekli.');
  return sortedIntervals(value.map(interval=>{
    const hours=minuteInterval(interval,3);
    const {weekday}=interval;
    if(!Number.isInteger(weekday) || weekday<0 || weekday>6) fail(400,'Geçersiz çalışma aralığı.');
    return {weekday,...hours};
  }));
}

async function ownedBranch(conn,businessId,value) {
  const branchId=id(value);
  const [branch]=await conn.query('SELECT id FROM branches WHERE business_id=? AND id=?',[businessId,BigInt(branchId)]);
  if(!branch) fail(404,'Şube bulunamadı.');
  return branchId;
}

async function saveBranchHours(conn,businessId,input) {
  const branchId=BigInt(await ownedBranch(conn,businessId,input.branchId));
  const hours=weeklyIntervals(input.hours);
  await conn.query('DELETE FROM branch_weekly_hours WHERE business_id=? AND branch_id=?',[businessId,branchId]);
  if(hours.length) {
    await conn.query(`INSERT INTO branch_weekly_hours (business_id,branch_id,weekday,start_minute,end_minute)
      VALUES ${hours.map(()=>'(?,?,?,?,?)').join(',')}`,
      hours.flatMap(({weekday,startMinute,endMinute})=>[businessId,branchId,weekday,startMinute,endMinute]));
  }
  return {hours};
}

function minuteInterval(interval,fieldCount) {
  if(!interval || typeof interval!=='object' || Object.keys(interval).length!==fieldCount) fail(400,'Geçersiz çalışma aralığı.');
  const {startMinute,endMinute}=interval;
  if(![startMinute,endMinute].every(Number.isInteger) || startMinute<0 || endMinute>1440 ||
    startMinute>=endMinute) fail(400,'Geçersiz çalışma aralığı.');
  return {startMinute,endMinute};
}

function datedIntervals(value) {
  if(!Array.isArray(value) || !value.length) fail(400,'Tarihli vardiya için çalışma saatleri gerekli.');
  return sortedIntervals(value.map(interval=>minuteInterval(interval,2)));
}

function sortedIntervals(intervals) {
  intervals.sort((a,b)=>{
    if(a.weekday!==b.weekday) return a.weekday-b.weekday;
    return a.startMinute-b.startMinute;
  });
  for(let i=1;i<intervals.length;i++) {
    const previous=intervals[i-1],current=intervals[i];
    if(current.weekday===previous.weekday && current.startMinute<previous.endMinute) fail(400,'Çalışma saatleri çakışamaz.');
  }
  return intervals;
}

function calendarDate(value) {
  if(typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value<'1000-01-01' || !DateTime.fromISO(value,{zone:'UTC'}).isValid) fail(400,'Geçerli bir YYYY-AA-GG tarihi gerekli.');
  return value;
}

async function scheduleAssignments(conn,member) {
  const assignments=await conn.query(`SELECT br.id branchId,r.id resourceId,br.name branchName,
    r.name staffName,COALESCE(br.time_zone,b.time_zone) timeZone
    FROM resources r JOIN branch_resources a ON a.business_id=r.business_id AND a.resource_id=r.id
    JOIN branches br ON br.business_id=a.business_id AND br.id=a.branch_id
    JOIN businesses b ON b.id=br.business_id
    WHERE r.business_id=? AND r.membership_id=? AND r.kind='staff' AND r.is_active AND a.is_active AND br.is_active
    ORDER BY br.name,br.id,r.id`,[member.business_id,member.id]);
  const {image,imageKind}=await readProfile(conn,member.business_id,member.businessSlug);
  return {businessName:member.businessName,assignments,...(image?{image,imageKind}:{})};
}

function staffAssignmentScope(schedule,member,branchId,resourceId) {
  const assignment=schedule.assignments.find(row=>String(row.branchId)===branchId && String(row.resourceId)===resourceId);
  if(!assignment) fail(404,'Çalışma yeri bulunamadı.');
  return [member.business_id,assignment.branchId,assignment.resourceId];
}

async function scheduleDetails(conn,scope) {
  const hours=await conn.query(`SELECT weekday,start_minute startMinute,end_minute endMinute FROM resource_weekly_hours
    WHERE business_id=? AND branch_id=? AND resource_id=? ORDER BY weekday,start_minute`,scope);
  const dates=await conn.query(`SELECT DATE_FORMAT(local_date,'%Y-%m-%d') localDate
    FROM resource_days_off WHERE business_id=? AND branch_id=? AND resource_id=?
    UNION SELECT DATE_FORMAT(d.local_date,'%Y-%m-%d') FROM resource_date_overrides d
    LEFT JOIN resource_override_hours h USING(business_id,branch_id,resource_id,local_date)
    WHERE d.business_id=? AND d.branch_id=? AND d.resource_id=? AND h.start_minute IS NULL
    ORDER BY localDate`,[...scope,...scope]);
  const datedHours=await conn.query(`SELECT DATE_FORMAT(local_date,'%Y-%m-%d') localDate,
    start_minute startMinute,end_minute endMinute FROM resource_override_hours
    WHERE business_id=? AND branch_id=? AND resource_id=? ORDER BY local_date,start_minute`,scope);
  const byDate=new Map();
  for(const {localDate,startMinute,endMinute} of datedHours) {
    if(!byDate.has(localDate)) byDate.set(localDate,[]);
    byDate.get(localDate).push({startMinute,endMinute});
  }
  return {hours,daysOff:dates.map(row=>row.localDate),overrides:Array.from(byDate,([date,hours])=>({date,hours}))};
}

async function staffSchedule(conn,token,method,input,browser) {
  const member=await authenticate(conn,token,browser);
  if(method!=='GET') fail(403,'Çalışma saatlerini ve izinleri yönetici düzenleyebilir.');
  if(member.role!=='staff') fail(403,'Bu işlem çalışan oturumu gerektirir.');
  return transaction(conn,async()=>{
    const schedule=await scheduleAssignments(conn,member);
    if(input.branchId===undefined && input.resourceId===undefined) return schedule;
    const scope=staffAssignmentScope(schedule,member,id(input.branchId),id(input.resourceId));
    return {...schedule,...await scheduleDetails(conn,scope)};
  });
}

async function ownerAssignmentScope(conn,member,input) {
  const scope=[member.business_id,BigInt(id(input.branchId)),BigInt(id(input.resourceId))];
  const [assignment]=await conn.query(`SELECT r.id FROM resources r
    JOIN branch_resources a ON a.business_id=r.business_id AND a.resource_id=r.id
    JOIN branches br ON br.business_id=a.business_id AND br.id=a.branch_id
    WHERE r.business_id=? AND br.id=? AND r.id=? AND r.kind='staff' AND r.is_active AND a.is_active AND br.is_active`,scope);
  if(!assignment) fail(404,'Çalışma yeri bulunamadı.');
  return scope;
}

async function saveWeeklyHours(conn,scope,hours) {
  await conn.query('DELETE FROM resource_weekly_hours WHERE business_id=? AND branch_id=? AND resource_id=?',scope);
  if(hours.length) {
    await conn.query(`INSERT INTO resource_weekly_hours (business_id,branch_id,resource_id,weekday,start_minute,end_minute)
      VALUES ${hours.map(()=>'(?,?,?,?,?,?)').join(',')}`,
    hours.flatMap(({weekday,startMinute,endMinute})=>[...scope,weekday,startMinute,endMinute]));
  }
}

async function saveDatedHours(conn,scope,hours) {
  // Preserve legacy full-day closures before replacing their empty shift.
  await conn.query(`INSERT INTO resource_days_off (business_id,branch_id,resource_id,local_date)
    SELECT d.business_id,d.branch_id,d.resource_id,d.local_date FROM resource_date_overrides d
    LEFT JOIN resource_override_hours h USING(business_id,branch_id,resource_id,local_date)
    WHERE d.business_id=? AND d.branch_id=? AND d.resource_id=? AND d.local_date=? AND h.start_minute IS NULL
    ON DUPLICATE KEY UPDATE local_date=VALUES(local_date)`,scope);
  await conn.query(`INSERT INTO resource_date_overrides (business_id,branch_id,resource_id,local_date) VALUES (?,?,?,?)
    ON DUPLICATE KEY UPDATE local_date=VALUES(local_date)`,scope);
  await conn.query('DELETE FROM resource_override_hours WHERE business_id=? AND branch_id=? AND resource_id=? AND local_date=?',scope);
  await conn.query(`INSERT INTO resource_override_hours (business_id,branch_id,resource_id,local_date,start_minute,end_minute)
    VALUES ${hours.map(()=>'(?,?,?,?,?,?)').join(',')}`,
  hours.flatMap(({startMinute,endMinute})=>[...scope,startMinute,endMinute]));
}

async function ownerSchedule(conn,member,method,input) {
  const scope=await ownerAssignmentScope(conn,member,input);
  if(method==='GET') return scheduleDetails(conn,scope);
  if(method==='PUT' && input.date===undefined) {
    await saveWeeklyHours(conn,scope,weeklyIntervals(input.hours));
    return scheduleDetails(conn,scope);
  }

  const day=[...scope,calendarDate(input.date)];
  if(method==='PUT') await saveDatedHours(conn,day,datedIntervals(input.hours));
  if(method==='POST') {
    await conn.query(`INSERT INTO resource_days_off (business_id,branch_id,resource_id,local_date) VALUES (?,?,?,?)
      ON DUPLICATE KEY UPDATE local_date=VALUES(local_date)`,day);
  }
  if(method==='DELETE') {
    if(input.kind==='shift') {
      await conn.query(`DELETE d FROM resource_date_overrides d
        JOIN resource_override_hours h USING(business_id,branch_id,resource_id,local_date)
        WHERE d.business_id=? AND d.branch_id=? AND d.resource_id=? AND d.local_date=?`,day);
    } else {
      if(input.kind!==undefined) fail(400,'Geçersiz çalışma takvimi işlemi.');
      await conn.query('DELETE FROM resource_days_off WHERE business_id=? AND branch_id=? AND resource_id=? AND local_date=?',day);
      await conn.query(`DELETE d FROM resource_date_overrides d
        LEFT JOIN resource_override_hours h USING(business_id,branch_id,resource_id,local_date)
        WHERE d.business_id=? AND d.branch_id=? AND d.resource_id=? AND d.local_date=? AND h.start_minute IS NULL`,day);
    }
  }
  return scheduleDetails(conn,scope);
}

module.exports={ownerSchedule,staffSchedule,weeklyIntervals,ownedBranch,saveBranchHours};
