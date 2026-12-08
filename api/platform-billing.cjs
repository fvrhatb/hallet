const {createHash}=require('node:crypto');
const {DateTime}=require('luxon');
const {fail,id,transaction}=require('./common.cjs');
const {platformDate}=require('./platform-subscriptions.cjs');

const pageSize=30;
const tableNames={charges:'platform_billing_charges',payments:'platform_billing_payments'};
const summaryFields=['chargeMinor','paidMinor','debtMinor','overdueMinor'];
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest();
const cursor=value=>value===undefined?null:BigInt(id(value));
const today=()=>platformDate().toISODate();
const moneyRow=(row,fields)=>Object.fromEntries(fields.map(key=>[key,String(row[key]??0)]));

function text(value,max,optional=false){
  if(optional && (value==null || value===''))return null;
  if(typeof value!=='string' || [...value.trim()].length>max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)){
    fail(400,'Geçerli bir açıklama girin.');
  }
  const clean=value.trim();
  if(!clean && !optional)fail(400,'Açıklama veya işlem gerekçesi gerekli.');
  return clean||null;
}

function dateOn(value){
  if(typeof value!=='string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value) ||
      DateTime.fromISO(value,{zone:'UTC'}).toISODate()!==value)fail(400,'Geçerli bir tarih seçin.');
  return value;
}

function amount(value){
  if(!Number.isInteger(value) || value<1 || value>4294967295)fail(400,'Geçerli ve pozitif bir TL tutarı girin.');
  return value;
}

function requestKey(value){
  if(typeof value!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)){
    fail(400,'Geçerli bir işlem kimliği gerekli.');
  }
  return value.toLowerCase();
}

function businessRow(row){
  return {id:String(row.id),slug:row.slug,name:row.name,active:Number(row.active)===1,...moneyRow(row,summaryFields)};
}

async function platformBilling(conn,{status='all',q='',before}={}){
  const statusFilters={all:'',debt:'debtMinor>0',overdue:'overdueMinor>0',settled:'chargeMinor>0 AND debtMinor=0'};
  if(!Object.hasOwn(statusFilters,status))fail(400,'Geçerli bir bakiye durumu seçin.');
  if(typeof q!=='string' || q.length>100)fail(400,'Arama en fazla 100 karakter olabilir.');
  const asOf=today(),search=q.trim(),after=cursor(before);
  const filters=[statusFilters[status]].filter(Boolean);
  const args=[asOf];
  if(search){filters.push('(LOCATE(?,name)>0 OR LOCATE(?,slug)>0)');args.push(search,search);}
  if(after!==null){filters.push('id<?');args.push(after);}
  const where=filters.length?' WHERE '+filters.join(' AND '):'';
  const rows=await conn.query(`WITH paid AS (
    SELECT business_id,charge_id,SUM(amount_minor) paidMinor FROM platform_billing_payments WHERE voided_at_utc IS NULL GROUP BY business_id,charge_id
  ), totals AS (
    SELECT c.business_id,SUM(c.amount_minor) chargeMinor,SUM(COALESCE(p.paidMinor,0)) paidMinor,
      SUM(c.amount_minor-COALESCE(p.paidMinor,0)) debtMinor,
      SUM(CASE WHEN c.due_on<? THEN c.amount_minor-COALESCE(p.paidMinor,0) ELSE 0 END) overdueMinor
    FROM platform_billing_charges c LEFT JOIN paid p ON p.business_id=c.business_id AND p.charge_id=c.id
    WHERE c.voided_at_utc IS NULL GROUP BY c.business_id
  ), ledger AS (
    SELECT b.id,b.slug,b.name,b.is_active active,
      COALESCE(t.chargeMinor,0) chargeMinor,COALESCE(t.paidMinor,0) paidMinor,
      COALESCE(t.debtMinor,0) debtMinor,COALESCE(t.overdueMinor,0) overdueMinor
    FROM businesses b LEFT JOIN totals t ON t.business_id=b.id
  ), page AS (SELECT * FROM ledger${where} ORDER BY id DESC LIMIT ${pageSize+1}),
  summary AS (SELECT COUNT(*) businessCount,SUM(debtMinor) totalDebt,SUM(overdueMinor) totalOverdue,SUM(paidMinor) totalPaid FROM ledger)
  SELECT p.*,s.* FROM summary s LEFT JOIN page p ON 1=1 ORDER BY p.id DESC`,args);
  const [aggregate={}]=rows;
  const businesses=rows.filter(row=>row.id!=null).slice(0,pageSize).map(businessRow);
  return {asOf,currency:'TRY',summary:{businessCount:Number(aggregate.businessCount??0),debtMinor:String(aggregate.totalDebt??0),
    overdueMinor:String(aggregate.totalOverdue??0),paidMinor:String(aggregate.totalPaid??0)},businesses,
    nextCursor:rows.length>pageSize?businesses.at(-1).id:null};
}

