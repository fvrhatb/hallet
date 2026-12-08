const {fail,salonSlug}=require('./common.cjs');

function bookingMode(row,{publicView=false}={}) {
  const phoneOnly=Number(row?.phone_only)===1;
  return {phoneOnly,phone:publicView&&!phoneOnly?null:row?.phone??null};
}

function requireOnlineBooking(mode) {
  if(!mode.phoneOnly)return;
  throw Object.assign(new Error('Bu işletme şu anda randevuları yalnızca telefonla alıyor.'),{
    status:409,code:'ONLINE_BOOKING_PAUSED',bookingMode:mode
  });
}

async function readBookingMode(conn,businessId,options) {
  const [row]=await conn.query('SELECT phone_only,phone FROM business_booking_modes WHERE business_id=?',[businessId]);
  return bookingMode(row,options);
}

async function requireOnlineSalon(conn,slug) {
  const [row]=await conn.query(`SELECT b.id,m.phone_only,m.phone FROM businesses b
    LEFT JOIN business_booking_modes m ON m.business_id=b.id WHERE b.slug=? AND b.is_active`,[salonSlug(slug)]);
  if(!row)fail(404,'Salon bulunamadı.');
  requireOnlineBooking(bookingMode(row,{publicView:true}));
  return row.id;
}

function dialablePhone(value) {
  if(value===null || value==='')return null;
  const message='Türkiye’ye ait geçerli bir cep veya sabit hat numarası girin.';
  if(typeof value!=='string' || value.length>40 || !/^[+\d().\s-]+$/.test(value))fail(400,message);
  const compact=value.replace(/[().\s-]/g,'');
  if(!compact && !value.trim())return null;
  let phone=compact;
  if(/^0090\d{10}$/.test(compact))phone='+'+compact.slice(2);
  else if(/^90\d{10}$/.test(compact))phone='+'+compact;
  else if(/^0?\d{10}$/.test(compact))phone='+90'+compact.slice(-10);
  if(!/^\+90[2-58]\d{9}$/.test(phone))fail(400,message);
  return phone;
}

async function saveBookingMode(conn,businessId,input) {
  if(typeof input.phoneOnly!=='boolean')fail(400,'Geçerli randevu modu seçin.');
  const phone=dialablePhone(input.phone);
  if(input.phoneOnly && !phone)fail(400,'Telefonla randevu modunu açmak için bir numara girin.');
  await conn.query(`INSERT INTO business_booking_modes (business_id,phone_only,phone) VALUES (?,?,?)
    ON DUPLICATE KEY UPDATE phone_only=VALUES(phone_only),phone=VALUES(phone)`,[businessId,Number(input.phoneOnly),phone]);
  return {phoneOnly:input.phoneOnly,phone};
}

module.exports={bookingMode,readBookingMode,saveBookingMode,requireOnlineBooking,requireOnlineSalon};
