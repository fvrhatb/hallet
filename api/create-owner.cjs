// Operator-only provisioning for an existing business and a new login.
const {connect}=require('../database/connection.cjs');
const {hashPassword}=require('./staff.cjs');
const {salonSlug,transaction}=require('./common.cjs');
async function main() {
  const slug=salonSlug(process.argv[2]),email=(process.argv[3]||'').trim().toLowerCase();
  if(email.length>254 || !/^[^@\s]+@[^@\s]+$/.test(email)) throw new Error('Geçerli e-posta gerekli.');
  const passhash=await hashPassword(process.env.HALLET_OWNER_PASSWORD);
  delete process.env.HALLET_OWNER_PASSWORD;
  const c=await connect();
  try {
    await transaction(c,async()=>{
      const [b]=await c.query('SELECT id FROM businesses WHERE slug=? AND is_active FOR UPDATE',[slug]);
      if(!b) throw new Error('Aktif salon bulunamadı.');
      const user=await c.query('INSERT INTO users (email_key,password_hash) VALUES (?,?)',[email,passhash]);
      await c.query("INSERT INTO memberships (business_id,user_id,role) VALUES (?,?,'owner')",[b.id,user.insertId]);
    });
    console.log('Salon sahibi hesabı oluşturuldu.');
  } finally {await c.end();}
}
main().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
