const {createHash,createHmac} = require('node:crypto');
const {fail,id,instant,salonSlug,transaction} = require('./common.cjs');
const {planSlot,listSlots,listMoveSlots,requireSameTiming} = require('./availability.cjs');
const {createAppointmentNotifications,saveNotificationPreference} = require('./appointment-notifications.cjs');
const {awardEngagementBadges} = require('./special-badges.cjs');
const {policyJoin,policyColumns,appointmentPolicy,validateAppointmentPolicy,requireCurrentAppointmentPolicy} = require('./appointment-policy.cjs');
const {loadCampaigns,priceQuote,movePriceQuote}=require('./campaigns.cjs');
const {bookedPrice,requirePriceApproval}=require('./booking-price.cjs');
const {bookingMode,readBookingMode,requireOnlineBooking}=require('./booking-mode.cjs');
const hash=value=>createHash('sha256').update(value).digest();
function tokenFormat(value) {
  return typeof value==='string' && /^[\w-]{43}$/.test(value) && Buffer.from(value,'base64url').toString('base64url')===value;
}
function keyFor(secret,businessId,key) {
  return createHmac('sha256',secret).update('manage:'+businessId+':'+key).digest('base64url');
}
function deadlineTime(startsAt,notice){
  return +startsAt-notice*60000;
}
function canManageAppointment(row,notice,now=Date.now()) {
  return ['pending','confirmed'].includes(row.status) && +row.starts_at_utc>now && notice!==null && now<=deadlineTime(row.starts_at_utc,notice);
}
const publicBookingMode=row=>bookingMode({phone_only:row.booking_phone_only,phone:row.booking_phone},{publicView:true});
function view(row,owner=false) {
  const now=Date.now();
  const mode=publicBookingMode(row);
  const asDeadline=notice=>notice==null?null:new Date(deadlineTime(row.starts_at_utc,notice)).toISOString();
  return {id:String(row.id),version:row.version,status:row.status,startsAt:row.starts_at_utc,endsAt:row.ends_at_utc,
    businessSlug:row.slug,businessName:row.business_name,branchId:String(row.branch_id),branchName:row.branch_name,
    address:row.address,timeZone:row.time_zone,offeringId:String(row.offering_id),serviceName:row.service_name,
    staffId:row.staff_id==null?null:String(row.staff_id),staffName:row.staff_name,durationMinutes:row.duration_minutes,
    price:row.price_amount,currency:row.currency_code,priceMode:row.price_mode,priceNote:row.price_note,priceQuote:bookedPrice(row),
    appointmentPolicy:appointmentPolicy(row),appointmentDeadlines:{cancelAt:asDeadline(row.cancel_notice),changeAt:asDeadline(row.change_notice)},
    canCancel:canManageAppointment(row,owner?0:row.cancel_notice,now),
    canChange:(owner || !mode.phoneOnly) && canManageAppointment(row,owner?0:row.change_notice,now),
    ...(owner?{}:{bookingMode:mode})};
}
const bookingDetails=`SELECT a.*,b.slug,b.name business_name,br.name branch_name,br.address,COALESCE(br.time_zone,b.time_zone) time_zone,
    bm.phone_only booking_phone_only,bm.phone booking_phone,
    ${policyColumns},staff.id staff_id,staff.name staff_name,
    i.id item_id,i.offering_id,i.service_name,i.price_amount,i.price_mode,i.price_note,i.currency_code,i.duration_minutes,i.buffer_before_minutes,i.buffer_after_minutes,
    cp.campaign_id,cp.snapshot campaign_snapshot
    FROM appointments a
    JOIN businesses b ON b.id=a.business_id JOIN branches br ON br.id=a.branch_id AND br.business_id=a.business_id
    LEFT JOIN business_booking_modes bm ON bm.business_id=b.id
    ${policyJoin}
    JOIN appointment_items i ON i.appointment_id=a.id AND i.business_id=a.business_id AND i.branch_id=a.branch_id AND i.position=1
    LEFT JOIN appointment_campaign_prices cp ON cp.business_id=i.business_id AND cp.branch_id=i.branch_id AND cp.appointment_id=i.appointment_id AND cp.item_id=i.id
    LEFT JOIN resources staff ON staff.business_id=a.business_id AND staff.id=(
      SELECT ar.resource_id FROM appointment_item_resources ar
      JOIN resources r ON r.business_id=ar.business_id AND r.id=ar.resource_id
      WHERE ar.business_id=a.business_id AND ar.branch_id=a.branch_id AND ar.appointment_id=a.id AND ar.item_id=i.id AND r.kind='staff'
      ORDER BY ar.starts_at_utc,ar.resource_id LIMIT 1)`;
