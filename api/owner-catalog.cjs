const {fail,id}=require('./common.cjs');
const {readBusinessPlan}=require('./plan-catalog.cjs');

const dbId=value=>BigInt(id(value));
const placeholders=values=>values.map(()=>'?').join(',');

function fields(input,allowed) {
  if(!input || typeof input!=='object' || Array.isArray(input) ||
    Object.keys(input).some(key=>!allowed.includes(key))) fail(400,'Geçersiz katalog bilgisi.');
}

function entry(input,...extraFields) {
  fields(input,['id','name','active',...extraFields]);
  const name=typeof input.name==='string' ? input.name.trim() : '';
  if(!name || [...name].length>160) fail(400,'Ad 1–160 karakter olmalı.');
  return {id:input.id===undefined ? null : dbId(input.id),name,active:activeFlag(input.active)};
}

function activeFlag(value) {
  if(typeof value!=='boolean') fail(400,'Etkinlik durumu gerekli.');
  return Number(value);
}

function unique(values,message) {
  if(new Set(values).size!==values.length) fail(400,message);
  return values;
}

function ids(input) {
  if(!Array.isArray(input)) fail(400,'Kimlik listesi gerekli.');
  return unique(input.map(dbId),'Aynı kimlik birden fazla kez kullanılamaz.');
}

function offerDetails(input) {
  fields(input,['branchId','durationMinutes','priceMode','price','active','staffIds']);
  const {durationMinutes,priceMode,price}=input;
  if(!Number.isInteger(durationMinutes) || durationMinutes<1 || durationMinutes>65535) {
    fail(400,'Hizmet süresi 1–65535 dakika arasında olmalı.');
  }
  if(!['fixed','from','quote'].includes(priceMode)) fail(400,'Geçersiz fiyat biçimi.');
  if(priceMode==='quote') {
    if(price!==null) fail(400,'Teklif usulü hizmet için tutar belirtilmemeli.');
  } else if(!['number','string'].includes(typeof price) || !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(String(price))) {
    fail(400,'Fiyat en fazla iki ondalık basamaklı, negatif olmayan bir tutar olmalı.');
  }
  return {
    branchId:dbId(input.branchId),durationMinutes,priceMode,price:price===null ? null : String(price),
    active:activeFlag(input.active),staffIds:ids(input.staffIds)
  };
}

async function readCatalog(conn,businessId,{includeServiceDetails=false}={}) {
  const scope=[dbId(businessId)];
  const staffDetails=includeServiceDetails?`,
    (SELECT i.digest FROM staff_images i WHERE i.business_id=resources.business_id AND i.resource_id=resources.id) imageVersion`:'';
  const staff=await conn.query(`SELECT id,name,is_active active${staffDetails} FROM resources
    WHERE business_id=? AND kind='staff' ORDER BY name,id`,scope);
  const assignments=await conn.query(`SELECT ba.resource_id resourceId,ba.branch_id branchId FROM branch_resources ba
    JOIN resources r ON r.business_id=ba.business_id AND r.id=ba.resource_id
    WHERE ba.business_id=? AND ba.is_active AND r.kind='staff' ORDER BY ba.branch_id`,scope);
  const serviceDetails=includeServiceDetails?`,description,
    (SELECT i.digest FROM service_images i WHERE i.business_id=services.business_id AND i.service_id=services.id) imageVersion`:'';
  const services=await conn.query(`SELECT id,name,is_active active${serviceDetails} FROM services WHERE business_id=? ORDER BY name,id`,scope);
  const offerDetails=includeServiceDetails?',currency_code currency,price_note priceNote':'';
  const offers=await conn.query(`SELECT id,service_id serviceId,branch_id branchId,duration_minutes durationMinutes,
    price_mode priceMode,price_amount price,is_active active${offerDetails} FROM offerings WHERE business_id=? ORDER BY branch_id`,scope);
  const eligible=await conn.query(`SELECT er.offering_id offeringId,er.resource_id resourceId FROM offering_resources er
    JOIN branch_resources ba USING (business_id,branch_id,resource_id)
    JOIN resources r ON r.business_id=er.business_id AND r.id=er.resource_id
    WHERE er.business_id=? AND er.is_active AND ba.is_active AND r.kind='staff' ORDER BY er.resource_id`,scope);

  const staffById=new Map(staff.map(row=>[String(row.id),{id:String(row.id),name:row.name,active:Boolean(row.active),branchIds:[],
    ...(includeServiceDetails?{imageVersion:row.imageVersion??null}:{})}]));
  const servicesById=new Map(services.map(row=>[String(row.id),{id:String(row.id),name:row.name,active:Boolean(row.active),
    ...(includeServiceDetails?{description:row.description??null,imageVersion:row.imageVersion??null}:{}),offers:[]}]));
  const offersById=new Map();
  for(const row of assignments) staffById.get(String(row.resourceId)).branchIds.push(String(row.branchId));
  for(const row of offers) {
    const offer={
      id:String(row.id),branchId:String(row.branchId),durationMinutes:row.durationMinutes,priceMode:row.priceMode,
      price:row.price,active:Boolean(row.active),staffIds:[],
      ...(includeServiceDetails?{currency:row.currency??'TRY',priceNote:row.priceNote??null}:{})
    };
    offersById.set(String(row.id),offer);
    servicesById.get(String(row.serviceId)).offers.push(offer);
  }
  for(const row of eligible) offersById.get(String(row.offeringId)).staffIds.push(String(row.resourceId));
  return {staff:[...staffById.values()],services:[...servicesById.values()]};
}

