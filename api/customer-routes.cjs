const {fail}=require('./common.cjs');
const {requestSignup,verifySignup,loginCustomer,readCustomerSession,setCustomerSession,clearCustomerSession,saveCustomerProfile}=require('./customer-account.cjs');
const {listCustomerBookings,readCustomerBooking,accountReplacementSlots,changeCustomerBooking}=require('./bookings.cjs');
const {profilePhoneScope}=require('./phone-routes.cjs');
const {customerPanels,replaceLinkedStaffSessions}=require('./staff.cjs');
const {ensureBrowser}=require('./browser-auth.cjs');
const {announcementFeed}=require('./platform-announcements.cjs');
const {readCommunication,saveCommunication}=require('./customer-return-reminders.cjs');

function requireCustomerOrigin(req) {
  let origin;
  try {origin=new URL(req.headers.origin);}catch{fail(403,'Bu istek Hallet sayfasından gönderilmeli.');}
  const local=['127.0.0.1','localhost','[::1]'].includes(origin.hostname);
  if(origin.origin!==req.headers.origin || origin.host!==req.headers.host?.toLowerCase() ||
    (origin.protocol!=='https:' && !(local && origin.protocol==='http:'))) fail(403,'Bu istek Hallet sayfasından gönderilmeli.');
}

async function requireCustomer(conn,req) {
  const profile=await readCustomerSession(conn,req);
  if(!profile) fail(401,'Müşteri hesabına giriş yapın.');
  return profile;
}

async function customerApi(conn,req,res,route,input,{secret,mailer,appointmentId,phoneVerification,notifications,platform,environmentScope}) {
  if(route==='customerSession') return {profile:await readCustomerSession(conn,req,{includeAvatar:true})};
  if(route==='customerPanels'){
    const profile=await readCustomerSession(conn,req);
    return {businesses:profile?await customerPanels(conn,profile.id):[]};
  }
  if(route==='customerRegister'){
    if(!mailer.ready) fail(503,'Doğrulama e-postası şu anda gönderilemiyor.');
    return {sent:true,...await requestSignup(conn,input,secret,mailer.sendCode)};
  }
  if(route==='customerVerify' || route==='customerLogin'){
    const browser=await ensureBrowser(conn,req,res);
    const {profile,passwordHash}=route==='customerVerify'?{profile:await verifySignup(conn,input,secret)}:
      await loginCustomer(conn,input,{includeCredential:true,includeAvatar:true});
    await setCustomerSession(conn,req,res,profile.id,browser,{passwordHash,onOpen:async()=>{
      await platform?.reconcileCustomer(conn,browser,profile.id);
      if(route==='customerLogin')await replaceLinkedStaffSessions(conn,browser,profile.id);
    }});
    return {profile};
  }
  if(route==='customerLogout'){
    await clearCustomerSession(conn,req,res);
    return {profile:null};
  }
  const profile=await requireCustomer(conn,req);
  if(route==='customerCommunication'){
    const preferences=req.method==='GET'?await readCommunication(conn,profile.id,environmentScope)
      :await saveCommunication(conn,profile.id,environmentScope,input);
    return {email:profile.email,...preferences};
  }
  if(route==='customerAnnouncements')return announcementFeed(conn,'customer',profile.id,input);
  if(route==='customerProfile'){
    const {phoneChallenge,...details}=input;
    const scope=profilePhoneScope(profile.id);
    const beforeSave=async (phone,current)=>{
      if(phone && phoneVerification.required(phone)){
        if(phone===current && await phoneVerification.isVerifiedProfile(conn,profile.id,phone)) return;
        await phoneVerification.requireApproved(conn,{phone,scope,challenge:phoneChallenge});
        await phoneVerification.rememberVerifiedProfile(conn,profile.id,phone);
      }else if(phone!==current){
        await phoneVerification.rememberVerifiedProfile(conn,profile.id,null);
      }
    };
    return {profile:await saveCustomerProfile(conn,profile.id,details,{beforeSave,includeAvatar:true})};
  }
  if(route==='customerBookings') return listCustomerBookings(conn,profile.id,input);
  if(route==='customerAvailability') return accountReplacementSlots(conn,profile.id,appointmentId,input);
  if(req.method==='GET') return readCustomerBooking(conn,profile.id,appointmentId);
  return changeCustomerBooking(conn,profile.id,appointmentId,input,req.method==='PATCH',notifications);
}

module.exports={customerApi,requireCustomer,requireCustomerOrigin};
