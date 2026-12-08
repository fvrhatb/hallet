const {createHash}=require('node:crypto');
const {DateTime}=require('luxon');
const {fail,id}=require('./common.cjs');

const methods=['cash','card','transfer','other'];
const categories=['supplies','rent','payroll','utilities','marketing','other'];
const currencies=['TRY','EUR','USD','GBP'];
const pageSize=30;

function moneyAmount(input){
  if(typeof input!=='string' || !/^\d{1,10}(?:[.,]\d{1,2})?$/.test(input.trim())){
    fail(400,'Tutarı en fazla iki ondalık basamakla girin.');
  }
  const [integer,fraction='']=input.trim().split(/[.,]/);
  const result=BigInt(integer)+'.'+fraction.padEnd(2,'0');
  if(result==='0.00')fail(400,'Tutar sıfırdan büyük olmalı.');
  return result;
}

function cents(decimal){
  const [integer,fraction='']=String(decimal).split('.');
  const scale=BigInt(fraction.padEnd(2,'0'));
  return BigInt(integer)*100n+(integer.startsWith('-')?-scale:scale);
}

function decimal(cents){
  const sign=cents<0n?'-':'';
  const amount=cents<0n?-cents:cents;
  return sign+(amount/100n)+'.'+String(amount%100n).padStart(2,'0');
}

function summarizeFinance(rows){
  const totals=new Map(), services=[];
  for(const row of rows){
    const {currency,name}=row;
    const serviceId=row.serviceId===null?null:String(row.serviceId);
    const payments=cents(row.payments), refunds=cents(row.refunds), expenses=cents(row.expenses);
    if(!totals.has(currency))totals.set(currency,{payments:0n,refunds:0n,expenses:0n,commonExpenses:0n});
    const total=totals.get(currency);
    total.payments+=payments;total.refunds+=refunds;total.expenses+=expenses;
    if(serviceId===null)total.commonExpenses+=expenses;
    else services.push({serviceId,name,currency,...serializeTotals({payments,refunds,expenses})});
  }
  return {totals:[...totals].map(([currency,values])=>({currency,...serializeTotals(values),
    commonExpenses:decimal(values.commonExpenses)})),services};
}

function serializeTotals({payments,refunds,expenses}){
  const collected=payments-refunds;
  return {payments:decimal(payments),refunds:decimal(refunds),expenses:decimal(expenses),
    collected:decimal(collected),profit:decimal(collected-expenses)};
}

async function readFinanceReport(conn,businessId,branchId,first,last){
  const scope=branchId===undefined?'':' AND e.branch_id=?';
  const rows=await conn.query(`SELECT e.currency_code currency,e.service_id serviceId,s.name,
    SUM(CASE WHEN e.kind='payment' THEN e.amount ELSE 0 END) payments,
    SUM(CASE WHEN e.kind='refund' THEN e.amount ELSE 0 END) refunds,
    SUM(CASE WHEN e.kind='expense' THEN e.amount ELSE 0 END) expenses
    FROM business_cash_entries e LEFT JOIN services s ON (s.business_id,s.id)=(e.business_id,e.service_id)
    WHERE e.business_id=? AND e.entry_date BETWEEN ? AND ? AND e.voided_at_utc IS NULL${scope}
    GROUP BY e.currency_code,e.service_id,s.name ORDER BY (e.currency_code<>'TRY'),e.currency_code,payments DESC,s.name`,
  [businessId,first,last,...(branchId===undefined?[]:[branchId])]);
  return summarizeFinance(rows);
}

const entriesSelect=`SELECT e.id,e.branch_id branchId,e.appointment_id appointmentId,e.item_id itemId,e.kind,e.method,
  e.expense_category category,DATE_FORMAT(e.entry_date,'%Y-%m-%d') date,e.amount,e.currency_code currency,
  e.note,e.void_reason voidReason,e.voided_at_utc IS NOT NULL voided,
  br.name branchName,c.display_name customerName,COALESCE(i.service_name,s.name) serviceName
  FROM business_cash_entries e
  LEFT JOIN branches br ON (br.business_id,br.id)=(e.business_id,e.branch_id)
  LEFT JOIN services s ON (s.business_id,s.id)=(e.business_id,e.service_id)
  LEFT JOIN appointment_items i ON (i.business_id,i.id)=(e.business_id,e.item_id)
  LEFT JOIN appointments a ON (a.business_id,a.branch_id,a.id)=(e.business_id,e.branch_id,e.appointment_id)
  LEFT JOIN customers c ON (c.business_id,c.id)=(a.business_id,a.customer_id)`;

