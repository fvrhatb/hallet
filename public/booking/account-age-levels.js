'use strict';

(() => {
  const levels=Object.freeze([
    {years:0,name:'İlk İz',rarity:'common'},
    {years:1,name:'İlk Yıldönümü',rarity:'common'},
    {years:2,name:'Kök Salan',rarity:'rare'},
    {years:3,name:'Yer Edinen',rarity:'rare'},
    {years:4,name:'Ustalık',rarity:'rare'},
    {years:5,name:'Köklü',rarity:'epic'},
    {years:6,name:'Kalıcı İz',rarity:'epic'},
    {years:7,name:'Usta Mirası',rarity:'epic'},
    {years:8,name:'Miras',rarity:'legendary'},
    {years:9,name:'Öncü Miras',rarity:'legendary'},
    {years:10,name:'Zamansız',rarity:'legendary'}
  ].map(Object.freeze));
  if(typeof module==='object' && module.exports)module.exports=levels;
  else globalThis.halletAccountAgeLevels=levels;
})();
