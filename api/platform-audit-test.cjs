const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {createServer}=require('../app.cjs');
const {readPlatformAudit}=require('./platform-audit.cjs');
const {changePlatformBusiness}=require('./platform-business-detail.cjs');

const fake=(index)=>({source:'badges',eventKey:String(index),action:'badge.grant',actorEmail:'operator@example.test',
  businessId:2n,businessName:'Örnek Salon',businessSlug:'alisso',target:'Elmas',reason:null,businessScope:'business',
  createdAt:new Date('2026-12-02T13:12:00Z'),cursorTime:'2026-12-02 13:12:00.123456'});

test('audit filters apply timezone boundaries and conjunctive scopes with stable cursors',async()=>{
  const calls=[];
  const conn={query:async(sql,args)=>{
    calls.push([sql,args]);
    assert.match(sql,/FROM platform_badge_actions/);
    assert.doesNotMatch(sql,/FROM support_messages/);
    assert.match(sql,/ORDER BY createdAt DESC,source DESC,eventKey DESC/);
    assert.ok(args.includes('2026-12-01 21:00:00.000000'));
    assert.ok(args.includes('2026-12-03 21:00:00.000000'));
    assert.ok(args.includes('operator'));
    assert.ok(args.includes(2n));
    assert.match(sql,/LIMIT 16/);
    return Array.from({length:16},(_,i)=>({...fake(99-i),total:24n}));
  }};
  const query={actor:' operator ',businessId:'2',from:'2026-12-02',to:'2026-12-03',type:'badge.grant'};
  const head=await readPlatformAudit(conn,query);
  assert.equal(head.events.length,15);
  assert.equal(head.total,24);
  assert.equal(head.events[0].id,'badges:99');
  assert.equal(head.events[0].businessId,'2');
  assert.equal(head.events[0].category,'badges');
  assert.ok(head.types.some(event=>event.key==='badge.grant'));
  assert.ok(head.nextCursor);
  const next=await readPlatformAudit(conn,{...query,before:head.nextCursor});
  assert.equal(Object.hasOwn(next,'total'),false);
  assert.ok(calls[1][1].includes('2026-12-02 13:12:00.123456'));
  for(const invalid of [{from:'2026-02-29'},{from:'2026-12-03',to:'2026-12-02'},
    {scope:'platform',businessId:'2'},{businessId:'2',business:'Örnek Salon'},{before:'bad'},{type:'other'}]){
    await assert.rejects(readPlatformAudit(conn,invalid),{status:400});
  }
  assert.equal(calls.length,2);
});

test('audit accepts bounded page sizes and counts all matches only on the first page',async()=>{
  const filter={business:'Örnek Salon',actorEmail:'operator@example.test',type:'badge.grant',to:'2026-12-02'};
  for(const limit of ['30','50']){
    const calls=[];
    const conn={query:async(sql,args)=>{
      calls.push(sql);
      const first=calls.length===1, size=Number(limit);
      assert.match(sql,new RegExp(`LIMIT ${size+1}`));
      assert.equal(sql.includes('COUNT(*)'),first);
      assert.equal(args.filter(value=>value==='Örnek Salon').length,first?4:2);
      assert.equal(args.filter(value=>value==='operator@example.test').length,first?2:1);
      assert.equal(args.filter(value=>value==='2026-12-02 21:00:00.000000').length,first?2:1);
      return first?Array.from({length:size+1},(_,i)=>({...fake(99-i),total:73n})):[fake(2)];
    }};
    const page=await readPlatformAudit(conn,{...filter,limit});
    assert.equal(page.total,73);
    assert.equal(page.events.length,Number(limit));
    const next=await readPlatformAudit(conn,{...filter,limit,before:page.nextCursor});
    assert.deepEqual(next.events.map(event=>event.id),['badges:2']);
    assert.equal(Object.hasOwn(next,'total'),false);
    assert.equal(calls.length,2);
  }
  for(const limit of ['0','030','100','15.0',''])await assert.rejects(readPlatformAudit({}, {limit}),{status:400});
  const empty=await readPlatformAudit({query:async()=>[{eventKey:null,total:0n}]},{...filter,limit:'50'});
  assert.deepEqual(empty.events,[]);
  assert.equal(empty.total,0);
});

test('selected announcements match attributed businesses while platform actions remain distinct',async()=>{
  const conn={query:async(sql,args)=>{
    assert.match(sql,/JOIN platform_announcement_businesses/);
    assert.match(sql,/target_mode='selected'/);
    assert.ok(args.includes('Örnek Salon'));
    return [];
  }};
  const response=await readPlatformAudit(conn,{type:'announcement.published',business:'Örnek Salon'});
  assert.deepEqual(response.events,[]);
  assert.equal(response.nextCursor,null);
  assert.equal(response.total,0);
});

test('audit detail fetches one event and returns only its captured field changes',async()=>{
  const diff=[{field:'İşletme durumu',before:'Aktif',after:'Pasif'}];
  const conn={query:async (sql,args)=>{
    if(sql.includes('FROM platform_audit_diffs')){
      assert.deepEqual(args,['business','12']);
      return [{changesJson:JSON.stringify(diff)}];
    }
    assert.match(sql,/FROM platform_business_audit/);
    assert.doesNotMatch(sql,/FROM platform_account_actions/);
    assert.deepEqual(args,[12n]);
    return [{source:'business',eventKey:'12',action:'business.status'}];
  }};
  assert.deepEqual(await readPlatformAudit(conn,{event:'business:12'}),{captured:true,changes:diff});
  await assert.rejects(readPlatformAudit(conn,{event:'business:12',scope:'all'}),{status:400});
  await assert.rejects(readPlatformAudit(conn,{event:'unknown:12'}),{status:400});
  await assert.rejects(readPlatformAudit({query:async()=>[]},{event:'business:13'}),{status:404});
});

