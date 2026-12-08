const {DateTime}=require('luxon');
const {fail,id}=require('./common.cjs');
const {readAuditDiff,readAuditDiffBatch}=require('./platform-audit-diffs.cjs');
const {readActionChanges,readActionChangesBatch}=require('./platform-audit-action-details.cjs');
const milestones=require('../public/booking/membership-levels.js');
const specialBadges=require('../public/booking/special-badges.js');
const {plans}=require('../public/landing/plans.js');

const pageSizes=['15','30','50'];
const exportBatchSize=100;
const zone='Europe/Istanbul';
const categories=Object.entries({
  business:'İşletmeler',plan:'Paketler',users:'Kullanıcılar',billing:'Faturalandırma',notifications:'Bildirimler',
  announcements:'Duyurular',support:'Destek talepleri',integrations:'Entegrasyonlar',badges:'Rozetler',permissions:'Yönetici yetkileri'
}).map(([key,label])=>({key,label}));
const typeGroups={
  business:{'business.profile':'İşletme bilgileri güncellendi','business.status':'İşletme durumu değişti',
    'business.branch':'Şube bilgileri güncellendi','business.hours':'Şube saatleri güncellendi','business.policy':'Randevu kuralları güncellendi',
    'business.staff':'Ekip güncellendi','business.services':'Hizmetler güncellendi','business.subscription':'Abonelik dönemi tanımlandı veya uzatıldı'},
  plan:{'plan.updated':'Paket ayarları güncellendi'},
  users:{'user.ban':'Hesap askıya alındı','user.unban':'Hesap erişimi geri açıldı'},
  billing:{'billing.charge':'Borç kaydedildi','billing.charge_void':'Borç kaydı iptal edildi',
    'billing.payment':'Tahsilat kaydedildi','billing.payment_void':'Tahsilat iptal edildi'},
  notifications:{'notification.retry':'WhatsApp bildirimi yeniden kuyruğa alındı'},
  announcements:{'announcement.published':'Duyuru yayınlandı','announcement.archived':'Duyuru yayından kaldırıldı'},
  support:{'support.replied':'Destek talebi yanıtlandı','support.resolved':'Destek talebi çözüldü'},
  integrations:{'integration.enabled':'Entegrasyon açıldı','integration.disabled':'Entegrasyon kapatıldı','integration.tested':'Entegrasyon bağlantısı test edildi'},
  badges:{'badge.grant':'Rozet verildi','badge.revoke':'Rozet geri alındı'},
  permissions:{'operator.created':'Yönetici eklendi','operator.updated':'Yönetici izinleri güncellendi',
    'operator.revoked':'Yönetici erişimi geri alındı','operator.restored':'Yönetici erişimi geri açıldı'}
};
const types=Object.entries(typeGroups).flatMap(([category,actions])=>Object.entries(actions).map(([key,label])=>({key,label,category})));
const typesByKey=new Map(types.map(event=>[event.key,event]));
const badgeNames=new Map([...milestones.map(badge=>['tenure-'+badge.months,badge.name]),...specialBadges.map(badge=>[badge.code,badge.name])]);
const providerNames={sms:'Twilio SMS',whatsapp:'Twilio WhatsApp',smtp:'SMTP',google:'Google ile giriş'};
const text=expression=>`CONVERT(${expression} USING utf8mb4) COLLATE utf8mb4_bin`;
const searchable=(expression,collation='utf8mb4_turkish_ci')=>`CONVERT(${expression} USING utf8mb4) COLLATE ${collation}`;
const includes=(expression,collation)=>`LOCATE(${searchable('?',collation)},${searchable(expression,collation)})>0`;
const businessMatch=alias=>`(${includes(alias+'.name')} OR ${includes(alias+'.slug','utf8mb4_unicode_ci')})`;
const groups=key=>Object.keys(typeGroups[key]);

function source(key,actions,from,fields={}){
  return {key,actions,from,action:actions.length===1?`'${actions[0]}'`:null,at:'e.created_at_utc',
    actor:'e.actor_email',eventKey:'e.id',businessId:null,selected:false,target:'NULL',reason:'NULL',environment:'NULL',where:[],...fields};
}

function billingSource(key,action,table,voided,payment){
  return source(key,[action],`FROM ${table} e${payment?' JOIN platform_billing_charges charge ON charge.id=e.charge_id AND charge.business_id=e.business_id':''}`,
    {businessId:'e.business_id',at:voided?'e.voided_at_utc':'e.created_at_utc',actor:voided?'e.voided_by':'e.actor_email',
      target:payment?'charge.label':'e.label',reason:voided?'e.void_reason':'NULL',where:voided?['e.voided_at_utc IS NOT NULL']:[]});
}

