const {performance}=require('node:perf_hooks');
const {jobScope}=require('./integration-job-scope.cjs');
const {reminderKeys}=require('./appointment-notifications.cjs');

const staleAfterSeconds=300;
const cronKeys=['notification_worker','whatsapp','support_email'];
const queueSources=[
  {key:'whatsapp',integration:'whatsapp',kind:'whatsapp',table:'reminder_outbox',id:'id',
    expired:'lease_until_utc<=UTC_TIMESTAMP(6)',
    channel:`channel='whatsapp' AND reminder_key IN (${reminderKeys.map(key=>`'${key}'`).join(',')}) AND `},
  {key:'support_email',integration:'smtp',kind:'support',table:'support_reply_mail',id:'message_id',
    expired:'claimed_at_utc<=TIMESTAMPADD(MINUTE,-5,UTC_TIMESTAMP(6))',channel:''}
];
const countKeys=['pending','due','processing','failed','unknown'];

function queueStatus(source,profiles,active,data=null){
  return {key:source.key,status:data?'available':'unavailable',configured:Boolean(profiles[source.integration]?.configured),
    enabled:active[source.integration]??null,
    ...Object.fromEntries(countKeys.map(key=>[key,data?Number(data[key]??0):null])),
    oldestDueAt:data?.oldestDueAt??null};
}

async function readQueue(conn,scope,source,profiles,active){
  const {filter,params}=jobScope(source.kind,scope,source.table+'.'+source.id);
  try {
    const [data]=await conn.query(`SELECT COUNT(CASE WHEN status='pending' THEN 1 END) pending,
      COUNT(CASE WHEN status='pending' AND available_at_utc<=UTC_TIMESTAMP(6) THEN 1 END) due,
      COUNT(CASE WHEN status='processing' AND NOT (${source.expired}) THEN 1 END) processing,
      COUNT(CASE WHEN status='failed' THEN 1 END) failed,
      COUNT(CASE WHEN status='unknown' OR (status='processing' AND ${source.expired}) THEN 1 END) unknown,
      MIN(CASE WHEN status='pending' AND available_at_utc<=UTC_TIMESTAMP(6) THEN available_at_utc END) oldestDueAt
      FROM ${source.table} WHERE ${source.channel}status IN ('pending','processing','failed','unknown')${filter}`,params);
    return queueStatus(source,profiles,active,data);
  } catch {
    return queueStatus(source,profiles,active);
  }
}

function cronTask(key,row,now){
  const startedAt=row?.lastStartedAt??null;
  const finishedAt=row?.lastFinishedAt??null;
  const lastActivity=finishedAt??startedAt;
  const elapsed=finishedAt&&startedAt?+new Date(finishedAt)-+new Date(startedAt):null;
  return {key,status:row?.status??'not_seen',stale:Boolean(lastActivity&&+new Date(now)-+new Date(lastActivity)>=staleAfterSeconds*1000),
    lastStartedAt:startedAt,lastFinishedAt:finishedAt,lastSuccessfulAt:row?.lastSuccessfulAt??null,
    durationMs:Number.isFinite(elapsed)&&elapsed>=0?elapsed:null,errorCode:row?.errorCode??null};
}

async function readCron(conn,scope,now){
  try {
    const rows=await conn.query(`SELECT job_key \`key\`,last_status status,last_started_at_utc lastStartedAt,
      last_finished_at_utc lastFinishedAt,last_success_at_utc lastSuccessfulAt,last_error_code errorCode
      FROM system_cron_heartbeats WHERE environment_scope=?`,[scope]);
    const indexed=new Map(rows.map(row=>[row.key,row]));
    return {status:'available',staleAfterSeconds,tasks:cronKeys.map(key=>cronTask(key,indexed.get(key),now))};
  } catch {
    return unavailableCron();
  }
}

function unavailableCron(){
  return {status:'unavailable',staleAfterSeconds,tasks:[]};
}

async function readPlatformSystemStatus(conn,{scope,controls,profiles,uptime=process.uptime}){
  const server={status:'up',uptimeSeconds:Math.floor(uptime())};
  let checkedAt;
  const start=performance.now();
  try {
    [{checkedAt}]=await conn.query('SELECT UTC_TIMESTAMP(6) checkedAt');
  } catch {
    return {checkedAt:new Date(),environmentScope:scope,server,database:{status:'down',latencyMs:null},
      queues:queueSources.map(source=>queueStatus(source,profiles,{})),cron:unavailableCron()};
  }
  const database={status:'up',latencyMs:Math.ceil(performance.now()-start)};
  let active;
  try {active=await controls.runtime(conn,['whatsapp','smtp']);}
  catch {active={};}
  const queues=[];
  for(const source of queueSources)queues.push(await readQueue(conn,scope,source,profiles,active));
  const cron=await readCron(conn,scope,checkedAt);
  return {checkedAt,environmentScope:scope,server,database,queues,cron};
}

module.exports={readPlatformSystemStatus};
