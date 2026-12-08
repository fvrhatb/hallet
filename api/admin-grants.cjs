const {createHash}=require('node:crypto');
const {fail,id}=require('./common.cjs');
const {hasActiveMultiPlan}=require('./plan-benefits.cjs');

const fullAdminGrant=`(g.is_primary=1 OR NOT EXISTS (
  SELECT 1 FROM business_admin_delegations d WHERE d.business_id=g.business_id AND d.membership_id=g.membership_id))`;
const activeAdminGrant=`(${fullAdminGrant} OR EXISTS (
  SELECT 1 FROM business_admin_branch_permissions p JOIN branches br
    ON br.business_id=p.business_id AND br.id=p.branch_id AND br.is_active
  WHERE p.business_id=g.business_id AND p.membership_id=g.membership_id))`;

function branchPermission({branchId,agenda,cash,reports}) {
  return {branchId:String(branchId),agenda:Number(agenda)===1,cash:Number(cash)===1,reports:Number(reports)===1};
}

function permissionVersion(admin,permissions) {
  if(!admin) return null;
  if(!permissions) return 'full';
  const rows=permissions.map(({branchId,agenda,cash,reports,branchActive})=>
    [String(branchId),Number(agenda),Number(cash),Number(reports),Number(branchActive)]);
  rows.sort(([left],[right])=>left.localeCompare(right,'en'));
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

function storedBranchPermissions(conn,businessId,membershipId) {
  const lock=membershipId!==undefined;
  return conn.query(`SELECT p.membership_id membershipId,p.branch_id branchId,p.agenda,p.cash,p.reports,b.is_active branchActive
    FROM business_admin_branch_permissions p JOIN branches b ON b.business_id=p.business_id AND b.id=p.branch_id
    WHERE p.business_id=?${lock?' AND p.membership_id=?':''} ORDER BY p.membership_id,p.branch_id${lock?' FOR UPDATE':''}`,
    lock?[businessId,membershipId]:[businessId]);
}

async function readAdminAccess(conn,member,{lock=false}={}) {
  if(member.role==='owner') return {full:true,canManageAdmins:true,branches:null};
  if(member.role!=='staff') return null;
  const rows=await conn.query(`SELECT g.is_primary primaryGrant,d.membership_id IS NOT NULL scopedGrant,
    b.id branchId,p.agenda,p.cash,p.reports FROM business_admin_grants g
    LEFT JOIN business_admin_delegations d ON d.business_id=g.business_id AND d.membership_id=g.membership_id
    LEFT JOIN business_admin_branch_permissions p ON p.business_id=d.business_id AND p.membership_id=d.membership_id
    LEFT JOIN branches b ON b.business_id=p.business_id AND b.id=p.branch_id AND b.is_active
    WHERE g.business_id=? AND g.membership_id=? ORDER BY b.id`+(lock?' FOR UPDATE':''),[member.business_id,member.id]);
  const [grant]=rows;
  if(!grant) return null;
  const primary=Number(grant.primaryGrant)===1;
  if(primary || Number(grant.scopedGrant)!==1) return {full:true,canManageAdmins:primary,branches:null};
  // The delegation record stays in place when its last branch is deleted.
  const branches=rows.filter(row=>row.branchId!=null).map(branchPermission);
  return {full:false,canManageAdmins:false,branches};
}

async function canManageBusiness(conn,member) {
  const access=await readAdminAccess(conn,member);
  return Boolean(access && (access.full || access.branches.length));
}

async function adminMembers(conn,member) {
  const rows=await conn.query(`SELECT m.id membershipId,r.name,u.email_key email,
    g.membership_id IS NOT NULL admin,COALESCE(g.is_primary,0) primaryGrant,d.membership_id IS NOT NULL scopedGrant
    FROM memberships m JOIN users u ON u.id=m.user_id
    JOIN resources r ON r.business_id=m.business_id AND r.membership_id=m.id AND r.kind='staff'
    LEFT JOIN business_admin_grants g ON g.business_id=m.business_id AND g.membership_id=m.id
    LEFT JOIN business_admin_delegations d ON d.business_id=g.business_id AND d.membership_id=g.membership_id
    WHERE m.business_id=? AND m.role='staff' AND m.is_active AND (r.is_active OR g.membership_id IS NOT NULL)
    ORDER BY r.name,m.id`,[member.business_id]);
  const byMember=new Map();
  for(const row of rows) {
    if(Number(row.scopedGrant)===1 && Number(row.primaryGrant)!==1) byMember.set(String(row.membershipId),[]);
  }
  if(byMember.size) {
    const permissions=await storedBranchPermissions(conn,member.business_id);
    for(const row of permissions) byMember.get(String(row.membershipId))?.push(row);
  }
  return rows.map(row=>{
    const membershipId=String(row.membershipId);
    const admin=Number(row.admin)===1;
    const stored=byMember.get(membershipId);
    return {membershipId,name:row.name,email:row.email,admin,
      primary:Number(row.primaryGrant)===1,self:membershipId===String(member.id),
      permissions:stored?.filter(permission=>Number(permission.branchActive)===1).map(branchPermission)??null,
      permissionVersion:permissionVersion(admin,stored)
    };
  });
}

function parsePermissions(permissions) {
  if(!Array.isArray(permissions) || !permissions.length) fail(400,'En az bir şube yetkisi seçin.');
  const branchIds=new Set();
  return permissions.map(permission=>{
    const branchId=id(permission?.branchId);
    const {agenda,cash,reports}=permission;
    if(branchIds.has(branchId)) fail(400,'Her şube için tek bir yetki kaydı girin.');
    if([agenda,cash,reports].some(flag=>typeof flag!=='boolean') || !(agenda || cash || reports)) {
      fail(400,'Her şube için en az bir bölüm yetkisi seçin.');
    }
    branchIds.add(branchId);
    return {branchId,agenda,cash,reports};
  });
}

async function updateAdmin(conn,member,input) {
  const access=await readAdminAccess(conn,member,{lock:true});
  if(!access?.canManageAdmins) fail(403,'Bu işlem için yönetici atama yetkisi gerekli.');
  const membershipId=id(input.membershipId);
  if(typeof input.admin!=='boolean') fail(400,'Yönetim yetkisi seçimi gerekli.');
  const scope=[member.business_id,membershipId];
  const [target]=await conn.query(`SELECT m.id,r.is_active resourceActive,g.membership_id IS NOT NULL admin,
    g.is_primary primaryGrant,d.membership_id IS NOT NULL scopedGrant FROM memberships m
    JOIN resources r ON r.business_id=m.business_id AND r.membership_id=m.id AND r.kind='staff'
    LEFT JOIN business_admin_grants g ON g.business_id=m.business_id AND g.membership_id=m.id
    LEFT JOIN business_admin_delegations d ON d.business_id=g.business_id AND d.membership_id=g.membership_id
    WHERE m.business_id=? AND m.id=? AND m.role='staff' AND m.is_active FOR UPDATE`,scope);
  if(!target) fail(404,'Personel hesabı bulunamadı.');
  const admin=Number(target.admin)===1;
  const primary=Number(target.primaryGrant)===1;
  if(input.expectedVersion!==undefined) {
    const stored=admin && !primary && Number(target.scopedGrant)===1
      ?await storedBranchPermissions(conn,...scope):undefined;
    if(input.expectedVersion!==permissionVersion(admin,stored)) {
      fail(409,'Yönetim yetkileri değişti. Güncel yetkileri yeniden açın.');
    }
  }
  if(!admin && Number(target.resourceActive)!==1) fail(404,'Personel hesabı bulunamadı.');
  if(input.admin && input.permissions===undefined && admin) return {membershipId,admin:true};
  if(primary || String(member.id)===membershipId) fail(409,'Bu yönetim yetkisi panelden değiştirilemez.');
  if(!input.admin) {
    await conn.query('DELETE FROM business_admin_grants WHERE business_id=? AND membership_id=? AND is_primary=0',scope);
    return {membershipId,admin:false};
  }
  const permissions=parsePermissions(input.permissions);
  if(!await hasActiveMultiPlan(conn,member.business_id)) fail(403,'Şube yönetimi yetkileri için etkin Çok Şubeli paket gerekli.');
  const branchIds=permissions.map(permission=>permission.branchId);
  const branches=await conn.query(`SELECT id FROM branches WHERE business_id=? AND is_active
    AND id IN (${branchIds.map(()=>'?').join(',')}) FOR UPDATE`,[member.business_id,...branchIds]);
  if(branches.length!==branchIds.length) fail(400,'Yetkiler için işletmenizin etkin şubelerini seçin.');
  await conn.query(`INSERT INTO business_admin_grants (business_id,membership_id) VALUES (?,?)
    ON DUPLICATE KEY UPDATE membership_id=VALUES(membership_id)`,scope);
  await conn.query(`INSERT INTO business_admin_delegations (business_id,membership_id) VALUES (?,?)
    ON DUPLICATE KEY UPDATE membership_id=VALUES(membership_id)`,scope);
  await conn.query('DELETE FROM business_admin_branch_permissions WHERE business_id=? AND membership_id=?',scope);
  await conn.query(`INSERT INTO business_admin_branch_permissions (business_id,membership_id,branch_id,agenda,cash,reports)
    VALUES ${permissions.map(()=>'(?,?,?,?,?,?)').join(',')}`,
    permissions.flatMap(({branchId,agenda,cash,reports})=>[...scope,branchId,Number(agenda),Number(cash),Number(reports)]));
  return {membershipId,admin:true,permissions};
}

module.exports={canManageBusiness,readAdminAccess,adminMembers,updateAdmin,fullAdminGrant,activeAdminGrant};
