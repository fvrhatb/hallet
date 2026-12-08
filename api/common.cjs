const { DateTime } = require('luxon');
function fail(status, message) { throw Object.assign(new Error(message), { status }); }
function id(value) {
  if (!['number','string','bigint'].includes(typeof value) || (typeof value === 'number' && !Number.isSafeInteger(value)) ||
      !/^[1-9]\d{0,19}$/.test(String(value)) || BigInt(value) > 18446744073709551615n) fail(400,'Geçersiz kimlik.');
  return String(value);
}
function instant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) fail(400,'Saat dilimi içeren ISO tarih gerekli.');
  const date = DateTime.fromISO(value,{setZone:true});
  if (!date.isValid) fail(400,'Geçersiz tarih.');
  return date.toJSDate();
}
function salonSlug(value) {
  if (typeof value !== 'string' || value.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) fail(400,'Geçersiz salon adresi.');
  return value;
}
function canonicalSalonSlug(value) {
  return salonSlug(value);
}
async function transaction(conn, fn) {
  await conn.beginTransaction();
  try {
    const result = await fn();
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback();
    if ([1062,1205,1213].includes(e.errno)) fail(409,'Randevu bilgisi değişti. Güncel durumu kontrol edin.');
    throw e;
  }
}
module.exports = {fail,id,instant,salonSlug,canonicalSalonSlug,transaction};
