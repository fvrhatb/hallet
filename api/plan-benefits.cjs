const planBenefits=Object.freeze({
  starter:Object.freeze({customDomain:false,marketGiftCredits:0,branchAdmins:false}),
  multi:Object.freeze({customDomain:true,marketGiftCredits:250,branchAdmins:true})
});

async function hasActiveMultiPlan(conn,businessId){
  const today="DATE(CONVERT_TZ(UTC_TIMESTAMP(),'+00:00',b.time_zone))";
  const [term]=await conn.query(`SELECT 1 eligible FROM business_subscription_periods t
    JOIN businesses b ON b.id=t.business_id WHERE t.business_id=? AND t.plan_code=? AND b.is_active
      AND t.starts_on<=${today} AND t.ends_on>${today} LIMIT 1`,[businessId,'multi']);
  return Boolean(term);
}

module.exports={planBenefits,hasActiveMultiPlan};
