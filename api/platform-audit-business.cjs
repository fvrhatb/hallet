const {id}=require('./common.cjs');
const {readProfile}=require('./profile.cjs');
const {readAppointmentPolicy}=require('./appointment-policy.cjs');
const {readCatalog}=require('./owner-catalog.cjs');
const {changesOf}=require('./platform-audit-diffs.cjs');
const {plans}=require('../public/landing/plans.js');

const weekdays=['Pazar','Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi'];
const active=value=>Number(value)===1?'Aktif':'Pasif';
const minutes=value=>value==null?'Kapalı':`${value} dk`;
const clock=value=>`${String(Math.floor(value/60)).padStart(2,'0')}:${String(value%60).padStart(2,'0')}`;
const currency=new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY'});
const priceMode={fixed:'Sabit fiyat',from:'Başlangıç fiyatı',quote:'Teklif usulü'};
const businessLabels={
  profile:{name:'İşletme adı',phone:'Telefon',address:'Adres'},
  status:{active:'İşletme durumu'},
  branch:{name:'Şube adı',address:'Şube adresi'},
  hours:Object.fromEntries([1,2,3,4,5,6,0].map(day=>['day'+day,weekdays[day]])),
  policy:{cancelNoticeMinutes:'İptal için gereken süre',changeNoticeMinutes:'Değişiklik için gereken süre',usesBranchOverrides:'Şubeye özel eski kurallar'},
  staff:{name:'Personel adı',active:'Personel durumu',branches:'Bağlı şubeler'},
  services:{name:'Hizmet adı',active:'Hizmet durumu'},
  subscription:{planCode:'Yeni dönemin paketi',period:'Faturalandırma dönemi',startsOn:'Dönem başlangıcı',endsOn:'Dönem bitişi'}
};

function hoursSnapshot(rows){
  const byDay=Array.from({length:7},()=>[]);
  for(const {weekday,startMinute,endMinute} of rows)byDay[weekday].push(`${clock(startMinute)}–${clock(endMinute)}`);
  return Object.fromEntries(byDay.map((hours,day)=>['day'+day,hours.join(' · ')||'Kapalı']));
}

async function catalogSnapshot(conn,businessId,action,input){
  if(input.id===undefined)return {};
  const key=id(input.id);
  const catalog=await readCatalog(conn,businessId);
  const item=catalog[action].find(row=>row.id===key);
  if(!item)return {};
  const branchRows=await conn.query('SELECT id,name FROM branches WHERE business_id=?',[businessId]);
  const branchLabels=new Map(branchRows.map(row=>[String(row.id),`${row.name} (#${row.id})`]));
  const staffLabels=new Map(catalog.staff.map(row=>[row.id,`${row.name} (#${row.id})`]));
  const names=(ids,labels)=>ids.map(value=>labels.get(value)??`#${value}`).sort().join(', ')||null;
  const details={name:item.name,active:active(item.active)};
  if(action==='staff')return {...details,branches:names(item.branchIds,branchLabels)};
  return {...details,offers:Object.fromEntries(item.offers.map(offer=>[offer.branchId,{
    label:branchLabels.get(offer.branchId)??`Şube #${offer.branchId}`,
    active:active(offer.active),duration:minutes(offer.durationMinutes),priceMode:priceMode[offer.priceMode],
    price:offer.price==null?null:currency.format(offer.price),staff:names(offer.staffIds,staffLabels)
  }]))};
}

async function previousBusinessValues(conn,businessId,business,action,input){
  switch(action){
    case 'status': return {active:active(business.active)};
    case 'profile': return readProfile(conn,businessId,business.slug);
    case 'branch': {
      const [branch]=await conn.query('SELECT id,name,address FROM branches WHERE business_id=? AND id=?',[businessId,BigInt(id(input.branchId))]);
      return branch??{};
    }
    case 'hours': return hoursSnapshot(await conn.query(`SELECT weekday,start_minute startMinute,end_minute endMinute
      FROM branch_weekly_hours WHERE business_id=? AND branch_id=? ORDER BY weekday,start_minute`,[businessId,BigInt(id(input.branchId))]));
    case 'policy': return policySnapshot(await readAppointmentPolicy(conn,businessId));
    case 'staff': case 'services': return catalogSnapshot(conn,businessId,action,input);
    case 'subscription': return {planCode:null,period:null,startsOn:null,endsOn:null};
  }
}

function policySnapshot(policy){
  return {cancelNoticeMinutes:minutes(policy.cancelNoticeMinutes),changeNoticeMinutes:minutes(policy.changeNoticeMinutes),
    usesBranchOverrides:policy.usesBranchOverrides};
}

function offerChanges(before,after){
  const previous=before.offers??{},current=after.offers??{};
  return [...new Set([...Object.keys(previous),...Object.keys(current)])].flatMap(branchId=>{
    const left=previous[branchId],right=current[branchId];
    const branch=(right??left).label;
    const fields={active:'Durum',duration:'Süre',priceMode:'Fiyat biçimi',price:'Fiyat',staff:'Uygun personel'};
    const empty=Object.fromEntries(Object.keys(fields).map(key=>[key,null]));
    return changesOf(left??empty,right??empty,Object.fromEntries(Object.entries(fields).map(([key,label])=>[key,`${branch} · ${label}`])));
  });
}

async function businessAuditChanges(conn,businessId,action,previous,result){
  let next=result;
  switch(action){
    case 'status': next={active:active(result.active)};break;
    case 'hours': next=hoursSnapshot(result.hours);break;
    case 'policy': next=policySnapshot(result);break;
    case 'staff': case 'services': next=await catalogSnapshot(conn,businessId,action,result);break;
    case 'subscription': {
      const [term]=await conn.query(`SELECT plan_code planCode,billing_period period
        FROM business_subscription_periods WHERE business_id=? AND starts_on=?`,[businessId,result.startsOn]);
      next={...result,planCode:plans[term.planCode].name,period:term.period==='yearly'?'Yıllık':'Aylık'};
      break;
    }
  }
  const labels=businessLabels[action];
  const before=Object.keys(previous).length?previous:Object.fromEntries(Object.keys(labels).map(key=>[key,null]));
  return [...changesOf(before,next,labels),...(action==='services'?offerChanges(before,next):[])];
}

module.exports={previousBusinessValues,businessAuditChanges};
