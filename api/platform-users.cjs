const {createHash}=require('node:crypto');
const {fail,id,transaction}=require('./common.cjs');

const pageSize=30;
const kinds=['customer','staff'];
const roles=['all','customer','staff','owner'];
const statuses=['all','active','banned'];
const controlCharacters=/[\x00-\x1f\x7f]/;
const accounts={
  customer:{from:'customer_accounts a',name:"NULLIF(TRIM(CONCAT_WS(' ',a.first_name,a.last_name)),'')",email:'a.email',
    phone:'a.phone_e164',identity:'a.google_sub googleSub,NULL googleEmail'},
  staff:{from:'users a LEFT JOIN user_accounts profile ON profile.user_id=a.id',name:'profile.display_name',email:'a.email_key',
    phone:'NULL',identity:'profile.google_sub googleSub,profile.google_email googleEmail'}
};

function decodeCursor(value,scope){
  if(typeof value!=='string' || !/^[A-Za-z0-9_-]{1,160}$/.test(value))fail(400,'Geçersiz sayfa işareti.');
  let data;
  try{
    const bytes=Buffer.from(value,'base64url');
    if(bytes.toString('base64url')===value)data=JSON.parse(bytes.toString('utf8'));
  }catch{}
  if(!Array.isArray(data) || data.length!==3 || data[0]!==scope || !kinds.includes(data[1]) || typeof data[2]!=='string'){
    fail(400,'Geçersiz sayfa işareti.');
  }
  return {kind:data[1],id:BigInt(id(data[2]))};
}

function directorySelect(kind,{role,businessId,status,search,cursor},args){
  const {name,email,from}=accounts[kind],conditions=[];
  if(kind==='customer' && businessId!==null){
    conditions.push(`EXISTS (SELECT 1 FROM customer_appointments ca JOIN appointments ap ON ap.id=ca.appointment_id
      WHERE ca.account_id=a.id AND ap.business_id=?)`);
    args.push(businessId);
  }
  if(kind==='staff' && (businessId!==null || role!=='all')){
    const business=businessId===null?'':' AND m.business_id=?';
    const membershipRole=role==='owner'?" AND m.role='owner'":role==='staff'?" AND m.role<>'owner'":'';
    const membership=`EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=a.id${business}${membershipRole})`;
    conditions.push(role==='staff' && businessId===null?
      `(${membership} OR NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=a.id))`:membership);
    if(businessId!==null)args.push(businessId);
  }
  if(status!=='all')conditions.push(status==='banned'?'ban.account_id IS NOT NULL':'ban.account_id IS NULL');
  if(search){
    conditions.push(`(LOCATE(CONVERT(? USING utf8mb4) COLLATE utf8mb4_turkish_ci,${name})>0
      OR LOCATE(CONVERT(? USING utf8mb4) COLLATE utf8mb4_general_ci,CONVERT(${email} USING utf8mb4))>0)`);
    args.push(search,search);
  }
  if(cursor){
    // The staff row precedes the customer row when the two ids match.
    conditions.push(cursor.kind==='staff' && kind==='customer'?'a.id<=?':'a.id<?');
    args.push(cursor.id);
  }
  const where=conditions.length?' WHERE '+conditions.join(' AND '):'';
  return `SELECT '${kind}' kind,a.id,${name} name,CONVERT(${email} USING utf8mb4) email,
    ban.account_id IS NOT NULL banned,a.created_at createdAt FROM ${from}
    LEFT JOIN platform_account_bans ban ON ban.account_kind='${kind}' AND ban.account_id=a.id${where}`;
}

function roleList(kind,roles,delegatedAdmin){
  if(kind==='customer')return ['customer'];
  const list=roles.length?[...new Set(roles)]:['staff'];
  if(delegatedAdmin)list.push('admin');
  return list;
}

function userSummary({kind,id,name,email,banned,createdAt,businessCount},roles){
  return {kind,id:String(id),name,email,banned:Boolean(banned),roles,businessCount:Number(businessCount),createdAt};
}

