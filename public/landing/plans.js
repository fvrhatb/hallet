'use strict';

(() => {
  const plans = Object.freeze({
    starter: Object.freeze({name:'Başlangıç', branches:1, monthly:299, yearly:2990}),
    multi: Object.freeze({name:'Çok Şubeli', branches:3, monthly:499, yearly:4990})
  });
  const amount = new Intl.NumberFormat('tr-TR', {maximumFractionDigits:2});
  const formatMinor = value => amount.format(value / 100) + ' TL';
  async function load() {
    const response = await fetch('/api/v1/plans', {headers:{Accept:'application/json'}, cache:'no-store'});
    if (!response.ok) throw new Error('Paket bilgileri alınamadı.');
    return response.json();
  }
  const formatLimits = ({branchLimit,staffLimit}) => `${branchLimit} şube · ${staffLimit === null ? 'Sınırsız personel' : `${staffLimit} personel`}`;
  const catalog = Object.freeze({plans, formatMinor, formatLimits, load});
  if (typeof module === 'object' && module.exports) module.exports = catalog;
  else globalThis.halletPlans = catalog;
})();
