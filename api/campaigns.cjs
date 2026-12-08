const {createHash}=require('node:crypto');
const {DateTime}=require('luxon');
const {fail,id}=require('./common.cjs');

const days=[1,2,3,4,5,6,7];
const digitAmount=/^\d{1,10}(?:\.\d{1,2})?$/;
const dailyTime=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const localInput=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const placeholders=values=>values.map(()=>'?').join(',');

function minorUnits(value) {
  const [whole,fraction='']=String(value).split('.');
  return BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
}
function decimal(cents) {
  return String(cents/100n)+'.'+String(cents%100n).padStart(2,'0');
}
function minuteOfDay(time) {
  if(time==null)return null;
  const [hour,minute]=time.split(':').map(Number);
  return hour*60+minute;
}
function displayTime(minutes) {
  if(minutes==null)return null;
  return String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
}
function within(rule,at,timeZone) {
  const millis=+new Date(at);
  if(!Number.isFinite(millis) || millis<+new Date(rule.startsAt) || millis>=+new Date(rule.endsAt))return false;
  if(!rule.weekdays.length && rule.startTime==null)return true;
  const local=DateTime.fromMillis(millis,{zone:timeZone});
  if(!local.isValid || (rule.weekdays.length && !rule.weekdays.includes(local.weekday)))return false;
  const minute=local.hour*60+local.minute;
  return rule.startTime==null || (minute>=minuteOfDay(rule.startTime) && minute<minuteOfDay(rule.endTime));
}
function matchesOffer(rule,offering) {
  return rule.state==='published' && offering.price_mode==='fixed' && offering.price_amount!=null &&
    (rule.kind!=='amount' || offering.currency_code==='TRY') &&
    (!rule.branchIds.length || rule.branchIds.includes(String(offering.branch_id))) &&
    (!rule.serviceIds.length || rule.serviceIds.includes(String(offering.service_id)));
}
function amountOff(rule,base) {
  const value=minorUnits(rule.value);
  const cut=rule.kind==='percent'?(base*value+5000n)/10000n:value;
  return cut<base?cut:base;
}
function ruleTerms({id,title,description,basis,startsAt,endsAt,weekdays,startTime,endTime}) {
  return {id:String(id),title,description,basis,startsAt,endsAt,weekdays:[...weekdays],startTime,endTime};
}
function result(offering,startsAt,basePrice,discount,snapshot) {
  const priceMode=offering.price_mode,currency=offering.currency_code;
  const price=basePrice==null?null:decimal(minorUnits(basePrice)-minorUnits(discount));
  const campaign=snapshot?.applied?{...snapshot.rule,timeZone:snapshot.timeZone}:null;
  const revision=createHash('sha256').update(JSON.stringify([
    String(offering.offering_id??offering.id),String(offering.branch_id),+new Date(startsAt),
    offering.service_name??null,offering.duration_minutes??null,offering.buffer_before_minutes??null,
    offering.buffer_after_minutes??null,offering.price_note??null,priceMode,basePrice,currency,price,snapshot
  ])).digest('hex');
  return {priceMode,basePrice,currency,price,discount,campaign,snapshot,revision,
    serviceName:offering.service_name,durationMinutes:offering.duration_minutes,priceNote:offering.price_note??null};
}
function bestDiscount(rules,base,timeZone,now,startsAt) {
  let winner=null,discount=0n;
  for(const rule of rules) {
    if(!within(rule,rule.basis==='booking'?now:startsAt,timeZone))continue;
    const saving=amountOff(rule,base);
    if(saving>discount || (saving===discount && winner && BigInt(rule.id)<BigInt(winner.id))){
      winner=rule;
      discount=saving;
    }
  }
  return {winner,discount};
}
function priceQuote(context,offering,{now=Date.now(),startsAt}) {
  const {timeZone,rules}=context;
  const base=offering.price_amount==null?null:minorUnits(offering.price_amount);
  const basePrice=base==null?null:decimal(base);
  const {winner,discount}=bestDiscount(rules.filter(rule=>matchesOffer(rule,offering)),base,timeZone,now,startsAt);
  const snapshot=winner?{version:1,basePrice,originalDiscount:decimal(discount),applied:true,rule:ruleTerms(winner),timeZone}:null;
  return result(offering,startsAt,basePrice,decimal(discount),snapshot);
}
function campaignSlotPrices({timeZone,rules},offering,slots,{now=Date.now()}={}) {
  const eligible=rules.filter(rule=>matchesOffer(rule,offering));
  if(!eligible.length)return slots;
  const base=minorUnits(offering.price_amount);
  return slots.map(slot=>{
    const {winner,discount}=bestDiscount(eligible,base,timeZone,now,slot.startsAt);
    if(!winner)return slot;
    return {...slot,campaignPrice:{price:decimal(base-discount),discount:decimal(discount),currency:offering.currency_code,
      kind:winner.kind,value:winner.value}};
  });
}
function offerCampaigns({rules,timeZone},offering,{now=Date.now()}={}) {
  const listed=rules.filter(rule=>matchesOffer(rule,offering) && +new Date(rule.endsAt)>+new Date(now) &&
    amountOff(rule,minorUnits(offering.price_amount))>0n);
  if(!listed.length)return [];
  // Only reservation-time offers can apply before the visitor selects a slot.
  const {campaign,basePrice,price,discount}=priceQuote({rules:listed,timeZone},offering,{now});
  return listed.map(rule=>({...ruleTerms(rule),kind:rule.kind,value:rule.value,timeZone,
    ...(campaign?.id===String(rule.id)?{pricePreview:{basePrice,price,discount}}:{})}));
}
function movePriceQuote(stored,current,{startsAt}) {
  const raw=stored.campaign_snapshot;
  const previous=typeof raw==='string'?JSON.parse(raw):raw;
  const details={...current,...stored};
  if(!previous) {
    const base=stored.price_amount==null?null:decimal(minorUnits(stored.price_amount));
    return result(details,startsAt,base,'0.00',null);
  }
  const applied=previous.rule.basis==='booking' || within(previous.rule,startsAt,previous.timeZone);
  const snapshot={...previous,applied};
  return result(details,startsAt,snapshot.basePrice,applied?snapshot.originalDiscount:'0.00',snapshot);
}

