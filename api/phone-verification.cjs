const {createHmac,randomBytes} = require('node:crypto');
const {id,transaction} = require('./common.cjs');
const {createTwilioVerify} = require('./providers/twilio-verify.cjs');

const codeTtl = 300;
const sendCooldown = 60;
const limitWindow = 900;
const operationLease = 30;
const sendLimit = 3;
const attemptLimit = 5;
const ms = seconds => seconds * 1000;
const validPhone = phone => typeof phone === 'string' && phone.length === 13 && /^\+905[0-9]{9}$/.test(phone);
const validChallenge = challenge => typeof challenge === 'string' && challenge.length === 43 && /^[A-Za-z0-9_-]{43}$/.test(challenge);

function reject(status,code,message,details) {
  throw Object.assign(new Error(message),{status,code,details});
}

function limited(milliseconds) {
  reject(429,'PHONE_VERIFICATION_LIMIT','Biraz sonra tekrar deneyin.',{
    retryAfterSeconds:Math.max(1,Math.ceil(milliseconds/1000))
  });
}

function expired() {
  reject(422,'PHONE_VERIFICATION_EXPIRED','Kodun süresi doldu. Yeni kod isteyin.');
}

function unavailable() {
  reject(503,'PHONE_VERIFICATION_UNAVAILABLE','SMS doğrulama şu anda kullanılamıyor. Biraz sonra tekrar deneyin.');
}

async function lockDestination(conn,phoneHash) {
  const [row] = await conn.query('SELECT * FROM phone_verification_destinations WHERE phone_hash=? FOR UPDATE',[phoneHash]);
  const [{now_utc:now}] = await conn.query('SELECT UTC_TIMESTAMP(6) AS now_utc');
  return {row,now:now.getTime()};
}

async function saveDestination(conn,phoneHash,row) {
  await conn.query(`UPDATE phone_verification_destinations SET scope_hash=?,challenge_hash=?,provider_ref=?,expires_at=?,
    scope_until=?,last_sent_at=?,window_start=?,send_count=?,attempt_count=?,operation_nonce=?,operation_until=? WHERE phone_hash=?`,[
    row.scope_hash ?? null,row.challenge_hash ?? null,row.provider_ref ?? null,row.expires_at ?? null,
    row.scope_until ?? null,row.last_sent_at ?? null,row.window_start,row.send_count,row.attempt_count,
    row.operation_nonce ?? null,row.operation_until ?? null,phoneHash
  ]);
}

function resetWindow(row,now) {
  if (!row.window_start || Number(row.window_start)+ms(limitWindow) <= now) {
    Object.assign(row,{window_start:new Date(now),send_count:0,attempt_count:0});
  }
}

