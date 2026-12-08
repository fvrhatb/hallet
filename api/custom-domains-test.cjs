const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {createServer}=require('../app.cjs');
const {normalizeDomain,createDomainService}=require('./custom-domains.cjs');

const config={HALLET_DOMAIN_ORIGIN:'https://hallet.example.com',HALLET_DOMAIN_TARGET:'domains.example.com',
  HALLET_DOMAIN_IPV4:'93.184.216.34',HALLET_DOMAIN_EDGE_KEY:'fixture-test-only-edge-approval-key-12345'};
const secret='test-only-custom-domain-secret-32-bytes';

test('domain input normalizes IDNs and rejects schemes, credentials, addresses and malformed hosts',()=>{
  assert.equal(normalizeDomain('  RANDEVÜ.example.com.  '),'xn--randev-8ya.example.com');
  for(const value of ['https://example.com','example.com/path','x@example.com','example.com:443','a..example.com',
    'example%2ecom','127.0.0.1','localhost','*.example.com','x.local',String.fromCharCode(92)+'example.com']){
    assert.throws(()=>normalizeDomain(value),{status:400});
  }
});

test('automated domain checks distinguish DNS ownership, traffic routing and HTTPS',async()=>{
  const row={id:1n,businessId:3n,hostname:'reservations.example.net',token:'test-challenge',revision:1,
    dnsStatus:'pending',routingStatus:'pending',httpsStatus:'pending'};
  let txt=[],addresses=[],probeResult='failed',probes=0;
  const domains=createDomainService({env:config,secret,dns:{resolveTxt:async()=>txt,resolve4:async()=>addresses,resolve6:async()=>[]},
    probe:async(hostname,address,proof)=>{
      assert.equal(hostname,row.hostname);
      assert.equal(address,'93.184.216.34');
      assert.match(proof,/^[a-f0-9]{64}$/);
      probes++;
      return probeResult;
    }});
  const conn={async query(sql,parameters){
    if(sql.startsWith('SELECT')){assert.deepEqual(parameters,[1n,3n]);return [{...row}];}
    assert.match(sql,/WHERE id=\? AND revision=\?/);
    assert.equal(parameters.at(-1),row.revision);
    const [dnsStatus,routingStatus,httpsStatus,verifiedAt,checkedAt]=parameters;
    Object.assign(row,{dnsStatus,routingStatus,httpsStatus,verifiedAt,checkedAt,revision:row.revision+1});
    return {affectedRows:1};
  }};
  assert.equal((await domains.check(conn,'1',3n)).status,'pending');
  assert.equal(probes,0);
  txt=[['hallet-verification=test-','challenge']];
  addresses=['127.0.0.1','93.184.216.34'];
  const misdirected=await domains.check(conn,'1',3n);
  assert.equal(misdirected.status,'verified');
  assert.equal(misdirected.routingStatus,'missing');
  assert.equal(probes,0);
  addresses=['93.184.216.34'];
  assert.equal((await domains.check(conn,'1',3n)).httpsStatus,'failed');
  probeResult='ready';
  assert.equal((await domains.check(conn,'1',3n)).status,'active');
  txt=[];
  assert.equal((await domains.check(conn,'1',3n)).status,'pending');
});

