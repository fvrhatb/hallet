const test=require('node:test');
const assert=require('node:assert/strict');
const {reportRange,readOwnerReport}=require('./reports.cjs');

test('reports use local calendar boundaries and support a rolling twelve-month period',()=>{
  const week=reportRange('week','2026-12-01','Europe/Istanbul');
  assert.equal(week.start,'2026-11-30T00:00:00.000+03:00');
  assert.equal(week.end,'2026-12-07T00:00:00.000+03:00');
  assert.equal(week.buckets.length,7);
  assert.equal(reportRange('month','2028-02-29','Europe/Istanbul').buckets.length,29);
  const rolling=reportRange('last12','2026-12-01','Europe/Istanbul');
  assert.equal(rolling.start.slice(0,10),'2026-01-01');
  assert.equal(rolling.buckets.length,12);
  assert.equal(reportRange('day','2026-11-01','America/New_York').buckets.length,25);
  assert.throws(()=>reportRange('day','2027-02-29','Europe/Istanbul'),{status:400});
});

test('reports without finance still count services and omit financial aggregates',async()=>{
  const conn={async query(sql,params){
    if(sql.includes('FROM businesses b'))return [{name:'Salon',zone:'Europe/Istanbul',branchName:null}];
    if(sql.includes('FROM business_cash_entries'))throw Error('A restricted report accessed the cash ledger');
    if(sql.includes('SELECT period.idx'))return Array.from({length:24},()=>({total:0,web:0}));
    if(sql.includes("AND a.source='web'"))return [{customers:0}];
    if(sql.includes('cancelledCustomers'))return [{total:1,completed:1,customers:1}];
    if(sql.includes('repeatCustomers'))return [{customers:1,repeatCustomers:0}];
    if(sql.includes('WITH selections AS')){
      assert.doesNotMatch(sql,/price_amount|price_mode|currency_code/);
      assert.equal(params[0],11n);
      return [{serviceId:23n,name:'Kesim',bookings:1n,completed:1n}];
    }
    if(sql.includes('LIMIT 20'))return [];
    throw Error('Unexpected report query '+sql);
  }};
  const report=await readOwnerReport(conn,11n,{period:'day',date:'2026-12-02'},undefined,undefined,{includeFinance:false});
  assert.equal('finance' in report,false);
  assert.deepEqual(report.services,[{serviceId:'23',name:'Kesim',bookings:1,completed:1}]);
});
