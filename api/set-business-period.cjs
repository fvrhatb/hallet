const {connect} = require('../database/connection.cjs');
const {recordPeriod} = require('./membership.cjs');

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 4) throw new Error('Kullanım: node api/set-business-period.cjs SLUG PAKET monthly|yearly YYYY-AA-GG');
  const [slug,planCode,period,startsOn] = args;
  const conn = await connect();
  try {
    console.log(await recordPeriod(conn,{slug,planCode,period,startsOn}));
  } finally {
    await conn.end();
  }
}

main().catch(error=>{
  console.error(error.status ? error.message : error.code || error.message);
  process.exitCode=1;
});
