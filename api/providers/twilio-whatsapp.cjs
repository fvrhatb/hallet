const e164 = /^\+[1-9]\d{6,14}$/;
const accountSidPattern = /^AC[\da-fA-F]{32}$/;
const contentSidPattern = /^HX[\da-fA-F]{32}$/;
const messageSidPattern = /^(?:SM|MM)[\da-fA-F]{32}$/;
const sandboxSender = 'whatsapp:+14155238886';

function templateValue(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function messageResult(data) {
  if (!messageSidPattern.test(data?.sid)) return { outcome: 'unknown', code: 'twilio_response' };
  const id = data.sid;
  if (['accepted', 'queued', 'sending', 'sent'].includes(data.status)) return { outcome: 'accepted', id };
  if (['delivered', 'read'].includes(data.status)) return { outcome: 'delivered', id };
  if (['failed', 'undelivered', 'canceled'].includes(data.status)) {
    const code = Number.isSafeInteger(data.error_code) ? `twilio_${data.error_code}` : `twilio_${data.status}`;
    return { outcome: 'failed', id, code };
  }
  return { outcome: 'unknown', id, code: 'twilio_status' };
}

function createTwilioWhatsApp(env, { fetchImpl = fetch } = {}) {
  const mode = env.TWILIO_WHATSAPP_MODE || 'production';
  const sandbox = mode === 'sandbox';
  const accountSid = env.TWILIO_ACCOUNT_SID;
  const token = env.TWILIO_AUTH_TOKEN;
  const from = env.TWILIO_WHATSAPP_FROM;
  const templates = sandbox ? { sandbox: env.TWILIO_WHATSAPP_SANDBOX_CONTENT_SID } : {
    confirmation: env.TWILIO_WHATSAPP_CONFIRMATION_CONTENT_SID,
    day_before: env.TWILIO_WHATSAPP_REMINDER_DAY_CONTENT_SID,
    hour_before: env.TWILIO_WHATSAPP_REMINDER_HOUR_CONTENT_SID
  };
  if (!['production', 'sandbox'].includes(mode) || !accountSidPattern.test(accountSid) || !token ||
    !from?.startsWith('whatsapp:') || !e164.test(from.slice('whatsapp:'.length)) || (!sandbox && from === sandboxSender) ||
    !Object.values(templates).every(sid => contentSidPattern.test(sid))) return undefined;
  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages`;
  const authorization = 'Basic ' + Buffer.from(accountSid + ':' + token).toString('base64');

  function request(url, options) {
    return fetchImpl(url, { ...options, redirect: 'error', headers: { authorization }, signal: AbortSignal.timeout(8000) });
  }

  async function send({ reminderKey, phone, start, timeZone, businessName, branchName, serviceName, staffName, validitySeconds }) {
    const contentSid = templates[sandbox ? 'sandbox' : reminderKey];
    if (!contentSidPattern.test(contentSid) || !e164.test(phone)) return { outcome: 'failed', code: 'twilio_invalid_appointment' };
    let variables;
    try {
      const date = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'long', timeZone }).format(start);
      const time = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(start);
      variables = sandbox ? [date, time] : [businessName, branchName, serviceName, `${date}, ${time}`, staffName || 'Salon ekibi'];
      variables = variables.map(templateValue);
    } catch {
      return { outcome: 'failed', code: 'twilio_invalid_appointment' };
    }
    const body = new URLSearchParams({
      To: `whatsapp:${phone}`, From: from, ContentSid: contentSid,
      ContentVariables: JSON.stringify(Object.fromEntries(variables.map((value, i) => [i + 1, value])))
    });
    if (!sandbox) body.set('ValidityPeriod', String(Math.min(validitySeconds, 36_000)));

    let response;
    try {
      response = await request(`${endpoint}.json`, { method: 'POST', body });
    } catch {
      return { outcome: 'unknown', code: 'twilio_transport' };
    }
    const data = await response.json().catch(() => null);
    const errorCode = data?.error_code ?? data?.code;
    const code = Number.isSafeInteger(errorCode) ? `twilio_${errorCode}` : `twilio_http_${response.status}`;
    if (response.status === 429) return { outcome: 'retry', code };
    if (!response.ok) {
      const rejected = response.status >= 400 && response.status < 500 && response.status !== 408;
      return { outcome: rejected ? 'failed' : 'unknown', code };
    }
    return messageResult(data);
  }

  async function status(id) {
    if (!messageSidPattern.test(id)) return { outcome: 'unknown', code: 'twilio_invalid_id' };
    try {
      const response = await request(`${endpoint}/${id}.json`, { method: 'GET' });
      if (!response.ok) return { outcome: 'unknown', code: `twilio_http_${response.status}` };
      const data = await response.json();
      return data?.sid === id ? messageResult(data) : { outcome: 'unknown', code: 'twilio_response' };
    } catch {
      return { outcome: 'unknown', code: 'twilio_transport' };
    }
  }

  return { key: 'twilio', requiresPilot: sandbox, send, status };
}

module.exports = { createTwilioWhatsApp };
