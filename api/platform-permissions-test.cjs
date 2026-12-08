const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('../app.cjs');
const {checkPlatformPermission,validatePermissions,createOperator,updateOperator}=require('./platform-permissions.cjs');
const {randomBytes}=require('node:crypto');
const {readMembership}=require('./membership.cjs');

const primary={email:'owner@gmail.com'};
const limited={id:'7',email:'admin@gmail.com',name:'Yeni yönetici',permissions:{destek:'read',isletmeler:'write',duyurular:'write'}};

test('business subscription summaries do not include badge or appointment analytics',async()=>{
  const conn={query:async sql=>{
    if(sql.includes('FROM businesses'))return [{createdAt:new Date('2026-01-01T10:00:00Z'),zone:'Europe/Istanbul',
      planCode:'starter',period:'monthly',amountMinor:1000}];
    if(sql.includes('FROM business_subscription_periods'))return [];
    assert.fail('Subscription summary requested badge or appointment data');
  }};
  assert.deepEqual(await readMembership(conn,'1',new Date('2026-01-02T10:00:00Z'),{summaryOnly:true}),
    {plan:{name:'Başlangıç',period:'monthly',amountMinor:1000},term:null});
});

test('permissions default to deny, keep read and write separate and protect administration',()=>{
  for(const route of ['platformSupport','platformSupportDetail','platformBusinessDetail','platformPanels']){
    assert.doesNotThrow(()=>checkPlatformPermission(limited,route));
  }
  for(const route of ['platformSupportReply','platformIntegrations','platformOperators','platformUnknown']){
    assert.throws(()=>checkPlatformPermission(limited,route),{status:403,code:'PLATFORM_PERMISSION_DENIED'});
  }
  assert.doesNotThrow(()=>checkPlatformPermission(limited,'platformBusinessChange',{businessAction:'branch'}));
  assert.throws(()=>checkPlatformPermission(limited,'platformBusinessChange',{businessAction:'subscription'}),{status:403});
  assert.doesNotThrow(()=>checkPlatformPermission({...limited,permissions:{...limited.permissions,abonelikler:'write'}},
    'platformBusinessChange',{businessAction:'subscription'}));
  assert.doesNotThrow(()=>checkPlatformPermission(limited,'platformBusinessOptions',{section:'duyurular'}));
  assert.throws(()=>checkPlatformPermission(limited,'platformBusinessOptions',{section:'kullanicilar'}),{status:403});
  assert.doesNotThrow(()=>checkPlatformPermission(primary,'platformOperators'));
  assert.throws(()=>validatePermissions({yetkiler:'write'}),{status:400});
  assert.throws(()=>validatePermissions({'sistem-durumu':'write'}),{status:400});
  assert.deepEqual(validatePermissions({destek:'read',rozetler:'write'}),{destek:'read',rozetler:'write'});
});

test('creation canonicalizes Gmail and changes lock the row and revoke sessions',async()=>{
  let row,actions=[],deleted=0;
  const comparisons=[];
  const conn={async beginTransaction(){},async commit(){},async rollback(){},
    async query(sql,args){
      if(sql.includes('INSERT INTO platform_operators')){
        assert.equal(args[0],'testoperator@gmail.com');
        row={id:7n,email:args[0],name:args[1],permissions:args[2],revision:1n,active:1,linked:0};
        return {insertId:7n};
      }
      if(sql.includes('UPDATE platform_operators')){
        const [name,permissions,active]=args;
        row={...row,name,permissions,active,revision:row.revision+1n};
        return {affectedRows:1};
      }
      if(sql.includes('DELETE FROM platform_operator_sessions')){deleted++;return {affectedRows:1};}
      if(sql.includes('INSERT INTO platform_operator_actions')){
        actions.unshift({action:args[1],actorEmail:args[2]});return {affectedRows:1,insertId:BigInt(actions.length)};
      }
      if(sql.includes('INSERT INTO platform_audit_diffs')){
        comparisons.push(JSON.parse(args[2]));return {affectedRows:1};
      }
      if(sql.includes('FROM platform_operator_actions'))return actions;
      if(sql.includes('FROM platform_operators'))return row?[row]:[];
      assert.fail(sql);
    }
  };
  await assert.rejects(createOperator(conn,{email:'o.wner+alt@gmail.com',name:'Sahip',permissions:{destek:'read'}},primary.email),{status:409});
  await assert.rejects(createOperator(conn,{email:'admin@example.com',name:'Admin',permissions:{destek:'read'}},primary.email),{status:400});
  const created=await createOperator(conn,{email:'Test.Operator+demo@googlemail.com',name:'Deneme',permissions:{destek:'read'}},primary.email);
  assert.equal(created.operator.active,true);
  assert.equal(created.operator.revision,'1');
  const updated=await updateOperator(conn,'7',{name:'Deneme 2',permissions:{destek:'write',rozetler:'read'},active:true,revision:'1'},primary.email);
  assert.equal(updated.operator.permissions.destek,'write');
  assert.equal(deleted,0);
  await updateOperator(conn,'7',{name:'Deneme 2',permissions:{rozetler:'read',destek:'write'},active:true,revision:'2'},primary.email);
  assert.equal(comparisons.length,2);
  const revoked=await updateOperator(conn,'7',{name:'Deneme 2',permissions:{destek:'write'},active:false,revision:'2'},primary.email);
  assert.equal(revoked.operator.active,false);
  assert.equal(deleted,1);
  await assert.rejects(updateOperator(conn,'7',{name:'Deneme',permissions:{destek:'write'},active:true,revision:'2'},primary.email),{status:409});
  assert.deepEqual(actions.map(x=>x.action),['revoked','updated','created']);
  assert.deepEqual(comparisons[1],[
    {field:'Yönetici adı',before:'Deneme',after:'Deneme 2'},
    {field:'Menü izni · Destek talepleri',before:'Görüntüleme',after:'Düzenleme'},
    {field:'Menü izni · Rozetler',before:'Erişim yok',after:'Görüntüleme'}
  ]);
  assert.deepEqual(comparisons[2],[
    {field:'Yönetim erişimi',before:'Açık',after:'Kapalı'},
    {field:'Menü izni · Rozetler',before:'Görüntüleme',after:'Erişim yok'}
  ]);
});

