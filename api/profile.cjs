const {fail, id} = require('./common.cjs');

function requireFields(input, fields) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    Object.keys(input).length !== fields.length || fields.some(field => !Object.hasOwn(input, field))) {
    fail(400, 'Geçersiz profil bilgisi.');
  }
}

function requiredName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || [...name].length > 160) fail(400, 'Ad 1–160 karakter olmalı.');
  return name;
}

function optionalText(value, label, maxLength) {
  if (value === null) return null;
  if (typeof value !== 'string') fail(400, `${label} metin olmalı.`);
  const text = value.trim();
  if ([...text].length > maxLength) fail(400, `${label} en fazla ${maxLength} karakter olmalı.`);
  return text || null;
}

async function readProfile(conn, businessId, slug) {
  const [row] = await conn.query(`SELECT b.name, p.business_id profileBusinessId, p.phone, p.address, l.digest logoDigest,
    c.digest coverDigest,c.use_on_card useCover
    FROM businesses b LEFT JOIN business_profiles p ON p.business_id=b.id
    LEFT JOIN business_logos l ON l.business_id=b.id
    LEFT JOIN business_covers c ON c.business_id=b.id
    WHERE b.id=? AND b.slug=?`, [BigInt(id(businessId)), slug]);
  if (!row) fail(404, 'İşletme bulunamadı.');

  return {
    name: row.name,
    phone: row.phone ?? null,
    address: row.address ?? null,
    image: row.logoDigest ? '/api/v1/salons/'+slug+'/logo?v='+row.logoDigest : null,
    imageKind: row.logoDigest ? 'uploaded-logo' : null,
    coverImage: row.coverDigest ? '/api/v1/salons/'+slug+'/cover?v='+row.coverDigest : null,
    cardMode: Number(row.useCover)===1 && row.coverDigest ? 'cover' : 'logo',
    openingHoursText: null
  };
}

async function saveProfile(conn, businessId, input) {
  requireFields(input, ['name', 'phone', 'address']);
  const name = requiredName(input.name);
  const phone = optionalText(input.phone, 'Telefon', 40);
  const address = optionalText(input.address, 'Adres', 500);
  const scope = BigInt(id(businessId));

  await conn.query('UPDATE businesses SET name=? WHERE id=?', [name, scope]);
  await conn.query(`INSERT INTO business_profiles (business_id,phone,address) VALUES (?,?,?)
    ON DUPLICATE KEY UPDATE phone=VALUES(phone), address=VALUES(address)`, [scope, phone, address]);
  return {name, phone, address};
}

async function saveBranch(conn, businessId, input) {
  requireFields(input, ['branchId', 'name', 'address']);
  const branchId = id(input.branchId);
  const name = requiredName(input.name);
  const address = optionalText(input.address, 'Adres', 500);
  const scope = [BigInt(id(businessId)), BigInt(branchId)];

  const [branch] = await conn.query('SELECT id FROM branches WHERE business_id=? AND id=? FOR UPDATE', scope);
  if (!branch) fail(404, 'Şube bulunamadı.');
  await conn.query('UPDATE branches SET name=?,address=? WHERE business_id=? AND id=?', [name, address, ...scope]);
  return {branchId, name, address};
}

module.exports = {readProfile, saveProfile, saveBranch};
