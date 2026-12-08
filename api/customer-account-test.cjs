const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash,createHmac} = require('node:crypto');
const nodemailer = require('nodemailer');
const customer = require('./customer-account.cjs');
const {hashPassword} = require('./staff.cjs');
const {createVerificationMailer} = require('./mailer.cjs');

const email = 'customer@example.test';
const password = 'example-password-123';
const secret = 'verification-test-secret';

function fixture() {
  const accounts = new Map();
  const challenges = new Map();
  const sessions = new Map();
  const bans = new Set();
  const photos = new Map();
  const visible = (sql, rows) => rows.filter(account => !sql.includes("ban.account_kind='customer'") || !bans.has(account.id));
  let sequence = 0n;
  let inTransaction = false;
  let snapshot;

  function insertAccount(address, fields) {
    const id = ++sequence;
    const account = {id, email: address, firstName: null, lastName: null, phone: null, ...fields};
    accounts.set(address, account);
    return account;
  }

  const conn = {
    async beginTransaction() {
      assert.equal(inTransaction, false);
      inTransaction = true;
      snapshot = [accounts, challenges, sessions].map(rows => new Map(
        [...rows].map(([key, value]) => [key, {...value}])
      ));
    },
    async commit() {
      assert.equal(inTransaction, true);
      inTransaction = false;
    },
    async rollback() {
      assert.equal(inTransaction, true);
      inTransaction = false;
      for (const [index, rows] of [accounts, challenges, sessions].entries()) {
        rows.clear();
        for (const [key, value] of snapshot[index]) rows.set(key, value);
      }
    },
    async query(sql, args) {
      const [first, second, third, fourth, fifth, sixth] = args;
      if (sql.includes('INSERT INTO customer_email_challenges')) {
        assert.ok(inTransaction);
        if (!challenges.has(first)) challenges.set(first, {sendCount: 0, attempts: 0});
        return {};
      }
      if (sql.includes('FROM customer_email_challenges')) {
        assert.ok(inTransaction);
        return challenges.has(first) ? [{...challenges.get(first)}] : [];
      }
      if (sql.includes('SET nonce=?')) {
        assert.ok(inTransaction);
        const [nonce, codeHash, expiresAt, sentAt, windowStart, sendCount, address] = args;
        challenges.set(address, {nonce, codeHash, expiresAt, sentAt, windowStart, sendCount, attempts: 0});
        return {};
      }
      if (sql.includes('SET attempts=attempts+1')) {
        assert.ok(inTransaction);
        challenges.get(first).attempts++;
        return {};
      }
      if (sql.includes('SET code_hash=NULL')) {
        const challenge = challenges.get(first);
        if (!second || challenge?.nonce.equals(second)) challenge.codeHash = null;
        return {};
      }
      if (sql.includes('INSERT INTO customer_accounts (email,password_hash)')) {
        assert.ok(inTransaction);
        if (accounts.has(first)) throw Object.assign(new Error('Duplicate email'), {errno: 1062});
        return {insertId: insertAccount(first, {passwordHash: second}).id};
      }
      if (sql.includes('INSERT INTO customer_accounts (email,google_sub)')) {
        const linked = [...accounts.values()].find(account => account.googleSub === second);
        const existing = accounts.get(first);
        if (!linked && !existing) insertAccount(first, {googleSub: second});
        else if (!linked && !existing.googleSub && third) existing.googleSub = second;
        return {};
      }
      if (sql.includes('FROM customer_accounts a WHERE a.google_sub=?')) {
        return visible(sql, [...accounts.values()].filter(account => account.googleSub === first));
      }
      if (sql.includes('FROM customer_accounts a WHERE a.email=?')) {
        return visible(sql, accounts.has(first) ? [accounts.get(first)] : []);
      }
      if (sql.includes('FROM customer_accounts a WHERE a.id=?')) {
        return visible(sql, [...accounts.values()].filter(account => account.id === first));
      }
      if (sql.includes('UPDATE customer_accounts SET first_name=')) {
        const account = [...accounts.values()].find(item => item.id === fourth);
        if (account) Object.assign(account, {firstName: first, lastName: second, phone: third});
        return {};
      }
      if (sql.includes('INSERT INTO customer_sessions')) {
        sessions.set(first.toString('hex'), {customerId: second, expiresAt: new Date(Date.now()+third*1000)});
        return {};
      }
      if (sql.includes('DELETE FROM customer_sessions WHERE token_hash=?')) {
        sessions.delete(first.toString('hex'));
        return {};
      }
      if (sql.includes('FROM customer_sessions s JOIN customer_accounts a')) {
        const session = sessions.get(first.toString('hex'));
        if (!session || +session.expiresAt <= Date.now()) return [];
        const matched = visible(sql, [...accounts.values()].filter(account => account.id === session.customerId));
        if (!sql.includes('SELECT photo.avatar_png')) return matched;
        assert.match(sql,/photo\.google_email=a\.email AND photo\.google_sub=a\.google_sub/);
        return matched.map(account => {
          const photo = photos.get(account.email);
          return {...account,avatarPng:account.googleSub && photo?.subject===account.googleSub ? photo.bytes : null};
        });
      }
      throw new Error('Unexpected query: '+sql);
    }
  };

  const deliveries = [];
  function send(message) {
    assert.equal(inTransaction, false);
    deliveries.push(message);
  }
  return {conn, accounts, challenges, sessions, deliveries, send, insertAccount, bans, photos};
}

