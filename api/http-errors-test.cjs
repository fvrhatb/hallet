const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const {test}=require('node:test');
const {createServer}=require('../app.cjs');

const expectedStatuses=[...Array.from({length:18},(_,index)=>400+index),
  421,422,423,424,426,428,429,431,451,500,501,502,503,504,505,506,507,508,510,511];
const publicRoot=path.join(__dirname,'..','public');

async function fixture(testContext,options={}){
  const server=createServer({secret:'hallet-http-error-fixture-only-secret',domainEnv:{},integrationEnv:{},...options});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  testContext.after(()=>new Promise(resolve=>server.close(resolve)));
  return 'http://127.0.0.1:'+server.address().port;
}

test('browser navigations preserve their HTTP status and receive the branded error page',async t=>{
  const origin=await fixture(t);
  const response=await fetch(origin+'/olmayan-sayfa',{
    headers:{Accept:'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8'},redirect:'manual'
  });
  assert.equal(response.status,404);
  assert.match(response.headers.get('content-type'),/^text\/html/);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('x-robots-tag'),'noindex');
  assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal(response.headers.get('location'),null);
  assert.match(await response.text(),/<title>[^<]*404[^<]*<\/title>/);

  const head=await fetch(origin+'/olmayan-sayfa',{method:'HEAD'});
  assert.equal(head.status,404);
  assert.match(head.headers.get('content-type'),/^text\/html/);
  assert.equal(await head.text(),'');

  const method=await fetch(origin+'/',{method:'POST'});
  assert.equal(method.status,405);
  assert.equal(method.headers.get('allow'),'GET, HEAD');
  assert.match(await method.text(),/<title>[^<]*405[^<]*<\/title>/);
});

test('API errors and explicit JSON requests retain their original contract',async t=>{
  const origin=await fixture(t);
  for(const [url,options] of [['/api/v1/missing',{headers:{Accept:'text/html'}}],
    ['/missing',{headers:{Accept:'application/json,text/html;q=0'}}],
    ['/missing',{headers:{Accept:'application/json;q=0.9,text/html;q=0.2'}}]]){
    const response=await fetch(origin+url,options);
    assert.equal(response.status,404);
    assert.match(response.headers.get('content-type'),/^application\/json/);
    assert.deepEqual(await response.json(),{error:'Adres bulunamadı.'});
  }
  const invalidMethod=await fetch(origin+'/api/v1/salons',{method:'PUT'});
  assert.equal(invalidMethod.status,405);
  assert.equal(invalidMethod.headers.get('allow'),'GET');
  assert.equal(typeof (await invalidMethod.json()).error,'string');
});

test('application request limits use authenticated Passenger client addresses only in the Passenger runtime',async t=>{
  const options={open:async()=>({end:async()=>{}})};
  const standalone=await fixture(t,options);
  const original=globalThis.PhusionPassenger;
  let passenger;
  try{
    globalThis.PhusionPassenger={};
    passenger=fixture(t,options);
  }finally{
    if(original===undefined)delete globalThis.PhusionPassenger;
    else globalThis.PhusionPassenger=original;
  }
  const deployed=await passenger;
  async function request(origin,address){
    const response=await fetch(origin+'/api/v1/password-reset/request',{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json','!~Passenger-Client-Address':address},
      body:JSON.stringify({panel:'customer',email:'fixture@example.test'})
    });
    return response.status;
  }
  for(let attempt=1;attempt<=8;attempt++){
    assert.equal(await request(standalone,'192.0.2.'+attempt),503);
    assert.equal(await request(deployed,'192.0.2.1'),503);
  }
  assert.equal(await request(standalone,'192.0.2.9'),429);
  assert.equal(await request(deployed,'192.0.2.1'),429);
  assert.equal(await request(deployed,'2001:db8::2'),503);
});

test('a storage failure serves static HTML without database access or exception details',async t=>{
  let connections=0;
  const domainService={
    configured:true,allowedMain:new Set(),
    async host(){throw Object.assign(new Error('private fixture detail'),{status:503});}
  };
  const origin=await fixture(t,{domainService,open:async()=>{
    connections++;
    return {end:async()=>{}};
  }});
  const response=await fetch(origin+'/');
  assert.equal(response.status,503);
  const page=await response.text();
  assert.match(page,/<title>[^<]*503[^<]*<\/title>/);
  assert.doesNotMatch(page,/private fixture detail/);
  const stylesheet=await fetch(origin+'/_hallet-errors/style.css');
  assert.equal(stylesheet.status,200);
  assert.match(stylesheet.headers.get('content-type'),/^text\/css/);
  assert.equal(connections,1);
});

test('Apache error map, generated pages and standalone assets agree on all expected statuses',async t=>{
  const [rules,origin]=await Promise.all([readFile(path.join(publicRoot,'.htaccess'),'utf8'),fixture(t)]);
  const directives=[...rules.matchAll(/^ErrorDocument (\d{3}) \/_hallet-errors\/(\d{3})\.html\s*$/gm)];
  assert.deepEqual(directives.map(entry=>Number(entry[1])),expectedStatuses);
  for(const [,documentStatus,fileStatus] of directives){
    assert.equal(documentStatus,fileStatus);
    const response=await fetch(origin+'/_hallet-errors/'+fileStatus+'.html');
    assert.equal(response.status,200);
    assert.equal(response.headers.get('x-robots-tag'),'noindex');
    const html=await response.text();
    assert.match(html,new RegExp('<title>[^<]*'+fileStatus+'[^<]*<\\/title>'));
    assert.match(html,/<h1[\s>]/);
    assert.match(html,/href="\/_hallet-errors\/style\.css"/);
    assert.match(html,/src="\/_hallet-errors\/hallet-wordmark\.png"/);
    assert.doesNotMatch(html,/<script\b/);
  }
  for(const filename of ['hallet-logo.png','hallet-wordmark.png']){
    const logo=await fetch(origin+'/_hallet-errors/'+filename);
    assert.equal(logo.headers.get('content-type'),'image/png');
  }
});
