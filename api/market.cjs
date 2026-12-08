const {fail,id,instant,transaction}=require('./common.cjs');
const {readProfile}=require('./profile.cjs');
const {createHash}=require('node:crypto');
const {DateTime}=require('luxon');
const {planBenefits,hasActiveMultiPlan}=require('./plan-benefits.cjs');

const maxPrice=1000000;
const maxBalance=1000000000;
const welcomeGiftRequestId='c69f98e3-0617-4e2c-9c11-b49db7a45d46';
const kinds=new Set(['badge','theme','limited']);
const art={badge:new Set(['copper','amethyst','crown']),theme:new Set(['ember','plum','forest'])};
const productFields=`p.id,p.kind,p.name,p.description,p.price,p.badge_style badgeStyle,p.theme_style themeStyle,
  p.starts_at_utc startsAt,p.ends_at_utc endsAt,p.enabled,p.revision,t.duration_mode rentalDuration,t.scheduled_start rentalScheduled,t.looks rentalLooks`;
const productSource='FROM market_products p LEFT JOIN market_timed_products t ON t.product_id=p.id';
const invFields=`product_id productId,kind,name,badge_style badgeStyle,theme_style themeStyle,price,purchased_at_utc purchasedAt`;
const rentalFields=`id,product_id productId,name,description,price,starts_at_utc startsAt,ends_at_utc endsAt,looks,look_index lookIndex`;
const businessSelect=`SELECT b.id,b.name,b.slug,COALESCE(w.balance,0) balance FROM businesses b
  LEFT JOIN market_wallets w ON w.business_id=b.id`;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const bounded=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const ownFields=(value,fields)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
const asId=value=>BigInt(id(value));

function clean(value,max,label,{optional=false}={}){
  const trimmed=typeof value==='string'?value.trim():null;
  if(trimmed===null||(!optional&&!trimmed)||[...trimmed].length>max||/[\p{Cc}\p{Cs}]/u.test(trimmed)){
    fail(400,`${label} en fazla ${max} karakter olmalı.`);
  }
  return trimmed;
}

function marketProductInput(input,{update=false}={}){
  const keys=['kind','name','description','price','badgeStyle','themeStyle','startsAt','endsAt','enabled'];
  if(input && Object.hasOwn(input,'rental'))keys.push('rental');
  if(!ownFields(input,update?[...keys,'revision']:keys))fail(400,'Geçerli ürün alanları gerekli.');
  const {kind,badgeStyle,themeStyle,price,enabled,revision}=input;
  if(!kinds.has(kind)||!bounded(price,1,maxPrice)||typeof enabled!=='boolean'||(update&&!bounded(revision,1,4294967295))){
    fail(400,'Geçerli ürün türü, kredi fiyatı ve durum gerekli.');
  }
  if((kind==='theme'?badgeStyle!==null:!art.badge.has(badgeStyle))||
    (kind==='badge'?themeStyle!==null:!art.theme.has(themeStyle)))fail(400,'Ürünün türüne uygun görseli seçin.');
  let startsAt=null,endsAt=null;
  if(kind==='limited'){
    startsAt=instant(input.startsAt);endsAt=instant(input.endsAt);
    if(endsAt<=startsAt||startsAt.getUTCFullYear()<1001||endsAt.getUTCFullYear()>9998)fail(400,'Satış bitişi başlangıçtan sonra olmalı.');
  }else if(input.startsAt!==null||input.endsAt!==null)fail(400,'Satış tarihleri sınırlı koleksiyonlara özeldir.');
  const rental=input.rental==null?null:timedSettings(input.rental);
  if(rental && (kind!=='theme' || themeStyle!==rental.looks[0].themeStyle)){
    fail(400,'Süreli vitrin için ilk görünümün temasını kullanın.');
  }
  return {kind,name:clean(input.name,80,'Ürün adı'),description:clean(input.description,240,'Açıklama',{optional:true}),
    price,badgeStyle,themeStyle,startsAt,endsAt,enabled,revision,rental};
}