async function platformUsers(conn,{role='all',businessId:rawBusinessId,status='all',q='',before}={}){
  if(!roles.includes(role))fail(400,'Geçerli hesap rolü gerekli.');
  if(!statuses.includes(status))fail(400,'Geçerli hesap durumu gerekli.');
  if(typeof q!=='string' || [...q].length>254 || controlCharacters.test(q))fail(400,'Geçerli bir arama metni gerekli.');
  const businessId=rawBusinessId===undefined?null:BigInt(id(rawBusinessId));
  const search=q.trim();
  const scope=createHash('sha256').update(JSON.stringify([role,businessId?.toString()??null,status,search])).digest('base64url');
  const cursor=before===undefined?null:decodeCursor(before,scope);
  const args=[],filters={role,businessId,status,search,cursor};
  const sourceKinds=role==='all'?kinds:[role==='customer'?'customer':'staff'];
  const source=sourceKinds.map(kind=>directorySelect(kind,filters,args)).join('\n    UNION ALL\n    ');
  const rows=await conn.query(`WITH directory_page AS (
    ${source} ORDER BY id DESC,kind DESC LIMIT ${pageSize+1}
  ) SELECT p.*,
    CASE WHEN p.kind='staff' THEN (SELECT GROUP_CONCAT(DISTINCT m.role ORDER BY m.role)
      FROM memberships m WHERE m.user_id=p.id) ELSE 'customer' END roles,
    CASE WHEN p.kind='staff' THEN EXISTS (SELECT 1 FROM memberships m JOIN business_admin_grants g
      ON g.business_id=m.business_id AND g.membership_id=m.id WHERE m.user_id=p.id AND m.role<>'owner') ELSE 0 END delegatedAdmin,
    CASE WHEN p.kind='staff' THEN (SELECT COUNT(*) FROM memberships m WHERE m.user_id=p.id)
      ELSE (SELECT COUNT(DISTINCT a.business_id) FROM customer_appointments ca JOIN appointments a ON a.id=ca.appointment_id
        WHERE ca.account_id=p.id) END businessCount
  FROM directory_page p ORDER BY p.id DESC,p.kind DESC`,args);
  const users=rows.slice(0,pageSize).map(row=>userSummary(row,
    roleList(row.kind,row.roles?.split(',')??[],Boolean(row.delegatedAdmin))));
  const last=users.at(-1);
  const nextCursor=rows.length>pageSize?Buffer.from(JSON.stringify([scope,last.kind,last.id])).toString('base64url'):null;
  return {users,nextCursor};
}

function accountTarget(rawKind,rawId){
  if(!kinds.includes(rawKind))fail(400,'Geçerli hesap türü gerekli.');
  return {kind:rawKind,accountId:BigInt(id(rawId))};
}

async function readAccount(conn,kind,accountId,lock=false){
  const {from,name,email,phone,identity}=accounts[kind];
  const [row]=lock?await conn.query(`SELECT ${email} email,${identity} FROM ${from} WHERE a.id=? FOR UPDATE`,[accountId]):
    await conn.query(`SELECT a.id,${name} name,${email} email,${phone} phone,${identity},a.created_at createdAt,
      ban.account_id IS NOT NULL banned,ban.reason banReason,ban.banned_at_utc bannedAt FROM ${from}
      LEFT JOIN platform_account_bans ban ON ban.account_kind='${kind}' AND ban.account_id=a.id
      WHERE a.id=?`,[accountId]);
  if(!row)fail(404,'Hesap bulunamadı.');
  return row;
}

function accountBusinesses(conn,kind,accountId){
  if(kind==='customer')return conn.query(`SELECT b.id,b.name,b.slug,b.is_active active,'customer' role,
    COUNT(*) appointmentCount,COUNT(CASE WHEN a.status='completed' THEN 1 END) completed,
    COUNT(CASE WHEN a.status='cancelled' THEN 1 END) cancelled,COUNT(CASE WHEN a.status='no_show' THEN 1 END) noShow
    FROM customer_appointments ca JOIN appointments a ON a.id=ca.appointment_id JOIN businesses b ON b.id=a.business_id
    WHERE ca.account_id=? GROUP BY b.id,b.name,b.slug,b.is_active ORDER BY b.name,b.id`,[accountId]);
  return conn.query(`SELECT b.id,b.name,b.slug,m.is_active active,m.role,
    (g.membership_id IS NOT NULL AND m.role<>'owner') delegatedAdmin
    FROM memberships m JOIN businesses b ON b.id=m.business_id
    LEFT JOIN business_admin_grants g ON g.business_id=m.business_id AND g.membership_id=m.id
    WHERE m.user_id=? ORDER BY b.name,b.id`,[accountId]);
}

