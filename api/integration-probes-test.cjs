const test=require('node:test');
const assert=require('node:assert/strict');
const {createIntegrationProbes}=require('./integration-probes.cjs');

const account='AC'+'1'.repeat(32);
const wrongAccount='AC'+'9'.repeat(32);
const verifyService='VA'+'2'.repeat(32);
const apiKey='SK'+'3'.repeat(32);
const content=['4','5','6'].map(digit=>'HX'+digit.repeat(32));
const accountUrl='https://api.twilio.com/2010-04-01/Accounts/'+account+'.json';
const approvalUrl=sid=>'https://content.twilio.com/v1/Content/'+sid+'/ApprovalRequests';
const googleDiscovery='https://accounts.google.com/.well-known/openid-configuration';
const whatsappEnv={
  TWILIO_ACCOUNT_SID:account,TWILIO_AUTH_TOKEN:'fake-token',
  TWILIO_WHATSAPP_FROM:'whatsapp:+905551123456',
  TWILIO_WHATSAPP_CONFIRMATION_CONTENT_SID:content[0],
  TWILIO_WHATSAPP_REMINDER_DAY_CONTENT_SID:content[1],
  TWILIO_WHATSAPP_REMINDER_HOUR_CONTENT_SID:content[2]
};

function validateRead(options){
  assert.equal(options.method,'GET');
  assert.equal(options.redirect,'error');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(options.body,undefined);
}

test('SMS fetches only the matching Twilio Verify service via existing API-key aliases',async()=>{
  const requests=[];
  let observedAccount=account;
  const probe=createIntegrationProbes({env:{
    TWILIO_ACCOUNT_SID:account,TWILIO_VERIFY_SERVICE_SID:verifyService,TWILIO_API_KEY:apiKey,TWILIO_API_SECRET:'fake-key-secret',
    TWILIO_AUTH_TOKEN:'should-not-use'
  },fetchImpl:async(url,options)=>{
    validateRead(options);
    assert.equal(options.headers.Authorization,'Basic '+Buffer.from(apiKey+':fake-key-secret').toString('base64'));
    requests.push(url);
    return Response.json({sid:verifyService,account_sid:observedAccount});
  }});
  assert.deepEqual(await probe('sms'),{status:'passed',code:'twilio_verify_service_ready'});
  assert.deepEqual(requests,['https://verify.twilio.com/v2/Services/'+verifyService]);
  observedAccount=wrongAccount;
  assert.deepEqual(await probe('sms'),{status:'failed',code:'provider_response_invalid'});
});

test('malformed identifiers are rejected before requests and provider failure details stay private',async()=>{
  const malformed=createIntegrationProbes({env:{
    TWILIO_ACCOUNT_SID:account,TWILIO_VERIFY_SERVICE_SID:'../../oops',TWILIO_AUTH_TOKEN:'fake-token'
  },fetchImpl:()=>assert.fail('A malformed service reached the network')});
  assert.deepEqual(await malformed('sms'),{status:'failed',code:'invalid_configuration'});
  assert.deepEqual(await malformed('google'),{status:'failed',code:'missing_configuration'});

  let providerStatus=403;
  const rejected=createIntegrationProbes({env:{
    TWILIO_ACCOUNT_SID:account,TWILIO_VERIFY_SERVICE_SID:verifyService,TWILIO_AUTH_TOKEN:'fake-token'
  },fetchImpl:async()=>Response.json({error:'fake-secret-or-message-body'},{status:providerStatus})});
  assert.deepEqual(await rejected('sms'),{status:'failed',code:'provider_auth_rejected'});
  providerStatus=429;
  assert.deepEqual(await rejected('sms'),{status:'failed',code:'provider_rate_limited'});
  providerStatus=404;
  assert.deepEqual(await rejected('sms'),{status:'failed',code:'provider_resource_not_found'});
});

test('WhatsApp production checks account and approval for each distinct template without sending',async()=>{
  const requests=[];
  let pending=false;
  const probe=createIntegrationProbes({env:whatsappEnv,fetchImpl:async(url,options)=>{
    validateRead(options);
    requests.push(url);
    if(url===accountUrl)return Response.json({sid:account,status:'active',auth_token:'private-provider-body'});
    const sid=url.split('/').at(-2);
    assert.ok(content.includes(sid));
    assert.equal(url,approvalUrl(sid));
    return Response.json({account_sid:account,sid,whatsapp:{status:pending&&sid===content[1]?'pending':'approved',rejection_reason:'private'}});
  }});
  assert.deepEqual(await probe('whatsapp'),{status:'passed',code:'twilio_whatsapp_templates_approved'});
  assert.deepEqual(requests,[accountUrl,...content.map(approvalUrl)]);
  pending=true;
  assert.deepEqual(await probe('whatsapp'),{status:'failed',code:'twilio_whatsapp_template_not_approved'});
});

