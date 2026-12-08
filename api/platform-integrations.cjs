const {fail,transaction}=require('./common.cjs');
const {createPhoneVerification}=require('./phone-verification.cjs');
const {createAppointmentNotifications}=require('./appointment-notifications.cjs');
const {createVerificationMailer}=require('./mailer.cjs');
const {createTelegramBot}=require('./telegram-provider.cjs');
const {recordIntegrationAudit}=require('./platform-audit-settings.cjs');
const {changesOf}=require('./platform-audit-diffs.cjs');

const keys=['sms','whatsapp','smtp','google','telegram'];
const platformTable='platform_integration_settings';
const telegramTable='telegram_platform_integration';
const tableFor=key=>key==='telegram'?telegramTable:platformTable;
const loopback=['localhost','127.0.0.1','::1','[::1]'];
const flags=['off','twilio'];
const stateLabel={requestedEnabled:'Entegrasyon durumu'};
const testLabels={status:'Bağlantı testi sonucu',at:'Son bağlantı testi'};
const testStatusLabels={passed:'Başarılı',limited:'Sınırlı doğrulama',failed:'Başarısız'};
const testTime=new Intl.DateTimeFormat('tr-TR',{timeZone:'Europe/Istanbul',year:'numeric',month:'short',day:'numeric',
  hour:'2-digit',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3});
const stateValues=enabled=>({requestedEnabled:enabled?'Açık':'Kapalı'});
const testValues=test=>({status:testStatusLabels[test?.status]??null,at:test?.at?testTime.format(test.at):null});
const configuredProfile=(configured,defaultEnabled,hasSettings,mode=null)=>({
  configured:Boolean(configured),defaultEnabled:Boolean(defaultEnabled),
  configurationReason:configured?null:hasSettings?'invalid_configuration':'missing_configuration',mode
});

function integrationScope(env=process.env) {
  if(env.HALLET_INTEGRATION_SCOPE){
    if(!/^[a-z0-9][a-z0-9-]{0,31}$/.test(env.HALLET_INTEGRATION_SCOPE))throw new Error('Geçersiz HALLET_INTEGRATION_SCOPE.');
    return env.HALLET_INTEGRATION_SCOPE;
  }
  if(loopback.includes(env.HALLET_BIND_HOST))return 'local';
  try {
    const redirect=new URL(env.GOOGLE_REDIRECT_URI);
    if(redirect.protocol==='http:'&&loopback.includes(redirect.hostname))return 'local';
  } catch { /* An OAuth redirect is optional. */ }
  return 'production';
}

