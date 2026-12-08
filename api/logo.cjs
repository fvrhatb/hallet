const {createHash}=require('node:crypto');
const {PNG}=require('pngjs');
const {fail}=require('./common.cjs');
const maxLogoBytes=2*1024*1024;
const maxCoverBytes=3*1024*1024;
const pngSignature=Buffer.from('89504e470d0a1a0a','hex');

function validPngChunks(bytes) {
  let offset=33;
  while(offset+12<=bytes.length) {
    const length=bytes.readUInt32BE(offset);
    const type=bytes.toString('latin1',offset+4,offset+8);
    offset+=length+12;
    if(offset>bytes.length || type==='IHDR' || !/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type))return false;
    if(type==='IEND')return length===0 && offset===bytes.length;
  }
  return false;
}

function validateImage(bytes,width,height) {
  if(bytes.length<33 || !bytes.subarray(0,8).equals(pngSignature) ||
    bytes.readUInt32BE(8)!==13 || bytes.toString('ascii',12,16)!=='IHDR' ||
    bytes.readUInt32BE(16)!==width || bytes.readUInt32BE(20)!==height || bytes[28]!==0) {
    fail(400,width+' × '+height+' piksel boyutunda kırpılmış bir PNG gerekli.');
  }
  if(!validPngChunks(bytes))fail(400,'Görsel dosyası okunamadı.');
  try {
    return PNG.sync.write(PNG.sync.read(bytes));
  } catch {
    fail(400,'Görsel dosyası okunamadı.');
  }
}

async function saveImage(conn,businessId,method,bytes,kind) {
  const isCover=kind==='cover';
  const table=isCover?'business_covers':'business_logos';
  if(method==='DELETE') {
    await conn.query(`DELETE FROM ${table} WHERE business_id=?`,[businessId]);
    return {saved:true};
  }
  const png=validateImage(bytes,isCover?960:512,isCover?720:512);
  const digest=createHash('sha256').update(png).digest('hex');
  await conn.query(`INSERT INTO ${table} (business_id,png,digest) VALUES (?,?,?)
    ON DUPLICATE KEY UPDATE png=VALUES(png),digest=VALUES(digest)`,[businessId,png,digest]);
  return {saved:true};
}

async function saveCardMode(conn,businessId,mode) {
  if(!['logo','cover'].includes(mode)) fail(400,'Müşteri kartı için geçerli bir görsel seçin.');
  if(mode==='cover'){
    const [cover]=await conn.query('SELECT business_id FROM business_covers WHERE business_id=?',[businessId]);
    if(!cover) fail(409,'Önce bir kapak fotoğrafı yükleyin.');
  }
  await conn.query('UPDATE business_covers SET use_on_card=? WHERE business_id=?',[Number(mode==='cover'),businessId]);
  return {mode};
}

async function serveImage(conn,slug,req,res,kind) {
  const table=kind==='cover'?'business_covers':'business_logos';
  const [logo]=await conn.query(`SELECT l.png,l.digest FROM ${table} l
    JOIN businesses b ON b.id=l.business_id WHERE b.slug=? AND b.is_active`,[slug]);
  if(!logo) fail(404,'Görsel bulunamadı.');
  sendPng(req,res,logo);
}

function sendPng(req,res,image,cacheControl='no-cache') {
  const etag='"'+image.digest+'"';
  const headers={'ETag':etag,'Cache-Control':cacheControl,'X-Content-Type-Options':'nosniff'};
  if(req.headers['if-none-match']===etag) {
    res.writeHead(304,headers);
    res.end();
    return;
  }
  res.writeHead(200,{...headers,'Content-Type':'image/png','Content-Length':image.png.length});
  res.end(req.method==='HEAD'?undefined:image.png);
}

module.exports={maxLogoBytes,maxCoverBytes,saveImage,saveCardMode,serveImage,validateImage,sendPng};
