const {randomBytes,randomInt,createHmac,timingSafeEqual}=require('node:crypto');
const {PNG}=require('pngjs');
const {fail,id,transaction}=require('./common.cjs');
const {unbannedAccount}=require('./account-bans.cjs');

const avatarPrefix='data:image/png;base64,';
const avatarSize=256;
const maxAvatarBytes=512*1024;
const pngSignature=Buffer.from('89504e470d0a1a0a','hex');
const codeLifetime=10*60;
const resendCooldown=60;
const sendWindow=60*60;
const maxSends=5;
const maxAttempts=5;
const memberScope=`FROM memberships m JOIN users u ON u.id=m.user_id
  WHERE m.id=? AND m.business_id=? AND m.is_active`;

function profileAvatarFields(bytes) {
  return Buffer.isBuffer(bytes)&&bytes.length ? {avatar:avatarPrefix+bytes.toString('base64')} : {};
}

function linkedAvatarQuery(emailColumn,subjectColumn) {
  return `SELECT photo.avatar_png avatarPng FROM user_accounts photo
    WHERE photo.google_email=${emailColumn} AND photo.google_sub=${subjectColumn}
      AND ${unbannedAccount('staff','photo.user_id')}`;
}

function memberKeys(member) { return [BigInt(id(member.id)),BigInt(id(member.business_id))]; }

function validateFields(input,required,optional=[]) {
  if(!input || typeof input!=='object' || Array.isArray(input) ||
      required.some(key=>!Object.hasOwn(input,key)) ||
      Object.keys(input).some(key=>![...required,...optional].includes(key))) {
    fail(400,'Geçersiz hesap bilgisi.');
  }
}

function normalizeGoogleEmail(value) {
  if(typeof value!=='string' || value.length>254) return null;
  const match=/^([a-z0-9]+(?:\.[a-z0-9]+)*)(?:\+[a-z0-9._+-]+)?@(?:gmail|googlemail)\.com$/i.exec(value.trim());
  if(!match) return null;
  const username=match[1].replaceAll('.','').toLowerCase();
  return username.length<=64?username+'@gmail.com':null;
}

function requireGoogleEmail(value) {
  const email=normalizeGoogleEmail(value);
  if(!email)fail(400,'Geçerli bir Gmail adresi girin.');
  return email;
}

function avatarBytes(value) {
  if(value===null) return null;
  if(typeof value!=='string' || !value.startsWith(avatarPrefix) ||
      value.length>avatarPrefix.length+4*Math.ceil(maxAvatarBytes/3)) {
    fail(400,'En fazla 512 KB boyutunda PNG profil fotoğrafı seçin.');
  }
  const encoded=value.slice(avatarPrefix.length);
  const bytes=Buffer.from(encoded,'base64');
  if(bytes.length<45 || bytes.length>maxAvatarBytes || bytes.toString('base64')!==encoded ||
      !bytes.subarray(0,8).equals(pngSignature) || bytes.readUInt32BE(8)!==13 ||
      bytes.toString('ascii',12,16)!=='IHDR' || bytes.readUInt32BE(16)!==avatarSize ||
      bytes.readUInt32BE(20)!==avatarSize || bytes[28]!==0) {
    fail(400,'Profil fotoğrafı 256 × 256 piksel boyutunda bir PNG olmalı.');
  }
  // Check every chunk boundary before pngjs inflates pixel data.
  let end=33;
  let complete=false;
  while(end+12<=bytes.length) {
    const size=bytes.readUInt32BE(end);
    const chunk=bytes.toString('ascii',end+4,end+8);
    end+=size+12;
    if(end>bytes.length || chunk==='IHDR')break;
    if(chunk==='IEND') {
      complete=end===bytes.length && size===0;
      break;
    }
  }
  if(!complete)fail(400,'Profil fotoğrafı okunamadı.');
  try {
    const image=PNG.sync.read(bytes);
    const png=PNG.sync.write({width:image.width,height:image.height,data:image.data});
    if(png.length>maxAvatarBytes)fail(400,'Profil fotoğrafı en fazla 512 KB olmalı.');
    return png;
  }catch(error){
    if(error.status)throw error;
    fail(400,'Profil fotoğrafı okunamadı.');
  }
}

async function readAccount(conn,member) {
  const [account]=await conn.query(`SELECT u.email_key primaryEmail,a.google_email googleEmail,
    a.avatar_png avatarPng,COALESCE(a.display_name,(SELECT r.name FROM resources r
      WHERE r.business_id=m.business_id AND r.membership_id=m.id AND r.kind='staff' AND r.is_active
      ORDER BY r.id LIMIT 1),SUBSTRING_INDEX(u.email_key,'@',1)) displayName
    FROM memberships m JOIN users u ON u.id=m.user_id
    LEFT JOIN user_accounts a ON a.user_id=u.id WHERE m.id=? AND m.business_id=? AND m.is_active`,memberKeys(member));
  if(!account)fail(401,'Geçerli personel oturumu gerekli.');
  const {displayName,primaryEmail,googleEmail,avatarPng}=account;
  return {displayName,primaryEmail,googleEmail,avatar:null,...profileAvatarFields(avatarPng)};
}

async function lockUser(conn,member) {
  const [user]=await conn.query('SELECT u.id '+memberScope+' FOR UPDATE',memberKeys(member));
  if(!user)fail(401,'Geçerli personel oturumu gerekli.');
  return user.id;
}

