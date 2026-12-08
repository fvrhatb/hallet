const {createHash}=require('node:crypto');
const {fail,id}=require('./common.cjs');
const {validateImage}=require('./logo.cjs');

const maxStaffImageBytes=2*1024*1024;

async function readOwnerStaffImage(conn,businessId,resourceId) {
  const [image]=await conn.query('SELECT png,digest FROM staff_images WHERE business_id=? AND resource_id=?',
    [businessId,id(resourceId)]);
  if(!image)fail(404,'Fotoğraf bulunamadı.');
  return image;
}

async function readPublicStaffImage(conn,slug,resourceId,version,hostBusinessId) {
  if(version!==undefined && !/^[a-f0-9]{64}$/.test(version))fail(400,'Geçersiz fotoğraf sürümü.');
  const hostScope=hostBusinessId===undefined?'':' AND b.id=?';
  const [image]=await conn.query(`SELECT i.png,i.digest FROM staff_images i
    JOIN businesses b ON b.id=i.business_id
    JOIN resources r ON r.business_id=i.business_id AND r.id=i.resource_id
    WHERE b.slug=? AND r.id=? AND b.is_active AND r.is_active AND r.kind='staff'${hostScope}
      AND EXISTS (SELECT 1 FROM offering_resources er
        JOIN offerings o ON o.business_id=er.business_id AND o.id=er.offering_id AND o.branch_id=er.branch_id
        JOIN services s ON s.business_id=o.business_id AND s.id=o.service_id
        JOIN branches br ON br.business_id=er.business_id AND br.id=er.branch_id
        JOIN branch_resources ba ON ba.business_id=er.business_id AND ba.branch_id=er.branch_id AND ba.resource_id=er.resource_id
        WHERE er.business_id=r.business_id AND er.resource_id=r.id
          AND er.is_active AND o.is_active AND s.is_active AND br.is_active AND ba.is_active)`,
    hostBusinessId===undefined?[slug,id(resourceId)]:[slug,id(resourceId),hostBusinessId]);
  if(!image || (version!==undefined && image.digest!==version))fail(404,'Fotoğraf bulunamadı.');
  return image;
}

async function writeStaffImage(conn,businessId,resourceId,method,bytes) {
  const scope=[businessId,id(resourceId)];
  const [staff]=await conn.query("SELECT id FROM resources WHERE business_id=? AND id=? AND kind='staff'",scope);
  if(!staff)fail(404,'Personel bulunamadı.');
  if(method==='DELETE'){
    await conn.query('DELETE FROM staff_images WHERE business_id=? AND resource_id=?',scope);
    return {saved:true,imageVersion:null};
  }
  const png=validateImage(bytes,512,512);
  if(png.length>maxStaffImageBytes)fail(413,'Fotoğraf dosyası çok büyük.');
  const digest=createHash('sha256').update(png).digest('hex');
  await conn.query(`INSERT INTO staff_images (business_id,resource_id,png,digest) VALUES (?,?,?,?)
    ON DUPLICATE KEY UPDATE png=VALUES(png),digest=VALUES(digest)`,[...scope,png,digest]);
  return {saved:true,imageVersion:digest};
}

module.exports={maxStaffImageBytes,readOwnerStaffImage,readPublicStaffImage,writeStaffImage};
