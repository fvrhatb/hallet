const assert = require('node:assert/strict');
const test = require('node:test');
const {requirePriceApproval, readPriceQuote, bookedPrice} = require('./booking-price.cjs');

const priceQuote={priceMode:'fixed',basePrice:'500.00',price:'400.00',discount:'100.00',currency:'TRY',
  campaign:{id:'1',title:'Salı',basis:'appointment'},revision:'current',snapshot:{private:true}};

test('unacknowledged or stale price revisions return the new public amount without the snapshot',()=>{
  for(const expected of [undefined,'stale']) {
    assert.throws(()=>requirePriceApproval(priceQuote,expected,true,'400.00'),error=>{
      assert.equal(error.status,409);
      assert.equal(error.code,'PRICE_CHANGED');
      assert.equal(error.priceQuote.price,'400.00');
      assert.equal(error.priceQuote.previousPrice,'400.00');
      assert.equal('snapshot' in error.priceQuote,false);
      return true;
    });
  }
  assert.doesNotThrow(()=>requirePriceApproval(priceQuote,'current',true));
  assert.doesNotThrow(()=>requirePriceApproval(priceQuote,undefined,false));
  assert.throws(()=>requirePriceApproval(priceQuote,'stale',false),{code:'PRICE_CHANGED'});
});

test('the disabled quote path skips MySQL and preserves existing bookings without a campaign',async()=>{
  const conn={async query(){throw new Error('unexpected SQL');}};
  assert.deepEqual(await readPriceQuote(conn,'salon',{},false),{priceQuote:null});
  assert.equal(bookedPrice({id:7,item_id:10}),undefined);
});