test('email normalization matches delivery identity and rejects malformed addresses', () => {
  assert.equal(customer.normalizeCustomerEmail(' Test.User+Booking@GoogleMail.com '), 'testuser@gmail.com');
  assert.equal(customer.normalizeCustomerEmail(' Example+Shop@Example.COM '), 'example+shop@example.com');
  for (const address of [null, '@example.com', 'a..b@example.com', 'a@e-.com', 'a@example',
    'a@123.123', 'A <a@example.com>', 'a@example.com\r\nBcc: b@example.com',
    'a'.repeat(65)+'@example.com']) {
    assert.equal(customer.normalizeCustomerEmail(address), null);
  }
});

test('only a valid one-time code creates a password account', async () => {
  const {conn, accounts, challenges, deliveries, send} = fixture();
  assert.deepEqual(await customer.requestSignup(conn, {email}, secret, send),
    {email, expiresInSeconds: 600, resendAfterSeconds: 60});
  assert.equal(accounts.size, 0);
  const [{code, purpose}] = deliveries;
  assert.equal(purpose, 'customer-signup');
  assert.match(code, /^\d{6}$/);
  assert.equal(challenges.get(email).codeHash.length, 32);
  const wrong = code === '123456' ? '654321' : '123456';
  await assert.rejects(customer.verifySignup(conn, {email, code: wrong, password}, secret), {status: 400});
  assert.equal(challenges.get(email).attempts, 1);
  assert.equal(accounts.size, 0);
  await assert.rejects(customer.verifySignup(conn, {email, code, password: 'too short'}, secret), {status: 400});
  const profile = {id: '1', email, firstName: '', lastName: '', phone: ''};
  assert.deepEqual(await customer.verifySignup(conn, {email, code, password}, secret), profile);
  assert.match(accounts.get(email).passwordHash, /^s1\$/);
  await assert.rejects(customer.verifySignup(conn, {email, code, password}, secret), {status: 400});
  assert.deepEqual(await customer.loginCustomer(conn, {email, password}), profile);
  for (const address of [email, 'missing@example.test']) {
    await assert.rejects(customer.loginCustomer(conn, {email: address, password: wrong}),
      {status: 401, message: 'E-posta veya parola hatalı.'});
  }
});