function createPhoneVerification({env=process.env,provider,secret=env.HALLET_API_SECRET}={}) {
  const mode = (env.HALLET_PHONE_VERIFICATION_PROVIDER || 'off').trim();
  if (mode !== 'off' && mode !== 'twilio') throw new Error('HALLET_PHONE_VERIFICATION_PROVIDER off veya twilio olmalı.');
  const enabled = mode === 'twilio';
  const pilot = new Set();
  let scopeHold = 0;
  if (enabled) {
    if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new Error('HALLET_API_SECRET en az 32 bayt olmalı.');
    const config = (env.HALLET_PHONE_VERIFICATION_PILOT_PHONES || '').trim();
    for (const phone of config ? config.split(',').map(value => value.trim()) : []) {
      if (!validPhone(phone)) throw new Error('HALLET_PHONE_VERIFICATION_PILOT_PHONES yalnızca +905 ile başlayan cep telefonu numaraları içermeli.');
      pilot.add(phone);
    }
    provider ??= createTwilioVerify({env});
    scopeHold = Math.max(codeTtl,provider.maxCodeLifetimeSeconds ?? 600)+operationLease;
  }

  const required = phone => enabled && (!pilot.size || pilot.has(phone));
  const digest = (purpose,value) => createHmac('sha256',secret).update(`${purpose}:${value}`).digest();

  function validateDestination(phone,scope) {
    if (!validPhone(phone)) reject(422,'PHONE_VERIFICATION_INVALID_PHONE','+905 ile başlayan bir cep telefonu numarası girin.');
    if (!required(phone)) reject(404,'PHONE_VERIFICATION_DISABLED','SMS doğrulama bu telefon için açık değil.');
    if (typeof scope !== 'string' || !scope.length || scope.length>256) throw new Error('SMS doğrulama kapsamı geçersiz.');
    return {phoneHash:digest('phone',phone),scopeHash:digest('scope',scope)};
  }

  async function finishOperation(conn,phoneHash,nonce,update) {
    return transaction(conn,async () => {
      const {row,now} = await lockDestination(conn,phoneHash);
      if (!row?.operation_nonce?.equals(nonce) || row.operation_until <= now) return null;
      const result = await update(row,now);
      row.operation_nonce = row.operation_until = null;
      await saveDestination(conn,phoneHash,row);
      return result;
    });
  }

  async function begin(conn,{phone,scope,onDelivery}) {
    const {phoneHash,scopeHash} = validateDestination(phone,scope);
    const nonce = randomBytes(16);
    await transaction(conn,async () => {
      await conn.query(`INSERT INTO phone_verification_destinations (phone_hash) VALUES (?)
        ON DUPLICATE KEY UPDATE phone_hash=phone_hash`,[phoneHash]);
      const {row,now} = await lockDestination(conn,phoneHash);
      resetWindow(row,now);
      const windowWait = Number(row.window_start)+ms(limitWindow)-now;
      const scopeWait = row.scope_hash && !row.scope_hash.equals(scopeHash) ? Number(row.scope_until)-now : 0;
      const retryAfter = Math.max(Number(row.operation_until)-now,scopeWait,
        Number(row.last_sent_at)+ms(sendCooldown)-now,row.send_count >= sendLimit || row.attempt_count >= attemptLimit ? windowWait : 0);
      if (retryAfter > 0) limited(retryAfter);
      if (!row.scope_hash?.equals(scopeHash) || row.expires_at <= now) {
        row.challenge_hash = row.provider_ref = row.expires_at = null;
      }
      Object.assign(row,{scope_hash:scopeHash,scope_until:new Date(now+ms(scopeHold)),
        send_count:row.send_count+1,last_sent_at:new Date(now),operation_nonce:nonce,operation_until:new Date(now+ms(operationLease))});
      await saveDestination(conn,phoneHash,row);
    });

    let delivery;
    try { delivery = await provider.send({phone}); } catch { /* Delivery may still be pending at the provider. */ }
    const accepted=typeof delivery?.reference==='string' && /^[\x21-\x7e]{1,128}$/.test(delivery.reference);
    const challenge = randomBytes(32).toString('base64url');
    const expiresInSeconds = await finishOperation(conn,phoneHash,nonce,(row,now) => {
      if (!accepted) return null;
      const providerExpiry = Number.isFinite(delivery.expiresAt) ? delivery.expiresAt : Infinity;
      const expires = Math.min(now+ms(codeTtl),providerExpiry);
      if (expires <= now) return null;
      row.challenge_hash = digest('challenge',challenge);
      row.provider_ref = delivery.reference;
      row.expires_at = new Date(expires);
      return Math.ceil((expires-now)/1000);
    });
    if(onDelivery){
      const knownFailure=delivery?.status==='limited' || delivery?.status==='rejected';
      await onDelivery({status:accepted?'sent':knownFailure?'failed':'unknown',
        errorCode:accepted?null:delivery?.status==='limited'?'sms_rate_limited':
          delivery?.status==='rejected'?'sms_rejected':'sms_unconfirmed'});
    }
    if (delivery?.status === 'limited') limited(ms(sendCooldown));
    if (!expiresInSeconds) unavailable();
    return {challenge,expiresInSeconds,resendAfterSeconds:sendCooldown};
  }

  async function existingApproval(conn,challengeHash,phoneHash,scopeHash) {
    const [approval] = await conn.query(`SELECT 1 FROM phone_verification_approvals
      WHERE challenge_hash=? AND phone_hash=? AND scope_hash=? AND expires_at>UTC_TIMESTAMP(6)`,[challengeHash,phoneHash,scopeHash]);
    return Boolean(approval);
  }

  async function check(conn,{phone,scope,challenge,code}) {
    const {phoneHash,scopeHash} = validateDestination(phone,scope);
    if (!validChallenge(challenge)) expired();
    if (typeof code !== 'string' || code.length !== 6 || !/^[0-9]{6}$/.test(code)) {
      reject(422,'PHONE_VERIFICATION_INCORRECT_CODE','Altı haneli SMS kodunu girin.');
    }
    const challengeHash = digest('challenge',challenge);
    const nonce = randomBytes(16);
    const proof = {approved:true,challenge};
    const reference = await transaction(conn,async () => {
      const {row,now} = await lockDestination(conn,phoneHash);
      if (await existingApproval(conn,challengeHash,phoneHash,scopeHash)) return null;
      if (!row?.challenge_hash?.equals(challengeHash) || !row.scope_hash?.equals(scopeHash) || row.expires_at <= now || !row.provider_ref) expired();
      if (row.operation_until > now) limited(Number(row.operation_until)-now);
      resetWindow(row,now);
      if (row.attempt_count >= attemptLimit) limited(Number(row.window_start)+ms(limitWindow)-now);
      Object.assign(row,{attempt_count:row.attempt_count+1,operation_nonce:nonce,operation_until:new Date(now+ms(operationLease))});
      await saveDestination(conn,phoneHash,row);
      return row.provider_ref;
    });
    if (!reference) return proof;

    let outcome;
    try { outcome = await provider.check({phone,reference,code}); } catch { /* Never infer approval from an unavailable provider. */ }
    const status = await finishOperation(conn,phoneHash,nonce,async (row,now) => {
      if (row.expires_at <= now || outcome?.status === 'expired') {
        row.challenge_hash = row.provider_ref = row.expires_at = null;
        return 'expired';
      }
      if (outcome?.status === 'approved') {
        await conn.query(`INSERT INTO phone_verification_approvals (challenge_hash,phone_hash,scope_hash,expires_at)
          VALUES (?,?,?,?)`,[challengeHash,phoneHash,scopeHash,row.expires_at]);
        row.scope_hash = row.challenge_hash = row.provider_ref = row.expires_at = row.scope_until = null;
      }
      return outcome?.status;
    });
    if (status === 'approved') return proof;
    if (status === 'expired') expired();
    if (status === 'limited') limited(ms(sendCooldown));
    if (status === 'pending') reject(422,'PHONE_VERIFICATION_INCORRECT_CODE','SMS kodu hatalı.');
    unavailable();
  }

  async function requireApproved(conn,{phone,scope,challenge}) {
    if (!required(phone)) return;
    const {phoneHash,scopeHash} = validateDestination(phone,scope);
    if (!validChallenge(challenge) || !await existingApproval(conn,digest('challenge',challenge),phoneHash,scopeHash)) {
      reject(422,'PHONE_VERIFICATION_REQUIRED','Telefon numarasını SMS koduyla doğrulayın.');
    }
  }

  async function isVerifiedProfile(conn,accountId,phone) {
    if (!required(phone) || !validPhone(phone)) return false;
    const [verified] = await conn.query('SELECT 1 FROM customer_phone_verifications WHERE customer_id=? AND phone_hash=?',
      [id(accountId),digest('phone',phone)]);
    return Boolean(verified);
  }

  async function deleteProfileTrust(conn,sql,param) {
    try { await conn.query(sql,[param]); }
    catch (error) { if (enabled || error.code !== 'ER_NO_SUCH_TABLE') throw error; }
  }

  // The caller holds the account lock and writes the profile in the same transaction.
  async function rememberVerifiedProfile(conn,accountId,phone) {
    if (!enabled && (phone !== null || !secret)) return;
    const customerId = id(accountId);
    if (phone === null) {
      await deleteProfileTrust(conn,'DELETE FROM customer_phone_verifications WHERE customer_id=?',customerId);
    } else {
      validateDestination(phone,`profile:${customerId}`);
      const phoneHash = digest('phone',phone);
      await conn.query(`INSERT INTO customer_phone_verifications (customer_id,phone_hash) VALUES (?,?)
        ON DUPLICATE KEY UPDATE phone_hash=VALUES(phone_hash)`,[customerId,phoneHash]);
    }
    await deleteProfileTrust(conn,'DELETE FROM phone_verification_approvals WHERE scope_hash=?',digest('scope',`profile:${customerId}`));
  }

  return {enabled,required,begin,check,requireApproved,isVerifiedProfile,rememberVerifiedProfile};
}

module.exports = {createPhoneVerification};