test('owners can add a domain and verify TXT before the publishing target is provisioned',async()=>{
  const businessId=3n;
  let row;
  const service=createDomainService({env:{},secret,dns:{resolveTxt:async()=>[['hallet-verification='+row.token]]},
    probe:()=>assert.fail('HTTPS must wait for a public target')});
  const conn={async beginTransaction(){},async commit(){},async rollback(){},async query(sql,args){
    if(sql.includes('FROM businesses WHERE'))return [{id:businessId}];
    if(sql.includes('SELECT business_id businessId'))return [];
    if(sql.includes('SELECT COUNT(*)'))return [{total:0}];
    if(sql.startsWith('INSERT')){
      assert.equal(args[0],businessId);
      row={id:1n,businessId,hostname:args[1],token:args[2],revision:1,
        dnsStatus:'pending',routingStatus:'pending',httpsStatus:'pending'};
      return {insertId:row.id};
    }
    if(sql.startsWith('SELECT'))return row?[row]:[];
    if(sql.startsWith('UPDATE')){
      const [dnsStatus,routingStatus,httpsStatus,verifiedAt,checkedAt]=args;
      Object.assign(row,{dnsStatus,routingStatus,httpsStatus,verifiedAt,checkedAt,revision:row.revision+1});
      return {affectedRows:1};
    }
    assert.fail(sql);
  }};
  const added=await service.add(conn,businessId,{hostname:'reservations.example.net'});
  assert.equal(added.configured,false);
  assert.deepEqual(added.domains[0].records,[{type:'TXT',name:'_hallet.reservations.example.net',value:'hallet-verification='+row.token}]);
  const verified=await service.check(conn,'1',businessId);
  assert.equal(verified.dnsStatus,'verified');
  assert.equal(verified.routingStatus,'pending');
  assert.equal(verified.httpsStatus,'pending');
  assert.equal(verified.url,null);
  assert.equal(service.isActive(row),false);
});

test('platform diagnostics preserve stored domain state when the multi term has ended',async()=>{
  const row={id:1n,businessId:3n,hostname:'reservations.example.net',revision:4};
  const service=createDomainService({env:config,secret,dns:{
    resolveTxt:async()=>assert.fail('an expired domain must not be verified')
  }});
  const conn={async query(sql,params){
    if(sql.includes('FROM business_custom_domains'))return [row];
    if(sql.includes('FROM business_subscription_periods')) {
      assert.deepEqual(params,[3n,'multi']);
      return [];
    }
    assert.fail('domain state must be kept after expiry');
  }};
  await assert.rejects(service.check(conn,'1',undefined,{requireEntitlement:true}),{status:403});
});

