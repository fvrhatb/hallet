const {fail}=require('./common.cjs');
const {readWeeklyWorkHours,mergeIntervals}=require('./working-hours.cjs');

const dayMinutes=1440,weekMinutes=7*dayMinutes;
const completedSetup=member=>({completed:true,bookingPath:'/s/'+encodeURIComponent(member.businessSlug)});

function weeklyWindows(weekly) {
  const grouped=new Map();
  for(const {rid,weekday,start_minute,end_minute} of weekly) {
    const key=rid===null?null:String(rid);
    if(!grouped.has(key))grouped.set(key,[]);
    const start=weekday*dayMinutes+start_minute, end=weekday*dayMinutes+end_minute;
    grouped.get(key).push([start,end],[start+weekMinutes,end+weekMinutes]);
  }
  return new Map(Array.from(grouped,([key,value])=>[key,mergeIntervals(value)]));
}

function firstStartMinute(start,step) {
  const day=Math.floor(start/dayMinutes)*dayMinutes;
  // The slot grid resets at midnight even when a shift is continuous.
  return day+Math.min(dayMinutes,Math.ceil((start-day)/step)*step);
}

async function readOwnerOnboarding(conn,member) {
  if(member.role!=='owner')return null;
  const [branch]=await conn.query(`SELECT br.id branchId,br.name branchName,
    COALESCE(br.slot_step_minutes,b.slot_step_minutes) stepMinutes,p.completed_at_utc IS NOT NULL completed
    FROM business_onboarding p JOIN businesses b ON b.id=p.business_id
    LEFT JOIN branches br ON br.business_id=p.business_id AND br.is_active AND p.completed_at_utc IS NULL
    WHERE p.business_id=? ORDER BY (br.slug='merkez') DESC,br.id LIMIT 1`,[member.business_id]);
  if(Number(branch?.completed)===1)return completedSetup(member);
  if(!branch?.branchId)return null;

  const scope=[member.business_id,branch.branchId];
  const windows=weeklyWindows(await readWeeklyWorkHours(conn,scope));
  const branchWindows=windows.get(null)??[];
  const assigned=await conn.query(`SELECT br.resource_id resourceId,o.duration_minutes duration,
    o.buffer_before_minutes bufferBefore,o.buffer_after_minutes bufferAfter
    FROM branch_resources br JOIN resources r ON (r.business_id,r.id)=(br.business_id,br.resource_id)
    LEFT JOIN offering_resources a ON a.business_id=br.business_id AND a.branch_id=br.branch_id AND a.resource_id=br.resource_id AND a.is_active
    LEFT JOIN offerings o ON (o.business_id,o.branch_id,o.id)=(a.business_id,a.branch_id,a.offering_id) AND o.is_active
      AND EXISTS(SELECT 1 FROM services s WHERE (s.business_id,s.id)=(o.business_id,o.service_id) AND s.is_active)
    WHERE br.business_id=? AND br.branch_id=? AND br.is_active AND r.is_active AND r.kind='staff'
    ORDER BY br.resource_id`,scope);
  const state={branchId:String(branch.branchId),branchName:branch.branchName,resourceId:assigned.length?String(assigned[0].resourceId):null,
    hours:branchWindows.length>0,staff:assigned.length>0,shift:false,service:false};
  for(const {resourceId,duration,bufferBefore,bufferAfter} of assigned) {
    for(const [staffStart,staffEnd] of windows.get(String(resourceId))??[]) {
      for(const [branchStart,branchEnd] of branchWindows) {
        const start=Math.max(staffStart,branchStart),end=Math.min(staffEnd,branchEnd);
        if(start>=end)continue;
        if(!state.shift)state.resourceId=String(resourceId);
        state.shift=true;
        if(duration!==null && firstStartMinute(start+bufferBefore,branch.stepMinutes)+duration+bufferAfter<=end) {
          return {...state,resourceId:String(resourceId),service:true};
        }
      }
    }
  }
  return state;
}

async function completeOwnerOnboarding(conn,member) {
  if(member.role!=='owner')fail(403,'Kurulumu işletme sahibi tamamlayabilir.');
  const state=await readOwnerOnboarding(conn,member);
  if(state?.completed)return state;
  if(!state?.hours || !state.staff || !state.shift || !state.service)fail(409,'Kurulumu tamamlamadan önce eksik adımları kaydedin.');
  await conn.query(`UPDATE business_onboarding SET completed_at_utc=UTC_TIMESTAMP(6)
    WHERE business_id=? AND completed_at_utc IS NULL`,[member.business_id]);
  return completedSetup(member);
}

module.exports={readOwnerOnboarding,completeOwnerOnboarding};