const copiedSetting=(key,actions,pattern,eventKey)=>source(key,actions,'FROM platform_settings_audit e',
  {eventKey,action:'e.action',target:'e.target_label',reason:'e.reason',environment:'e.environment_scope',
    where:[`e.source_key LIKE '${pattern}'`]});
const storedSetting=expression=>`NOT EXISTS (SELECT 1 FROM platform_settings_audit a
  WHERE a.source_key IN (${expression},CONCAT('legacy:',${expression})))`;
const integrationEventKey="SUBSTRING_INDEX(SUBSTRING_INDEX(e.source_key,'.',3),'.',-2)";

const sources=[
  source('business',groups('business'),'FROM platform_business_audit e LEFT JOIN platform_business_event_context ctx ON ctx.audit_id=e.id',
    {action:"CONCAT('business.',e.action)",businessId:'e.business_id',target:'ctx.target_label'}),
  source('users',groups('users'),'FROM platform_account_actions e',
    {action:"CONCAT('user.',e.action)",target:"CONCAT(IF(e.account_kind='customer','Müşteri #','Personel #'),e.account_id)",reason:'e.reason'}),
  billingSource('charges','billing.charge','platform_billing_charges',false,false),
  billingSource('charge-void','billing.charge_void','platform_billing_charges',true,false),
  billingSource('payments','billing.payment','platform_billing_payments',false,true),
  billingSource('payment-void','billing.payment_void','platform_billing_payments',true,true),
  source('retries',['notification.retry'],'FROM platform_notification_retries e JOIN reminder_outbox job ON job.id=e.outbox_id',
    {eventKey:"CONCAT(e.outbox_id,'.',e.retry_number)",at:'e.requested_at_utc',businessId:'job.business_id',target:"CONCAT('Randevu #',job.appointment_id)"}),
  source('announcement-pub',['announcement.published'],'FROM platform_announcements e',
    {at:'e.published_at_utc',actor:'e.published_by',target:'e.title',selected:true}),
  source('announcement-arc',['announcement.archived'],'FROM platform_announcements e',
    {at:'e.archived_at_utc',actor:'e.archived_by',target:'e.title',selected:true,where:['e.archived_at_utc IS NOT NULL']}),
  source('support-message',['support.replied'],'FROM support_messages e JOIN support_tickets ticket ON ticket.id=e.ticket_id',
    {businessId:'ticket.business_id',target:"CONCAT('#',ticket.id,' · ',ticket.subject)",where:["e.author_role='support'"]}),
  source('support-resolve',['support.resolved'],'FROM support_tickets e',
    {businessId:'e.business_id',at:'e.resolved_at_utc',actor:'e.resolved_by',target:"CONCAT('#',e.id,' · ',e.subject)",where:['e.resolved_at_utc IS NOT NULL']}),
  source('badges',groups('badges'),'FROM platform_badge_actions e',
    {action:"CONCAT('badge.',e.action)",businessId:'e.business_id',target:'e.badge_code',reason:'e.reason'}),
  source('operators',groups('permissions'),'FROM platform_operator_actions e JOIN platform_operators target ON target.id=e.operator_id',
    {action:"CONCAT('operator.',e.action)",target:'target.email'}),
  source('settings',[...groups('plan'),...groups('integrations')],'FROM platform_settings_audit e',
    {action:'e.action',target:'e.target_label',reason:'e.reason',environment:'e.environment_scope',where:["e.source_key NOT LIKE 'legacy:%'"]}),
  copiedSetting('old-plan',['plan.updated'],'legacy:plan.%',"SUBSTRING_INDEX(e.source_key,'.',-1)"),
  copiedSetting('old-integration',['integration.enabled','integration.disabled'],'legacy:integration.%.change',integrationEventKey),
  copiedSetting('old-test',['integration.tested'],'legacy:integration.%.test',integrationEventKey),
  source('old-plan',['plan.updated'],'FROM platform_plan_catalog e',
    {eventKey:'e.plan_code',at:'e.updated_at_utc',actor:'e.updated_by',target:'e.plan_code',
      where:["e.updated_at_utc IS NOT NULL",storedSetting("CONCAT('plan.',e.plan_code)")]}),
  source('old-integration',[ 'integration.enabled','integration.disabled' ],'FROM platform_integration_settings e',
    {eventKey:"CONCAT(e.environment_scope,'.',e.integration_key)",at:'e.changed_at_utc',actor:'e.changed_by',
      action:"IF(e.requested_enabled=1,'integration.enabled','integration.disabled')",target:'e.integration_key',environment:'e.environment_scope',
      where:["e.changed_at_utc IS NOT NULL",storedSetting("CONCAT('integration.',e.environment_scope,'.',e.integration_key,'.change')")]}),
  source('old-test',['integration.tested'],'FROM platform_integration_settings e',
    {eventKey:"CONCAT(e.environment_scope,'.',e.integration_key)",at:'e.tested_at_utc',actor:'e.tested_by',target:'e.integration_key',
      environment:'e.environment_scope',reason:"CASE e.test_status WHEN 'passed' THEN 'Başarılı' WHEN 'limited' THEN 'Sınırlı doğrulama' ELSE 'Başarısız' END",
      where:["e.tested_at_utc IS NOT NULL",storedSetting("CONCAT('integration.',e.environment_scope,'.',e.integration_key,'.test')")]})
];
const knownSources=new Set(sources.map(source=>source.key));

