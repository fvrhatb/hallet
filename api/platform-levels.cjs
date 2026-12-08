const {fail,id,transaction}=require('./common.cjs');
const {readLevelScores}=require('./levels-scoring.cjs');

const pageSize=24;
const uuid=/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const badgeVisuals=new Set(['auto','ember','copper','gold','amethyst','aurora','crown']);
const configQuery='SELECT enabled,revision,business_rules businessRules,staff_rules staffRules FROM level_program_settings WHERE id=1';
const businessQuery=`SELECT b.id,b.name,b.slug,b.time_zone timeZone,b.is_active active,p.enabled,p.revision
  FROM businesses b LEFT JOIN business_level_preferences p ON p.business_id=b.id`;

function defaultRules(activeDayPoints){
  const names=['Başlangıç','İvme','İstikrar','İleri','Öncü','Zirve'];
  return {appointmentPoints:10,activeDayPoints,
    thresholds:[0,500,1500,3000,5000,10000].map((points,i)=>({name:names[i],points}))};
}

function hasFields(input,expected){
  return input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===expected.length&&
    expected.every(key=>Object.hasOwn(input,key));
}

function bounded(value,min,max){
  return Number.isSafeInteger(value)&&value>=min&&value<=max;
}

function validateRules(input){
  if(!hasFields(input,['appointmentPoints','activeDayPoints','thresholds'])||
    ![input.appointmentPoints,input.activeDayPoints].every(value=>bounded(value,0,1000))||
    !Array.isArray(input.thresholds)||!bounded(input.thresholds.length,2,12)){
    fail(400,'Puan ağırlıkları 0–1000 arasında olmalı ve 2–12 seviye tanımlanmalı.');
  }
  const names=new Set();
  let last=-1;
  const thresholds=input.thresholds.map((item,index)=>{
    if(!hasFields(item,['name','points']))fail(400,'Her seviye için ad ve puan eşiği gerekli.');
    const name=typeof item.name==='string'?item.name.trim():'';
    const label=name.toLocaleLowerCase('tr-TR');
    const points=item.points;
    if(!name||[...name].length>40||/[\p{Cc}\p{Cs}]/u.test(name)||names.has(label))fail(400,'Seviye adları benzersiz ve 1–40 karakter olmalı.');
    if(!bounded(points,0,1000000000)||points<=last||(!index&&points!==0))fail(400,'İlk seviye sıfır puandan başlamalı. Eşikler artan sırada olmalı.');
    names.add(label);
    last=points;
    return {name,points};
  });
  return {appointmentPoints:input.appointmentPoints,activeDayPoints:input.activeDayPoints,thresholds};
}

function settingInput(input,expected){
  if(!hasFields(input,expected)||typeof input.enabled!=='boolean'||!bounded(input.revision,0,4294967295)){
    fail(400,'Geçerli seviye durumu ve ayar sürümü gerekli.');
  }
}

function checkRevision(expected,current){
  if(expected!==current)fail(409,'Seviye ayarları değişti. Güncel ayarları yükleyip tekrar deneyin.');
}

const fromJson=value=>typeof value==='string'?JSON.parse(value):value;

async function readLevelConfig(conn){
  const [row]=await conn.query(configQuery);
  if(!row)return {enabled:false,revision:0,business:defaultRules(5),staff:defaultRules(2)};
  return {enabled:Number(row.enabled)===1,revision:Number(row.revision),business:fromJson(row.businessRules),staff:fromJson(row.staffRules)};
}

async function lockLevelConfig(conn){
  await conn.query(`INSERT INTO level_program_settings (id,business_rules,staff_rules) VALUES (1,?,?)
    ON DUPLICATE KEY UPDATE id=VALUES(id)`,[JSON.stringify(defaultRules(5)),JSON.stringify(defaultRules(2))]);
  return readLevelConfig(conn);
}

async function readBadgeOverrides(conn){
  const [row]=await conn.query('SELECT overrides_json overrides FROM level_badge_settings WHERE program_id=1');
  return row?fromJson(row.overrides):[];
}

function levelBadgeDefault({number,name}){
  return {id:number,name,visual:'auto',unlockLevel:number};
}

function badgeCatalog(config,overrides){
  const levels=config.staff.thresholds.map((level,index)=>({number:index+1,...level}));
  const byId=new Map(levels.map(level=>[level.number,levelBadgeDefault(level)]));
  for(const badge of overrides)byId.set(badge.id,badge);
  return {revision:config.revision,badges:[...byId.values()].sort((a,b)=>a.id-b.id),levels};
}

