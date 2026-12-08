const {fail,id,transaction}=require('./common.cjs');
const {authenticate,memberAgenda}=require('./staff.cjs');
const {ownerSchedule,ownedBranch,saveBranchHours}=require('./schedule.cjs');
const {readCatalog,saveStaff,saveService}=require('./owner-catalog.cjs');
const {readAdminAccess,adminMembers,updateAdmin}=require('./admin-grants.cjs');
const {readProfile,saveProfile,saveBranch}=require('./profile.cjs');
const {saveImage,saveCardMode}=require('./logo.cjs');
const {readOwnerServiceImage,writeServiceImage}=require('./service-images.cjs');
const {readOwnerStaffImage,writeStaffImage}=require('./staff-images.cjs');
const {listGallery,requirePublishedSource}=require('./service-gallery.cjs');
const {createOwnerBooking,ownerBookingSlots,ownerMoveSlots,changeOwnerBooking,settleOwnerBooking}=require('./bookings.cjs');
const {listRangeSlots}=require('./availability.cjs');
const {calendarStaffBlocks}=require('./calendar-work.cjs');
const {readMembership}=require('./membership.cjs');
const {readBusinessPlan}=require('./plan-catalog.cjs');
const {readOwnerReport,reportRange}=require('./reports.cjs');
const {cashLedger,appointmentCash,cashAppointmentOptions,recordCashEntry,voidCashEntry}=require('./finance.cjs');
const {readAppointmentPolicy,saveAppointmentPolicy}=require('./appointment-policy.cjs');
const {announcementFeed}=require('./platform-announcements.cjs');
const {createTicket,replyToTicket,readTicket,listTickets}=require('./support-tickets.cjs');
const {readLevelDetails,setBusinessLevelPreference}=require('./platform-levels.cjs');
const {readOwnerOnboarding,completeOwnerOnboarding}=require('./owner-onboarding.cjs');
const {readOwnerMarket,buyMarketProduct,equipMarketProduct,buyMarketRental,selectRentalLook,grantPlanMarketGift}=require('./market.cjs');
const {readCampaigns,saveCampaign}=require('./campaigns.cjs');
const {readPriceQuote}=require('./booking-price.cjs');
const {readBookingMode,saveBookingMode}=require('./booking-mode.cjs');

const planFeatures={
  ownerReports:'reports',
  ownerCash:'finance',ownerAppointmentCash:'finance',ownerCashAppointments:'finance',ownerCashVoid:'finance',
  ownerLogo:'branding',ownerCover:'branding',ownerCard:'branding'
};
const featureNames={reports:'Raporlar',finance:'Kasa işlemleri',branding:'Logo, kapak fotoğrafı ve müşteri kartı düzenlemeleri'};
const legacyEntitlements={branchLimit:null,staffLimit:null,features:{reports:true,finance:true,branding:true}};
const ownerRequired='Bu işlem için yönetim yetkisi gerekli.';
const scopedRoutes={
  'GET:ownerAgenda':['agenda','branch'],
  'GET:ownerCalendarSlots':['agenda','branch'],
  'GET:ownerBookingSlots':['agenda','bookingSlots'],
  'GET:ownerBookingQuote':['agenda','branch'],
  'GET:ownerMoveSlots':['agenda','appointment'],
  'POST:ownerBookings':['agenda','branch'],
  'PATCH:ownerBookings':['agenda','appointment'],
  'DELETE:ownerBookings':['agenda','appointment'],
  'POST:ownerBookingComplete':['agenda','appointment'],
  'POST:ownerBookingNoShow':['agenda','appointment'],
  'GET:ownerCash':['cash','branch'],
  'POST:ownerCash':['cash','cashWrite'],
  'GET:ownerAppointmentCash':['cash','appointment'],
  'GET:ownerCashAppointments':['cash','branch'],
  'POST:ownerCashVoid':['cash','cashEntry'],
  'GET:ownerReports':['reports','branch']
};
const placeholders=values=>values.map(()=>'?').join(',');

async function requireOwnerAccess(conn,member,lock=false) {
  const access=await readAdminAccess(conn,member,{lock});
  if(!access || (!access.full && !access.branches.length)) fail(403,ownerRequired);
  return access;
}

async function requireOwner(conn,member) {
  if(!(await requireOwnerAccess(conn,member)).full) fail(403,ownerRequired);
  return member;
}

