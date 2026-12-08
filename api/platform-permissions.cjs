const {fail,id,transaction}=require('./common.cjs');
const {normalizeGoogleEmail}=require('./account.cjs');
const {changesOf,recordAuditDiff}=require('./platform-audit-diffs.cjs');

const modules=[
  ['genel-bakis','Genel bakış'],['isletmeler','İşletmeler',true],['abonelikler','Abonelikler',true],['paketler','Paketler',true],
  ['randevu-trafigi','Randevu trafiği'],['kullanicilar','Kullanıcılar',true],['faturalandirma','Faturalandırma',true],
  ['bildirimler','Bildirimler',true],['duyurular','Duyurular',true],['destek','Destek talepleri',true],
  ['entegrasyonlar','Entegrasyonlar',true],['sistem-durumu','Sistem durumu'],['rozetler','Rozetler',true],
  ['fotograf-galerisi','Fotoğraf galerisi',true]
].map(([key,label,writable=false])=>({key,label,writable}));
const byKey=new Map(modules.map(module=>[module.key,module]));
const permissionLabels=Object.fromEntries(modules.map(({key,label})=>[key,'Menü izni · '+label]));
const permissionModes={read:'Görüntüleme',write:'Düzenleme'};
const pageSize=30;
const operatorsTable=`SELECT id,email,name,permissions_json permissions,is_active active,(google_sub IS NOT NULL) linked,
  revision,created_at_utc createdAt,updated_at_utc updatedAt,last_login_at_utc lastLoginAt FROM platform_operators`;

const allowedModes=(module,mode)=>mode==='read'||(mode==='write'&&module.writable);
function validatePermissions(input,{allowEmpty=false}={}){
  if(!input||typeof input!=='object'||Array.isArray(input))fail(400,'Menü izinlerini seçin.');
  for(const [key,mode] of Object.entries(input)){
    const module=byKey.get(key);
    if(!module||!allowedModes(module,mode))fail(400,'Geçersiz menü izni.');
  }
  const permissions=parseOperatorPermissions(input);
  if(!allowEmpty&&!Object.keys(permissions).length)fail(400,'En az bir menüye erişim verin.');
  return permissions;
}

function parseOperatorPermissions(input){
  const value=typeof input==='string'?parseJson(input):input;
  if(!value||typeof value!=='object'||Array.isArray(value))return {};
  return Object.fromEntries(modules.filter(module=>Object.hasOwn(value,module.key)&&allowedModes(module,value[module.key]))
    .map(({key})=>[key,value[key]]));
}

function parseJson(input){
  try {return JSON.parse(input);}catch{return null;}
}

const routeRules={
  platformDomains:['isletmeler'],platformDomainCheck:['isletmeler',true],
  platformOverview:['genel-bakis'],platformBusinesses:['isletmeler'],platformBusinessDetail:['isletmeler'],platformBusinessChange:['isletmeler',true],
  platformSubscriptions:['abonelikler'],platformSubscriptionRenew:['abonelikler',true],
  platformPlans:['paketler'],platformPlanChange:['paketler',true],platformAppointmentTraffic:['randevu-trafigi'],
  platformUsers:['kullanicilar'],platformUserDetail:['kullanicilar'],platformUserSuspension:['kullanicilar',true],
  platformBilling:['faturalandirma'],platformBillingDetail:['faturalandirma'],platformBillingRecord:['faturalandirma',true],
  platformBillingVoid:['faturalandirma',true],platformNotifications:['bildirimler'],platformNotificationRetry:['bildirimler',true],
  platformAnnouncements:['duyurular'],platformAnnouncementArchive:['duyurular',true],
  platformSupport:['destek'],platformSupportDetail:['destek'],platformSupportReply:['destek',true],platformSupportResolve:['destek',true],
  platformIntegrations:['entegrasyonlar'],platformIntegrationTest:['entegrasyonlar',true],platformIntegrationChange:['entegrasyonlar',true],
  platformTelegramPreferences:['entegrasyonlar'],
  platformSystemStatus:['sistem-durumu'],platformBadges:['rozetler'],platformBadgeDetail:['rozetler'],platformBadgeChange:['rozetler',true],
  platformGallery:['fotograf-galerisi'],platformGalleryCreate:['fotograf-galerisi',true],
  platformGalleryEdit:['fotograf-galerisi',true],platformGalleryImage:['fotograf-galerisi'],
  platformGalleryCategoryCreate:['fotograf-galerisi',true],platformGalleryCategoryEdit:['fotograf-galerisi',true]
};
const optionsRules=new Map([['duyurular',true],['randevu-trafigi',false],['kullanicilar',false]]);

