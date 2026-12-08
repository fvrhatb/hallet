const {createHash}=require('node:crypto');
const {fail,id}=require('./common.cjs');
const {validateImage}=require('./logo.cjs');

const maxServiceImageBytes=2*1024*1024;

async function readOwnerServiceImage(conn,businessId,serviceId) {
  const [image]=await conn.query('SELECT png,digest FROM service_images WHERE business_id=? AND service_id=?',
    [businessId,id(serviceId)]);
  if(!image) fail(404,'Görsel bulunamadı.');
  return image;
}

async function readPublicServiceImage(conn,slug,serviceId,version,hostBusinessId) {
  if(version!==undefined && !/^[a-f0-9]{64}$/.test(version)) fail(400,'Geçersiz görsel sürümü.');
  const hostScope=hostBusinessId===undefined?'':' AND b.id=?';
  const [image]=await conn.query(`SELECT i.png,i.digest FROM service_images i
    JOIN businesses b ON b.id=i.business_id
    JOIN services s ON s.business_id=i.business_id AND s.id=i.service_id
    WHERE b.slug=? AND i.service_id=? AND b.is_active AND s.is_active${hostScope}
      AND EXISTS (SELECT 1 FROM offerings o
        JOIN branches br ON br.business_id=o.business_id AND br.id=o.branch_id
        WHERE o.business_id=i.business_id AND o.service_id=i.service_id AND o.is_active AND br.is_active)`,
    hostBusinessId===undefined?[slug,id(serviceId)]:[slug,id(serviceId),hostBusinessId]);
  if(!image || (version!==undefined && image.digest!==version)) fail(404,'Görsel bulunamadı.');
  return image;
}

async function writeServiceImage(conn,businessId,serviceId,method,bytes) {
  const scope=[businessId,id(serviceId)];
  const [service]=await conn.query('SELECT id FROM services WHERE business_id=? AND id=?',scope);
  if(!service) fail(404,'Hizmet bulunamadı.');
  if(method==='DELETE') {
    await conn.query('DELETE FROM service_images WHERE business_id=? AND service_id=?',scope);
    return {saved:true,imageVersion:null};
  }
  const png=validateImage(bytes,512,512);
  if(png.length>maxServiceImageBytes) fail(413,'Görsel dosyası çok büyük.');
  const digest=createHash('sha256').update(png).digest('hex');
  await conn.query(`INSERT INTO service_images (business_id,service_id,png,digest) VALUES (?,?,?,?)
    ON DUPLICATE KEY UPDATE png=VALUES(png),digest=VALUES(digest)`,[...scope,png,digest]);
  return {saved:true,imageVersion:digest};
}

module.exports={maxServiceImageBytes,readOwnerServiceImage,readPublicServiceImage,writeServiceImage};
