const {createHmac, randomBytes, randomInt, timingSafeEqual} = require('node:crypto');
const {normalizeGoogleEmail,profileAvatarFields,linkedAvatarQuery} = require('./account.cjs');
const {fail, id} = require('./common.cjs');
const {hashPassword,matches,verifyStaffPassword,passwordMemberships,linkedCustomer,staffSession}=require('./staff.cjs');
const {canManageBusiness}=require('./admin-grants.cjs');
const {unbannedAccount,lockActiveAccount}=require('./account-bans.cjs');
const {sessionDigest,readCookieToken,writeCookie,browserId,readBrowser,requireBrowser,clearBrowserCookie,ensureBrowser}=require('./browser-auth.cjs');

const codeLifetime = 10 * 60;
const resendCooldown = 60;
const sendWindow = 60 * 60;
const maxSends = 5;
const maxAttempts = 5;
const sessionLifetime = 30 * 24 * 60 * 60;
const sessionCookie = 'hallet_customer_session';
const profileColumns = 'a.id,a.email,a.first_name firstName,a.last_name lastName,a.phone_e164 phone';
const avatarColumn=`,(${linkedAvatarQuery('a.email','a.google_sub')}) avatarPng`;
const invalidCode = 'Doğrulama kodu geçersiz veya süresi dolmuş.';
// The table and digest purpose come from this fixed list, never from a request.
const challengeScopes = {
  customer: ['customer_email_challenges', 'hallet-customer-signup-v1'],
  business: ['business_email_challenges', 'hallet-business-signup-v1']
};

function normalizeCustomerEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254) return null;
  const parts = email.split('@');
  if (parts.length !== 2) return null;
  const [local, domain] = parts;
  if (local.length > 64 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)) return null;
  const labels = domain.split('.');
  if (labels.length < 2 || !/[a-z]/.test(labels.at(-1)) ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  return domain === 'gmail.com' || domain === 'googlemail.com' ? normalizeGoogleEmail(email) : email;
}

function requireEmail(input) {
  const email = normalizeCustomerEmail(input?.email);
  if (!email) fail(400, 'Geçerli bir e-posta adresi girin.');
  return email;
}

function profile(row) {
  return {id: String(row.id), email: row.email, firstName: row.firstName ?? '',
    lastName: row.lastName ?? '', phone: row.phone ?? '',...profileAvatarFields(row.avatarPng)};
}

async function retryWrite(work) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (error.errno !== 1205 && error.errno !== 1213) throw error;
      if (attempt >= 3) fail(503, 'Hesap işlemi tamamlanamadı. Tekrar deneyin.');
    }
  }
}

function accountTransaction(conn, work) {
  return retryWrite(async () => {
    await conn.beginTransaction();
    try {
      const result = await work();
      await conn.commit();
      return result;
    } catch (error) {
      await conn.rollback();
      throw error;
    }
  });
}

function codeDigest(secret, email, nonce, code, purpose) {
  return createHmac('sha256', secret)
    .update(purpose + '\0' + email + '\0')
    .update(nonce)
    .update(code)
    .digest();
}

async function lockChallenge(conn, email, table) {
  const [challenge] = await conn.query(`SELECT nonce,code_hash codeHash,expires_at expiresAt,sent_at sentAt,
    window_start windowStart,send_count sendCount,attempts FROM ${table}
    WHERE email=? FOR UPDATE`, [email]);
  return challenge;
}