test('historical action details compare recorded operator permissions and omit message content',async()=>{
  const {readActionChanges}=require('./platform-audit-action-details.cjs');
  const db={async query(sql,args){
    assert.deepEqual(args,[7n]);
    if(sql.includes('platform_operator_actions'))return [{eventId:7n,currentPermissions:{destek:'write'},previousPermissions:{destek:'read'}}];
    if(sql.includes('support_messages')){
      assert.doesNotMatch(sql,/\bbody\b|recipient_email/);
      return [{eventId:7n,previousRole:'business'}];
    }
    assert.fail(sql);
  }};
  assert.deepEqual(await readActionChanges(db,'operators','7','operator.updated'),[
    {field:'Menü izni · Destek talepleri',before:'Görüntüleme',after:'Düzenleme'}
  ]);
  assert.deepEqual(await readActionChanges(db,'support-message','7','support.replied'),[
    {field:'Destek yanıtı',before:null,after:'Yanıt eklendi'},
    {field:'Talep durumu',before:'Açık',after:'Yanıtlandı'}
  ]);
});

test('archived and retried entries report what happened at the time of the action',async()=>{
  const {readActionChanges}=require('./platform-audit-action-details.cjs');
  const db={async query(){assert.fail('An immutable action needs no new state lookup');}};
  assert.deepEqual(await readActionChanges(db,'retries','9.2','notification.retry'),[
    {field:'Bildirim durumu',before:'Başarısız',after:'Kuyrukta'},
    {field:'Yönetici yeniden gönderim sayısı',before:'1',after:'2'}
  ]);
  assert.deepEqual(await readActionChanges(db,'announcement-arc','8','announcement.archived'),[
    {field:'Yayın durumu',before:'Yayında',after:'Yayından kaldırıldı'}
  ]);
});

test('historical export groups detail queries by source and preserves event identities',async()=>{
  const {readActionChangesBatch}=require('./platform-audit-action-details.cjs');
  const calls=[];
  const db={async query(sql,args){
    calls.push(args);
    assert.doesNotMatch(sql,/\bbody\b|recipient_email/);
    if(sql.includes('platform_billing_charges')){
      assert.match(sql,/IN \(\?,\?,\?\)/);
      return [{eventId:9n,amount:2000n,dueOn:'21.11.2026'},{eventId:7n,amount:1500n,dueOn:null}];
    }
    if(sql.includes('support_messages'))return [{eventId:7n,previousRole:'business'}];
    assert.fail(sql);
  }};
  const changes=await readActionChangesBatch(db,[
    {source:'charges',eventKey:'7',action:'billing.charge'},
    {source:'charges',eventKey:'9',action:'billing.charge'},
    {source:'charges',eventKey:'11',action:'billing.charge'},
    {source:'support-message',eventKey:'7',action:'support.replied'},
    {source:'retries',eventKey:'9.2',action:'notification.retry'},
    {source:'business',eventKey:'7',action:'business.profile'}
  ]);
  assert.deepEqual(calls,[[7n,9n,11n],[7n]]);
  assert.equal(changes.get('charges:7')[1].after,null);
  assert.equal(changes.get('charges:9')[1].after,'21.11.2026');
  assert.deepEqual(changes.get('charges:11'),[]);
  assert.equal(changes.get('support-message:7')[1].after,'Yanıtlandı');
  assert.equal(changes.get('retries:9.2')[1].after,'2');
  assert.deepEqual(changes.get('business:7'),[]);
});

test('delegated platform session is checked again before every protected route',async t=>{
  let sessionActive=true;
  const db={async end(){},async query(sql){
    if(sql.includes('FROM platform_operator_sessions'))return sessionActive?
      [{id:7n,email:limited.email,name:limited.name,permissions:JSON.stringify(limited.permissions),active:1}]:[];
    if(sql.includes('FROM platform_admin_sessions'))return [];
    if(sql.includes('FROM support_tickets'))return [];
    assert.fail('Disallowed route reached data access');
  }};
  const server=createServer({secret:'platform-permissions-only-at-least-32-bytes',open:async()=>db,
    platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:primary.email,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'primary-sub'},
    integrationEnv:{}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const token=()=>randomBytes(32).toString('base64url');
  const headers={Cookie:'hallet_browser_session='+token()+'; hallet_platform_session='+token()};
  const get=path=>fetch(origin+'/api/v1/platform'+path,{headers});
  const send=path=>fetch(origin+'/api/v1/platform'+path,{method:'POST',headers:{...headers,Origin:origin,'Content-Type':'application/json'},body:'{}'});
  const session=await (await get('/session')).json();
  assert.deepEqual(session.operator,limited);
  assert.equal((await get('/support')).status,200);
  assert.equal((await send('/support/8/replies')).status,403);
  assert.equal((await get('/operators')).status,403);
  assert.equal((await get('/users')).status,403);
  sessionActive=false;
  assert.equal((await get('/support')).status,401);
});
