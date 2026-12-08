const {createHash}=require('node:crypto');

const remoteError=(code,{definitive=false,retryAfter}={})=>Object.assign(new Error(code),{code,definitive,retryAfter});

function createTelegramBot({env=process.env,fetchImpl=globalThis.fetch}={}) {
  const token=env.HALLET_TELEGRAM_BOT_TOKEN?.trim()||'';
  const configured=/^\d{5,20}:[A-Za-z0-9_-]{20,128}$/.test(token);
  const identity=configured?createHash('sha256').update(token.split(':')[0]).digest('hex').slice(0,36):null;

  async function call(method,body,timeout=8000) {
    if(!configured)throw remoteError('telegram_missing_configuration',{definitive:true});
    let response, payload;
    try{
      response=await fetchImpl(`https://api.telegram.org/bot${token}/${method}`,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
        redirect:'error',signal:AbortSignal.timeout(timeout)
      });
      payload=await response.json();
    }catch{
      throw remoteError('telegram_provider_unavailable');
    }
    if(response.ok && payload?.ok===true && Object.hasOwn(payload,'result'))return payload.result;
    const status=Number(payload?.error_code??response.status);
    if(status===429){
      const delay=Number(payload?.parameters?.retry_after);
      throw remoteError('telegram_rate_limit',{definitive:true,retryAfter:Number.isSafeInteger(delay)&&delay>0?delay:60});
    }
    if(status===401 || status===404)throw remoteError('telegram_credentials_rejected',{definitive:true});
    if(status===403)throw remoteError('telegram_chat_unavailable',{definitive:true});
    if(status===409)throw remoteError('telegram_update_conflict',{definitive:true});
    if(status>=400 && status<500)throw remoteError('telegram_request_rejected',{definitive:true});
    throw remoteError('telegram_provider_unavailable');
  }

  function getUpdates({offset,timeout=1,limit=50}={}) {
    return call('getUpdates',{offset,timeout,limit,allowed_updates:['message']},Math.max(8000,timeout*1000+3000));
  }

  function sendMessage(chatId,text) {
    return call('sendMessage',{chat_id:String(chatId),text,link_preview_options:{is_disabled:true}});
  }

  return {configured,identity,getMe:()=>call('getMe',{}),getWebhookInfo:()=>call('getWebhookInfo',{}),getUpdates,sendMessage};
}

module.exports={createTelegramBot};
