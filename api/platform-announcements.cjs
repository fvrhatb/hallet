const {createHash}=require('node:crypto');
const {fail,id,transaction}=require('./common.cjs');

const audiences=['business','staff','customer'];
const archiveFilters={all:'',published:'a.archived_at_utc IS NULL',archived:'a.archived_at_utc IS NOT NULL'};
const pageSize=24;
const placeholders=values=>values.map(()=>'?').join(',');

function announcementText(value,limit,label,{multiline=false}={}){
  if(typeof value!=='string')fail(400,label+' gerekli.');
  const clean=value.replace(/\r\n?/g,'\n').trim();
  const controls=multiline?/[\x00-\x08\x0b-\x1f\x7f\p{Cs}]/u:/[\x00-\x1f\x7f\p{Cs}]/u;
  if(!clean||[...clean].length>limit||controls.test(clean))fail(400,label+' en fazla '+limit+' karakter olabilir ve geçerli metin içermelidir.');
  return clean;
}

function businessTargets(values,mode){
  if(!Array.isArray(values)||values.length>100)fail(400,'En fazla 100 işletme seçebilirsiniz.');
  const ids=[...new Set(values.map(id))].sort().map(value=>BigInt(value));
  if(ids.length!==values.length)fail(400,'Her işletmeyi bir kez seçin.');
  if(mode==='selected'&&!ids.length)fail(400,'En az bir işletme seçin.');
  if(mode==='all'&&ids.length)fail(400,'Tüm işletmeler kapsamı için tek tek işletme seçilmez.');
  return ids;
}

async function publishAnnouncement(conn,input,actor){
  const {audience,targetMode,requestId}=input;
  if(!audiences.includes(audience)||!['all','selected'].includes(targetMode))fail(400,'Geçerli bir hedef kitle ve kapsam seçin.');
  if(typeof requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)){
    fail(400,'Geçerli bir duyuru işlem kimliği gerekli.');
  }
  const key=requestId.toLowerCase(),title=announcementText(input.title,120,'Duyuru başlığı');
  const body=announcementText(input.body,3000,'Duyuru metni',{multiline:true});
  const ids=businessTargets(input.businessIds,targetMode);
  const hash=createHash('sha256').update(JSON.stringify([actor,title,body,audience,targetMode,ids.map(String)])).digest();
  return transaction(conn,async()=>{
    let inserted;
    try{
      inserted=await conn.query(`INSERT INTO platform_announcements (request_id,request_hash,title,body,audience,target_mode,published_by)
        VALUES (?,?,?,?,?,?,?)`,[key,hash,title,body,audience,targetMode,actor]);
    }catch(error){
      if(error.errno!==1062)throw error;
      const [previous]=await conn.query('SELECT id,request_hash hash FROM platform_announcements WHERE request_id=?',[key]);
      if(!previous || !Buffer.from(previous.hash).equals(hash))fail(409,'Bu işlem kimliği farklı bir duyuru için kullanıldı.');
      return {id:String(previous.id)};
    }
    if(ids.length){
      const businesses=await conn.query(`SELECT id FROM businesses WHERE id IN (${placeholders(ids)}) AND is_active ORDER BY id FOR UPDATE`,ids);
      if(businesses.length!==ids.length)fail(400,'Seçilen işletmelerden biri artık aktif değil veya bulunamadı.');
      await conn.query(`INSERT INTO platform_announcement_businesses (announcement_id,business_id)
        VALUES ${ids.map(()=>'(?,?)').join(',')}`,ids.flatMap(businessId=>[inserted.insertId,businessId]));
    }
    return {id:String(inserted.insertId)};
  });
}

async function archiveAnnouncement(conn,value,actor){
  const announcementId=BigInt(id(value));
  return transaction(conn,async()=>{
    const [row]=await conn.query('SELECT id,archived_at_utc archivedAt FROM platform_announcements WHERE id=? FOR UPDATE',[announcementId]);
    if(!row)fail(404,'Duyuru bulunamadı.');
    if(!row.archivedAt)await conn.query(`UPDATE platform_announcements
      SET archived_at_utc=UTC_TIMESTAMP(6),archived_by=? WHERE id=?`,[actor,announcementId]);
    return {id:String(announcementId),status:'archived'};
  });
}

function pagination(rows){
  return rows.length>pageSize?String(rows[pageSize-1].id):null;
}

async function listAnnouncements(conn,{audience='all',status='all',before}={}){
  if(!['all',...audiences].includes(audience)||!Object.hasOwn(archiveFilters,status))fail(400,'Geçerli bir duyuru filtresi seçin.');
  const filters=[archiveFilters[status]].filter(Boolean),args=[];
  if(audience!=='all'){filters.push('a.audience=?');args.push(audience);}
  if(before!==undefined){filters.push('a.id<?');args.push(BigInt(id(before)));}
  const where=filters.length?' WHERE '+filters.join(' AND '):'';
  const rows=await conn.query(`SELECT a.id,a.title,a.body,a.audience,a.target_mode targetMode,
    a.published_at_utc publishedAt,a.published_by publishedBy,a.archived_at_utc archivedAt,a.archived_by archivedBy
    FROM platform_announcements a${where} ORDER BY a.id DESC LIMIT ${pageSize+1}`,args);
  const page=rows.slice(0,pageSize),targetMap=new Map();
  const selected=page.filter(row=>row.targetMode==='selected').map(row=>row.id);
  if(selected.length){
    const targets=await conn.query(`SELECT t.announcement_id announcementId,b.id,b.name,b.slug
      FROM platform_announcement_businesses t JOIN businesses b ON b.id=t.business_id
      WHERE t.announcement_id IN (${placeholders(selected)}) ORDER BY b.name,b.id`,selected);
    for(const {announcementId,id:businessId,...details} of targets){
      const key=String(announcementId);
      if(!targetMap.has(key))targetMap.set(key,[]);
      targetMap.get(key).push({id:String(businessId),...details});
    }
  }
  return {announcements:page.map(row=>({...row,id:String(row.id),targets:targetMap.get(String(row.id))||[]})),nextCursor:pagination(rows)};
}

async function announcementFeed(conn,audience,identity,{before}={}){
  if(!audiences.includes(audience))fail(400,'Geçersiz duyuru kitlesi.');
  const scope=audience==='customer'?`FROM customer_appointments ca JOIN appointments ap ON ap.id=ca.appointment_id
      JOIN platform_announcement_businesses t ON t.business_id=ap.business_id
      WHERE t.announcement_id=a.id AND ca.account_id=?`:
    `FROM platform_announcement_businesses t WHERE t.announcement_id=a.id AND t.business_id=?`;
  const args=[audience,BigInt(id(identity))];
  if(before!==undefined)args.push(BigInt(id(before)));
  const rows=await conn.query(`SELECT a.id,a.title,a.body,a.published_at_utc publishedAt
    FROM platform_announcements a WHERE a.audience=? AND a.archived_at_utc IS NULL
      AND (a.target_mode='all' OR EXISTS (SELECT 1 ${scope}))${before===undefined?'':' AND a.id<?'}
    ORDER BY a.id DESC LIMIT ${pageSize+1}`,args);
  return {announcements:rows.slice(0,pageSize).map(row=>({...row,id:String(row.id)})),nextCursor:pagination(rows)};
}

module.exports={publishAnnouncement,archiveAnnouncement,listAnnouncements,announcementFeed};
