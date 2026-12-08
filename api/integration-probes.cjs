const {createTelegramBot}=require('./telegram-provider.cjs');

const accountSid=/^AC[a-f0-9]{32}$/i;
const serviceSid=/^VA[a-f0-9]{32}$/i;
const apiKeySid=/^SK[a-f0-9]{32}$/i;
const contentSid=/^HX[a-f0-9]{32}$/i;
const whatsappAddress=/^whatsapp:\+[1-9]\d{6,14}$/;
const sandboxAddress='whatsapp:+14155238886';
const httpDeadlineMs=7000;
const smtpDeadlineMs=12000;
const googleIssuer='https://accounts.google.com';
const googleEndpoints={
  issuer:googleIssuer,
  authorization_endpoint:googleIssuer+'/o/oauth2/v2/auth',
  token_endpoint:'https://oauth2.googleapis.com/token',
  jwks_uri:'https://www.googleapis.com/oauth2/v3/certs'
};

const present=value=>typeof value==='string'&&value.length>0;
const matches=(pattern,value)=>present(value)&&pattern.test(value);
const equalSid=(actual,expected)=>present(actual)&&actual.toLowerCase()===expected.toLowerCase();
const basic=(sid,secret)=>'Basic '+Buffer.from(sid+':'+secret).toString('base64');
const passed=code=>({status:'passed',code});
const failed=code=>({status:'failed',code});
const limited=code=>({status:'limited',code});
const telegramFailures={
  telegram_credentials_rejected:'provider_auth_rejected',
  telegram_chat_unavailable:'provider_auth_rejected',
  telegram_rate_limit:'provider_rate_limited',
  telegram_request_rejected:'provider_request_failed'
};

function responseFailure(status){
  if(status===401||status===403)return 'provider_auth_rejected';
  if(status===404)return 'provider_resource_not_found';
  if(status===408||status===504)return 'provider_timeout';
  if(status===429)return 'provider_rate_limited';
  return status>=500?'provider_unavailable':'provider_request_failed';
}

async function readResource(fetchImpl,url,signal,authorization){
  const headers={Accept:'application/json'};
  if(authorization)headers.Authorization=authorization;
  try{
    const response=await fetchImpl(url,{method:'GET',redirect:'error',headers,signal});
    if(!response.ok){
      await response.body?.cancel().catch(()=>{});
      return {issue:responseFailure(response.status)};
    }
    const data=await response.json().catch(error=>{
      if(signal.aborted||error?.name==='AbortError')throw error;
      return null;
    });
    return data&&typeof data==='object'&&!Array.isArray(data)?{data}:{issue:'provider_response_invalid'};
  }catch(error){
    const timeout=signal.aborted||error?.name==='AbortError'||error?.name==='TimeoutError';
    return {issue:timeout?'provider_timeout':'provider_unavailable'};
  }
}

async function verifySmtp(mailer){
  if(!mailer?.ready||typeof mailer.verify!=='function')return failed('missing_configuration');
  let timer;
  try{
    const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(failed('provider_timeout')),smtpDeadlineMs);});
    const verify=async()=>{
      const connected=await mailer.verify();
      return connected===true?passed('smtp_connection_ready'):failed('smtp_connection_failed');
    };
    return await Promise.race([verify(),deadline]);
  }catch(error){
    if(error?.code==='EAUTH'||[534,535,538].includes(error?.responseCode))return failed('smtp_auth_rejected');
    return failed(error?.code==='ETIMEDOUT'?'provider_timeout':'smtp_connection_failed');
  }finally{
    clearTimeout(timer);
  }
}