test('existing addresses follow the same request limits and cannot reset their password', async () => {
  const {conn, accounts, deliveries, send, insertAccount} = fixture();
  insertAccount(email, {passwordHash: 'previous'});
  assert.deepEqual(await customer.requestSignup(conn, {email}, secret, send),
    {email, expiresInSeconds: 600, resendAfterSeconds: 60});
  assert.equal(deliveries[0].purpose, 'customer-signup-existing');
  await assert.rejects(customer.requestSignup(conn, {email}, secret, send), {status: 429});
  assert.equal(deliveries.length, 1);
  const {code} = deliveries[0];
  const wrong = code === '123456' ? '654321' : '123456';
  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(customer.verifySignup(conn, {email, code: wrong, password}, secret), {status: 400});
  }
  await assert.rejects(customer.verifySignup(conn, {email, code: wrong, password}, secret), {status: 429});
  assert.equal(accounts.get(email).passwordHash, 'previous');
});

test('resend cooling, request limits, attempt limits and expiration persist', async () => {
  const {conn, challenges, deliveries, send} = fixture();
  await customer.requestSignup(conn, {email}, secret, send);
  await assert.rejects(customer.requestSignup(conn, {email: 'CUSTOMER@EXAMPLE.TEST'}, secret, send), {status: 429});
  const [{code}] = deliveries;
  const wrong = code === '123456' ? '654321' : '123456';
  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(customer.verifySignup(conn, {email, code: wrong, password}, secret), {status: 400});
  }
  await assert.rejects(customer.verifySignup(conn, {email, code, password}, secret), {status: 429});
  for (let request = 1; request < 5; request++) {
    challenges.get(email).sentAt = new Date(Date.now()-61_000);
    await customer.requestSignup(conn, {email}, secret, send);
  }
  challenges.get(email).sentAt = new Date(Date.now()-61_000);
  await assert.rejects(customer.requestSignup(conn, {email}, secret, send), {status: 429});
  assert.equal(deliveries.length, 5);
  challenges.get(email).windowStart = new Date(Date.now()-3_601_000);
  await customer.requestSignup(conn, {email}, secret, send);
  challenges.get(email).expiresAt = new Date(Date.now()-1000);
  await assert.rejects(customer.verifySignup(conn, {email, code: deliveries.at(-1).code, password}, secret),
    {status: 400});
});

test('failed delivery invalidates its code and leaves cooldown in force', async () => {
  const {conn, send} = fixture();
  let code;
  await assert.rejects(customer.requestSignup(conn, {email}, secret, message => {
    code = message.code;
    throw new Error('Delivery failure');
  }), {status: 503});
  await assert.rejects(customer.verifySignup(conn, {email, code, password}, secret), {status: 400});
  await assert.rejects(customer.requestSignup(conn, {email}, secret, send), {status: 429});
});

test('a delayed delivery failure leaves the newer code intact', async () => {
  const {conn, challenges, deliveries, send} = fixture();
  let rejectOld;
  let started;
  const deliveryStarted = new Promise(resolve => { started = resolve; });
  const older = customer.requestSignup(conn, {email}, secret, () => {
    started();
    return new Promise((_, reject) => { rejectOld = reject; });
  });
  await deliveryStarted;
  challenges.get(email).sentAt = new Date(Date.now()-61_000);
  await customer.requestSignup(conn, {email}, secret, send);
  rejectOld(new Error('Delayed SMTP failure'));
  await assert.rejects(older, {status: 503});
  assert.equal((await customer.verifySignup(conn, {email, code: deliveries[0].code, password}, secret)).email, email);
});

test('intervening Google account creation consumes the code without replacing credentials', async () => {
  const {conn, deliveries, send, accounts} = fixture();
  await customer.requestSignup(conn, {email}, secret, send);
  await customer.signInGoogle(conn, {email, sub: '123', linkEmail: false});
  await assert.rejects(customer.verifySignup(conn, {email, code: deliveries[0].code, password}, secret), {status: 400});
  assert.equal(accounts.get(email).passwordHash, undefined);
});

