const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {marketProductInput,marketProductAvailable,readPublicMarketBadges}=require('./market.cjs');
const {publicMembershipOverview}=require('./membership.cjs');
const {createServer}=require('../app.cjs');
const marketplace=require('./market.cjs');

const basic={kind:'badge',name:' Bakır Makas ',description:'Koleksiyon',price:120,badgeStyle:'copper',themeStyle:null,
  startsAt:null,endsAt:null,enabled:true};

const weekLook={name:'Bayram',badgeStyle:'crown',themeStyle:'ember'};
const timed={...basic,kind:'theme',badgeStyle:null,themeStyle:'ember',rental:{duration:'week',scheduled:true,looks:[weekLook]}};

test('timed products validate duration and combined looks while permanent products still work',()=>{
  assert.deepEqual(marketProductInput(timed).rental,timed.rental);
  assert.equal(marketProductInput(basic).rental,null);
  for(const rental of [{...timed.rental,duration:'year'},{...timed.rental,looks:[]},
    {...timed.rental,looks:[{...weekLook,badgeStyle:null}]},{...timed.rental,looks:[weekLook,weekLook]}]){
    assert.throws(()=>marketProductInput({...timed,rental}),{status:400});
  }
  assert.throws(()=>marketProductInput({...timed,kind:'limited'}),{status:400});
});

test('week and month access use the agreed calendar bounds',()=>{
  const start=new Date('2027-01-31T19:30:00Z');
  assert.equal(marketplace.rentalEnd(start,'week').toISOString(),'2027-02-07T19:30:00.000Z');
  assert.equal(marketplace.rentalEnd(start,'month').toISOString(),'2027-02-28T19:30:00.000Z');
});

test('the timed appearance swaps back to the saved permanent appearance at expiry',()=>{
  const base={badge:{name:'Bakır',style:'copper'},theme:{name:'Orman',style:'forest'}};
  const period={id:'12',name:'Bayram Vitrini',description:'Bayram görünümü',startsAt:new Date('2027-01-12T12:00:00Z'),
    endsAt:new Date('2027-01-19T12:00:00Z'),looks:[weekLook],lookIndex:0};
  const before=marketplace.projectMarketAppearance(base,[period],new Date(+period.startsAt-1));
  assert.equal(before.badge,base.badge);
  assert.equal(before.nextChangeAt,period.startsAt);
  const active=marketplace.projectMarketAppearance(base,[period],period.startsAt);
  assert.equal(active.badge.style,'crown');
  assert.equal(active.theme.style,'ember');
  assert.equal(active.nextChangeAt,period.endsAt);
  assert.equal(active.base,base);
  const expired=marketplace.projectMarketAppearance(base,[period],period.endsAt);
  assert.equal(expired.badge,base.badge);
  assert.equal(expired.theme,base.theme);
  assert.equal(expired.rental,null);
  assert.equal(expired.nextChangeAt,null);
});

test('timed checkout charges once, enforces overlap and snapshots the purchased looks',async()=>{
  const businessId=9n,clock=()=>Date.parse('2027-01-12T12:00:00Z'),periods=new Map(),ledger=[];
  const product={id:3n,kind:'theme',name:'Bayram Vitrini',description:'Bayram görünümü',price:90,enabled:1,revision:2,
    rentalDuration:'week',rentalScheduled:1,rentalLooks:[weekLook]};
  let balance=150,overlap=false;
  const conn={async query(sql,args){
    if(sql.includes('request_hash requestHash')){
      assert.equal(args[0],businessId);
      const prior=periods.get(args[1]);
      return prior?[{requestHash:prior.at(-1)}]:[];
    }
    if(sql.includes('FROM market_products'))return [product];
    if(sql.includes('AND ends_at_utc>? AND starts_at_utc<?')){
      assert.equal(args[0],businessId);
      return overlap?[{id:7n}]:[];
    }
    if(sql.includes('INSERT INTO market_wallets'))return {};
    if(sql.includes('SELECT balance,badge_product_id'))return [{balance}];
    if(sql.includes('INSERT INTO market_rental_periods')){periods.set(args.at(-2),args);return {};}
    if(sql.includes('UPDATE market_wallets SET balance=balance-?')){balance-=args[0];return {};}
    if(sql.includes('INSERT INTO market_credit_entries')){ledger.push(args);return {};}
    assert.fail(sql);
  }};
  const input={productId:'3',expectedPrice:90,expectedRevision:2,requestId:'1ead2000-3100-4000-8000-000000000001',startsAt:null,lookIndex:0};
  const book=value=>marketplace.buyMarketRental(conn,businessId,value,'owner@example.test',clock);
  await book(input);
  assert.equal(balance,60);
  const stored=periods.get(input.requestId);
  assert.equal(stored[5].toISOString(),'2027-01-12T12:00:00.000Z');
  assert.equal(stored[6].toISOString(),'2027-01-19T12:00:00.000Z');
  assert.deepEqual(JSON.parse(stored[7]),[weekLook]);
  product.revision=3;
  await book(input);
  assert.equal(ledger.length,1);
  await assert.rejects(book({...input,expectedPrice:1}),{status:409});
  await assert.rejects(book({...input,requestId:'1ead2000-3100-4000-8000-000000000002'}),{status:409});
  overlap=true;
  await assert.rejects(book({...input,expectedRevision:3,requestId:'1ead2000-3100-4000-8000-000000000003'}),{status:409});
  assert.equal(balance,60);
});