async function checkBranches(conn,businessId,branchIds) {
  if(!branchIds.length) return;
  const branches=await conn.query(`SELECT id FROM branches WHERE business_id=? AND id IN (${placeholders(branchIds)})`,
    [businessId,...branchIds]);
  if(branches.length!==branchIds.length) fail(404,'Şube bulunamadı.');
}

async function saveStaff(conn,businessId,input) {
  const staff=entry(input,'branchIds');
  const branchIds=ids(input.branchIds);
  businessId=dbId(businessId);
  await checkBranches(conn,businessId,branchIds);

  let staffId=staff.id;
  const [existing]=staffId===null?[]:await conn.query(
    "SELECT id,is_active active FROM resources WHERE business_id=? AND id=? AND kind='staff'",[businessId,staffId]);
  if(staffId!==null && !existing) fail(404,'Çalışan bulunamadı.');
  if(staff.active && Number(existing?.active)!==1) {
    // Both panels lock the business before changing staff.
    const plan=await readBusinessPlan(conn,businessId);
    if(plan?.staffLimit!=null) {
      const [{count}]=await conn.query("SELECT COUNT(*) count FROM resources WHERE business_id=? AND kind='staff' AND is_active=1",[businessId]);
      if(Number(count)>=plan.staffLimit) fail(409,'Paketinizin aktif personel sınırına ulaştınız.');
    }
  }
  if(staffId===null) {
    const result=await conn.query("INSERT INTO resources (business_id,kind,name,is_active) VALUES (?,'staff',?,?)",
      [businessId,staff.name,staff.active]);
    staffId=result.insertId;
  } else {
    await conn.query("UPDATE resources SET name=?,is_active=? WHERE business_id=? AND id=? AND kind='staff'",
      [staff.name,staff.active,businessId,staffId]);
  }

  const excluded=branchIds.length ? ` AND branch_id NOT IN (${placeholders(branchIds)})` : '';
  await conn.query(`UPDATE branch_resources SET is_active=0 WHERE business_id=? AND resource_id=? AND is_active${excluded}`,
    [businessId,staffId,...branchIds]);
  if(branchIds.length) {
    await conn.query(`INSERT INTO branch_resources (business_id,branch_id,resource_id,is_active)
      VALUES ${branchIds.map(()=>'(?,?,?,1)').join(',')} ON DUPLICATE KEY UPDATE is_active=1`,
      branchIds.flatMap(branchId=>[businessId,branchId,staffId]));
  }
  return {id:String(staffId)};
}

async function checkOfferStaff(conn,businessId,offers) {
  const staffIds=[...new Set(offers.flatMap(offer=>offer.staffIds))];
  if(!staffIds.length) return;
  const branchIds=offers.map(offer=>offer.branchId);
  const rows=await conn.query(`SELECT ba.branch_id branchId,ba.resource_id resourceId FROM branch_resources ba
    JOIN resources r ON r.business_id=ba.business_id AND r.id=ba.resource_id
    WHERE ba.business_id=? AND ba.is_active AND r.kind='staff'
      AND ba.branch_id IN (${placeholders(branchIds)}) AND ba.resource_id IN (${placeholders(staffIds)})`,
    [businessId,...branchIds,...staffIds]);
  const assignments=new Set(rows.map(row=>`${row.branchId}:${row.resourceId}`));
  for(const {branchId,staffIds} of offers) {
    if(staffIds.some(staffId=>!assignments.has(`${branchId}:${staffId}`))) fail(400,'Çalışan hizmetin şubesinde görevli olmalı.');
  }
}