function createIntegrationProviders({env=process.env,secret,google,phoneVerification,notifications,mailer}={}) {
  const smsMode=(env.HALLET_PHONE_VERIFICATION_PROVIDER||'off').trim();
  const whatsappMode=env.HALLET_WHATSAPP_PROVIDER||'off';
  const verifyAuth=Boolean((env.TWILIO_ACCOUNT_SID&&env.TWILIO_AUTH_TOKEN) ||
    ((env.TWILIO_API_KEY_SID||env.TWILIO_API_KEY)&&(env.TWILIO_API_KEY_SECRET||env.TWILIO_API_SECRET)));
  const hasSms=Boolean(verifyAuth&&env.TWILIO_VERIFY_SERVICE_SID);
  const senderMode=env.TWILIO_WHATSAPP_MODE||'production';
  const templates=senderMode==='sandbox'?[env.TWILIO_WHATSAPP_SANDBOX_CONTENT_SID]:
    [env.TWILIO_WHATSAPP_CONFIRMATION_CONTENT_SID,env.TWILIO_WHATSAPP_REMINDER_DAY_CONTENT_SID,env.TWILIO_WHATSAPP_REMINDER_HOUR_CONTENT_SID];
  const hasWhatsApp=Boolean(env.TWILIO_AUTH_TOKEN&&env.TWILIO_ACCOUNT_SID&&env.TWILIO_WHATSAPP_FROM&&templates.every(Boolean));
  let sms=phoneVerification;
  if(!sms&&hasSms&&flags.includes(smsMode)){
    try {sms=createPhoneVerification({env:{...env,HALLET_PHONE_VERIFICATION_PROVIDER:'twilio'},secret});}
    catch { /* Publish readiness without exposing configuration or stopping unrelated features. */ }
  }
  const whatsapp=notifications??(hasWhatsApp&&flags.includes(whatsappMode)
    ?createAppointmentNotifications({env:{...env,HALLET_WHATSAPP_PROVIDER:'twilio'},environmentScope:integrationScope(env)}):undefined);
  const smtp=mailer??createVerificationMailer(env);
  const telegram=createTelegramBot({env});
  const profiles={
    sms:configuredProfile(sms?.enabled,phoneVerification?.enabled??smsMode==='twilio',hasSms),
    whatsapp:configuredProfile(whatsapp?.enabled,notifications?.enabled??whatsappMode==='twilio',hasWhatsApp,
      hasWhatsApp&&['sandbox','production'].includes(senderMode)?senderMode:null),
    smtp:configuredProfile(smtp.ready,smtp.ready,Boolean(env.SMTP_HOST&&env.SMTP_USER&&env.SMTP_PASS)),
    google:configuredProfile(google?.enabled,google?.enabled,Boolean(env.GOOGLE_CLIENT_ID&&env.GOOGLE_CLIENT_SECRET&&env.GOOGLE_REDIRECT_URI)),
    telegram:configuredProfile(telegram.configured,false,Boolean(env.HALLET_TELEGRAM_BOT_TOKEN?.trim()),'polling')
  };
  return {profiles,sms,whatsapp,smtp,google,telegram};
}

