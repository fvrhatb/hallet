const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createServer}=require('../app.cjs');
const {createTelegramBot}=require('./telegram-provider.cjs');
const {runTelegramCron}=require('./telegram-cron.cjs');
const {runTelegramPolling,telegramBookingScope}=require('./telegram.cjs');

const env={HALLET_INTEGRATION_SCOPE:'fixture',HALLET_TELEGRAM_BOT_TOKEN:'123456789:sample-telegram-token-for-tests'};
const events={newBooking:true,hourReminder:false,opening:true,closing:false};
const accessToken=Buffer.alloc(32,7).toString('base64url');
const browser=Buffer.alloc(32,8).toString('base64url');
const platformSession='hallet_platform_session='+accessToken+'; hallet_browser_session='+browser;
const panelSession={Authorization:'Bearer '+accessToken,Cookie:'hallet_browser_session='+browser};

test('Telegram transport does not expose the bot token in errors and distinguishes accepted, rate-limited, and uncertain sends',async()=>{
  const calls=[];
  const replies=[new Response(JSON.stringify({ok:true,result:{message_id:5}})),
    new Response(JSON.stringify({ok:false,error_code:429,parameters:{retry_after:22}}),{status:429}),
    new Error('request URL includes '+env.HALLET_TELEGRAM_BOT_TOKEN)];
  const bot=createTelegramBot({env,fetchImpl:async(url,init)=>{
    calls.push({url,init});
    const reply=replies.shift();
    if(reply instanceof Error)throw reply;
    return reply;
  }});
  assert.equal(bot.configured,true);
  assert.equal((await bot.sendMessage('5','Merhaba')).message_id,5);
  assert.deepEqual(JSON.parse(calls[0].init.body),{chat_id:'5',text:'Merhaba',link_preview_options:{is_disabled:true}});
  assert.match(calls[0].url,/^https:\/\/api\.telegram\.org\/bot[\w:-]+\/sendMessage$/);
  await assert.rejects(bot.sendMessage('5','Merhaba'),{code:'telegram_rate_limit',retryAfter:22,definitive:true});
  await assert.rejects(bot.sendMessage('5','Merhaba'),error=>error.code==='telegram_provider_unavailable'&& !error.definitive && !error.message.includes(env.HALLET_TELEGRAM_BOT_TOKEN));
});

test('polling links only a private challenge once, acknowledges committed updates, and lets the chat unsubscribe',async()=>{
  const token='S'+Buffer.alloc(31,4).toString('base64url');
  const hash=createHash('sha256').update(token).digest();
  let live=true,chat;
  const trace=[];
  const conn={async beginTransaction(){},async commit(){trace.push('commit');},async rollback(){},
    async query(sql,args){
      if(sql.includes('GET_LOCK'))return [{acquired:1}];
      if(sql.includes('RELEASE_LOCK'))return [{}];
      if(sql.includes('FROM telegram_challenges c')){
        assert.ok(args[1].equals(hash));
        return live?[{business_id:10n,membership_id:14n}]:[];
      }
      if(sql.startsWith('INSERT INTO telegram_links')){
        assert.deepEqual(args,['fixture',10n,14n,'12']);
        chat=args[3];return {affectedRows:1};
      }
      if(sql.startsWith('INSERT INTO telegram_link_audiences')){
        assert.deepEqual(args,['fixture',10n,14n,'staff']);return {affectedRows:1};
      }
      if(sql.trimStart().startsWith('DELETE FROM telegram_challenges')){
        if(args.length===3)live=false;
        return {affectedRows:1};
      }
      if(sql.startsWith('DELETE FROM telegram_links')){
        assert.equal(chat,'12');
        chat=null;return {affectedRows:1};
      }
      assert.fail(sql);
    }};
  const update=(id,text,chatType='private')=>({update_id:id,message:{chat:{type:chatType,id:12},from:{id:12,is_bot:false},text}});
  const bot={configured:true,identity:'fake',getUpdates:async({offset})=>{
    trace.push(offset??'poll');
    return offset?[]:[update(4,'/start '+token,'group'),update(5,'/start '+token),update(6,'/start '+token),update(7,'/stop')];
  },sendMessage:async(_chatId,text)=>trace.push(text.includes('tamamlandı')?'linked':'stopped')};
  const linked=await runTelegramPolling(conn,{bot,environmentScope:'fixture',isEnabled:async()=>true});
  assert.equal(linked,1);
  assert.equal(chat,null);
  assert.deepEqual(trace,['poll','commit','linked','commit','stopped',8]);
});

test('Telegram cron reports a polling failure while still running the deliveries stage',async()=>{
  const trace=[];
  const conn={async query(sql,args){
    if(sql.includes('GET_LOCK'))return [{acquired:1}];
    if(sql.includes('RELEASE_LOCK'))return [{}];
    assert.match(sql,/INSERT INTO telegram_platform_integration/);
    trace.push(args[2]);return {affectedRows:1};
  }};
  await assert.rejects(runTelegramCron(conn,{environmentScope:'fixture',isEnabled:async()=>true,
    bot:{configured:true,identity:'fake',getUpdates:async()=>{throw Error('unavailable');}},
    deliver:async()=>{trace.push('delivery');return {sent:0};}}),{message:'telegram_worker_error'});
  assert.deepEqual(trace,['delivery','failed']);
});