async function readLevelBadgeCatalog(conn,config){
  return badgeCatalog(config??await readLevelConfig(conn),await readBadgeOverrides(conn));
}

function validateBadges(input,catalog){
  if(input.length!==catalog.badges.length)fail(400,'Tüm rozetleri gönderin.');
  const remaining=new Set(catalog.badges.map(badge=>badge.id));
  return input.map(row=>{
    if(!hasFields(row,['id','name','visual','unlockLevel'])||!remaining.delete(row.id))fail(400,'Geçersiz veya yinelenen rozet.');
    const name=typeof row.name==='string'?row.name.trim():'';
    if(!name||[...name].length>40||/[\p{Cc}\p{Cs}]/u.test(name))fail(400,'Rozet adı 1–40 karakter olmalı.');
    if(!badgeVisuals.has(row.visual)||!bounded(row.unlockLevel,1,catalog.levels.length))fail(400,'Geçerli bir görsel ve açılma seviyesi seçin.');
    return {id:row.id,name,visual:row.visual,unlockLevel:row.unlockLevel};
  }).sort((a,b)=>a.id-b.id);
}

async function saveLevelBadgeCatalog(conn,input,actor){
  if(!hasFields(input,['revision','badges'])||!bounded(input.revision,0,4294967295)||!Array.isArray(input.badges)||
    !bounded(input.badges.length,2,12))fail(400,'Geçerli rozet ayarları gerekli.');
  return transaction(conn,async()=>{
    const config=await lockLevelConfig(conn);
    checkRevision(input.revision,config.revision);
    const current=await readLevelBadgeCatalog(conn,config);
    const badges=validateBadges(input.badges,current);
    if(JSON.stringify(badges)===JSON.stringify(current.badges))return current;
    const overrides=badges.filter(badge=>{
      const level=current.levels[badge.id-1];
      return !level||badge.name!==level.name||badge.visual!=='auto'||badge.unlockLevel!==badge.id;
    });
    await conn.query(`INSERT INTO level_badge_settings (program_id,overrides_json) VALUES (1,?)
      ON DUPLICATE KEY UPDATE overrides_json=VALUES(overrides_json)`,[JSON.stringify(overrides)]);
    await conn.query(`UPDATE level_program_settings SET revision=revision+1,updated_by=?,updated_at_utc=UTC_TIMESTAMP(6) WHERE id=1`,[actor]);
    return {revision:config.revision+1,badges,levels:current.levels};
  });
}

async function saveLevelConfig(conn,input,actor){
  settingInput(input,['enabled','revision','business','staff']);
  const business=validateRules(input.business),staff=validateRules(input.staff);
  const businessRules=JSON.stringify(business),staffRules=JSON.stringify(staff);
  return transaction(conn,async()=>{
    const current=await lockLevelConfig(conn);
    checkRevision(input.revision,current.revision);
    if(current.enabled===input.enabled&&JSON.stringify(current.business)===businessRules&&JSON.stringify(current.staff)===staffRules)return current;
    if(staff.thresholds.length<current.staff.thresholds.length){
      const overrides=await readBadgeOverrides(conn);
      if(overrides.some(badge=>badge.unlockLevel>staff.thresholds.length)){
        fail(400,'Bu seviyeye bağlı özel rozet var. Önce rozetin açılma seviyesini değiştirin.');
      }
    }
    await conn.query(`UPDATE level_program_settings SET enabled=?,business_rules=?,staff_rules=?,revision=revision+1,
      updated_by=?,updated_at_utc=UTC_TIMESTAMP(6) WHERE id=1`,[Number(input.enabled),businessRules,staffRules,actor]);
    return {enabled:input.enabled,revision:current.revision+1,business,staff};
  });
}

function businessDto(row){
  return {id:String(row.id),name:row.name,slug:row.slug,timeZone:row.timeZone,active:Number(row.active)===1,
    enabled:Number(row.enabled)===1,revision:Number(row.revision??0)};
}

async function listLevelBusinesses(conn,{q='',before}={}){
  if(typeof q!=='string'||[...q].length>160||/[\p{Cc}\p{Cs}]/u.test(q))fail(400,'Arama en fazla 160 karakter olabilir.');
  const search=q.trim(),filters=[],args=[];
  if(search){filters.push('(LOCATE(?,b.name)>0 OR LOCATE(?,b.slug)>0)');args.push(search,search.toLowerCase());}
  if(before!==undefined){filters.push('b.id<?');args.push(BigInt(id(before)));}
  const where=filters.length?' WHERE '+filters.join(' AND '):'';
  const config=await readLevelConfig(conn);
  const rows=await conn.query(`${businessQuery}${where} ORDER BY b.id DESC LIMIT ${pageSize+1}`,args);
  const businesses=rows.slice(0,pageSize).map(businessDto);
  return {config,businesses,nextCursor:rows.length>pageSize?businesses.at(-1).id:null};
}