test('WhatsApp sandbox tests account reachability only and rejects an inactive account',async()=>{
  let accountStatus='active';
  const probe=createIntegrationProbes({env:{
    ...whatsappEnv,TWILIO_WHATSAPP_MODE:'sandbox',TWILIO_WHATSAPP_FROM:'whatsapp:+14155238886',TWILIO_WHATSAPP_SANDBOX_CONTENT_SID:content[0]
  },fetchImpl:async(url,options)=>{
    validateRead(options);
    assert.equal(url,accountUrl);
    return Response.json({sid:account,status:accountStatus});
  }});
  assert.deepEqual(await probe('whatsapp'),{status:'limited',code:'twilio_whatsapp_sandbox_reachable'});
  accountStatus='suspended';
  assert.deepEqual(await probe('whatsapp'),{status:'failed',code:'twilio_account_inactive'});
});

test('Google discovery is allowlisted and cannot establish end-to-end OAuth',async()=>{
  let endpoint='https://oauth2.googleapis.com/token';
  let requests=0;
  const probe=createIntegrationProbes({
    google:{enabled:true,isAvailable:req=>req?.headers.host==='localhost:4387'},
    fetchImpl:async(url,options)=>{
      validateRead(options);
      requests++;
      assert.equal(url,googleDiscovery);
      assert.equal(options.headers.Authorization,undefined);
      return Response.json({issuer:'https://accounts.google.com',authorization_endpoint:'https://accounts.google.com/o/oauth2/v2/auth',
        token_endpoint:endpoint,jwks_uri:'https://www.googleapis.com/oauth2/v3/certs'});
    }
  });
  assert.deepEqual(await probe('google',{headers:{host:'unknown.example'}}),{status:'limited',code:'google_origin_unavailable'});
  assert.equal(requests,0);
  assert.deepEqual(await probe('google',{headers:{host:'localhost:4387'}}),{status:'limited',code:'google_discovery_reachable'});
  endpoint='https://untrusted.example/token';
  assert.deepEqual(await probe('google',{headers:{host:'localhost:4387'}}),{status:'failed',code:'provider_response_invalid'});
});

test('SMTP tests only existing transport authentication and sanitizes failures',async()=>{
  let verified=true;
  const probe=createIntegrationProbes({mailer:{
    ready:true,verify:async()=>{
      if(verified)return true;
      throw Object.assign(new Error('private mailbox and SMTP transcript'),{code:'EAUTH'});
    },
    sendCode:()=>assert.fail('SMTP check sent a code'),
    sendSupportReply:()=>assert.fail('SMTP check sent mail')
  }});
  assert.deepEqual(await probe('smtp'),{status:'passed',code:'smtp_connection_ready'});
  verified=false;
  assert.deepEqual(await probe('smtp'),{status:'failed',code:'smtp_auth_rejected'});
});

test('Timelimited outbound provider reads report transport failures without details',async()=>{
  let error=new DOMException('Sensitive timeout detail','TimeoutError');
  const probe=createIntegrationProbes({
    google:{enabled:true,isAvailable:()=>true},fetchImpl:async()=>{throw error;}
  });
  assert.deepEqual(await probe('google',{headers:{}}),{status:'failed',code:'provider_timeout'});
  error=new Error('private networking details');
  assert.deepEqual(await probe('google',{headers:{}}),{status:'failed',code:'provider_unavailable'});
});

test('Telegram probe authenticates the bot and checks for webhook conflicts without polling or sending',async()=>{
  const env={HALLET_TELEGRAM_BOT_TOKEN:'123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi'};
  const methods=[];
  let webhookUrl='';
  const probe=createIntegrationProbes({env,fetchImpl:async url=>{
    const endpoint=new URL(url);
    assert.equal(endpoint.origin,'https://api.telegram.org');
    const method=endpoint.pathname.split('/').at(-1);
    methods.push(method);
    if(method==='getMe')return Response.json({ok:true,result:{id:123456789,is_bot:true,first_name:'Hallet',username:'fixture_bot'}});
    if(method==='getWebhookInfo')return Response.json({ok:true,result:{url:webhookUrl,has_custom_certificate:false,pending_update_count:0}});
    assert.fail('Telegram probe attempted to fetch updates or send a message');
  }});
  assert.deepEqual(await probe('telegram'),{status:'passed',code:'telegram_polling_ready'});
  assert.deepEqual(methods,['getMe','getWebhookInfo']);
  webhookUrl='https://example.invalid/private-webhook';
  assert.deepEqual(await probe('telegram'),{status:'failed',code:'telegram_webhook_active'});
});
