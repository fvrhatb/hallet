const {createHmac,randomBytes,randomInt,timingSafeEqual}=require('node:crypto');
const {canonicalSalonSlug,fail}=require('./common.cjs');
const {normalizeCustomerEmail,accountTransaction}=require('./customer-account.cjs');
const {sessionDigest}=require('./browser-auth.cjs');
const {unbannedAccount}=require('./account-bans.cjs');
const {hashPassword}=require('./staff.cjs');
const {normalizeGoogleEmail}=require('./account.cjs');

const panels=new Set(['customer','staff','owner','platform']);
const expiresIn=600;
const resendAfter=60;
const windowSeconds=3600;
const maxSends=5;
const maxAttempts=5;
const invalidCode='Kod geçersiz veya süresi dolmuş. Gerekirse yeni bir kod isteyin.';

function digest(secret,purpose,values) {
  return createHmac('sha256',secret).update('hallet-password-reset-v1:'+purpose+'\0').update(JSON.stringify(values)).digest();
}

function resetError(status,code,message,retryAfterSeconds) {
  throw Object.assign(new Error(message),{status,code,details:{retryAfterSeconds}});
}

function staffPanel(panel) {
  return panel==='staff' || panel==='owner';
}

function requestInput({panel,email,slug}) {
  if(!panels.has(panel))fail(400,'Geçerli bir giriş ekranı seçin.');
  const normalized=normalizeCustomerEmail(email);
  const address=typeof email==='string'?email.trim().toLowerCase():'';
  // Personnel and primary administrator logins already accept internationalized mailbox names.
  const legacyAddress=panel!=='customer' && address.length<=254 &&
    /^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/u.test(address) && !/[<>(),;:"\\\[\]\p{C}]/u.test(address);
  if(!normalized && !legacyAddress)fail(400,'Geçerli bir e-posta adresi girin.');
  if(slug!==undefined && !staffPanel(panel))fail(400,'Bu hesap için işletme adresi kullanılamaz.');
  return {panel,email:staffPanel(panel)?address:normalized||address,
    slug:slug===undefined?null:canonicalSalonSlug(slug)};
}

async function accountFor(conn,platform,{panel,slug,email,accountId},lock=false) {
  if(panel==='platform')return platform.lookupResetAccount(conn,{email,accountId:accountId==null?undefined:String(accountId),lock});
  const customer=panel==='customer';
  const table=customer?'customer_accounts':'users';
  const address=customer?'a.email':'a.email_key';
  const locking=lock?' FOR UPDATE':'';
  const params=[lock?BigInt(accountId):email];
  const matchLinked=!customer&&!lock;
  const identity=lock?'a.id=?':matchLinked?'(a.email_key=? OR r.google_email=?)':'a.email=?';
  if(matchLinked)params.push(normalizeGoogleEmail(email));
  const role=panel==='staff'?"m.role='staff'":`(m.role='owner' OR (m.role='staff' AND EXISTS (
    SELECT 1 FROM business_admin_grants g WHERE g.business_id=m.business_id AND g.membership_id=m.id${locking})))`;
  const member=customer?'':` AND EXISTS (SELECT 1 FROM memberships m JOIN businesses b ON b.id=m.business_id
    WHERE m.user_id=a.id AND m.is_active AND b.is_active AND ${role}${slug?' AND b.slug=?':''}${locking})`;
  if(slug)params.push(slug);
  if(matchLinked)params.push(email);
  const linkedColumns=customer?'':',r.google_email linkedEmail,r.google_sub linkedSubject';
  const linkedJoin=customer?'':' LEFT JOIN user_accounts r ON r.user_id=a.id AND r.google_sub IS NOT NULL';
  const order=matchLinked?' ORDER BY (a.email_key=?) DESC':'';
  const [account]=await conn.query(`SELECT a.id,${address} email,a.password_hash revision${linkedColumns} FROM ${table} a${linkedJoin}
    WHERE ${identity} AND ${unbannedAccount(customer?'customer':'staff','a.id',lock)}${member}${order} LIMIT 1${locking}`,params);
  return account??null;
}

function credentialDigest(secret,panel,account,linked=false) {
  const values=[panel,String(account.id),account.email,account.revision];
  if(linked)values.push(account.linkedEmail,account.linkedSubject);
  return digest(secret,'credential',values);
}

function verifiedDestination(secret,panel,account,key) {
  if(!account || !key)return null;
  if(timingSafeEqual(key,credentialDigest(secret,panel,account)))return account.email;
  if(staffPanel(panel) && account.linkedEmail && account.linkedSubject &&
    timingSafeEqual(key,credentialDigest(secret,panel,account,true)))return account.linkedEmail;
  return null;
}

async function requestPasswordReset(conn,input,{secret,platform,now=Date.now}) {
  const target=requestInput(input);
  const realm=staffPanel(target.panel)?'staff':target.panel;
  const rateAddress=realm==='staff'?normalizeGoogleEmail(target.email)||target.email:target.email;
  const addressKey=digest(secret,'address',[realm,rateAddress]);
  const requestId=randomBytes(32).toString('base64url');
  const requestHash=sessionDigest(requestId);
  const code=String(randomInt(1_000_000)).padStart(6,'0');
  const codeHash=digest(secret,'code',[requestId,code]);
  await conn.query('DELETE FROM password_reset_challenges WHERE sent_at<TIMESTAMPADD(DAY,-1,UTC_TIMESTAMP(6)) LIMIT 100');
  const destination=await accountTransaction(conn,async()=>{
    await conn.query(`INSERT INTO password_reset_challenges (address_key) VALUES (?)
      ON DUPLICATE KEY UPDATE address_key=VALUES(address_key)`,[addressKey]);
    const [previous]=await conn.query(`SELECT sent_at sentAt,window_start windowStart,send_count sendCount
      FROM password_reset_challenges WHERE address_key=? FOR UPDATE`,[addressKey]);
    const time=now();
    const secondsRemaining=event=>Math.ceil((+event-time)/1000);
    const cooldown=previous.sentAt && secondsRemaining(+previous.sentAt+resendAfter*1000);
    if(cooldown>0)resetError(429,'PASSWORD_RESET_THROTTLED','Yeni kod istemeden önce biraz bekleyin.',cooldown);
    const windowRemaining=previous.windowStart && secondsRemaining(+previous.windowStart+windowSeconds*1000);
    const sendCount=windowRemaining>0?Number(previous.sendCount)+1:1;
    if(sendCount>maxSends)resetError(429,'PASSWORD_RESET_THROTTLED','Çok fazla kod istendi. Daha sonra yeniden deneyin.',windowRemaining);
    const found=await accountFor(conn,platform,target);
    const linked=Boolean(found && realm==='staff' && found.email!==target.email);
    await conn.query(`UPDATE password_reset_challenges SET request_hash=?,code_hash=?,panel=?,business_slug=?,
      account_id=?,credential_key=?,expires_at=?,sent_at=?,window_start=?,send_count=?,attempts=0 WHERE address_key=?`,
    [requestHash,codeHash,target.panel,target.slug,found?.id??null,found?credentialDigest(secret,target.panel,found,linked):null,
      new Date(time+expiresIn*1000),new Date(time),windowRemaining>0?previous.windowStart:new Date(time),sendCount,addressKey]);
    return linked?found.linkedEmail:found?.email;
  });
  return {response:{requestId,expiresIn,resendAfter},mail:destination?
    {email:destination,code,expiresInMinutes:expiresIn/60,purpose:'password-reset'}:null};
}

async function applyPassword(conn,platform,panel,account,passwordHash) {
  if(panel==='platform')return platform.setResetPassword(conn,account,passwordHash);
  if(panel==='customer'){
    await conn.query('UPDATE customer_accounts SET password_hash=? WHERE id=?',[passwordHash,account.id]);
    await conn.query(`DELETE linked FROM staff_auth_sessions linked JOIN browser_auth_sessions h ON h.id=linked.browser_id
      JOIN customer_sessions source ON source.token_hash=h.customer_token_hash
      JOIN customer_accounts c ON c.id=source.customer_id
      JOIN memberships m ON m.id=linked.membership_id JOIN user_accounts a ON a.user_id=m.user_id
      WHERE c.id=? AND a.google_email=c.email AND a.google_sub=c.google_sub`,[account.id]);
    await conn.query('DELETE FROM customer_sessions WHERE customer_id=?',[account.id]);
    return;
  }
  await conn.query('UPDATE users SET password_hash=? WHERE id=?',[passwordHash,account.id]);
  await conn.query(`DELETE linked FROM customer_sessions linked JOIN browser_auth_sessions h ON h.customer_token_hash=linked.token_hash
    JOIN staff_auth_sessions source ON source.browser_id=h.id JOIN memberships m ON m.id=source.membership_id
    JOIN user_accounts a ON a.user_id=m.user_id JOIN customer_accounts c ON c.id=linked.customer_id
    WHERE m.user_id=? AND a.google_email=c.email AND a.google_sub=c.google_sub`,[account.id]);
  await conn.query('DELETE s FROM staff_auth_sessions s JOIN memberships m ON m.id=s.membership_id WHERE m.user_id=?',[account.id]);
}

async function confirmPasswordReset(conn,{requestId,code,password},{secret,platform,now=Date.now,maintenanceMessage}) {
  if(typeof requestId!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(requestId)||
    Buffer.from(requestId,'base64url').toString('base64url')!==requestId){
    resetError(400,'PASSWORD_RESET_INVALID_CODE',invalidCode);
  }
  if(typeof code!=='string'||!/^\d{6}$/.test(code))fail(400,'E-postanızdaki altı haneli kodu girin.');
  if(typeof password!=='string'||password.length<12||password.length>256)fail(400,'Parola 12–256 karakter olmalı.');
  const result=await accountTransaction(conn,async()=>{
    const [row]=await conn.query(`SELECT address_key addressKey,code_hash codeHash,panel,business_slug slug,account_id accountId,
      credential_key credentialKey,expires_at expiresAt,attempts FROM password_reset_challenges WHERE request_hash=? FOR UPDATE`,
    [sessionDigest(requestId)]);
    if(maintenanceMessage && row?.panel!=='platform')resetError(503,'PLATFORM_MAINTENANCE',maintenanceMessage);
    if(!row?.codeHash || +row.expiresAt<=now())return 'invalid';
    if(Number(row.attempts)>=maxAttempts)return 'limited';
    if(!timingSafeEqual(row.codeHash,digest(secret,'code',[requestId,code])) || row.accountId==null){
      await conn.query('UPDATE password_reset_challenges SET attempts=attempts+1 WHERE address_key=?',[row.addressKey]);
      return 'invalid';
    }
    const account=await accountFor(conn,platform,row,true);
    const destination=verifiedDestination(secret,row.panel,account,row.credentialKey);
    if(!destination)return 'invalid';
    await applyPassword(conn,platform,row.panel,account,await hashPassword(password));
    await conn.query(`UPDATE password_reset_challenges SET request_hash=NULL,code_hash=NULL,account_id=NULL,
      credential_key=NULL WHERE address_key=?`,[row.addressKey]);
    return {email:destination};
  });
  if(result==='invalid')resetError(400,'PASSWORD_RESET_INVALID_CODE',invalidCode);
  if(result==='limited')resetError(429,'PASSWORD_RESET_ATTEMPTS','Çok fazla hatalı deneme yapıldı. Yeni bir kod alın.');
  return result;
}

module.exports={requestPasswordReset,confirmPasswordReset};