test('Google reuses its stable subject and links a verified address only when allowed', async () => {
  const {conn, insertAccount} = fixture();
  insertAccount(email, {passwordHash: 'previous'});
  await assert.rejects(customer.signInGoogle(conn, {email, sub: '123', linkEmail: false}), {status: 409});
  assert.equal((await customer.signInGoogle(conn, {email, sub: '123'})).id, '1');
  assert.equal((await customer.signInGoogle(conn, {email: 'renamed@example.test', sub: '123', linkEmail: false})).email, email);
  await assert.rejects(customer.signInGoogle(conn, {email, sub: '456'}), {status: 409});
  assert.deepEqual(await customer.signInGoogle(conn, {email: 'new@example.test', sub: '789', linkEmail: false}),
    {id: '2', email: 'new@example.test', firstName: '', lastName: '', phone: ''});
});

test('profile names and phone stay compatible with booking validation', async () => {
  const {conn, insertAccount} = fixture();
  insertAccount(email, {});
  assert.deepEqual(await customer.saveCustomerProfile(conn, '1', {firstName: '  Deniz ', lastName: 'Ünal', phone: '0 (555) 123-4567'}),
    {id: '1', email, firstName: 'Deniz', lastName: 'Ünal', phone: '+905551234567'});
  for (const input of [
    {firstName: 'A'.repeat(80), lastName: 'B'.repeat(80), phone: ''},
    {firstName: 'A\nB', lastName: '', phone: ''},
    {firstName: 'A', lastName: '', phone: '555 x12345'},
    {firstName: 'A', lastName: 'B', phone: '', email: 'other@example.test'}
  ]) await assert.rejects(customer.saveCustomerProfile(conn, '1', input), {status: 400});
  assert.deepEqual(await customer.saveCustomerProfile(conn, '1', {firstName: null, lastName: '', phone: null}),
    {id: '1', email, firstName: '', lastName: '', phone: ''});
  await assert.rejects(customer.saveCustomerProfile(conn, '2', {firstName: null, lastName: '', phone: null}), {status: 401});
});

function response(cookie) {
  return {
    headers: {'Set-Cookie': cookie},
    getHeader(name) { return this.headers[name]; },
    setHeader(name, value) { this.headers[name] = value; }
  };
}

test('a suspended customer cannot sign in with a password or a verified Google subject', async () => {
  const {conn, bans, insertAccount} = fixture();
  const profile = insertAccount(email, {passwordHash: await hashPassword(password), googleSub: '123'});
  bans.add(profile.id);
  await assert.rejects(customer.loginCustomer(conn, {email, password}), {status: 401});
  await assert.rejects(customer.signInGoogle(conn, {email: 'renamed@example.test', sub: '123'}), {status: 401});
  bans.delete(profile.id);
  assert.equal((await customer.loginCustomer(conn, {email, password})).id, '1');
});

test('a suspended customer email cannot acquire a new Google link during sign-in', async () => {
  const {conn, accounts, bans, insertAccount} = fixture();
  const profile = insertAccount(email, {passwordHash: 'previous'});
  bans.add(profile.id);
  await assert.rejects(customer.signInGoogle(conn, {email, sub: '123'}), {status: 401});
  assert.equal(accounts.get(email).googleSub, undefined);
});

test('suspension blocks a stored customer session and a concurrent session issuance', async () => {
  const {conn, sessions, bans, insertAccount} = fixture();
  const profile = insertAccount(email, {});
  const req = {headers: {host: 'hallet.example.test'}};
  req.headers.cookie = (await customer.setCustomerSession(conn, req, response(), profile.id)).split(';')[0];
  bans.add(profile.id);
  assert.equal(await customer.readCustomerSession(conn, req), null);
  const res = response();
  await assert.rejects(customer.setCustomerSession(conn, req, res, profile.id), {status: 401});
  assert.equal(res.getHeader('Set-Cookie'), undefined);
  assert.equal(sessions.size, 1);
});