async function requestEmailCode(conn, email, secret, sendCode, scope) {
  const [table, purpose] = challengeScopes[scope];
  if (typeof sendCode !== 'function') fail(503, 'Doğrulama e-postası şu anda gönderilemiyor.');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const nonce = randomBytes(16);
  const digest = codeDigest(secret, email, nonce, code, purpose);
  const existing = await accountTransaction(conn, async () => {
    // Insert or lock by normalized address, including the first request for an address.
    await conn.query(`INSERT INTO ${table} (email) VALUES (?)
      ON DUPLICATE KEY UPDATE email=VALUES(email)`, [email]);
    const pending = await lockChallenge(conn, email, table);
    const now = new Date();
    if (pending.sentAt && now - pending.sentAt < resendCooldown * 1000) {
      fail(429, 'Yeni kod istemeden önce bir dakika bekleyin.');
    }
    const sameWindow = pending.windowStart && now - pending.windowStart < sendWindow * 1000;
    const count = sameWindow ? Number(pending.sendCount) + 1 : 1;
    if (count > maxSends) fail(429, 'Çok fazla kod istendi. Bir süre sonra tekrar deneyin.');
    const [account] = scope === 'customer' ? await conn.query('SELECT a.id FROM customer_accounts a WHERE a.email=?', [email]) : [];
    // Persist the same attempt and expiry state for every mailbox.
    await conn.query(`UPDATE ${table} SET nonce=?,code_hash=?,expires_at=?,sent_at=?,
      window_start=?,send_count=?,attempts=0 WHERE email=?`,
    [nonce, digest, new Date(+now + codeLifetime * 1000), now, sameWindow ? pending.windowStart : now, count, email]);
    return Boolean(account);
  });
  try {
    await sendCode({email, code, expiresInMinutes: codeLifetime / 60,
      purpose: existing ? 'customer-signup-existing' : scope + '-signup'});
  } catch {
    await conn.query(`UPDATE ${table} SET code_hash=NULL WHERE email=? AND nonce=?`, [email, nonce]);
    fail(503, 'Doğrulama e-postası gönderilemedi. Daha sonra tekrar deneyin.');
  }
  return {email, expiresInSeconds: codeLifetime, resendAfterSeconds: resendCooldown};
}

async function requestSignup(conn, input, secret, sendCode) {
  return requestEmailCode(conn, requireEmail(input), secret, sendCode, 'customer');
}

async function verifyEmailCode(conn, email, code, secret, scope, complete) {
  const [table, purpose] = challengeScopes[scope];
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) fail(400, 'Altı haneli doğrulama kodunu girin.');
  const outcome = await accountTransaction(conn, async () => {
    const pending = await lockChallenge(conn, email, table);
    if (!pending?.codeHash || pending.expiresAt <= new Date()) return 'invalid';
    if (pending.attempts >= maxAttempts) return 'limited';
    if (!timingSafeEqual(pending.codeHash, codeDigest(secret, email, pending.nonce, code, purpose))) {
      await conn.query(`UPDATE ${table} SET attempts=attempts+1 WHERE email=?`, [email]);
      return 'invalid';
    }
    await conn.query(`UPDATE ${table} SET code_hash=NULL WHERE email=?`, [email]);
    return complete();
  });
  if (outcome === 'invalid') fail(400, invalidCode);
  if (outcome === 'limited') fail(429, 'Çok fazla hatalı deneme yapıldı. Yeni bir kod alın.');
  return outcome;
}

async function verifySignup(conn, input, secret) {
  const email = requireEmail(input);
  const {code, password} = input;
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    fail(400, 'Parola 12–256 karakter olmalı.');
  }
  return verifyEmailCode(conn, email, code, secret, 'customer', async () => {
    const passwordHash = await hashPassword(password);
    try {
      const {insertId} = await conn.query('INSERT INTO customer_accounts (email,password_hash) VALUES (?,?)', [email, passwordHash]);
      return profile({id: insertId, email});
    } catch (error) {
      if (error.errno === 1062) return 'invalid';
      throw error;
    }
  });
}

async function loginCustomer(conn, input, {includeCredential=false,includeAvatar=false}={}) {
  const email = requireEmail(input);
  if (typeof input.password !== 'string' || !input.password.length || input.password.length > 256) {
    fail(400, 'E-posta ve parola gerekli.');
  }
  const [account] = await conn.query(`SELECT ${profileColumns}${includeAvatar?avatarColumn:''},a.password_hash passwordHash
    FROM customer_accounts a WHERE a.email=? AND ${unbannedAccount('customer','a.id')}`, [email]);
  if (!await matches(input.password, account?.passwordHash)) fail(401, 'E-posta veya parola hatalı.');
  const value=profile(account);
  return includeCredential?{profile:value,passwordHash:account.passwordHash}:value;
}

