const assert=require('node:assert/strict');
const test=require('node:test');
const {createServer}=require('../app.cjs');
const {recordCharge,recordPayment,voidBillingEntry}=require('./platform-billing.cjs');

const requestId=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const email='billing-test@example.com';

function ledger(){
  const rows={charges:[],payments:[]};
  let locked=false;
  const conn={
    async beginTransaction(){locked=false;},
    async commit(){locked=false;},
    async rollback(){locked=false;},
    async query(sql,params){
      if(sql.startsWith('SELECT id FROM businesses')){
        assert.match(sql,/FOR UPDATE$/);
        locked=params[0]===1n || params[0]===2n;
        return locked?[{id:params[0]}]:[];
      }
      assert.ok(locked,'Ledger operations hold the business row lock');
      const type=sql.includes('platform_billing_charges')?'charges':'payments';
      const entries=rows[type];
      if(sql.startsWith('SELECT id,request_hash')){
        return entries.filter(row=>row.businessId===params[0] && row.requestId===params[1]);
      }
      if(sql.startsWith('SELECT id,amount_minor')){
        return entries.filter(row=>row.businessId===params[0] && row.id===params[1]);
      }
      if(sql.startsWith('SELECT COALESCE(SUM')){
        return [{paidMinor:rows.payments.filter(row=>row.businessId===params[0] && row.chargeId===params[1] && !row.voidedAt)
          .reduce((sum,row)=>sum+row.amountMinor,0)}];
      }
      if(sql.startsWith('INSERT')){
        const [businessId,requestId,requestHash,amountMinor]=params;
        const id=BigInt(entries.length+1);
        entries.push({id,businessId,requestId,requestHash,amountMinor,chargeId:type==='payments'?params[4]:null,voidedAt:null});
        return {insertId:id};
      }
      if(sql.startsWith('UPDATE')){
        const [reason,actor,businessId,id]=params;
        const row=entries.find(item=>item.businessId===businessId && item.id===id);
        Object.assign(row,{reason,actor,voidedAt:new Date()});
        return {affectedRows:1};
      }
      throw Error('Unexpected query: '+sql);
    }
  };
  return {conn,rows};
}

test('billing keeps partial payments scoped and idempotent, with audited reversals',async()=>{
  const {conn,rows}=ledger();
  const charge={label:'Aralık aboneliği',amountMinor:100000,dueOn:'2025-12-01',note:'',requestId:requestId(1)};
  assert.deepEqual(await recordCharge(conn,'1',charge,email),{id:'1'});
  assert.deepEqual(await recordCharge(conn,'1',charge,email),{id:'1'});
  await assert.rejects(recordCharge(conn,'1',{...charge,amountMinor:100001},email),{status:409});
  const payment={chargeId:'1',amountMinor:35000,paidOn:'2025-12-01',method:'transfer',note:'',requestId:requestId(2)};
  await assert.rejects(recordPayment(conn,'2',payment,email),{status:404});
  assert.deepEqual(await recordPayment(conn,'1',payment,email),{id:'1'});
  assert.deepEqual(await recordPayment(conn,'1',payment,email),{id:'1'});
  await assert.rejects(recordPayment(conn,'1',{...payment,amountMinor:65001,requestId:requestId(3)},email),{status:409});
  await assert.rejects(voidBillingEntry(conn,'1','charges','1',{reason:'Yanlış kayıt'},email),{status:409});
  await assert.rejects(voidBillingEntry(conn,'2','payments','1',{reason:'Yanlış kayıt'},email),{status:404});
  await voidBillingEntry(conn,'1','payments','1',{reason:'Yanlış kayıt'},email);
  assert.equal(rows.payments[0].reason,'Yanlış kayıt');
  await voidBillingEntry(conn,'1','charges','1',{reason:'Yanlış borç'},email);
  await assert.rejects(recordPayment(conn,'1',{...payment,requestId:requestId(4)},email),{status:409});
});

test('platform billing endpoints require a browser-bound operator and same-origin writes',async t=>{
  const server=createServer({secret:'fixture-only-secret-at-least-32-bytes',open:async()=>{throw Error('Must not reach database');}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  for(const path of ['/billing','/billing/1']){
    assert.equal((await fetch(origin+'/api/v1/platform'+path)).status,401);
  }
  const path=origin+'/api/v1/platform/billing/1/payments';
  assert.equal((await fetch(path,{method:'POST',headers:{Origin:'https://outside.example'},body:'{}'})).status,403);
  assert.equal((await fetch(path,{method:'POST',headers:{Origin:origin},body:'{}'})).status,401);
});

test('billing history preserves cancelled entries and serves both ledger cursors independently',async()=>{
  const {readPlatformBilling,platformBilling}=require('./platform-billing.cjs');
  const base={id:1n,name:'Test business',slug:'test-business',active:1};
  const totals={chargeMinor:'2000',paidMinor:'700',debtMinor:'1300',overdueMinor:'1000'};
  const charges=Array.from({length:31},(_,index)=>({id:BigInt(180-index),amountMinor:100,paidMinor:0,remainingMinor:100}));
  const payments=[{id:20n,chargeId:180n,amountMinor:50,voidReason:'Amount correction',voidedAt:new Date()}];
  const conn={async beginTransaction(){},async commit(){},async rollback(){},async query(sql,params){
    if(sql.startsWith('WITH paid')){
      assert.match(sql,/WHERE overdueMinor>0/);
      return [{...base,...totals,businessCount:2,totalDebt:'2300',totalOverdue:'1000',totalPaid:'700'}];
    }
    if(sql.startsWith('SELECT id,slug'))return [base];
    if(sql.startsWith('SELECT SUM'))return [totals];
    if(sql.startsWith('SELECT c.id,c.label')){
      assert.deepEqual(params,[1n,1n,200n]);
      return charges;
    }
    if(sql.startsWith('SELECT p.id,p.charge_id')){
      assert.deepEqual(params,[1n]);
      return payments;
    }
    throw Error('Unexpected query: '+sql);
  }};
  const all=await platformBilling(conn,{status:'overdue'});
  assert.deepEqual(all.summary,{businessCount:2,debtMinor:'2300',overdueMinor:'1000',paidMinor:'700'});
  const detail=await readPlatformBilling(conn,'1',{chargeBefore:'200'});
  assert.equal(detail.business.debtMinor,'1300');
  assert.equal(detail.charges.length,30);
  assert.equal(detail.nextChargeCursor,'151');
  assert.equal(detail.nextPaymentCursor,null);
  assert.equal(detail.payments[0].chargeId,'180');
  assert.equal(detail.payments[0].voidReason,'Amount correction');
});
