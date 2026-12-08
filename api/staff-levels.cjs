const {fail}=require('./common.cjs');
const {readLevelConfig,readLevelBadgeCatalog}=require('./platform-levels.cjs');
const {readStaffLevelScore}=require('./levels-scoring.cjs');

async function readStaffLevels(conn,member){
  if(member.role!=='staff')fail(403,'Seviyeni görmek için personel oturumu gerekli.');
  const config=await readLevelConfig(conn);
  if(!config.enabled)return {available:false};
  const [profile]=await conn.query(`SELECT r.id resourceId,b.time_zone timeZone,p.enabled
    FROM businesses b JOIN resources r ON r.business_id=b.id AND r.membership_id=? AND r.kind='staff' AND r.is_active
    JOIN business_level_preferences p ON p.business_id=b.id WHERE b.id=? AND b.is_active`,[member.id,member.business_id]);
  if(Number(profile?.enabled)!==1)return {available:false};
  const score=await readStaffLevelScore(conn,member.business_id,profile.resourceId,profile.timeZone,config.staff);
  const {badges:catalog,levels}=await readLevelBadgeCatalog(conn,config);
  const badges=catalog.map(({id,name,visual,unlockLevel})=>{
    const {points}=levels[unlockLevel-1];
    return {id,number:unlockLevel,name,visual,points,earned:score.points>=points};
  }).sort((a,b)=>a.number-b.number||a.id-b.id);
  return {available:true,levelCount:levels.length,score,badges};
}

module.exports={readStaffLevels};
