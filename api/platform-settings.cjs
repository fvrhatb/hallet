const {fail,transaction}=require('./common.cjs');
const {normalizeCustomerEmail}=require('./customer-account.cjs');
const {DateTime}=require('luxon');

const defaultMaintenanceMessage='Kısa bir bakım yapıyoruz. Lütfen biraz sonra tekrar gel.';
const scheduleZone='Europe/Istanbul';
const defaults={name:'Hallet',description:'',supportEmail:'',maintenanceEnabled:false,maintenanceMessage:'',
  revision:0,updatedAt:null,updatedBy:null};
const selects=`SELECT s.platform_name name,s.platform_description description,s.support_email supportEmail,
  s.maintenance_enabled maintenanceEnabled,s.maintenance_message maintenanceMessage,s.revision,
  s.updated_at_utc updatedAt,s.updated_by updatedBy,m.starts_at_utc maintenanceStartsAt,m.ends_at_utc maintenanceEndsAt
  FROM platform_general_settings s LEFT JOIN platform_maintenance_schedule m USING (environment_scope)
  WHERE s.environment_scope=?`;
const sections={
  profile:{name:'platform_name',description:'platform_description',supportEmail:'support_email'},
  maintenance:{maintenanceEnabled:'maintenance_enabled',maintenanceMessage:'maintenance_message'},
  schedule:{startsAt:'starts_at_utc',endsAt:'ends_at_utc'}
};

function cleanText(value,max,label,{required=false,multiline=false}={}){
  if(typeof value!=='string')fail(400,`${label} metin olmalı.`);
  const clean=(multiline?value.replace(/\r\n?/g,'\n'):value).trim();
  const inspected=multiline?clean.replaceAll('\n',''):clean;
  if(/[\p{Cc}\p{Cs}]/u.test(inspected)||(required&&!clean)||[...clean].length>max){
    fail(400,`${label} ${required?'1–'+max+' karakter olmalı':'en fazla '+max+' karakter olabilir'}.`);
  }
  return clean;
}

function validateSettings(input){
  const {section,revision}=input;
  if(typeof section!=='string'||!Object.hasOwn(sections,section)||!Number.isSafeInteger(revision)||revision<0||revision>4294967295){
    fail(400,'Geçerli bir ayar bölümü ve sürümü gerekli.');
  }
  const columns=sections[section];
  if(Object.keys(input).length!==Object.keys(columns).length+2||Object.keys(columns).some(key=>!Object.hasOwn(input,key))){
    fail(400,'Geçersiz ayar alanları.');
  }
  if(section==='schedule')return {revision,schedule:parseSchedule(input)};
  if(section==='maintenance'){
    if(typeof input.maintenanceEnabled!=='boolean')fail(400,'Bakım durumu gerekli.');
    return {revision,columns,values:{maintenanceEnabled:input.maintenanceEnabled,
      maintenanceMessage:cleanText(input.maintenanceMessage,500,'Bakım mesajı',{multiline:true})}};
  }
  const address=cleanText(input.supportEmail,254,'Destek e-postası');
  const supportEmail=address?normalizeCustomerEmail(address):'';
  if(supportEmail===null)fail(400,'Geçerli bir destek e-postası girin.');
  return {revision,columns,values:{name:cleanText(input.name,80,'Platform adı',{required:true}),
    description:cleanText(input.description,240,'Platform açıklaması'),supportEmail}};
}

function scheduleDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value))fail(400,'Geçerli bir tarih ve saat seçin.');
  const date=DateTime.fromISO(value,{zone:scheduleZone});
  if(!date.isValid||date.year<1001||date.year>9998||date.toFormat("yyyy-LL-dd'T'HH:mm")!==value||date.getPossibleOffsets().length!==1){
    fail(400,'İstanbul saatine göre geçerli bir tarih ve saat seçin.');
  }
  return date.toJSDate();
}

function parseSchedule({startsAt,endsAt}){
  if(startsAt===null&&endsAt===null)return null;
  const start=scheduleDate(startsAt),end=scheduleDate(endsAt);
  if(end<=start)fail(400,'Bitiş tarihi ve saati başlangıçtan sonra olmalı.');
  return {startsAt:start,endsAt:end};
}