async function campaignTimeZone(conn,businessId) {
  const [business]=await conn.query('SELECT time_zone timeZone FROM businesses WHERE id=? AND is_active',[businessId]);
  if(!business)fail(404,'İşletme bulunamadı.');
  return business.timeZone;
}
async function campaignRules(conn,businessId,publishedOnly) {
  // Read the rule and both target lists from a single snapshot.
  const rows=await conn.query(`SELECT c.id,c.title,c.description,c.kind,c.discount_value discountValue,c.basis,
    c.starts_at_utc startsAt,c.ends_at_utc endsAt,c.weekdays_mask weekdaysMask,c.start_minute startMinute,
    c.end_minute endMinute,c.state,t.branchId,t.serviceId
    FROM business_campaigns c LEFT JOIN (
      SELECT campaign_id,branch_id branchId,NULL serviceId FROM business_campaign_branches WHERE business_id=?
      UNION ALL
      SELECT campaign_id,NULL,service_id FROM business_campaign_services WHERE business_id=?
    ) t ON t.campaign_id=c.id WHERE c.business_id=?`+
    (publishedOnly?" AND c.state='published'":'')+' ORDER BY c.id,t.branchId,t.serviceId',[businessId,businessId,businessId]);
  const rules=new Map();
  for(const {weekdaysMask,startMinute,endMinute,branchId,serviceId,discountValue,...row} of rows){
    const key=String(row.id);
    if(!rules.has(key))rules.set(key,{
      ...row,id:key,value:decimal(minorUnits(discountValue)),startsAt:new Date(row.startsAt).toISOString(),
      endsAt:new Date(row.endsAt).toISOString(),weekdays:days.filter(day=>weekdaysMask&(1<<(day-1))),
      startTime:displayTime(startMinute),endTime:displayTime(endMinute),branchIds:[],serviceIds:[]
    });
    const rule=rules.get(key);
    if(branchId!=null)rule.branchIds.push(String(branchId));
    if(serviceId!=null)rule.serviceIds.push(String(serviceId));
  }
  return [...rules.values()];
}
async function loadCampaigns(conn,businessId,{timeZone}={}) {
  return {timeZone:timeZone??await campaignTimeZone(conn,businessId),rules:await campaignRules(conn,businessId,true)};
}
function campaignStatus(rule,now) {
  if(rule.state!=='published')return rule.state;
  if(now<+new Date(rule.startsAt))return 'scheduled';
  return now>=+new Date(rule.endsAt)?'ended':'active';
}
function campaignRevision(rule) {
  return createHash('sha256').update(JSON.stringify(rule)).digest('hex');
}
async function readCampaigns(conn,businessId) {
  const timeZone=await campaignTimeZone(conn,businessId),rules=await campaignRules(conn,businessId,false);
  if(!rules.length)return {timeZone,campaigns:[]};
  const counts=await conn.query(`SELECT p.campaign_id campaignId,COUNT(DISTINCT a.id) bookings,
    COUNT(DISTINCT CASE WHEN a.status='completed' THEN a.id END) completed,
    COUNT(DISTINCT CASE WHEN a.status='cancelled' THEN a.id END) cancelled
    FROM appointment_campaign_prices p JOIN appointments a ON (a.business_id,a.branch_id,a.id)=(p.business_id,p.branch_id,p.appointment_id)
    WHERE p.business_id=? AND p.discount_amount>0 GROUP BY p.campaign_id`,[businessId]);
  const totals=await conn.query(`SELECT p.campaign_id campaignId,i.currency_code currency,SUM(p.discount_amount) amount
    FROM appointment_campaign_prices p JOIN appointments a ON (a.business_id,a.branch_id,a.id)=(p.business_id,p.branch_id,p.appointment_id)
    JOIN appointment_items i ON (i.business_id,i.branch_id,i.appointment_id,i.id,i.offering_id)=
      (p.business_id,p.branch_id,p.appointment_id,p.item_id,p.offering_id)
    WHERE p.business_id=? AND p.discount_amount>0 AND a.status='completed' GROUP BY p.campaign_id,i.currency_code
    ORDER BY i.currency_code`,[businessId]);
  const stats=new Map(rules.map(rule=>[rule.id,{bookings:0,completed:0,cancelled:0,discounts:[]}]));
  for(const row of counts) {
    const entry=stats.get(String(row.campaignId));
    if(entry)Object.assign(entry,{bookings:Number(row.bookings),completed:Number(row.completed),cancelled:Number(row.cancelled)});
  }
  for(const {campaignId,currency,amount} of totals)
    stats.get(String(campaignId))?.discounts.push({currency,amount:decimal(minorUnits(amount))});
  const now=Date.now();
  return {timeZone,campaigns:rules.map(rule=>({...rule,status:campaignStatus(rule,now),revision:campaignRevision(rule),
    startsLocal:DateTime.fromISO(rule.startsAt,{zone:timeZone}).toFormat("yyyy-MM-dd'T'HH:mm"),
    endsLocal:DateTime.fromISO(rule.endsAt,{zone:timeZone}).toFormat("yyyy-MM-dd'T'HH:mm"),stats:stats.get(rule.id)}))};
}

