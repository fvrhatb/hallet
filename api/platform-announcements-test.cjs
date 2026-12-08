const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('../app.cjs');
const {publishAnnouncement,archiveAnnouncement,listAnnouncements,announcementFeed}=require('./platform-announcements.cjs');

const requestId='63c5c065-82cd-471e-8bd9-cd3f45710909';
const actor='operator@example.test';
const payload={requestId,title:'Çalışma saatleri',body:'İlk satır\nİkinci satır',audience:'staff',targetMode:'selected',businessIds:['8','4']};

function ledger(){
  let record,targets=[],snapshot;
  return {get record(){return record;}, get targets(){return targets;},
    async beginTransaction(){snapshot={record:record&&{...record},targets:[...targets]};},
    async commit(){},async rollback(){({record,targets}=snapshot);},async query(sql,args){
      if(sql.includes('INSERT INTO platform_announcements')){
        if(record)throw Object.assign(new Error('duplicate'),{errno:1062});
        const [key,hash,title,body,audience,targetMode,publishedBy]=args;
        record={id:11n,key,hash,title,body,audience,targetMode,publishedBy,archivedAt:null};
        return {insertId:11n};
      }
      if(sql.includes('FROM businesses'))return args.filter(id=>id===4n||id===8n).map(id=>({id}));
      if(sql.includes('INSERT INTO platform_announcement_businesses')){targets=args;return;}
      if(sql.includes(' WHERE request_id='))return [record];
      if(sql.includes('UPDATE platform_announcements')){record.archivedAt=new Date();record.archivedBy=args[0];return;}
      if(sql.includes(' WHERE id='))return record?[record]:[];
      if(sql.includes('FROM platform_announcement_businesses')){
        return [{announcementId:11n,id:4n,name:'Birinci işletme',slug:'birinci'},{announcementId:11n,id:8n,name:'İkinci işletme',slug:'ikinci'}];
      }
      if(sql.includes('FROM platform_announcements'))return record?[record]:[];
      assert.fail('Unexpected SQL: '+sql);
    }
  };
}

test('publishing validates selection, deduplicates retries, and keeps archived records',async()=>{
  const conn=ledger();
  for(const invalid of [
    {...payload,audience:'other'},{...payload,businessIds:[]},{...payload,businessIds:['4','4']},
    {...payload,title:'\0invalid'},{...payload,targetMode:'all'},{...payload,businessIds:['999']}
  ])await assert.rejects(publishAnnouncement(conn,invalid,actor),{status:400});
  assert.deepEqual(await publishAnnouncement(conn,payload,actor),{id:'11'});
  assert.deepEqual(conn.targets,[11n,4n,11n,8n]);
  assert.deepEqual(await publishAnnouncement(conn,{...payload,businessIds:['4','8']},actor),{id:'11'});
  await assert.rejects(publishAnnouncement(conn,{...payload,title:'different'},actor),{status:409});
  await archiveAnnouncement(conn,'11',actor);
  await archiveAnnouncement(conn,'11','later@example.test');
  assert.equal(conn.record.archivedBy,actor);
  const list=await listAnnouncements(conn,{status:'archived'});
  assert.deepEqual(list.announcements[0].targets.map(row=>row.id),['4','8']);
  assert.equal(list.announcements[0].body,payload.body);
});

test('recipient feeds use their authenticated business or member booking links',async()=>{
  const item={id:2n,title:'Title',body:'Copy',publishedAt:'2026-12-02T08:00:00Z'};
  for(const audience of ['business','staff','customer']){
    const conn={query:async(sql,args)=>{
      assert.ok(sql.includes('a.archived_at_utc IS NULL'));
      assert.equal(args[0],audience);
      assert.equal(args[1],42n);
      assert.equal(args[2],9n);
      if(audience==='customer'){
        assert.match(sql,/customer_appointments/);
        assert.match(sql,/account_id=\?/);
      }else assert.match(sql,/t\.business_id=\?/);
      return [item];
    }};
    assert.deepEqual(await announcementFeed(conn,audience,'42',{before:'9'}),{announcements:[{...item,id:'2'}],nextCursor:null});
  }
});

test('announcement writes require same origin and panel reads require authentication',async t=>{
  const server=createServer({secret:'announcements-fixture-at-least-32-bytes',open:async()=>({async end(){}})});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url='http://127.0.0.1:'+server.address().port;
  for(const area of ['platform','owner','staff','customer']){
    assert.equal((await fetch(url+'/api/v1/'+area+'/announcements')).status,401);
  }
  for(const route of ['/announcements','/announcements/11/archive']){
    const path=url+'/api/v1/platform'+route;
    const submit=origin=>fetch(path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'});
    assert.equal((await submit('https://outside.invalid')).status,403);
    assert.equal((await submit(url)).status,401);
  }
});
