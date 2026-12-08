const {connect}=require('./connection.cjs');
const {transaction}=require('../api/common.cjs');
const {hashPassword}=require('../api/staff.cjs');

async function run() {
  const [flag,email]=process.argv.slice(2);
  if (process.argv.length!==4 || flag!=='--apply' ||
    !email || email.length>254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new Error('Kullanım: node --env-file=.env.local database/seed-demo.cjs --apply sahip@example.test');
  }
  const slug='ornek-salon';
  const passwordHash=await hashPassword(process.env.HALLET_OWNER_PASSWORD);
  const conn=await connect();
  try {
    const created=await transaction(conn,async()=>{
      const [existing]=await conn.query('SELECT id FROM businesses WHERE slug=? FOR UPDATE',[slug]);
      if(existing)return false;
      const {insertId:business}=await conn.query(
        'INSERT INTO businesses (slug,name) VALUES (?,?)',[slug,'Örnek Salon']);
      const {insertId:branch}=await conn.query(
        'INSERT INTO branches (business_id,slug,name) VALUES (?,?,?)',[business,'merkez','Merkez']);
      const {insertId:owner}=await conn.query(
        'INSERT INTO users (email_key,password_hash) VALUES (?,?)',[email.toLowerCase(),passwordHash]);
      await conn.query("INSERT INTO memberships (business_id,user_id,role) VALUES (?,?,'owner')",[business,owner]);
      const {insertId:staff}=await conn.query(
        "INSERT INTO resources (business_id,kind,name) VALUES (?,'staff',?)",[business,'Örnek Personel']);
      await conn.query('INSERT INTO branch_resources (business_id,branch_id,resource_id) VALUES (?,?,?)',
        [business,branch,staff]);
      const {insertId:service}=await conn.query(
        'INSERT INTO services (business_id,name) VALUES (?,?)',[business,'Saç Kesimi']);
      const {insertId:offering}=await conn.query(
        'INSERT INTO offerings (business_id,branch_id,service_id,duration_minutes,price_amount) VALUES (?,?,?,?,?)',
        [business,branch,service,30,500]);
      await conn.query('INSERT INTO offering_resources (business_id,branch_id,offering_id,resource_id) VALUES (?,?,?,?)',
        [business,branch,offering,staff]);
      const weekdays=[0,1,2,3,4,5];
      await conn.batch('INSERT INTO branch_weekly_hours (business_id,branch_id,weekday,start_minute,end_minute) VALUES (?,?,?,?,?)',
        weekdays.map(day=>[business,branch,day,540,1080]));
      await conn.batch('INSERT INTO resource_weekly_hours (business_id,branch_id,resource_id,weekday,start_minute,end_minute) VALUES (?,?,?,?,?,?)',
        weekdays.map(day=>[business,branch,staff,day,540,1080]));
      return true;
    });
    console.log(created?'Örnek salon oluşturuldu. /s/ornek-salon ve /isletme/ornek-salon':'Örnek salon zaten var.');
  } finally {
    await conn.end();
  }
}

run().catch(error=>{
  console.error(error.code||'DEMO_SETUP',error.message);
  process.exitCode=1;
});
