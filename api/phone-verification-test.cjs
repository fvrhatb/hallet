const assert = require('node:assert/strict');
const {test} = require('node:test');
const {createPhoneVerification} = require('./phone-verification.cjs');
const {createTwilioVerify} = require('./providers/twilio-verify.cjs');

const phone = '+905551112233';
const otherPhone = '+905551112234';
const guest = 'booking:alisso:example-booking-key';
const profile = 'profile:41';
const secret = 'test-only-secret-for-phone-verification';
const destKeys = [
  'scope_hash','challenge_hash','provider_ref','expires_at','scope_until','last_sent_at',
  'window_start','send_count','attempt_count','operation_nonce','operation_until'
];

class MemoryConnection {
  now = Date.parse('2026-12-01T12:00:00Z');
  rows = {destinations: new Map(), approvals: new Map(), profiles: new Map()};
  snapshot = null;

  advance(seconds) { this.now += seconds * 1000; }
  async beginTransaction() {
    assert.equal(this.snapshot, null);
    this.snapshot = Object.fromEntries(Object.entries(this.rows).map(([table, rows]) => [table, new Map(rows)]));
  }
  async commit() { this.snapshot = null; }
  async rollback() {
    this.rows = this.snapshot;
    this.snapshot = null;
  }
  async query(sql, params = []) {
    const [first, second, third, fourth] = params;
    const hex = value => value.toString('hex');
    const {destinations, approvals, profiles} = this.rows;
    const statement = sql.trim().replace(/\s+/g, ' ');
    if (statement.startsWith('INSERT INTO phone_verification_destinations')) {
      if (!destinations.has(hex(first))) destinations.set(hex(first), {send_count:0,attempt_count:0});
      return;
    }
    if (statement.startsWith('SELECT * FROM phone_verification_destinations')) {
      assert.match(statement, /FOR UPDATE$/);
      assert.ok(this.snapshot);
      const row = destinations.get(hex(first));
      return row ? [{...row}] : [];
    }
    if (statement === 'SELECT UTC_TIMESTAMP(6) AS now_utc') return [{now_utc:new Date(this.now)}];
    if (statement.startsWith('UPDATE phone_verification_destinations SET')) {
      assert.ok(this.snapshot);
      const names = statement.split(' SET ')[1].split(' WHERE ')[0].split(',').map(part => part.trim().split('=')[0].trim());
      assert.deepEqual(names, destKeys);
      destinations.set(hex(params.at(-1)), Object.fromEntries(destKeys.map((name, i) => [name, params[i]])));
      return;
    }
    if (statement.startsWith('INSERT INTO phone_verification_approvals')) {
      approvals.set(hex(first), {phone:hex(second),scope:hex(third),expires:fourth});
      return;
    }
    if (statement.startsWith('SELECT 1 FROM phone_verification_approvals')) {
      const row = approvals.get(hex(first));
      return row?.phone === hex(second) && row.scope === hex(third) && row.expires > this.now ? [1] : [];
    }
    if (statement.startsWith('DELETE FROM phone_verification_approvals')) {
      for (const [key, row] of approvals) if (row.scope === hex(first)) approvals.delete(key);
      return;
    }
    if (statement.startsWith('SELECT 1 FROM customer_phone_verifications')) return profiles.get(first) === hex(second) ? [1] : [];
    if (statement.startsWith('INSERT INTO customer_phone_verifications')) return profiles.set(first, hex(second));
    if (statement.startsWith('DELETE FROM customer_phone_verifications')) return profiles.delete(first);
    assert.fail(`Unexpected SQL: ${statement}`);
  }
}

function setup(overrides = {}, pilot = '') {
  const conn = new MemoryConnection();
  const calls = [];
  const provider = {
    async send({phone}) {
      assert.equal(conn.snapshot, null);
      calls.push(['send',phone]);
      return {reference:'provider-reference'};
    },
    async check({phone,reference,code}) {
      assert.equal(conn.snapshot, null);
      calls.push(['check',phone,reference]);
      return {status:code === '000123' ? 'approved' : 'pending'};
    },
    ...overrides
  };
  const env = {HALLET_PHONE_VERIFICATION_PROVIDER:'twilio',HALLET_PHONE_VERIFICATION_PILOT_PHONES:pilot};
  return {conn,calls,service:createPhoneVerification({env,provider,secret})};
}

test('phone verification defaults off and activates only configured pilot destinations', () => {
  const off = createPhoneVerification({env:{}});
  assert.equal(off.enabled, false);
  assert.equal(off.required(phone), false);
  const {service} = setup({}, phone);
  assert.equal(service.enabled, true);
  assert.equal(service.required(phone), true);
  assert.equal(service.required(otherPhone), false);
  assert.throws(() => setup({}, '5551112233'), /PILOT_PHONES/);
});

test('start only permits canonical Turkish mobile destinations', async () => {
  const {conn,calls,service} = setup();
  for (const candidate of ['05551112233', '+902121112233', `${phone} `, `${phone}\n`, null]) {
    await assert.rejects(service.begin(conn,{phone:candidate,scope:guest}), {code:'PHONE_VERIFICATION_INVALID_PHONE'});
  }
  assert.deepEqual(calls, []);
  assert.equal(conn.rows.destinations.size, 0);
});