async function lockBusiness(conn,businessId){
  const [business]=await conn.query('SELECT id FROM businesses WHERE id=? FOR UPDATE',[businessId]);
  if(!business)fail(404,'İşletme bulunamadı.');
}

async function readPlatformBilling(conn,value,{chargeBefore,paymentBefore}={}){
  const businessId=BigInt(id(value)),chargeCursor=cursor(chargeBefore),paymentCursor=cursor(paymentBefore),asOf=today();
  return transaction(conn,async()=>{
    const [business]=await conn.query('SELECT id,slug,name,is_active active FROM businesses WHERE id=?',[businessId]);
    if(!business)fail(404,'İşletme bulunamadı.');
    const [total]=await conn.query(`SELECT SUM(c.amount_minor) chargeMinor,SUM(COALESCE(p.paidMinor,0)) paidMinor,
        SUM(c.amount_minor-COALESCE(p.paidMinor,0)) debtMinor,
        SUM(CASE WHEN c.due_on<? THEN c.amount_minor-COALESCE(p.paidMinor,0) ELSE 0 END) overdueMinor
      FROM platform_billing_charges c LEFT JOIN (
        SELECT charge_id,SUM(amount_minor) paidMinor FROM platform_billing_payments
        WHERE business_id=? AND voided_at_utc IS NULL GROUP BY charge_id
      ) p ON p.charge_id=c.id WHERE c.business_id=? AND c.voided_at_utc IS NULL`,[asOf,businessId,businessId]);
    const charges=await conn.query(`SELECT c.id,c.label,c.amount_minor amountMinor,DATE_FORMAT(c.due_on,'%Y-%m-%d') dueOn,c.note,
        c.created_at_utc createdAt,c.actor_email actorEmail,c.voided_at_utc voidedAt,c.void_reason voidReason,c.voided_by voidedBy,
        COALESCE(p.paidMinor,0) paidMinor,CASE WHEN c.voided_at_utc IS NULL THEN c.amount_minor-COALESCE(p.paidMinor,0) ELSE 0 END remainingMinor
      FROM platform_billing_charges c LEFT JOIN (
        SELECT charge_id,SUM(amount_minor) paidMinor FROM platform_billing_payments
        WHERE business_id=? AND voided_at_utc IS NULL GROUP BY charge_id
      ) p ON p.charge_id=c.id WHERE c.business_id=?${chargeCursor===null?'':' AND c.id<?'} ORDER BY c.id DESC LIMIT ${pageSize+1}`,
      [businessId,businessId,...(chargeCursor===null?[]:[chargeCursor])]);
    const payments=await conn.query(`SELECT p.id,p.charge_id chargeId,c.label chargeLabel,p.amount_minor amountMinor,
        DATE_FORMAT(p.paid_on,'%Y-%m-%d') paidOn,p.method,p.note,
        p.created_at_utc createdAt,p.actor_email actorEmail,p.voided_at_utc voidedAt,p.void_reason voidReason,p.voided_by voidedBy
      FROM platform_billing_payments p JOIN platform_billing_charges c ON c.business_id=p.business_id AND c.id=p.charge_id
      WHERE p.business_id=?${paymentCursor===null?'':' AND p.id<?'} ORDER BY p.id DESC LIMIT ${pageSize+1}`,
      [businessId,...(paymentCursor===null?[]:[paymentCursor])]);
    return {asOf,currency:'TRY',business:businessRow({...business,...total}),
      charges:charges.slice(0,pageSize).map(row=>({...row,id:String(row.id),...moneyRow(row,['amountMinor','paidMinor','remainingMinor'])})),
      payments:payments.slice(0,pageSize).map(row=>({...row,id:String(row.id),chargeId:String(row.chargeId),...moneyRow(row,['amountMinor'])})),
      nextChargeCursor:charges.length>pageSize?String(charges[pageSize-1].id):null,
      nextPaymentCursor:payments.length>pageSize?String(payments[pageSize-1].id):null};
  });
}