async function requireRouteScope(conn,businessId,access,route,method,input) {
  if(access.full) {
    if((route==='ownerAdmins' || route==='ownerBookingMode') && !access.canManageAdmins) fail(403,ownerRequired);
    return;
  }
  if(route==='ownerOverview' && method==='GET')return;
  const rule=scopedRoutes[method+':'+route];
  if(!rule)fail(403,ownerRequired);
  let [permission,target]=rule;
  const branches=access.branches.filter(branch=>branch[permission]);
  if(!branches.length)fail(403,ownerRequired);

  if(target==='bookingSlots')target=input.appointmentId===undefined?'branch':'appointment';
  if(target==='cashWrite') {
    if(input.kind==='expense')target='branch';
    else if(input.kind==='payment' || input.kind==='refund')target='appointment';
    else fail(400,'Geçerli bir işlem türü ve ödeme yöntemi seçin.');
  }
  if(target==='appointment' || target==='cashEntry') {
    const entry=target==='cashEntry';
    const message=entry?'Kasa kaydı bulunamadı.':'Randevu bulunamadı.';
    const recordId=entry?input.entryId:input.appointmentId;
    if(recordId===undefined)fail(404,message);
    const allowed=branches.map(branch=>branch.branchId);
    const table=entry?'business_cash_entries':'appointments';
    const [record]=await conn.query(`SELECT branch_id FROM ${table} WHERE business_id=? AND id=? AND branch_id IN (${placeholders(allowed)})`,
      [businessId,id(recordId),...allowed]);
    if(!record)fail(404,message);
    return;
  }
  if(input.branchId===undefined)fail(403,'Bu işlem için yetkili olduğunuz bir şubeyi seçin.');
  const branchId=id(input.branchId);
  const branch=branches.find(branch=>branch.branchId===branchId);
  if(!branch)fail(404,'Şube bulunamadı.');
  return branch;
}

function filterCatalog({staff,services},branchIds) {
  const allowed=new Set(branchIds);
  const scopedStaff=staff.map(person=>({...person,branchIds:person.branchIds.filter(branchId=>allowed.has(branchId))}))
    .filter(person=>person.branchIds.length);
  const staffBranches=new Map(scopedStaff.map(person=>[person.id,person.branchIds]));
  const scopedServices=services.map(service=>{
    const offers=service.offers.filter(offer=>allowed.has(offer.branchId)).map(offer=>({
      ...offer,staffIds:offer.staffIds.filter(staffId=>staffBranches.get(staffId)?.includes(offer.branchId))
    }));
    return {...service,offers};
  }).filter(service=>service.offers.length);
  return {staff:scopedStaff,services:scopedServices};
}

async function ownerOverview(conn,member,access,campaignsEnabled) {
  const businessId=member.business_id;
  const branchIds=access.branches?.map(branch=>branch.branchId)??[];
  const branchFilter=access.full?'':` AND br.id IN (${placeholders(branchIds)})`;
  const branches=await conn.query(`SELECT br.id,br.name,br.slug,br.address,br.is_active active,COALESCE(br.time_zone,b.time_zone) timeZone,
    COALESCE(br.slot_step_minutes,b.slot_step_minutes) slotStepMinutes
    FROM branches br JOIN businesses b ON b.id=br.business_id WHERE br.business_id=?${branchFilter} ORDER BY br.name,br.id`,
    [businessId,...branchIds]);
  const [business]=await conn.query('SELECT time_zone timeZone FROM businesses WHERE id=?',[businessId]);
  const {branchLimit,staffLimit,features}=await readBusinessPlan(conn,businessId)??legacyEntitlements;
  const catalog=await readCatalog(conn,businessId,{includeServiceDetails:true});
  const base={timeZone:business.timeZone,branches,entitlements:{branchLimit,staffLimit,features},access,
    canManageBookingMode:access.full && access.canManageAdmins,
    ...(campaignsEnabled?{campaignsEnabled:access.full,campaignQuotesEnabled:access.full || access.branches.some(branch=>branch.agenda)}:{})};
  if(!access.full)return {businessName:member.businessName,...base,...filterCatalog(catalog,branchIds),onboarding:null};
  const profile=await readProfile(conn,businessId,member.businessSlug);
  return {businessName:profile.name,profile,...base,...catalog,adminMembers:await adminMembers(conn,member),
    onboarding:await readOwnerOnboarding(conn,member)};
}

async function requirePlanFeature(conn,businessId,route) {
  const feature=planFeatures[route];
  if(!feature)return;
  const plan=await readBusinessPlan(conn,businessId);
  if(plan?.features[feature]===false)fail(403,featureNames[feature]+' mevcut paketinize dahil değil.');
  return plan;
}

async function branchHours(conn,businessId,branchId) {
  const hours=await conn.query(`SELECT weekday,start_minute startMinute,end_minute endMinute FROM branch_weekly_hours
    WHERE business_id=? AND branch_id=? ORDER BY weekday,start_minute`,[businessId,branchId]);
  return {hours};
}

