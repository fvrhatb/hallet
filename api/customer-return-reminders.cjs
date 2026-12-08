const {fail,transaction}=require('./common.cjs');
const {unbannedAccount}=require('./account-bans.cjs');

async function readCommunication(conn,accountId,scope){
  const [row]=await conn.query(`SELECT return_email_enabled_at_utc enabledAt FROM customer_communication_preferences
    WHERE account_id=? AND environment_scope=?`,[accountId,scope]);
  return {returnReminderEmail:Boolean(row?.enabledAt)};
}

async function saveCommunication(conn,accountId,scope,{returnReminderEmail}){
  if(typeof returnReminderEmail!=='boolean')fail(400,'E-posta tercihinizi açık veya kapalı olarak seçin.');
  await conn.query(`INSERT INTO customer_communication_preferences (account_id,environment_scope,return_email_enabled_at_utc)
    VALUES (?,?,IF(?,UTC_TIMESTAMP(6),NULL)) ON DUPLICATE KEY UPDATE
    return_email_enabled_at_utc=IF(VALUES(return_email_enabled_at_utc) IS NULL,NULL,
      COALESCE(return_email_enabled_at_utc,VALUES(return_email_enabled_at_utc)))`,[accountId,scope,returnReminderEmail]);
  return {returnReminderEmail};
}

const candidates=`FROM customer_communication_preferences p
  JOIN customer_accounts ca ON ca.id=p.account_id
  JOIN customer_appointments link ON link.account_id=ca.id
  JOIN appointments a ON a.id=link.appointment_id
  JOIN businesses b ON b.id=a.business_id AND b.is_active
  JOIN branches br ON br.business_id=a.business_id AND br.id=a.branch_id AND br.is_active
  JOIN appointment_items i ON i.business_id=a.business_id AND i.branch_id=a.branch_id AND i.appointment_id=a.id AND i.position=1
  JOIN offerings o ON o.business_id=i.business_id AND o.branch_id=i.branch_id AND o.id=i.offering_id AND o.is_active
  JOIN services s ON s.business_id=o.business_id AND s.id=o.service_id AND s.is_active
  JOIN telegram_appointment_scope env ON env.business_id=a.business_id AND env.branch_id=a.branch_id AND env.appointment_id=a.id
  WHERE p.environment_scope=? AND env.environment_scope=p.environment_scope
    AND a.status='completed' AND a.ends_at_utc<=TIMESTAMPADD(DAY,-21,UTC_TIMESTAMP(6))
    AND p.return_email_enabled_at_utc<=TIMESTAMPADD(DAY,21,a.ends_at_utc)
    AND ${unbannedAccount('customer','ca.id')}`;

const laterService=`FROM customer_appointments newer_link
      JOIN appointments newer ON newer.id=newer_link.appointment_id AND newer.business_id=a.business_id AND newer.starts_at_utc>=a.ends_at_utc
      JOIN appointment_items ni ON ni.business_id=newer.business_id AND ni.branch_id=newer.branch_id AND ni.appointment_id=newer.id AND ni.position=1
      JOIN offerings no ON no.business_id=ni.business_id AND no.branch_id=ni.branch_id AND no.id=ni.offering_id AND no.service_id=o.service_id
      JOIN telegram_appointment_scope newer_env ON newer_env.business_id=newer.business_id AND newer_env.branch_id=newer.branch_id AND newer_env.appointment_id=newer.id
      WHERE newer_link.account_id=ca.id AND newer_env.environment_scope=p.environment_scope`;

async function queueReturnReminders(conn,scope,limit){
  return conn.query(`INSERT INTO customer_return_mail (appointment_id,environment_scope,available_at_utc)
    SELECT a.id,p.environment_scope,TIMESTAMPADD(DAY,21,a.ends_at_utc) ${candidates}
    AND (a.ends_at_utc>TIMESTAMPADD(DAY,-22,UTC_TIMESTAMP(6)) OR EXISTS (
      SELECT 1 ${laterService} AND newer.status IN ('cancelled','no_show')
        AND newer.created_at_utc<=TIMESTAMPADD(DAY,22,a.ends_at_utc)
        AND EXISTS (SELECT 1 FROM appointment_events e WHERE e.business_id=newer.business_id AND e.branch_id=newer.branch_id
          AND e.appointment_id=newer.id AND e.appointment_version=newer.version
          AND e.status=newer.status AND e.occurred_at_utc>TIMESTAMPADD(DAY,-1,UTC_TIMESTAMP(6)))))
    AND NOT EXISTS (SELECT 1 ${laterService} AND newer.status='completed')
    AND NOT EXISTS (SELECT 1 FROM customer_return_mail q WHERE q.appointment_id=a.id)
    ORDER BY a.ends_at_utc,a.id LIMIT ? ON DUPLICATE KEY UPDATE appointment_id=VALUES(appointment_id)`,[scope,limit]);
}

async function details(conn,scope,appointmentId){
  const [row]=await conn.query(`SELECT a.id appointmentId,ca.email,b.slug businessSlug,b.name businessName,
    br.name branchName,i.service_name serviceName,
    (SELECT newer.status ${laterService} AND newer.status IN ('pending','confirmed','completed')
      ORDER BY newer.status='completed' DESC LIMIT 1) laterStatus,
    (SELECT r.name FROM appointment_item_resources ar
      JOIN resources r ON r.business_id=ar.business_id AND r.id=ar.resource_id AND r.kind='staff'
      WHERE ar.business_id=a.business_id AND ar.branch_id=a.branch_id AND ar.appointment_id=a.id AND ar.item_id=i.id
      ORDER BY ar.starts_at_utc,ar.resource_id LIMIT 1) staffName ${candidates} AND a.id=?`,[scope,appointmentId]);
  return row;
}

