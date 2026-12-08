'use strict';

(() => {
  const badges=Object.freeze([
    {code:'early-supporter',name:'Erken Destekçi',mark:'✦',kind:'Sınırlı dönem',description:'Canlı aboneliğin açıldığı tarihten itibaren ilk 5 ayda aboneliği etkinleşen işletmelere kalıcı olarak verilir.'},
    {code:'hundred-bookings',name:'Yüz Randevu',mark:'100',kind:'Başarı',target:100,description:'Hallet randevu sayfasından alınan 100 randevu tamamlandığında açılır.'},
    {code:'returning-customers',name:'Geri Dönen Müşteriler',mark:'↻',kind:'Başarı',target:25,description:'25 farklı müşteri aynı işletmede en az iki randevusunu tamamladığında açılır.'},
    {code:'pilot-partner',name:'Pilot Ortağı',mark:'◎',kind:'Özel takdir',description:'Lansman öncesinde Hallet’i gerçek randevularla test edip geri bildirim veren, katılımı onaylanmış işletmelere verilir.'}
  ].map(badge=>Object.freeze(badge)));
  if(typeof module==='object' && module.exports)module.exports=badges;
  else globalThis.halletSpecialBadges=badges;
})();
