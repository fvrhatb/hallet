const {createHash,randomBytes}=require('node:crypto');
const {fail,transaction}=require('./common.cjs');
const {unbannedAccount}=require('./account-bans.cjs');
const {fullAdminGrant}=require('./admin-grants.cjs');

const eventBits={newBooking:1,hourReminder:2,opening:4,closing:8};
const defaultMask=15;
const linkMinutes=10;
const digest=value=>createHash('sha256').update(value).digest();
const options=mask=>Object.fromEntries(Object.entries(eventBits).map(([key,bit])=>[key,Boolean(mask&bit)]));

function eventMask(events) {
  if(!events || Array.isArray(events) || typeof events!=='object' || Object.keys(events).length!==Object.keys(eventBits).length ||
    Object.keys(eventBits).some(key=>!Object.hasOwn(events,key)||typeof events[key]!=='boolean'))fail(400,'Telegram mesaj türlerini seçin.');
  return Object.entries(eventBits).reduce((mask,[key,bit])=>mask+(events[key]?bit:0),0);
}

async function readTelegramPlatform(conn,scope) {
  const [row]=await conn.query('SELECT event_mask FROM telegram_platform_preferences WHERE environment_scope=?',[scope]);
  return {events:options(row?.event_mask??defaultMask)};
}

async function saveTelegramPlatform(conn,scope,{events}) {
  const mask=eventMask(events);
  await conn.query(`INSERT INTO telegram_platform_preferences (environment_scope,event_mask) VALUES (?,?)
    ON DUPLICATE KEY UPDATE event_mask=VALUES(event_mask)`,[scope,mask]);
  return {events:options(mask)};
}

async function readTelegramMember(conn,scope,member,available,audience) {
  const [settings]=await conn.query(`SELECT b.enabled,b.event_mask,(l.membership_id IS NOT NULL) linked
    FROM businesses a LEFT JOIN telegram_business_preferences b ON b.business_id=a.id AND b.environment_scope=?
    LEFT JOIN telegram_link_audiences l ON l.business_id=a.id AND l.membership_id=? AND l.environment_scope=? AND l.audience=? WHERE a.id=?`,
    [scope,member.id,scope,audience,member.business_id]);
  const platform=await readTelegramPlatform(conn,scope);
  return {available:Boolean(available),enabled:Number(settings?.enabled)===1,linked:Number(settings?.linked)===1,
    events:options(settings?.event_mask??defaultMask),platformEvents:platform.events};
}

async function saveTelegramBusiness(conn,scope,member,{events,enabled}) {
  if(typeof enabled!=='boolean')fail(400,'İşletme için Telegram durumunu seçin.');
  const active=Number(enabled),mask=eventMask(events);
  await conn.query(`INSERT INTO telegram_business_preferences (environment_scope,business_id,enabled,event_mask,enabled_at_utc)
    VALUES (?,?,?,?,IF(?=1,UTC_TIMESTAMP(6),NULL)) ON DUPLICATE KEY UPDATE
    enabled_at_utc=CASE WHEN VALUES(enabled)=0 THEN NULL WHEN enabled=0 OR enabled_at_utc IS NULL
      THEN UTC_TIMESTAMP(6) ELSE enabled_at_utc END, enabled=VALUES(enabled),event_mask=VALUES(event_mask)`,
    [scope,member.business_id,active,mask,active]);
}

async function beginTelegramLink(conn,scope,member,bot,available,audience) {
  const {enabled}=await readTelegramMember(conn,scope,member,available,audience);
  if(!available || !enabled)fail(409,'Telegram bağlantısı için platform ve işletme entegrasyonu açık olmalı.');
  let profile;
  try{profile=await bot.getMe();}catch{fail(503,'Telegram botuna ulaşılamadı. Tekrar deneyin.');}
  if(profile?.is_bot!==true || typeof profile.username!=='string' || !/^[a-zA-Z0-9_]{3,64}$/.test(profile.username))fail(503,'Telegram botu doğrulanamadı.');
  const token=(audience==='owner'?'O':'S')+randomBytes(31).toString('base64url');
  const expiresAt=new Date(Date.now()+linkMinutes*60_000);
  await conn.query(`INSERT INTO telegram_challenges (environment_scope,business_id,membership_id,token_hash,expires_at_utc)
    VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE token_hash=VALUES(token_hash),expires_at_utc=VALUES(expires_at_utc)`,
    [scope,member.business_id,member.id,digest(token),expiresAt]);
  return {link:'https://t.me/'+profile.username+'?start='+token,expiresAt};
}

async function unlinkTelegram(conn,scope,member,audience) {
  const key=[scope,member.business_id,member.id];
  // Take the challenge lock first, matching a concurrent pairing request.
  await conn.query('DELETE FROM telegram_challenges WHERE environment_scope=? AND business_id=? AND membership_id=?',key);
  await conn.query(`DELETE l FROM telegram_links l JOIN telegram_link_audiences a USING(environment_scope,business_id,membership_id)
    WHERE l.environment_scope=? AND l.business_id=? AND l.membership_id=? AND a.audience=?`,[...key,audience]);
}