async function signInGoogle(conn, input) {
  const email = requireEmail(input);
  const {sub, linkEmail = true} = input;
  if (typeof sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(sub)) fail(401, 'Google oturumu doğrulanamadı.');
  const selectBySubject = `SELECT ${profileColumns} FROM customer_accounts a WHERE a.google_sub=?`;
  return accountTransaction(conn,async()=>{
    let [account]=await conn.query(selectBySubject,[sub]);
    if(!account){
      try {
        await conn.query(`INSERT INTO customer_accounts (email,google_sub) VALUES (?,?)
          ON DUPLICATE KEY UPDATE google_sub=IF(? AND email=VALUES(email) AND google_sub IS NULL,VALUES(google_sub),google_sub)`,
        [email,sub,Number(linkEmail===true)]);
      }catch(error){
        if(error.errno!==1062)throw error;
        // A concurrent attempt can hit the subject constraint while linking an existing email.
      }
      [account]=await conn.query(selectBySubject+' FOR UPDATE',[sub]);
      if(!account)fail(409,'Bu e-posta ile Google oturumu açılamadı. Hallet hesabınıza e-posta ve parolanızla giriş yapın.');
    }
    if(!await lockActiveAccount(conn,'customer',account.id))fail(401,'Google oturumu açılamadı.');
    return profile(account);
  });
}

function sessionToken(req){return readCookieToken(req,sessionCookie);}

async function readCustomerSession(conn, req, {includeAvatar=false}={}) {
  const token = sessionToken(req);
  if (!token) return null;
  const [account] = await conn.query(`SELECT ${profileColumns}${includeAvatar?avatarColumn:''}
    FROM customer_sessions s JOIN customer_accounts a ON a.id=s.customer_id
    WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP(6) AND ${unbannedAccount('customer','a.id')}`, [sessionDigest(token)]);
  return account ? profile(account) : null;
}

async function setCustomerSession(conn, req, res, customerId, browser, {onlyIfMissing=false,allowUnavailable=false,onOpen,passwordHash}={}) {
  const token=await accountTransaction(conn, async () => {
    const current=browser?await requireBrowser(conn,browser,true):null;
    if(onlyIfMissing && await hasStoredCustomerSession(conn,current))return null;
    if(!await lockActiveAccount(conn,'customer',id(customerId),passwordHash)){
      if(allowUnavailable)return null;
      fail(401,'Müşteri oturumu açılamadı.');
    }
    const created=await storeCustomerSession(conn,req,customerId,browser,current);
    await onOpen?.();
    return created;
  });
  return token?writeCookie(req,res,sessionCookie,token,sessionLifetime):null;
}

async function hasStoredCustomerSession(conn,current){
  if(!current?.customerTokenHash)return false;
  const [existing]=await conn.query(`SELECT 1 FROM customer_sessions s WHERE token_hash=? AND expires_at>UTC_TIMESTAMP(6)
    AND ${unbannedAccount('customer','s.customer_id')}`,[current.customerTokenHash]);
  return Boolean(existing);
}

// The caller holds the customer and, when present, browser row locks.
async function storeCustomerSession(conn,req,customerId,browser,current){
  const token=randomBytes(32).toString('base64url');
  const tokenHash=sessionDigest(token);
  await deleteCustomerTokens(conn,sessionToken(req),current?.customerTokenHash);
  await conn.query('INSERT INTO customer_sessions (token_hash,customer_id,expires_at) VALUES (?,?,TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)))',
    [tokenHash,BigInt(id(customerId)),sessionLifetime]);
  if(browser)await conn.query('UPDATE browser_auth_sessions SET customer_token_hash=? WHERE id=?',[tokenHash,browser]);
  return token;
}

async function loginStaffWithPassword(conn,req,res,input,reconcilePlatformSession){
  const {member,slug}=await verifyStaffPassword(conn,input);
  const browser=await ensureBrowser(conn,req,res);
  const {session,customerToken}=await accountTransaction(conn,async()=>{
    const current=await requireBrowser(conn,browser,true);
    const memberships=await passwordMemberships(conn,member);
    const selected=memberships.find(entry=>entry.id===member.id);
    if(!selected)fail(401,'Oturum açılamadı.');
    const canManage=await canManageBusiness(conn,selected);
    if(input.panel==='owner' && !canManage)fail(403,'İşletme sahibi veya yetkili yönetici hesabınızla giriş yapın.');
    if(input.panel==='staff' && selected.role!=='staff')fail(403,'Bu panele personel hesabınızla giriş yapın.');
    await reconcilePlatformSession?.(conn,browser,member.user_id);
    const linked=await linkedCustomer(conn,selected.id,selected.business_id,true);
    for(const entry of memberships){
      if(entry.id!==selected.id && ['owner','staff'].includes(entry.role))await staffSession(conn,entry,browser,false);
    }
    const session=await staffSession(conn,selected,browser,canManage);
    const customerToken=linked && !await readCustomerSession(conn,req) && !await hasStoredCustomerSession(conn,current)
      ? await storeCustomerSession(conn,req,linked.id,browser,current):null;
    return {session,customerToken};
  });
  if(customerToken)writeCookie(req,res,sessionCookie,customerToken,sessionLifetime);
  return {...session,slug};
}

