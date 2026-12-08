// Operator-only provisioning for an existing staff resource and a new login.
const { connect } = require('../database/connection.cjs');
const { fail, id, salonSlug, transaction } = require('./common.cjs');
const { hashPassword } = require('./staff.cjs');

const eligibleResource = "r.kind='staff' AND r.is_active AND r.membership_id IS NULL";

async function provisionStaff(connection, { slug, resourceId, email, passwordHash }) {
  await transaction(connection, async () => {
    const [business] = await connection.query(
      'SELECT id FROM businesses WHERE slug=? AND is_active FOR UPDATE', [slug]);
    if (!business) fail(400, 'Aktif salon bulunamadı.');

    const [resource] = await connection.query(
      `SELECT r.id FROM resources r WHERE r.business_id=? AND r.id=? AND ${eligibleResource} FOR UPDATE`,
      [business.id, resourceId]);
    if (!resource) fail(400, 'Aktif ve hesapsız personel kaynağı bulunamadı.');

    let user;
    try {
      user = await connection.query('INSERT INTO users (email_key,password_hash) VALUES (?,?)', [email, passwordHash]);
    } catch (error) {
      if (error.errno === 1062) fail(400, 'Bu e-posta için bir hesap zaten kayıtlı.');
      throw error;
    }

    const membership = await connection.query(
      "INSERT INTO memberships (business_id,user_id,role) VALUES (?,?,'staff')", [business.id, user.insertId]);
    const result = await connection.query(
      'UPDATE resources SET membership_id=? WHERE business_id=? AND id=? AND membership_id IS NULL',
      [membership.insertId, business.id, resourceId]);
    if (result.affectedRows !== 1) fail(409, 'Personel kaynağı değişti.');
  });
}

async function listStaffResources(connection, slug) {
  const rows = await connection.query(
    `SELECT r.id,r.name FROM businesses b
     LEFT JOIN resources r ON r.business_id=b.id AND ${eligibleResource}
     WHERE b.slug=? AND b.is_active ORDER BY r.name,r.id`,
    [slug]);
  if (!rows.length) fail(400, 'Aktif salon bulunamadı.');
  return rows.filter(row => row.id !== null).map(row => ({ id: String(row.id), name: row.name }));
}

async function main(args) {
  const list = args.length === 2 && args[1] === '--list';
  if (!list && args.length !== 3) {
    fail(400, 'Kullanım: node api/create-staff.cjs SALON-ADRESI --list veya SALON-ADRESI KAYNAK-KIMLIGI EPOSTA');
  }
  const slug = salonSlug(args[0]);
  if (list) {
    const connection = await connect();
    try {
      console.log(JSON.stringify(await listStaffResources(connection, slug), null, 2));
    } finally {
      await connection.end();
    }
    return;
  }

  const resourceId = id(args[1]);
  const email = args[2].trim().toLowerCase();
  if (email.length > 254 || !/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/u.test(email) || /\p{Cc}/u.test(email)) {
    fail(400, 'Geçerli e-posta gerekli.');
  }

  const password = process.env.HALLET_STAFF_PASSWORD;
  delete process.env.HALLET_STAFF_PASSWORD;
  const passwordHash = await hashPassword(password);
  const connection = await connect();
  try {
    await provisionStaff(connection, { slug, resourceId, email, passwordHash });
    console.log('Personel hesabı oluşturuldu.');
  } finally {
    await connection.end();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    if (error.status === 409) {
      console.error('Personel hesabı oluşturulamadı. Kaynak durumunu kontrol edip tekrar deneyin.');
    } else {
      console.error(error.status === 400 ? error.message : 'Veritabanı işlemi tamamlanamadı. Bağlantı ayarlarını kontrol edin.');
    }
    process.exitCode = 1;
  });
}

module.exports = { provisionStaff };