test('sessions use hashed opaque tokens, rotate on login, expire and revoke on logout', async () => {
  const {conn, sessions, insertAccount} = fixture();
  insertAccount(email, {});
  const req = {headers: {host: 'hallet.example.test'}};
  const res = response('oauth_state=123; Path=/');
  const first = await customer.setCustomerSession(conn, req, res, '1');
  assert.match(first, /^__Host-hallet_customer_session=[A-Za-z0-9_-]{43};/);
  assert.match(first, /; HttpOnly(?:;|$)/);
  assert.match(first, /; SameSite=Lax(?:;|$)/);
  assert.match(first, /; Secure(?:;|$)/);
  assert.deepEqual(res.getHeader('Set-Cookie'), ['oauth_state=123; Path=/', first]);
  req.headers.cookie = first.split(';')[0];
  const digest = createHash('sha256').update(req.headers.cookie.split('=')[1]).digest('hex');
  assert.ok(sessions.has(digest));
  assert.equal((await customer.readCustomerSession(conn, req)).id, '1');
  const second = await customer.setCustomerSession(conn, req, response(), '1');
  assert.equal(await customer.readCustomerSession(conn, req), null);
  req.headers.cookie = second.split(';')[0];
  assert.equal((await customer.readCustomerSession(conn, req)).id, '1');
  const cleared = await customer.clearCustomerSession(conn, req, response());
  assert.match(cleared, /; Max-Age=0(?:;|$)/);
  assert.equal(await customer.readCustomerSession(conn, req), null);
  assert.equal(sessions.size, 0);
  req.headers.cookie = (await customer.setCustomerSession(conn, req, response(), '1')).split(';')[0];
  [...sessions.values()][0].expiresAt = new Date(Date.now()-1000);
  assert.equal(await customer.readCustomerSession(conn, req), null);
});

test('a customer session only displays a photo from the matching verified identity', async () => {
  const {conn, photos, insertAccount} = fixture();
  const account = insertAccount(email, {googleSub:'linked-subject'});
  const portrait = Buffer.from('saved-photo');
  photos.set(email,{subject:'linked-subject',bytes:portrait});
  const req = {headers:{host:'hallet.example.test'}};
  req.headers.cookie = (await customer.setCustomerSession(conn,req,response(),String(account.id))).split(';')[0];
  assert.equal((await customer.readCustomerSession(conn,req,{includeAvatar:true})).avatar,'data:image/png;base64,'+portrait.toString('base64'));
  assert.equal((await customer.readCustomerSession(conn,req)).avatar,undefined);
  account.googleSub='different-subject';
  assert.equal((await customer.readCustomerSession(conn,req,{includeAvatar:true})).avatar,undefined);
});

test('only direct HTTP loopback requests can receive non-Secure cookies', async () => {
  const {conn, insertAccount} = fixture();
  insertAccount(email, {});
  for (const [host, remoteAddress, encrypted, forwarded, secure] of [
    ['localhost:4387', '::1', false, false, false],
    ['[::1]:4387', '::1', false, false, false],
    ['127.0.0.1:4387', '::ffff:127.0.0.1', false, false, false],
    ['localhost:4387', '::1', true, false, true],
    ['localhost:4387', '::1', false, true, true],
    ['localhost:4387', '192.0.2.50', false, false, true],
    ['hallet.example.test', '::1', false, false, true]
  ]) {
    const headers = {host};
    if (forwarded) headers['x-forwarded-proto'] = 'https';
    const req = {headers, socket: {remoteAddress, encrypted}};
    const issued=await customer.setCustomerSession(conn, req, response(), '1');
    assert.equal(issued.includes('; Secure'), secure);
    assert.equal(issued.startsWith('__Host-'), secure);
    req.headers.cookie=issued.split(';')[0];
    assert.equal((await customer.readCustomerSession(conn, req)).id,'1');
    if(secure){
      req.headers.cookie=req.headers.cookie.replace(/^__Host-/,'');
      assert.equal(await customer.readCustomerSession(conn, req),null);
    }
  }
});

