const assert = require('node:assert/strict');
const {createHash,createHmac} = require('node:crypto');
const test = require('node:test');
const {createServer} = require('../app.cjs');

const secret = 'test-only-secret-at-least-32-bytes';
const platformEmail = 'platform@example.test';
const platformPasswordHash = 's1$'+'0'.repeat(32)+'$'+'0'.repeat(128);
const digest = value => createHash('sha256').update(value).digest();
const platformKey = digest(JSON.stringify(['hallet-platform-admin-v1',platformEmail,platformPasswordHash,null]));
const signup = {
  email:'owner@example.test',code:'123456',plan:'starter',planRevision:0,period:'monthly',slug:'mimoza-studyo',
  name:'Mimoza Stüdyo',branch:'Merkez',address:'Merkez Caddesi',owner:'Deneme Sahibi',password:'test-only-strong-password'
};

async function signupServer(t, {rejectOwnerSession=false}={}) {
  const nonce = Buffer.alloc(16, 12);
  const codeHash = createHmac('sha256',secret).update('hallet-business-signup-v1\0owner@example.test\0')
    .update(nonce).update('123456').digest();
  const committed = {codeHash,attempts:0,users:[],businesses:[],memberships:[],onboarding:[],sessions:[],platformSessions:[]};
  const browsers = new Set();
  const key = value => Buffer.from(value).toString('hex');

  async function open() {
    let transaction;
    return {
      async end() {},
      async beginTransaction() {
        assert.equal(transaction,undefined);
        transaction = {...committed,users:[...committed.users],businesses:[...committed.businesses],
          memberships:[...committed.memberships],onboarding:[...committed.onboarding],sessions:[...committed.sessions],
          platformSessions:[...committed.platformSessions]};
      },
      async commit() { Object.assign(committed,transaction); transaction = undefined; },
      async rollback() { transaction = undefined; },
      async query(sql,args) {
        const data = transaction ?? committed;
        if (/^DELETE FROM (?:browser|staff)_auth_sessions WHERE expires_at/.test(sql)) return {};
        if (sql.startsWith('INSERT INTO browser_auth_sessions')) { browsers.add(key(args[0])); return {}; }
        if (sql.startsWith('UPDATE browser_auth_sessions')) return {affectedRows:Number(browsers.has(key(args[1])))};
        if (sql.startsWith('SELECT customer_token_hash')) return browsers.has(key(args[0])) ? [{customerTokenHash:null}] : [];
        if (sql.startsWith('SELECT NULL id,NULL email') && sql.includes('FROM platform_admin_sessions')) {
          const [tokenHash,browserId,operatorKey] = args;
          return data.platformSessions.some(row => row.tokenHash.equals(tokenHash) && row.browserId.equals(browserId) &&
            platformKey.equals(operatorKey)) ? [{id:null}] : [];
        }
        if (sql.startsWith('DELETE FROM platform_admin_sessions WHERE browser_id=? AND NOT EXISTS')) {
          const [browserId,userId,accountEmail,subject] = args;
          assert.ok(data.users.some(user => user.id === userId));
          assert.deepEqual([accountEmail,subject],[platformEmail,null]);
          const remaining = data.platformSessions.filter(row => !row.browserId.equals(browserId));
          const affectedRows = data.platformSessions.length - remaining.length;
          data.platformSessions = remaining;
          return {affectedRows};
        }
        if (sql.startsWith('DELETE s FROM platform_operator_sessions')) return {affectedRows:0};
        if (sql.includes('FROM business_email_challenges')) {
          return args[0] === signup.email ? [{nonce,codeHash:data.codeHash,attempts:data.attempts,expiresAt:new Date(Date.now()+60_000)}] : [];
        }
        if (sql.startsWith('UPDATE business_email_challenges SET attempts=')) { data.attempts++; return {}; }
        if (sql.startsWith('UPDATE business_email_challenges SET code_hash=NULL')) { data.codeHash = null; return {}; }
        if (sql.startsWith('INSERT INTO platform_plan_catalog')) return {};
        if (sql.includes('FROM platform_plan_catalog')) return [];
        if (sql.startsWith('INSERT INTO users')) { data.users.push({id:14n,passwordHash:args[1]}); return {insertId:14n}; }
        if (sql.startsWith('INSERT INTO businesses')) { data.businesses.push({id:31n,slug:args[0]}); return {insertId:31n}; }
        if (sql.startsWith('INSERT INTO memberships')) {
          data.memberships.push({id:57n,business_id:args[0],userId:args[1],role:sql.match(/'(owner|staff)'\)$/)?.[1]});
          return {insertId:57n};
        }
        if (/^INSERT INTO (?:user_accounts|branches|business_plan_selections)\b/.test(sql)) return {};
        if (sql.startsWith('INSERT INTO business_onboarding')) { data.onboarding.push(args[0]); return {}; }
        if (sql.startsWith('SELECT a.id FROM users a')) return data.users.filter(user => user.id === args[0]);
        if (sql.startsWith('INSERT INTO staff_auth_sessions')) {
          if (args.length === 2) {
            const original = data.sessions.find(session => session.tokenHash.equals(args[1]));
            if (!original) return {affectedRows:0};
            data.sessions.push({...original,tokenHash:args[0]});
            return {affectedRows:1};
          }
          const [tokenHash,membershipId,credentialHash,expiresIn,browserId] = args;
          if (rejectOwnerSession || !browsers.has(key(browserId))) return {affectedRows:0};
          assert.ok(data.memberships.some(member => member.id === membershipId));
          data.sessions.push({tokenHash,membershipId,credentialHash,expiresIn,browserId});
          return {affectedRows:1};
        }
        if (sql.startsWith('SELECT s.token_hash tokenHash')) {
          const [browser,slug] = args;
          return data.sessions.filter(session => session.browserId.equals(browser)).flatMap(session => {
            const member = data.memberships.find(row => row.id === session.membershipId);
            const business = data.businesses.find(row => row.id === member.business_id);
            if (business.slug !== slug) return [];
            const user = data.users.find(row => row.id === member.userId);
            const passwordHash = digest(user.passwordHash);
            return [{...member,slug,active:1,validCredential:Number(passwordHash.equals(session.credentialHash)),
              tokenHash:session.tokenHash,expiresIn:session.expiresIn}];
          });
        }
        throw Error('Unexpected SQL ' + sql);
      }
    };
  }

  const platformEnv = {HALLET_PLATFORM_ADMIN_EMAIL:platformEmail,HALLET_PLATFORM_ADMIN_PASSWORD_HASH:platformPasswordHash};
  const server = createServer({secret,open,platformEnv,integrationEnv:{},domainEnv:{}});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  function post(path, body, {cookie,source=origin}={}) {
    return fetch(origin+'/api/v1/'+path,{
      method:'POST',headers:{Origin:source,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},
      body:JSON.stringify(body)
    });
  }
  function addPlatformSession(browserCookie) {
    const token = Buffer.alloc(32,committed.platformSessions.length+1).toString('base64url');
    committed.platformSessions.push({tokenHash:digest(token),browserId:digest(browserCookie.split('=')[1])});
    return browserCookie+'; hallet_platform_session='+token;
  }
  async function platformOperator(cookie) {
    const response = await fetch(origin+'/api/v1/platform/session',{headers:{Cookie:cookie}});
    assert.equal(response.status,200);
    return (await response.json()).operator;
  }
  return {committed,post,addPlatformSession,platformOperator};
}