async function saveAccount(conn,member,input) {
  validateFields(input,['displayName'],['avatar']);
  const name=typeof input.displayName==='string'?input.displayName.trim():'';
  if(!name || [...name].length>160 || /[\u0000-\u001f\u007f]/.test(name))fail(400,'Ad 1–160 karakter olmalı.');
  const hasAvatar=Object.hasOwn(input,'avatar');
  const avatar=hasAvatar?avatarBytes(input.avatar):null;
  return transaction(conn,async()=>{
    const userId=await lockUser(conn,member);
    await conn.query(`INSERT INTO user_accounts (user_id,display_name,avatar_png) VALUES (?,?,?)
      ON DUPLICATE KEY UPDATE display_name=VALUES(display_name),avatar_png=IF(?,VALUES(avatar_png),avatar_png)`,
    [userId,name,avatar,Number(hasAvatar)]);
    return readAccount(conn,member);
  });
}

function codeDigest(secret,userId,email,nonce,code) {
  return createHmac('sha256',secret).update('hallet-google-email-v1\0'+userId+'\0'+email+'\0'+nonce.toString('hex')+'\0'+code).digest();
}

async function readChallenge(conn,userId) {
  const [pending]=await conn.query(`SELECT email,nonce,code_hash codeHash,expires_at expiresAt,sent_at sentAt,
    window_start windowStart,send_count sendCount,attempts FROM user_google_challenges WHERE user_id=? FOR UPDATE`,[userId]);
  return pending;
}

async function requestGoogleEmail(conn,member,input,secret,sendCode) {
  validateFields(input,['email']);
  const email=requireGoogleEmail(input.email);
  if(typeof sendCode!=='function')fail(503,'Doğrulama e-postası şu anda gönderilemiyor.');
  const code=String(randomInt(0,1_000_000)).padStart(6,'0');
  const nonce=randomBytes(16);
  const userId=await transaction(conn,async()=>{
    const userId=await lockUser(conn,member);
    const [account]=await conn.query('SELECT google_email googleEmail FROM user_accounts WHERE user_id=?',[userId]);
    if(account?.googleEmail===email)fail(409,'Bu Gmail adresi zaten hesabınıza bağlı.');
    const pending=await readChallenge(conn,userId);
    const now=new Date();
    if(pending && now-pending.sentAt<resendCooldown*1000)fail(429,'Yeni kod istemeden önce bir dakika bekleyin.');
    const sameWindow=pending && now-pending.windowStart<sendWindow*1000;
    const count=sameWindow?Number(pending.sendCount)+1:1;
    if(count>maxSends)fail(429,'Çok fazla kod istendi. Bir süre sonra tekrar deneyin.');
    const digest=codeDigest(secret,userId,email,nonce,code);
    await conn.query(`INSERT INTO user_google_challenges
      (user_id,email,nonce,code_hash,expires_at,sent_at,window_start,send_count) VALUES (?,?,?,?,?,?,?,?)
      ON DUPLICATE KEY UPDATE email=VALUES(email),nonce=VALUES(nonce),code_hash=VALUES(code_hash),
      expires_at=VALUES(expires_at),sent_at=VALUES(sent_at),window_start=VALUES(window_start),send_count=VALUES(send_count),attempts=0`,
    [userId,email,nonce,digest,new Date(+now+codeLifetime*1000),now,sameWindow?pending.windowStart:now,count]);
    return userId;
  });
  try{
    await sendCode({email,code,expiresInMinutes:codeLifetime/60});
  }catch{
    await conn.query('UPDATE user_google_challenges SET code_hash=NULL WHERE user_id=? AND nonce=?',[userId,nonce]);
    fail(503,'Doğrulama e-postası gönderilemedi. Daha sonra tekrar deneyin.');
  }
  return {email,expiresInSeconds:codeLifetime,resendAfterSeconds:resendCooldown};
}

async function confirmGoogleEmail(conn,member,input,secret) {
  validateFields(input,['email','code']);
  const email=requireGoogleEmail(input.email);
  const {code}=input;
  if(typeof code!=='string' || !/^\d{6}$/.test(code))fail(400,'Altı haneli doğrulama kodunu girin.');
  const outcome=await transaction(conn,async()=>{
    const userId=await lockUser(conn,member);
    const pending=await readChallenge(conn,userId);
    if(!pending?.codeHash || pending.email!==email || pending.expiresAt<=new Date())return 'invalid';
    if(pending.attempts>=maxAttempts)return 'limited';
    if(!timingSafeEqual(pending.codeHash,codeDigest(secret,userId,email,pending.nonce,code))){
      await conn.query('UPDATE user_google_challenges SET attempts=attempts+1 WHERE user_id=?',[userId]);
      return 'invalid';
    }
    await conn.query('UPDATE user_google_challenges SET code_hash=NULL WHERE user_id=?',[userId]);
    await conn.query('INSERT INTO user_accounts (user_id) VALUES (?) ON DUPLICATE KEY UPDATE user_id=VALUES(user_id)',[userId]);
    try {
      await conn.query('UPDATE user_accounts SET google_sub=IF(google_email=?,google_sub,NULL),google_email=? WHERE user_id=?',
      [email,email,userId]);
    }catch(error){
      if(error.errno===1062)return 'duplicate';
      throw error;
    }
    return readAccount(conn,member);
  });
  // Return validation errors after the transaction so failed attempts and consumption persist.
  if(outcome==='invalid')fail(400,'Doğrulama kodu geçersiz veya süresi dolmuş.');
  if(outcome==='limited')fail(429,'Çok fazla hatalı deneme yapıldı. Yeni bir kod alın.');
  if(outcome==='duplicate')fail(409,'Bu Gmail adresi başka bir Hallet hesabına bağlı.');
  return outcome;
}

module.exports={readAccount,saveAccount,requestGoogleEmail,confirmGoogleEmail,normalizeGoogleEmail,profileAvatarFields,linkedAvatarQuery};