test('platform business status records previous and new values before committing',async()=>{
  const sequence=[];
  const conn={async beginTransaction(){},async commit(){sequence.push('commit');},async rollback(){},async query(sql,args){
    if(sql.includes('FROM businesses'))return [{id:2n,active:1}];
    if(sql.startsWith('INSERT INTO platform_business_audit'))return {insertId:12n};
    if(sql.startsWith('INSERT INTO platform_audit_diffs')){
      assert.deepEqual(args.slice(0,2),['business','12']);
      assert.deepEqual(JSON.parse(args[2]),[{field:'İşletme durumu',before:'Aktif',after:'Pasif'}]);
      sequence.push('captured');
    }
    return {};
  }};
  await changePlatformBusiness(conn,'2','status',{active:false,expectedActive:true},'root@example.test');
  assert.deepEqual(sequence,['captured','commit']);
});

test('global audit blocks anonymous and restricted platform managers before reading events',async t=>{
  let calls=0;
  const server=createServer({secret:'audit-fixture-secret-at-least-32-bytes',integrationEnv:{},
    platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:'audit-primary@gmail.com',HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'fixture-primary'},
    open:async()=>({async end(){},async query(sql){
      calls++;
      assert.match(sql,/platform_operator_sessions/);
      return [{id:3n,name:'Test',email:'operator@gmail.com',permissions:{destek:'write','islem-gecmisi':'read'}}];
    }})});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url='http://127.0.0.1:'+server.address().port+'/api/v1/platform/audit';
  assert.equal((await fetch(url)).status,401);
  assert.equal((await fetch(url+'?event=business%3A12')).status,401);
  assert.equal((await fetch(url+'/export')).status,401);
  const token=()=>randomBytes(32).toString('base64url');
  const denied=await fetch(url,{headers:{Cookie:'hallet_browser_session='+token()+'; hallet_platform_session='+token()}});
  assert.equal(denied.status,403);
  assert.equal((await denied.json()).code,'PLATFORM_PERMISSION_DENIED');
  const deniedDetail=await fetch(url+'?event=business%3A12',
    {headers:{Cookie:'hallet_browser_session='+token()+'; hallet_platform_session='+token()}});
  assert.equal(deniedDetail.status,403);
  const deniedExport=await fetch(url+'/export',
    {headers:{Cookie:'hallet_browser_session='+token()+'; hallet_platform_session='+token()}});
  assert.equal(deniedExport.status,403);
  assert.equal(calls,3);
});

test('filtered CSV streams all matching batches and exports safe before/after change cells',async t=>{
  let batches=0,diffQueries=0;
  const server=createServer({secret:'audit-fixture-secret-at-least-32-bytes',integrationEnv:{},
    platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:'audit-primary@gmail.com',HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'fixture-primary'},
    open:async()=>({async end(){},async query(sql,args){
      if(sql.includes('FROM platform_admin_sessions'))return [{id:null}];
      if(sql.includes('FROM platform_audit_diffs')){
        diffQueries++;
        return diffQueries===1?[{source:'badges',eventKey:'999',changesJson:[
          {field:'Not',before:'=SUM(1;2)',after:'Türkçe "örnek"\nsatır'},
          {field:'Önceki kayıt',after:null}
        ]}]:[];
      }
      assert.match(sql,/LIMIT 101/);
      assert.match(sql,/FROM platform_badge_actions/);
      assert.ok(args.includes(2n));
      assert.ok(args.includes('2026-12-01 21:00:00.000000'));
      assert.ok(args.includes('operator'));
      if(++batches===1)return Array.from({length:101},(_,i)=>fake(999-i));
      assert.ok(args.includes('2026-12-02 13:12:00.123456'));
      assert.ok(args.includes('900'));
      return [fake(899)];
    }})});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const token=()=>randomBytes(32).toString('base64url');
  const headers={Cookie:'hallet_browser_session='+token()+'; hallet_platform_session='+token()};
  const url='http://127.0.0.1:'+server.address().port+'/api/v1/platform/audit/export';
  assert.equal((await fetch(url+'?before=anything',{headers})).status,400);
  assert.equal((await fetch(url+'?limit=30',{headers})).status,400);
  assert.equal((await fetch(url+'?actor=x&actor=y',{headers})).status,400);
  const response=await fetch(url+'?actor=operator&businessId=2&type=badge.grant&from=2026-12-02',{headers});
  assert.equal(response.status,200);
  assert.match(response.headers.get('Content-Type'),/^text\/csv/);
  assert.match(response.headers.get('Content-Disposition'),/^attachment;.*\.csv/);
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  const data=Buffer.from(await response.arrayBuffer());
  assert.deepEqual([...data.subarray(0,3)],[239,187,191]);
  const csv=data.toString('utf8');
  assert.match(csv,/"Eski değer";"Yeni değer"/);
  assert.match(csv,/"'=SUM\(1;2\)";"Türkçe ""örnek""\nsatır"/);
  assert.match(csv,/"Kaydedilmedi";"Boş"/);
  assert.match(csv,/^"badges:899";/m);
  assert.match(csv,/2026-12-02 16:12:00/);
  assert.equal(batches,2);
  assert.equal(diffQueries,2);
});