test('verified business signup lets the same browser resume the new owner panel', async t => {
  const {committed,post,addPlatformSession,platformOperator} = await signupServer(t);
  const panel = {panel:'owner',slug:'mimoza-studyo'};
  const crossOrigin = await post('business/signup',signup,{source:'https://other.example.test'});
  assert.equal(crossOrigin.status,403);
  assert.equal(crossOrigin.headers.get('set-cookie'),null);
  const prepared = await post('browser/session',{});
  assert.equal(prepared.status,200);
  const preparedCookie = prepared.headers.get('set-cookie').split(';')[0];
  const otherBrowser = await post('browser/session',{});
  const otherCookie = otherBrowser.headers.get('set-cookie').split(';')[0];
  const privilegedCookie = addPlatformSession(preparedCookie);
  const otherPrivilegedCookie = addPlatformSession(otherCookie);
  const wrongCode = await post('business/signup',{...signup,code:'654321'},{cookie:privilegedCookie});
  assert.equal(wrongCode.status,400);
  assert.equal(committed.sessions.length,0);
  assert.deepEqual(await platformOperator(privilegedCookie),{email:platformEmail});

  const created = await post('business/signup',signup,{cookie:privilegedCookie});
  assert.equal(created.status,201);
  assert.deepEqual(await created.json(),{slug:'mimoza-studyo'});
  const cookie = created.headers.get('set-cookie');
  assert.match(cookie ?? '',/^hallet_browser_session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax;/);
  assert.equal(cookie.split(';')[0],preparedCookie);
  assert.deepEqual(committed.onboarding,[31n]);
  assert.equal(await platformOperator(privilegedCookie),null);
  assert.deepEqual(await platformOperator(otherPrivilegedCookie),{email:platformEmail});

  const resumed = await post('staff/resume',panel,{cookie:preparedCookie});
  assert.equal(resumed.status,200);
  const {session} = await resumed.json();
  assert.equal(session?.slug,'mimoza-studyo');
  assert.equal(session?.role,'owner');
  assert.equal(session?.canManageBusiness,true);
  assert.match(session.accessToken,/^[\w-]{43}$/);
  const outsider = await post('staff/resume',panel,{cookie:otherCookie});
  assert.deepEqual(await outsider.json(),{session:null});
});

test('failed owner session creation rolls back the account and verification code', async t => {
  const {committed,post,addPlatformSession,platformOperator} = await signupServer(t,{rejectOwnerSession:true});
  const prepared = await post('browser/session',{});
  const cookie = addPlatformSession(prepared.headers.get('set-cookie').split(';')[0]);
  const response = await post('business/signup',signup,{cookie});
  assert.equal(response.status,401);
  assert.deepEqual(committed.users,[]);
  assert.deepEqual(committed.businesses,[]);
  assert.deepEqual(committed.onboarding,[]);
  assert.ok(committed.codeHash);
  assert.deepEqual(await platformOperator(cookie),{email:platformEmail});
});