async function saveOffer(conn,businessId,serviceId,offer,existingId) {
  const {branchId,durationMinutes,priceMode,price,active,staffIds}=offer;
  const details=[durationMinutes,priceMode,price,active];
  let offeringId=existingId;
  if(offeringId!==undefined) {
    await conn.query(`UPDATE offerings SET duration_minutes=?,price_mode=?,price_amount=?,is_active=?
      WHERE business_id=? AND branch_id=? AND service_id=? AND id=?`,
      [...details,businessId,branchId,serviceId,offeringId]);
  } else {
    const result=await conn.query(`INSERT INTO offerings
      (business_id,branch_id,service_id,duration_minutes,price_mode,price_amount,is_active) VALUES (?,?,?,?,?,?,?)`,
      [businessId,branchId,serviceId,...details]);
    offeringId=result.insertId;
  }

  const scope=[businessId,branchId,offeringId];
  const excluded=staffIds.length ? ` AND er.resource_id NOT IN (${placeholders(staffIds)})` : '';
  await conn.query(`UPDATE offering_resources er JOIN resources r ON r.business_id=er.business_id AND r.id=er.resource_id
    SET er.is_active=0 WHERE er.business_id=? AND er.branch_id=? AND er.offering_id=? AND er.is_active
      AND r.kind='staff'${excluded}`,[...scope,...staffIds]);
  if(staffIds.length) {
    await conn.query(`INSERT INTO offering_resources (business_id,branch_id,offering_id,resource_id,is_active)
      VALUES ${staffIds.map(()=>'(?,?,?,?,1)').join(',')} ON DUPLICATE KEY UPDATE is_active=1`,
      staffIds.flatMap(staffId=>[...scope,staffId]));
  }
}

async function saveService(conn,businessId,input) {
  const service=entry(input,'offers','description');
  let description;
  if(input.description!==undefined) {
    if(typeof input.description!=='string') fail(400,'Hizmet açıklaması metin olmalı.');
    const trimmed=input.description.trim();
    if([...trimmed].length>280) fail(400,'Hizmet açıklaması en fazla 280 karakter olabilir.');
    description=trimmed||null;
  }
  if(!Array.isArray(input.offers)) fail(400,'Şube hizmetleri listesi gerekli.');
  const offers=input.offers.map(offerDetails);
  const branchIds=unique(offers.map(offer=>offer.branchId),'Her şube için tek hizmet kaydı kullanılmalı.');
  businessId=dbId(businessId);
  await checkBranches(conn,businessId,branchIds);
  await checkOfferStaff(conn,businessId,offers);

  let serviceId=service.id;
  let existing=[];
  if(serviceId===null) {
    const result=await conn.query('INSERT INTO services (business_id,name,is_active,description) VALUES (?,?,?,?)',
      [businessId,service.name,service.active,description??null]);
    serviceId=result.insertId;
  } else {
    const [row]=await conn.query('SELECT id FROM services WHERE business_id=? AND id=?',[businessId,serviceId]);
    if(!row) fail(404,'Hizmet bulunamadı.');
    existing=await conn.query('SELECT id,branch_id branchId FROM offerings WHERE business_id=? AND service_id=?',
      [businessId,serviceId]);
    await conn.query(`UPDATE services SET name=?,is_active=?${description===undefined?'':',description=?'} WHERE business_id=? AND id=?`,
      [service.name,service.active,...(description===undefined?[]:[description]),businessId,serviceId]);
  }
  const existingByBranch=new Map(existing.map(row=>[String(row.branchId),row.id]));
  const excluded=branchIds.length ? ` AND branch_id NOT IN (${placeholders(branchIds)})` : '';
  await conn.query(`UPDATE offerings SET is_active=0 WHERE business_id=? AND service_id=? AND is_active${excluded}`,
    [businessId,serviceId,...branchIds]);
  for(const offer of offers) await saveOffer(conn,businessId,serviceId,offer,existingByBranch.get(String(offer.branchId)));
  return {id:String(serviceId)};
}

module.exports={readCatalog,saveStaff,saveService};
