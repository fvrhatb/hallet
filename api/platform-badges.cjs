const {DateTime}=require('luxon');
const {fail,id,transaction}=require('./common.cjs');
const {tenureCode,readBadgeOverrides}=require('./badge-overrides.cjs');
const {tenureBadges}=require('./membership.cjs');
const {readNaturalSpecialBadges,resolveSpecialBadges}=require('./special-badges.cjs');
const milestones=require('../public/booking/membership-levels.js');
const special=require('../public/booking/special-badges.js');

const codes=[...milestones.map(badge=>tenureCode(badge.months)),...special.map(badge=>badge.code)];
const pageSize=24;
const columns='b.id,b.name,b.slug,b.is_active active,b.created_at createdAt,b.time_zone zone,g.badge_months grantedMonths,g.reason grantReason';
const businesses='FROM businesses b LEFT JOIN business_badge_grants g ON g.business_id=b.id';
const dto=({id,name,slug,active})=>({id:String(id),name,slug,active:Number(active)===1});

function resolveBusinessBadges(business,naturalSpecial,overrides,now){
  const byCode=new Map(overrides.map(row=>[row.code,row]));
  const natural=new Map(naturalSpecial.map(code=>[code,code==='pilot-partner'?'legacy':'automatic']));
  const visibleTenure=new Set();
  const joined=DateTime.fromJSDate(business.createdAt,{zone:business.zone});
  const today=DateTime.fromJSDate(now,{zone:business.zone}).toISODate();
  if(joined.isValid&&today){
    for(const badge of tenureBadges(joined,today,business)){
      if(badge.earned && !badge.unlockedBy)natural.set(tenureCode(badge.months),badge.honorary?'legacy':'automatic');
    }
    for(const badge of tenureBadges(joined,today,{...business,badgeOverrides:overrides})){
      if(!badge.earned)continue;
      const code=tenureCode(badge.months);
      visibleTenure.add(code);
      if(badge.unlockedBy)natural.set(code,'automatic');
    }
  }
  const visibleSpecial=new Set(resolveSpecialBadges(naturalSpecial,overrides));
  return codes.map(code=>{
    const item=byCode.get(code);
    const state=item?.state??null;
    const original=natural.get(code);
    const visible=code.startsWith('tenure-')?visibleTenure.has(code):visibleSpecial.has(code);
    return {code,source:original??(item?'manual':null),visible,override:state,
      revision:item?.revision==null?null:String(item.revision),
      canGrant:!visible&&(code!=='early-supporter'||Boolean(original)),canRevoke:visible,reason:item?.reason??null};
  });
}

function groupByBusiness(rows){
  const grouped=new Map();
  for(const row of rows){
    const key=String(row.businessId);
    if(!grouped.has(key))grouped.set(key,[]);
    grouped.get(key).push(row);
  }
  return grouped;
}

async function resolveRows(conn,rows,now,{withRevision=false}={}){
  const ids=rows.map(row=>row.id);
  const campaignDate=DateTime.fromJSDate(now,{zone:'Europe/Istanbul'}).toISODate();
  const natural=groupByBusiness(await readNaturalSpecialBadges(conn,ids,campaignDate));
  const overrides=groupByBusiness(await readBadgeOverrides(conn,ids,{withRevision}));
  return rows.map(row=>{
    const key=String(row.id);
    return {business:dto(row),badges:resolveBusinessBadges(row,(natural.get(key)??[]).map(badge=>badge.code),overrides.get(key)??[],now)};
  });
}

