const {randomBytes,scrypt,timingSafeEqual} = require('node:crypto');
const {promisify} = require('node:util');
const derive=promisify(scrypt);
const {fail,instant,canonicalSalonSlug,transaction}=require('./common.cjs');
const {canManageBusiness,activeAdminGrant}=require('./admin-grants.cjs');
const {sessionDigest,readBrowser}=require('./browser-auth.cjs');
const {unbannedAccount,lockActiveAccount}=require('./account-bans.cjs');
async function hashPassword(password) {
  if(typeof password!=='string'||password.length<12||password.length>256) fail(400,'Parola 12–256 karakter olmalı.');
  const salt=randomBytes(16);
  return ['s1',salt.toString('hex'),(await derive(password,salt,64)).toString('hex')].join('$');
}
async function matches(password,hash) {
  if(typeof password!=='string'||password.length>256) return false;
  const valid=typeof hash==='string' && /^s1\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(hash);
  const [,salt,digest]=(valid?hash:'s1$'+'0'.repeat(32)+'$'+'0'.repeat(128)).split('$');
  const result=await derive(password,Buffer.from(salt,'hex'),64);
  return timingSafeEqual(result,Buffer.from(digest,'hex')) && valid;
}
const members=` FROM memberships m JOIN users u ON u.id=m.user_id JOIN businesses b ON b.id=m.business_id
 WHERE m.is_active AND b.is_active `;