async function duplicate(conn,table,businessId,key,hash){
  const [row]=await conn.query(`SELECT id,request_hash requestHash FROM ${table} WHERE business_id=? AND request_id=?`,[businessId,key]);
  if(!row)return null;
  if(!Buffer.from(row.requestHash).equals(hash))fail(409,'Bu işlem kimliği farklı bir kayıt için kullanıldı.');
  return {id:String(row.id)};
}

async function recordCharge(conn,value,input,actorEmail){
  const businessId=BigInt(id(value)),key=requestKey(input.requestId),minor=amount(input.amountMinor);
  const label=text(input.label,160),dueOn=dateOn(input.dueOn),note=text(input.note,300,true);
  const hash=digest([minor,label,dueOn,note]);
  return transaction(conn,async()=>{
    await lockBusiness(conn,businessId);
    const previous=await duplicate(conn,tableNames.charges,businessId,key,hash);
    if(previous)return previous;
    const row=await conn.query(`INSERT INTO platform_billing_charges
      (business_id,request_id,request_hash,amount_minor,label,due_on,note,actor_email) VALUES (?,?,?,?,?,?,?,?)`,
      [businessId,key,hash,minor,label,dueOn,note,actorEmail]);
    return {id:String(row.insertId)};
  });
}

async function readEntry(conn,table,businessId,entryId){
  const [row]=await conn.query(`SELECT id,amount_minor amountMinor,voided_at_utc voidedAt FROM ${table} WHERE business_id=? AND id=?`,
    [businessId,entryId]);
  if(!row)fail(404,'Kayıt bulunamadı.');
  return row;
}

async function paidFor(conn,businessId,chargeId){
  const [row]=await conn.query(`SELECT COALESCE(SUM(amount_minor),0) paidMinor FROM platform_billing_payments
    WHERE business_id=? AND charge_id=? AND voided_at_utc IS NULL`,[businessId,chargeId]);
  return BigInt(row.paidMinor);
}

async function recordPayment(conn,value,input,actorEmail){
  const businessId=BigInt(id(value)),chargeId=BigInt(id(input.chargeId)),key=requestKey(input.requestId);
  const minor=amount(input.amountMinor),paidOn=dateOn(input.paidOn),note=text(input.note,300,true),{method}=input;
  if(paidOn>today())fail(400,'Ödeme tarihi bugünden ileri olamaz.');
  if(!['transfer','cash','other'].includes(method))fail(400,'Geçerli bir ödeme yöntemi seçin.');
  const hash=digest([String(chargeId),minor,paidOn,method,note]);
  return transaction(conn,async()=>{
    await lockBusiness(conn,businessId);
    const previous=await duplicate(conn,tableNames.payments,businessId,key,hash);
    if(previous)return previous;
    const charge=await readEntry(conn,tableNames.charges,businessId,chargeId);
    if(charge.voidedAt)fail(409,'İptal edilen borca ödeme kaydedilemez.');
    if(BigInt(minor)+await paidFor(conn,businessId,chargeId)>BigInt(charge.amountMinor))fail(409,'Ödeme kalan borçtan fazla olamaz.');
    const row=await conn.query(`INSERT INTO platform_billing_payments
      (business_id,request_id,request_hash,amount_minor,charge_id,paid_on,method,note,actor_email) VALUES (?,?,?,?,?,?,?,?,?)`,
      [businessId,key,hash,minor,chargeId,paidOn,method,note,actorEmail]);
    return {id:String(row.insertId)};
  });
}

async function voidBillingEntry(conn,value,type,entry,{reason},actorEmail){
  if(!Object.hasOwn(tableNames,type))fail(400,'Geçerli bir kayıt türü gerekli.');
  const businessId=BigInt(id(value)),entryId=BigInt(id(entry)),table=tableNames[type],why=text(reason,300);
  return transaction(conn,async()=>{
    await lockBusiness(conn,businessId);
    const row=await readEntry(conn,table,businessId,entryId);
    if(row.voidedAt)return {id:String(entryId)};
    if(type==='charges' && await paidFor(conn,businessId,entryId)>0n)fail(409,'Önce bu borca bağlı ödeme kayıtlarını iptal edin.');
    await conn.query(`UPDATE ${table} SET voided_at_utc=UTC_TIMESTAMP(6),void_reason=?,voided_by=? WHERE business_id=? AND id=?`,
      [why,actorEmail,businessId,entryId]);
    return {id:String(entryId)};
  });
}

module.exports={platformBilling,readPlatformBilling,recordCharge,recordPayment,voidBillingEntry};