async function acceptTelegramLink(conn,scope,encoded,chatId,isEnabled) {
  const audience=encoded[0]==='O'?'owner':'staff';
  return transaction(conn,async()=>{
    const [row]=await conn.query(`SELECT c.business_id,c.membership_id FROM telegram_challenges c
      JOIN telegram_business_preferences p ON p.environment_scope=c.environment_scope AND p.business_id=c.business_id
      JOIN memberships m ON m.business_id=c.business_id AND m.id=c.membership_id
      JOIN businesses b ON b.id=c.business_id
      LEFT JOIN business_admin_grants g ON g.business_id=m.business_id AND g.membership_id=m.id
      WHERE c.environment_scope=? AND c.token_hash=? AND c.expires_at_utc>UTC_TIMESTAMP(6)
        AND p.enabled AND m.is_active AND b.is_active AND ${audience==='staff'?"m.role='staff'":`(m.role='owner' OR (m.role='staff' AND g.membership_id IS NOT NULL AND ${fullAdminGrant}))`}
        AND ${unbannedAccount('staff','m.user_id')} FOR UPDATE`,[scope,digest(encoded)]);
    if(!row || !await isEnabled())return false;
    const key=[scope,row.business_id,row.membership_id];
    await conn.query(`INSERT INTO telegram_links (environment_scope,business_id,membership_id,chat_id)
      VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE chat_id=VALUES(chat_id),linked_at_utc=UTC_TIMESTAMP(6)`,[...key,chatId]);
    await conn.query(`INSERT INTO telegram_link_audiences (environment_scope,business_id,membership_id,audience)
      VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE audience=VALUES(audience)`,[...key,audience]);
    await conn.query('DELETE FROM telegram_challenges WHERE environment_scope=? AND business_id=? AND membership_id=?',key);
    return true;
  });
}

function privateCommand(update) {
  const message=update?.message;
  if(message?.chat?.type!=='private' || !Number.isSafeInteger(message.chat.id) || message.chat.id<=0 ||
    message.from?.id!==message.chat.id || message.from.is_bot || typeof message.text!=='string')return {};
  const start=/^\/start(?:@[\w]+)? ([OS][A-Za-z0-9_-]{42})$/.exec(message.text.trim());
  return {chatId:String(message.chat.id),token:start?.[1],stop:/^\/stop(?:@[\w]+)?$/.test(message.text.trim())};
}

async function runTelegramPolling(conn,{bot,environmentScope,isEnabled}) {
  if(!bot.configured || !await isEnabled())return 0;
  const lock='hallet.telegram.'+bot.identity;
  const [lease]=await conn.query('SELECT GET_LOCK(?,0) acquired',[lock]);
  if(Number(lease.acquired)!==1)return 0;
  let linked=0,maxId;
  try{
    const updates=await bot.getUpdates({timeout:1,limit:50});
    if(!Array.isArray(updates))throw Error('telegram_invalid_updates');
    for(const update of updates.filter(item=>Number.isSafeInteger(item?.update_id)&&item.update_id>=0).sort((a,b)=>a.update_id-b.update_id)){
      if(!await isEnabled())break;
      const {chatId,token,stop}=privateCommand(update);
      if(token && await acceptTelegramLink(conn,environmentScope,token,chatId,isEnabled)){
        linked++;
        try{await bot.sendMessage(chatId,'Hallet bağlantısı tamamlandı. Bildirimlerini almak istemezsen /stop yazabilirsin.');}catch{ /* Pairing was already saved. */ }
      }else if(stop){
        const result=await conn.query('DELETE FROM telegram_links WHERE environment_scope=? AND chat_id=?',[environmentScope,chatId]);
        if(result.affectedRows)try{await bot.sendMessage(chatId,'Hallet Telegram bağlantıların kapatıldı.');}catch{ /* The links are closed. */ }
      }
      maxId=update.update_id;
    }
    // Acknowledge only committed updates. Any returned after this offset remain unconfirmed for the next run.
    if(maxId!==undefined)await bot.getUpdates({offset:maxId+1,timeout:1,limit:1});
    await conn.query('DELETE FROM telegram_challenges WHERE environment_scope=? AND expires_at_utc<=UTC_TIMESTAMP(6) LIMIT 100',[environmentScope]);
    return linked;
  }finally{
    await conn.query('SELECT RELEASE_LOCK(?)',[lock]);
  }
}

function telegramBookingScope(notifications,environmentScope) {
  return {...notifications,async queue(conn,event){
    if(event.type==='created')await conn.query(`INSERT INTO telegram_appointment_scope (business_id,branch_id,appointment_id,environment_scope)
      VALUES (?,?,?,?)`,[...event.scope,environmentScope]);
    return notifications.queue(conn,event);
  }};
}

module.exports={readTelegramPlatform,saveTelegramPlatform,readTelegramMember,saveTelegramBusiness,beginTelegramLink,unlinkTelegram,
  runTelegramPolling,telegramBookingScope,privateCommand};
