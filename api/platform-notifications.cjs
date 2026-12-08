const {DateTime}=require('luxon');
const {fail,id,transaction}=require('./common.cjs');
const {notificationDeadline}=require('./appointment-notifications.cjs');

const pageSize=40;
const maxRetries=3;
const cooldownMs=60_000;
const statuses={
  all:'',pending:"status IN ('pending','processing')",sent:"status IN ('sent','delivered')",
  delivered:"status='delivered'",failed:"status='failed'",unknown:"status='unknown'",cancelled:"status='cancelled'"
};
const scopes={all:'',business:'businessId IS NOT NULL',platform:'businessId IS NULL'};
const mailPurposes={'customer-signup':'customer_signup_email','customer-signup-existing':'customer_existing_email',
  'business-signup':'business_signup_email'};
const retryMessages={
  outcome_unknown:'Teslim sonucu belirsiz. Yinelenen gönderimi önlemek için tekrar gönderilemiyor.',
  unsupported:'Yalnızca başarısız WhatsApp bildirimleri yeniden gönderilebilir.',
  provider_disabled:'WhatsApp gönderimi şu anda kapalı.',
  other_environment:'Bu bildirim farklı bir çalışma ortamında oluşturulmuş.',
  stale_appointment:'Randevu değişti, iptal edildi veya işletme ya da şube pasif.',
  expired:'Bu bildirimin gönderim süresi doldu.',
  recipient_ineligible:'Alıcının güncel numarası veya bildirim izni gönderime uygun değil.',
  retry_limit:'Bu bildirim için yeniden gönderim sınırına ulaşıldı.',
  retry_cooldown:'Yeniden göndermeden önce bir dakika bekleyin.'
};

function retryReason(row,notifications,environmentScope) {
  if(row.source==='verification') return row.status==='sent'?null:'verification_code';
  if(row.status==='unknown')return 'outcome_unknown';
  if(row.status!=='failed' || row.channel!=='whatsapp')return 'unsupported';
  if(environmentScope && row.environmentScope!==environmentScope)return 'other_environment';
  if(!notifications.enabled)return 'provider_disabled';
  if((row.businessActive!=null && !Number(row.businessActive)) || (row.branchActive!=null && !Number(row.branchActive)) ||
      row.appointmentStatus!=='confirmed' ||
      Number(row.currentVersion)!==Number(row.appointmentVersion) || +row.currentStart!==+row.eventStart)return 'stale_appointment';
  const deadline=notificationDeadline(row.purpose,row.createdAt,row.eventStart);
  if(!Number.isFinite(deadline) || deadline-+row.nowUtc<1000)return 'expired';
  if(!row.phone || row.phone!==row.customerPhone || !notifications.allows(row.phone))return 'recipient_ineligible';
  if(row.retryCount>=maxRetries)return 'retry_limit';
  if(row.lastRetryAt && +row.nowUtc-+row.lastRetryAt<cooldownMs)return 'retry_cooldown';
  return null;
}

function notificationItem(row,notifications,environmentScope) {
  const reason=retryReason(row,notifications,environmentScope);
  return {id:String(row.id),source:row.source,channel:row.channel,status:row.status,purpose:row.purpose,
    businessId:row.businessId==null?null:String(row.businessId),businessName:row.businessName,businessSlug:row.businessSlug,
    appointmentId:row.appointmentId==null?null:String(row.appointmentId),recipient:row.recipient,
    createdAt:row.createdAt,sentAt:row.sentAt,deliveredAt:row.deliveredAt,errorCode:row.errorCode,
    attempts:Number(row.attempts),retryCount:Number(row.retryCount),lastRetryAt:row.lastRetryAt,lastRetryBy:row.lastRetryBy,
    previousError:row.previousError,retryable:row.source==='appointment' && row.status==='failed' && reason===null,
    retryReason:row.status==='failed'||row.status==='unknown'?reason:null};
}

function readCursor(cursor) {
  if(cursor===undefined)return null;
  const match=typeof cursor==='string' && /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{6})~(appointment|verification)~([1-9]\d{0,19})$/.exec(cursor);
  if(!match || !DateTime.fromSQL(match[1],{zone:'UTC'}).isValid)fail(400,'Geçersiz bildirim sayfası.');
  return [match[1],match[2],BigInt(id(match[3]))];
}

