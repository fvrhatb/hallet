const {fail,id,transaction}=require('./common.cjs');
const {readProfile,saveProfile,saveBranch}=require('./profile.cjs');
const {saveBranchHours}=require('./schedule.cjs');
const {readAppointmentPolicy,saveAppointmentPolicy}=require('./appointment-policy.cjs');
const {readCatalog,saveStaff,saveService}=require('./owner-catalog.cjs');
const {readMembership,readSubscriptionPeriods,recordBusinessPeriod}=require('./membership.cjs');
const {previousBusinessValues,businessAuditChanges}=require('./platform-audit-business.cjs');
const {recordAuditDiff}=require('./platform-audit-diffs.cjs');
const {plans}=require('../public/landing/plans.js');

const isActive=value=>Number(value)===1;
const availablePlans=Object.entries(plans).map(([code,{name}])=>({code,name}));
const businessChanges=Object.freeze({
  profile:{fields:['name','phone','address'],save:saveProfile},
  status:{fields:['active','expectedActive'],save:changeBusinessStatus},
  branch:{fields:['branchId','name','address'],save:saveBranch},
  hours:{fields:['branchId','hours'],save:saveBranchHours},
  policy:{fields:['cancelNoticeMinutes','changeNoticeMinutes'],save:saveAppointmentPolicy},
  staff:{fields:['id','name','active','branchIds'],save:saveStaff},
  services:{fields:['id','name','active','offers'],save:saveService},
  subscription:{fields:['planCode','period','startsOn'],save:recordBusinessPeriod}
});

async function businessById(conn,businessId,lock=false) {
  const [business]=await conn.query('SELECT id,slug,is_active active,time_zone timeZone FROM businesses WHERE id=?'+
    (lock?' FOR UPDATE':''),[businessId]);
  if(!business)fail(404,'İşletme bulunamadı.');
  return business;
}

async function businessOwners(conn,businessId) {
  const rows=await conn.query(`SELECT COALESCE(NULLIF(TRIM(a.display_name),''),r.name,u.email_key) name,u.email_key email,
    m.is_active active,CASE WHEN m.role='owner' THEN 'owner' ELSE 'admin' END memberRole
    FROM memberships m JOIN users u ON u.id=m.user_id
    LEFT JOIN user_accounts a ON a.user_id=m.user_id
    LEFT JOIN resources r ON r.business_id=m.business_id AND r.membership_id=m.id
    LEFT JOIN business_admin_grants g ON g.business_id=m.business_id AND g.membership_id=m.id
    WHERE m.business_id=? AND (m.role='owner' OR (m.role='staff' AND g.membership_id IS NOT NULL))
    ORDER BY (m.role='owner') DESC,name,m.id`,[businessId]);
  return rows.map(({name,email,active,memberRole})=>({name,email,active:isActive(active),role:memberRole}));
}

async function businessBranches(conn,businessId) {
  const branches=await conn.query(`SELECT br.id,br.slug,br.name,br.address,br.is_active active,
    COALESCE(br.time_zone,b.time_zone) timeZone,COALESCE(br.slot_step_minutes,b.slot_step_minutes) slotStepMinutes
    FROM branches br JOIN businesses b ON b.id=br.business_id WHERE br.business_id=? ORDER BY br.name,br.id`,[businessId]);
  const hours=await conn.query(`SELECT branch_id branchId,weekday,start_minute startMinute,end_minute endMinute
    FROM branch_weekly_hours WHERE business_id=? ORDER BY branch_id,weekday,start_minute`,[businessId]);
  const byId=new Map(branches.map(branch=>[String(branch.id),{...branch,id:String(branch.id),active:isActive(branch.active),hours:[]}]));
  for(const {branchId,weekday,startMinute,endMinute} of hours)byId.get(String(branchId)).hours.push({weekday,startMinute,endMinute});
  return [...byId.values()];
}

async function businessActivity(conn,businessId) {
  const rows=await conn.query(`SELECT upcoming.id appointmentId,upcoming.starts_at_utc startsAt,br.name branchName,
    COALESCE(br.time_zone,b.time_zone) timeZone,upcoming.status,i.service_name service
    FROM (SELECT id,business_id,branch_id,starts_at_utc,status FROM appointments
      WHERE business_id=? AND starts_at_utc>=UTC_TIMESTAMP(6) AND status IN ('pending','confirmed')
      ORDER BY starts_at_utc,id LIMIT 20) upcoming
    JOIN businesses b ON b.id=upcoming.business_id
    JOIN branches br ON br.business_id=upcoming.business_id AND br.id=upcoming.branch_id
    LEFT JOIN appointment_items i ON i.business_id=upcoming.business_id AND i.branch_id=upcoming.branch_id
      AND i.appointment_id=upcoming.id
    ORDER BY upcoming.starts_at_utc,upcoming.id,i.position`,[businessId]);
  const activity=new Map();
  for(const {appointmentId,startsAt,branchName,timeZone,status,service} of rows){
    if(!activity.has(appointmentId))activity.set(appointmentId,{startsAt,branchName,timeZone,status,services:[]});
    if(service!==null)activity.get(appointmentId).services.push(service);
  }
  return [...activity.values()];
}

