const {createHash}=require('node:crypto');
const {fail,id,transaction}=require('./common.cjs');
const {validateImage}=require('./logo.cjs');
const {maxServiceImageBytes}=require('./service-images.cjs');
const {categoryId,listCategories,requireActiveCategory}=require('./service-gallery-categories.cjs');
const prefix='data:image/png;base64,';
const encodedLimit=4*Math.ceil(maxServiceImageBytes/3);
const maxGalleryJsonBytes=encodedLimit+4096;
const details='id,name,category,published,revision,digest';

function metadata({name,category,published}) {
  const title=typeof name==='string'?name.trim():'';
  if(!title || [...title].length>100 || /[\x00-\x1f\x7f\p{Cs}]/u.test(title))fail(400,'Fotoğraf adı 1–100 karakter olmalı.');
  if(typeof published!=='boolean')fail(400,'Geçerli bir yayın durumu seçin.');
  return [title,categoryId(category),Number(published)];
}

function parsePng(data) {
  if(typeof data!=='string' || !data.startsWith(prefix))fail(400,'512 × 512 piksel PNG seçin.');
  const encoded=data.slice(prefix.length);
  if(encoded.length>encodedLimit)fail(413,'Fotoğraf en fazla 2 MB olabilir.');
  const source=Buffer.from(encoded,'base64');
  if(source.length>maxServiceImageBytes)fail(413,'Fotoğraf en fazla 2 MB olabilir.');
  if(source.toString('base64')!==encoded)fail(400,'Fotoğraf verisi geçersiz.');
  const png=validateImage(source,512,512);
  if(png.length>maxServiceImageBytes)fail(413,'Fotoğraf en fazla 2 MB olabilir.');
  return {png,digest:createHash('sha256').update(png).digest('hex')};
}

function present(row,platform) {
  const {id:photoId,name,category,digest}=row;
  const base=platform?'/api/v1/platform/service-gallery/':'/api/v1/service-gallery/';
  return {
    id:String(photoId),name,category,image:base+photoId+'/image?v='+digest,
    ...(platform?{published:Boolean(row.published),revision:String(row.revision)}:{})
  };
}

async function listGallery(conn,{platform=false}={}) {
  const rows=await conn.query(`SELECT ${details} FROM service_gallery_photos${platform?'':' WHERE published=1'} ORDER BY id DESC`);
  const usage=platform?new Map():undefined;
  if(usage)for(const {category} of rows)usage.set(category,(usage.get(category)??0)+1);
  const categories=await listCategories(conn,usage);
  return {categories,photos:rows.map(row=>present(row,platform))};
}

async function readPhoto(conn,photoId,version,{platform=false}={}) {
  if(version!==undefined && !/^[a-f0-9]{64}$/.test(version))fail(400,'Geçersiz fotoğraf sürümü.');
  const [row]=await conn.query(`SELECT png,digest FROM service_gallery_photos WHERE id=?${platform?'':' AND published=1'}`,[id(photoId)]);
  if(!row || (version!==undefined && version!==row.digest))fail(404,'Galeri fotoğrafı bulunamadı.');
  return row;
}

async function requirePublishedSource(conn,photoId,version) {
  if(typeof version!=='string' || !/^[a-f0-9]{64}$/.test(version))fail(400,'Geçersiz galeri fotoğrafı sürümü.');
  const [source]=await conn.query('SELECT digest FROM service_gallery_photos WHERE id=? AND published=1 FOR UPDATE',[id(photoId)]);
  if(source?.digest!==version)throw Object.assign(new Error('Bu fotoğraf artık galeride yayında değil.'),
    {status:409,code:'GALLERY_PHOTO_UNPUBLISHED'});
}

async function readEntry(conn,photoId) {
  const [row]=await conn.query(`SELECT ${details} FROM service_gallery_photos WHERE id=?`,[photoId]);
  if(!row)fail(404,'Galeri fotoğrafı bulunamadı.');
  return present(row,true);
}

async function addPhoto(conn,input) {
  const {requestId}=input;
  if(typeof requestId!=='string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(requestId))fail(400,'Geçersiz galeri yükleme numarası.');
  const fields=metadata(input);
  const {png,digest}=parsePng(input.image);
  const hash=createHash('sha256').update(JSON.stringify([...fields,digest])).digest('hex');
  return transaction(conn,async()=>{
    await conn.query(`INSERT INTO service_gallery_uploads (request_id,request_hash) VALUES (?,?)
      ON DUPLICATE KEY UPDATE request_id=VALUES(request_id)`,[requestId,hash]);
    const [request]=await conn.query('SELECT request_hash requestHash,photo_id photoId FROM service_gallery_uploads WHERE request_id=? FOR UPDATE',[requestId]);
    if(request.requestHash!==hash)fail(409,'Bu yükleme numarasıyla farklı bir fotoğraf isteği kaydedilmiş.');
    if(request.photoId!=null)return {photo:await readEntry(conn,request.photoId)};
    await requireActiveCategory(conn,input.category);
    const {insertId}=await conn.query('INSERT INTO service_gallery_photos (name,category,published,png,digest) VALUES (?,?,?,?,?)',
      [...fields,png,digest]);
    await conn.query('UPDATE service_gallery_uploads SET photo_id=? WHERE request_id=?',[insertId,requestId]);
    return {photo:await readEntry(conn,insertId)};
  });
}

async function updatePhoto(conn,photoId,input) {
  const fields=metadata(input), key=id(photoId), expected=id(input.revision);
  return transaction(conn,async()=>{
    await requireActiveCategory(conn,input.category);
    const result=await conn.query(`UPDATE service_gallery_photos SET name=?,category=?,published=?,revision=revision+1
      WHERE id=? AND revision=?`,[...fields,key,expected]);
    const photo=await readEntry(conn,key);
    if(!result.affectedRows)fail(409,'Fotoğraf başka bir oturumda güncellendi. Galeriyi yenileyip tekrar deneyin.');
    return {photo};
  });
}

module.exports={maxGalleryJsonBytes,listGallery,readPhoto,requirePublishedSource,addPhoto,updatePhoto};