function canUsePlatformModule(operator,key,write=false){
  if(!operator)return false;
  if(!operator.id)return true;
  const mode=operator.permissions?.[key];
  return mode==='write'||(!write&&mode==='read');
}

function denied(){
  throw Object.assign(new Error('Bu işlem için Hallet yönetim yetkiniz yok.'),{status:403,code:'PLATFORM_PERMISSION_DENIED'});
}

function checkPlatformPermission(operator,route,{method,businessAction,section}={}){
  if(!operator)denied();
  if(route==='platformBusinessOptions'){
    if(!optionsRules.has(section))fail(400,'Geçerli bir işletme seçici kapsamı gerekli.');
    if(!canUsePlatformModule(operator,section,optionsRules.get(section)))denied();
    return;
  }
  if(!operator.id||route==='platformPanels')return;
  if(!Object.hasOwn(routeRules,route))denied();
  const [key,write]=routeRules[route];
  if(!canUsePlatformModule(operator,key,write||(route==='platformAnnouncements'&&method==='POST')||
    (route==='platformTelegramPreferences'&&method==='PUT')))denied();
  if(route==='platformBusinessChange'){
    if(businessAction==='subscription'&&!canUsePlatformModule(operator,'abonelikler',true))denied();
    if(businessAction==='policy'&&!canUsePlatformModule(operator,'randevu-trafigi'))denied();
  }
}

async function platformBusinessOptions(conn,{q='',before}={}){
  if(typeof q!=='string'||q.trim().length>100)fail(400,'Arama en fazla 100 karakter olabilir.');
  const filters=[],args=[],term=q.trim();
  if(term){filters.push('(LOCATE(?,name)>0 OR LOCATE(?,slug)>0)');args.push(term,term);}
  if(before!==undefined){filters.push('id<?');args.push(BigInt(id(before)));}
  const rows=await conn.query(`SELECT id,slug,name,is_active active FROM businesses${filters.length?' WHERE '+filters.join(' AND '):''}
    ORDER BY id DESC LIMIT ${pageSize+1}`,args);
  const businesses=rows.slice(0,pageSize).map(row=>({...row,id:String(row.id),active:Number(row.active)===1}));
  return {businesses,nextCursor:rows.length>pageSize?businesses.at(-1).id:null};
}

function publicOperator(row){
  return {...row,id:String(row.id),revision:String(row.revision),linked:Number(row.linked)===1,active:Number(row.active)===1,
    permissions:parseOperatorPermissions(row.permissions)};
}

async function listOperators(conn,primaryEmail,{before}={}){
  const args=before===undefined?[]:[BigInt(id(before))];
  const rows=await conn.query(`${operatorsTable}${args.length?' WHERE id<?':''} ORDER BY id DESC LIMIT ${pageSize+1}`,args);
  const operators=rows.slice(0,pageSize).map(publicOperator);
  return {primary:{email:primaryEmail},modules,operators,nextCursor:rows.length>pageSize?operators.at(-1).id:null};
}

async function operatorById(conn,operatorId,lock=false){
  const [row]=await conn.query(`${operatorsTable} WHERE id=?${lock?' FOR UPDATE':''}`,[operatorId]);
  if(!row)fail(404,'Yönetici bulunamadı.');
  return publicOperator(row);
}

async function operatorDetails(conn,operator){
  const history=await conn.query(`SELECT action,actor_email actorEmail,created_at_utc createdAt
    FROM platform_operator_actions WHERE operator_id=? ORDER BY id DESC LIMIT 30`,[BigInt(operator.id)]);
  return {operator,history};
}