function timedSettings(input){
  if(!ownFields(input,['duration','scheduled','looks']) || !['week','month'].includes(input.duration) ||
    typeof input.scheduled!=='boolean' || !Array.isArray(input.looks) || !bounded(input.looks.length,1,3)){
    fail(400,'Süreli vitrin için hafta veya ay ve 1–3 görünüm seçin.');
  }
  const looks=input.looks.map(look=>{
    if(!ownFields(look,['name','badgeStyle','themeStyle']) || !art.badge.has(look.badgeStyle) || !art.theme.has(look.themeStyle)){
      fail(400,'Her görünüm için tema ve rozet seçin.');
    }
    return {name:clean(look.name,60,'Görünüm adı'),badgeStyle:look.badgeStyle,themeStyle:look.themeStyle};
  });
  if(new Set(looks.map(look=>look.name.toLocaleLowerCase('tr'))).size!==looks.length)fail(400,'Görünüm adları farklı olmalı.');
  return {duration:input.duration,scheduled:input.scheduled,looks};
}

const decodeLooks=value=>Array.isArray(value)?value:JSON.parse(value);

function marketProductAvailable({enabled,startsAt,endsAt},now=Date.now()){
  return Boolean(Number(enabled)===1&&(!startsAt||+startsAt<=now)&&(!endsAt||now<+endsAt));
}

function productDto({rentalDuration,rentalScheduled,rentalLooks,...row},now){
  const rental=rentalDuration?{duration:rentalDuration,scheduled:Number(rentalScheduled)===1,looks:decodeLooks(rentalLooks)}:null;
  return {...row,id:String(row.id),price:Number(row.price),enabled:Number(row.enabled)===1,revision:Number(row.revision),
    available:marketProductAvailable(row,now),rental};
}

async function marketProducts(conn,{publicOnly=false,now=Date.now()}={}){
  const rows=await conn.query(`SELECT ${productFields} ${productSource}${publicOnly?' WHERE p.enabled=1':''} ORDER BY p.id`);
  const products=rows.map(row=>productDto(row,now));
  return publicOnly?products.filter(product=>product.available):products;
}

async function getProduct(conn,productId,{lock=false}={}){
  const [row]=await conn.query(`SELECT ${productFields} ${productSource} WHERE p.id=?${lock?' LOCK IN SHARE MODE':''}`,[productId]);
  if(!row)fail(404,'Market ürünü bulunamadı.');
  return row;
}