test('mailer uses branded customer and staff copy', async context => {
  const sent = [];
  context.mock.method(nodemailer, 'createTransport', () => ({
    sendMail: message => sent.push(message)
  }));
  const {sendCode} = createVerificationMailer({SMTP_HOST: 'example.test', SMTP_USER: 'mail@example.test', SMTP_PASS: 'test'});
  await sendCode({email, code: '123456', expiresInMinutes: 10});
  await sendCode({email, code: '123456', expiresInMinutes: 10, purpose: 'customer-signup'});
  await sendCode({email, purpose: 'customer-signup-existing'});
  assert.match(sent[0].subject, /Google/);
  assert.match(sent[0].html, /Gmail adresinizi doğrulayın/);
  assert.match(sent[1].subject, /müşteri hesabı/);
  assert.match(sent[1].text, /123456/);
  assert.match(sent[1].html, /cid:hallet-logo@hallet.local/);
  assert.equal(sent[1].attachments[0].cid, 'hallet-logo@hallet.local');
  assert.match(sent[2].text, /zaten/);
  assert.doesNotMatch(sent[2].html, /123456|undefined/);
});

test('business signup checks the displayed plan revision and stores the current catalog price', async () => {
  const nonce = Buffer.alloc(16, 12);
  const code = '123456';
  const codeHash = createHmac('sha256',secret).update('hallet-business-signup-v1\0'+email+'\0').update(nonce).update(code).digest();
  const writes = [];
  const conn = {
    async beginTransaction() {}, async commit() {}, async rollback() {},
    async query(sql,args) {
      if (sql.includes('FROM business_email_challenges')) return [{nonce,codeHash,expiresAt:new Date(Date.now()+60_000),attempts:0}];
      if (sql.startsWith('UPDATE business_email_challenges')) return {};
      if (sql.startsWith('SELECT customer_token_hash')) return [{customerTokenHash:null}];
      if (/^INSERT INTO (?:platform_)?plan_catalog/i.test(sql)) return {};
      if (/FROM (?:platform_)?plan_catalog/i.test(sql)) return [{code:'starter',monthlyMinor:34567,yearlyMinor:345670,branchLimit:2,
        staffLimit:null,reportsEnabled:1,financeEnabled:1,brandingEnabled:1,revision:4,updatedAt:null}];
      if (sql.startsWith('INSERT INTO users')) return {insertId:1n};
      if (sql.startsWith('INSERT INTO businesses')) return {insertId:2n};
      if (sql.startsWith('INSERT INTO memberships')) return {insertId:3n};
      if (/^INSERT INTO (?:user_accounts|branches|business_onboarding)/.test(sql)) return {};
      if (sql.startsWith('DELETE FROM staff_auth_sessions')) return {};
      if (sql.startsWith('INSERT INTO staff_auth_sessions')) return {affectedRows:1};
      if (sql.startsWith('INSERT INTO business_plan_selections')) { writes.push(args); return {}; }
      throw Error('Unexpected SQL '+sql);
    }
  };
  const {createBusiness} = require('./business-signup.cjs');
  const browser = Buffer.alloc(32, 1);
  const signup = {email,code,password,plan:'starter',period:'monthly',name:'Kayıt denemesi',slug:'kayit-denemesi',
    branch:'Merkez',address:'Birinci sokak',owner:'Deneme Sahibi',additionalBranches:[{name:'Kuzey',address:'İkinci sokak'}]};
  await assert.rejects(createBusiness(conn,{...signup,planRevision:3},secret,browser),{status:409,code:'PLAN_CHANGED'});
  assert.equal(writes.length,0);
  assert.deepEqual(await createBusiness(conn,{...signup,planRevision:4},secret,browser),{slug:'kayit-denemesi'});
  assert.deepEqual(writes,[[2n,'starter','monthly',34567]]);
  await assert.rejects(createBusiness(conn,{...signup,planRevision:4,additionalBranches:[...signup.additionalBranches,
    {name:'Güney',address:'Üçüncü sokak'}]},secret,browser),{status:400});
});
