const {recordAuditDiff}=require('./platform-audit-diffs.cjs');

const integrationLabels={sms:'Twilio SMS',whatsapp:'Twilio WhatsApp',smtp:'SMTP',google:'Google ile giriş',telegram:'Telegram'};
const auditColumns='source_key,action,actor_email,target_label,reason,environment_scope,created_at_utc';
const absent=' AND NOT EXISTS (SELECT 1 FROM platform_settings_audit a WHERE a.source_key IN (?,?))';

// Callers hold the relevant settings row lock so the legacy copy and new snapshot commit with the mutation.
async function recordPlanAudit(conn,{code,label,changes,legacy=false}){
  const sourceKey='plan.'+code;
  const previousKey='legacy:'+sourceKey;
  const reason=changes?.map(({field})=>field).join(', ')??null;
  const {insertId}=await conn.query(`INSERT INTO platform_settings_audit (${auditColumns})
    SELECT ?,'plan.updated',p.updated_by,?,?,NULL,p.updated_at_utc
    FROM platform_plan_catalog p WHERE p.plan_code=? AND p.updated_by IS NOT NULL AND p.updated_at_utc IS NOT NULL`+
    (legacy?absent:''),[legacy?previousKey:sourceKey,label,reason,code,...(legacy?[sourceKey,previousKey]:[])]);
  if(!legacy)await recordAuditDiff(conn,'settings',insertId,changes);
}

const testStatuses="CASE s.test_status WHEN 'passed' THEN 'Başarılı' WHEN 'limited' THEN 'Sınırlı doğrulama' WHEN 'failed' THEN 'Başarısız' END";
const integrationColumns={
  change:{action:"IF(s.requested_enabled=1,'integration.enabled','integration.disabled')",actor:'s.changed_by',
    timestamp:'s.changed_at_utc',reason:'NULL',required:'s.requested_enabled IS NOT NULL'},
  test:{action:"'integration.tested'",actor:'s.tested_by',timestamp:'s.tested_at_utc',reason:testStatuses,
    required:'s.test_status IS NOT NULL'}
};

async function recordIntegrationAudit(conn,{scope,key,kind,changes,legacy=false}){
  const sourceKey=`integration.${scope}.${key}.${kind}`;
  const previousKey='legacy:'+sourceKey;
  const {action,actor,timestamp,reason,required}=integrationColumns[kind];
  const table=key==='telegram'?'telegram_platform_integration':'platform_integration_settings';
  const {insertId}=await conn.query(`INSERT INTO platform_settings_audit (${auditColumns})
    SELECT ?,${action},${actor},?,${reason},s.environment_scope,${timestamp}
    FROM ${table} s WHERE s.environment_scope=? AND s.integration_key=?
      AND ${required} AND ${actor} IS NOT NULL AND ${timestamp} IS NOT NULL`+
    (legacy?absent:''),[legacy?previousKey:sourceKey,integrationLabels[key],scope,key,...(legacy?[sourceKey,previousKey]:[])]);
  if(!legacy)await recordAuditDiff(conn,'settings',insertId,changes);
}

module.exports={recordPlanAudit,recordIntegrationAudit};