test('a verified custom host serves only its salon and central links keep working',async t=>{
  let eligible=true;
  const row={id:1n,businessId:3n,hostname:'reservations.example.net',dnsStatus:'verified',routingStatus:'ready',
    httpsStatus:'ready',businessSlug:'fixture'};
  const db={async end(){},async query(sql,args){
    if(sql.includes('FROM business_custom_domains'))return args[0]===row.hostname?[row]:[];
    if(sql.includes('FROM business_subscription_periods t'))return eligible?[{eligible:1}]:[];
    if(sql.includes('appointment_manage_tokens')){assert.equal(args.at(-1),'fixture');return [];}
    if(sql.includes('b.created_at createdAt'))return [{id:3n,name:'Fixture',slug:'fixture',createdAt:new Date('2026-10-01Z'),zone:'Europe/Istanbul'}];
    if(sql.includes('LEFT JOIN business_profiles'))return [{name:'Fixture',profileBusinessId:null}];
    if(/FROM (branches|offerings|offering_resources|platform_badge_overrides|market_wallets|market_rental_periods|market_inventory|business_special_badges)/.test(sql))return [];
    assert.fail(sql);
  }};
  const app=createServer({secret,open:async()=>db,domainEnv:config,platformEnv:{},integrationEnv:{}});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  const host='127.0.0.1:'+app.address().port;
  const request=(path,hostname=row.hostname,headers={})=>new Promise((resolve,reject)=>{
    const req=http.get('http://'+host+path,{headers:{Host:hostname,...headers}},response=>{
      const chunks=[];
      response.on('data',chunk=>chunks.push(chunk));
      response.on('end',()=>resolve({status:response.statusCode,text:()=>Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error',reject);
  });
  const custom=await request('/');
  assert.equal(custom.status,200);
  assert.match(await custom.text(),/name="hallet-booking-slug" content="fixture"/);
  assert.equal((await request('/brand/hallet-wordmark.png')).status,200);
  const central=await request('/s/fixture','hallet.example.com');
  assert.equal(central.status,200);
  assert.doesNotMatch(await central.text(),/name="hallet-booking-slug"/);
  const [ownCatalog,centralCatalog]=await Promise.all([request('/api/v1/salons/fixture'),request('/api/v1/salons/fixture','hallet.example.com')]);
  assert.equal(ownCatalog.status,200);
  assert.equal(centralCatalog.status,200);
  for(const response of [ownCatalog,centralCatalog]){
    const {name,slug,branches}=JSON.parse(await response.text());
    assert.deepEqual({name,slug,branches},{name:'Fixture',slug:'fixture',branches:[]});
  }
  for(const path of ['/s/other','/api/v1/salons/other','/hallet-admin','/isletme/fixture','/api/v1/platform/session']){
    assert.equal((await request(path)).status,404);
  }
  assert.equal((await request('/api/v1/me/booking',row.hostname,{Authorization:'Bearer '+Buffer.alloc(32).toString('base64url')})).status,404);
  assert.equal((await request('/', 'unclaimed.example.net')).status,404);
  const edge='/_edge/custom-domain?domain='+row.hostname;
  assert.equal((await request(edge,'hallet.example.com')).status,404);
  assert.equal((await request(edge+'&key='+config.HALLET_DOMAIN_EDGE_KEY,'hallet.example.com')).status,204);
  eligible=false;
  assert.equal((await request('/')).status,404);
  assert.equal((await request(edge+'&key='+config.HALLET_DOMAIN_EDGE_KEY,'hallet.example.com')).status,404);
  assert.equal((await request('/s/fixture','hallet.example.com')).status,200);
  eligible=true;
  assert.equal((await request('/')).status,200);
  row.httpsStatus='pending';
  assert.equal((await request('/')).status,404);
  row.dnsStatus='pending';
  assert.equal((await request(edge+'&key='+config.HALLET_DOMAIN_EDGE_KEY,'hallet.example.com')).status,404);
});

test('domain management is a multi benefit and owners can remove a saved domain after expiry',async t=>{
  let eligible=false;
  const operations=[];
  const service={
    configured:false,
    listOwner:async()=>({domains:[],configured:false}),
    add:async(_conn,business,body)=>{
      operations.push(['add',business,body.hostname]);
      return {domains:[],configured:false};
    },
    remove:async(_conn,business,id)=>{
      operations.push(['remove',business,id]);
      return {domains:[],configured:false};
    }
  };
  const connection={end:async()=>{},async beginTransaction(){},async commit(){},async rollback(){},async query(sql,params){
    if(sql.includes('FROM staff_auth_sessions'))return [{id:12n,business_id:9n,role:'owner'}];
    if(sql.includes('FROM business_subscription_periods t')){
      assert.deepEqual(params,[9n,'multi']);
      return eligible?[{eligible:1}]:[];
    }
    throw Error('Unexpected statement '+sql);
  }};
  const app=createServer({secret,open:async()=>connection,domainService:service,integrationEnv:{},platformEnv:{}});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  const origin='http://127.0.0.1:'+app.address().port;
  const token=Buffer.alloc(32,1).toString('base64url');
  const request=(method,body,segment='')=>fetch(origin+'/api/v1/owner/domains'+segment,{method,
    headers:{Origin:origin,Authorization:'Bearer '+token,Cookie:'hallet_browser_session='+token,
      'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal((await (await request('GET')).json()).entitled,false);
  assert.equal((await request('POST',{hostname:'book.example.net'})).status,403);
  eligible=true;
  const add=await request('POST',{hostname:'book.example.net'});
  assert.equal(add.status,201);
  assert.equal((await add.json()).entitled,true);
  eligible=false;
  const remove=await request('DELETE',{},'/7');
  assert.equal(remove.status,200);
  assert.equal((await remove.json()).entitled,false);
  assert.deepEqual(operations,[['add',9n,'book.example.net'],['remove',9n,'7']]);
});

async function ownerDomainFixture(t){
  let inTransaction=false,locked=false,scoped=false,revokeAt;
  const writes=[];
  const row={id:1n,businessId:9n,hostname:'reservations.example.net',token:'test-challenge',revision:1,
    dnsStatus:'pending',routingStatus:'pending',httpsStatus:'pending'};
  const service=createDomainService({env:config,secret,dns:{
    async resolveTxt(){
      assert.equal(inTransaction,false);
      if(revokeAt==='dns')scoped=true;
      return [['hallet-verification=test-challenge']];
    },
    resolve4:async()=>['93.184.216.34'],resolve6:async()=>[]
  },async probe(){
    assert.equal(inTransaction,false);
    if(revokeAt==='https')scoped=true;
    return 'ready';
  }});
  const conn={
    async end(){},
    async beginTransaction(){assert.equal(inTransaction,false);inTransaction=true;},
    async commit(){inTransaction=false;locked=false;},
    async rollback(){inTransaction=false;locked=false;},
    async query(sql,args){
      if(sql.includes('FROM staff_auth_sessions')){
        assert.equal(sql.endsWith('FOR UPDATE'),locked);
        return [{id:12n,business_id:9n,role:'staff'}];
      }
      if(sql.includes('FROM business_admin_grants')){
        return [{primaryGrant:0,scopedGrant:Number(scoped),branchId:scoped?3n:null,agenda:1,cash:0,reports:0}];
      }
      if(sql.includes('FROM business_subscription_periods t'))return [{eligible:1}];
      if(sql.startsWith('SELECT id FROM businesses')){
        assert.equal(inTransaction,true);
        assert.deepEqual(args,[9n]);
        locked=true;
        if(revokeAt==='lock')scoped=true;
        return [{id:9n}];
      }
      if(sql.startsWith('SELECT business_id businessId'))return [];
      if(sql.startsWith('SELECT COUNT(*)'))return [{total:1}];
      if(sql.startsWith('SELECT') && sql.includes('FROM business_custom_domains'))return [{...row}];
      if(sql.startsWith('UPDATE business_custom_domains')){
        const [dnsStatus,routingStatus,httpsStatus,verifiedAt,checkedAt]=args;
        writes.push(httpsStatus);
        Object.assign(row,{dnsStatus,routingStatus,httpsStatus,verifiedAt,checkedAt,revision:row.revision+1});
        return {affectedRows:1};
      }
      if(sql.startsWith('INSERT INTO business_custom_domains')){writes.push('add');return {affectedRows:1};}
      if(sql.startsWith('DELETE FROM business_custom_domains')){writes.push('remove');return {affectedRows:1};}
      assert.fail(sql);
    }
  };
  const app=createServer({secret,open:async()=>conn,domainService:service,integrationEnv:{},platformEnv:{}});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  const origin='http://127.0.0.1:'+app.address().port;
  const token=Buffer.alloc(32,1).toString('base64url');
  return {writes,revokeDuring(phase){revokeAt=phase;},request:(method,segment,body)=>fetch(origin+'/api/v1/owner/domains'+segment,{
    method,headers:{Origin:origin,Authorization:'Bearer '+token,Cookie:'hallet_browser_session='+token,'Content-Type':'application/json'},
    body:JSON.stringify(body)
  })};
}

test('domain add and remove recheck the full owner grant under the business lock',async t=>{
  for(const [method,path,body] of [['POST','',{hostname:'book.example.net'}],['DELETE','/1',{}]]){
    const fixture=await ownerDomainFixture(t);
    fixture.revokeDuring('lock');
    assert.equal((await fixture.request(method,path,body)).status,403);
    assert.deepEqual(fixture.writes,[]);
  }
});

test('domain checks recheck the full owner grant before storing DNS outcomes',async t=>{
  const fixture=await ownerDomainFixture(t);
  fixture.revokeDuring('dns');
  assert.equal((await fixture.request('POST','/1/check',{})).status,403);
  assert.deepEqual(fixture.writes,[]);
});

test('domain checks recheck the full owner grant again before storing HTTPS outcomes',async t=>{
  const fixture=await ownerDomainFixture(t);
  fixture.revokeDuring('https');
  assert.equal((await fixture.request('POST','/1/check',{})).status,403);
  assert.deepEqual(fixture.writes,['pending']);
});
