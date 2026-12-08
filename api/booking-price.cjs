const {fail,id,instant,salonSlug}=require('./common.cjs');
const {loadCampaigns,priceQuote}=require('./campaigns.cjs');

function publicPriceQuote(quote) {
  const {snapshot,...price}=quote;
  return price;
}

function requirePriceApproval(quote,revision,required,previousPrice) {
  if(revision===quote.revision || (revision===undefined && !required))return;
  throw Object.assign(new Error('Randevu koşulları değişti. Güncel tutarı ve süreyi kontrol edip tekrar onaylayın.'),{
    status:409,code:'PRICE_CHANGED',priceQuote:{...publicPriceQuote(quote),...(previousPrice!==undefined?{previousPrice}:{})}
  });
}

async function readPriceQuote(conn,slug,input,enabled) {
  if(!enabled)return {priceQuote:null};
  const startsAt=instant(input.startsAt);
  const [offering]=await conn.query(`SELECT o.id,o.business_id,o.branch_id,o.service_id,o.price_mode,o.price_amount,o.currency_code,
    s.name service_name,o.duration_minutes,o.buffer_before_minutes,o.buffer_after_minutes,o.price_note,b.time_zone business_time_zone
    FROM businesses b JOIN branches br ON br.business_id=b.id
    JOIN offerings o ON o.business_id=b.id AND o.branch_id=br.id
    JOIN services s ON s.business_id=b.id AND s.id=o.service_id
    WHERE b.slug=? AND br.id=? AND o.id=? AND b.is_active AND br.is_active AND o.is_active AND s.is_active`,
    [salonSlug(slug),id(input.branchId),id(input.offeringId)]);
  if(!offering)fail(404,'Hizmet bulunamadı.');
  const context=await loadCampaigns(conn,offering.business_id,{timeZone:offering.business_time_zone});
  return {priceQuote:publicPriceQuote(priceQuote(context,offering,{startsAt,now:new Date()}))};
}

function storedCampaign(row) {
  if(!row.campaign_snapshot)return null;
  return typeof row.campaign_snapshot==='string'?JSON.parse(row.campaign_snapshot):row.campaign_snapshot;
}

function bookedPrice(row) {
  const snapshot=storedCampaign(row);
  if(!snapshot)return undefined;
  return {priceMode:row.price_mode,basePrice:snapshot.basePrice,currency:row.currency_code,price:row.price_amount,
    serviceName:row.service_name,durationMinutes:row.duration_minutes,priceNote:row.price_note??null,discount:snapshot.applied?snapshot.originalDiscount:'0.00',
    campaign:snapshot.applied?{...snapshot.rule,timeZone:snapshot.timeZone}:null};
}

module.exports={publicPriceQuote,requirePriceApproval,readPriceQuote,bookedPrice};