async function saveMarketProduct(conn,value,input,actor){
  const update=value!==null,product=marketProductInput(input,{update});
  const values=[product.name,product.description,product.price,product.badgeStyle,product.themeStyle,product.startsAt,
    product.endsAt,Number(product.enabled),actor];
  let productId;
  if(update){
    productId=asId(value);
    const current=await getProduct(conn,productId);
    if(current.kind!==product.kind || Boolean(current.rentalDuration)!==Boolean(product.rental)){
      fail(400,'Var olan ürünün türü değiştirilemez.');
    }
    const result=await conn.query(`UPDATE market_products SET name=?,description=?,price=?,badge_style=?,theme_style=?,
      starts_at_utc=?,ends_at_utc=?,enabled=?,updated_by=?,revision=revision+1 WHERE id=? AND revision=? AND kind=?`,
      [...values,productId,product.revision,product.kind]);
    if(Number(result.affectedRows)!==1)fail(409,'Ürün değişti. Güncel bilgileri yükleyip tekrar deneyin.');
  }else{
    const result=await conn.query(`INSERT INTO market_products
      (name,description,price,badge_style,theme_style,starts_at_utc,ends_at_utc,enabled,updated_by,kind) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [...values,product.kind]);
    productId=result.insertId;
  }
  if(product.rental){
    const {duration,scheduled,looks}=product.rental;
    await conn.query(`INSERT INTO market_timed_products (product_id,duration_mode,scheduled_start,looks)
      VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE duration_mode=VALUES(duration_mode),scheduled_start=VALUES(scheduled_start),looks=VALUES(looks)`,
    [productId,duration,Number(scheduled),JSON.stringify(looks)]);
  }
  return productDto(await getProduct(conn,productId));
}

async function readWallet(conn,businessId){
  const [row]=await conn.query('SELECT balance,badge_product_id badgeId,theme_product_id themeId FROM market_wallets WHERE business_id=?',[businessId]);
  return {balance:Number(row?.balance??0),equipped:{badgeId:row?.badgeId==null?null:String(row.badgeId),themeId:row?.themeId==null?null:String(row.themeId)}};
}

async function ensureWallet(conn,businessId){
  await conn.query(`INSERT INTO market_wallets (business_id) VALUES (?) ON DUPLICATE KEY UPDATE business_id=VALUES(business_id)`,[businessId]);
  return readWallet(conn,businessId);
}

// The owner market view wraps these writes in a transaction.
async function grantPlanMarketGift(conn,businessId){
  const [business]=await conn.query('SELECT id FROM businesses WHERE id=? FOR UPDATE',[businessId]);
  if(!business || !await hasActiveMultiPlan(conn,businessId))return 0;
  const [existing]=await conn.query(`SELECT id FROM market_credit_entries
    WHERE business_id=? AND request_id=? FOR UPDATE`,[businessId,welcomeGiftRequestId]);
  if(existing)return 0;
  const credits=planBenefits.multi.marketGiftCredits;
  const wallet=await ensureWallet(conn,businessId);
  if(wallet.balance>maxBalance-credits)return 0;
  await conn.query('UPDATE market_wallets SET balance=balance+? WHERE business_id=?',[credits,businessId]);
  await conn.query(`INSERT INTO market_credit_entries (business_id,delta,reason,actor_email,request_id)
    VALUES (?,?,?,?,?)`,[businessId,credits,'Çok Şubeli paket hoş geldin hediyesi','hallet-system',welcomeGiftRequestId]);
  return credits;
}

async function readOwnerMarket(conn,businessId,slug){
  const {name,image,imageKind,coverImage,cardMode,address}=await readProfile(conn,businessId,slug);
  const wallet=await readWallet(conn,businessId);
  const inventory=await conn.query(`SELECT ${invFields} FROM market_inventory WHERE business_id=? ORDER BY purchased_at_utc DESC,product_id DESC`,[businessId]);
  const serverNow=new Date();
  return {...wallet,business:{name,image,imageKind,coverImage,cardMode,address},products:await marketProducts(conn,{publicOnly:true,now:+serverNow}),
    rentals:await readMarketRentals(conn,businessId,serverNow),serverNow,
    inventory:inventory.map(row=>({...row,productId:String(row.productId)}))};
}

async function inventoryItem(conn,businessId,productId){
  const [owned]=await conn.query(`SELECT ${invFields} FROM market_inventory WHERE business_id=? AND product_id=?`,[businessId,productId]);
  return owned;
}

// The caller holds the business write lock and wraps purchase and wallet writes in a transaction.
async function buyMarketProduct(conn,businessId,input,actor,now=Date.now){
  if(!ownFields(input,['productId','expectedPrice','expectedRevision'])||!bounded(input.expectedPrice,1,maxPrice)||
    !bounded(input.expectedRevision,1,4294967295))fail(400,'Geçerli ürün, fiyat ve ürün sürümü gerekli.');
  const productId=asId(input.productId),wallet=await ensureWallet(conn,businessId);
  if(await inventoryItem(conn,businessId,productId))return;
  const product=await getProduct(conn,productId,{lock:true});
  if(product.rentalDuration)fail(400,'Süreli vitrin için etkinleştirme ekranını kullanın.');
  if(!marketProductAvailable(product,now()))fail(409,'Bu ürünün satışı sona erdi veya henüz başlamadı.');
  const {kind,name,badgeStyle,themeStyle}=product,price=Number(product.price);
  if(price!==input.expectedPrice)fail(409,'Ürünün fiyatı değişti. Güncel fiyatı kontrol edin.');
  if(Number(product.revision)!==input.expectedRevision)fail(409,'Ürün değişti. Satın almadan önce yeniden önizleyin.');
  if(wallet.balance<price)fail(409,'Bu ürün için market kredin yetersiz.');
  await conn.query(`INSERT INTO market_inventory (business_id,product_id,kind,name,badge_style,theme_style,price)
    VALUES (?,?,?,?,?,?,?)`,[businessId,productId,kind,name,badgeStyle,themeStyle,price]);
  await conn.query('UPDATE market_wallets SET balance=balance-? WHERE business_id=?',[price,businessId]);
  await conn.query(`INSERT INTO market_credit_entries (business_id,delta,reason,actor_email,product_id) VALUES (?,?,?,?,?)`,
    [businessId,-price,'Market alışverişi',actor,productId]);
}

async function equipMarketProduct(conn,businessId,input){
  if(!ownFields(input,['slot','productId'])||!['badge','theme'].includes(input.slot))fail(400,'Geçerli bir görünüm alanı seçin.');
  const {slot}=input,productId=input.productId===null?null:asId(input.productId);
  await ensureWallet(conn,businessId);
  if(productId!==null){
    const owned=await inventoryItem(conn,businessId,productId);
    if(!art[slot].has(owned?.[slot+'Style']))fail(404,'Bu görünüm işletmenin envanterinde yok.');
  }
  await conn.query(`UPDATE market_wallets SET ${slot==='badge'?'badge_product_id':'theme_product_id'}=? WHERE business_id=?`,[productId,businessId]);
}

function rentalEnd(start,duration){
  const local=DateTime.fromJSDate(start,{zone:'Europe/Istanbul'});
  return local.plus(duration==='month'?{months:1}:{days:7}).toJSDate();
}

function rentalDto(row,now){
  const status=now<row.startsAt?'scheduled':now<row.endsAt?'active':'expired';
  return {...row,id:String(row.id),productId:String(row.productId),price:Number(row.price),looks:decodeLooks(row.looks),
    lookIndex:Number(row.lookIndex),status};
}

async function readMarketRentals(conn,businessId,now=new Date()){
  const rows=await conn.query(`SELECT ${rentalFields} FROM market_rental_periods WHERE business_id=?
    ORDER BY (ends_at_utc>?) DESC,starts_at_utc DESC,id DESC LIMIT 35`,[businessId,now]);
  return rows.map(row=>rentalDto(row,now));
}

// The salon row lock and transaction are held by ownerApi for every Market write.
async function buyMarketRental(conn,businessId,input,actor,clock=Date.now){
  if(!ownFields(input,['productId','expectedPrice','expectedRevision','requestId','startsAt','lookIndex']) ||
    !bounded(input.expectedPrice,1,maxPrice) || !bounded(input.expectedRevision,1,4294967295) ||
    !bounded(input.lookIndex,0,2) || typeof input.requestId!=='string' || !uuid.test(input.requestId)){
    fail(400,'Geçerli ürün, görünüm ve satın alma bilgisi gerekli.');
  }
  const productId=asId(input.productId),requestId=input.requestId.toLowerCase();
  if(requestId===welcomeGiftRequestId)fail(400,'Bu işlem kimliği sistem için ayrılmıştır.');
  const requested=input.startsAt===null?null:instant(input.startsAt);
  const fingerprint=createHash('sha256').update(JSON.stringify([
    String(productId),input.expectedPrice,input.expectedRevision,requested?.toISOString()??null,input.lookIndex
  ])).digest('hex');
  const [prior]=await conn.query('SELECT request_hash requestHash FROM market_rental_periods WHERE business_id=? AND request_id=?',[businessId,requestId]);
  if(prior){
    if(prior.requestHash!==fingerprint)fail(409,'Bu satın alma isteği farklı bilgilerle kaydedilmiş.');
    return;
  }
  const product=productDto(await getProduct(conn,productId,{lock:true}));
  const now=new Date(clock());
  if(!product.rental)fail(400,'Bu ürün süreli vitrin değil.');
  if(!marketProductAvailable(product,+now))fail(409,'Bu vitrin şu anda satışta değil.');
  if(product.price!==input.expectedPrice || product.revision!==input.expectedRevision)fail(409,'Ürün değişti. Güncel koşulları kontrol edin.');
  if(input.lookIndex>=product.rental.looks.length)fail(400,'Bu görünüm ürüne dahil değil.');
  if(requested && (!product.rental.scheduled || requested<now || +requested>+now+180*86400000)){
    fail(400,'Başlangıç, izin verilen ürünlerde gelecek 180 gün içinde seçilebilir.');
  }
  const startsAt=requested??now,endsAt=rentalEnd(startsAt,product.rental.duration);
  const [overlap]=await conn.query(`SELECT id FROM market_rental_periods WHERE business_id=?
    AND ends_at_utc>? AND starts_at_utc<? LIMIT 1`,[businessId,startsAt,endsAt]);
  if(overlap)fail(409,'Bu tarih aralığında etkin veya planlı bir vitrininiz var.');
  const wallet=await ensureWallet(conn,businessId);
  if(wallet.balance<product.price)fail(409,'Bu ürün için market kredin yetersiz.');
  await conn.query(`INSERT INTO market_rental_periods (business_id,product_id,name,description,price,starts_at_utc,ends_at_utc,looks,
    look_index,request_id,request_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  [businessId,productId,product.name,product.description,product.price,startsAt,endsAt,JSON.stringify(product.rental.looks),
    input.lookIndex,requestId,fingerprint]);
  await conn.query('UPDATE market_wallets SET balance=balance-? WHERE business_id=?',[product.price,businessId]);
  await conn.query(`INSERT INTO market_credit_entries (business_id,delta,reason,actor_email,request_id) VALUES (?,?,?,?,?)`,
    [businessId,-product.price,'Süreli vitrin · '+product.name,actor,requestId]);
}

async function selectRentalLook(conn,businessId,input,now=new Date()){
  if(!ownFields(input,['rentalId','lookIndex']) || !bounded(input.lookIndex,0,2))fail(400,'Geçerli görünüm seçin.');
  const rentalId=asId(input.rentalId);
  const [row]=await conn.query('SELECT ends_at_utc endsAt,looks FROM market_rental_periods WHERE id=? AND business_id=?',[rentalId,businessId]);
  if(!row)fail(404,'Süreli vitrin bulunamadı.');
  if(row.endsAt<=now)fail(409,'Bu vitrinin süresi doldu.');
  if(input.lookIndex>=decodeLooks(row.looks).length)fail(400,'Bu görünüm ürüne dahil değil.');
  await conn.query('UPDATE market_rental_periods SET look_index=? WHERE id=? AND business_id=?',[input.lookIndex,rentalId,businessId]);
}

function projectMarketAppearance(base,periods,now){
  const active=periods.find(row=>row.startsAt<=now && now<row.endsAt);
  const nextChangeAt=active?.endsAt??periods.find(row=>now<row.startsAt)?.startsAt??null;
  if(!active)return {...base,base,nextChangeAt,serverNow:now,rental:null};
  const {id,name,description,startsAt,endsAt,looks,lookIndex}=active;
  const look=looks[lookIndex];
  return {badge:{style:look.badgeStyle,name,temporary:true,endsAt},theme:{style:look.themeStyle,name:look.name},base,
    nextChangeAt,serverNow:now,rental:{id,name,description,startsAt,endsAt}};
}

async function readMarketAppearance(conn,businessId,now=new Date()){
  const [row]=await conn.query(`SELECT w.badge_product_id badgeId,badge.badge_style badgeStyle,badge.name badgeName,theme.theme_style themeStyle,theme.name themeName
    FROM market_wallets w LEFT JOIN market_inventory badge ON badge.business_id=w.business_id AND badge.product_id=w.badge_product_id
    LEFT JOIN market_inventory theme ON theme.business_id=w.business_id AND theme.product_id=w.theme_product_id
    WHERE w.business_id=?`,[businessId]);
  const periods=await conn.query(`SELECT ${rentalFields} FROM market_rental_periods WHERE business_id=? AND ends_at_utc>?
    ORDER BY starts_at_utc ASC LIMIT 2`,[businessId,now]);
  const base={badge:row?.badgeStyle?{id:String(row.badgeId),style:row.badgeStyle,name:row.badgeName}:null,
    theme:row?.themeStyle?{style:row.themeStyle,name:row.themeName}:null};
  return projectMarketAppearance(base,periods.map(period=>rentalDto(period,now)),now);
}

function businessDto(row){return {...row,id:String(row.id),balance:Number(row.balance)};}

async function readPublicMarketBadges(conn,businessId){
  const rows=await conn.query(`SELECT i.product_id id,i.name,i.kind,i.badge_style style,p.description,
    COALESCE(w.badge_product_id=i.product_id,0) equipped
    FROM market_inventory i JOIN market_products p ON p.id=i.product_id
    LEFT JOIN market_wallets w ON w.business_id=i.business_id
    WHERE i.business_id=? AND i.badge_style IS NOT NULL ORDER BY equipped DESC,i.purchased_at_utc DESC,i.product_id DESC`,[businessId]);
  return rows.map(({id,name,kind,style,description,equipped})=>({id:String(id),name,kind,style,description,equipped:Number(equipped)===1}));
}

async function listMarketBusinesses(conn,{q='',before}={}){
  const search=clean(q,160,'Arama',{optional:true}),filters=[],args=[];
  if(search){filters.push('(LOCATE(?,b.name)>0 OR LOCATE(?,b.slug)>0)');args.push(search,search.toLowerCase());}
  if(before!==undefined){filters.push('b.id<?');args.push(asId(before));}
  const rows=await conn.query(businessSelect+(filters.length?' WHERE '+filters.join(' AND '):'')+' ORDER BY b.id DESC LIMIT 25',args);
  const businesses=rows.slice(0,24).map(businessDto);
  return {businesses,nextCursor:rows.length>24?businesses.at(-1).id:null};
}

async function readMarketBusiness(conn,value){
  const businessId=asId(value);
  const [business]=await conn.query(businessSelect+' WHERE b.id=?',[businessId]);
  if(!business)fail(404,'İşletme bulunamadı.');
  const history=await conn.query(`SELECT e.delta,e.reason,e.actor_email actorEmail,e.created_at_utc createdAt,i.name productName
    FROM market_credit_entries e LEFT JOIN market_inventory i ON i.business_id=e.business_id AND i.product_id=e.product_id
    WHERE e.business_id=? ORDER BY e.id DESC LIMIT 30`,[businessId]);
  const serverNow=new Date();
  return {business:businessDto(business),history,rentals:await readMarketRentals(conn,businessId,serverNow),serverNow};
}

async function changeMarketCredit(conn,value,input,actor){
  if(!ownFields(input,['delta','reason','requestId'])||!bounded(input.delta,-maxPrice,maxPrice)||input.delta===0||
    typeof input.requestId!=='string'||!uuid.test(input.requestId))fail(400,'Geçerli, sıfırdan farklı bir kredi miktarı gerekli.');
  const businessId=asId(value),reason=clean(input.reason,180,'Kredi gerekçesi'),requestId=input.requestId.toLowerCase();
  if(requestId===welcomeGiftRequestId)fail(400,'Bu işlem kimliği sistem için ayrılmıştır.');
  return transaction(conn,async()=>{
    const [business]=await conn.query('SELECT id FROM businesses WHERE id=? FOR UPDATE',[businessId]);
    if(!business)fail(404,'İşletme bulunamadı.');
    const wallet=await ensureWallet(conn,businessId);
    const [prior]=await conn.query('SELECT delta,reason,actor_email actorEmail FROM market_credit_entries WHERE business_id=? AND request_id=?',[businessId,requestId]);
    if(prior){
      if(Number(prior.delta)!==input.delta||prior.reason!==reason||prior.actorEmail!==actor)fail(409,'Bu kredi işlemi farklı bilgilerle kaydedilmiş.');
      return readMarketBusiness(conn,businessId);
    }
    const balance=wallet.balance+input.delta;
    if(balance<0||balance>maxBalance)fail(409,'Bu işlem kredi bakiyesinin sınırlarını aşıyor.');
    await conn.query('UPDATE market_wallets SET balance=? WHERE business_id=?',[balance,businessId]);
    await conn.query(`INSERT INTO market_credit_entries (business_id,delta,reason,actor_email,request_id) VALUES (?,?,?,?,?)`,
      [businessId,input.delta,reason,actor,requestId]);
    return readMarketBusiness(conn,businessId);
  });
}

module.exports={marketProductInput,marketProductAvailable,marketProducts,saveMarketProduct,readOwnerMarket,buyMarketProduct,equipMarketProduct,
  readMarketAppearance,readPublicMarketBadges,listMarketBusinesses,readMarketBusiness,changeMarketCredit,buyMarketRental,selectRentalLook,
  rentalEnd,projectMarketAppearance,grantPlanMarketGift};