const appointmentColumns=`o.id,'appointment' source,o.channel,o.status,o.reminder_key purpose,
  o.business_id businessId,b.name businessName,b.slug businessSlug,o.appointment_id appointmentId,o.branch_id branchId,
  CONCAT(_utf8mb4'•••• ',RIGHT(CONVERT(p.phone_e164 USING utf8mb4),4)) COLLATE utf8mb4_turkish_ci recipient,
  o.created_at_utc createdAt,o.sent_at_utc sentAt,o.delivered_at_utc deliveredAt,
  o.last_error_code errorCode,o.attempts,COALESCE(r.retry_number,0) retryCount,r.requested_at_utc lastRetryAt,
  r.actor_email lastRetryBy,r.previous_error_code previousError,o.appointment_version appointmentVersion,
  a.version currentVersion,a.status appointmentStatus,e.starts_at_utc eventStart,a.starts_at_utc currentStart,
  p.phone_e164 phone,c.phone_e164 customerPhone,b.is_active businessActive,br.is_active branchActive,
  COALESCE(js.environment_scope,'production') environmentScope`;
const appointmentJoins=`FROM reminder_outbox o
  JOIN businesses b ON b.id=o.business_id
  JOIN branches br ON br.id=o.branch_id AND br.business_id=o.business_id
  JOIN appointment_events e ON e.business_id=o.business_id AND e.branch_id=o.branch_id AND
    e.appointment_id=o.appointment_id AND e.appointment_version=o.appointment_version
  JOIN appointments a ON a.business_id=o.business_id AND a.branch_id=o.branch_id AND a.id=o.appointment_id
  JOIN customers c ON c.id=a.customer_id AND c.business_id=a.business_id
  LEFT JOIN appointment_notification_preferences p ON p.business_id=o.business_id AND p.branch_id=o.branch_id AND p.appointment_id=o.appointment_id
  LEFT JOIN integration_job_scope js ON js.whatsapp_job_id=o.id
  LEFT JOIN platform_notification_retries r ON r.outbox_id=o.id AND r.retry_number=(
    SELECT MAX(pr.retry_number) FROM platform_notification_retries pr WHERE pr.outbox_id=o.id)`;

async function listPlatformNotifications(conn,{channel='all',status='all',q='',scope='all',before}={},notifications,environmentScope) {
  if(!['all','whatsapp','sms','email'].includes(channel) || !Object.hasOwn(statuses,status) || !Object.hasOwn(scopes,scope)){
    fail(400,'Geçerli bir bildirim filtresi seçin.');
  }
  if(typeof q!=='string'||q.length>100)fail(400,'İşletme araması en fazla 100 karakter olabilir.');
  const cursor=readCursor(before),filters=[statuses[status],scopes[scope]].filter(Boolean),args=[];
  if(channel!=='all'){filters.push('channel=?');args.push(channel);}
  if(q.trim()){filters.push('(LOCATE(?,businessName)>0 OR LOCATE(?,businessSlug)>0)');args.push(q.trim(),q.trim());}
  if(cursor){filters.push('(createdAt,source,id)<(?,?,?)');args.push(...cursor);}
  const where=filters.length?` WHERE ${filters.join(' AND ')}`:'';
  const rows=await conn.query(`WITH delivery_history AS (
      SELECT ${appointmentColumns} ${appointmentJoins} WHERE o.channel='whatsapp'
      UNION ALL
      SELECT v.id,'verification',v.channel,v.status,v.purpose,v.business_id,b.name,b.slug,NULL,NULL,
        v.recipient_mask,v.created_at_utc,IF(v.status='sent',v.created_at_utc,NULL),NULL,
        v.error_code,1,0,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,b.is_active,NULL,NULL
      FROM verification_delivery_history v LEFT JOIN businesses b ON b.id=v.business_id
    )
    SELECT delivery_history.*,UTC_TIMESTAMP(6) nowUtc,DATE_FORMAT(createdAt,'%Y-%m-%d %H:%i:%s.%f') cursorTime
    FROM delivery_history${where} ORDER BY createdAt DESC,source DESC,id DESC LIMIT ${pageSize+1}`,args);
  const last=rows[pageSize-1];
  return {items:rows.slice(0,pageSize).map(row=>notificationItem(row,notifications,environmentScope)),
    nextCursor:rows.length>pageSize?`${last.cursorTime}~${last.source}~${last.id}`:null};
}