async function readPlatformBusiness(conn,value,{includeSubscriptions=true,includeAppointments=true,subscriptionSummaryOnly=false}={}) {
  const businessId=BigInt(id(value));
  return transaction(conn,async()=>{
    const {slug,active,timeZone}=await businessById(conn,businessId);
    const profile=await readProfile(conn,businessId,slug);
    const owners=await businessOwners(conn,businessId);
    const branches=await businessBranches(conn,businessId);
    const now=new Date();
    const membership=includeSubscriptions?await readMembership(conn,businessId,now,{summaryOnly:subscriptionSummaryOnly}):null;
    const subscriptionPeriods=includeSubscriptions?await readSubscriptionPeriods(conn,businessId,timeZone,now):[];
    const policy=includeAppointments?await readAppointmentPolicy(conn,businessId):null;
    const catalog=await readCatalog(conn,businessId);
    const activity=includeAppointments?await businessActivity(conn,businessId):[];
    const audit=await conn.query(`SELECT action,actor_email actorEmail,created_at_utc createdAt
      FROM platform_business_audit WHERE business_id=?
      ${!includeSubscriptions?"AND action NOT IN ('subscription','subscription-renewal')":''}
      ${!includeAppointments?"AND action<>'policy'":''} ORDER BY id DESC LIMIT 30`,[businessId]);
    return {id:String(businessId),slug,active:isActive(active),timeZone,profile,owners,branches,membership,plans:includeSubscriptions?availablePlans:[],
      subscriptionPeriods,policy,...catalog,activity,audit:audit.map(({action,actorEmail,createdAt})=>({action,actorEmail,createdAt}))};
  });
}

async function changeBusinessStatus(conn,businessId,{active,expectedActive},business) {
  if(typeof active!=='boolean' || typeof expectedActive!=='boolean')fail(400,'İşletme durumu gerekli.');
  const current=isActive(business.active);
  if(expectedActive!==current)fail(409,'İşletme durumu değişti. Güncel durumu kontrol edin.');
  if(active===current)return {active,changed:false};
  await conn.query('UPDATE businesses SET is_active=? WHERE id=?',[Number(active),businessId]);
  if(!active){
    await conn.query(`DELETE s FROM memberships m STRAIGHT_JOIN staff_auth_sessions s ON s.membership_id=m.id
      WHERE m.business_id=?`,[businessId]);
  }
  return {active,changed:true};
}

const changeTargets={
  profile:()=> 'İşletme profili',
  status:result=>result.active?'Aktif duruma alındı':'Pasif duruma alındı',
  branch:result=>`${result.name} · Şube #${result.branchId}`,
  hours:(_result,input)=>'Şube #'+input.branchId,
  policy:result=>`İptal ${result.cancelNoticeMinutes} dk · Değişiklik ${result.changeNoticeMinutes} dk`,
  staff:(result,input)=>`${input.name.trim()} · Personel #${result.id}`,
  services:(result,input)=>`${input.name.trim()} · Hizmet #${result.id}`,
  subscription:result=>`${result.startsOn} – ${result.endsOn}`
};

async function withPlatformBusinessChange(conn,value,action,actorEmail,save,input) {
  const businessId=BigInt(id(value));
  return transaction(conn,async()=>{
    const business=await businessById(conn,businessId,true);
    const previous=await previousBusinessValues(conn,businessId,business,action,input);
    const {changed=true,...result}=await save(businessId,business);
    if(changed){
      const event=await conn.query('INSERT INTO platform_business_audit (business_id,actor_email,action) VALUES (?,?,?)',
        [businessId,actorEmail,action]);
      const target=changeTargets[action](result,input);
      await conn.query('INSERT INTO platform_business_event_context (audit_id,target_label) VALUES (?,?)',[event.insertId,target]);
      await recordAuditDiff(conn,'business',event.insertId,await businessAuditChanges(conn,businessId,action,previous,result));
    }
    return result;
  });
}

function changePlatformBusiness(conn,value,action,input,actorEmail) {
  return withPlatformBusinessChange(conn,value,action,actorEmail,
    (businessId,business)=>businessChanges[action].save(conn,businessId,input,business),input);
}

module.exports={businessChanges,readPlatformBusiness,changePlatformBusiness,withPlatformBusinessChange};
