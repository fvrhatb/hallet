const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('../app.cjs');
const {ownerApi}=require('./owner.cjs');
const {transaction}=require('./common.cjs');
const {createTicket:insertTicket,replyToTicket:appendReply,resolveTicket,readTicket,listTickets}=require('./support-tickets.cjs');
const createTicket=(conn,actor,input)=>transaction(conn,()=>insertTicket(conn,actor,input));
const replyToTicket=(conn,ticketId,actor,input)=>transaction(conn,()=>appendReply(conn,ticketId,actor,input));

const business={id:5n,businessId:2n,label:'İşletme',email:'owner@example.test'};
const support={email:'operator@example.test'};
const key=n=>'00112233-0000-4000-8000-'+String(n).padStart(12,'0');
const opening={subject:'Randevu görünmüyor',category:'booking',message:'Müşteri ekranında hata var.\nTeşekkürler.',requestId:key(1)};

function ledger(){
  const t={id:11n,businessId:2n,businessName:'İşletme',businessSlug:'isletme',subject:opening.subject,category:'booking',status:'open'};
  const messages=[],jobs=[];
  let inserted=false;
  let hash;
  const conn={async beginTransaction(){},async commit(){},async rollback(){},async query(sql,args){
    if(sql.includes('INSERT INTO support_tickets')){
      if(inserted)throw Object.assign(new Error('duplicate'),{errno:1062});
      inserted=true; hash=args[3]; return {insertId:11n};
    }
    if(sql.includes('request_hash hash'))return [{id:t.id,hash}];
    if(sql.includes('FROM support_tickets t') && sql.includes('t.id=?')){
      assert.ok(inserted);
      return args.length===1||args[1]===t.businessId?[t]:[];
    }
    if(sql.includes('SELECT id,status FROM support_tickets')){
      return args.length===1||args[1]===t.businessId?[t]:[];
    }
    if(sql.includes('FROM support_messages') && sql.includes('request_id=?')){
      const [,role,requestId]=args;
      return messages.filter(row=>row.authorRole===role&&row.requestId===requestId);
    }
    if(sql.includes('FROM support_messages'))return [...messages].reverse();
    if(sql.includes('INSERT INTO support_messages')){
      const [,authorRole,authorLabel,actorEmail,body,requestId]=args;
      const id=BigInt(messages.length+100);
      messages.push({id,authorRole,authorLabel,actorEmail,body,requestId});
      return {insertId:id};
    }
    if(sql.includes('FROM memberships'))return [];
    if(sql.includes('INSERT INTO support_reply_mail')){jobs.push(args);return {affectedRows:1};}
    if(sql.includes('SELECT status FROM support_reply_mail'))return [{status:jobs.find(row=>row[0]===args[0])?.[2]}];
    if(sql.includes('UPDATE support_tickets SET status=')){
      t.status=sql.includes("status='resolved'")?'resolved':args[0];
      return {affectedRows:1};
    }
    assert.fail('Unexpected SQL: '+sql);
  }};
  return {conn,t,messages,jobs};
}

test('business-owned ticket threads are isolated, stateful, and idempotent',async()=>{
  const {conn,messages,jobs,t}=ledger();
  assert.deepEqual(await createTicket(conn,business,opening),{id:'11'});
  assert.deepEqual(await createTicket(conn,business,opening),{id:'11'});
  await assert.rejects(createTicket(conn,business,{...opening,message:'changed'}),{status:409,code:'SUPPORT_REQUEST_ID_CONFLICT'});
  await assert.rejects(readTicket(conn,11,{},9),{status:404});
  await assert.rejects(replyToTicket(conn,11,{...business,businessId:9n},{message:'not mine',requestId:key(2)}),{status:404});
  const sameReply={message:'Kontrol ettik ve düzelttik.',requestId:key(3)};
  const first=await replyToTicket(conn,11,support,sameReply);
  assert.deepEqual(await replyToTicket(conn,11,support,sameReply),first);
  assert.equal(t.status,'answered');
  assert.equal(jobs.length,1);
  assert.equal(first.emailStatus,'failed');
  assert.deepEqual(await replyToTicket(conn,11,business,{message:'Tekrar oluştu.',requestId:key(4)}),{id:'11',messageId:'102',emailStatus:null});
  assert.equal(t.status,'open');
  await resolveTicket(conn,11,support);
  await resolveTicket(conn,11,support);
  await assert.rejects(replyToTicket(conn,11,business,{message:'Yine',requestId:key(5)}),{status:409});
  const thread=await readTicket(conn,11,{},2);
  assert.equal(thread.messages.length,3);
  assert.equal(thread.messages[1].emailStatus,null);
  assert.equal(JSON.stringify(thread).includes(support.email),false);
  assert.equal(messages[0].body,opening.message);
});

test('support pagination validates query scope and stable ordering',async()=>{
  const conn={query:async(sql,args)=>{
    if(sql.includes('GROUP BY')){assert.deepEqual(args,[2n]);return [{status:'open',amount:2}];}
    assert.match(sql,/t\.business_id=\?/);
    assert.match(sql,/ORDER BY t\.updated_at_utc DESC,t\.id DESC/);
    return [];
  }};
  assert.deepEqual(await listTickets(conn,{status:'open'},'2'),{tickets:[],nextCursor:null,counts:{open:2,answered:0,resolved:0}});
  await assert.rejects(listTickets(conn,{before:'broken'}),{status:400});
  await assert.rejects(listTickets(conn,{status:'closed'}),{status:400});
});

test('support endpoints reject anonymous reads and cross-origin writes',async t=>{
  const server=createServer({secret:'support-fixture-secret-with-at-least-32-bytes',open:async()=>assert.fail('Unauthorized request opened data')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  for(const path of ['/platform/support','/owner/support','/owner/support/11']){
    assert.equal((await fetch(origin+'/api/v1'+path)).status,401);
  }
  assert.equal((await fetch(origin+'/api/v1/platform/support/11/resolve',{
    method:'POST',headers:{Origin:'https://other.example','Content-Type':'application/json'},body:'{}'
  })).status,403);
});

test('delegated owner permissions are checked again in the support write transaction',async()=>{
  let locked=false,checks=0;
  const conn={
    async beginTransaction(){locked=true;},
    async rollback(){locked=false;},
    async commit(){assert.fail('Revoked support request committed');},
    async query(sql){
      if(sql.startsWith('SELECT m.id,')){
        assert.equal(sql.endsWith('FOR UPDATE'),locked);
        return [{id:5n,business_id:2n,role:'staff',panelEmail:'staff@example.test',businessName:'İşletme'}];
      }
      if(sql.includes('FROM business_admin_grants')){
        checks++;
        return locked?[]:[{allowed:1}];
      }
      if(sql.includes('FROM businesses WHERE')){assert.ok(locked);return [{id:2n}];}
      assert.fail('Revoked user reached a support write');
    }
  };
  await assert.rejects(ownerApi(conn,'x'.repeat(43),'ownerSupport','POST',opening,null,null,Buffer.alloc(32)),{status:403});
  assert.equal(checks,2);
});
