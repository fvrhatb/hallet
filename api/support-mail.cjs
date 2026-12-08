const {id}=require('./common.cjs');
const {notificationAddress}=require('./support-tickets.cjs');
const {jobScope}=require('./integration-job-scope.cjs');

const retryLimit=3;
const mailReady=mailer=>Boolean(mailer?.ready&&typeof mailer.sendSupportReply==='function');

async function readStatus(conn,messageId){
  const [row]=await conn.query('SELECT status FROM support_reply_mail WHERE message_id=?',[messageId]);
  return row?.status??null;
}

async function expireClaims(conn,scope){
  const result=await conn.query("UPDATE support_reply_mail SET status='unknown',last_error_code='lease_expired',claimed_at_utc=NULL "+
    "WHERE status='processing' AND claimed_at_utc<=TIMESTAMPADD(MINUTE,-5,UTC_TIMESTAMP(6))"+scope.filter,scope.params);
  return result.affectedRows;
}

function rejection(error,attempts){
  const code=error?.responseCode;
  if(error?.code==='SUPPORT_MAIL_INPUT')return {status:'failed',code:'invalid_support_reply'};
  if(!Number.isInteger(code)||code<400||code>=600||error.command==='QUIT'){
    return {status:'unknown',code:'smtp_unconfirmed'};
  }
  const retryAfter=code<500&&attempts<retryLimit?60*2**(attempts-1):null;
  return {status:retryAfter?'pending':'failed',code:'smtp_'+code,retryAfter};
}

async function finish(conn,messageId,attempts,{status,code=null,retryAfter=null}){
  const changed=await conn.query("UPDATE support_reply_mail SET status=?,last_error_code=?,claimed_at_utc=NULL,"+
    "available_at_utc=COALESCE(TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)),available_at_utc),"+
    "sent_at_utc=IF(?='sent',UTC_TIMESTAMP(6),NULL) WHERE message_id=? AND status='processing' AND attempts=?",
  [status,code,retryAfter,status,messageId,attempts]);
  return changed.affectedRows===1?status:readStatus(conn,messageId);
}

async function dispatchSupportReply(conn,mailer,value,{environmentScope,isEnabled=async()=>true}={}){
  const messageId=BigInt(id(value));
  if(!mailReady(mailer)||!await isEnabled())return readStatus(conn,messageId);
  const scope=jobScope('support',environmentScope,'support_reply_mail.message_id');

  // This database claim is committed before the bounded SMTP request starts.
  const claimed=await conn.query("UPDATE support_reply_mail SET status='processing',attempts=attempts+1,claimed_at_utc=UTC_TIMESTAMP(6) "+
    "WHERE message_id=? AND status='pending' AND available_at_utc<=UTC_TIMESTAMP(6)"+scope.filter,[messageId,...scope.params]);
  if(claimed.affectedRows!==1)return readStatus(conn,messageId);

  const [job]=await conn.query("SELECT q.attempts,q.recipient_email email,t.id ticketId,t.subject,b.slug businessSlug "+
    "FROM support_reply_mail q JOIN support_messages m ON m.id=q.message_id "+
    "JOIN support_tickets t ON t.id=m.ticket_id JOIN businesses b ON b.id=t.business_id "+
    "WHERE q.message_id=? AND q.status='processing'",[messageId]);
  if(!job)return readStatus(conn,messageId);
  const {attempts,email,subject,ticketId,businessSlug}=job;
  if(!email||await notificationAddress(conn,ticketId)!==email){
    return finish(conn,messageId,attempts,{status:'failed',code:'recipient_changed'});
  }
  if(!await isEnabled()){
    await conn.query("UPDATE support_reply_mail SET status='pending',attempts=attempts-1,claimed_at_utc=NULL "+
      "WHERE message_id=? AND status='processing' AND attempts=?",[messageId,attempts]);
    return readStatus(conn,messageId);
  }
  let outcome;
  try{
    const smtp=await mailer.sendSupportReply({email,subject,ticketId,businessSlug});
    const accepted=Array.isArray(smtp?.accepted)&&smtp.accepted.some(address=>
      typeof address==='string'&&address.toLowerCase()===email.toLowerCase());
    outcome=accepted?{status:'sent'}:{status:'unknown',code:'smtp_unconfirmed'};
  }catch(error){
    outcome=rejection(error,Number(attempts));
  }
  return finish(conn,messageId,attempts,outcome);
}

async function runSupportMailQueue(conn,{mailer,limit=12,environmentScope,isEnabled=async()=>true}={}){
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new RangeError('Support mail limit must be 1–100');
  const counts={sent:0,pending:0,processing:0,failed:0,unknown:0};
  const scope=jobScope('support',environmentScope,'support_reply_mail.message_id');
  counts.unknown=await expireClaims(conn,scope);
  if(!mailReady(mailer))return counts;
  const due=await conn.query("SELECT message_id id FROM support_reply_mail WHERE status='pending' "+
    "AND available_at_utc<=UTC_TIMESTAMP(6)"+scope.filter+" ORDER BY available_at_utc,message_id LIMIT ?",[...scope.params,limit]);
  for(const {id:messageId} of due){
    if(!await isEnabled())break;
    const status=await dispatchSupportReply(conn,mailer,messageId,{environmentScope,isEnabled});
    if(Object.hasOwn(counts,status))counts[status]++;
  }
  return counts;
}

module.exports={dispatchSupportReply,runSupportMailQueue};
