const verifyOrigin = 'https://verify.twilio.com/v2/Services/';
const mobile = /^\+905[0-9]{9}$/;
const serviceId = /^VA[0-9a-f]{32}$/i;
const accountId = /^AC[0-9a-f]{32}$/i;
const apiKeyId = /^SK[0-9a-f]{32}$/i;
const verificationId = /^VE[0-9a-f]{32}$/i;
const closedStatuses = new Set(['canceled','max_attempts_reached','deleted','failed','expired']);
const maxCodeLifetimeSeconds = 600;

function createTwilioVerify({env=process.env,fetchImpl=globalThis.fetch}={}) {
  const account = env.TWILIO_ACCOUNT_SID;
  const service = env.TWILIO_VERIFY_SERVICE_SID;
  const apiKey = env.TWILIO_API_KEY_SID || env.TWILIO_API_KEY;
  const apiSecret = env.TWILIO_API_KEY_SECRET || env.TWILIO_API_SECRET;
  if (!serviceId.test(service)) throw new Error('Geçerli TWILIO_VERIFY_SERVICE_SID gerekli.');
  if (account && !accountId.test(account)) throw new Error('Geçerli TWILIO_ACCOUNT_SID gerekli.');
  if (apiKey || apiSecret) {
    if (!apiKeyId.test(apiKey) || !apiSecret) throw new Error('TWILIO_API_KEY_SID ve TWILIO_API_KEY_SECRET gerekli.');
  } else if (!account || !env.TWILIO_AUTH_TOKEN) {
    throw new Error('TWILIO_ACCOUNT_SID ve TWILIO_AUTH_TOKEN gerekli.');
  }
  const auth = Buffer.from(`${apiKey || account}:${apiSecret || env.TWILIO_AUTH_TOKEN}`).toString('base64');

  async function request(path,fields) {
    const response = await fetchImpl(`${verifyOrigin}${service}/${path}`,{
      method:'POST',
      redirect:'error',
      headers:{Authorization:`Basic ${auth}`,'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams(fields),
      signal:AbortSignal.timeout(6000)
    });
    const data = await response.json().catch(() => null);
    return {response,data};
  }

  function matches(data,phone) {
    return typeof data?.sid === 'string' && verificationId.test(data.sid) && data.service_sid === service &&
      typeof data.account_sid === 'string' && accountId.test(data.account_sid) && (!account || data.account_sid === account) &&
      data.to === phone && data.channel === 'sms';
  }

  async function send({phone}) {
    if (typeof phone !== 'string' || phone.length !== 13 || !mobile.test(phone)) throw new Error('Geçersiz SMS hedefi.');
    const {response,data} = await request('Verifications',{To:phone,Channel:'sms'});
    if (response.status === 429) return {status:'limited'};
    if ([400,401,403,404,422].includes(response.status)) return {status:'rejected'};
    if (!response.ok || !matches(data,phone) || data.status !== 'pending') throw new Error('SMS başlatılamadı.');
    const created = Date.parse(data.date_created);
    return Number.isFinite(created)
      ? {reference:data.sid,expiresAt:created+maxCodeLifetimeSeconds*1000}
      : {reference:data.sid};
  }

  async function check({phone,reference,code}) {
    if (typeof phone !== 'string' || phone.length !== 13 || !mobile.test(phone) || !verificationId.test(reference) ||
      typeof code !== 'string' || code.length !== 6 || !/^[0-9]{6}$/.test(code)) throw new Error('Geçersiz SMS doğrulama bilgisi.');
    const {response,data} = await request('VerificationCheck',{To:phone,Code:code});
    if (response.status === 404 || data?.code === 60202) return {status:'expired'};
    if (response.status === 429) return {status:'limited'};
    if (!response.ok || !matches(data,phone) || data.sid !== reference) throw new Error('SMS doğrulanamadı.');
    if (data.status === 'approved' || data.status === 'pending') return {status:data.status};
    if (closedStatuses.has(data.status)) return {status:'expired'};
    throw new Error('Beklenmeyen SMS doğrulama durumu.');
  }

  return {send,check,maxCodeLifetimeSeconds};
}

module.exports = {createTwilioVerify};
