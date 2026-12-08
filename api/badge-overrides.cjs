const tenureCode=months=>'tenure-'+months;

async function readBadgeOverrides(conn,businessIds,{withRevision=false}={}) {
  if(!businessIds.length)return [];
  const revision=withRevision?`,(SELECT a.id FROM platform_badge_actions a
    WHERE a.business_id=o.business_id AND a.badge_code=o.badge_code ORDER BY a.id DESC LIMIT 1) revision`:'';
  return conn.query(`SELECT business_id businessId,badge_code code,state,reason
    ${revision} FROM platform_badge_overrides o WHERE business_id IN (${businessIds.map(()=>'?').join(',')})`,businessIds);
}

module.exports={tenureCode,readBadgeOverrides};