test('only the creation event records the originating environment and the existing notification provider still queues both events',async()=>{
  const trace=[];
  const provider=telegramBookingScope({queue:async(_conn,event)=>trace.push(event.type)},'local');
  const conn={async query(sql,args){assert.match(sql,/INSERT INTO telegram_appointment_scope/);trace.push(args);}};
  await provider.queue(conn,{type:'created',scope:[1,2,3]});
  await provider.queue(conn,{type:'rescheduled',scope:[1,2,3]});
  assert.deepEqual(trace,[[1,2,3,'local'],'created','rescheduled']);
});

test('platform and business message preferences are independent, routes are authenticated, and staff can only pair themselves',async t=>{
  const state={businessEnabled:false,businessMask:15,platformMask:15,global:true,role:'owner',access:'write',link:0,challenge:null};
  const conn={async end(){},async beginTransaction(){},async commit(){},async rollback(){},
    async query(sql,args){
      if(sql.includes('FROM platform_admin_sessions'))return [{id:4n,email:'operator@example.test',permissions:{entegrasyonlar:state.access}}];
      if(sql.includes('FROM telegram_platform_integration'))return [{key:'telegram',requestedEnabled:Number(state.global)}];
      if(sql.includes('FROM staff_auth_sessions'))return [{id:12n,business_id:3n,role:state.role}];
      if(sql.includes('FROM business_admin_grants'))return [];
      if(sql.startsWith('SELECT id FROM businesses'))return [{id:3n}];
      if(sql.includes('FROM businesses a LEFT JOIN telegram_business_preferences')){
        assert.deepEqual(args,['fixture',12n,'fixture',state.role==='owner'?'owner':'staff',3n]);
        return [{enabled:Number(state.businessEnabled),event_mask:state.businessMask,linked:state.link}];
      }
      if(sql.startsWith('SELECT event_mask FROM telegram_platform_preferences'))return [{event_mask:state.platformMask}];
      if(sql.startsWith('INSERT INTO telegram_platform_preferences')){state.platformMask=args[1];return {affectedRows:1};}
      if(sql.startsWith('INSERT INTO telegram_business_preferences')){
        [,,state.businessEnabled,state.businessMask]=args;return {affectedRows:1};
      }
      if(sql.startsWith('INSERT INTO telegram_challenges')){state.challenge=args[3];return {affectedRows:1};}
      if(sql.startsWith('DELETE FROM telegram_challenges')){state.challenge=null;return {affectedRows:1};}
      if(sql.startsWith('DELETE l FROM telegram_links')){state.link=0;return {affectedRows:1};}
      assert.fail(sql);
    }};
  const app=createServer({secret:'fixture-telegram-server-empty-of-secrets',open:async()=>conn,integrationEnv:env,
    platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:'owner@example.test',HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'fixture-primary'},
    telegramBot:{configured:true,getMe:async()=>({is_bot:true,username:'hallet_fixture_bot'})}});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  const base='http://127.0.0.1:'+app.address().port+'/api/v1';
  function request(path,method='GET',headers={},data,origin=base.slice(0,-7)){
    return fetch(base+path,{method,headers:{...headers,...(data===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},
      body:data===undefined?undefined:JSON.stringify(data)});
  }
  assert.equal((await request('/owner/telegram')).status,401);
  assert.equal((await request('/owner/telegram/link','POST',panelSession,{})).status,409);
  assert.equal((await request('/owner/telegram','PUT',panelSession,{enabled:true,events},'https://other.example')).status,403);
  const on=await request('/owner/telegram','PUT',panelSession,{enabled:true,events});
  assert.equal(on.status,200);
  assert.deepEqual((await on.json()).events,events);
  const prefs='/platform/telegram/preferences';
  const opposite={newBooking:false,hourReminder:true,opening:false,closing:true};
  state.access='read';
  assert.equal((await request(prefs,'GET',{Cookie:platformSession})).status,200);
  assert.equal((await request(prefs,'PUT',{Cookie:platformSession},{events:opposite})).status,403);
  state.access='write';
  assert.equal((await request(prefs,'PUT',{Cookie:platformSession},{events:opposite})).status,200);
  assert.deepEqual((await (await request('/owner/telegram','GET',panelSession)).json()).platformEvents,opposite);
  const result=await request('/owner/telegram/link','POST',panelSession,{});
  assert.equal(result.status,200);
  const {link}=await result.json();
  const start=new URL(link).searchParams.get('start');
  assert.ok(state.challenge.equals(createHash('sha256').update(start).digest()));
  state.global=false;state.link=1;
  const unavailable=await (await request('/owner/telegram','GET',panelSession)).json();
  assert.equal(unavailable.available,false);
  assert.equal(unavailable.enabled,true);
  assert.equal((await request('/owner/telegram/link','DELETE',panelSession,{})).status,200);
  assert.equal(state.link,0);
  state.role='staff';
  assert.equal((await request('/owner/telegram','PUT',panelSession,{enabled:false,events})).status,403);
  assert.equal((await request('/staff/telegram','GET',panelSession)).status,200);
  assert.equal((await request('/staff/telegram','PUT',panelSession,{enabled:false,events})).status,405);
});