function searchText(input,max){
  if(input===undefined)return '';
  if(typeof input!=='string'||input.length>max||/[\x00-\x1f\x7f\p{Cs}]/u.test(input))fail(400,'Geçerli bir arama değeri girin.');
  return input.trim();
}

function day(input){
  if(input===undefined)return null;
  if(typeof input!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(input))fail(400,'Geçerli bir tarih girin.');
  const value=DateTime.fromISO(input,{zone});
  if(!value.isValid||value.year<1001||value.year>9998)fail(400,'Geçerli bir tarih girin.');
  return value.startOf('day');
}

function sqlTime(date){
  return date.toUTC().toFormat('yyyy-LL-dd HH:mm:ss.SSS')+'000';
}

function cursorOf(input){
  if(input===undefined)return null;
  if(typeof input!=='string'||!(/^[A-Za-z0-9_-]{1,210}$/.test(input)))fail(400,'Geçersiz işlem geçmişi sayfası.');
  const decoded=Buffer.from(input,'base64url').toString('utf8');
  const parts=/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6})~([a-z-]+)~([a-z0-9.-]{1,75})$/.exec(decoded);
  if(!parts||!knownSources.has(parts[2])||!DateTime.fromSQL(parts[1],{zone:'UTC'}).isValid)fail(400,'Geçersiz işlem geçmişi sayfası.');
  return parts.slice(1);
}

function filtersOf({actor,actorEmail,business,businessId,scope='all',type='all',from,to,before}){
  const actorText=searchText(actor,254),businessText=searchText(business,160);
  const exactActor=searchText(actorEmail,254);
  if(actorText&&exactActor)fail(400,'Tek bir yönetici filtresi seçin.');
  const selectedId=businessId===undefined?null:BigInt(id(businessId));
  if(!['all','business','platform'].includes(scope)|| (businessText&&selectedId) || (scope==='platform'&&(businessText||selectedId))){
    fail(400,'Geçerli bir işletme kapsamı seçin.');
  }
  const actions=type==='all'?null:typesByKey.has(type)?[type]:Object.hasOwn(typeGroups,type)?Object.keys(typeGroups[type]):null;
  if(type!=='all'&&!actions)fail(400,'Geçerli bir işlem türü seçin.');
  const start=day(from),end=day(to);
  if(start&&end&&start>end)fail(400,'Bitiş tarihi başlangıç tarihinden önce olamaz.');
  return {actor:actorText,actorEmail:exactActor,business:businessText,businessId:selectedId,scope,actions,cursor:cursorOf(before),
    start:start&&sqlTime(start),end:end&&sqlTime(end.plus({days:1}))};
}