async function cashLedger(conn,businessId,branchId,first,last,before){
  const params=[businessId,first,last];
  const scope=branchId===undefined?'':' AND e.branch_id=?';
  if(branchId!==undefined)params.push(branchId);
  const seek=before===undefined?'':' AND e.id<?';
  if(before!==undefined)params.push(id(before));
  const rows=await conn.query(entriesSelect+` WHERE e.business_id=? AND e.entry_date BETWEEN ? AND ?${scope}${seek}
    ORDER BY e.id DESC LIMIT ${pageSize+1}`,params);
  return {entries:rows.slice(0,pageSize),before:rows.length>pageSize?String(rows[pageSize-1].id):null};
}

async function appointmentCash(conn,businessId,appointmentId){
  const scope=[businessId,id(appointmentId)];
  const [appointment]=await conn.query('SELECT branch_id branchId FROM appointments WHERE business_id=? AND id=?',scope);
  if(!appointment)fail(404,'Randevu bulunamadı.');
  const items=await conn.query(`SELECT id,service_name name,currency_code currency,price_amount price,price_mode priceMode
    FROM appointment_items
    WHERE business_id=? AND appointment_id=? ORDER BY position`,scope);
  const entries=await conn.query(entriesSelect+' WHERE e.business_id=? AND e.appointment_id=? ORDER BY e.id DESC',scope);
  return {branchId:appointment.branchId,items,entries};
}

function cashAppointmentOptions(conn,businessId,branchId,start,end){
  return conn.query(`SELECT a.id,a.starts_at_utc startUtc,a.status,i.service_name serviceName,c.display_name customerLabel
    FROM appointments a JOIN appointment_items i
      ON (i.business_id,i.branch_id,i.appointment_id)=(a.business_id,a.branch_id,a.id) AND i.position=1
    LEFT JOIN customers c ON (c.business_id,c.id)=(a.business_id,a.customer_id)
    WHERE a.business_id=? AND a.branch_id=? AND a.starts_at_utc>=? AND a.starts_at_utc<? ORDER BY a.starts_at_utc,a.id`,
  [businessId,branchId,start,end]);
}

function noteText(input,required=false){
  if(typeof input==='string' && input.trim().length<=240 && (input.trim() || !required))return input.trim()||null;
  if(input===undefined && !required)return null;
  fail(400,required?'Kayıt iptal nedenini girin.':'Açıklama en fazla 240 karakter olabilir.');
}

function accountingDate(value,zone){
  if(typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value<'1001-01-01'){
    fail(400,'Geçerli bir işlem tarihi girin.');
  }
  const parsed=DateTime.fromISO(value,{zone});
  if(!parsed.isValid || parsed.toISODate()!==value || value>DateTime.now().setZone(zone).toISODate()){
    fail(400,'İşlem tarihi geçerli olmalı ve bugünden ileri olmamalı.');
  }
  return value;
}

async function verifyRefundBalance(conn,businessId,appointmentId,itemId,currency){
  const days=await conn.query(`SELECT SUM(CASE WHEN kind='payment' THEN amount ELSE -amount END) net
    FROM business_cash_entries WHERE business_id=? AND appointment_id=? AND item_id=? AND currency_code=? AND voided_at_utc IS NULL
    GROUP BY entry_date ORDER BY entry_date`,[businessId,appointmentId,itemId,currency]);
  let balance=0n;
  for(const {net} of days){
    balance+=cents(net);
    if(balance<0n)fail(409,'İade tutarı, iade gününe kadar bu hizmet için alınan tahsilatı aşamaz.');
  }
}