function smtpFailure(error,attempts){
  const code=error?.responseCode;
  if(!Number.isInteger(code)||code<400||code>=600||error.command==='QUIT')return {status:'unknown',code:'smtp_unconfirmed'};
  const retryAfter=code<500&&attempts<3?60*2**(attempts-1):null;
  return {status:retryAfter?'pending':'failed',code:`smtp_${code}`,retryAfter};
}

async function dispatch(conn,job,scope,mailer,isEnabled){
  const claimed=await conn.query(`UPDATE customer_return_mail SET status='processing',attempts=attempts+1,claimed_at_utc=UTC_TIMESTAMP(6)
    WHERE appointment_id=? AND environment_scope=? AND status='pending' AND attempts=? AND available_at_utc<=UTC_TIMESTAMP(6)`,
  [job.id,scope,job.attempts]);
  if(claimed.affectedRows!==1)return null;
  const attempts=Number(job.attempts)+1;
  return transaction(conn,async()=>{
    const [claim]=await conn.query(`SELECT appointment_id FROM customer_return_mail
      WHERE appointment_id=? AND status='processing' AND attempts=? FOR UPDATE`,[job.id,attempts]);
    if(!claim)return null;
    await conn.query('SELECT id FROM appointments WHERE id=? FOR UPDATE',[job.id]);
    // Adding a linked reservation requires a foreign-key lock on this account row.
    await conn.query('SELECT id FROM customer_accounts WHERE id=? FOR UPDATE',[job.accountId]);
    // Serialize delivery with changes to this account's consent. The durable claim above prevents a duplicate after a crash.
    await conn.query(`SELECT account_id FROM customer_communication_preferences WHERE account_id=? AND environment_scope=? FOR UPDATE`,
      [job.accountId,scope]);
    const row=await details(conn,scope,job.id);
    let outcome={status:'cancelled',code:'recipient_ineligible'};
    if(row?.laterStatus==='completed'){
      outcome={status:'cancelled',code:'already_returned'};
    }else if(row?.laterStatus){
      await conn.query(`UPDATE customer_return_mail SET status='pending',attempts=attempts-1,claimed_at_utc=NULL,
        available_at_utc=TIMESTAMPADD(MINUTE,5,UTC_TIMESTAMP(6)),last_error_code='later_booking_active'
        WHERE appointment_id=?`,[job.id]);
      return 'pending';
    }else if(row){
      if(!await isEnabled()){
        await conn.query(`UPDATE customer_return_mail SET status='pending',attempts=attempts-1,claimed_at_utc=NULL WHERE appointment_id=?`,[job.id]);
        return null;
      }
      try{
        const {laterStatus,...message}=row;
        const result=await mailer.sendReturnReminder(message,{local:scope==='local'});
        outcome=result?.accepted?.some(email=>typeof email==='string'&&email.toLowerCase()===row.email.toLowerCase())
          ?{status:'sent'}:{status:'unknown',code:'smtp_unconfirmed'};
      }catch(error){outcome=smtpFailure(error,attempts);}
    }
    await conn.query(`UPDATE customer_return_mail SET status=?,last_error_code=?,claimed_at_utc=NULL,
      available_at_utc=COALESCE(TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)),available_at_utc),
      sent_at_utc=IF(?='sent',UTC_TIMESTAMP(6),NULL) WHERE appointment_id=?`,
    [outcome.status,outcome.code??null,outcome.retryAfter??null,outcome.status,job.id]);
    return outcome.status;
  });
}

async function runCustomerReturnMail(conn,{mailer,environmentScope:scope,isEnabled=async()=>true,limit=12}){
  if(!Number.isInteger(limit)||limit<1||limit>100)throw new RangeError('Customer return mail limit must be 1–100');
  const counts={sent:0,pending:0,failed:0,unknown:0,cancelled:0};
  if(!mailer?.ready||!await isEnabled())return counts;
  const expired=await conn.query(`UPDATE customer_return_mail SET status='unknown',last_error_code='lease_expired',claimed_at_utc=NULL
    WHERE environment_scope=? AND status='processing' AND claimed_at_utc<=TIMESTAMPADD(MINUTE,-5,UTC_TIMESTAMP(6))`,[scope]);
  counts.unknown=expired.affectedRows;
  await queueReturnReminders(conn,scope,limit);
  const due=await conn.query(`SELECT q.appointment_id id,q.attempts,ca.account_id accountId FROM customer_return_mail q
    JOIN customer_appointments ca ON ca.appointment_id=q.appointment_id
    WHERE q.environment_scope=? AND q.status='pending' AND q.available_at_utc<=UTC_TIMESTAMP(6)
    ORDER BY q.available_at_utc,q.appointment_id LIMIT ?`,[scope,limit]);
  for(const job of due){
    if(!await isEnabled())break;
    const status=await dispatch(conn,job,scope,mailer,isEnabled);
    if(status)counts[status]++;
  }
  return counts;
}

module.exports={readCommunication,saveCommunication,queueReturnReminders,runCustomerReturnMail};
