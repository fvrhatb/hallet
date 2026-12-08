const {connect}=require('../database/connection.cjs');
const {openEarlySupporterCampaign,grantPilotBadge}=require('./special-badges.cjs');

async function main() {
  const [action,value,...extra]=process.argv.slice(2);
  if(!value || extra.length || !['launch','pilot'].includes(action)){
    throw new Error('Kullanım: node api/manage-special-badges.cjs launch YYYY-AA-GG | pilot ISLETME-ADRESI');
  }
  const conn=await connect();
  try{
    if(action==='launch') console.log(await openEarlySupporterCampaign(conn,value));
    else {
      await grantPilotBadge(conn,value);
      console.log('Pilot Ortağı rozeti kaydedildi.');
    }
  }finally{await conn.end();}
}
main().catch(error=>{console.error(error.status?error.message:error.code||error.message);process.exitCode=1;});
