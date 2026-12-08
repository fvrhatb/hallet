const {DateTime}=require('luxon');
const {fail}=require('./common.cjs');
const {startOfLocalDay,nextLocalDay,readWorkHours,workHoursFor}=require('./working-hours.cjs');

function calendarDays(input) {
  const {date,days}=input;
  const first=typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date>='1000-01-01'
    ? DateTime.fromISO(date,{zone:'utc'}) : null;
  if(!first?.isValid) fail(400,'Geçerli bir YYYY-AA-GG tarihi gerekli.');
  if(typeof days!=='string' || !/^[1-7]$/.test(days) || first.plus({days:Number(days)-1}).year>9999) {
    fail(400,'Gün sayısı 1 ile 7 arasında olmalı.');
  }
  return Array.from({length:Number(days)},(_,index)=>first.plus({days:index}).toISODate());
}

function dayBlocks(startsAt,endsAt,branchHours,staffHours,timeOff) {
  const block=(start,end,reason)=>({startsAt:new Date(start),endsAt:new Date(end),reason});
  if(staffHours.dayOff) return [block(startsAt,endsAt,'day_off')];
  const boundaries=new Set([startsAt,endsAt]);
  for(const [start,end] of [...branchHours,...staffHours.intervals,...timeOff]) {
    if(start>startsAt && start<endsAt) boundaries.add(start);
    if(end>startsAt && end<endsAt) boundaries.add(end);
  }
  const times=[...boundaries].sort((a,b)=>a-b),blocks=[];
  for(let i=0;i<times.length-1;i++) {
    const start=times[i],end=times[i+1];
    const within=ranges=>ranges.some(([left,right])=>left<=start && end<=right);
    const reason=!within(branchHours)?'branch_closed':!within(staffHours.intervals)?'off_shift':within(timeOff)?'time_off':null;
    if(!reason) continue;
    const previous=blocks.at(-1);
    if(previous?.reason===reason && +previous.endsAt===start) previous.endsAt=new Date(end);
    else blocks.push(block(start,end,reason));
  }
  return blocks;
}

async function calendarStaffBlocks(conn,businessId,branchId,input) {
  if(branchId===undefined) fail(400,'Çalışma takvimi için şube seçin.');
  const days=calendarDays(input);
  const scope=[businessId,branchId];
  const [branch]=await conn.query(`SELECT COALESCE(br.time_zone,b.time_zone) timeZone,br.is_active active
    FROM branches br JOIN businesses b ON b.id=br.business_id WHERE br.business_id=? AND br.id=?`,scope);
  if(!branch) fail(404,'Şube bulunamadı.');
  const staff=await conn.query(`SELECT a.resource_id staffId FROM branch_resources a
    JOIN resources r ON r.business_id=a.business_id AND r.id=a.resource_id
    WHERE a.business_id=? AND a.branch_id=? AND a.is_active AND r.is_active AND r.kind='staff' ORDER BY a.resource_id`,scope);
  if(!staff.length) return [];
  const periods=days.map(key=>startOfLocalDay(DateTime.fromISO(key,{zone:branch.timeZone})))
    .filter((date,index)=>date.toISODate()===days[index]);
  const result=staff.map(({staffId})=>({staffId:String(staffId),blocks:[]}));
  if(!periods.length) return result;
  const hours=await readWorkHours(conn,scope,[days[0],days.at(-1)]);
  // Personal blocks follow the resource even when originally recorded in another branch.
  const blocked=await conn.query(`SELECT oc.resource_id staffId,oc.starts_at_utc startsAt,oc.ends_at_utc endsAt
    FROM resource_occupancies oc
    JOIN branch_resources a ON a.business_id=oc.business_id AND a.resource_id=oc.resource_id
    JOIN resources r ON r.business_id=a.business_id AND r.id=a.resource_id
    WHERE a.business_id=? AND a.branch_id=? AND a.is_active AND r.is_active AND r.kind='staff'
      AND oc.occupancy_kind='time_off' AND oc.starts_at_utc<? AND oc.ends_at_utc>?`,
  [...scope,nextLocalDay(periods.at(-1)).toJSDate(),periods[0].toJSDate()]);
  const timeOff=new Map();
  for(const row of blocked) {
    const staffId=String(row.staffId);
    if(!timeOff.has(staffId)) timeOff.set(staffId,[]);
    timeOff.get(staffId).push([+row.startsAt,+row.endsAt]);
  }
  for(const date of periods) {
    const startsAt=+date,endsAt=+nextLocalDay(date);
    const branchHours=branch.active?workHoursFor(hours,null,date).intervals:[];
    for(const member of result) {
      const staffHours=workHoursFor(hours,member.staffId,date);
      member.blocks.push(...dayBlocks(startsAt,endsAt,branchHours,staffHours,timeOff.get(member.staffId)||[]));
    }
  }
  return result;
}

module.exports={calendarStaffBlocks};
