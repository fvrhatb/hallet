const {runTelegramPolling}=require('./telegram.cjs');

async function recordRun(conn,environmentScope,started,status) {
  await conn.query(`INSERT INTO telegram_platform_integration (environment_scope,last_worker_at_utc,last_worker_status)
    VALUES (?,?,?) ON DUPLICATE KEY UPDATE
    last_worker_status=IF(last_worker_at_utc IS NULL OR last_worker_at_utc<=VALUES(last_worker_at_utc),VALUES(last_worker_status),last_worker_status),
    last_worker_at_utc=GREATEST(COALESCE(last_worker_at_utc,VALUES(last_worker_at_utc)),VALUES(last_worker_at_utc))`,
    [environmentScope,started,status]);
}

async function runTelegramCron(conn,{bot,environmentScope,isEnabled,deliver}) {
  if(!bot.configured || !await isEnabled())return 'skipped';
  const started=new Date();
  let linked=0,counts;
  let failed=false;
  const input={bot,environmentScope,isEnabled};
  try{linked=await runTelegramPolling(conn,input);}catch{failed=true;}
  try{counts=await deliver(conn,input);}catch{failed=true;}
  await recordRun(conn,environmentScope,started,failed?'failed':'succeeded');
  if(failed)throw Error('telegram_worker_error');
  return {linked,...counts};
}

module.exports={runTelegramCron};
