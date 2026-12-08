const test=require('node:test');
const assert=require('node:assert/strict');
const {fallback,isUploadFor}=require('../public/booking/service-art.js');

test('a service without an uploaded photo uses the same catalogue art in the panel and booking',()=>{
  assert.equal(fallback('Çocuk Tıraşı'),'/booking/kesim.jpg');
  assert.equal(fallback('Sakal Kesim'),'/booking/sakal.jpg');
  assert.equal(fallback('Saç-Sakal Kesim'),'/booking/paket.jpg');
  assert.equal(fallback('Full Bakım'),'/booking/bakim.jpg');
});

test('a generated service photo URL stays on the current salon and origin',()=>{
  const route='/api/v1/salons/deneme/service-images/21?v='+'a'.repeat(64);
  assert.equal(isUploadFor(route,'deneme'),true);
  for(const candidate of [route.replace('/deneme/','/baska/'),'//other.example'+route,
    'https://other.example'+route,route+'#frag',route.replace('/21?', '/0?')]){
    assert.equal(isUploadFor(candidate,'deneme'),false);
  }
});
