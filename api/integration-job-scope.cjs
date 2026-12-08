function jobScope(kind,scope,idColumn='id'){
  if(!scope)return {filter:'',params:[]};
  const fk=kind==='whatsapp'?'whatsapp_job_id':'support_message_id';
  return {filter:` AND COALESCE((SELECT s.environment_scope FROM integration_job_scope s WHERE s.${fk}=${idColumn}),'production')=?`,
    params:[scope]};
}

module.exports={jobScope};
