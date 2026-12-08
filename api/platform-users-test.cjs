const assert=require('node:assert/strict');
const test=require('node:test');
const {createServer}=require('../app.cjs');
const {sessionDigest}=require('./browser-auth.cjs');

const email='operator@gmail.com';
const googleSub='test-platform-subject';
const accountId='18446744073709551614';
const createdAt=new Date('2026-12-01T10:00:00Z');
const browser=Buffer.alloc(32,1).toString('base64url');
const session=Buffer.alloc(32,2).toString('base64url');
const cookie=`hallet_browser_session=${browser}; hallet_platform_session=${session}`;

test('platform users directory and moderation use typed accounts and a platform session',async t=>{
  let state={bans:new Map(),history:[],customerSessions:new Set([accountId,'19']),staffSessions:new Set([accountId,'19'])};
  const customer={id:BigInt(accountId),name:'Deniz',email:'deniz@example.com',phone:'+905555555555',
    googleSub:'test-customer-subject',googleEmail:null,createdAt};
  const staff={id:BigInt(accountId),name:'Deniz Personel',email:'personel@example.com',phone:null,
    googleSub:null,googleEmail:null,createdAt};
  const listRows=[...Array.from({length:29},(_,index)=>({kind:'customer',id:BigInt(accountId)-BigInt(index),
    name:'Deniz',email:'deniz@example.com',banned:0,roles:'customer',delegatedAdmin:0,businessCount:0,createdAt})),
    {kind:'staff',id:2n,name:'Deniz',email:'team@example.com',banned:0,roles:'manager,owner',delegatedAdmin:1,businessCount:2,createdAt},
    {kind:'customer',id:2n,name:'Deniz',email:'customer@example.com',banned:1,roles:'customer',delegatedAdmin:0,businessCount:1,createdAt}];
  let snapshot,directoryHandler,failAudit=false,opened=0,accountLock;
  const db={
    async end(){},
    async beginTransaction(){snapshot=structuredClone(state);accountLock=undefined;},
    async commit(){snapshot=undefined;accountLock=undefined;},
    async rollback(){state=snapshot;snapshot=undefined;accountLock=undefined;},
    async query(sql,args=[]){
      if(sql.includes('FROM platform_admin_sessions')){
        return args[0].equals(sessionDigest(session)) && args[1].equals(sessionDigest(browser))?[{}]:[];
      }
      if(sql.startsWith('WITH directory_page'))return directoryHandler(sql,args);
      if(sql.includes('FROM customer_accounts a') || sql.includes('FROM users a')){
        const kind=sql.includes('FROM customer_accounts a')?'customer':'staff';
        const fixture=kind==='customer'?customer:staff;
        const key=kind+':'+args[0];
        if(sql.endsWith('FOR UPDATE')){
          assert.ok(snapshot);
          accountLock=key;
        }
        if(String(args[0])==='17')return [{...fixture,id:17n,email:'alternate@example.com',googleSub}];
        if(String(args[0])==='18')return [{...fixture,id:18n,email}];
        if(String(args[0])!==accountId)return [];
        const ban=state.bans.get(key);
        return [{...fixture,banned:ban?1:0,banReason:ban?.reason,bannedAt:ban?.bannedAt}];
      }
      if(sql.includes('FROM customer_appointments') && sql.includes('GROUP BY')){
        assert.deepEqual(args,[BigInt(accountId)]);
        assert.match(sql,/JOIN appointments a ON a\.id=ca\.appointment_id/);
        return [{id:31n,name:'Örnek Salon',slug:'alisso',active:1,role:'customer',appointmentCount:4,
          completed:2,cancelled:1,noShow:1}];
      }
      if(sql.includes('FROM memberships m JOIN businesses')){
        assert.deepEqual(args,[BigInt(accountId)]);
        return [{id:32n,name:'Salon 2',slug:'salon-2',active:0,role:'owner',delegatedAdmin:0},
          {id:33n,name:'Salon 3',slug:'salon-3',active:1,role:'manager',delegatedAdmin:1}];
      }
      if(sql.includes('FROM platform_account_actions')){
        assert.ok(snapshot);
        const [kind,id]=args;
        return state.history.filter(row=>row.kind===kind && row.id===String(id)).toReversed();
      }
      if(sql.includes('FROM platform_account_bans') && sql.startsWith('SELECT')){
        const [kind,id]=args;
        assert.equal(accountLock,kind+':'+id);
        return state.bans.has(accountLock)?[{}]:[];
      }
      if(sql.startsWith('INSERT INTO platform_account_bans')){
        const [kind,id,reason,actorEmail]=args;
        assert.equal(accountLock,kind+':'+id);
        state.bans.set(accountLock,{reason,actorEmail,bannedAt:createdAt});
        return {affectedRows:1};
      }
      if(sql.startsWith('DELETE FROM platform_account_bans')){
        const [kind,id]=args;
        assert.equal(accountLock,kind+':'+id);
        state.bans.delete(accountLock);
        return {affectedRows:1};
      }
      if(sql.startsWith('DELETE FROM customer_sessions')){
        assert.match(sql,/WHERE customer_id=\?/);
        assert.equal(accountLock,'customer:'+args[0]);
        state.customerSessions.delete(String(args[0]));
        return {affectedRows:1};
      }
      if(sql.startsWith('DELETE s FROM memberships m')){
        assert.match(sql,/JOIN staff_auth_sessions s ON s\.membership_id=m\.id WHERE m\.user_id=\?/);
        assert.equal(accountLock,'staff:'+args[0]);
        state.staffSessions.delete(String(args[0]));
        return {affectedRows:1};
      }
      if(sql.startsWith('INSERT INTO platform_account_actions')){
        const [kind,id,action,reason,actorEmail]=args;
        assert.equal(accountLock,kind+':'+id);
        if(failAudit)throw Object.assign(new Error('simulated write conflict'),{errno:1213});
        state.history.push({kind,id:String(id),action,reason,actorEmail,createdAt});
        return {affectedRows:1};
      }
      throw Error('Unexpected query '+sql);
    }
  };
  const server=createServer({secret:'test-only-platform-secret-at-least-32-bytes',
    platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:email,HALLET_PLATFORM_ADMIN_GOOGLE_SUB:googleSub},
    open:async()=>{opened++;return db;}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  async function request(path='',{body,auth=cookie,source=origin,method=body?'PUT':'GET'}={}){
    const response=await fetch(origin+'/api/v1/platform/users'+path,{method,
      headers:{Origin:source,Cookie:auth,...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined});
    return {status:response.status,data:await response.json()};
  }
  const customerPath='/customer/'+accountId,staffPath='/staff/'+accountId;
  const change={banned:true,expectedBanned:false,reason:'  Tekrarlanan ihlal  '};

  await t.test('requires a valid platform session and same-origin PUT',async()=>{
    assert.equal((await request('',{auth:''})).status,401);
    assert.equal((await request(customerPath,{auth:`hallet_platform_session=${session}`})).status,401);
    assert.equal((await request(customerPath+'/suspension',{body:change,source:'https://different.example'})).status,403);
    assert.equal(opened,0);
    const wrongSession=Buffer.alloc(32,3).toString('base64url');
    assert.equal((await request('',{auth:`hallet_browser_session=${browser}; hallet_platform_session=${wrongSession}`})).status,401);
  });

  await t.test('rejects unsupported or malformed directory input and wrong detail methods',async()=>{
    for(const path of ['?role=admin','?status=suspended','?businessId=18446744073709551616','?role=all&role=owner',
      '?before=fake','?q='+('a'.repeat(255)),'?includeSecrets=true','/owner/2','/customer/0','/staff/anything']){
      assert.equal((await request(path)).status,400,path);
    }
    assert.equal((await request(customerPath+'?fields=email')).status,400);
    assert.equal((await request(customerPath+'/suspension')).status,405);
    assert.equal((await request(customerPath,{body:change})).status,405);
  });

  await t.test('search is a literal and the next page retains an equal id in the other namespace',async()=>{
    directoryHandler=(sql,args)=>{
      assert.match(sql,/customer_appointments ca JOIN appointments ap ON ap\.id=ca\.appointment_id/);
      assert.match(sql,/m\.user_id=a\.id AND m\.business_id=\?/);
      assert.match(sql,/LOCATE\(/);
      assert.ok(!sql.includes('De%n_iz'));
      assert.deepEqual(args,[31n,'De%n_iz','De%n_iz',31n,'De%n_iz','De%n_iz']);
      return listRows;
    };
    const filter='?businessId=31&q=De%25n_iz';
    const first=await request(filter);
    assert.equal(first.status,200);
    assert.equal(first.data.users.length,30);
    assert.deepEqual(first.data.users.at(-1),{kind:'staff',id:'2',name:'Deniz',email:'team@example.com',banned:false,
      roles:['manager','owner','admin'],businessCount:2,createdAt:createdAt.toISOString()});
    assert.equal((await request('?before='+first.data.nextCursor)).status,400);
    directoryHandler=(sql,args)=>{
      assert.match(sql,/a\.id<=\?/);
      assert.match(sql,/a\.id<\?/);
      assert.deepEqual(args,[31n,'De%n_iz','De%n_iz',2n,31n,'De%n_iz','De%n_iz',2n]);
      return [listRows.at(-1)];
    };
    const next=await request(filter+'&before='+first.data.nextCursor);
    assert.equal(next.status,200);
    assert.deepEqual(next.data.users.map(({kind,id,banned})=>({kind,id,banned})),[{kind:'customer',id:'2',banned:true}]);
    assert.equal(next.data.nextCursor,null);
  });

  await t.test('role and business predicates require the same membership row',async()=>{
    for(const [role,comparison] of [['owner',/=\s*'owner'/],['staff',/<>\s*'owner'/]]){
      directoryHandler=(sql,args)=>{
        assert.doesNotMatch(sql,/FROM customer_accounts/);
        assert.match(sql,/EXISTS\s*\(SELECT 1 FROM memberships m WHERE m\.user_id=a\.id AND m\.business_id=\? AND m\.role/);
        assert.match(sql,comparison);
        assert.match(sql,/ban\.account_id IS NOT NULL/);
        assert.deepEqual(args,[31n]);
        return [];
      };
      assert.deepEqual(await request('?role='+role+'&businessId=31&status=banned'),{status:200,data:{users:[],nextCursor:null}});
    }
  });

  await t.test('detail contains only selected account, linked businesses, and aggregate activity',async()=>{
    assert.equal((await request('/customer/999')).status,404);
    assert.deepEqual(await request(customerPath),{status:200,data:{kind:'customer',id:accountId,name:'Deniz',
      email:'deniz@example.com',banned:false,ban:null,roles:['customer'],businessCount:1,createdAt:createdAt.toISOString(),
      phone:'+905555555555',googleLinked:true,protected:false,businesses:[{id:'31',name:'Örnek Salon',slug:'alisso',
        role:'customer',active:true,appointmentCount:4}],activity:{total:4,completed:2,cancelled:1,noShow:1},history:[]}});
    const {status,data}=await request(staffPath);
    assert.equal(status,200);
    assert.deepEqual(data.roles,['manager','owner','admin']);
    assert.equal(data.businessCount,2);
    assert.deepEqual(data.businesses,[{id:'32',name:'Salon 2',slug:'salon-2',role:'owner',active:false,appointmentCount:null},
      {id:'33',name:'Salon 3',slug:'salon-3',role:'manager',active:true,appointmentCount:null}]);
    assert.equal(data.activity,null);
    assert.equal(data.phone,null);
  });

  await t.test('protects operator identity and validates suspension input before writing',async()=>{
    for(const path of ['/staff/17','/customer/18']){
      assert.equal((await request(path+'/suspension',{body:change})).status,403);
    }
    const path=customerPath+'/suspension';
    for(const body of [{...change,banned:'true'},{...change,expectedBanned:null},{...change,reason:'  '},
      {...change,reason:'a'.repeat(301)},{...change,reason:'gerekçe\u0000'},{...change,role:'owner'}]){
      assert.equal((await request(path,{body})).status,400);
    }
    assert.equal(state.history.length,0);
  });

  await t.test('ban and unban atomically revoke only targeted sessions and keep audit history',async()=>{
    const path=customerPath+'/suspension';
    const lift={banned:false,expectedBanned:true,reason:'Kaldırıldı'};
    assert.deepEqual(await request(path,{body:change}),{status:200,data:{banned:true}});
    assert.deepEqual([...state.customerSessions],['19']);
    assert.deepEqual([...state.staffSessions],[accountId,'19']);
    assert.equal((await request(path,{body:change})).status,409);
    assert.deepEqual(await request(path,{body:{...change,expectedBanned:true}}),{status:200,data:{banned:true}});
    assert.equal(state.history.length,1);
    assert.deepEqual((await request(customerPath)).data.ban,{reason:'Tekrarlanan ihlal',bannedAt:createdAt.toISOString()});

    failAudit=true;
    assert.equal((await request(staffPath+'/suspension',{body:change})).status,409);
    assert.deepEqual([...state.staffSessions],[accountId,'19']);
    assert.equal(state.bans.has('staff:'+accountId),false);
    assert.equal(state.history.length,1);
    failAudit=false;
    assert.equal((await request(staffPath+'/suspension',{body:change})).status,200);
    assert.deepEqual([...state.staffSessions],['19']);

    state.customerSessions.add(accountId);
    assert.deepEqual(await request(path,{body:lift}),{status:200,data:{banned:false}});
    assert.deepEqual([...state.customerSessions],['19']);
    const detail=(await request(customerPath)).data;
    assert.equal(detail.banned,false);
    assert.equal(detail.ban,null);
    assert.deepEqual(detail.history,[{action:'unban',reason:'Kaldırıldı',actorEmail:email,createdAt:createdAt.toISOString()},
      {action:'ban',reason:'Tekrarlanan ihlal',actorEmail:email,createdAt:createdAt.toISOString()}]);
  });
});
