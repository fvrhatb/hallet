function display(value){
  if(value==null)return value;
  if(typeof value==='boolean')return value?'Evet':'Hayır';
  return String(value);
}

function changesOf(before,after,labels){
  return Object.entries(labels).flatMap(([key,field])=>{
    const oldValue=display(before[key]),newValue=display(after[key]);
    if(oldValue===newValue)return [];
    return [{field,...(oldValue===undefined?{}:{before:oldValue}),...(newValue===undefined?{}:{after:newValue})}];
  });
}

async function recordAuditDiff(conn,source,eventKey,changes){
  await conn.query('INSERT INTO platform_audit_diffs (source,event_key,changes_json) VALUES (?,?,?)',
    [source,String(eventKey),JSON.stringify(changes)]);
}

async function readAuditDiff(conn,source,eventKey){
  const [row]=await conn.query('SELECT changes_json changesJson FROM platform_audit_diffs WHERE source=? AND event_key=?',
    [source,eventKey]);
  if(!row)return null;
  return changesFrom(row);
}

function changesFrom(row){
  return typeof row.changesJson==='string'?JSON.parse(row.changesJson):row.changesJson;
}

async function readAuditDiffBatch(conn,events){
  if(!events.length)return new Map();
  const rows=await conn.query(`SELECT source,event_key eventKey,changes_json changesJson FROM platform_audit_diffs
    WHERE (source,event_key) IN (${events.map(()=>'(?,?)').join(',')})`,events.flatMap(({source,eventKey})=>[source,eventKey]));
  return new Map(rows.map(row=>[`${row.source}:${row.eventKey}`,changesFrom(row)]));
}

module.exports={changesOf,recordAuditDiff,readAuditDiff,readAuditDiffBatch};