async function readPlatformUser(conn,rawKind,rawId,isProtectedAccount){
  const {kind,accountId}=accountTarget(rawKind,rawId);
  const {row,relations,history}=await transaction(conn,async()=>{
    const row=await readAccount(conn,kind,accountId);
    const relations=await accountBusinesses(conn,kind,accountId);
    const history=await conn.query(`SELECT action,reason,actor_email actorEmail,created_at_utc createdAt FROM platform_account_actions
      WHERE account_kind=? AND account_id=? ORDER BY id DESC LIMIT ${pageSize}`,[kind,accountId]);
    return {row,relations,history};
  });
  const businesses=relations.map(({id,name,slug,role,active,appointmentCount})=>
    ({id:String(id),name,slug,role,active:Boolean(active),appointmentCount:kind==='customer'?Number(appointmentCount):null}));
  const activity=kind==='staff'?null:relations.reduce((counts,{appointmentCount,completed,cancelled,noShow})=>({
    total:counts.total+Number(appointmentCount),completed:counts.completed+Number(completed),
    cancelled:counts.cancelled+Number(cancelled),noShow:counts.noShow+Number(noShow)
  }),{total:0,completed:0,cancelled:0,noShow:0});
  const roles=roleList(kind,relations.map(({role})=>role).sort(),relations.some(({delegatedAdmin})=>delegatedAdmin));
  return {...userSummary({...row,kind,businessCount:businesses.length},roles),phone:row.phone,
    googleLinked:Boolean(row.googleSub),protected:isProtectedAccount(row),
    ban:row.banned?{reason:row.banReason,bannedAt:row.bannedAt}:null,businesses,activity,
    history:history.map(({action,reason,actorEmail,createdAt})=>({action,reason,actorEmail,createdAt}))};
}

async function changePlatformUserSuspension(conn,rawKind,rawId,{banned,expectedBanned,reason},actorEmail,isProtectedAccount){
  const {kind,accountId}=accountTarget(rawKind,rawId);
  if(typeof banned!=='boolean' || typeof expectedBanned!=='boolean')fail(400,'Geçerli hesap durumu gerekli.');
  const note=typeof reason==='string'?reason.trim():'';
  if(!note || [...note].length>300 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(note)){
    fail(400,'1–300 karakter arasında geçerli bir gerekçe gerekli.');
  }

  return transaction(conn,async()=>{
    // Session issuance takes the same account lock before inserting a token.
    const account=await readAccount(conn,kind,accountId,true);
    if(isProtectedAccount(account))fail(403,'Hallet yönetim hesabının durumu değiştirilemez.');
    const [current]=await conn.query(`SELECT 1 FROM platform_account_bans WHERE account_kind=? AND account_id=? FOR UPDATE`,
      [kind,accountId]);
    if(Boolean(current)!==expectedBanned)fail(409,'Hesap durumu değişti. Güncel durumu kontrol edin.');
    if(banned===expectedBanned)return {banned};

    if(banned)await conn.query(`INSERT INTO platform_account_bans (account_kind,account_id,reason,banned_by) VALUES (?,?,?,?)`,
      [kind,accountId,note,actorEmail]);
    else await conn.query('DELETE FROM platform_account_bans WHERE account_kind=? AND account_id=?',[kind,accountId]);

    // Never revoke a different account kind that happens to share this id.
    if(kind==='customer')await conn.query('DELETE FROM customer_sessions WHERE customer_id=?',[accountId]);
    else await conn.query(`DELETE s FROM memberships m STRAIGHT_JOIN staff_auth_sessions s ON s.membership_id=m.id WHERE m.user_id=?`,[accountId]);
    await conn.query(`INSERT INTO platform_account_actions (account_kind,account_id,action,reason,actor_email) VALUES (?,?,?,?,?)`,
      [kind,accountId,banned?'ban':'unban',note,actorEmail]);
    return {banned};
  });
}

module.exports={platformUsers,readPlatformUser,changePlatformUserSuspension};