function makeQuery(item,filters,size){
  const actions=filters.actions?item.actions.filter(action=>filters.actions.includes(action)):item.actions;
  if(!actions.length||(filters.scope==='platform'&&item.businessId)||
    ((filters.businessId||filters.business||filters.scope==='business')&&!item.businessId&&!item.selected))return null;
  let from=item.from;
  const conditions=[...item.where],args=[];
  let businessId=item.businessId??'NULL',businessName='NULL',slug='NULL';
  let businessScope=item.businessId?"'business'":"'platform'";
  if(item.businessId){
    if(size||filters.business)from+=` LEFT JOIN businesses b ON b.id=${item.businessId}`;
    businessName='b.name';slug='b.slug';
    if(filters.businessId){conditions.push(`${item.businessId}=?`);args.push(filters.businessId);}
    if(filters.business){conditions.push(businessMatch('b'));args.push(filters.business,filters.business);}
  }
  if(item.selected){
    businessScope="IF(e.target_mode='selected','selected','platform')";
    if(filters.scope==='platform')conditions.push("e.target_mode='all'");
    if(filters.businessId||filters.business||filters.scope==='business')conditions.push("e.target_mode='selected'");
    if(filters.businessId||filters.business){
      const match=filters.businessId?'target.id=?':businessMatch('target');
      conditions.push(`EXISTS (SELECT 1 FROM businesses target JOIN platform_announcement_businesses ab ON ab.business_id=target.id
        WHERE ab.announcement_id=e.id AND ${match})`);
      args.push(...(filters.businessId?[filters.businessId]:[filters.business,filters.business]));
    }
  }
  if(actions.length!==item.actions.length){
    conditions.push(`${item.action} IN (${actions.map(()=>'?').join(',')})`);
    args.push(...actions);
  }
  if(filters.actorEmail){
    conditions.push(`${text(item.actor)}=${text('?')}`);
    args.push(filters.actorEmail);
  }else if(filters.actor){
    conditions.push(`(${includes(item.actor,'utf8mb4_unicode_ci')} OR EXISTS (SELECT 1 FROM platform_operators actor
      WHERE ${text('actor.email')}=${text(item.actor)} AND ${includes('actor.name')}))`);
    args.push(filters.actor,filters.actor);
  }
  if(filters.start){conditions.push(`${item.at}>=?`);args.push(filters.start);}
  if(filters.end){conditions.push(`${item.at}<?`);args.push(filters.end);}
  const where=()=>conditions.length?' WHERE '+conditions.join(' AND '):'';
  if(!size)return {args,sql:`SELECT COUNT(*) AS matching ${from}${where()}`};
  const eventKey=text(item.eventKey),sourceKey=text(`'${item.key}'`);
  if(filters.cursor){
    const [time,source,key]=filters.cursor;
    // Source order is fixed for each part of the union. Bound the timestamp directly so its index can be used.
    if(item.key===source){
      conditions.push(`(${item.at}<? OR (${item.at}=? AND ${eventKey}<?))`);
      args.push(time,time,key);
    }else{
      conditions.push(`${item.at}${item.key<source?'<=':'<'}?`);
      args.push(time);
    }
  }
  return {args,sql:`(SELECT ${sourceKey} source,${eventKey} eventKey,${text(item.action)} action,
    ${text(item.actor)} actorEmail,${businessId} businessId,${text(businessName)} businessName,${text(slug)} businessSlug,
    ${text(businessScope)} businessScope,${text(item.target)} target,${text(item.reason)} reason,
    ${text(item.environment)} environmentScope,${item.at} createdAt
    ${from}${where()}
    ORDER BY createdAt DESC,eventKey DESC LIMIT ${size+1})`};
}

function mappedTarget(row){
  if(row.source==='badges')return badgeNames.get(row.target)??row.target;
  if(row.source==='old-plan'&&Object.hasOwn(plans,row.target))return plans[row.target].name;
  if((row.source==='old-integration'||row.source==='old-test')&&Object.hasOwn(providerNames,row.target))return providerNames[row.target];
  return row.target;
}

async function readPlatformAuditDetail(conn,input){
  const {event}=input;
  const parts=typeof event==='string'&&/^([a-z-]{1,32}):([a-z0-9.-]{1,75})$/.exec(event);
  if(!parts||!knownSources.has(parts[1])||Object.keys(input).length!==1)fail(400,'Geçerli bir işlem kaydı seçin.');
  const [,key,eventKey]=parts;
  const candidates=sources.filter(item=>item.key===key);
  const queries=candidates.map(item=>{
    const identity=item.eventKey==='e.id'?item.eventKey:text(item.eventKey);
    return `SELECT ${text(item.action)} action,${text(item.target)} target,${text(item.reason)} reason
      ${item.from} WHERE ${[identity+'=?',...item.where].join(' AND ')}`;
  });
  const lookup=candidates[0].eventKey==='e.id'?BigInt(id(eventKey)):eventKey;
  const [row]=await conn.query(queries.join(' UNION ALL ')+' LIMIT 1',candidates.map(()=>lookup));
  if(!row)fail(404,'İşlem kaydı bulunamadı.');
  const captured=await readAuditDiff(conn,key,eventKey);
  if(captured!==null)return {captured:true,changes:captured};
  return {captured:false,changes:historicalChanges(row)??await readActionChanges(conn,key,eventKey,row.action)};
}

