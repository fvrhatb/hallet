const test=require('node:test');
const assert=require('node:assert/strict');
const {offerCampaigns,priceQuote,movePriceQuote,saveCampaign,campaignSlotPrices}=require('./campaigns.cjs');

const zone='Europe/Istanbul';
const offering={id:'8',branch_id:'4',service_id:'2',price_mode:'fixed',price_amount:'499.95',currency_code:'TRY'};
const now='2026-12-07T08:00:00.000Z';
const monday13='2026-12-07T10:00:00.000Z';
const rule=(extra={})=>({
  id:'2',title:'Öğleden sonra',description:'Randevunuz için',kind:'percent',value:'10.00',
  startsAt:'2026-12-01T00:00:00.000Z',endsAt:'2027-01-01T00:00:00.000Z',basis:'appointment',
  weekdays:[1],startTime:'13:00',endTime:'17:00',branchIds:['4'],serviceIds:['2'],state:'published',...extra
});
const quote=(rules,opts={})=>priceQuote({timeZone:zone,rules},offering,{now,startsAt:monday13,...opts});

test('picks the largest saving and calculates money in kuruş',()=>{
  const percentage=quote([rule()]);
  assert.equal(percentage.price,'449.95');
  assert.equal(percentage.discount,'50.00');
  assert.equal(percentage.snapshot.originalDiscount,'50.00');
  const fixed=rule({id:'3',kind:'amount',value:'60.00'});
  const winner=quote([rule(),fixed]);
  assert.equal(winner.price,'439.95');
  assert.equal(winner.campaign.id,'3');
  assert.equal(quote([rule({id:'9'}),rule()]).campaign.id,'2');
  assert.equal(quote([rule({kind:'amount',value:'600.00'})]).price,'0.00');
  assert.notEqual(winner.revision,percentage.revision);
});

test('enforces business weekdays and inclusive start, exclusive end boundaries',()=>{
  const rules=[rule()];
  assert.equal(quote(rules).discount,'50.00');
  for(const startsAt of ['2026-12-07T09:59:00Z','2026-12-07T14:00:00Z','2026-12-08T10:00:00Z']){
    assert.equal(quote(rules,{startsAt}).discount,'0.00');
  }
  assert.equal(quote([rule({startsAt:monday13})]).discount,'50.00');
  assert.equal(quote([rule({endsAt:monday13})]).discount,'0.00');
  const bookingRule=rule({basis:'booking'});
  assert.equal(quote([bookingRule],{startsAt:'2026-12-08T10:00:00Z',now:monday13}).discount,'50.00');
  assert.equal(quote([bookingRule],{now:'2026-12-07T14:00:00Z'}).discount,'0.00');
});

test('filters inactive, cross-scope, expired and non-fixed offers',()=>{
  const ctx={timeZone:zone,rules:[rule(),rule({id:'3',branchIds:['5']}),rule({id:'4',serviceIds:['3']}),
    rule({id:'5',state:'draft'}),rule({id:'6',state:'paused'}),rule({id:'7',endsAt:'2026-12-07T00:00:00Z'}),
    rule({id:'8',startsAt:'2026-12-08T00:00:00Z'})]};
  assert.deepEqual(offerCampaigns(ctx,offering,{now}).map(c=>c.id),['2','8']);
  assert.deepEqual(offerCampaigns(ctx,{...offering,price_mode:'from'},{now}),[]);
  assert.equal(priceQuote(ctx,{...offering,price_mode:'quote',price_amount:null},{now,startsAt:monday13}).price,null);
  assert.equal(priceQuote(ctx,{...offering,price_mode:'from'},{now,startsAt:monday13}).discount,'0.00');
  assert.equal(priceQuote({timeZone:zone,rules:[rule({kind:'amount',value:'30.00'})]},
    {...offering,currency_code:'USD'},{now,startsAt:monday13}).discount,'0.00');
});