async function retryPlatformNotification(conn,value,actorEmail,notifications,environmentScope) {
  const outboxId=BigInt(id(value));
  const [locator]=await conn.query(`SELECT business_id businessId,branch_id branchId,appointment_id appointmentId
    FROM reminder_outbox WHERE id=? AND channel='whatsapp'`,[outboxId]);
  if(!locator)fail(404,'WhatsApp bildirimi bulunamadı.');
  return transaction(conn,async()=>{
    // Match the worker and booking changes: lock the appointment before the outbox.
    const [appointment]=await conn.query('SELECT id FROM appointments WHERE business_id=? AND branch_id=? AND id=? FOR UPDATE',
      [locator.businessId,locator.branchId,locator.appointmentId]);
    if(!appointment)fail(409,retryMessages.stale_appointment);
    const [row]=await conn.query(`SELECT ${appointmentColumns},UTC_TIMESTAMP(6) nowUtc
      ${appointmentJoins} WHERE o.id=? AND o.channel='whatsapp' FOR UPDATE`,[outboxId]);
    if(!row)fail(404,'WhatsApp bildirimi bulunamadı.');
    const reason=retryReason(row,notifications,environmentScope);
    if(reason)fail(409,retryMessages[reason]||retryMessages.unsupported);
    await conn.query(`INSERT INTO platform_notification_retries
      (outbox_id,retry_number,actor_email,previous_error_code,previous_attempts,previous_sent_at_utc)
      VALUES (?,?,?,?,?,?)`,[outboxId,Number(row.retryCount)+1,actorEmail,row.errorCode??null,row.attempts,row.sentAt??null]);
    await conn.query(`UPDATE reminder_outbox SET status='pending',available_at_utc=UTC_TIMESTAMP(6),last_error_code=NULL,
      sent_at_utc=NULL,delivered_at_utc=NULL,provider_message_id=NULL WHERE id=?`,[outboxId]);
    return {status:'pending'};
  });
}

function maskRecipient(channel,destination) {
  if(typeof destination!=='string')return '••••';
  if(channel==='sms')return '•••• '+destination.slice(-4);
  // Keep a minimal recipient hint without storing the mailbox or the domain.
  return (/^[a-z0-9]/i.exec(destination)?.[0]||'•')+'•••@••••';
}

async function recordVerificationDelivery(conn,{channel,purpose,businessId=null,destination,status,errorCode=null}) {
  try {
    await conn.query(`INSERT INTO verification_delivery_history (business_id,channel,purpose,recipient_mask,status,error_code)
      VALUES (?,?,?,?,?,?)`,[businessId,channel,purpose,maskRecipient(channel,destination),status,errorCode]);
  } catch {
    // A telemetry write must not invalidate a code the provider already accepted.
    console.error('verification_delivery_log_error');
  }
}

function trackVerificationMail(conn,sendCode,businessId) {
  if(typeof sendCode!=='function')return sendCode;
  return async input=>{
    const info={businessId,channel:'email',destination:input.email,
      purpose:mailPurposes[input.purpose]||'staff_google_email'};
    try {
      const result=await sendCode(input);
      await recordVerificationDelivery(conn,{...info,status:'sent'});
      return result;
    } catch(error) {
      const known=Number.isInteger(error?.responseCode)&&error.responseCode>=400&&error.responseCode<=599;
      await recordVerificationDelivery(conn,{...info,status:known?'failed':'unknown',
        errorCode:known?`smtp_${error.responseCode}`:'smtp_unconfirmed'});
      throw error;
    }
  };
}

module.exports={listPlatformNotifications,retryPlatformNotification,recordVerificationDelivery,trackVerificationMail};
