const {test}=require('node:test');
const assert=require('node:assert/strict');
const {runTrackedCron}=require('./system-cron.cjs');

function memory(){
  const rows=new Map();
  const connection={
    async query(sql,args){
      if(sql.startsWith('INSERT INTO system_cron_heartbeats')){
        const [scope,key,token]=args;
        const prior=rows.get(scope+'/'+key);
        rows.set(scope+'/'+key,{status:'running',finished:false,success:prior?.success??0,error:null,token});
        return {affectedRows:1};
      }
      if(sql.startsWith('UPDATE system_cron_heartbeats SET last_success_at_utc')){
        const [scope,key]=args;
        rows.get(scope+'/'+key).success++;
        return {affectedRows:1};
      }
      assert.match(sql,/UPDATE system_cron_heartbeats/);
      assert.match(sql,/run_token=\? AND last_status='running'/);
      const [status,error,success,scope,key,token]=args;
      const row=rows.get(scope+'/'+key);
      if(!row?.token.equals(token)||row.status!=='running')return {affectedRows:0};
      Object.assign(row,{status,error,finished:true,success:row.success+Number(success==='succeeded')});
      return {affectedRows:1};
    }
  };
  return {connection,row:(scope,key)=>rows.get(scope+'/'+key)};
}

test('cron stores a stage start, failure, skip, and last success by environment',async()=>{
  const {connection,row}=memory();
  await runTrackedCron(connection,'local','whatsapp',async()=>{
    assert.equal(row('local','whatsapp').status,'running');
  });
  assert.equal(row('local','whatsapp').success,1);
  assert.equal(row('local','whatsapp').finished,true);
  await runTrackedCron(connection,'production','whatsapp',async()=> 'skipped');
  assert.equal(row('production','whatsapp').status,'skipped');
  assert.equal(row('production','whatsapp').success,0);
  await assert.rejects(runTrackedCron(connection,'local','whatsapp',async()=>{
    throw new Error('private provider detail');
  }),/private provider detail/);
  assert.equal(row('local','whatsapp').status,'failed');
  assert.equal(row('local','whatsapp').error,'worker_error');
  assert.equal(row('local','whatsapp').success,1);
  await runTrackedCron(connection,'local','whatsapp',async()=> 'skipped');
  assert.equal(row('local','whatsapp').error,null);
  assert.equal(row('local','whatsapp').success,1);
});

test('older cron runs cannot overwrite the state of newer runs',async()=>{
  const {connection,row}=memory();
  let release, started;
  const workStarted=new Promise(resolve=>{started=resolve;});
  const first=runTrackedCron(connection,'local','notification_worker',async()=>{
    started();
    await new Promise(resolve=>{release=resolve;});
  });
  await workStarted;
  const firstToken=row('local','notification_worker').token;
  await runTrackedCron(connection,'local','notification_worker',async()=> 'skipped');
  const second=row('local','notification_worker');
  assert.notDeepEqual(second.token,firstToken);
  release();
  await first;
  assert.equal(second.status,'skipped');
  assert.equal(second.success,1);
});
