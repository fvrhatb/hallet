const {DateTime}=require('luxon');
const {fail,transaction}=require('./common.cjs');
const {plans}=require('../public/landing/plans.js');
const {recordPlanAudit}=require('./platform-audit-settings.cjs');
const {changesOf}=require('./platform-audit-diffs.cjs');
const {planBenefits}=require('./plan-benefits.cjs');

const planCodes=Object.keys(plans);
const maxUnsignedInt=4294967295;
const maxBranches=100;
const maxStaff=10000;
const features=Object.freeze([
  Object.freeze({key:'reports',label:'Raporlar',description:'Randevu ve hizmet performansı raporları.'}),
  Object.freeze({key:'finance',label:'Kasa',description:'Ödemeler, gelir ve gider kayıtları.'}),
  Object.freeze({key:'branding',label:'Marka görünümü',description:'Rezervasyon sayfasında logo, kapak ve kart görünümü.'})
]);
const fields=['monthlyMinor','yearlyMinor','branchLimit','staffLimit','features','revision'];
const changeLabels={monthlyMinor:'Aylık ücret',yearlyMinor:'Yıllık ücret',branchLimit:'Şube sınırı',staffLimit:'Personel sınırı',
  ...Object.fromEntries(features.map(({key,label})=>[key,label]))};
const currency=new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY'});
const featureKeys=features.map(({key})=>key);
const catalogColumns=`plan_code code,monthly_minor monthlyMinor,yearly_minor yearlyMinor,
  branch_limit branchLimit,staff_limit staffLimit,reports_enabled reportsEnabled,
  finance_enabled financeEnabled,branding_enabled brandingEnabled,revision,updated_at_utc updatedAt`;
const knownPlan=code=>typeof code==='string' && Object.hasOwn(plans,code);
const inRange=(value,min,max)=>Number.isSafeInteger(value) && value>=min && value<=max;
const hasExactFields=(value,expected)=>Boolean(value && typeof value==='object' && !Array.isArray(value) &&
  Object.keys(value).length===expected.length && expected.every(key=>Object.hasOwn(value,key)));

function planData(code,row){
  const {name,monthly,yearly,branches}=plans[code];
  if(!row || Number(row.revision)===0){
    return {code,name,monthlyMinor:monthly*100,yearlyMinor:yearly*100,branchLimit:branches,staffLimit:null,
      features:{reports:true,finance:true,branding:true},revision:0};
  }
  return {code,name,monthlyMinor:Number(row.monthlyMinor),yearlyMinor:Number(row.yearlyMinor),
    branchLimit:Number(row.branchLimit),staffLimit:row.staffLimit===null?null:Number(row.staffLimit),
    features:{reports:Number(row.reportsEnabled)===1,finance:Number(row.financeEnabled)===1,branding:Number(row.brandingEnabled)===1},
    revision:Number(row.revision),...(row.updatedAt?{updatedAt:row.updatedAt}:{})};
}

async function readPlan(conn,code,{lock=false}={}){
  if(!knownPlan(code))return null;
  if(lock){
    // The caller's transaction holds this row lock through commit, even on the first write.
    const {monthlyMinor,yearlyMinor,branchLimit}=planData(code);
    await conn.query(`INSERT INTO platform_plan_catalog (plan_code,monthly_minor,yearly_minor,branch_limit)
      VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE plan_code=VALUES(plan_code)`,[code,monthlyMinor,yearlyMinor,branchLimit]);
  }
  const [row]=await conn.query(`SELECT ${catalogColumns} FROM platform_plan_catalog WHERE plan_code=?`+(lock?' FOR UPDATE':''),[code]);
  return planData(code,row);
}

async function readPlans(conn,{includeUpdatedAt=false}={}){
  const rows=await conn.query(`SELECT ${catalogColumns} FROM platform_plan_catalog WHERE plan_code IN (?,?)`,planCodes);
  const overrides=new Map(rows.map(row=>[row.code,row]));
  return {plans:planCodes.map(code=>{
    const {updatedAt,...plan}=planData(code,overrides.get(code));
    return includeUpdatedAt && updatedAt?{...plan,updatedAt}:plan;
  }),features,benefits:planBenefits};
}

