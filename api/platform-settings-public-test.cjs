const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {servePublic}=require('./public.cjs');

test('public platform settings appear on the homepage, with HTML escaped',async t=>{
  const {origin}=await fixture(t,()=>({name:'Hallet Stil <b>',description:'Randevu "bilgisi" & destek',supportEmail:'yardim+web@example.test'}));
  const response=await fetch(origin+'/');
  const html=await response.text();
  assert.equal(response.status,200);
  assert.match(html,/<title>Hallet Stil &lt;b&gt; · İşletmeler için online randevu<\/title>/);
  assert.match(html,/content="Randevu &quot;bilgisi&quot; &amp; destek"/);
  assert.match(html,/href="mailto:yardim%2Bweb@example\.test"/);
  assert.doesNotMatch(html,/Hallet Stil <b>/);
});

test('maintenance returns 503 only on customer and business pages and preserves the admin shell',async t=>{
  const {origin,calls}=await fixture(t,()=>({name:'Hallet',maintenanceEnabled:true,maintenanceMessage:'Güncelliyoruz <script> & bekleyin'}));
  for(const pathname of ['/','/index.html','/?randevularim=1','/s/ornek-salon','/salonlar','/hesabim','/isletme/ornek-salon','/panel','/isletme-kayit']){
    const response=await fetch(origin+pathname);
    assert.equal(response.status,503,pathname);
    assert.equal(response.headers.get('retry-after'),'60');
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.match(response.headers.get('content-security-policy'),/default-src 'none'/);
    const html=await response.text();
    assert.match(html,/Kısa bir bakım arası/);
    assert.match(html,/Güncelliyoruz &lt;script&gt; &amp; bekleyin/);
    assert.match(html,/Tekrar dene/);
    assert.doesNotMatch(html,/<script>/);
  }
  const head=await fetch(origin+'/hesabim',{method:'HEAD'});
  assert.equal(head.status,503);
  assert.equal(await head.text(),'');
  assert.equal(calls(),10);
  for(const pathname of ['/hallet-admin','/hallet-admin/isletmeler/1','/favicon.ico','/maintenance/style.css']){
    assert.equal((await fetch(origin+pathname)).status,200,pathname);
  }
  assert.equal(calls(),10);
});

async function fixture(t,settings){
  let loads=0;
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost');
    try{
      if(await servePublic(url.pathname,req,res,url.searchParams,{loadSettings:async()=>{loads++;return settings();}}))return;
      res.writeHead(404).end();
    }catch(error){res.writeHead(error.status||500).end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return {origin:'http://127.0.0.1:'+server.address().port,calls:()=>loads};
}
