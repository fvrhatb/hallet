const {DateTime} = require('luxon');
const {id,instant,fail,salonSlug} = require('./common.cjs');
const {startOfLocalDay,nextLocalDay,readWorkHours,workHoursFor,mergeIntervals:merge}=require('./working-hours.cjs');
const {loadCampaigns,campaignSlotPrices}=require('./campaigns.cjs');
const MIN = 60000;

function covers(hours,a,b) { return hours.some(([x,y])=> x<=a && b<=y); }
function overlaps(periods,a,b) { return periods.some(([x,y])=> a<y && x<b); }
async function context(conn,input,when,dayCount=1,{groupByStaff=false}={}) {
  const branch=id(input.branchId), offer=id(input.offeringId), slug=salonSlug(input.slug);
  const [o]=await conn.query(`SELECT o.*,s.name AS service_name,b.time_zone business_time_zone,COALESCE(br.time_zone,b.time_zone) zone,
    COALESCE(br.slot_step_minutes,b.slot_step_minutes) step_minutes,
    COALESCE(br.min_notice_minutes,b.min_notice_minutes) notice_minutes,
    COALESCE(br.booking_horizon_days,b.booking_horizon_days) horizon
    FROM businesses b JOIN branches br ON br.business_id=b.id
    JOIN offerings o ON o.business_id=b.id AND o.branch_id=br.id
    JOIN services s ON s.business_id=b.id AND s.id=o.service_id
    WHERE b.slug=? AND br.id=? AND o.id=? AND b.is_active AND br.is_active AND o.is_active AND s.is_active`,[slug,branch,offer]);
  if (!o) fail(404,'Hizmet bulunamadı.');
  const now=DateTime.now().setZone(o.zone);
  const date=when ? DateTime.fromJSDate(when,{zone:o.zone}).toISODate() : input.date;
  const calendarStart=DateTime.fromISO(date,{zone:'utc'});
  if (!calendarStart.isValid || !now.isValid) fail(400,'Geçersiz takvim tarihi.');
  const today=DateTime.fromISO(now.toISODate(),{zone:'utc'});
  const lastBookableDay=today.plus({days:o.horizon});
  const days=[];
  for (let offset=0;offset<dayCount;offset++) {
    const calendarDay=calendarStart.plus({days:offset});
    if (calendarDay<today || calendarDay>lastBookableDay) continue;
    const key=calendarDay.toISODate();
    const localDay=startOfLocalDay(DateTime.fromISO(key,{zone:o.zone}));
    if (localDay.toISODate()===key) days.push(localDay);
  }
  const ctx={o,days,earliest:now.toMillis()+o.notice_minutes*MIN,resources:[],hours:[],rules:[]};
  if (!days.length && !groupByStaff) return ctx;
  const scope=[o.business_id,branch], offerScope=[...scope,offer];
  const resources=await conn.query(`SELECT r.id,r.kind FROM offering_resources er
    JOIN branch_resources br ON br.business_id=er.business_id AND br.branch_id=er.branch_id AND br.resource_id=er.resource_id
    JOIN resources r ON r.business_id=er.business_id AND r.id=er.resource_id
    WHERE er.business_id=? AND er.branch_id=? AND er.offering_id=? AND er.is_active AND br.is_active AND r.is_active ORDER BY r.id`,offerScope);
  if (groupByStaff) ctx.staffIds=resources.filter(r=>r.kind==='staff').map(r=>String(r.id));
  if (!days.length) return ctx;
  const requested=input.staffId==null?null:id(input.staffId);
  if(requested && !resources.some(r=>r.kind==='staff' && String(r.id)===requested)) fail(404,'Çalışan bu hizmet için uygun değil.');
  ctx.requested=requested;
  const rules=await conn.query('SELECT resource_kind kind,start_offset_minutes a,end_offset_minutes b,units_required units FROM offering_capacity_rules WHERE business_id=? AND branch_id=? AND offering_id=? ORDER BY id',offerScope);
  if (!rules.some(r=>r.kind==='staff')) rules.push({kind:'staff',a:0,b:o.duration_minutes,units:1});
  ctx.rules=rules.map(r=>({...r,a:r.a===0 ? -o.buffer_before_minutes:r.a,b:r.b===o.duration_minutes ? r.b+o.buffer_after_minutes:r.b}));
  const firstOffset=Math.min(-o.buffer_before_minutes,...ctx.rules.map(r=>r.a));
  const lastOffset=Math.max(o.duration_minutes+o.buffer_after_minutes,...ctx.rules.map(r=>r.b));
  const windows=days.map(date=>{
    const first=startOfLocalDay(date.plus({minutes:firstOffset}));
    const end=nextLocalDay(startOfLocalDay(nextLocalDay(date).plus({minutes:lastOffset})));
    // Apply the catalog safety limit to each date before combining the query bounds.
    if (end.diff(first,'days').days>32) fail(422,'Bu hizmetin çevrimiçi planlama aralığı desteklenmiyor.');
    return {first,end};
  });
  const first=DateTime.min(...windows.map(window=>window.first));
  const end=DateTime.max(...windows.map(window=>window.end));
  const hours=await readWorkHours(conn,scope,[first.toISODate(),end.toISODate()]);
  ctx.schedule=hours;
  const occupied=await conn.query(`SELECT oc.resource_id,oc.starts_at_utc,oc.ends_at_utc,oc.occupancy_kind FROM resource_occupancies oc
    JOIN offering_resources er ON er.business_id=oc.business_id AND er.resource_id=oc.resource_id
    WHERE er.business_id=? AND er.branch_id=? AND er.offering_id=? AND oc.starts_at_utc<? AND oc.ends_at_utc>?
    AND (oc.appointment_id IS NULL OR ? IS NULL OR oc.appointment_id<>?)`,
    [...offerScope,end.toJSDate(),first.toJSDate(),input.excludeAppointmentId??null,input.excludeAppointmentId??null]);
  function hoursFor(resourceId) {
    const ranges=[];
    for (let date=first;date<end;date=nextLocalDay(date)) {
      ranges.push(...workHoursFor(hours,resourceId,date).intervals);
    }
    return merge(ranges);
  }
  ctx.hours=hoursFor(null);
  const occupancyByResource=new Map();
  for (const row of occupied) {
    const resourceId=String(row.resource_id);
    if (!occupancyByResource.has(resourceId)) occupancyByResource.set(resourceId,{busy:[],timeOff:[]});
    const occupancy=occupancyByResource.get(resourceId);
    const period=[+row.starts_at_utc,+row.ends_at_utc];
    occupancy.busy.push(period);
    if (row.occupancy_kind==='time_off') occupancy.timeOff.push(period);
  }
  ctx.resources=resources.map(r=>({id:String(r.id),kind:r.kind,hours:hoursFor(r.id),
    ...(occupancyByResource.get(String(r.id)) || {busy:[],timeOff:[]})}));
  return ctx;
}

