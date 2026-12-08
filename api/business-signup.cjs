const {fail, salonSlug, canonicalSalonSlug} = require('./common.cjs');
const {hashPassword, staffSession} = require('./staff.cjs');
const {requireBrowser} = require('./browser-auth.cjs');
const {normalizeCustomerEmail, requestEmailCode, verifyEmailCode} = require('./customer-account.cjs');
const {plans} = require('../public/landing/plans.js');
const {readPlan} = require('./plan-catalog.cjs');

function emailKey(value) {
  if (!normalizeCustomerEmail(value)) fail(400, 'Geçerli bir e-posta adresi girin.');
  return value.trim().toLowerCase();
}

function text(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\x00-\x1f\x7f]/.test(value)) {
    fail(400, label + ' için 1–' + max + ' karakter girin.');
  }
  return value.trim();
}

async function sendBusinessCode(conn, input, secret, mailer) {
  if (!mailer.ready) fail(503, 'Doğrulama e-postası şu anda gönderilemiyor.');
  return requestEmailCode(conn, emailKey(input.email), secret, mailer.sendCode, 'business');
}

async function createBusiness(conn, input, secret, browser, reconcilePlatformSession) {
  const email = emailKey(input.email);
  const {plan, period, password, code, planRevision} = input;
  if (typeof plan !== 'string' || !Object.hasOwn(plans, plan) ||
      (period !== 'monthly' && period !== 'yearly')) fail(400, 'Geçerli bir paket ve dönem seçin.');
  if (!Number.isInteger(planRevision) || planRevision < 0 || planRevision > 4294967295) {
    fail(400, 'Güncel paket bilgilerini yükleyip tekrar deneyin.');
  }
  const slug = salonSlug(input.slug);
  if(canonicalSalonSlug(slug)!==slug) fail(409,'Bu işletme adresi kullanımda. Başka bir adres seçin.');
  const name = text(input.name, 160, 'İşletme adı');
  const branch = text(input.branch, 160, 'Şube adı');
  const address = text(input.address, 500, 'Şube adresi');
  const additional = input.additionalBranches ?? [];
  if (!Array.isArray(additional) || additional.length >= 100) {
    fail(400, 'Seçili paketin şube sınırını kontrol edin.');
  }
  const branches = [{name:branch,address}, ...additional.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail(400, 'Şube bilgileri geçersiz.');
    return {name:text(item.name,160,'Şube adı'),address:text(item.address,500,'Şube adresi')};
  })];
  const owner = text(input.owner, 160, 'Ad soyad');
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    fail(400, 'Parola 12–256 karakter olmalı.');
  }
  return verifyEmailCode(conn, email, code, secret, 'business', async () => {
    await requireBrowser(conn,browser,true);
    const passwordHash = await hashPassword(password);
    const current = await readPlan(conn, plan, {lock:true});
    if (planRevision !== current.revision) {
      throw Object.assign(new Error('Paket ayarları değişti. Güncel fiyat ve limitleri kontrol edip tekrar onayla.'),
        {status:409,code:'PLAN_CHANGED'});
    }
    if (branches.length > current.branchLimit) fail(400, 'Seçili paketin şube sınırını kontrol edin.');
    let userId, businessId;
    try {
      ({insertId:userId} = await conn.query('INSERT INTO users (email_key,password_hash) VALUES (?,?)', [email,passwordHash]));
    } catch (error) {
      if (error.errno === 1062) fail(409, 'Bu e-posta ile zaten bir personel veya işletme hesabı var. Yeni kayıt için farklı bir e-posta kullanın.');
      throw error;
    }
    try {
      ({insertId:businessId} = await conn.query('INSERT INTO businesses (slug,name) VALUES (?,?)', [slug,name]));
    } catch (error) {
      if (error.errno === 1062) fail(409, 'Bu randevu bağlantısı kullanımda. Farklı bir bağlantı adı seçin.');
      throw error;
    }
    await conn.query('INSERT INTO user_accounts (user_id,display_name) VALUES (?,?)', [userId,owner]);
    const {insertId:membershipId} = await conn.query("INSERT INTO memberships (business_id,user_id,role) VALUES (?,?,'owner')", [businessId,userId]);
    await conn.query('INSERT INTO branches (business_id,slug,name,address) VALUES ' + branches.map(() => '(?,?,?,?)').join(','),
      branches.flatMap((location,index) => [businessId,index === 0 ? 'merkez' : 'sube-' + (index + 1),location.name,location.address]));
    await conn.query(`INSERT INTO business_plan_selections (business_id,plan_code,billing_period,amount_minor,currency)
      VALUES (?,?,?,?,'TRY')`, [businessId,plan,period,period === 'monthly' ? current.monthlyMinor : current.yearlyMinor]);
    await conn.query('INSERT INTO business_onboarding (business_id) VALUES (?)', [businessId]);
    await reconcilePlatformSession?.(conn,browser,userId);
    await staffSession(conn,{id:membershipId,role:'owner',password_hash:passwordHash},browser,true);
    return {slug};
  });
}

module.exports = {sendBusinessCode, createBusiness};