async function verifyStaffPassword(conn,input) {
  const slug=canonicalSalonSlug(input.slug);
  if(input.panel!==undefined && input.panel!=='owner' && input.panel!=='staff')fail(400,'Geçersiz panel.');
  if(typeof input.email!=='string'||input.email.length>254 || typeof input.password!=='string') fail(400,'E-posta ve parola gerekli.');
  const [m]=await conn.query('SELECT m.id,m.user_id,u.password_hash'+members+
    `AND b.slug=? AND u.email_key=? AND ${unbannedAccount('staff','u.id')}`,[slug,input.email.trim().toLowerCase()]);
  if(!await matches(input.password,m?.password_hash)) fail(401,'Oturum açılamadı.');
  return {member:m,slug};
}
async function passwordMemberships(conn,member){
  // Recheck the authenticated credential before issuing any linked session.
  return conn.query('SELECT m.id,m.business_id,m.role,u.password_hash'+members+
    `AND u.id=? AND u.password_hash=? AND ${unbannedAccount('staff','u.id',true)} ORDER BY m.id FOR UPDATE`,[member.user_id,member.password_hash]);
}
async function linkedCustomer(conn,memberId,businessId,lock=false){
  const [customer]=await conn.query(`SELECT c.id,a.google_sub subject
    FROM memberships m JOIN businesses b ON b.id=m.business_id
    JOIN users u ON u.id=m.user_id JOIN user_accounts a ON a.user_id=u.id
    JOIN customer_accounts c ON c.google_sub=a.google_sub AND c.email=a.google_email
    WHERE m.id=? AND m.business_id=? AND m.is_active AND b.is_active
      AND m.role IN ('owner','staff') AND ${unbannedAccount('staff','u.id',lock)}
      AND ${unbannedAccount('customer','c.id',lock)}`+(lock?' FOR UPDATE':''),[memberId,businessId]);
  return customer;
}
async function replaceLinkedStaffSessions(conn,browser,customerId){
  const linked=await conn.query(`SELECT m.id,m.role,u.password_hash
    FROM customer_accounts c JOIN user_accounts a ON a.google_email=c.email AND a.google_sub=c.google_sub
    JOIN users u ON u.id=a.user_id JOIN memberships m ON m.user_id=u.id JOIN businesses b ON b.id=m.business_id
    WHERE c.id=? AND m.is_active AND b.is_active AND u.password_hash IS NOT NULL AND m.role IN ('owner','staff')
      AND ${unbannedAccount('staff','u.id',true)} AND ${unbannedAccount('customer','c.id',true)}
    ORDER BY m.id FOR UPDATE`,[BigInt(customerId)]);
  await conn.query('DELETE FROM staff_auth_sessions WHERE browser_id=?',[browser]);
  for(const member of linked)await staffSession(conn,member,browser,false);
}
// Issuers check the ban while holding the underlying users row lock.
async function staffSession(conn,member,browser,canManageBusiness) {
  const expiresIn=8*3600;
  const accessToken=randomBytes(32).toString('base64url');
  await conn.query('DELETE FROM staff_auth_sessions WHERE expires_at<=UTC_TIMESTAMP(6) LIMIT 100');
  const result=await conn.query(`INSERT INTO staff_auth_sessions (token_hash,browser_id,membership_id,credential_hash,expires_at)
    SELECT ?,id,?,?,TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)) FROM browser_auth_sessions WHERE id=? AND expires_at>UTC_TIMESTAMP(6)`,
    [sessionDigest(accessToken),member.id,sessionDigest(member.password_hash),expiresIn,browser]);
  if(result.affectedRows!==1)fail(401,'Tarayıcı oturumu sona erdi. Yeniden giriş yapın.');
  return {accessToken,tokenType:'Bearer',expiresIn,role:member.role,canManageBusiness};
}
async function latestBrowserMember(conn,browser,slug,preferredTokenHash=null,panel) {
  if(!browser)return null;
  const scope=slug?' AND b.slug=?':` AND m.is_active AND b.is_active
    AND s.credential_hash=UNHEX(SHA2(u.password_hash,256))
    AND ${panel==='staff'?"m.role='staff'":`(m.role='owner' OR (m.role='staff' AND EXISTS (
      SELECT 1 FROM business_admin_grants g WHERE g.business_id=m.business_id AND g.membership_id=m.id AND ${activeAdminGrant})))`}
    AND NOT EXISTS (SELECT 1 FROM staff_auth_sessions newer JOIN memberships next ON next.id=newer.membership_id
      WHERE newer.browser_id=s.browser_id AND next.business_id=m.business_id AND ${unbannedAccount('staff','next.user_id')} AND
        (newer.expires_at>s.expires_at OR (newer.expires_at=s.expires_at AND next.id>m.id)))`;
  const [member]=await conn.query(`SELECT s.token_hash tokenHash,m.id,m.business_id,m.user_id userId,m.role,b.slug,
    s.credential_hash=UNHEX(SHA2(u.password_hash,256)) validCredential,m.is_active AND b.is_active active,
    TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(6),LEAST(s.expires_at,h.expires_at)) expiresIn
    FROM staff_auth_sessions s JOIN browser_auth_sessions h ON h.id=s.browser_id
    JOIN memberships m ON m.id=s.membership_id JOIN users u ON u.id=m.user_id JOIN businesses b ON b.id=m.business_id
    WHERE h.id=? AND h.expires_at>UTC_TIMESTAMP(6) AND s.expires_at>UTC_TIMESTAMP(6)
      AND ${unbannedAccount('staff','u.id')}${scope}
    ORDER BY s.expires_at DESC,m.id DESC,(s.token_hash=?) DESC LIMIT 1`,slug?[browser,slug,preferredTokenHash]:[browser,preferredTokenHash]);
  return Number(member?.active)===1 && Number(member.validCredential)===1 && Number(member.expiresIn)>0?member:null;
}
async function resumeStaffSession(conn,browser,input,token) {
  const {panel}=input;
  if(panel!=='owner' && panel!=='staff')fail(400,'Geçersiz panel.');
  const slug=input.slug===undefined?undefined:canonicalSalonSlug(input.slug);
  const tokenHash=token && /^[A-Za-z0-9_-]{43}$/.test(token)?sessionDigest(token):null;
  const member=await latestBrowserMember(conn,browser,slug,tokenHash,panel);
  if(!member || (panel==='staff' && member.role!=='staff'))return null;
  const canManage=await canManageBusiness(conn,member);
  if(panel==='owner' && !canManage)return null;
  const session={tokenType:'Bearer',expiresIn:Number(member.expiresIn),role:member.role,canManageBusiness:canManage,slug:member.slug};
  if(tokenHash?.equals(member.tokenHash))return {...session,accessToken:token};
  const accessToken=randomBytes(32).toString('base64url');
  return transaction(conn,async()=>{
    if(!await readBrowser(conn,browser,true) || !await lockActiveAccount(conn,'staff',member.userId))return null;
    const result=await conn.query(`INSERT INTO staff_auth_sessions (token_hash,browser_id,membership_id,credential_hash,expires_at)
      SELECT ?,s.browser_id,s.membership_id,s.credential_hash,s.expires_at
      FROM staff_auth_sessions s JOIN browser_auth_sessions h ON h.id=s.browser_id
      WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP(6) AND h.expires_at>UTC_TIMESTAMP(6)`,
      [sessionDigest(accessToken),member.tokenHash]);
    return result.affectedRows===1?{...session,accessToken}:null;
  });
}
async function authenticate(conn,token,browser,lock=false) {
  if(!browser || typeof token!=='string' || !/^[A-Za-z0-9_-]{43}$/.test(token))fail(401,'Geçerli personel oturumu gerekli.');
  const [member]=await conn.query(`SELECT m.id,m.business_id,m.role,u.email_key panelEmail,b.name businessName,b.slug businessSlug
    FROM staff_auth_sessions s JOIN browser_auth_sessions h ON h.id=s.browser_id
    JOIN memberships m ON m.id=s.membership_id JOIN users u ON u.id=m.user_id JOIN businesses b ON b.id=m.business_id
    WHERE s.token_hash=? AND h.id=? AND s.expires_at>UTC_TIMESTAMP(6) AND h.expires_at>UTC_TIMESTAMP(6)
      AND m.is_active AND b.is_active AND s.credential_hash=UNHEX(SHA2(u.password_hash,256))
      AND ${unbannedAccount('staff','u.id',lock)}`+(lock?' FOR UPDATE':''),
    [sessionDigest(token),browser]);
  if(!member)fail(401,'Geçerli personel oturumu gerekli.');
  return member;
}
function panelKinds(role,admin){
  if(role==='owner')return ['owner'];
  if(role==='staff')return admin?['admin','staff']:['staff'];
  return [];
}
async function staffPanels(conn,member) {
  const admin=member.role==='staff' && await canManageBusiness(conn,member);
  return {slug:member.businessSlug,businessName:member.businessName,email:member.panelEmail,panels:panelKinds(member.role,admin)};
}
async function linkedPanelMemberships(conn,customerId,slug){
  const scope=slug===undefined?'':' AND b.slug=?';
  const params=slug===undefined?[BigInt(customerId)]:[BigInt(customerId),slug];
  const rows=await conn.query(`SELECT b.slug,b.name businessName,m.role,m.id membershipId,(g.membership_id IS NOT NULL AND ${activeAdminGrant}) admin,c.google_sub googleSub
    FROM customer_accounts c JOIN user_accounts a ON a.google_email=c.email
      AND (a.google_sub=c.google_sub OR a.google_sub IS NULL)
    JOIN users u ON u.id=a.user_id
    JOIN memberships m ON m.user_id=u.id JOIN businesses b ON b.id=m.business_id
    LEFT JOIN business_admin_grants g ON (g.business_id,g.membership_id)=(m.business_id,m.id)
    WHERE c.id=? AND c.google_sub IS NOT NULL AND m.is_active AND b.is_active
      AND u.password_hash IS NOT NULL AND m.role IN ('owner','staff')
      AND ${unbannedAccount('staff','u.id')} AND ${unbannedAccount('customer','c.id')}${scope} ORDER BY b.name,b.id`,params);
  return rows.map(({slug,businessName,role,admin,googleSub,membershipId})=>({slug,businessName,panels:panelKinds(role,Number(admin)===1),googleSub,membershipId}));
}
async function customerPanels(conn,customerId){
  const memberships=await linkedPanelMemberships(conn,customerId);
  return memberships.map(({slug,businessName,panels})=>({slug,businessName,panels}));
}
async function memberAgenda(conn,member,{from,to,branchId},businessWide=false) {
  const start=instant(from),end=instant(to);
  if(end<=start || end-start>31*86400000) fail(400,'Ajanda aralığı en fazla 31 gün olmalı.');
  const staff=member.role==='staff' && !businessWide;
  const staffResource=` AND r.kind='staff' AND r.membership_id=? AND r.is_active AND EXISTS (
     SELECT 1 FROM branch_resources ba JOIN branches br ON br.business_id=ba.business_id AND br.id=ba.branch_id
     WHERE ba.business_id=ar.business_id AND ba.branch_id=ar.branch_id AND ba.resource_id=ar.resource_id AND ba.is_active AND br.is_active)`;
  const scope=staff ? ` AND EXISTS (SELECT 1 FROM appointment_item_resources ar JOIN resources r ON r.id=ar.resource_id AND r.business_id=ar.business_id
     WHERE ar.business_id=a.business_id AND ar.branch_id=a.branch_id AND ar.appointment_id=a.id AND ar.item_id=i.id${staffResource})`:'';
  const branchScope=branchId===undefined?'':' AND a.branch_id=?';
  const values=[member.business_id,end,start];
  if(staff) values.push(member.id);
  if(branchId!==undefined) values.push(branchId);
  const ownerFields=businessWide?`,i.offering_id offeringId,a.source,(a.status IN ('pending','confirmed') AND a.starts_at_utc>UTC_TIMESTAMP(6)) canManage,
    (a.status='confirmed' AND a.ends_at_utc<=UTC_TIMESTAMP(6)) canComplete,
    (SELECT ar.resource_id FROM appointment_item_resources ar
      JOIN resources r ON r.business_id=ar.business_id AND r.id=ar.resource_id
      WHERE ar.business_id=i.business_id AND ar.branch_id=i.branch_id
      AND ar.appointment_id=i.appointment_id AND ar.item_id=i.id AND r.kind='staff'
      ORDER BY ar.starts_at_utc,ar.resource_id LIMIT 1) primaryStaffId`:'';
  const rows=await conn.query(`SELECT a.id,a.branch_id branchId,a.version,a.status,i.id itemId,i.service_name serviceName${ownerFields},
     i.starts_at_utc startsAt,i.ends_at_utc endsAt,c.display_name customerName,c.phone_e164 phone
     FROM appointments a JOIN appointment_items i ON i.business_id=a.business_id AND i.branch_id=a.branch_id AND i.appointment_id=a.id
     LEFT JOIN customers c ON c.business_id=a.business_id AND c.id=a.customer_id
     WHERE a.business_id=? AND i.starts_at_utc<? AND i.ends_at_utc>?`+scope+branchScope+' ORDER BY i.starts_at_utc,a.id,i.position',values);
  const items=new Map(rows.map(row=>[String(row.itemId),{...row,staff:[]}]));
  if(items.size) {
    const assigned=await conn.query(`SELECT DISTINCT ar.item_id itemId,r.id,r.name
      FROM appointments a JOIN appointment_items i ON i.business_id=a.business_id AND i.branch_id=a.branch_id AND i.appointment_id=a.id
      JOIN appointment_item_resources ar ON ar.business_id=i.business_id AND ar.branch_id=i.branch_id AND ar.appointment_id=i.appointment_id AND ar.item_id=i.id
      JOIN resources r ON r.business_id=ar.business_id AND r.id=ar.resource_id
      WHERE a.business_id=? AND i.starts_at_utc<? AND i.ends_at_utc>? AND r.kind='staff'`+
      (staff?staffResource:'')+branchScope+' ORDER BY r.name',values);
    for(const row of assigned) items.get(String(row.itemId))?.staff.push({id:row.id,name:row.name});
  }
  return {appointments:[...items.values()]};
}
async function agenda(conn,token,range,browser) {
  return memberAgenda(conn,await authenticate(conn,token,browser),range);
}
module.exports={hashPassword,matches,verifyStaffPassword,passwordMemberships,linkedCustomer,replaceLinkedStaffSessions,staffSession,
  resumeStaffSession,latestBrowserMember,authenticate,agenda,memberAgenda,staffPanels,customerPanels,linkedPanelMemberships};
