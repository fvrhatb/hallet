const {fail}=require('./common.cjs');

const policyJoin='LEFT JOIN business_appointment_policies policy ON policy.business_id=b.id';
const legacyNotice='COALESCE(br.cancel_notice_minutes,b.cancel_notice_minutes)';
const policyColumns=`CASE WHEN policy.business_id IS NULL THEN ${legacyNotice} ELSE policy.cancel_notice_minutes END cancel_notice,
  CASE WHEN policy.business_id IS NULL THEN ${legacyNotice} ELSE policy.change_notice_minutes END change_notice`;

function appointmentPolicy(row){
  return {cancelNoticeMinutes:row.cancel_notice,changeNoticeMinutes:row.change_notice};
}

function validateAppointmentPolicy(input){
  if(!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).length!==2){
    fail(400,'İptal ve değişiklik kuralları gerekli.');
  }
  const {cancelNoticeMinutes,changeNoticeMinutes}=input;
  for(const value of [cancelNoticeMinutes,changeNoticeMinutes]){
    if(value!==null && (!Number.isInteger(value) || value<0 || value>4294967295)){
      fail(400,'Her süre negatif olmayan bir tam dakika olmalı veya işlem kapatılmalı.');
    }
  }
  return {cancelNoticeMinutes,changeNoticeMinutes};
}

async function requireCurrentAppointmentPolicy(conn,businessId,branchId,expected){
  const [row]=await conn.query(`SELECT ${policyColumns} FROM branches br JOIN businesses b ON b.id=br.business_id
    ${policyJoin} WHERE br.business_id=? AND br.id=? AND br.is_active`,[businessId,branchId]);
  if(!row)fail(404,'Şube bulunamadı.');
  const current=appointmentPolicy(row);
  if(current.cancelNoticeMinutes!==expected.cancelNoticeMinutes || current.changeNoticeMinutes!==expected.changeNoticeMinutes){
    throw Object.assign(new Error('Randevu kuralları güncellendi. Randevuyu oluşturmadan önce yeni süreleri kontrol et.'),
      {status:409,code:'APPOINTMENT_POLICY_CHANGED',appointmentPolicy:current});
  }
}

async function readAppointmentPolicy(conn,businessId){
  const [row]=await conn.query(`SELECT
    CASE WHEN policy.business_id IS NULL THEN b.cancel_notice_minutes ELSE policy.cancel_notice_minutes END cancel_notice,
    CASE WHEN policy.business_id IS NULL THEN b.cancel_notice_minutes ELSE policy.change_notice_minutes END change_notice,
    policy.business_id IS NULL AND EXISTS (SELECT 1 FROM branches br WHERE br.business_id=b.id AND br.is_active
      AND br.cancel_notice_minutes<>b.cancel_notice_minutes) usesBranchOverrides
    FROM businesses b ${policyJoin} WHERE b.id=?`,[businessId]);
  if(!row)fail(404,'İşletme bulunamadı.');
  return {...appointmentPolicy(row),usesBranchOverrides:Number(row.usesBranchOverrides)===1};
}

async function saveAppointmentPolicy(conn,businessId,input){
  const {cancelNoticeMinutes,changeNoticeMinutes}=validateAppointmentPolicy(input);
  await conn.query(`INSERT INTO business_appointment_policies (business_id,cancel_notice_minutes,change_notice_minutes)
    VALUES (?,?,?) ON DUPLICATE KEY UPDATE cancel_notice_minutes=VALUES(cancel_notice_minutes),change_notice_minutes=VALUES(change_notice_minutes)`,
    [businessId,cancelNoticeMinutes,changeNoticeMinutes]);
  return {cancelNoticeMinutes,changeNoticeMinutes,usesBranchOverrides:false};
}

module.exports={policyJoin,policyColumns,appointmentPolicy,validateAppointmentPolicy,requireCurrentAppointmentPolicy,
  readAppointmentPolicy,saveAppointmentPolicy};