test('service cards show only the best discount currently available before selecting a time',()=>{
  const service={...offering,price_amount:'650.00'};
  const available=rule({id:'3',basis:'booking',weekdays:[],startTime:null,endTime:null,value:'20.00'});
  const outsideHours=rule({id:'4',basis:'booking',value:'40.00'});
  const appointmentOnly=rule({id:'5',value:'60.00'});
  const active=offerCampaigns({timeZone:zone,rules:[available,outsideHours,appointmentOnly]},service,{now});
  assert.deepEqual(active.map(c=>c.pricePreview??null),[
    {basePrice:'650.00',price:'520.00',discount:'130.00'},null,null
  ]);
  const upcoming=rule({id:'6',basis:'booking',startsAt:monday13,weekdays:[]});
  assert.equal(offerCampaigns({timeZone:zone,rules:[upcoming]},service,{now})[0].pricePreview,undefined);
  assert.deepEqual(offerCampaigns({timeZone:zone,rules:[available]},service,{now:available.endsAt}),[]);
});

test('only eligible start times carry an advertised price, matching the checkout quote',()=>{
  const service={...offering,price_amount:'650.00'};
  const context={timeZone:zone,rules:[rule({value:'20.00'}),rule({id:'3',value:'90.00',branchIds:['other']})]};
  const times=['2026-12-07T09:45:00Z',monday13,'2026-12-07T14:00:00Z','2026-12-08T10:00:00Z'];
  const slots=times.map(startsAt=>({startsAt}));
  const advertised=campaignSlotPrices(context,service,slots,{now});
  assert.deepEqual(advertised.map(slot=>slot.campaignPrice??null),[
    null,{price:'520.00',discount:'130.00',currency:'TRY',kind:'percent',value:'20.00'},null,null
  ]);
  assert.equal(priceQuote(context,service,{now,startsAt:monday13}).price,advertised[1].campaignPrice.price);
  assert.ok(slots.every(slot=>!slot.campaignPrice));
  assert.deepEqual(campaignSlotPrices(context,{...service,price_mode:'quote',price_amount:null},slots,{now}),slots);
  const booking={timeZone:zone,rules:[rule({basis:'booking',startTime:'10:00',endTime:'12:00',kind:'amount',value:'200.00'}),...context.rules]};
  assert.deepEqual(campaignSlotPrices(booking,service,slots,{now}).map(slot=>slot.campaignPrice?.price),Array(4).fill('450.00'));
});

test('rescheduling uses the original campaign terms and original list price',()=>{
  const original=quote([rule()]);
  const stored={offering_id:8,branch_id:4,price_mode:'fixed',price_amount:original.price,
    currency_code:'TRY',campaign_snapshot:JSON.stringify(original.snapshot),campaign_id:2};
  const live={...offering,price_amount:'999.90'};
  const moved=movePriceQuote(stored,live,{startsAt:'2026-12-08T10:00:00Z'});
  assert.equal(moved.price,'499.95');
  assert.equal(moved.campaign,null);
  assert.equal(moved.snapshot.applied,false);
  assert.equal(moved.snapshot.originalDiscount,'50.00');
  const returned=movePriceQuote({...stored,price_amount:moved.price,campaign_snapshot:moved.snapshot},live,
    {startsAt:'2026-12-14T10:00:00Z'});
  assert.equal(returned.price,'449.95');
  assert.equal(returned.campaign.id,'2');
  const booking=quote([rule({basis:'booking'})],{now:monday13});
  assert.equal(movePriceQuote({...stored,campaign_snapshot:booking.snapshot},live,{startsAt:'2028-01-01T00:00:00Z'}).price,'449.95');
  assert.equal(movePriceQuote({...stored,campaign_snapshot:null,campaign_id:null},live,{startsAt:monday13}).price,'449.95');
});

test('rejects another business’s target or campaign before any mutation',async()=>{
  const valid={title:'Deneme',description:'',kind:'percent',value:'10',startsAt:'2026-12-07T13:00',
    endsAt:'2026-12-07T17:00',basis:'appointment',weekdays:[],startTime:null,endTime:null,branchIds:['7'],
    serviceIds:[],state:'draft'};
  const calls=[];
  const db={async query(sql,params){
    calls.push({sql,params});
    if(sql.includes('FROM businesses'))return[{timeZone:zone}];
    if(sql.includes('FROM branches'))return[];
    if(sql.includes('FROM business_campaigns'))return[];
    throw new Error('Unexpected mutation');
  }};
  await assert.rejects(saveCampaign(db,'1',valid),error=>error.status===400);
  assert.deepEqual(calls.at(-1).params,['1','7']);
  await assert.rejects(saveCampaign(db,'1',{...valid,branchIds:[],id:'9'}),error=>error.status===404);
  assert.deepEqual(calls.at(-1).params,['1','9']);
});
