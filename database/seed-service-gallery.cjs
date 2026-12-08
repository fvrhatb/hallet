const {readFile}=require('node:fs/promises');
const {join}=require('node:path');
const {createHash}=require('node:crypto');
const {connect}=require('./connection.cjs');
const {transaction}=require('../api/common.cjs');
const {validateImage}=require('../api/logo.cjs');
const {ensureGalleryCategories}=require('./service-gallery-defaults.cjs');

const examples=[
  ['sac-kesimi','Saç kesimi','haircut'], ['sakal-kesimi','Sakal kesimi','beard'],
  ['sac-sakal-kesimi','Saç ve sakal kesimi','packages'], ['cocuk-trasi','Çocuk tıraşı','haircut'],
  ['damat-trasi','Damat tıraşı','packages'], ['full-bakim','Tam bakım','packages'],
  ['hydrafacial','Hydrafacial cilt bakımı','skin-care'], ['perma','Perma','hair-care'], ['pigment','Pigment','hair-care'],
  ['sac-sakal-pigment','Saç ve sakal kesimi + pigment','packages'],
  ['sac-sakal-sac-bakimi','Saç ve sakal kesimi + saç bakımı','packages'],
  ['sac-sakal-yuz-bakimi','Saç ve sakal kesimi + yüz bakımı','packages'],
  ['sac-kas-tasarim','Saç kesimi + kaş tasarımı','packages'], ['sac-sakal-agda','Saç ve sakal kesimi + ağda','packages'],
  ['sakal-agda','Sakal kesimi + ağda','beard']
];

async function run(){
  if(process.argv.slice(2).join(' ')!=='--apply')throw Error('Kullanım: node seed-service-gallery.cjs --apply');
  const directory=join(__dirname,'assets','service-photos');
  const rows=await Promise.all(examples.map(async([key,name,category])=>{
    const png=validateImage(await readFile(join(directory,key+'.png')),512,512);
    const digest=createHash('sha256').update(png).digest('hex');
    return [name,category,png,digest,key];
  }));
  const conn=await connect();
  try{
    await transaction(conn,async()=>{
      await ensureGalleryCategories(conn);
      const active=await conn.query('SELECT id FROM service_gallery_categories WHERE active=1 FOR UPDATE');
      const ids=new Set(active.map(row=>row.id));
      for(const row of rows){
        if(!ids.has(row[1]))continue;
        await conn.query(`INSERT INTO service_gallery_photos (name,category,png,digest,seed_key)
          VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE seed_key=VALUES(seed_key)`,row);
      }
    });
    const [result]=await conn.query('SELECT COUNT(*) total FROM service_gallery_photos WHERE seed_key IS NOT NULL');
    console.log(`${result.total} Hallet örneği galeride kayıtlı.`);
  }finally{await conn.end();}
}

run().catch(error=>{
  console.error(error.code||'SERVICE_GALLERY_SETUP',error.message);
  process.exitCode=1;
});
