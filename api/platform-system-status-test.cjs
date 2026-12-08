const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('../app.cjs');
const {readPlatformSystemStatus}=require('./platform-system-status.cjs');

const now=new Date('2026-12-02T10:05:00Z');
const earlier=seconds=>new Date(+now-seconds*1000);
const controls={runtime:async()=>({whatsapp:false,smtp:true})};
const profiles={whatsapp:{configured:true},smtp:{configured:true}};

test('system status reports scoped queue counts, real cron sightings and overdue runs',async()=>{
  const conn={query:async(sql,args)=>{
    if(sql.startsWith('SELECT UTC_TIMESTAMP'))return [{checkedAt:now}];
    assert.deepEqual(args,['local']);
    if(sql.includes('FROM reminder_outbox')){
      assert.match(sql,/environment_scope/);
      assert.match(sql,/available_at_utc<=UTC_TIMESTAMP/);
      assert.match(sql,/status='processing' AND lease_until_utc<=UTC_TIMESTAMP\(6\)\) THEN 1 END\) unknown/);
      return [{pending:6n,due:2n,processing:1n,failed:3n,unknown:1n,oldestDueAt:earlier(20)}];
    }
    if(sql.includes('FROM support_reply_mail')){
      assert.match(sql,/status='processing' AND claimed_at_utc<=TIMESTAMPADD\(MINUTE,-5,UTC_TIMESTAMP\(6\)\)\) THEN 1 END\) unknown/);
      return [{pending:0n,due:0n,processing:0n,failed:0n,unknown:0n}];
    }
    if(sql.includes('FROM system_cron_heartbeats')){
      return [
        {key:'notification_worker',status:'succeeded',lastStartedAt:earlier(5),lastFinishedAt:earlier(2),lastSuccessfulAt:earlier(2)},
        {key:'whatsapp',status:'running',lastStartedAt:earlier(301),lastSuccessfulAt:earlier(400)}
      ];
    }
    assert.fail(sql);
  }};
  const state=await readPlatformSystemStatus(conn,{scope:'local',controls,profiles,uptime:()=>3.9});
  assert.equal(state.checkedAt,now);
  assert.deepEqual(state.server,{status:'up',uptimeSeconds:3});
  assert.equal(state.database.status,'up');
  assert.equal(state.queues[0].due,2);
  assert.equal(state.queues[0].pending,6);
  assert.equal(state.queues[0].enabled,false);
  assert.equal(state.queues[1].key,'support_email');
  assert.equal(state.cron.tasks[0].durationMs,3000);
  assert.equal(state.cron.tasks[0].stale,false);
  assert.equal(state.cron.tasks[1].stale,true);
  assert.equal(state.cron.tasks[2].status,'not_seen');
  assert.equal(state.cron.tasks[2].stale,false);
});

test('status marks individual sources unavailable without replacing them with zeroes',async()=>{
  const broken=()=>{throw new Error('private database contents');};
  const conn={query:async sql=>{
    if(sql.startsWith('SELECT UTC_TIMESTAMP'))return [{checkedAt:now}];
    if(sql.includes('FROM support_reply_mail'))return [{}];
    return broken();
  }};
  const state=await readPlatformSystemStatus(conn,{scope:'production',controls:{runtime:broken},profiles});
  assert.equal(state.database.status,'up');
  assert.equal(state.queues[0].status,'unavailable');
  assert.equal(state.queues[0].pending,null);
  assert.equal(state.queues[1].status,'available');
  assert.equal(state.queues[1].pending,0);
  assert.equal(state.queues[1].enabled,null);
  assert.equal(state.cron.status,'unavailable');
  assert.doesNotMatch(JSON.stringify(state),/private database contents/);
  const offline=await readPlatformSystemStatus({query:broken},{scope:'local',controls,profiles});
  assert.equal(offline.database.status,'down');
  assert.equal(offline.server.status,'up');
  assert.equal(offline.queues[0].pending,null);
});

test('public liveness only discloses HTTP availability and workspace data requires an operator',async t=>{
  const server=createServer({secret:'system-status-fixture-at-least-32-bytes',open:async()=>assert.fail('Non-operator opened DB')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const alive=await fetch(origin+'/healthz');
  assert.equal(alive.status,200);
  assert.equal(alive.headers.get('cache-control'),'no-store');
  assert.deepEqual(await alive.json(),{status:'up'});
  assert.equal((await fetch(origin+'/api/v1/platform/system-status')).status,401);
});