function createIntegrationControl({profiles,probe,scope=integrationScope(),googleRequired=false}) {
  function dto(key,row={},lockGoogle=false){
    const profile=profiles[key];
    const requestedEnabled=row.requestedEnabled==null?profile.defaultEnabled:Boolean(Number(row.requestedEnabled));
    const canDisable=key!=='google'||!lockGoogle;
    const enabled=profile.configured&&(requestedEnabled||!canDisable);
    const lastTest=row.testStatus?{status:row.testStatus,code:row.testCode,at:row.testedAt,by:row.testedBy}:null;
    const record={key,configured:profile.configured,enabled,requestedEnabled,canEnable:profile.configured,canDisable,
      configurationReason:profile.configurationReason??null,mode:profile.mode??null,lastTest,
      changedAt:row.changedAt??null,changedBy:row.changedBy??null};
    if(key==='telegram'){
      record.lastWorkerAt=row.lastWorkerAt??null;
      record.lastWorkerStatus=row.lastWorkerStatus??null;
    }
    return record;
  }

  async function getRows(conn,selected,current=false){
    async function readRows(table,ids,extraColumns=''){
      if(!ids.length)return [];
      return conn.query(`SELECT integration_key \`key\`,requested_enabled requestedEnabled,changed_at_utc changedAt,
        changed_by changedBy,test_status testStatus,test_code testCode,tested_at_utc testedAt,tested_by testedBy${extraColumns}
        FROM ${table} WHERE environment_scope=? AND integration_key IN (${ids.map(()=>'?').join(',')})${current?' LOCK IN SHARE MODE':''}`,[scope,...ids]);
    }
    const rows=await readRows(platformTable,selected.filter(key=>key!=='telegram'));
    if(selected.includes('telegram'))rows.push(...await readRows(telegramTable,['telegram'],
      ',last_worker_at_utc lastWorkerAt,last_worker_status lastWorkerStatus'));
    return new Map(rows.map(row=>[row.key,row]));
  }

  function requireKey(key){
    if(!keys.includes(key))fail(404,'Entegrasyon bulunamadı.');
  }

  async function requiresGoogle(conn,selected){
    if(!selected.includes('google'))return false;
    if(typeof googleRequired!=='function')return googleRequired;
    return conn && profiles.google.configured?Boolean(await googleRequired(conn)):false;
  }

  async function read(conn,key){
    return dto(key,(await getRows(conn,[key])).get(key),await requiresGoogle(conn,[key]));
  }

  async function lockSetting(conn,key){
    await conn.query(`INSERT INTO ${tableFor(key)} (environment_scope,integration_key)
      VALUES (?,?) ON DUPLICATE KEY UPDATE integration_key=VALUES(integration_key)`,[scope,key]);
  }

  async function list(conn){
    const rows=await getRows(conn,keys);
    const lockGoogle=await requiresGoogle(conn,keys);
    return keys.map(key=>dto(key,rows.get(key),lockGoogle));
  }

  async function runtime(conn,selected,{current=false}={}){
    const rows=await getRows(conn,selected.filter(key=>profiles[key].configured),current);
    const lockGoogle=await requiresGoogle(conn,selected);
    return Object.fromEntries(selected.map(key=>[key,dto(key,rows.get(key),lockGoogle).enabled]));
  }

  async function change(conn,key,enabled,actor){
    requireKey(key);
    if(typeof enabled!=='boolean')fail(400,'Açık veya kapalı durumu gerekli.');
    if(enabled&&!profiles[key].configured)fail(409,'Bu entegrasyonun sunucu yapılandırmasını tamamlayın.');
    if(!enabled&&await requiresGoogle(conn,[key]))fail(409,'Google girişini kapatmadan önce yönetim panelinde parola girişini yapılandırın.');
    return transaction(conn,async()=>{
      await lockSetting(conn,key);
      const previous=await read(conn,key);
      if(previous.requestedEnabled===enabled)return previous;
      if(key!=='telegram'&&previous.changedAt)await recordIntegrationAudit(conn,{scope,key,kind:'change',legacy:true});
      await conn.query(`UPDATE ${tableFor(key)} SET requested_enabled=?,changed_by=?,changed_at_utc=UTC_TIMESTAMP(6)
        WHERE environment_scope=? AND integration_key=?`,[Number(enabled),actor,scope,key]);
      const changes=changesOf(stateValues(previous.requestedEnabled),stateValues(enabled),stateLabel);
      await recordIntegrationAudit(conn,{scope,key,kind:'change',changes});
      return read(conn,key);
    });
  }

  async function test(conn,key,actor,req){
    requireKey(key);
    if(!profiles[key].configured)fail(409,'Bağlantıyı sınamadan önce sunucu yapılandırmasını tamamlayın.');
    let result;
    try {result=await probe(key,req);} catch {result=null;}
    const valid=['passed','failed','limited'].includes(result?.status)&&typeof result?.code==='string'&&/^[a-z0-9_]{1,64}$/.test(result.code);
    const {status,code}=valid?result:{status:'failed',code:'provider_unavailable'};
    return transaction(conn,async()=>{
      await lockSetting(conn,key);
      const previous=await read(conn,key);
      if(key!=='telegram'&&previous.lastTest?.at)await recordIntegrationAudit(conn,{scope,key,kind:'test',legacy:true});
      await conn.query(`UPDATE ${tableFor(key)} SET test_status=?,test_code=?,tested_by=?,tested_at_utc=UTC_TIMESTAMP(6)
        WHERE environment_scope=? AND integration_key=?`,[status,code,actor,scope,key]);
      const updated=await read(conn,key);
      const changes=changesOf(testValues(previous.lastTest),testValues(updated.lastTest),testLabels);
      await recordIntegrationAudit(conn,{scope,key,kind:'test',changes});
      return updated;
    });
  }

  return {list,runtime,change,test};
}

module.exports={createIntegrationProviders,createIntegrationControl,integrationScope};