function allocate(ctx,start,requested=ctx.requested,{ignoreAppointments=false}={}) {
  const {o}=ctx;
  const end=start+o.duration_minutes*MIN;
  if(start<ctx.earliest || !covers(ctx.hours,start-o.buffer_before_minutes*MIN,end+o.buffer_after_minutes*MIN)) return null;
  const chosen=new Map();
  // Each distinct physical unit occupies its own intervals. Prefer the requested stylist
  // for every staff phase; an additional unit can satisfy multi-person requirements.
  for (const rule of ctx.rules) {
    const a=start+rule.a*MIN,b=start+rule.b*MIN;
    if (!covers(ctx.hours,a,b)) return null;
    const options=ctx.resources.filter(r=>r.kind===rule.kind && covers(r.hours,a,b)
      && !overlaps(ignoreAppointments?r.timeOff:r.busy,a,b) && !overlaps(chosen.get(r.id)||[],a,b));
    if (rule.kind==='staff' && requested) {
      const index=options.findIndex(r=>r.id===requested);
      if(index<0) return null;
      options.unshift(...options.splice(index,1));
    }
    if(options.length<rule.units) return null;
    for(const r of options.slice(0,rule.units)) {
      if(!chosen.has(r.id)) chosen.set(r.id,[]);
      chosen.get(r.id).push([a,b]);
    }
  }
  return [...chosen].flatMap(([resourceId,ranges])=>merge(ranges).map(([a,b])=>({resourceId,startsAt:new Date(a),endsAt:new Date(b)})));
}
function onGrid(ctx,time) {
  const local=DateTime.fromMillis(time,{zone:ctx.o.zone});
  return local.second===0 && local.millisecond===0 && (60*local.hour+local.minute)%ctx.o.step_minutes===0;
}
function validateDate(input) {
  if(typeof input.date!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) fail(400,'Tarih YYYY-AA-GG olmalı.');
}
function rangeDays(input,maxDays) {
  validateDate(input);
  const days=typeof input.days==='string' && /^[1-9]$/.test(input.days) ? Number(input.days) : input.days;
  if (!Number.isInteger(days) || days<1 || days>maxDays) fail(400,`Gün sayısı 1 ile ${maxDays} arasında olmalı.`);
  return days;
}
function* gridStarts(ctx) {
  if (!ctx.resources.length) return;
  for (const day of ctx.days) {
    const end=+nextLocalDay(day);
    for (let t=+day;t<end;t+=MIN) {
      if (onGrid(ctx,t)) yield t;
    }
  }
}
function slotAt(ctx,start) {
  return {startsAt:new Date(start),endsAt:new Date(start+ctx.o.duration_minutes*MIN)};
}
function collectSlots(ctx) {
  const slots=[];
  for (const start of gridStarts(ctx)) {
    if (allocate(ctx,start)) slots.push(slotAt(ctx,start));
  }
  return slots;
}
function collectStaffSlots(ctx) {
  const groups=ctx.staffIds.map(staffId=>({staffId,slots:[]}));
  if (!groups.length) return groups;
  for (const start of gridStarts(ctx)) {
    let slot;
    for (const group of groups) {
      if (allocate(ctx,start,group.staffId)) {
        slot ??= slotAt(ctx,start);
        group.slots.push(slot);
      }
    }
  }
  return groups;
}
function worksDuring(branchHours,staffHours,timeOff) {
  const absent=merge(timeOff);
  return branchHours.some(([open,close])=>staffHours.some(([start,end])=>{
    const first=Math.max(open,start),last=Math.min(close,end);
    return first<last && !covers(absent,first,last);
  }));
}

