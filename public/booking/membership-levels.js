'use strict';

(() => {
  const milestones = Object.freeze([
    {months:2,name:'Bronz',title:'İlk kıdem',description:'Hallet’te ilk iki ayını tamamlayan işletmelere verilir.'},
    {months:4,name:'Gümüş',title:'Yerleşik üye',description:'Hallet’te dört aylık işletme üyeliğini simgeler.'},
    {months:6,name:'Altın',title:'Deneyimli Hallet üyesi',description:'Hallet ile yarım yılı geride bırakan işletmelere verilir.'},
    {months:8,name:'Platin',title:'Köklü Hallet üyesi',description:'Hallet’te sekiz ayı tamamlayan işletmelerin kıdemini gösterir.'},
    {months:12,name:'Elmas',title:'Seçkin Hallet üyesi',description:'Hallet’te ilk yılını tamamlayan işletmelerin en yüksek kıdem rozeti.'}
  ].map(badge => Object.freeze(badge)));
  if (typeof module === 'object' && module.exports) module.exports = milestones;
  else globalThis.halletMembershipMilestones = milestones;
})();
