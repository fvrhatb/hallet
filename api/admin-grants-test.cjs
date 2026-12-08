const test=require('node:test');
const assert=require('node:assert/strict');
const {adminMembers,canManageBusiness,readAdminAccess,updateAdmin}=require('./admin-grants.cjs');

const owner={id:1n,business_id:5n,role:'owner'};
const staff={id:8n,business_id:5n,role:'staff'};
const request={membershipId:'8',admin:true,permissions:[{branchId:'12',agenda:true,cash:false,reports:true}]};

function fixture({grant,branches=[12n],activeMulti=true,primaryActorId,resourceActive=true}={}) {
  let current=grant;
  const conn={async query(sql,params) {
    assert.equal(params[0],5n);
    if(sql.startsWith('SELECT') && sql.includes('FROM business_admin_grants')){
      if(params[1]===primaryActorId) return [{primaryGrant:1,scopedGrant:0,branchId:null}];
      if(String(params[1])!=='8' || !current)return [];
      const base={primaryGrant:current.primaryGrant,scopedGrant:Number(current.permissions!==null)};
      const rows=(current.permissions??[]).filter(p=>branches.includes(BigInt(p.branchId)));
      return rows.length?rows.map(p=>({...base,...p})): [{...base,branchId:null,agenda:null,cash:null,reports:null}];
    }
    if(sql.includes('FROM memberships m')){
      const row={id:8n,membershipId:8n,name:'Deniz',email:'deniz@example.com',admin:Number(Boolean(current)),resourceActive:Number(resourceActive),
        primaryGrant:current?.primaryGrant??null,scopedGrant:current?Number(current.permissions!==null):0};
      if(sql.includes('FOR UPDATE')) return params[1]==='8'?[row]:[];
      return resourceActive || current?[row]:[];
    }
    if(sql.includes('FROM business_subscription_periods')) return activeMulti?[{eligible:1}]:[];
    if(sql.includes('FROM branches')) return branches.filter(branch=>params.slice(1).includes(String(branch))).map(id=>({id}));
    if(sql.startsWith('SELECT') && sql.includes('FROM business_admin_branch_permissions')) return (current?.permissions??[])
      .map(p=>({...p,membershipId:8n,branchActive:Number(branches.includes(BigInt(p.branchId)))}));
    if(sql.startsWith('INSERT INTO business_admin_grants')) current??={primaryGrant:0,permissions:null};
    else if(sql.startsWith('INSERT INTO business_admin_delegations')) current.permissions??=[];
    else if(sql.startsWith('DELETE FROM business_admin_branch_permissions')) current.permissions=[];
    else if(sql.startsWith('INSERT INTO business_admin_branch_permissions')){
      for(let i=0;i<params.length;i+=6){
        const [, ,branchId,agenda,cash,reports]=params.slice(i,i+6);
        current.permissions.push({branchId:BigInt(branchId),agenda,cash,reports});
      }
    } else if(sql.startsWith('DELETE FROM business_admin_grants')) current=undefined;
    else throw new Error(`Unexpected query: ${sql}`);
    return {affectedRows:1};
  }};
  return conn;
}

test('a scoped manager retains scope with no active branch permissions',async()=>{
  const conn=fixture({grant:{primaryGrant:0,permissions:request.permissions},branches:[]});
  assert.equal(await canManageBusiness(conn,staff),false);
  assert.deepEqual(await readAdminAccess(conn,staff),{full:false,canManageAdmins:false,branches:[]});
  assert.deepEqual((await adminMembers(conn,owner))[0].permissions,[]);
});

test('a legacy grant keeps full access while only a primary grant can manage admins',async()=>{
  for(const primaryGrant of [0,1]){
    const conn=fixture({grant:{primaryGrant,permissions:null}});
    assert.deepEqual(await readAdminAccess(conn,staff),{full:true,canManageAdmins:Boolean(primaryGrant),branches:null});
    const [listed]=await adminMembers(conn,owner);
    assert.equal(listed.permissions,null);
    assert.equal(listed.permissionVersion,'full');
  }
});

test('an existing grant keeps its access when no permissions are supplied',async()=>{
  for(const permissions of [null,request.permissions]){
    const conn=fixture({grant:{primaryGrant:0,permissions},activeMulti:false});
    assert.deepEqual(await updateAdmin(conn,owner,{membershipId:'8',admin:true}),{membershipId:'8',admin:true});
    assert.deepEqual((await readAdminAccess(conn,staff)).branches,permissions);
  }
});

