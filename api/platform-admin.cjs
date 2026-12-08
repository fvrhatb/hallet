const {randomBytes}=require('node:crypto');
const {fail,id,transaction}=require('./common.cjs');
const {matches,staffSession}=require('./staff.cjs');
const {activeAdminGrant}=require('./admin-grants.cjs');
const {normalizeGoogleEmail,profileAvatarFields,linkedAvatarQuery}=require('./account.cjs');
const {unbannedAccount}=require('./account-bans.cjs');
const {readCustomerSession,setCustomerSession}=require('./customer-account.cjs');
const {browserId,ensureBrowser,requireBrowser,readCookieToken,writeCookie,sessionDigest}=require('./browser-auth.cjs');
const {platformDate,defaultDueDays,renewalDueCondition}=require('./platform-subscriptions.cjs');
const {parseOperatorPermissions}=require('./platform-permissions.cjs');
const {plans}=require('../public/landing/plans.js');

const cookieName='hallet_platform_session';
const lifetime=4*3600;
const pageSize=30;
const validGoogleSubject=/^[\x21-\x7e]{1,255}$/;
const normalizeEmail=value=>normalizeGoogleEmail(value) ?? (typeof value==='string'?value.trim().toLowerCase():'');

function readConfig(env){
  const email=normalizeEmail(env.HALLET_PLATFORM_ADMIN_EMAIL);
  if(email.length>254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return null;
  const hash=env.HALLET_PLATFORM_ADMIN_PASSWORD_HASH;
  const subject=env.HALLET_PLATFORM_ADMIN_GOOGLE_SUB;
  const passwordHash=typeof hash==='string' && /^s1\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(hash)?hash:null;
  const googleSub=typeof subject==='string' && validGoogleSubject.test(subject)?subject:null;
  if(!passwordHash && !googleSub)return null;
  return {email,passwordHash,googleSub,
    key:sessionDigest(JSON.stringify(['hallet-platform-admin-v1',email,passwordHash,googleSub])),
    credentialKey:sessionDigest(JSON.stringify(['hallet-platform-primary-credential-v1',email]))};
}

function createPlatformAdmin(env=process.env){
  const config=readConfig(env);
  const tokenFor=req=>readCookieToken(req,cookieName);
  const clearCookie=(req,res)=>writeCookie(req,res,cookieName,'',0);
  const configured=Boolean(config);
  const linkedIdentity=config?.googleSub?[config.email,config.googleSub]:null;

  function isProtectedAccount({email,googleEmail,googleSub}){
    return configured && (normalizeEmail(email)===config.email || normalizeEmail(googleEmail)===config.email ||
      (config.googleSub!==null && googleSub===config.googleSub));
  }

  function delegatedOperator(row){
    return {id:String(row.id),email:row.email,name:row.name,permissions:parseOperatorPermissions(row.permissions)};
  }

  async function operatorWithAvatar(conn,profile,subject){
    if(!subject)return profile;
    const [photo]=await conn.query(linkedAvatarQuery('?','?'),[profile.email,subject]);
    return {...profile,...profileAvatarFields(photo?.avatarPng)};
  }

  async function passwordAccount(conn,{email,accountId,lock=false}){
    if(!config)return null;
    const address=normalizeEmail(email);
    const lookupById=accountId!==undefined;
    const locking=lock?' FOR UPDATE':'';
    if(lookupById?accountId==='0':address===config.email){
      if(lock){
        // Give the environment fallback a row lock before the first override exists.
        await conn.query(`INSERT INTO platform_primary_credentials (config_key,password_hash) VALUES (?,NULL)
          ON DUPLICATE KEY UPDATE config_key=config_key`,[config.credentialKey]);
      }
      const [row]=await conn.query('SELECT password_hash passwordHash FROM platform_primary_credentials WHERE config_key=?'+locking,
        [config.credentialKey]);
      return {id:'0',email:config.email,passwordHash:row?.passwordHash??config.passwordHash,
        revision:sessionDigest(JSON.stringify([config.key.toString('hex'),row?.passwordHash??null])).toString('hex')};
    }
    const lookup=lookupById?BigInt(id(accountId)):normalizeGoogleEmail(address);
    if(lookup===null)return null;
    const [row]=await conn.query(`SELECT o.id,o.email,o.name,o.permissions_json permissions,o.google_sub googleSub,o.revision,
      c.password_hash passwordHash FROM platform_operators o LEFT JOIN platform_operator_credentials c ON c.operator_id=o.id
      WHERE ${lookupById?'o.id':'o.email'}=? AND o.is_active=1 AND o.email<>?
        AND (o.google_sub IS NULL OR NOT (o.google_sub <=> ?))`+locking,[lookup,config.email,config.googleSub]);
    if(!row)return null;
    return {...row,id:String(row.id),revision:sessionDigest(JSON.stringify(
      [config.key.toString('hex'),String(row.id),row.email,String(row.revision),row.googleSub,row.passwordHash])).toString('hex')};
  }

  async function lookupResetAccount(conn,options){
    const account=await passwordAccount(conn,options);
    if(!account)return null;
    const {id,email,revision}=account;
    return {id,email,revision};
  }

  async function hasPrimaryPassword(conn){
    const account=await passwordAccount(conn,{accountId:'0'});
    return Boolean(account?.passwordHash);
  }

  async function revokePrimaryLinkedSessions(conn){
    if(!linkedIdentity)return;
    const scope=[config.key,...linkedIdentity];
    const active='p.operator_key=? AND p.expires_at>UTC_TIMESTAMP(6) AND h.expires_at>UTC_TIMESTAMP(6) AND s.expires_at>UTC_TIMESTAMP(6)';
    await conn.query(`DELETE s FROM staff_auth_sessions s JOIN platform_admin_sessions p ON p.browser_id=s.browser_id
      JOIN browser_auth_sessions h ON h.id=p.browser_id JOIN memberships m ON m.id=s.membership_id
      JOIN user_accounts a ON a.user_id=m.user_id WHERE ${active} AND a.google_email=? AND a.google_sub=?`,scope);
    await conn.query(`DELETE s FROM customer_sessions s JOIN browser_auth_sessions h ON h.customer_token_hash=s.token_hash
      JOIN platform_admin_sessions p ON p.browser_id=h.id JOIN customer_accounts c ON c.id=s.customer_id
      WHERE ${active} AND c.email=? AND c.google_sub=?`,scope);
  }

  async function setResetPassword(conn,account,newHash){
    if(account.id==='0'){
      await conn.query('UPDATE platform_primary_credentials SET password_hash=? WHERE config_key=?',[newHash,config.credentialKey]);
      await revokePrimaryLinkedSessions(conn);
      await conn.query('DELETE FROM platform_admin_sessions WHERE operator_key=?',[config.key]);
    }else{
      const operatorId=BigInt(account.id);
      await conn.query(`INSERT INTO platform_operator_credentials (operator_id,password_hash) VALUES (?,?)
        ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash)`,[operatorId,newHash]);
      await conn.query('DELETE FROM platform_operator_sessions WHERE operator_id=?',[operatorId]);
    }
  }

  async function operator(conn,req,{includeAvatar=false}={}){
    const token=tokenFor(req),browser=browserId(req);
    if(!config || !token || !browser)return null;
    const credentials=[sessionDigest(token),browser,config.key];
    const [session]=await conn.query(`SELECT NULL id,NULL email,NULL name,NULL permissions,NULL googleSub
      FROM platform_admin_sessions s JOIN browser_auth_sessions h ON h.id=s.browser_id
      WHERE s.token_hash=? AND h.id=? AND s.operator_key=? AND s.expires_at>UTC_TIMESTAMP(6) AND h.expires_at>UTC_TIMESTAMP(6)
      UNION ALL
      SELECT o.id,o.email,o.name,o.permissions_json permissions,o.google_sub googleSub FROM platform_operator_sessions s
      JOIN browser_auth_sessions h ON h.id=s.browser_id JOIN platform_operators o ON o.id=s.operator_id
      LEFT JOIN platform_operator_credentials c ON c.operator_id=o.id
      WHERE s.token_hash=? AND h.id=? AND s.operator_key=? AND s.expires_at>UTC_TIMESTAMP(6) AND h.expires_at>UTC_TIMESTAMP(6)
        AND o.is_active=1 AND (o.google_sub IS NOT NULL OR c.operator_id IS NOT NULL)
        AND o.email<>? AND (o.google_sub IS NULL OR NOT (o.google_sub <=> ?))
      ORDER BY id LIMIT 1`,[...credentials,...credentials,config.email,config.googleSub]);
    if(!session)return null;
    const profile=session.id==null?{email:config.email}:delegatedOperator(session);
    return includeAvatar?operatorWithAvatar(conn,profile,session.id==null?config.googleSub:session.googleSub):profile;
  }

  async function rotatePlatformToken(conn,req,browser,{switchingToDelegate=false}={}){
    if(switchingToDelegate){
      await conn.query('DELETE FROM platform_admin_sessions WHERE browser_id=? AND operator_key=?',[browser,config.key]);
      // A primary customer's or staff member's session can outlive the platform cookie.
      await clearLinkedSessions(conn,browser);
    }
    const previous=tokenFor(req);
    if(!previous)return;
    const keys=[sessionDigest(previous),browser];
    if(!switchingToDelegate)await conn.query('DELETE FROM platform_admin_sessions WHERE token_hash=? AND browser_id=?',keys);
    await conn.query('DELETE FROM platform_operator_sessions WHERE token_hash=? AND browser_id=?',keys);
  }

  async function issueSession(conn,req,res,browser,checkCredential){
    const token=randomBytes(32).toString('base64url');
    const openSessions=async()=>{
      if(checkCredential)await checkCredential();
      await rotatePlatformToken(conn,req,browser);
      await conn.query('DELETE FROM platform_admin_sessions WHERE expires_at<=UTC_TIMESTAMP(6) LIMIT 100');
      await conn.query(`INSERT INTO platform_admin_sessions (token_hash,browser_id,operator_key,expires_at)
        VALUES (?,?,?,TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)))`,[sessionDigest(token),browser,config.key,lifetime]);
      if(linkedIdentity){
        const members=await panelMemberships(conn,true);
        for(const member of members)await staffSession(conn,member,browser,false);
      }
    };
    const customer=linkedIdentity?await linkedCustomer(conn):null;
    const activeCustomer=customer?await readCustomerSession(conn,req):null;
    const customerCookie=customer && activeCustomer?.id!==String(customer.id)
      ? await setCustomerSession(conn,req,res,customer.id,browser,{allowUnavailable:true,onOpen:openSessions})
      : null;
    if(!customerCookie)await transaction(conn,async()=>{
      await requireBrowser(conn,browser,true);
      await openSessions();
    });
    writeCookie(req,res,cookieName,token,lifetime);
    return {email:config.email};
  }

  async function signInPassword(conn,req,res,input,{includeAvatar=false}={}){
    if(!config)fail(503,'Hallet yönetiminde parola girişi hazır değil.');
    if(typeof input.email!=='string' || input.email.length>254 || typeof input.password!=='string' || input.password.length>256){
      fail(400,'Geçerli e-posta ve parola gerekli.');
    }
    const candidate=await passwordAccount(conn,{email:input.email});
    if(!await matches(input.password,candidate?.passwordHash))fail(401,'E-posta veya parola hatalı.');
    const browser=await ensureBrowser(conn,req,res);
    const checkCredential=async()=>{
      const current=await passwordAccount(conn,{accountId:candidate.id,lock:true});
      if(current?.revision!==candidate.revision)fail(401,'E-posta veya parola hatalı.');
      return current;
    };
    if(candidate.id==='0'){
      const profile=await issueSession(conn,req,res,browser,checkCredential);
      return includeAvatar?operatorWithAvatar(conn,profile,config.googleSub):profile;
    }
    const {token,current}=await transaction(conn,async()=>{
      await requireBrowser(conn,browser,true);
      const current=await checkCredential();
      return {token:await issueDelegatedSession(conn,req,browser,current),current};
    });
    writeCookie(req,res,cookieName,token,lifetime);
    const profile=delegatedOperator(current);
    return includeAvatar?operatorWithAvatar(conn,profile,current.googleSub):profile;
  }

  async function issueDelegatedSession(conn,req,browser,candidate){
    const token=randomBytes(32).toString('base64url');
    const operatorId=BigInt(candidate.id);
    await conn.query('UPDATE platform_operators SET last_login_at_utc=UTC_TIMESTAMP(6) WHERE id=?',[operatorId]);
    await rotatePlatformToken(conn,req,browser,{switchingToDelegate:true});
    await conn.query('DELETE FROM platform_operator_sessions WHERE expires_at<=UTC_TIMESTAMP(6) LIMIT 100');
    await conn.query(`INSERT INTO platform_operator_sessions (token_hash,browser_id,operator_id,operator_key,expires_at)
      VALUES (?,?,?,?,TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)))`,[sessionDigest(token),browser,operatorId,config.key,lifetime]);
    return token;
  }

  async function signInGoogle(conn,req,res,identity,browser){
    if(!config || typeof identity?.sub!=='string' || !validGoogleSubject.test(identity.sub))return null;
    const email=normalizeEmail(identity.email);
    if(config.googleSub && email===config.email && identity.sub===config.googleSub)return issueSession(conn,req,res,browser);
    if(!browser || identity.linkEmail!==true || !normalizeGoogleEmail(email) || email===config.email || identity.sub===config.googleSub)return null;
    const session=await transaction(conn,async()=>{
      await requireBrowser(conn,browser,true);
      const [candidate]=await conn.query(`SELECT id,email,name,google_sub googleSub,permissions_json permissions
        FROM platform_operators WHERE email=? AND is_active=1 FOR UPDATE`,[email]);
      if(!candidate || (candidate.googleSub!==null && candidate.googleSub!==identity.sub))return null;
      try {
        if(candidate.googleSub===null)await conn.query('UPDATE platform_operators SET google_sub=? WHERE id=?',[identity.sub,candidate.id]);
      } catch(error) {
        if(error.errno===1062)return null;
        throw error;
      }
      return {token:await issueDelegatedSession(conn,req,browser,candidate),operator:delegatedOperator(candidate)};
    });
    if(session)writeCookie(req,res,cookieName,session.token,lifetime);
    return session?.operator??null;
  }

  async function reconcileCustomer(conn,browser,customerId){
    if(!config)return;
    const deleted=await conn.query(`DELETE FROM platform_admin_sessions WHERE browser_id=? AND NOT EXISTS (
      SELECT 1 FROM customer_accounts WHERE id=? AND email=? AND google_sub=?)`,[browser,BigInt(customerId),config.email,config.googleSub]);
    if(deleted.affectedRows)await clearLinkedSessions(conn,browser);
    await conn.query(`DELETE s FROM platform_operator_sessions s JOIN platform_operators o ON o.id=s.operator_id
      WHERE s.browser_id=? AND s.operator_key=? AND NOT EXISTS (
        SELECT 1 FROM customer_accounts c WHERE c.id=? AND c.email=o.email AND c.google_sub=o.google_sub)`,
      [browser,config.key,BigInt(customerId)]);
  }

  async function reconcileStaff(conn,browser,userId){
    if(!config)return;
    await requireBrowser(conn,browser,true);
    const deleted=await conn.query(`DELETE FROM platform_admin_sessions WHERE browser_id=? AND NOT EXISTS (
      SELECT 1 FROM user_accounts WHERE user_id=? AND google_email=? AND google_sub=?)`,[browser,userId,config.email,config.googleSub]);
    if(deleted.affectedRows)await clearLinkedSessions(conn,browser);
    await conn.query(`DELETE s FROM platform_operator_sessions s JOIN platform_operators o ON o.id=s.operator_id
      WHERE s.browser_id=? AND s.operator_key=? AND NOT EXISTS (
        SELECT 1 FROM user_accounts a WHERE a.user_id=? AND a.google_email=o.email AND a.google_sub=o.google_sub)`,
      [browser,config.key,userId]);
  }

  async function clearLinkedSessions(conn,browser){
    if(!linkedIdentity)return;
    await conn.query(`DELETE s FROM staff_auth_sessions s JOIN memberships m ON m.id=s.membership_id
      JOIN user_accounts a ON a.user_id=m.user_id WHERE s.browser_id=? AND a.google_email=? AND a.google_sub=?`,[browser,...linkedIdentity]);
    const removed=await conn.query(`DELETE s FROM customer_sessions s JOIN browser_auth_sessions h ON h.customer_token_hash=s.token_hash
      JOIN customer_accounts c ON c.id=s.customer_id WHERE h.id=? AND c.email=? AND c.google_sub=?`,[browser,...linkedIdentity]);
    if(removed.affectedRows)await conn.query('UPDATE browser_auth_sessions SET customer_token_hash=NULL WHERE id=?',[browser]);
  }

  async function canAccess(conn,req){
    if(await operator(conn,req))return true;
    if(!config?.googleSub)return false;
    const customer=await readCustomerSession(conn,req);
    if(customer?.email===config.email){
      const [verified]=await conn.query(`SELECT 1 FROM customer_accounts WHERE id=? AND email=? AND google_sub=?
        AND ${unbannedAccount('customer','customer_accounts.id')}`,
        [BigInt(customer.id),config.email,config.googleSub]);
      if(verified)return true;
    }
    const browser=browserId(req);
    if(!browser)return false;
    const [staff]=await conn.query(`SELECT 1 FROM staff_auth_sessions s JOIN browser_auth_sessions h ON h.id=s.browser_id
      JOIN memberships m ON m.id=s.membership_id JOIN businesses b ON b.id=m.business_id
      JOIN users u ON u.id=m.user_id JOIN user_accounts a ON a.user_id=u.id
      WHERE h.id=? AND h.expires_at>UTC_TIMESTAMP(6) AND s.expires_at>UTC_TIMESTAMP(6)
        AND m.is_active AND b.is_active AND s.credential_hash=UNHEX(SHA2(u.password_hash,256))
        AND a.google_email=? AND a.google_sub=? AND ${unbannedAccount('staff','u.id')} LIMIT 1`,[browser,config.email,config.googleSub]);
    return Boolean(staff);
  }

  async function linkedCustomer(conn){
    const [customer]=await conn.query(`SELECT id FROM customer_accounts WHERE email=? AND google_sub=?
      AND ${unbannedAccount('customer','customer_accounts.id')}`,linkedIdentity);
    return customer;
  }

  function panelMemberships(conn,lock=false){
    return conn.query(`SELECT m.id,u.password_hash,b.slug,b.name businessName,m.role,(g.membership_id IS NOT NULL AND ${activeAdminGrant}) admin
      FROM user_accounts a JOIN memberships m ON m.user_id=a.user_id JOIN users u ON u.id=m.user_id
      JOIN businesses b ON b.id=m.business_id LEFT JOIN business_admin_grants g ON (g.business_id,g.membership_id)=(m.business_id,m.id)
      WHERE a.google_email=? AND a.google_sub=? AND m.is_active AND b.is_active AND u.password_hash IS NOT NULL
        AND m.role IN ('owner','staff') AND ${unbannedAccount('staff','u.id',lock)} ORDER BY b.name,b.id`+(lock?' FOR UPDATE':''),linkedIdentity);
  }

  async function panelLinks(conn,operator){
    if(operator?.email!==config?.email || operator?.id || !linkedIdentity)return {customer:false,businesses:[]};
    const customer=await linkedCustomer(conn),rows=await panelMemberships(conn);
    return {customer:Boolean(customer),businesses:rows.map(({slug,businessName,role,admin})=>({slug,businessName,
      panels:role==='owner'?['owner']:Number(admin)===1?['admin','staff']:['staff']}))};
  }

  return {configured,passwordConfigured:Boolean(config?.passwordHash),googleConfigured:configured,
    primaryEmail:config?.email??null,primaryGoogleConfigured:Boolean(config?.googleSub),
    tokenFor,clearCookie,operator,signInPassword,signInGoogle,canAccess,panelLinks,reconcileCustomer,reconcileStaff,isProtectedAccount,
    lookupResetAccount,setResetPassword,hasPrimaryPassword};
}

async function platformOverview(conn){
  const today=platformDate(),asOf=today.toISODate();
  const [row]=await conn.query(`SELECT COUNT(*) businesses,COALESCE(SUM(b.is_active),0) activeBusinesses,
    COUNT(t.business_id) activeSubscriptions,COALESCE(SUM(${renewalDueCondition('?')}),0) renewalsDue
    FROM businesses b LEFT JOIN (SELECT business_id,MAX(ends_on) ends_on FROM business_subscription_periods
      WHERE starts_on<=? AND ends_on>? GROUP BY business_id) t ON t.business_id=b.id`,[today.plus({days:defaultDueDays}).toISODate(),asOf,asOf]);
  const metrics=Object.fromEntries(['businesses','activeBusinesses','activeSubscriptions','renewalsDue'].map(key=>[key,Number(row[key])]));
  return {asOf,metrics};
}

async function platformBusinesses(conn,{q='',before}){
  if(typeof q!=='string' || q.trim().length>100)fail(400,'Arama en fazla 100 karakter olabilir.');
  const search=q.trim(),today=platformDate().toISODate();
  const filters=[],args=[today,today,today,today,today,today];
  if(search){filters.push('(LOCATE(?,b.name)>0 OR LOCATE(?,b.slug)>0)');args.push(search,search);}
  if(before!==undefined){filters.push('b.id<?');args.push(BigInt(id(before)));}
  const where=filters.length?' WHERE '+filters.join(' AND '):'';
  const rows=await conn.query(`SELECT b.id,b.slug,b.name,b.is_active active,
    (SELECT COUNT(*) FROM branches br WHERE br.business_id=b.id) branchCount,
    COALESCE(t.plan_code,p.plan_code) planCode,COALESCE(t.billing_period,p.billing_period) period,
    CASE WHEN t.id IS NULL THEN 'none' WHEN t.starts_on>? THEN 'scheduled' WHEN t.ends_on>? THEN 'active' ELSE 'ended' END subscriptionStatus,
    DATE_FORMAT(t.ends_on,'%Y-%m-%d') endsOn
    FROM businesses b LEFT JOIN business_plan_selections p ON p.business_id=b.id
    LEFT JOIN business_subscription_periods t ON t.id=(SELECT s.id FROM business_subscription_periods s WHERE s.business_id=b.id
      ORDER BY CASE WHEN s.starts_on<=? AND s.ends_on>? THEN 0 WHEN s.starts_on>? THEN 1 ELSE 2 END,
        CASE WHEN s.starts_on>? THEN s.starts_on END ASC,s.ends_on DESC LIMIT 1)${where}
    ORDER BY b.id DESC LIMIT ${pageSize+1}`,args);
  const businesses=rows.slice(0,pageSize).map(({id,slug,name,active,branchCount,planCode,period,subscriptionStatus,endsOn})=>({
    id:String(id),slug,name,active:Number(active)===1,branchCount:Number(branchCount),planName:Object.hasOwn(plans,planCode)?plans[planCode].name:planCode??null,
    period:period??null,subscriptionStatus,endsOn:endsOn??null}));
  return {businesses,nextCursor:rows.length>pageSize?businesses.at(-1).id:null};
}

module.exports={createPlatformAdmin,platformOverview,platformBusinesses};