function createIntegrationProbes({env=process.env,mailer,google,fetchImpl=globalThis.fetch}={}){
  const bot=createTelegramBot({env,fetchImpl});

  async function sms(signal){
    const account=env.TWILIO_ACCOUNT_SID;
    const service=env.TWILIO_VERIFY_SERVICE_SID;
    const apiKey=env.TWILIO_API_KEY_SID||env.TWILIO_API_KEY;
    const apiSecret=env.TWILIO_API_KEY_SECRET||env.TWILIO_API_SECRET;
    const usesKey=Boolean(apiKey||apiSecret);
    const authId=usesKey?apiKey:account;
    const secret=usesKey?apiSecret:env.TWILIO_AUTH_TOKEN;
    if(!present(service)||!present(authId)||!present(secret))return failed('missing_configuration');
    if(!matches(serviceSid,service)||!matches(usesKey?apiKeySid:accountSid,authId)||
        (account&&!matches(accountSid,account)))return failed('invalid_configuration');
    const {data,issue}=await readResource(fetchImpl,'https://verify.twilio.com/v2/Services/'+service,signal,basic(authId,secret));
    if(issue)return failed(issue);
    if(!equalSid(data.sid,service)||!matches(accountSid,data.account_sid)||(account&&!equalSid(data.account_sid,account))){
      return failed('provider_response_invalid');
    }
    return passed('twilio_verify_service_ready');
  }

  async function whatsapp(signal){
    const mode=env.TWILIO_WHATSAPP_MODE||'production';
    const account=env.TWILIO_ACCOUNT_SID;
    const secret=env.TWILIO_AUTH_TOKEN;
    const sender=env.TWILIO_WHATSAPP_FROM;
    const sandbox=mode==='sandbox';
    const templates=sandbox?[env.TWILIO_WHATSAPP_SANDBOX_CONTENT_SID]:[
      env.TWILIO_WHATSAPP_CONFIRMATION_CONTENT_SID,env.TWILIO_WHATSAPP_REMINDER_DAY_CONTENT_SID,
      env.TWILIO_WHATSAPP_REMINDER_HOUR_CONTENT_SID
    ];
    if(![account,secret,sender,...templates].every(present))return failed('missing_configuration');
    if(!['production','sandbox'].includes(mode)||!matches(accountSid,account)||!matches(whatsappAddress,sender)||
        (!sandbox&&sender===sandboxAddress)||!templates.every(template=>matches(contentSid,template))){
      return failed('invalid_configuration');
    }
    const authorization=basic(account,secret);
    const {data,issue}=await readResource(fetchImpl,'https://api.twilio.com/2010-04-01/Accounts/'+account+'.json',signal,authorization);
    if(issue)return failed(issue);
    if(!equalSid(data.sid,account))return failed('provider_response_invalid');
    if(['closed','suspended'].includes(data.status))return failed('twilio_account_inactive');
    if(data.status!=='active')return failed('provider_response_invalid');
    if(sandbox)return limited('twilio_whatsapp_sandbox_reachable');
    const approvalIssues=await Promise.all([...new Set(templates)].map(async template=>{
      const url='https://content.twilio.com/v1/Content/'+template+'/ApprovalRequests';
      const {data:approval,issue:approvalIssue}=await readResource(fetchImpl,url,signal,authorization);
      if(approvalIssue)return approvalIssue;
      if(!equalSid(approval.sid,template)||!equalSid(approval.account_sid,account))return 'provider_response_invalid';
      if(approval.whatsapp?.status!=='approved')return 'twilio_whatsapp_template_not_approved';
      return null;
    }));
    const failedApproval=approvalIssues.find(Boolean);
    return failedApproval?failed(failedApproval):passed('twilio_whatsapp_templates_approved');
  }

  async function googleDiscovery(signal,req){
    if(!google?.enabled||typeof google.isAvailable!=='function')return failed('missing_configuration');
    if(!google.isAvailable(req))return limited('google_origin_unavailable');
    const {data,issue}=await readResource(fetchImpl,googleIssuer+'/.well-known/openid-configuration',signal);
    if(issue)return failed(issue);
    if(!Object.entries(googleEndpoints).every(([field,expected])=>data[field]===expected)){
      return failed('provider_response_invalid');
    }
    return limited('google_discovery_reachable');
  }

  async function telegram(){
    if(!bot.configured)return failed(env.HALLET_TELEGRAM_BOT_TOKEN?.trim()?'invalid_configuration':'missing_configuration');
    try{
      const user=await bot.getMe();
      if(!Number.isSafeInteger(user?.id)||user.id<=0||user.is_bot!==true)return failed('provider_response_invalid');
      const webhook=await bot.getWebhookInfo();
      if(typeof webhook?.url!=='string')return failed('provider_response_invalid');
      return webhook.url?failed('telegram_webhook_active'):passed('telegram_polling_ready');
    }catch(error){
      return failed(Object.hasOwn(telegramFailures,error?.code)?telegramFailures[error.code]:'provider_unavailable');
    }
  }

  return async function probeIntegration(key,req){
    if(key==='smtp')return verifySmtp(mailer);
    if(key==='telegram')return telegram();
    const signal=AbortSignal.timeout(httpDeadlineMs);
    if(key==='sms')return sms(signal);
    if(key==='whatsapp')return whatsapp(signal);
    if(key==='google')return googleDiscovery(signal,req);
    return failed('invalid_configuration');
  };
}

module.exports={createIntegrationProbes};