async function ownerApi(conn,token,route,method,input,secret,notifications,browser,{campaignsEnabled=false}={}) {
  if(method==='GET') {
    return transaction(conn,async()=>{
      const member=await authenticate(conn,token,browser);
      const businessId=member.business_id;
      const access=await requireOwnerAccess(conn,member);
      const scope=await requireRouteScope(conn,businessId,access,route,method,input);
      if(route==='ownerAnnouncements')return announcementFeed(conn,'business',businessId,input);
      if(route==='ownerSupportDetail')return readTicket(conn,input.ticketId,input,businessId);
      if(route==='ownerSupport')return listTickets(conn,input,businessId);
      const plan=await requirePlanFeature(conn,businessId,route);
      if(route==='ownerOverview')return ownerOverview(conn,member,access,campaignsEnabled);
      if(route==='ownerBookingQuote')return readPriceQuote(conn,member.businessSlug,input,campaignsEnabled);
      if(route==='ownerCampaigns'){
        if(!campaignsEnabled)fail(503,'Kampanyalar şu anda kapalı.');
        return readCampaigns(conn,businessId);
      }
      if(route==='ownerServiceImage')return readOwnerServiceImage(conn,businessId,input.serviceId);
      if(route==='ownerStaffImage')return readOwnerStaffImage(conn,businessId,input.resourceId);
      if(route==='ownerGallery')return listGallery(conn);
      if(route==='ownerMembership') return readMembership(conn,businessId);
      if(route==='ownerLevels') return readLevelDetails(conn,businessId);
      if(route==='ownerMarket')return readOwnerMarket(conn,businessId,member.businessSlug);
      if(route==='ownerAppointmentPolicy')return readAppointmentPolicy(conn,businessId);
      if(route==='ownerBookingMode')return readBookingMode(conn,businessId);
      if(route==='ownerReports') {
        const branchId=scope?.branchId??(input.branchId===undefined?undefined:await ownedBranch(conn,businessId,input.branchId));
        const includeFinance=(access.full || scope.cash) && plan?.features.finance!==false;
        return readOwnerReport(conn,businessId,input,branchId,undefined,{includeFinance,limitRetentionToBranch:!access.full});
      }
      if(route==='ownerAppointmentCash')return appointmentCash(conn,businessId,input.appointmentId);
      if(route==='ownerCashAppointments') {
        const branchId=scope?.branchId??await ownedBranch(conn,businessId,input.branchId);
        const [business]=await conn.query('SELECT COALESCE(br.time_zone,b.time_zone) zone FROM businesses b JOIN branches br ON br.business_id=b.id AND br.id=? WHERE b.id=?',[branchId,businessId]);
        const {anchor,start,end}=reportRange('day',input.date,business.zone);
        return {date:anchor,appointments:await cashAppointmentOptions(conn,businessId,branchId,new Date(start),new Date(end))};
      }
      if(route==='ownerCash'){
        const branchId=scope?.branchId??(input.branchId===undefined?undefined:await ownedBranch(conn,businessId,input.branchId));
        const [business]=await conn.query('SELECT COALESCE(br.time_zone,b.time_zone) zone FROM businesses b LEFT JOIN branches br ON br.business_id=b.id AND br.id=? WHERE b.id=?',[branchId??null,businessId]);
        const {anchor,first,last}=reportRange(input.period??'month',input.date,business.zone);
        return {anchor,first,last,...await cashLedger(conn,businessId,branchId,first,last,input.before)};
      }
      if(route==='ownerAgenda') {
        const branchId=scope?.branchId??(input.branchId===undefined?undefined:await ownedBranch(conn,businessId,input.branchId));
        const agenda=await memberAgenda(conn,member,{from:input.from,to:input.to,branchId},true);
        if(input.date===undefined && input.days===undefined) return agenda;
        return {...agenda,staffBlocks:await calendarStaffBlocks(conn,businessId,branchId,input)};
      }
      if(route==='ownerSchedule') return ownerSchedule(conn,member,method,input);
      if(route==='ownerBookingSlots') return ownerBookingSlots(conn,member,input);
      if(route==='ownerMoveSlots') return ownerMoveSlots(conn,member,input);
      if(route==='ownerCalendarSlots') {
        const branchId=scope?.branchId??await ownedBranch(conn,businessId,input.branchId);
        const staffId=input.staffId===undefined?undefined:id(input.staffId);
        return listRangeSlots(conn,{...input,branchId,staffId,slug:member.businessSlug});
      }
      return branchHours(conn,businessId,await ownedBranch(conn,businessId,input.branchId));
    });
  }
  const member=await authenticate(conn,token,browser);
  const businessId=member.business_id;
  await requireOwnerAccess(conn,member);
  const result=await transaction(conn,async()=>{
    // Serialize panel updates with booking and leave writes for the salon.
    const [business]=await conn.query('SELECT id FROM businesses WHERE id=? AND is_active FOR UPDATE',[businessId]);
    if(!business) fail(401,'Geçerli işletme oturumu gerekli.');
    const current=await authenticate(conn,token,browser,true);
    if(String(current.business_id)!==String(businessId)) fail(401,'Geçerli işletme oturumu gerekli.');
    const access=await requireOwnerAccess(conn,current,true);
    await requireRouteScope(conn,businessId,access,route,method,input);
    if(route==='ownerBookingMode')return saveBookingMode(conn,businessId,input);
    if(route==='ownerSupport' || route==='ownerSupportReply'){
      const actor={id:current.id,businessId,email:current.panelEmail,label:current.businessName};
      if(route==='ownerSupportReply')return replyToTicket(conn,input.ticketId,actor,input);
      return createTicket(conn,actor,input);
    }
    await requirePlanFeature(conn,businessId,route);
    if(route==='ownerCampaigns'){
      if(!campaignsEnabled)fail(503,'Kampanyalar şu anda kapalı.');
      return saveCampaign(conn,businessId,input);
    }
    if(route==='ownerCash')return recordCashEntry(conn,current,input);
    if(route==='ownerCashVoid')return voidCashEntry(conn,current,input);
    if(route==='ownerStaff') return saveStaff(conn,businessId,input);
    if(route==='ownerServices') return saveService(conn,businessId,input);
    if(route==='ownerServiceImage'){
      if(input.galleryId!==undefined || input.galleryVersion!==undefined)await requirePublishedSource(conn,input.galleryId,input.galleryVersion);
      return writeServiceImage(conn,businessId,input.serviceId,method,input.bytes);
    }
    if(route==='ownerStaffImage')return writeStaffImage(conn,businessId,input.resourceId,method,input.bytes);
    if(route==='ownerOnboarding') return completeOwnerOnboarding(conn,current);
    if(route==='ownerAdmins') return updateAdmin(conn,current,input);
    if(route==='ownerProfile') return saveProfile(conn,businessId,input);
    if(route==='ownerLevels') return setBusinessLevelPreference(conn,businessId,input,{locked:true});
    if(route==='ownerMarketWelcome'){
      const welcomeCredits=await grantPlanMarketGift(conn,businessId);
      return {...await readOwnerMarket(conn,businessId,current.businessSlug),welcomeCredits};
    }
    const marketWrites={ownerMarketPurchase:buyMarketProduct,ownerMarketEquip:equipMarketProduct,
      ownerMarketRent:buyMarketRental,ownerMarketRentalLook:selectRentalLook};
    if(Object.hasOwn(marketWrites,route)){
      if(route==='ownerMarketRentalLook')await selectRentalLook(conn,businessId,input);
      else await marketWrites[route](conn,businessId,input,current.panelEmail);
      return readOwnerMarket(conn,businessId,current.businessSlug);
    }
    if(route==='ownerAppointmentPolicy')return saveAppointmentPolicy(conn,businessId,input);
    if(route==='ownerLogo' || route==='ownerCover') return saveImage(conn,businessId,method,input,route==='ownerCover'?'cover':'logo');
    if(route==='ownerCard') return saveCardMode(conn,businessId,input.mode);
    if(route==='ownerBranch') return saveBranch(conn,businessId,input);
    if(route==='ownerSchedule') return ownerSchedule(conn,current,method,input);
    if(route==='ownerBookingComplete' || route==='ownerBookingNoShow'){
      return settleOwnerBooking(conn,current,input,route==='ownerBookingComplete'?'completed':'no_show',notifications);
    }
    if(route==='ownerBookings') {
      if(method==='POST') return createOwnerBooking(conn,current,input,secret,notifications,campaignsEnabled);
      return changeOwnerBooking(conn,current,input,method==='PATCH',notifications);
    }
    return saveBranchHours(conn,businessId,input);
  });
  if(route!=='ownerLevels')return result;
  // Scoring history can be large. Release the business write lock before reading it.
  return transaction(conn,async()=>{
    const current=await requireOwner(conn,await authenticate(conn,token,browser));
    if(String(current.business_id)!==String(businessId))fail(401,'Geçerli işletme oturumu gerekli.');
    return readLevelDetails(conn,businessId);
  });
}

module.exports={ownerApi,requireOwner};
