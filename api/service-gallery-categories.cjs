const {randomUUID}=require('node:crypto');
const {fail,id,transaction}=require('./common.cjs');

const categoryKey=/^[a-z0-9][a-z0-9-]{0,31}$/;
const categoryConflict=(code,message)=>Object.assign(new Error(message),{status:409,code});

function categoryId(value) {
  if(typeof value!=='string' || !categoryKey.test(value))fail(400,'Geçerli bir fotoğraf kategorisi seçin.');
  return value;
}

function categoryLabel(value) {
  const label=typeof value==='string'?value.trim().normalize('NFC'):'';
  if(!label || [...label].length>80 || /[\x00-\x1f\x7f\p{Cs}]/u.test(label))fail(400,'Kategori adı 1–80 karakter olmalı.');
  return label;
}

function presentCategory(row,photoCount) {
  return {id:row.id,label:row.label,
    ...(photoCount===undefined?{}:{revision:String(row.revision),photoCount})};
}

async function listCategories(conn,usage) {
  const rows=await conn.query('SELECT id,label,revision FROM service_gallery_categories WHERE active=1 ORDER BY label,id');
  return rows.map(row=>presentCategory(row,usage?(usage.get(row.id)??0):undefined));
}

async function lockCategory(conn,key) {
  const [row]=await conn.query('SELECT id,label,revision,active FROM service_gallery_categories WHERE id=? FOR UPDATE',[categoryId(key)]);
  return row;
}

async function requireActiveCategory(conn,key) {
  const row=await lockCategory(conn,key);
  if(!row)fail(400,'Geçerli bir fotoğraf kategorisi seçin.');
  if(!row.active)throw categoryConflict('GALLERY_CATEGORY_UNAVAILABLE','Seçtiğiniz kategori kaldırıldı. Başka bir kategori seçin.');
}

async function lockAtRevision(conn,key,revision) {
  const expected=id(revision);
  const row=await lockCategory(conn,key);
  if(!row?.active)fail(404,'Galeri kategorisi bulunamadı.');
  if(String(row.revision)!==expected)throw categoryConflict('GALLERY_CATEGORY_CHANGED','Kategori başka bir oturumda değişti.');
  return row;
}

async function writeLabel(conn,sql,args) {
  try {
    await conn.query(sql,args);
  } catch(error) {
    if(error.errno===1062)throw categoryConflict('GALLERY_CATEGORY_EXISTS','Bu kategori adı zaten kullanılıyor.');
    throw error;
  }
}

async function addCategory(conn,input) {
  const label=categoryLabel(input.label);
  const key=randomUUID().replaceAll('-','');
  await writeLabel(conn,'INSERT INTO service_gallery_categories (id,label) VALUES (?,?)',[key,label]);
  return {category:presentCategory({id:key,label,revision:'1'},0)};
}

async function updateCategory(conn,key,input) {
  const label=categoryLabel(input.label);
  return transaction(conn,async()=>{
    const row=await lockAtRevision(conn,key,input.revision);
    await writeLabel(conn,'UPDATE service_gallery_categories SET label=?,revision=revision+1 WHERE id=?',[label,row.id]);
    const [usage]=await conn.query('SELECT COUNT(*) photoCount FROM service_gallery_photos WHERE category=?',[row.id]);
    return {category:presentCategory({...row,label,revision:BigInt(row.revision)+1n},Number(usage.photoCount))};
  });
}

async function removeCategory(conn,key,input) {
  return transaction(conn,async()=>{
    const row=await lockAtRevision(conn,key,input.revision);
    // Assignments and seed inserts also lock this category before adding a photo to it.
    const [inUse]=await conn.query('SELECT id FROM service_gallery_photos WHERE category=? LIMIT 1',[row.id]);
    if(inUse)throw categoryConflict('GALLERY_CATEGORY_IN_USE','Bu kategoride fotoğraf var. Önce fotoğrafları başka bir kategoriye taşıyın.');
    await conn.query('UPDATE service_gallery_categories SET active=0,revision=revision+1 WHERE id=?',[row.id]);
    return {removed:true,id:row.id};
  });
}

module.exports={categoryId,listCategories,requireActiveCategory,addCategory,updateCategory,removeCategory};