async function readPlatformSettings(conn,scope){
  const [row={}]=await conn.query(selects,[scope]);
  const {maintenanceStartsAt,maintenanceEndsAt,...settings}=row;
  const maintenanceSchedule=maintenanceStartsAt&&maintenanceEndsAt?{startsAt:maintenanceStartsAt,endsAt:maintenanceEndsAt}:null;
  return {...defaults,...settings,environmentScope:scope,revision:Number(row.revision??0),
    maintenanceEnabled:Number(row.maintenanceEnabled)===1,maintenanceSchedule};
}

async function saveSchedule(conn,scope,schedule,current,now){
  if(!schedule){
    if(!current)return false;
    await conn.query('DELETE FROM platform_maintenance_schedule WHERE environment_scope=?',[scope]);
    return true;
  }
  const {startsAt,endsAt}=schedule;
  const sameStart=Boolean(current)&&+current.startsAt===+startsAt;
  if(sameStart&&+current.endsAt===+endsAt)return false;
  if(+endsAt<=now || (+startsAt<=now&&(!sameStart||+current.endsAt<=now))){
    fail(400,'Yeni bir bakım planı için gelecekteki başlangıç ve bitiş saatlerini seçin.');
  }
  await conn.query(`INSERT INTO platform_maintenance_schedule (environment_scope,starts_at_utc,ends_at_utc) VALUES (?,?,?)
    ON DUPLICATE KEY UPDATE starts_at_utc=VALUES(starts_at_utc),ends_at_utc=VALUES(ends_at_utc)`,[scope,startsAt,endsAt]);
  return true;
}

async function updatePlatformSettings(conn,scope,input,operatorEmail,now=Date.now){
  const {revision,columns,values,schedule}=validateSettings(input);
  return transaction(conn,async()=>{
    // Serialize all settings writes on the scope row. A missing plan needs no gap lock.
    await conn.query(`INSERT INTO platform_general_settings (environment_scope) VALUES (?)
      ON DUPLICATE KEY UPDATE environment_scope=VALUES(environment_scope)`,[scope]);
    const current=await readPlatformSettings(conn,scope);
    if(current.revision!==revision)fail(409,'Ayarlar değişti. Güncel ayarları yükleyip tekrar deneyin.');
    let assignments='',params=[];
    if(input.section==='schedule'){
      if(!await saveSchedule(conn,scope,schedule,current.maintenanceSchedule,now()))return current;
    }else{
      if(Object.keys(values).every(key=>values[key]===current[key]))return current;
      assignments=Object.values(columns).map(column=>column+'=?,').join('');
      params=Object.values(values).map(value=>typeof value==='boolean'?Number(value):value);
    }
    await conn.query(`UPDATE platform_general_settings SET ${assignments}revision=revision+1,
      updated_at_utc=UTC_TIMESTAMP(6),updated_by=? WHERE environment_scope=?`,[
      ...params,operatorEmail,scope]);
    return readPlatformSettings(conn,scope);
  });
}

function maintenanceActive(settings,now=Date.now()){
  if(settings?.maintenanceEnabled)return true;
  const plan=settings?.maintenanceSchedule;
  return Boolean(plan&&+plan.startsAt<=now&&now<+plan.endsAt);
}

function createPlatformSettingsCache(read,{ttl=5000,now=Date.now}={}){
  let value=null,expiresAt=0,pending;
  function remember(settings){
    if(settings?.revision<value?.revision)return;
    value=settings;
    expiresAt=now()+ttl;
    pending=null;
  }
  async function load(){
    if(now()<expiresAt)return value;
    if(!pending){
      function finish(settings){
        if(pending!==fetch)return;
        pending=null;
        remember(settings);
      }
      const fetch=read().then(finish,()=>finish(value));
      pending=fetch;
    }
    await pending;
    return value;
  }
  return {load,remember};
}

module.exports={defaultMaintenanceMessage,readPlatformSettings,updatePlatformSettings,createPlatformSettingsCache,maintenanceActive};
