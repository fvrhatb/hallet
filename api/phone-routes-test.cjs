const assert = require('node:assert/strict');
const test = require('node:test');
const {randomBytes} = require('node:crypto');
const {createServer} = require('../app.cjs');

test('phone API applies the pilot allowlist and binds the guest proof to a salon and booking key', async t => {
  const seen = [];
  const phone = '+905550000001';
  const fake = {
    enabled: true,
    required: candidate => candidate === phone,
    async isVerifiedProfile(){return false;},
    async begin(conn, input) {
      seen.push({kind:'start',...input});
      return {challenge:'test-proof',expiresInSeconds:600,resendAfterSeconds:60};
    },
    async check(conn, input) {
      seen.push({kind:'check',...input});
      return {approved:true,challenge:input.challenge};
    }
  };
  const server = createServer({
    secret: 'test-only-secret-at-least-32-bytes',
    open: async () => ({async end(){},async query(){return [{id:1}];}}),
    phoneVerification: fake
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:'+server.address().port;
  const url = origin+'/api/v1/phone/';
  const post = (path, body, source = origin) => fetch(url+path,{
    method:'POST',headers:{Origin:source,'Content-Type':'application/json'},body:JSON.stringify(body)
  });
  const bookingKey = randomBytes(32).toString('base64url');
  const body = {purpose:'booking',phone,slug:'test-salon',bookingKey};
  assert.deepEqual(await (await fetch(url+'status')).json(),{verificationEnabled:true,whatsappEnabled:false});
  assert.equal((await post('start',body,'https://other.invalid')).status,403);
  assert.equal((await post('start',{purpose:'profile',phone})).status,401);
  assert.deepEqual(await (await post('start',{...body,phone:'+905550000002'})).json(),{required:false});
  assert.equal((await post('start',{...body,bookingKey:'wrong'})).status,400);
  assert.equal(seen.length,0);
  assert.equal((await (await post('start',body)).json()).required,true);
  assert.deepEqual(await (await post('check',{...body,challenge:'test-proof',code:'012345'})).json(),
    {approved:true,challenge:'test-proof'});
  assert.deepEqual(seen.map(row=>row.scope),['booking:test-salon:'+bookingKey,'booking:test-salon:'+bookingKey]);
  assert.deepEqual(seen.map(row=>row.phone),[phone,phone]);
});