test('scoped grants persist, support replacement and can be revoked',async()=>{
  const conn=fixture({branches:[12n,13n]});
  assert.deepEqual(await updateAdmin(conn,owner,request),request);
  assert.deepEqual(await readAdminAccess(conn,staff),{full:false,canManageAdmins:false,branches:request.permissions});
  assert.deepEqual((await adminMembers(conn,owner))[0].permissions,request.permissions);
  const permissions=[{branchId:'13',agenda:false,cash:true,reports:false}];
  await updateAdmin(conn,owner,{...request,permissions});
  assert.deepEqual(await readAdminAccess(conn,staff),{full:false,canManageAdmins:false,branches:permissions});
  await updateAdmin(conn,owner,{membershipId:'8',admin:false});
  assert.equal(await readAdminAccess(conn,staff),null);
});

test('a stale form cannot recreate a revoked grant',async()=>{
  for(const resourceActive of [true,false]){
    const conn=fixture({grant:{primaryGrant:0,permissions:request.permissions},resourceActive});
    const [{permissionVersion}]=await adminMembers(conn,owner);
    await updateAdmin(conn,owner,{membershipId:'8',admin:false});
    await assert.rejects(updateAdmin(conn,owner,{...request,expectedVersion:permissionVersion}),{status:409});
    assert.equal(await readAdminAccess(conn,staff),null);
  }
});

test('an edit with the listed permission version saves and changes the version',async()=>{
  const conn=fixture({grant:{primaryGrant:0,permissions:request.permissions}});
  const [{permissionVersion}]=await adminMembers(conn,owner);
  const permissions=[{branchId:'12',agenda:false,cash:true,reports:false}];
  await updateAdmin(conn,owner,{...request,permissions,expectedVersion:permissionVersion});
  assert.deepEqual((await readAdminAccess(conn,staff)).branches,permissions);
  const [saved]=await adminMembers(conn,owner);
  assert.notEqual(saved.permissionVersion,permissionVersion);
  await assert.rejects(updateAdmin(conn,owner,{membershipId:'8',admin:false,expectedVersion:permissionVersion}),{status:409});
});

test('a new grant accepts a null version but a scoped grant with no active branches does not',async()=>{
  const fresh=fixture();
  assert.equal((await adminMembers(fresh,owner))[0].permissionVersion,null);
  await updateAdmin(fresh,owner,{...request,expectedVersion:null});
  const scoped=fixture({grant:{primaryGrant:0,permissions:[]}});
  assert.deepEqual((await adminMembers(scoped,owner))[0].permissions,[]);
  await assert.rejects(updateAdmin(scoped,owner,{...request,expectedVersion:null}),{status:409});
});

test('creating or editing a grant requires an active multi term but revocation still works',async()=>{
  const conn=fixture({grant:{primaryGrant:0,permissions:request.permissions},activeMulti:false});
  await assert.rejects(updateAdmin(conn,owner,request),{status:403});
  await updateAdmin(conn,owner,{membershipId:'8',admin:false});
  assert.equal(await readAdminAccess(conn,staff),null);
});

test('new grants require distinct active branches and at least one boolean permission per branch',async()=>{
  const branch=request.permissions[0];
  for(const permissions of [undefined,[],[branch,{...branch,branchId:12}],[{...branch,branchId:'01'}],
    [{...branch,branchId:'13'}],[{...branch,agenda:1}],[{...branch,agenda:false,reports:false}]]){
    const conn=fixture();
    await assert.rejects(updateAdmin(conn,owner,{...request,permissions}),{status:400});
  }
});

test('existing primary grants cannot be revoked or re-scoped',async()=>{
  const conn=fixture({grant:{primaryGrant:1,permissions:null}});
  await assert.rejects(updateAdmin(conn,owner,request),{status:409});
  await assert.rejects(updateAdmin(conn,owner,{membershipId:'8',admin:false}),{status:409});
});

test('a primary manager can assign branch permissions to another staff member',async()=>{
  const conn=fixture({primaryActorId:3n});
  await updateAdmin(conn,{...staff,id:3n},request);
  assert.deepEqual((await readAdminAccess(conn,staff)).branches,request.permissions);
});

test('a legacy or delegated manager cannot grant management access',async()=>{
  for(const permissions of [null,request.permissions]){
    const conn=fixture({grant:{primaryGrant:0,permissions}});
    await assert.rejects(updateAdmin(conn,staff,request),{status:403});
  }
});