async function readAdjustments(conn,businessId){
  const rows=await conn.query(`SELECT a.id,a.resource_id staffId,r.name staffName,a.points_delta points,a.reason,
    a.actor_email actorEmail,a.created_at_utc createdAt FROM level_point_adjustments a
    LEFT JOIN resources r ON r.business_id=a.business_id AND r.id=a.resource_id
    WHERE a.business_id=? ORDER BY a.id DESC LIMIT 30`,[businessId]);
  return rows.map(row=>({...row,id:String(row.id),staffId:row.staffId==null?null:String(row.staffId),points:Number(row.points)}));
}

async function readLevelDetails(conn,value,{preview=false}={}){
  const businessId=BigInt(id(value));
  const [row]=await conn.query(`${businessQuery} WHERE b.id=?`,[businessId]);
  if(!row)fail(404,'İşletme bulunamadı.');
  const business=businessDto(row),config=await readLevelConfig(conn);
  if(!preview&&(!config.enabled||!business.enabled))return {config,business,staff:[]};
  const scores=await readLevelScores(conn,business,config);
  return {config,...scores,...(preview?{adjustments:await readAdjustments(conn,businessId)}:{})};
}

async function lockBusiness(conn,businessId){
  const [row]=await conn.query('SELECT id FROM businesses WHERE id=? FOR UPDATE',[businessId]);
  if(!row)fail(404,'İşletme bulunamadı.');
}

async function setBusinessLevelPreference(conn,value,input,{locked=false}={}){
  settingInput(input,['enabled','revision']);
  const businessId=BigInt(id(value));
  const save=async()=>{
    if(!locked)await lockBusiness(conn,businessId);
    const [row]=await conn.query('SELECT enabled,revision FROM business_level_preferences WHERE business_id=?',[businessId]);
    checkRevision(input.revision,Number(row?.revision??0));
    if(input.enabled===(Number(row?.enabled)===1))return;
    await conn.query(`INSERT INTO business_level_preferences (business_id,enabled) VALUES (?,?)
      ON DUPLICATE KEY UPDATE enabled=VALUES(enabled),revision=revision+1,updated_at_utc=UTC_TIMESTAMP(6)`,[businessId,Number(input.enabled)]);
  };
  return locked?save():transaction(conn,save);
}

async function adjustLevelPoints(conn,value,input,actor){
  if(!hasFields(input,['staffId','points','reason','requestId'])||!bounded(input.points,-100000,100000)||input.points===0||
    typeof input.requestId!=='string'||!uuid.test(input.requestId))fail(400,'Geçerli, sıfırdan farklı bir puan düzeltmesi girin.');
  const reason=typeof input.reason==='string'?input.reason.trim():'';
  if(!reason||[...reason].length>180||/[\p{Cc}\p{Cs}]/u.test(reason))fail(400,'Düzeltme gerekçesi 1–180 karakter olmalı.');
  const businessId=BigInt(id(value)),staffId=input.staffId===null?null:BigInt(id(input.staffId)),requestId=input.requestId.toLowerCase();
  return transaction(conn,async()=>{
    await lockBusiness(conn,businessId);
    const [existing]=await conn.query(`SELECT resource_id staffId,points_delta points,reason,actor_email actorEmail
      FROM level_point_adjustments WHERE business_id=? AND request_id=?`,[businessId,requestId]);
    if(existing){
      if(String(existing.staffId)!==String(staffId)||Number(existing.points)!==input.points||existing.reason!==reason||existing.actorEmail!==actor){
        fail(409,'Bu düzeltme isteği başka bilgilerle kaydedilmiş.');
      }
      return;
    }
    if(staffId!==null){
      const [resource]=await conn.query("SELECT id FROM resources WHERE business_id=? AND id=? AND kind='staff'",[businessId,staffId]);
      if(!resource)fail(404,'Personel bulunamadı.');
    }
    await conn.query(`INSERT INTO level_point_adjustments (business_id,resource_id,points_delta,reason,actor_email,request_id)
      VALUES (?,?,?,?,?,?)`,[businessId,staffId,input.points,reason,actor,requestId]);
  });
}

module.exports={readLevelConfig,saveLevelConfig,listLevelBusinesses,readLevelDetails,setBusinessLevelPreference,adjustLevelPoints,
  readLevelBadgeCatalog,saveLevelBadgeCatalog};
