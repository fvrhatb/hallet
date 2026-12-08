const assert=require('node:assert/strict');
const {test}=require('node:test');
const {planBenefits,hasActiveMultiPlan}=require('./plan-benefits.cjs');
const {grantPlanMarketGift,buyMarketRental,changeMarketCredit}=require('./market.cjs');

const businessId=7n;
function fixture({active=true,balance=10}={}){
  const entries=[];
  const conn={async query(sql,params){
    if(sql.includes('FROM business_subscription_periods t')){
      assert.deepEqual(params,[businessId,'multi']);
      assert.match(sql,/starts_on<=/);
      assert.match(sql,/ends_on>/);
      return active?[{eligible:1}]:[];
    }
    if(sql.includes('FROM businesses WHERE id=? FOR UPDATE')){
      assert.deepEqual(params,[businessId]);
      return [{id:businessId}];
    }
    if(sql.startsWith('INSERT INTO market_wallets'))return {affectedRows:1};
    if(sql.includes('FROM market_wallets WHERE'))return [{balance}];
    if(sql.includes('FROM market_credit_entries'))return entries;
    if(sql.startsWith('UPDATE market_wallets')){
      balance+=params[0];
      return {affectedRows:1};
    }
    if(sql.startsWith('INSERT INTO market_credit_entries')){
      entries.push({id:1n,delta:params[1],reason:params[2]});
      return {affectedRows:1};
    }
    throw new Error('Unexpected SQL '+sql);
  }};
  return {conn,entries,balance:()=>balance};
}

test('only the multi plan offers an active term benefit for custom domains and a market gift',async()=>{
  assert.deepEqual(planBenefits,{starter:{customDomain:false,marketGiftCredits:0,branchAdmins:false},
    multi:{customDomain:true,marketGiftCredits:250,branchAdmins:true}});
  assert.equal(await hasActiveMultiPlan(fixture().conn,businessId),true);
  assert.equal(await hasActiveMultiPlan(fixture({active:false}).conn,businessId),false);
});

test('active multi businesses receive the Market gift once and keep current credits',async()=>{
  const f=fixture();
  assert.equal(await grantPlanMarketGift(f.conn,businessId),250);
  assert.equal(f.balance(),260);
  assert.equal(await grantPlanMarketGift(f.conn,businessId),0);
  assert.equal(f.balance(),260);
  assert.deepEqual(f.entries,[{id:1n,delta:250,reason:'Çok Şubeli paket hoş geldin hediyesi'}]);
});

test('Market credit is not granted before activation or when the balance cannot take the entire gift',async()=>{
  const pending=fixture({active:false});
  assert.equal(await grantPlanMarketGift(pending.conn,businessId),0);
  assert.equal(pending.entries.length,0);
  const full=fixture({balance:999999900});
  assert.equal(await grantPlanMarketGift(full.conn,businessId),0);
  assert.equal(full.balance(),999999900);
});

test('the welcome ledger identifier cannot be reused for manual credit or a rental',async()=>{
  const conn={async query(){assert.fail('a reserved identifier must be rejected before using the database');}};
  const requestId='c69f98e3-0617-4e2c-9c11-b49db7a45d46';
  await assert.rejects(changeMarketCredit(conn,businessId,{delta:100,reason:'Test',requestId},'owner'),{status:400});
  await assert.rejects(buyMarketRental(conn,businessId,{productId:'7',expectedPrice:1,expectedRevision:1,requestId,startsAt:null,lookIndex:0},'owner'),{status:400});
});