async function branchStaffOnDuty(conn,ctx,day,branchHours) {
  const rows=await conn.query(`SELECT r.id,oc.starts_at_utc,oc.ends_at_utc FROM branch_resources br
    JOIN resources r ON r.business_id=br.business_id AND r.id=br.resource_id
    LEFT JOIN resource_occupancies oc ON oc.business_id=r.business_id AND oc.resource_id=r.id
      AND oc.occupancy_kind='time_off' AND oc.starts_at_utc<? AND oc.ends_at_utc>?
    WHERE br.business_id=? AND br.branch_id=? AND br.is_active AND r.kind='staff' AND r.is_active`,
  [nextLocalDay(day).toJSDate(),day.toJSDate(),ctx.o.business_id,ctx.o.branch_id]);
  const timeOff=new Map();
  for(const row of rows){
    if(!timeOff.has(row.id))timeOff.set(row.id,[]);
    if(row.starts_at_utc!==null)timeOff.get(row.id).push([+row.starts_at_utc,+row.ends_at_utc]);
  }
  for(const [staffId,blocked] of timeOff){
    if(worksDuring(branchHours,workHoursFor(ctx.schedule,staffId,day).intervals,blocked))return true;
  }
  return false;
}

async function emptySlotStatus(conn,ctx) {
  const [day]=ctx.days;
  if(!day)return 'outside_booking_window';
  const end=+nextLocalDay(day);
  const branchHours=ctx.hours.map(([a,b])=>[Math.max(a,+day),Math.min(b,end)]).filter(([a,b])=>a<b);
  if(!branchHours.length){
    const date=day.toISODate();
    const configured=ctx.schedule.weekly.some(row=>row.rid===null) ||
      ctx.schedule.overrides.some(row=>row.rid===null && row.day_key===date);
    return configured?'branch_closed':'schedule_unpublished';
  }
  const duty=ctx.resources.filter(resource=>resource.kind==='staff' &&
    worksDuring(branchHours,resource.hours,resource.timeOff));
  if(!duty.length){
    return await branchStaffOnDuty(conn,ctx,day,branchHours)?'service_staff_unavailable':'staff_unavailable';
  }
  if(ctx.requested && !duty.some(resource=>resource.id===ctx.requested))return 'selected_staff_unavailable';
  if(ctx.resources.some(resource=>resource.busy.length>resource.timeOff.length)){
    for(const start of gridStarts(ctx)){
      if(allocate(ctx,start,ctx.requested,{ignoreAppointments:true}))return 'fully_booked';
    }
  }
  return 'no_slots';
}