test('public market badges expose owned collectibles only and omit purchase and wallet details',async()=>{
  const conn={async query(sql,args){
    assert.match(sql,/WHERE i\.business_id=\? AND i\.badge_style IS NOT NULL/);
    assert.match(sql,/JOIN market_products p ON p\.id=i\.product_id/);
    assert.doesNotMatch(sql,/p\.enabled|ends_at_utc|credit_entries/);
    assert.deepEqual(args,[13n]);
    return [{id:1n,name:'Bakır Makas',kind:'badge',style:'copper',description:'Bakır tonlarında bir koleksiyon rozeti.',equipped:0,price:150},
      {id:2n,name:'Kış Koleksiyonu',kind:'limited',style:'crown',description:'',equipped:1,balance:72}];
  }};
  assert.deepEqual(await readPublicMarketBadges(conn,13n),[
    {id:'1',name:'Bakır Makas',kind:'badge',style:'copper',description:'Bakır tonlarında bir koleksiyon rozeti.',equipped:false},
    {id:'2',name:'Kış Koleksiyonu',kind:'limited',style:'crown',description:'',equipped:true}
  ]);
});

test('public badge gallery unlocks lower tiers with an honorary badge and respects explicit revocations',()=>{
  const result=publicMembershipOverview({createdAt:new Date('2026-09-03T10:00:00Z'),zone:'Europe/Istanbul',
    grantedMonths:12,grantReason:'Onur',badgeOverrides:[{code:'tenure-2',state:'revoked'}]},new Date('2026-12-02T21:00:00Z'));
  assert.equal(result.membershipBadge.months,12);
  assert.equal(result.membershipBadge.honorary,true);
  assert.deepEqual(result.earnedTenureMonths,[4,6,8,12]);
  assert.deepEqual(result.tenureUnlockedBy,{4:12,6:12,8:12});
  assert.equal(result.tenureProgress,null);
  assert.deepEqual(result.accountAge,{years:0,months:3,days:0,daysUntilNext:274});
});

test('account age advances on the local anniversary and retains years above the final badge',()=>{
  const business={createdAt:new Date('2024-02-29T10:00:00Z'),zone:'Europe/Istanbul'};
  const ageAt=date=>publicMembershipOverview(business,new Date(date)).accountAge;
  assert.equal(ageAt('2024-02-27T21:00:00Z'),null);
  assert.deepEqual(ageAt('2024-03-03T12:00:00Z'),{years:0,months:0,days:3,daysUntilNext:362});
  assert.deepEqual(ageAt('2025-02-27T20:59:59Z'),{years:0,months:11,days:29,daysUntilNext:1});
  assert.deepEqual(ageAt('2025-02-27T21:00:00Z'),{years:1,months:0,days:0,daysUntilNext:365});
  assert.deepEqual(ageAt('2036-03-29T12:00:00Z'),{years:12,months:1,days:0,daysUntilNext:null});
});

