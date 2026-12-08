const {fail,salonSlug}=require('./common.cjs');
const {readCustomerSession}=require('./customer-account.cjs');
const {recordVerificationDelivery}=require('./platform-notifications.cjs');
const {requireOnlineSalon}=require('./booking-mode.cjs');

function bookingPhoneScope(slug,key) {
  if(typeof key!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(key) || Buffer.from(key,'base64url').toString('base64url')!==key) {
    fail(400,'Geçerli randevu işlem anahtarı gerekli.');
  }
  return 'booking:'+salonSlug(slug)+':'+key;
}

function profilePhoneScope(accountId) {
  return 'profile:'+accountId;
}

async function alreadyVerified(conn,verification,profile,phone) {
  return Boolean(profile && profile.phone===phone && await verification.isVerifiedProfile(conn,profile.id,phone));
}

async function phoneApi(conn,req,route,input,verification) {
  const {purpose,phone,challenge,code}=input;
  if(typeof phone!=='string' || !/^\+[1-9]\d{6,14}$/.test(phone)) fail(400,'Geçerli bir telefon numarası girin.');
  let scope,businessId=null;
  const profile=await readCustomerSession(conn,req);
  if(purpose==='profile'){
    if(input.slug!==undefined || input.bookingKey!==undefined) fail(400,'Geçersiz telefon doğrulama bilgisi.');
    if(!profile) fail(401,'Telefon doğrulamak için hesabınıza giriş yapın.');
    scope=profilePhoneScope(profile.id);
  }else if(purpose==='booking'){
    scope=bookingPhoneScope(input.slug,input.bookingKey);
    businessId=await requireOnlineSalon(conn,input.slug);
  }else fail(400,'Geçersiz telefon doğrulama işlemi.');

  if(route==='phoneStart'){
    if(!verification.required(phone) || await alreadyVerified(conn,verification,profile,phone)) return {required:false};
    const onDelivery=delivery=>recordVerificationDelivery(conn,{...delivery,
      businessId,destination:phone,channel:'sms',purpose:purpose==='booking'?'booking_sms':'profile_sms'});
    return {required:true,...await verification.begin(conn,{phone,scope,onDelivery})};
  }
  return verification.check(conn,{phone,scope,challenge,code});
}

module.exports={phoneApi,bookingPhoneScope,profilePhoneScope,alreadyVerified};