async function listPlatformBadges(conn,{q='',before}={},now=new Date()){
  if(typeof q!=='string'||q.trim().length>100)fail(400,'Arama en fazla 100 karakter olabilir.');
  const filters=[],args=[],search=q.trim();
  if(search){filters.push('(LOCATE(?,b.name)>0 OR LOCATE(?,b.slug)>0)');args.push(search,search);}
  if(before!==undefined){filters.push('b.id<?');args.push(BigInt(id(before)));}
  const where=filters.length?' WHERE '+filters.join(' AND '):'';
  const rows=await conn.query(`SELECT ${columns} ${businesses}${where} ORDER BY b.id DESC LIMIT ${pageSize+1}`,args);
  const page=await resolveRows(conn,rows.slice(0,pageSize),now);
  return {businesses:page.map(({business,badges})=>({...business,
    badges:badges.filter(badge=>badge.source).map(({code,source,visible})=>({code,source,visible}))})),
    nextCursor:rows.length>pageSize?page.at(-1).business.id:null};
}

async function badgeDetail(conn,businessId,now){
  const [row]=await conn.query(`SELECT ${columns} ${businesses} WHERE b.id=?`,[businessId]);
  if(!row)fail(404,'İşletme bulunamadı.');
  const [detail]=await resolveRows(conn,[row],now,{withRevision:true});
  return detail;
}

async function badgeHistory(conn,businessId){
  return conn.query(`SELECT badge_code code,action,reason,actor_email actorEmail,created_at_utc createdAt
    FROM platform_badge_actions WHERE business_id=? ORDER BY id DESC LIMIT 30`,[businessId]);
}

async function readPlatformBadges(conn,value,now=new Date()){
  const businessId=BigInt(id(value));
  return transaction(conn,async()=>({...await badgeDetail(conn,businessId,now),history:await badgeHistory(conn,businessId)}));
}

async function changePlatformBadge(conn,value,code,{action,reason,expectedOverride,expectedRevision},actor,now=new Date()){
  const businessId=BigInt(id(value));
  if(!codes.includes(code))fail(404,'Rozet bulunamadı.');
  if(!['grant','revoke'].includes(action)||![null,'granted','revoked'].includes(expectedOverride))fail(400,'Geçerli bir rozet işlemi gerekli.');
  const revision=expectedRevision===null?null:id(expectedRevision);
  const clean=typeof reason==='string'?reason.replace(/\r\n?/g,'\n').trim():'';
  if(!clean||[...clean].length>160||/[\x00-\x09\x0b-\x1f\x7f\p{Cs}]/u.test(clean))fail(400,'Geçerli bir gerekçe girin. Gerekçe en fazla 160 karakter olabilir.');
  return transaction(conn,async()=>{
    const [business]=await conn.query('SELECT id FROM businesses WHERE id=? FOR UPDATE',[businessId]);
    if(!business)fail(404,'İşletme bulunamadı.');
    const detail=await badgeDetail(conn,businessId,now);
    const badge=detail.badges.find(item=>item.code===code);
    if(badge.override!==expectedOverride||badge.revision!==revision)fail(409,'Rozet durumu değişti. Güncel durumu kontrol edin.');
    if(action==='grant'&&!badge.canGrant)fail(409,code==='early-supporter'&&!badge.visible?
      'Erken Destekçi yalnızca kampanya koşullarını sağlayan işletmelere verilebilir.':'Bu rozet zaten işletmede görünüyor.');
    if(action==='revoke'&&!badge.canRevoke)fail(409,'Bu rozet şu anda işletmede görünmüyor.');
    await conn.query(`INSERT INTO platform_badge_overrides (business_id,badge_code,state,reason) VALUES (?,?,?,?)
      ON DUPLICATE KEY UPDATE state=VALUES(state),reason=VALUES(reason)`,[businessId,code,action==='grant'?'granted':'revoked',clean]);
    await conn.query(`INSERT INTO platform_badge_actions (business_id,badge_code,action,reason,actor_email)
      VALUES (?,?,?,?,?)`,[businessId,code,action,clean,actor]);
    return {...await badgeDetail(conn,businessId,now),history:await badgeHistory(conn,businessId)};
  });
}

module.exports={resolveBusinessBadges,listPlatformBadges,readPlatformBadges,changePlatformBadge};