async function recordCashEntry(conn,member,input){
  const businessId=member.business_id;
  const {kind,method,key}=input;
  if(!['payment','refund','expense'].includes(kind) || !methods.includes(method))fail(400,'Geçerli bir işlem türü ve ödeme yöntemi seçin.');
  if(typeof key!=='string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key))fail(400,'İşlem anahtarı geçersiz.');
  const amount=moneyAmount(input.amount), note=noteText(input.note);
  let appointmentId=null,itemId=null,offeringId=null,serviceId=null,branchId=null,currency,category=null;
  if(kind==='expense'){
    if(input.appointmentId!==undefined || input.itemId!==undefined)fail(400,'Gider için geçersiz randevu bilgisi.');
    if(!categories.includes(input.category) || !currencies.includes(input.currency))fail(400,'Geçerli bir gider kategorisi ve para birimi seçin.');
    category=input.category;currency=input.currency;
    if(input.branchId!==undefined){
      branchId=id(input.branchId);
      const [branch]=await conn.query('SELECT id FROM branches WHERE business_id=? AND id=?',[businessId,branchId]);
      if(!branch)fail(404,'Şube bulunamadı.');
    }
    if(input.serviceId!==undefined){
      serviceId=id(input.serviceId);
      const [service]=branchId===null
        ?await conn.query('SELECT id FROM services WHERE business_id=? AND id=?',[businessId,serviceId])
        :await conn.query('SELECT id FROM offerings WHERE business_id=? AND branch_id=? AND service_id=?',[businessId,branchId,serviceId]);
      if(!service)fail(404,branchId===null?'Hizmet bulunamadı.':'Hizmet seçili şubede bulunamadı.');
    }
  }else{
    if([input.branchId,input.serviceId,input.currency,input.category].some(value=>value!==undefined)){
      fail(400,'İşlem bilgileri seçilen randevu hizmetinden alınır.');
    }
    appointmentId=id(input.appointmentId);itemId=id(input.itemId);
    const [item]=await conn.query(`SELECT i.branch_id branchId,i.offering_id offeringId,o.service_id serviceId,i.currency_code currency
      FROM appointment_items i JOIN offerings o ON (o.business_id,o.branch_id,o.id)=(i.business_id,i.branch_id,i.offering_id)
      WHERE i.business_id=? AND i.appointment_id=? AND i.id=?`,[businessId,appointmentId,itemId]);
    if(!item)fail(404,'Randevu hizmeti bulunamadı.');
    branchId=String(item.branchId);offeringId=String(item.offeringId);serviceId=String(item.serviceId);currency=item.currency;
  }
  const [business]=await conn.query(`SELECT COALESCE(br.time_zone,b.time_zone) zone
    FROM businesses b LEFT JOIN branches br ON br.business_id=b.id AND br.id=? WHERE b.id=?`,[branchId,businessId]);
  const date=accountingDate(input.date,business.zone);
  const values=[branchId,appointmentId,itemId,offeringId,serviceId,kind,method,category,date,amount,currency,note];
  const hash=createHash('sha256').update(JSON.stringify(values)).digest();
  const [existing]=await conn.query('SELECT id,request_hash hash FROM business_cash_entries WHERE business_id=? AND request_key=?',[businessId,key]);
  if(existing){
    if(!existing.hash.equals(hash))fail(409,'İşlem bilgileri değişti. Formu yeniden açıp kaydedin.');
    return {id:existing.id,date};
  }
  const {insertId}=await conn.query(`INSERT INTO business_cash_entries
    (business_id,branch_id,appointment_id,item_id,offering_id,service_id,kind,method,expense_category,
      entry_date,amount,currency_code,note,request_key,request_hash,created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[businessId,...values,key,hash,member.id]);
  if(kind==='refund')await verifyRefundBalance(conn,businessId,appointmentId,itemId,currency);
  return {id:insertId,date};
}

async function voidCashEntry(conn,member,input){
  const businessId=member.business_id, entryId=id(input.entryId), reason=noteText(input.reason,true);
  const [entry]=await conn.query(`SELECT appointment_id appointmentId,item_id itemId,currency_code currency,kind,void_reason voidReason
    FROM business_cash_entries WHERE business_id=? AND id=?`,[businessId,entryId]);
  if(!entry)fail(404,'Kasa kaydı bulunamadı.');
  if(entry.voidReason){
    if(entry.voidReason!==reason)fail(409,'Bu kayıt daha önce iptal edilmiş.');
    return {id:entryId};
  }
  await conn.query(`UPDATE business_cash_entries SET voided_by=?,voided_at_utc=UTC_TIMESTAMP(6),void_reason=?
    WHERE business_id=? AND id=?`,[member.id,reason,businessId,entryId]);
  if(entry.kind==='payment')await verifyRefundBalance(conn,businessId,entry.appointmentId,entry.itemId,entry.currency);
  return {id:entryId};
}

module.exports={moneyAmount,summarizeFinance,readFinanceReport,cashLedger,appointmentCash,cashAppointmentOptions,recordCashEntry,voidCashEntry};
