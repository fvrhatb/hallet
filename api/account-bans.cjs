// Locking reads need a current read of the ban as well as the outer account row.
function unbannedAccount(kind, accountId, lock=false){
  return `NOT EXISTS (SELECT 1 FROM platform_account_bans ban
    WHERE ban.account_kind='${kind}' AND ban.account_id=${accountId}${lock?' FOR UPDATE':''})`;
}

// These scopes come from the calling authentication flow.
async function lockActiveAccount(conn,kind,accountId,passwordHash){
  const table=kind==='customer'?'customer_accounts':'users';
  const credential=passwordHash===undefined?'':' AND a.password_hash=?';
  const params=passwordHash===undefined?[BigInt(accountId)]:[BigInt(accountId),passwordHash];
  const [account]=await conn.query(`SELECT a.id FROM ${table} a WHERE a.id=?
    AND ${unbannedAccount(kind,'a.id',true)}${credential} FOR UPDATE`,params);
  return Boolean(account);
}

module.exports={unbannedAccount,lockActiveAccount};