test('SMS telemetry distinguishes accepted, rejected, and uncertain provider requests', async () => {
  const modes=[
    [async()=>({reference:'provider-reference'}),{status:'sent',errorCode:null}],
    [async()=>({status:'rejected'}),{status:'failed',errorCode:'sms_rejected'}],
    [async()=>{throw new Error('provider transport failed');},{status:'unknown',errorCode:'sms_unconfirmed'}]
  ];
  for(const [send,expected] of modes){
    const {conn,service}=setup({send});
    const events=[];
    const result=service.begin(conn,{phone,scope:guest,onDelivery:event=>events.push(event)});
    if(expected.status==='sent')await result;
    else await assert.rejects(result,{code:'PHONE_VERIFICATION_UNAVAILABLE'});
    assert.deepEqual(events,[expected]);
  }
});

test('guest approval proves only the submitted phone and server-derived scope', async () => {
  const {conn,calls,service} = setup();
  const request = {phone,scope:guest};
  const {challenge,expiresInSeconds,resendAfterSeconds} = await service.begin(conn,request);
  assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(expiresInSeconds,300);
  assert.equal(resendAfterSeconds,60);
  const proof = {...request,challenge};
  await assert.rejects(service.requireApproved(conn,proof), {status:422,code:'PHONE_VERIFICATION_REQUIRED'});
  await assert.rejects(service.check(conn,{...proof,scope:profile,code:'000123'}), {status:422});
  await assert.rejects(service.check(conn,{...proof,phone:otherPhone,code:'000123'}), {status:422});
  assert.deepEqual(calls,[['send',phone]]);
  assert.deepEqual(await service.check(conn,{...proof,code:'000123'}), {approved:true,challenge});
  await service.requireApproved(conn,proof);
  await service.requireApproved(conn,proof);
  await assert.rejects(service.requireApproved(conn,{...proof,scope:`${guest}-different`}), {status:422});
  await assert.rejects(service.requireApproved(conn,{...proof,phone:otherPhone}), {status:422});
  conn.advance(301);
  await assert.rejects(service.requireApproved(conn,proof), {status:422});
});

test('send and check limits persist across resends and request scopes', async () => {
  const {conn,calls,service} = setup();
  const request = {phone,scope:guest};
  const first = await service.begin(conn,request);
  await assert.rejects(service.begin(conn,request), {code:'PHONE_VERIFICATION_LIMIT',details:{retryAfterSeconds:60}});
  for (let attempt=0; attempt<2; attempt++) {
    await assert.rejects(service.check(conn,{...request,challenge:first.challenge,code:'999999'}), {code:'PHONE_VERIFICATION_INCORRECT_CODE'});
  }
  conn.advance(61);
  await assert.rejects(service.begin(conn,{phone,scope:profile}), {code:'PHONE_VERIFICATION_LIMIT'});
  const second = await service.begin(conn,request);
  assert.notEqual(second.challenge, first.challenge);
  await assert.rejects(service.check(conn,{...request,challenge:first.challenge,code:'000123'}), {code:'PHONE_VERIFICATION_EXPIRED'});
  conn.advance(61);
  const third = await service.begin(conn,request);
  conn.advance(61);
  await assert.rejects(service.begin(conn,request), {code:'PHONE_VERIFICATION_LIMIT'});
  for (let attempt=0; attempt<3; attempt++) {
    await assert.rejects(service.check(conn,{...request,challenge:third.challenge,code:'999999'}), {code:'PHONE_VERIFICATION_INCORRECT_CODE'});
  }
  await assert.rejects(service.check(conn,{...request,challenge:third.challenge,code:'000123'}), {code:'PHONE_VERIFICATION_LIMIT'});
  assert.equal(calls.filter(([operation]) => operation === 'send').length, 3);
  assert.equal(calls.filter(([operation]) => operation === 'check').length, 5);
  conn.advance(900);
  const later = await service.begin(conn,{phone,scope:profile});
  assert.notEqual(later.challenge, third.challenge);
});

test('an in-flight or ambiguous provider call retains its cross-scope reservation', async () => {
  let rejectSend, signalStart;
  const sent = new Promise(resolve => { signalStart = resolve; });
  const response = new Promise((resolve,reject) => { rejectSend = reject; });
  const {conn,service} = setup({async send() { signalStart(); return response; }});
  const pending = service.begin(conn,{phone,scope:guest});
  await sent;
  assert.equal(conn.snapshot, null);
  await assert.rejects(service.begin(conn,{phone,scope:guest}), {code:'PHONE_VERIFICATION_LIMIT'});
  await assert.rejects(service.begin(conn,{phone,scope:profile}), {code:'PHONE_VERIFICATION_LIMIT'});
  rejectSend(new Error('Provider request outcome unknown'));
  await assert.rejects(pending, {code:'PHONE_VERIFICATION_UNAVAILABLE'});
  conn.advance(61);
  await assert.rejects(service.begin(conn,{phone,scope:profile}), {code:'PHONE_VERIFICATION_LIMIT'});
});

