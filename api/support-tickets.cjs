const {createHash}=require('node:crypto');
const {DateTime}=require('luxon');
const {fail,id,transaction}=require('./common.cjs');
const {unbannedAccount}=require('./account-bans.cjs');
const {fullAdminGrant}=require('./admin-grants.cjs');

const categories=['booking','billing','technical','account','other'];
const states=['open','answered','resolved'];
const listSize=24;
const threadSize=40;
const ticketColumns=`t.id,t.business_id businessId,b.name businessName,b.slug businessSlug,t.subject,t.category,t.status,
  t.created_at_utc createdAt,t.updated_at_utc updatedAt,t.resolved_at_utc resolvedAt`;

function plainText(value,max,label,{multiline=false}={}){
  if(typeof value!=='string')fail(400,label+' gerekli.');
  const text=value.replace(/\r\n?/g,'\n').trim();
  const controls=multiline?/[\x00-\x08\x0b-\x1f\x7f\p{Cs}]/u:/[\x00-\x1f\x7f\p{Cs}]/u;
  if(!text||[...text].length>max||controls.test(text))fail(400,label+' geçerli bir metin içermeli ve en fazla '+max+' karakter olmalı.');
  return text;
}

function requestKey(value){
  if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)){
    fail(400,'Geçerli bir işlem kimliği gerekli.');
  }
  return value.toLowerCase();
}

function requestConflict(message){
  throw Object.assign(new Error(message),{status:409,code:'SUPPORT_REQUEST_ID_CONFLICT'});
}

function readCursor(value){
  if(value===undefined)return null;
  const parts=typeof value==='string'&&/^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{6})~([1-9]\d{0,19})$/.exec(value);
  if(!parts||!DateTime.fromSQL(parts[1],{zone:'UTC'}).isValid)fail(400,'Geçersiz destek sayfası.');
  return [parts[1],BigInt(id(parts[2]))];
}

function ticketDto(row){
  const {cursorTime,...data}=row;
  return {...data,id:String(row.id),businessId:String(row.businessId)};
}