test('market accepts exactly badge, theme and limited bundle with the required artwork and dates',()=>{
  assert.equal(marketProductInput(basic).name,'Bakır Makas');
  assert.equal(marketProductInput({...basic,kind:'theme',badgeStyle:null,themeStyle:'plum'}).themeStyle,'plum');
  for(const patch of [{kind:'addon'},{price:0},{badgeStyle:'evil'},{themeStyle:'plum'},
    {kind:'limited',themeStyle:'plum'},{extra:true}]){
    assert.throws(()=>marketProductInput({...basic,...patch}),{status:400});
  }
  const startsAt='2026-12-03T10:00:00Z',endsAt='2026-12-05T10:00:00Z';
  const limited=marketProductInput({...basic,kind:'limited',themeStyle:'plum',startsAt,endsAt});
  const start=Date.parse(startsAt),end=Date.parse(endsAt);
  assert.deepEqual([start-1,start,end-1,end].map(now=>marketProductAvailable(limited,now)),[false,true,true,false]);
  assert.equal(marketProductAvailable({...limited,enabled:false},start),false);
  assert.throws(()=>marketProductInput({...basic,kind:'limited',themeStyle:'plum',startsAt,endsAt:startsAt}),{status:400});
});

test('market routes protect admin writes and bind owner shopping to the authenticated business',async t=>{
  let delegated=true,role='staff',catalogReads=0;
  const db={async end(){},async beginTransaction(){},async commit(){},async rollback(){},async query(sql,args){
    if(sql.includes('FROM platform_admin_sessions'))return delegated?[{id:3n,email:'staff@example.test',permissions:{}}]:[{id:null}];
    if(sql.includes('FROM staff_auth_sessions'))return [{id:8n,business_id:9n,role,businessSlug:'fixture',panelEmail:'test@example.test'}];
    if(sql.includes('FROM business_admin_grants'))return [];
    if(sql.includes('FROM market_products')){catalogReads++;return [];}
    if(sql.includes('FROM market_rental_periods')){assert.equal(args[0],9n);return [];}
    if(sql.includes('FROM market_wallets')||sql.includes('FROM market_inventory')){assert.deepEqual(args,[9n]);return [];}
    if(sql.includes('LEFT JOIN business_profiles')){assert.deepEqual(args,[9n,'fixture']);return [{name:'Fixture',profileBusinessId:null}];}
    throw Error('Unexpected market query '+sql);
  }};
  const app=createServer({secret:'market-test-fixture-secret-at-least-32-bytes',open:async()=>db,integrationEnv:{},
    platformEnv:{HALLET_PLATFORM_ADMIN_EMAIL:'root@example.test',HALLET_PLATFORM_ADMIN_GOOGLE_SUB:'market-fixture'}});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.close(resolve)));
  const origin='http://127.0.0.1:'+app.address().port;
  const token=()=>randomBytes(32).toString('base64url');
  const browser='hallet_browser_session='+token();
  const platform={Cookie:browser+'; hallet_platform_session='+token()};
  const owner={Cookie:browser,Authorization:'Bearer '+token()};
  const get=(path,headers)=>fetch(origin+'/api/v1/'+path,{headers});
  const post=(path,headers,body,source=origin)=>fetch(origin+'/api/v1/'+path,{method:'POST',body:JSON.stringify(body),
    headers:{...headers,Origin:source,'Content-Type':'application/json'}});
  const activation={productId:'3',expectedPrice:90,expectedRevision:2,requestId:'1ead2000-3100-4000-8000-000000000001',
    startsAt:null,lookIndex:0};
  assert.equal((await get('platform/market')).status,401);
  assert.equal((await get('platform/market',platform)).status,403);
  assert.equal((await post('platform/market/products',platform,basic)).status,403);
  assert.equal((await post('platform/market/businesses/9/credits',platform,{})).status,403);
  assert.equal((await get('owner/market')).status,401);
  assert.equal((await get('owner/market',owner)).status,403);
  assert.equal((await post('owner/market/rentals',owner,activation)).status,403);
  delegated=false;
  assert.equal((await get('platform/market',platform)).status,200);
  role='owner';
  assert.equal((await post('owner/market/purchase',owner,{productId:'1',expectedPrice:100},'https://other.example')).status,403);
  assert.equal((await post('owner/market/rentals',owner,activation,'https://other.example')).status,403);
  assert.equal((await post('owner/market/rentals',owner,{...activation,businessId:10})).status,400);
  assert.equal((await get('owner/market?businessId=10',owner)).status,400);
  const shop=await get('owner/market',owner);
  assert.equal(shop.status,200);
  const state=await shop.json();
  assert.equal(state.business.name,'Fixture');
  assert.equal(state.balance,0);
  assert.deepEqual(state.equipped,{badgeId:null,themeId:null});
  assert.deepEqual(state.rentals,[]);
  assert.equal(catalogReads,2);
});