async function readOperator(conn,value){
  return operatorDetails(conn,await operatorById(conn,BigInt(id(value))));
}

function operatorName(input){
  const name=typeof input==='string'?input.trim():'';
  if(!name||[...name].length>100||/[\x00-\x1f\x7f\p{Cs}]/u.test(name))fail(400,'Yönetici adı en fazla 100 karakter olabilir ve geçerli metin içermelidir.');
  return name;
}

function operatorPermissionChanges(before,after){
  const snapshot=permissions=>{
    const allowed=parseOperatorPermissions(permissions);
    return permissions==null?{}:Object.fromEntries(modules.map(({key})=>[key,permissionModes[allowed[key]]??'Erişim yok']));
  };
  return changesOf(snapshot(before),snapshot(after),permissionLabels);
}

async function audit(conn,operatorId,action,actor,permissions,previous,next){
  const event=await conn.query(`INSERT INTO platform_operator_actions (operator_id,action,actor_email,permissions_json)
    VALUES (?,?,?,?)`,[operatorId,action,actor,permissions]);
  const values=(operator)=>({name:operator.name,access:operator.active?'Açık':'Kapalı'});
  const changes=changesOf(previous?values(previous):{name:null,access:null},values(next),
    {name:'Yönetici adı',access:'Yönetim erişimi'});
  await recordAuditDiff(conn,'operators',event.insertId,[...changes,...operatorPermissionChanges(previous?.permissions??{},permissions)]);
}

async function createOperator(conn,input,primaryEmail){
  const email=normalizeGoogleEmail(input.email),name=operatorName(input.name),permissions=JSON.stringify(validatePermissions(input.permissions));
  if(!email)fail(400,'Yönetici girişi için geçerli bir Gmail adresi girin.');
  if(email===normalizeGoogleEmail(primaryEmail))fail(409,'Ana yönetici hesabı zaten kayıtlı.');
  return transaction(conn,async()=>{
    let result;
    try{
      result=await conn.query('INSERT INTO platform_operators (email,name,permissions_json) VALUES (?,?,?)',[email,name,permissions]);
    }catch(error){
      if(error.errno===1062)fail(409,'Bu Gmail adresi zaten yönetici listesinde.');
      throw error;
    }
    await audit(conn,result.insertId,'created',primaryEmail,permissions,null,{name,active:true});
    return readOperator(conn,result.insertId);
  });
}

async function updateOperator(conn,value,input,primaryEmail){
  const operatorId=BigInt(id(value)),revision=id(input.revision),name=operatorName(input.name);
  const {active}=input;
  if(typeof active!=='boolean')fail(400,'Yönetici erişim durumu gerekli.');
  const permissions=JSON.stringify(validatePermissions(input.permissions,{allowEmpty:!active}));
  return transaction(conn,async()=>{
    const previous=await operatorById(conn,operatorId,true);
    if(previous.revision!==revision)fail(409,'Yönetici erişimi değişti. Güncel izinleri kontrol edin.');
    if(previous.active===active&&previous.name===name&&JSON.stringify(previous.permissions)===permissions)return operatorDetails(conn,previous);
    await conn.query(`UPDATE platform_operators SET name=?,permissions_json=?,is_active=?,
      revision=revision+1,updated_at_utc=UTC_TIMESTAMP(6) WHERE id=?`,[name,permissions,Number(active),operatorId]);
    if(!active)await conn.query('DELETE FROM platform_operator_sessions WHERE operator_id=?',[operatorId]);
    const action=previous.active===active?'updated':active?'restored':'revoked';
    await audit(conn,operatorId,action,primaryEmail,permissions,previous,{name,active});
    return readOperator(conn,operatorId);
  });
}

module.exports={parseOperatorPermissions,validatePermissions,checkPlatformPermission,canUsePlatformModule,
  listOperators,readOperator,createOperator,updateOperator,platformBusinessOptions,operatorPermissionChanges};