const validToken='token_digest=? AND revoked_at_utc IS NULL AND expires_at_utc>UTC_TIMESTAMP(6)';
const customerScope=' JOIN customer_appointments ca ON ca.appointment_id=a.id WHERE ca.account_id=?';
const upcoming="a.status IN ('pending','confirmed') AND a.starts_at_utc>UTC_TIMESTAMP(6)";
const pageSize=24;
async function findBooking(conn,sql,params,lock) {
  const [row]=await conn.query(bookingDetails+sql+(lock?' FOR UPDATE':''),params);
  if(!row) fail(404,'Randevu bulunamadı.');
  return row;
}
function lookup(conn,token,lock=false,slug) {
  if(!tokenFormat(token)) fail(404,'Randevu bulunamadı.');
  return findBooking(conn,` JOIN appointment_manage_tokens t ON a.id=t.appointment_id AND a.business_id=t.business_id AND a.branch_id=t.branch_id
    WHERE ${validToken}${slug?' AND b.slug=?':''}`,slug?[hash(token),slug]:[hash(token)],lock);
}
function ownedBooking(conn,businessId,appointmentId,lock=false) {
  return findBooking(conn,' WHERE a.business_id=? AND a.id=?',[businessId,id(appointmentId)],lock);
}
function accountBooking(conn,accountId,appointmentId,lock=false) {
  return findBooking(conn,customerScope+' AND a.id=?',[id(accountId),id(appointmentId)],lock);
}
async function listCustomerBookings(conn,accountId,input) {
  if(!['upcoming','past'].includes(input.kind)) fail(400,'Geçerli randevu grubu seçin.');
  const key=id(accountId),future=input.kind==='upcoming';
  const direction=future?'ASC':'DESC',operator=future?'>':'<';
  let filter=future?' AND ('+upcoming+')':' AND NOT ('+upcoming+')';
  const params=[key];
  if(input.cursor!==undefined){
    const [after]=await conn.query('SELECT a.starts_at_utc,a.id FROM appointments a'+customerScope+' AND a.id=?',[key,id(input.cursor)]);
    if(!after) fail(404,'Randevu bulunamadı.');
    filter+=' AND (a.starts_at_utc '+operator+' ? OR (a.starts_at_utc=? AND a.id '+operator+' ?))';
    params.push(after.starts_at_utc,after.starts_at_utc,after.id);
  }
  const rows=await conn.query(bookingDetails+customerScope+filter+
    ' ORDER BY a.starts_at_utc '+direction+', a.id '+direction+' LIMIT '+(pageSize+1),params);
  const bookings=rows.slice(0,pageSize).map(row=>view(row));
  return {bookings,nextCursor:rows.length>pageSize?bookings.at(-1).id:null};
}
async function assign(conn,p,appointment,item) {
  for(const r of p.assignments) {
    const scope=[p.businessId,p.branchId,appointment,item];
    await conn.query(`INSERT INTO appointment_item_resources (business_id,branch_id,appointment_id,item_id,offering_id,resource_id,starts_at_utc,ends_at_utc)
      VALUES (?,?,?,?,?,?,?,?)`,[...scope,p.offering.id,r.resourceId,r.startsAt,r.endsAt]);
    await conn.query(`INSERT INTO resource_occupancies (business_id,branch_id,appointment_id,item_id,resource_id,starts_at_utc,ends_at_utc,occupancy_kind)
      VALUES (?,?,?,?,?,?,?,'appointment')`,[...scope,r.resourceId,r.startsAt,r.endsAt]);
  }
}
async function record(conn,scope,version,type,status,start,end,memberId,notifications=createAppointmentNotifications()) {
  await conn.query(`INSERT INTO appointment_events (business_id,branch_id,appointment_id,appointment_version,event_type,status,starts_at_utc,ends_at_utc,actor_kind,actor_membership_id)
    VALUES (?,?,?,?,?,?,?,?,?,?)`,[...scope,version,type,status,start,end,memberId==null?'customer':'member',memberId??null]);
  await conn.query(`UPDATE reminder_outbox SET status='cancelled',lease_token=NULL,lease_until_utc=NULL
    WHERE business_id=? AND branch_id=? AND appointment_id=? AND appointment_version<?
      AND (status='pending' OR (status='processing' AND channel='sms'))`,[...scope,version]);
  await notifications.queue(conn,{scope,version,type,status,start});
}
function bookingRequest(input) {
  const branchId=id(input.branchId),offeringId=id(input.offeringId),staffId=input.staffId==null?null:id(input.staffId);
  const startsAt=instant(input.startsAt).toISOString(),key=input.idempotencyKey;
  const rawName=input.customer?.name,phone=input.customer?.phone;
  if(typeof rawName!=='string'||!rawName.trim()||rawName.length>160||typeof phone!=='string'||!/^\+[1-9]\d{6,14}$/.test(phone)) fail(400,'Ad ve uluslararası biçimde telefon gerekli.');
  if(!tokenFormat(key)) fail(400,'Idempotency-Key için base64url biçiminde 32 rastgele bayt gerekli.');
  return {branchId,offeringId,staffId,startsAt,key,name:rawName.trim(),phone,priceRevision:input.priceRevision};
}
async function createAppointment(conn,businessId,slug,{branchId,offeringId,staffId,startsAt,key,name,phone,expectedPolicy,priceRevision},secret,memberId,accountId,
  {verifyContact,notifications,optIn=false,campaignsEnabled=false}={}) {
  const owner=memberId!=null,source=owner?'phone':'web';
  const fingerprint=[branchId,offeringId,staffId,startsAt,name,phone];
  if(accountId!=null) fingerprint.push(accountId);
  const request=hash(JSON.stringify(fingerprint));
  const token=keyFor(secret,businessId,key),keyDigest=hash(key);
  const [previous]=await conn.query('SELECT id,source,request_hash FROM appointments WHERE business_id=? AND idempotency_key=?',[businessId,keyDigest]);
  if(previous) {
    if(previous.source!==source || !previous.request_hash.equals(request)) fail(409,'Bu istek anahtarı daha önce kullanıldı.');
    if(owner) {
      const [active]=await conn.query(`SELECT 1 FROM appointment_manage_tokens WHERE ${validToken}
        AND business_id=? AND appointment_id=?`,[hash(token),businessId,previous.id]);
      return {...view(await ownedBooking(conn,businessId,previous.id),true),manageToken:active?token:null};
    }
    return {...view(await lookup(conn,token)),manageToken:token};
  }
  if(!owner)requireOnlineBooking(await readBookingMode(conn,businessId,{publicView:true}));
  if(expectedPolicy)await requireCurrentAppointmentPolicy(conn,businessId,branchId,expectedPolicy);
  if(verifyContact) await verifyContact(phone);
  const p=await planSlot(conn,{slug,branchId,offeringId,staffId,startsAt});
  const o=p.offering;
  let quote;
  if(campaignsEnabled || priceRevision!==undefined) {
    const context=campaignsEnabled?await loadCampaigns(conn,businessId,{timeZone:o.business_time_zone}):{timeZone:o.zone,rules:[]};
    quote=priceQuote(context,o,{startsAt:p.startsAt,now:new Date()});
    requirePriceApproval(quote,priceRevision,Boolean(quote.campaign));
  }
  // A shared or unverified phone is never an authorization to open an existing customer's card.
  const customers=await conn.query('SELECT id,is_booking_blocked FROM customers WHERE business_id=? AND phone_e164=? AND BINARY display_name=BINARY ? ORDER BY id LIMIT 2',[businessId,phone,name]);
  if(customers.some(c=>c.is_booking_blocked)) fail(403,'Randevu için salonla iletişime geçin.');
  const customer=customers.length===1 ? customers[0].id : (await conn.query('INSERT INTO customers (business_id,display_name,phone_e164) VALUES (?,?,?)',[businessId,name,phone])).insertId;
  const result=await conn.query(`INSERT INTO appointments (business_id,branch_id,customer_id,source,idempotency_key,request_hash,starts_at_utc,ends_at_utc)
    VALUES (?,?,?,?,?,?,?,?)`,[businessId,branchId,customer,source,keyDigest,request,p.startsAt,p.endsAt]);
  if(accountId!=null) await conn.query('INSERT INTO customer_appointments (appointment_id,account_id) VALUES (?,?)',[result.insertId,accountId]);
  const scope=[businessId,branchId,result.insertId];
  const item=await conn.query(`INSERT INTO appointment_items (business_id,branch_id,appointment_id,offering_id,position,service_name,duration_minutes,
    buffer_before_minutes,buffer_after_minutes,price_mode,price_amount,price_note,currency_code,starts_at_utc,ends_at_utc) VALUES (?,?,?,?,1,?,?,?,?,?,?,?,?,?,?)`,
    [...scope,o.id,o.service_name,o.duration_minutes,o.buffer_before_minutes,o.buffer_after_minutes,o.price_mode,quote?quote.price:o.price_amount,o.price_note,o.currency_code,p.startsAt,p.endsAt]);
  if(quote?.snapshot) {
    await conn.query(`INSERT INTO appointment_campaign_prices (business_id,branch_id,appointment_id,item_id,offering_id,campaign_id,snapshot,discount_amount)
      VALUES (?,?,?,?,?,?,?,?)`,[...scope,item.insertId,o.id,quote.snapshot.rule.id,JSON.stringify(quote.snapshot),quote.discount]);
  }
  await assign(conn,p,result.insertId,item.insertId);
  if(optIn) await saveNotificationPreference(conn,scope,{phone,optIn});
  await record(conn,scope,1,'created','confirmed',p.startsAt,p.endsAt,memberId,notifications);
  await conn.query('INSERT INTO appointment_manage_tokens (business_id,branch_id,appointment_id,token_digest,expires_at_utc) VALUES (?,?,?,?,?)',[...scope,hash(token),new Date(+p.endsAt+86400000)]);
  return {...view(await lookup(conn,token),owner),manageToken:token};
}
async function createBooking(conn,input,secret,accountId,options) {
  const slug=salonSlug(input.slug),request=bookingRequest(input);
  if(input.appointmentPolicy!==undefined)request.expectedPolicy=validateAppointmentPolicy(input.appointmentPolicy);
  const accountKey=accountId==null?undefined:id(accountId);
  return transaction(conn,async()=>{
    const [business]=await conn.query('SELECT id FROM businesses WHERE slug=? AND is_active FOR UPDATE',[slug]);
    if(!business) fail(404,'Salon bulunamadı.');
    return createAppointment(conn,business.id,slug,request,secret,undefined,accountKey,options);
  });
}
function createOwnerBooking(conn,member,input,secret,notifications,campaignsEnabled) {
  return createAppointment(conn,member.business_id,member.businessSlug,bookingRequest(input),secret,member.id,undefined,{notifications,campaignsEnabled});
}
async function readBooking(conn,token,slug) { return view(await lookup(conn,token,false,slug)); }
function requireManageable(row,operation='change',owner=false) {
  if(!owner && operation==='change')requireOnlineBooking(publicBookingMode(row));
  const notice=owner?0:operation==='change'?row.change_notice:row.cancel_notice;
  const now=Date.now();
  if(canManageAppointment(row,notice,now))return;
  if(!canManageAppointment(row,0,now))fail(409,'Yalnızca başlangıç saati geçmemiş aktif randevular düzenlenebilir veya iptal edilebilir.');
  const action=operation==='change'?'değişiklik':'iptal';
  if(notice===null)fail(409,`İşletme çevrimiçi ${action} işlemini kapattı. Salonla iletişime geçin.`);
  fail(409,`Çevrimiçi ${action} için randevuya en az ${notice} dakika kalmalı. Salonla iletişime geçin.`);
}
function listReplacementSlots(conn,row,input,options) {
  return listSlots(conn,{slug:row.slug,branchId:row.branch_id,offeringId:row.offering_id,
    date:input.date,staffId:input.staffId??row.staff_id,excludeAppointmentId:row.id},options);
}
async function replacementSlots(conn,token,input,slug) {
  const row=await lookup(conn,token,false,slug);
  requireManageable(row);
  return listReplacementSlots(conn,row,input,{includeStatus:true});
}
async function accountReplacementSlots(conn,accountId,appointmentId,input) {
  const row=await accountBooking(conn,accountId,appointmentId);
  requireManageable(row);
  return listReplacementSlots(conn,row,input,{includeStatus:true});
}
async function requireOneService(conn,scope) {
  const [counts]=await conn.query('SELECT COUNT(*) n FROM appointment_items WHERE business_id=? AND branch_id=? AND appointment_id=?',scope);
  if(Number(counts.n)!==1) fail(409,'Birden fazla hizmeti taşımak için salonla iletişime geçin.');
}
async function ownerBookingSlots(conn,member,input) {
  if(input.appointmentId===undefined) {
    return listSlots(conn,{slug:member.businessSlug,branchId:input.branchId,offeringId:input.offeringId,staffId:input.staffId,date:input.date});
  }
  const row=await ownedBooking(conn,member.business_id,input.appointmentId);
  requireManageable(row,'change',true);
  await requireOneService(conn,[row.business_id,row.branch_id,row.id]);
  return listReplacementSlots(conn,row,input);
}
function requireVersion(version) {
  if(!Number.isSafeInteger(version)||version<1) fail(400,'Güncel randevu sürümü gerekli.');
}
async function ownerMoveSlots(conn,member,input) {
  const version=typeof input.version==='string' && /^[1-9]\d*$/.test(input.version)?Number(input.version):NaN;
  requireVersion(version);
  const row=await ownedBooking(conn,member.business_id,input.appointmentId);
  if(row.version!==version) fail(409,'Randevu değişti. Güncel sürümü alın.');
  requireManageable(row,'change',true);
  await requireOneService(conn,[row.business_id,row.branch_id,row.id]);
  return listMoveSlots(conn,input,row);
}
async function changeAppointment(conn,row,input,move,{memberId,token,accountId,notifications}) {
  const owner=memberId!=null;
  if(row.version!==input.version) fail(409,'Randevu değişti. Güncel sürümü alın.');
  requireManageable(row,move?'change':'cancel',owner);
  const scope=[row.business_id,row.branch_id,row.id],next=row.version+1;
  let start=row.starts_at_utc,end=row.ends_at_utc,status='cancelled';
  let plan,quote;
  if(move) {
    const startsAt=owner && input.startsAt===undefined && input.staffId!=null?start.toISOString():input.startsAt;
    plan=await planSlot(conn,{slug:row.slug,branchId:row.branch_id,offeringId:row.offering_id,startsAt,
      staffId:input.staffId??row.staff_id,excludeAppointmentId:row.id});
    requireSameTiming(row,plan.offering);
    await requireOneService(conn,scope);
    if(row.campaign_snapshot) {
      quote=movePriceQuote(row,plan.offering,{startsAt:plan.startsAt});
      requirePriceApproval(quote,input.priceRevision,Number(quote.price)!==Number(row.price_amount),row.price_amount);
    }
  }
  await conn.query('DELETE FROM resource_occupancies WHERE business_id=? AND branch_id=? AND appointment_id=?',scope);
  if(plan) {
    await conn.query('DELETE FROM appointment_item_resources WHERE business_id=? AND branch_id=? AND appointment_id=?',scope);
    start=plan.startsAt; end=plan.endsAt; status=row.status;
    await conn.query('UPDATE appointment_items SET starts_at_utc=?,ends_at_utc=? WHERE business_id=? AND branch_id=? AND appointment_id=? AND id=?',[start,end,...scope,row.item_id]);
    if(quote?.snapshot) {
      await conn.query('UPDATE appointment_items SET price_amount=? WHERE business_id=? AND branch_id=? AND appointment_id=? AND id=?',[quote.price,...scope,row.item_id]);
      await conn.query(`UPDATE appointment_campaign_prices SET snapshot=?,discount_amount=?
        WHERE business_id=? AND branch_id=? AND appointment_id=? AND item_id=?`,[JSON.stringify(quote.snapshot),quote.discount,...scope,row.item_id]);
    }
    await assign(conn,plan,row.id,row.item_id);
    const expiresAt=new Date(+end+86400000);
    if(owner || accountId!=null) {
      await conn.query(`UPDATE appointment_manage_tokens SET expires_at_utc=? WHERE business_id=? AND branch_id=? AND appointment_id=?
        AND revoked_at_utc IS NULL AND expires_at_utc>UTC_TIMESTAMP(6)`,[expiresAt,...scope]);
    } else await conn.query('UPDATE appointment_manage_tokens SET expires_at_utc=? WHERE token_digest=?',[expiresAt,hash(token)]);
    await conn.query('UPDATE appointments SET starts_at_utc=?,ends_at_utc=?,version=? WHERE business_id=? AND branch_id=? AND id=?',[start,end,next,...scope]);
  } else {
    await conn.query("UPDATE appointments SET status='cancelled',version=? WHERE business_id=? AND branch_id=? AND id=?",[next,...scope]);
  }
  await record(conn,scope,next,move?'rescheduled':'status_changed',status,start,end,memberId,notifications);
  if(owner) return view(await ownedBooking(conn,row.business_id,row.id),true);
  if(accountId!=null) return view(await accountBooking(conn,accountId,row.id));
  return view(await lookup(conn,token));
}
async function change(conn,token,input,move,notifications,slug) {
  requireVersion(input.version);
  if(!tokenFormat(token)) fail(404,'Randevu bulunamadı.');
  // Resolve the business before starting the transaction so availability reads start after the lock.
  const domainScope=slug?' AND business_id=(SELECT id FROM businesses WHERE slug=?)':'';
  const [scope]=await conn.query(`SELECT business_id FROM appointment_manage_tokens WHERE ${validToken}${domainScope}`,
    slug?[hash(token),slug]:[hash(token)]);
  if(!scope) fail(404,'Randevu bulunamadı.');
  return transaction(conn,async()=>{
    await conn.query('SELECT id FROM businesses WHERE id=? FOR UPDATE',[scope.business_id]);
    const row=await lookup(conn,token,true,slug);
    return changeAppointment(conn,row,input,move,{token,notifications});
  });
}
async function changeOwnerBooking(conn,member,input,move,notifications) {
  requireVersion(input.version);
  const row=await ownedBooking(conn,member.business_id,input.appointmentId,true);
  return changeAppointment(conn,row,input,move,{memberId:member.id,notifications});
}
async function settleOwnerBooking(conn,member,input,status,notifications) {
  requireVersion(input.version);
  const row=await ownedBooking(conn,member.business_id,input.appointmentId,true);
  if(row.version!==input.version)fail(409,'Randevu değişti. Güncel sürümü alın.');
  if(row.status!=='confirmed' || +row.ends_at_utc>Date.now())fail(409,'Yalnızca süresi bitmiş onaylı randevuların sonucu kaydedilebilir.');
  const scope=[row.business_id,row.branch_id,row.id], next=row.version+1;
  await conn.query('UPDATE appointments SET status=?,version=? WHERE business_id=? AND branch_id=? AND id=?',[status,next,...scope]);
  await record(conn,scope,next,'status_changed',status,row.starts_at_utc,row.ends_at_utc,member.id,notifications);
  if(status==='completed')await awardEngagementBadges(conn,row.business_id);
  return {id:String(row.id),status,version:next};
}
async function changeCustomerBooking(conn,accountId,appointmentId,input,move,notifications) {
  requireVersion(input.version);
  const accountKey=id(accountId),appointmentKey=id(appointmentId);
  const [scope]=await conn.query('SELECT a.business_id FROM appointments a'+customerScope+' AND a.id=?',[accountKey,appointmentKey]);
  if(!scope) fail(404,'Randevu bulunamadı.');
  return transaction(conn,async()=>{
    await conn.query('SELECT id FROM businesses WHERE id=? FOR UPDATE',[scope.business_id]);
    const row=await accountBooking(conn,accountKey,appointmentKey,true);
    return changeAppointment(conn,row,input,move,{accountId:accountKey,notifications});
  });
}
module.exports={createBooking,readBooking,replacementSlots,moveBooking:(c,t,i,n,s)=>change(c,t,i,true,n,s),cancelBooking:(c,t,i,n,s)=>change(c,t,i,false,n,s),
  createOwnerBooking,ownerBookingSlots,ownerMoveSlots,changeOwnerBooking,settleOwnerBooking,listCustomerBookings,
  readCustomerBooking:async(c,a,b)=>view(await accountBooking(c,a,b)),accountReplacementSlots,changeCustomerBooking};