function historicalChanges(row){
  if(row.action==='business.status'&&['Aktif duruma alındı','Pasif duruma alındı'].includes(row.target)){
    const activated=row.target==='Aktif duruma alındı';
    return [{field:'İşletme durumu',before:activated?'Pasif':'Aktif',after:activated?'Aktif':'Pasif'}];
  }
  if(row.action==='integration.enabled'||row.action==='integration.disabled'){
    return [{field:'Entegrasyon durumu',after:row.action==='integration.enabled'?'Açık':'Kapalı'}];
  }
  if(row.action==='integration.tested'&&row.reason){
    return [{field:'Son test sonucu',after:row.reason}];
  }
  return null;
}

async function readAuditPage(conn,filters,size,{includeTotal=false}={}){
  const queries=sources.map(item=>makeQuery(item,filters,size)).filter(Boolean);
  if(!queries.length)return {rows:[],cursor:null,total:includeTotal?0:undefined};
  const pageSql=`SELECT activity.*,o.name actorName,DATE_FORMAT(createdAt,'%Y-%m-%d %H:%i:%s.%f') cursorTime FROM activity
    LEFT JOIN platform_operators o ON ${text('o.email')}=activity.actorEmail
    ORDER BY createdAt DESC,source DESC,eventKey DESC LIMIT ${size+1}`;
  const counts=includeTotal?sources.map(item=>makeQuery(item,filters,null)).filter(Boolean):[];
  // Aggregate each source before combining the counts. Only the bounded event page is transferred.
  const selection=includeTotal?`,audit_page AS (${pageSql}), audit_counts AS (${counts.map(item=>item.sql).join(' UNION ALL ')})
    SELECT p.*,t.total FROM (SELECT SUM(matching) total FROM audit_counts) t LEFT JOIN audit_page p ON TRUE
    ORDER BY p.createdAt DESC,p.source DESC,p.eventKey DESC`:` ${pageSql}`;
  const result=await conn.query(`WITH activity AS (${queries.map(item=>item.sql).join(' UNION ALL ')})${selection}`,
    [...queries,...counts].flatMap(item=>item.args));
  const total=includeTotal?Number(result[0]?.total??0):undefined;
  const rows=includeTotal&&result[0]?.eventKey===null?[]:result;
  const last=rows[size-1];
  const cursor=rows.length>size?[last.cursorTime,last.source,last.eventKey]:null;
  return {rows:rows.slice(0,size),cursor,total};
}

function rowId(row){return row.source+':'+row.eventKey;}

function publicEvent(row){
  const type=typesByKey.get(row.action);
  return {id:rowId(row),action:row.action,label:type?.label??'Yönetim işlemi',category:type?.category??null,
    actorEmail:row.actorEmail,actorName:row.actorName??null,businessId:row.businessId==null?null:String(row.businessId),
    businessName:row.businessName,businessSlug:row.businessSlug,businessScope:row.businessScope,target:mappedTarget(row),
    reason:row.reason,createdAt:row.createdAt,environmentScope:row.environmentScope??null};
}

async function readPlatformAudit(conn,input={}){
  if(Object.hasOwn(input,'event'))return readPlatformAuditDetail(conn,input);
  const {limit=pageSizes[0]}=input;
  if(!pageSizes.includes(limit))fail(400,'Sayfa başına 15, 30 veya 50 kayıt seçin.');
  const filters=filtersOf(input);
  const {rows,cursor,total}=await readAuditPage(conn,filters,Number(limit),{includeTotal:!filters.cursor});
  const nextCursor=cursor?Buffer.from(cursor.join('~')).toString('base64url'):null;
  return {events:rows.map(publicEvent),nextCursor,types,categories,...(total===undefined?{}:{total})};
}

async function* platformAuditExport(conn,input){
  const filters=filtersOf(input);
  do{
    const {rows,cursor}=await readAuditPage(conn,filters,exportBatchSize);
    const captured=await readAuditDiffBatch(conn,rows);
    const historical=new Map();
    const fallback=[];
    for(const row of rows){
      const key=rowId(row);
      if(captured.has(key))continue;
      const changes=historicalChanges(row);
      if(changes)historical.set(key,changes);
      else fallback.push(row);
    }
    const recovered=fallback.length?await readActionChangesBatch(conn,fallback):new Map();
    for(const row of rows){
      const key=rowId(row);
      yield {event:publicEvent(row),captured:captured.has(key),changes:captured.get(key)??historical.get(key)??recovered.get(key)??[]};
    }
    filters.cursor=cursor;
  }while(filters.cursor);
}

module.exports={readPlatformAudit,platformAuditExport};