function validatePlanEdit(input){
  if(!hasExactFields(input,fields))fail(400,'Tüm paket alanlarını geçerli biçimde gönderin.');
  if(!inRange(input.monthlyMinor,1,maxUnsignedInt) || !inRange(input.yearlyMinor,1,maxUnsignedInt)){
    fail(400,'Aylık ve yıllık ücret pozitif, tam kuruş olmalıdır.');
  }
  if(!inRange(input.branchLimit,1,maxBranches))fail(400,`Şube sınırı 1 ile ${maxBranches} arasında olmalıdır.`);
  if(input.staffLimit!==null && !inRange(input.staffLimit,1,maxStaff)){
    fail(400,`Personel sınırı 1 ile ${maxStaff} arasında olmalı veya sınırsız seçilmelidir.`);
  }
  if(!hasExactFields(input.features,featureKeys) || featureKeys.some(key=>typeof input.features[key]!=='boolean')){
    fail(400,'Tüm paket özellikleri açık veya kapalı olarak gönderilmelidir.');
  }
  if(!inRange(input.revision,0,maxUnsignedInt-1))fail(400,'Geçerli paket sürümü gerekli.');
}

function planAuditValues({monthlyMinor,yearlyMinor,branchLimit,staffLimit,features}){
  return {monthlyMinor:currency.format(monthlyMinor/100),yearlyMinor:currency.format(yearlyMinor/100),
    branchLimit,staffLimit:staffLimit??'Sınırsız',
    ...Object.fromEntries(Object.entries(features).map(([key,enabled])=>[key,enabled?'Dahil':'Dahil değil']))};
}

async function updatePlan(conn,code,input,actorEmail){
  if(!knownPlan(code))fail(404,'Paket bulunamadı.');
  validatePlanEdit(input);
  const {monthlyMinor,yearlyMinor,branchLimit,staffLimit,features:{reports,finance,branding},revision}=input;
  return transaction(conn,async()=>{
    const current=await readPlan(conn,code,{lock:true});
    if(revision!==current.revision){
      throw Object.assign(new Error('Paket değişti. Listeyi yenileyip tekrar deneyin.'),{status:409,code:'PLAN_CHANGED'});
    }
    const changes=changesOf(planAuditValues(current),planAuditValues(input),changeLabels);
    if(!changes.length)return current;
    if(current.revision)await recordPlanAudit(conn,{code,label:current.name,legacy:true});
    await conn.query(`UPDATE platform_plan_catalog SET monthly_minor=?,yearly_minor=?,branch_limit=?,staff_limit=?,
      reports_enabled=?,finance_enabled=?,branding_enabled=?,revision=revision+1,updated_by=?,updated_at_utc=UTC_TIMESTAMP(6)
      WHERE plan_code=?`,[monthlyMinor,yearlyMinor,branchLimit,staffLimit,Number(reports),Number(finance),Number(branding),actorEmail,code]);
    await recordPlanAudit(conn,{code,label:current.name,changes});
    return readPlan(conn,code);
  });
}

async function readBusinessPlan(conn,businessId){
  const [business]=await conn.query(`SELECT b.time_zone timeZone,s.plan_code selectedPlanCode
    FROM businesses b LEFT JOIN business_plan_selections s ON s.business_id=b.id WHERE b.id=?`,[businessId]);
  if(!business)return null;
  const today=DateTime.now().setZone(business.timeZone).toISODate();
  const [term]=await conn.query(`SELECT plan_code planCode FROM business_subscription_periods
    WHERE business_id=? AND starts_on<=? AND plan_code IN (?,?) ORDER BY starts_on DESC LIMIT 1`,
    [businessId,today,...planCodes]);
  return readPlan(conn,term?.planCode??business.selectedPlanCode);
}

module.exports={readPlan,readPlans,updatePlan,readBusinessPlan};