async function listTickets(conn,{status='all',q='',before}={},businessId=null){
  if(!['all',...states].includes(status))fail(400,'Geçerli bir talep durumu seçin.');
  if(typeof q!=='string'||q.length>100)fail(400,'Arama en fazla 100 karakter olabilir.');
  const cursor=readCursor(before),query=q.trim(),scope=businessId==null?[]:[BigInt(id(businessId))];
  const filters=[],args=[...scope];
  if(scope.length)filters.push('t.business_id=?');
  if(status!=='all'){filters.push('t.status=?');args.push(status);}
  if(query){
    filters.push('(LOCATE(?,t.subject)>0 OR LOCATE(?,b.name)>0 OR LOCATE(?,b.slug)>0 OR CAST(t.id AS CHAR)=?)');
    args.push(query,query,query,query.replace(/^#/,''));
  }
  if(cursor){filters.push('(t.updated_at_utc,t.id)<(?,?)');args.push(...cursor);}
  const where=filters.length?' WHERE '+filters.join(' AND '):'';
  const rows=await conn.query(`SELECT ${ticketColumns},DATE_FORMAT(t.updated_at_utc,'%Y-%m-%d %H:%i:%s.%f') cursorTime
    FROM support_tickets t JOIN businesses b ON b.id=t.business_id${where}
    ORDER BY t.updated_at_utc DESC,t.id DESC LIMIT ${listSize+1}`,args);
  const totals=await conn.query(`SELECT status,COUNT(*) amount FROM support_tickets${scope.length?' WHERE business_id=?':''} GROUP BY status`,scope);
  const counts={open:0,answered:0,resolved:0};
  for(const row of totals)counts[row.status]=Number(row.amount);
  const last=rows[listSize-1];
  return {tickets:rows.slice(0,listSize).map(ticketDto),nextCursor:rows.length>listSize?`${last.cursorTime}~${last.id}`:null,counts};
}

function ticketScope(ticketId,businessId){
  return businessId==null?[BigInt(id(ticketId))]:[BigInt(id(ticketId)),BigInt(id(businessId))];
}

async function readTicket(conn,ticketId,{messageBefore}={},businessId=null){
  const scope=ticketScope(ticketId,businessId);
  const cursor=messageBefore===undefined?[]:[BigInt(id(messageBefore))];
  const [ticket]=await conn.query(`SELECT ${ticketColumns} FROM support_tickets t JOIN businesses b ON b.id=t.business_id
    WHERE t.id=?${scope.length>1?' AND t.business_id=?':''}`,scope);
  if(!ticket)fail(404,'Destek talebi bulunamadı.');
  const rows=await conn.query(`SELECT m.id,m.author_role authorRole,m.author_label authorLabel,m.body,m.created_at_utc createdAt,
    ${businessId==null?'n.status':'NULL'} emailStatus
    FROM support_messages m ${businessId==null?'LEFT JOIN support_reply_mail n ON n.message_id=m.id':''}
    WHERE m.ticket_id=?${cursor.length?' AND m.id<?':''} ORDER BY m.id DESC LIMIT ${threadSize+1}`,[scope[0],...cursor]);
  const messages=rows.slice(0,threadSize).reverse().map(row=>({id:String(row.id),authorRole:row.authorRole,
    authorLabel:row.authorLabel,body:row.body,createdAt:row.createdAt,emailStatus:businessId==null?(row.emailStatus??null):null}));
  return {ticket:ticketDto(ticket),messages,nextMessageCursor:rows.length>threadSize?messages[0].id:null};
}

async function insertMessage(conn,ticketId,role,label,email,body,key){
  const result=await conn.query(`INSERT INTO support_messages (ticket_id,author_role,author_label,actor_email,body,request_id)
    VALUES (?,?,?,?,?,?)`,[ticketId,role,label,email,body,key]);
  return result.insertId;
}

// The caller keeps panel authorization and support writes in the same transaction.
async function createTicket(conn,member,input){
  const businessId=BigInt(id(member.businessId)),memberId=BigInt(id(member.id));
  const subject=plainText(input.subject,140,'Konu'),body=plainText(input.message,4000,'Mesaj',{multiline:true});
  const key=requestKey(input.requestId),{category}=input;
  if(!categories.includes(category))fail(400,'Geçerli bir destek kategorisi seçin.');
  const hash=createHash('sha256').update(JSON.stringify([String(memberId),subject,category,body])).digest();
  let row;
  try{
    row=await conn.query(`INSERT INTO support_tickets (business_id,opened_by_membership_id,request_id,request_hash,subject,category)
      VALUES (?,?,?,?,?,?)`,[businessId,memberId,key,hash,subject,category]);
  }catch(error){
    if(error.errno!==1062)throw error;
    const [previous]=await conn.query('SELECT id,request_hash hash FROM support_tickets WHERE business_id=? AND request_id=?',[businessId,key]);
    if(!previous||!Buffer.from(previous.hash).equals(hash))requestConflict('Bu işlem kimliği farklı bir destek talebi için kullanıldı. Talebi yeniden gönderebilirsiniz.');
    return {id:String(previous.id)};
  }
  await insertMessage(conn,row.insertId,'business',member.label,member.email,body,null);
  return {id:String(row.insertId)};
}

async function notificationAddress(conn,ticketId){
  const [row]=await conn.query(`SELECT COALESCE(a.google_email,u.email_key) email
    FROM memberships m JOIN support_tickets t ON t.business_id=m.business_id
    JOIN businesses b ON b.id=t.business_id AND b.is_active
    JOIN users u ON u.id=m.user_id LEFT JOIN user_accounts a ON a.user_id=u.id
    LEFT JOIN business_admin_grants g ON g.business_id=m.business_id AND g.membership_id=m.id
    WHERE t.id=? AND m.is_active AND ${unbannedAccount('staff','u.id')}
      AND (m.role='owner' OR (m.id=t.opened_by_membership_id AND m.role='staff' AND g.membership_id IS NOT NULL AND ${fullAdminGrant}))
    ORDER BY (m.id=t.opened_by_membership_id) DESC,m.id LIMIT 1`,[ticketId]);
  return row?.email??null;
}

async function replyToTicket(conn,ticketId,actor,input,{environmentScope}={}){
  const scope=ticketScope(ticketId,actor.businessId),forBusiness=scope.length>1;
  const role=forBusiness?'business':'support';
  const label=forBusiness?actor.label:'Hallet Destek',body=plainText(input.message,4000,'Mesaj',{multiline:true});
  const key=requestKey(input.requestId);
  const [ticket]=await conn.query(`SELECT id,status FROM support_tickets WHERE id=?${forBusiness?' AND business_id=?':''} FOR UPDATE`,scope);
  if(!ticket)fail(404,'Destek talebi bulunamadı.');
  const [previous]=await conn.query(`SELECT id,body,actor_email actorEmail FROM support_messages
    WHERE ticket_id=? AND author_role=? AND request_id=?`,[ticket.id,role,key]);
  if(previous){
    if(previous.body!==body||previous.actorEmail!==actor.email)requestConflict('Bu işlem kimliği farklı bir mesaj için kullanıldı. Mesajı yeniden gönderebilirsiniz.');
    const [mail]=forBusiness?[]:await conn.query('SELECT status FROM support_reply_mail WHERE message_id=?',[previous.id]);
    return {id:String(ticket.id),messageId:String(previous.id),emailStatus:mail?.status??null};
  }
  if(ticket.status==='resolved')fail(409,'Bu talep çözüldü. Yeni bir destek talebi açabilirsiniz.');
  const messageId=await insertMessage(conn,ticket.id,role,label,actor.email,body,key);
  await conn.query('UPDATE support_tickets SET status=?,updated_at_utc=UTC_TIMESTAMP(6) WHERE id=?',[forBusiness?'open':'answered',ticket.id]);
  let emailStatus=null;
  if(!forBusiness){
    const email=await notificationAddress(conn,ticket.id);
    emailStatus=email?'pending':'failed';
    await conn.query(`INSERT INTO support_reply_mail (message_id,recipient_email,status,last_error_code)
      VALUES (?,?,?,?)`,[messageId,email,emailStatus,email?null:'recipient_unavailable']);
    if(environmentScope)await conn.query('INSERT INTO integration_job_scope (environment_scope,support_message_id) VALUES (?,?)',
      [environmentScope,messageId]);
  }
  return {id:String(ticket.id),messageId:String(messageId),emailStatus};
}

async function resolveTicket(conn,ticketId,actor){
  const scope=ticketScope(ticketId,null);
  return transaction(conn,async()=>{
    const [ticket]=await conn.query('SELECT id,status FROM support_tickets WHERE id=? FOR UPDATE',scope);
    if(!ticket)fail(404,'Destek talebi bulunamadı.');
    if(ticket.status!=='resolved'){
      await conn.query(`UPDATE support_tickets SET status='resolved',resolved_at_utc=UTC_TIMESTAMP(6),
        updated_at_utc=UTC_TIMESTAMP(6),resolved_by=? WHERE id=?`,[actor.email,ticket.id]);
    }
    return {id:String(ticket.id),status:'resolved'};
  });
}

module.exports={createTicket,replyToTicket,resolveTicket,readTicket,listTickets,notificationAddress};
