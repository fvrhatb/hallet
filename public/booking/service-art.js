'use strict';

(() => {
  function fallback(name) {
    const normalized = String(name ?? '').toLocaleLowerCase('tr');
    if (normalized.includes('sakal') && normalized.includes('saç')) return '/booking/paket.jpg';
    if (normalized.includes('sakal')) return '/booking/sakal.jpg';
    if (normalized.includes('kesim') || normalized.includes('tıraş')) return '/booking/kesim.jpg';
    return '/booking/bakim.jpg';
  }

  function isUploadFor(value, slug) {
    if (typeof value !== 'string') return false;
    const path = /^\/api\/v1\/salons\/([a-z0-9]+(?:-[a-z0-9]+)*)\/service-images\/[1-9]\d{0,19}\?v=[a-f0-9]{64}$/.exec(value);
    return path !== null && path[1] === slug;
  }

  const art = Object.freeze({fallback, isUploadFor});
  if (typeof module === 'object' && module.exports) module.exports = art;
  else globalThis.halletServiceArt = art;
})();