async function listSlots(conn,input,{includeStatus=false,includeCampaignPrices=false}={}) {
  validateDate(input);
  const ctx=await context(conn,input);
  const slots=collectSlots(ctx);
  const result={date:input.date,timeZone:ctx.o.zone,slots};
  if(includeStatus)result.status=slots.length?'available':await emptySlotStatus(conn,ctx);
  if(includeCampaignPrices && slots.length && ctx.o.price_mode==='fixed' && Number(ctx.o.price_amount)>0) {
    const campaigns=await loadCampaigns(conn,ctx.o.business_id,{timeZone:ctx.o.business_time_zone});
    result.slots=campaignSlotPrices(campaigns,ctx.o,slots);
  }
  return result;
}
async function listRangeSlots(conn,input) {
  const days=rangeDays(input,7);
  const groupByStaff=input.staffId===undefined;
  const ctx=await context(conn,input,null,days,{groupByStaff});
  if (groupByStaff) return {timeZone:ctx.o.zone,slotGroups:collectStaffSlots(ctx)};
  return {timeZone:ctx.o.zone,slots:collectSlots(ctx)};
}
function requireSameTiming(booked,offering) {
  if(booked.duration_minutes!==offering.duration_minutes || booked.buffer_before_minutes!==offering.buffer_before_minutes ||
    booked.buffer_after_minutes!==offering.buffer_after_minutes) {
    fail(409,'Hizmet süresi değişmiş. Taşımak için salonla iletişime geçin.');
  }
}
async function listMoveSlots(conn,input,booked) {
  const days=rangeDays(input,9);
  const ctx=await context(conn,{
    slug:booked.slug,branchId:booked.branch_id,offeringId:booked.offering_id,
    date:input.date,excludeAppointmentId:booked.id
  },null,days,{groupByStaff:true});
  requireSameTiming(booked,ctx.o);
  const currentStaffId=booked.staff_id==null?null:String(booked.staff_id);
  const staffIds=currentStaffId===null?[null,...ctx.staffIds]:ctx.staffIds;
  const slotGroups=staffIds.map(staffId=>({staffId,slots:[],busyStarts:[]}));
  const hasAppointments=ctx.resources.some(resource=>resource.busy.length>resource.timeOff.length);
  for (const start of gridStarts(ctx)) {
    let slot,busyStart;
    for (const group of slotGroups) {
      if (allocate(ctx,start,group.staffId)) {
        slot ??= slotAt(ctx,start);
        group.slots.push(slot);
      } else if (hasAppointments && allocate(ctx,start,group.staffId,{ignoreAppointments:true})) {
        // A start is occupied only if the same service fits without the other bookings.
        busyStart ??= new Date(start);
        group.busyStarts.push(busyStart);
      }
    }
  }
  return {timeZone:ctx.o.zone,durationMinutes:booked.duration_minutes,currentStaffId,slotGroups};
}
async function planSlot(conn,input) {
  const when=instant(input.startsAt),ctx=await context(conn,input,when);
  const assignments=onGrid(ctx,+when) && allocate(ctx,+when);
  if(!assignments?.length) fail(409,'Seçilen saat artık müsait değil.');
  return {businessId:ctx.o.business_id,branchId:ctx.o.branch_id,offering:ctx.o,startsAt:when,endsAt:new Date(+when+ctx.o.duration_minutes*MIN),assignments};
}
module.exports={listSlots,listRangeSlots,listMoveSlots,requireSameTiming,planSlot};
