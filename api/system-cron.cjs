const {randomBytes}=require('node:crypto');

async function runTrackedCron(conn,scope,job,work){
  const token=randomBytes(16);
  let started=false;
  try{
    await conn.query(`INSERT INTO system_cron_heartbeats (environment_scope,job_key,run_token,last_started_at_utc,last_status)
      VALUES (?,?,?,UTC_TIMESTAMP(6),'running') ON DUPLICATE KEY UPDATE
        run_token=IF(VALUES(last_started_at_utc)>=last_started_at_utc,VALUES(run_token),run_token),
        last_status=IF(VALUES(last_started_at_utc)>=last_started_at_utc,'running',last_status),
        last_finished_at_utc=IF(VALUES(last_started_at_utc)>=last_started_at_utc,NULL,last_finished_at_utc),
        last_error_code=IF(VALUES(last_started_at_utc)>=last_started_at_utc,NULL,last_error_code),
        last_started_at_utc=GREATEST(last_started_at_utc,VALUES(last_started_at_utc))`,[scope,job,token]);
    started=true;
  }catch{
    // Tracking is best-effort so a rollout problem cannot stop a configured worker.
    console.error('system_cron_start_error',job);
  }

  let status='succeeded';
  try{
    if(await work()==='skipped')status='skipped';
  }catch(error){
    status='failed';
    throw error;
  }finally{
    if(started){
      try{
        const completion=await conn.query(`UPDATE system_cron_heartbeats SET last_status=?,last_finished_at_utc=UTC_TIMESTAMP(6),
          last_error_code=?,last_success_at_utc=IF(?='succeeded',UTC_TIMESTAMP(6),last_success_at_utc)
          WHERE environment_scope=? AND job_key=? AND run_token=? AND last_status='running'`,
          [status,status==='failed'?'worker_error':null,status,scope,job,token]);
        if(completion.affectedRows===0&&status==='succeeded'){
          // A newer run owns the status. Completion still counts toward the last success.
          await conn.query(`UPDATE system_cron_heartbeats SET last_success_at_utc=GREATEST(
            COALESCE(last_success_at_utc,UTC_TIMESTAMP(6)),UTC_TIMESTAMP(6)) WHERE environment_scope=? AND job_key=?`,[scope,job]);
        }
      }catch{
        console.error('system_cron_finish_error',job);
      }
    }
  }
}

module.exports={runTrackedCron};
