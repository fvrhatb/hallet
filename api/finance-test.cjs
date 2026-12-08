const test=require('node:test');
const assert=require('node:assert/strict');
const {moneyAmount,summarizeFinance,appointmentCash}=require('./finance.cjs');

test('manual cash entries accept exact Turkish decimals and reject rounded, negative or zero amounts',()=>{
  assert.equal(moneyAmount('750,50'),'750.50');
  assert.equal(moneyAmount('65'),'65.00');
  assert.equal(moneyAmount('0,01'),'0.01');
  for(const value of ['0','-3','2.999','1e3','1.000,00','10000000000',123]){
    assert.throws(()=>moneyAmount(value),{status:400});
  }
});

test('cash report subtracts refunds and expenses per currency with common expenses only in the business total',()=>{
  const result=summarizeFinance([
    {currency:'TRY',serviceId:1n,name:'Saç',payments:'900.10',refunds:'100.06',expenses:'100.04'},
    {currency:'TRY',serviceId:null,name:null,payments:'0.00',refunds:'0.00',expenses:'250.00'},
    {currency:'EUR',serviceId:1n,name:'Saç',payments:'5.00',refunds:'0.00',expenses:'0.00'},
    {currency:'TRY',serviceId:2n,name:'Bakım',payments:'0.00',refunds:'0.00',expenses:'10.01'}
  ]);
  assert.deepEqual(result.totals.find(row=>row.currency==='TRY'),{currency:'TRY',payments:'900.10',refunds:'100.06',
    expenses:'360.05',collected:'800.04',profit:'439.99',commonExpenses:'250.00'});
  assert.equal(result.totals.find(row=>row.currency==='EUR').profit,'5.00');
  assert.equal(result.services.find(row=>row.currency==='TRY'&&row.serviceId==='1').profit,'700.00');
  assert.equal(result.services.find(row=>row.serviceId==='2').profit,'-10.01');
});

test('appointment cash details expose the booked price and price mode from the item snapshot',async()=>{
  const items=[
    {id:7n,name:'Saç kesimi',currency:'TRY',price:'650.00',priceMode:'fixed'},
    {id:8n,name:'Bakım',currency:'TRY',price:'250.00',priceMode:'from'},
    {id:9n,name:'Konsültasyon',currency:'TRY',price:null,priceMode:'quote'}
  ];
  const conn={async query(sql,params){
    assert.deepEqual(params,['11','12']);
    if(sql.startsWith('SELECT branch_id'))return [{branchId:1n}];
    if(sql.startsWith('SELECT id,service_name')){
      assert.match(sql,/price_amount price/);
      assert.match(sql,/price_mode priceMode/);
      return items;
    }
    return [];
  }};
  assert.deepEqual(await appointmentCash(conn,'11','12'),{branchId:1n,items,entries:[]});
});