test('profile approval is consumed on save and clearing removes the prior phone marker', async () => {
  const {conn,service} = setup();
  const {challenge} = await service.begin(conn,{phone,scope:profile});
  const proof = {phone,scope:profile,challenge};
  await service.check(conn,{...proof,code:'000123'});
  assert.equal(await service.isVerifiedProfile(conn,41,phone), false);
  await conn.beginTransaction();
  await service.requireApproved(conn,proof);
  await service.rememberVerifiedProfile(conn,41,phone);
  await conn.commit();
  assert.equal(await service.isVerifiedProfile(conn,41,phone), true);
  assert.equal(await service.isVerifiedProfile(conn,41,otherPhone), false);
  assert.equal(await service.isVerifiedProfile(conn,42,phone), false);
  await assert.rejects(service.requireApproved(conn,proof), {status:422});
  await conn.beginTransaction();
  await service.rememberVerifiedProfile(conn,41,null);
  await conn.commit();
  assert.equal(await service.isVerifiedProfile(conn,41,phone), false);
});

test('turning verification off still clears prior phone trust on profile changes', async () => {
  const {conn,service} = setup();
  const off = createPhoneVerification({env:{},secret});
  const {challenge} = await service.begin(conn,{phone,scope:profile});
  await service.check(conn,{phone,scope:profile,challenge,code:'000123'});
  await conn.beginTransaction();
  await service.rememberVerifiedProfile(conn,41,phone);
  await conn.commit();
  assert.equal(await service.isVerifiedProfile(conn,41,phone), true);
  const pending = await service.begin(conn,{phone:otherPhone,scope:profile});
  const unusedProof = {phone:otherPhone,scope:profile,challenge:pending.challenge};
  await service.check(conn,{...unusedProof,code:'000123'});

  await conn.beginTransaction();
  await off.rememberVerifiedProfile(conn,41,null);
  await conn.commit();
  assert.equal(await service.isVerifiedProfile(conn,41,phone), false);
  await assert.rejects(service.requireApproved(conn,unusedProof), {status:422});
});

test('missing migration tables are tolerated only when verification is off', async () => {
  const off = createPhoneVerification({env:{},secret});
  const {service} = setup();
  let queries = 0;
  const conn = {async query() {
    queries++;
    throw Object.assign(new Error('missing table'),{code:'ER_NO_SUCH_TABLE',errno:1146});
  }};
  await off.rememberVerifiedProfile(conn,41,null);
  assert.equal(queries,2);
  await assert.rejects(service.rememberVerifiedProfile(conn,41,null), {code:'ER_NO_SUCH_TABLE'});
  await assert.rejects(off.rememberVerifiedProfile({async query() { throw new Error('database offline'); }},41,null), /database offline/);
});

const accountSid = 'AC'+'0'.repeat(32);
const serviceSid = 'VA'+'1'.repeat(32);
const verificationSid = 'VE'+'2'.repeat(32);
function twilio(fetchImpl) {
  return createTwilioVerify({
    env:{TWILIO_ACCOUNT_SID:accountSid,TWILIO_AUTH_TOKEN:'test-only-token',TWILIO_VERIFY_SERVICE_SID:serviceSid},
    fetchImpl
  });
}
function verifyReply(status, overrides = {}) {
  return {sid:verificationSid,service_sid:serviceSid,account_sid:accountSid,to:phone,channel:'sms',status,...overrides};
}

test('Twilio Verify requests use fixed endpoints and its trial-compatible fields', async () => {
  const calls = [];
  const provider = twilio(async (url,request) => {
    calls.push({url,request});
    return Response.json(verifyReply(calls.length === 1 ? 'pending' : 'approved'));
  });
  assert.deepEqual(await provider.send({phone}), {reference:verificationSid});
  assert.deepEqual(await provider.check({phone,reference:verificationSid,code:'000123'}), {status:'approved'});
  assert.deepEqual(calls.map(({url}) => url), [
    `https://verify.twilio.com/v2/Services/${serviceSid}/Verifications`,
    `https://verify.twilio.com/v2/Services/${serviceSid}/VerificationCheck`
  ]);
  assert.deepEqual(Object.fromEntries(calls[0].request.body), {To:phone,Channel:'sms'});
  assert.deepEqual(Object.fromEntries(calls[1].request.body), {To:phone,Code:'000123'});
  for (const {request} of calls) {
    assert.match(request.headers.Authorization, /^Basic /);
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.ok(request.signal instanceof AbortSignal);
  }
});

test('Twilio denies cross-destination and cross-challenge responses and maps expiration', async () => {
  const args = {phone,reference:verificationSid,code:'000123'};
  const wrongPhone = twilio(async () => Response.json(verifyReply('approved',{to:otherPhone})));
  await assert.rejects(wrongPhone.check(args));
  const wrongSid = twilio(async () => Response.json(verifyReply('approved',{sid:'VE'+'3'.repeat(32)})));
  await assert.rejects(wrongSid.check(args));
  const expired = twilio(async () => Response.json({code:20404},{status:404}));
  assert.deepEqual(await expired.check(args), {status:'expired'});
});