async function deleteCustomerTokens(conn,token,stored){
  const current=token?sessionDigest(token):null;
  if(current)await conn.query('DELETE FROM customer_sessions WHERE token_hash=?',[current]);
  if(stored && (!current || !stored.equals(current)))await conn.query('DELETE FROM customer_sessions WHERE token_hash=?',[stored]);
}
async function clearCustomerSession(conn,req,res){
  const token=sessionToken(req), browser=browserId(req);
  if(browser){
    await accountTransaction(conn,async()=>{
      const current=await readBrowser(conn,browser,true);
      await conn.query('DELETE FROM browser_auth_sessions WHERE id=?',[browser]);
      await deleteCustomerTokens(conn,token,current?.customerTokenHash);
    });
    clearBrowserCookie(req,res);
  }else await deleteCustomerTokens(conn,token);
  return writeCookie(req,res,sessionCookie,'',0);
}

function profileName(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f]/.test(value)) fail(400, 'Ad ve soyadı kontrol edin.');
  return value.trim() || null;
}

function profilePhone(value) {
  if (value === null || (typeof value === 'string' && !value.trim())) return null;
  if (typeof value !== 'string' || value.length > 80) fail(400, 'Geçerli bir telefon numarası girin.');
  // Match the normalization used by the booking form.
  let number = value.replace(/[\s().-]/g, '');
  if (number.startsWith('00')) number = '+' + number.slice(2);
  else if (/^0?[1-9]\d{9}$/.test(number)) number = '+90' + number.slice(-10);
  else if (/^90[1-9]\d{9}$/.test(number)) number = '+' + number;
  if (!/^\+[1-9]\d{6,14}$/.test(number)) fail(400, 'Geçerli bir telefon numarası girin.');
  return number;
}

async function saveCustomerProfile(conn, customerId, input, {beforeSave,includeAvatar=false} = {}) {
  const expected = ['firstName', 'lastName', 'phone'];
  if (!input || typeof input !== 'object' || Object.keys(input).length !== expected.length ||
      expected.some(key => !Object.hasOwn(input, key))) fail(400, 'Geçersiz hesap bilgisi.');
  const firstName = profileName(input.firstName);
  const lastName = profileName(input.lastName);
  if ([firstName, lastName].filter(Boolean).join(' ').length > 160) fail(400, 'Ad ve soyad en fazla 160 karakter olabilir.');
  const phone = profilePhone(input.phone);
  const key = BigInt(id(customerId));
  return accountTransaction(conn, async () => {
    if (beforeSave) {
      const [current] = await conn.query('SELECT phone_e164 phone FROM customer_accounts WHERE id=? FOR UPDATE', [key]);
      if (!current) fail(401, 'Geçerli müşteri oturumu gerekli.');
      await beforeSave(phone, current.phone);
    }
    await conn.query('UPDATE customer_accounts SET first_name=?,last_name=?,phone_e164=? WHERE id=?',
      [firstName, lastName, phone, key]);
    const [account] = await conn.query(`SELECT ${profileColumns}${includeAvatar?avatarColumn:''} FROM customer_accounts a WHERE a.id=?`, [key]);
    if (!account) fail(401, 'Geçerli müşteri oturumu gerekli.');
    return profile(account);
  });
}

module.exports = {accountTransaction,requestSignup, verifySignup, requestEmailCode, verifyEmailCode, loginCustomer, loginStaffWithPassword, signInGoogle, readCustomerSession,
  setCustomerSession, clearCustomerSession, saveCustomerProfile, normalizeCustomerEmail};