function campaignDate(text,timeZone) {
  if(typeof text!=='string' || !localInput.test(text))fail(400,'Başlangıç ve bitiş için tarih ve saat seçin.');
  const date=DateTime.fromISO(text,{zone:timeZone});
  if(!date.isValid || date.year<1000 || date.year>9999 || date.toFormat("yyyy-MM-dd'T'HH:mm")!==text)
    fail(400,'İşletmenin saat diliminde geçerli bir tarih seçin.');
  return date.toJSDate();
}
function targetIds(input) {
  if(!Array.isArray(input) || input.length>250)fail(400,'Geçersiz kampanya kapsamı.');
  return [...new Set(input.map(id))];
}
function validateInput(input,timeZone) {
  const title=typeof input.title==='string'?input.title.trim():'', description=input.description??'';
  const {kind,basis,state}=input;
  if(!title || title.length>100)fail(400,'En fazla 100 karakterlik bir kampanya adı girin.');
  if(typeof description!=='string' || description.length>500)fail(400,'Açıklama en fazla 500 karakter olabilir.');
  if(!['percent','amount'].includes(kind) || !['booking','appointment'].includes(basis) ||
      !['draft','published','paused'].includes(state))fail(400,'Geçersiz kampanya türü, zamanı veya durumu.');
  const value=String(input.value??'');
  if(!digitAmount.test(value) || minorUnits(value)<=0n || (kind==='percent' && minorUnits(value)>10000n))
    fail(400,'Geçerli bir indirim tutarı girin.');
  const startsAt=campaignDate(input.startsAt,timeZone),endsAt=campaignDate(input.endsAt,timeZone);
  if(startsAt>=endsAt)fail(400,'Bitiş tarihi başlangıç tarihinden sonra olmalı.');
  const weekdays=input.weekdays??[];
  if(!Array.isArray(weekdays) || weekdays.some(day=>!days.includes(day)))fail(400,'Geçersiz kampanya günü.');
  const mask=weekdays.reduce((result,day)=>result|(1<<(day-1)),0);
  const startTime=input.startTime??null,endTime=input.endTime??null;
  if((startTime!==null || endTime!==null) && (typeof startTime!=='string' || typeof endTime!=='string' ||
      !dailyTime.test(startTime) || !dailyTime.test(endTime) || startTime>=endTime))
    fail(400,'Geçerli bir günlük başlangıç ve bitiş saati seçin.');
  return {fields:[title,description.trim(),kind,decimal(minorUnits(value)),basis,startsAt,endsAt,mask,
      minuteOfDay(startTime),minuteOfDay(endTime),state],
    branchIds:targetIds(input.branchIds??[]),serviceIds:targetIds(input.serviceIds??[])};
}
async function requireTargets(conn,businessId,table,ids) {
  if(!ids.length)return;
  const rows=await conn.query(`SELECT id FROM ${table} WHERE business_id=? AND id IN (${placeholders(ids)})`,[businessId,...ids]);
  if(rows.length!==ids.length)fail(400,'Yalnızca işletmenize ait şube ve hizmetleri seçebilirsiniz.');
}
async function requireFixedOffer(conn,businessId,{branchIds,serviceIds},kind) {
  const rules=[kind==='amount'?" AND o.currency_code='TRY'":'',
    branchIds.length?` AND o.branch_id IN (${placeholders(branchIds)})`:'',
    serviceIds.length?` AND o.service_id IN (${placeholders(serviceIds)})`:''];
  const [offering]=await conn.query(`SELECT o.id FROM offerings o
    JOIN services s ON (s.business_id,s.id)=(o.business_id,o.service_id)
    JOIN branches br ON (br.business_id,br.id)=(o.business_id,o.branch_id)
    WHERE o.business_id=? AND o.is_active AND s.is_active AND br.is_active
      AND o.price_mode='fixed' AND o.price_amount>0`+rules.join('')+' LIMIT 1',[businessId,...branchIds,...serviceIds]);
  if(!offering)fail(400,kind==='amount'?'Seçilen kapsamda TL cinsinden sabit fiyatlı bir hizmet tanımlayın.':
    'Seçilen kapsamda sabit fiyatlı bir hizmet tanımlayın.');
}
async function replaceTargets(conn,scope,table,column,ids) {
  await conn.query(`DELETE FROM ${table} WHERE business_id=? AND campaign_id=?`,scope);
  if(ids.length)await conn.query(`INSERT INTO ${table} (business_id,campaign_id,${column}) VALUES `+ids.map(()=>'(?,?,?)').join(','),
    ids.flatMap(targetId=>[...scope,targetId]));
}
async function saveCampaign(conn,businessId,input) {
  const timeZone=await campaignTimeZone(conn,businessId);
  const data=validateInput(input,timeZone);
  let campaignId=input.id==null?null:id(input.id);
  if(campaignId) {
    const [existing]=await conn.query('SELECT id FROM business_campaigns WHERE business_id=? AND id=? FOR UPDATE',[businessId,campaignId]);
    if(!existing)fail(404,'Kampanya bulunamadı.');
    const current=(await campaignRules(conn,businessId,false)).find(rule=>rule.id===campaignId);
    if(campaignRevision(current)!==input.expectedRevision)throw Object.assign(new Error('Kampanya değişti. Güncellenen kampanyayı açıp tekrar deneyin.'),
      {status:409,code:'CAMPAIGN_CHANGED'});
  }
  await requireTargets(conn,businessId,'branches',data.branchIds);
  await requireTargets(conn,businessId,'services',data.serviceIds);
  if(input.state==='published')await requireFixedOffer(conn,businessId,data,input.kind);
  if(campaignId) {
    await conn.query(`UPDATE business_campaigns SET title=?,description=?,kind=?,discount_value=?,basis=?,starts_at_utc=?,
      ends_at_utc=?,weekdays_mask=?,start_minute=?,end_minute=?,state=? WHERE business_id=? AND id=?`,[...data.fields,businessId,campaignId]);
  } else {
    const inserted=await conn.query(`INSERT INTO business_campaigns
      (business_id,title,description,kind,discount_value,basis,starts_at_utc,ends_at_utc,weekdays_mask,start_minute,end_minute,state)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,[businessId,...data.fields]);
    campaignId=String(inserted.insertId);
  }
  await replaceTargets(conn,[businessId,campaignId],'business_campaign_branches','branch_id',data.branchIds);
  await replaceTargets(conn,[businessId,campaignId],'business_campaign_services','service_id',data.serviceIds);
  return readCampaigns(conn,businessId);
}

module.exports={loadCampaigns,readCampaigns,saveCampaign,offerCampaigns,priceQuote,movePriceQuote,campaignSlotPrices};
