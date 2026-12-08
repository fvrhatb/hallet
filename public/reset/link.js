(() => {
  'use strict';

  const panels = Object.freeze({
    customer: {home:'/hesabim', label:'Müşteri hesabı', path:/^\/hesabim\/?$/},
    staff: {home:'/panel', label:'Personel paneli', business:true, path:/^\/panel(?:\/([a-z0-9]+(?:-[a-z0-9]+)*))?\/?$/},
    owner: {home:'/isletme', label:'İşletme paneli', business:true, path:/^\/isletme(?:\/([a-z0-9]+(?:-[a-z0-9]+)*))?\/?$/},
    platform: {home:'/hallet-admin', label:'Hallet yönetimi', path:/^\/hallet-admin(?:\/(?:isletmeler|faturalandirma|kullanicilar\/(?:customer|staff))\/[1-9]\d{0,19})?\/?$/}
  });

  function businessSlug(value = '') {
    return value.length <= 100 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ? value : '';
  }

  function loginReturn(panel, value) {
    if (!value?.startsWith('/') || value.startsWith('//') || value.length > 512 || value.includes('\\')) return '';
    const url = new URL(value, location.origin);
    const match = panels[panel].path.exec(url.pathname);
    if (url.origin !== location.origin || !match || (match[1] && !businessSlug(match[1]))) return '';

    const query = new URLSearchParams();
    const salon = /^\/s\/([^/]+)\/?$/.exec(url.searchParams.get('return') || '');
    if (panel === 'customer' && salon && businessSlug(salon[1])) {
      query.set('return', salon[0]);
    }
    const ticket = url.searchParams.get('destek');
    if (panel === 'owner' && /^[1-9]\d{0,19}$/.test(ticket || '')) {
      query.set('destek', ticket);
    }
    if (panel === 'platform' && url.searchParams.get('abonelik') === 'due') {
      query.set('abonelik', 'due');
    }
    const hash = /^#[a-z0-9][a-z0-9-]{0,62}$/.test(url.hash) ? url.hash : '';
    return url.pathname + (query.size ? '?' + query : '') + hash;
  }

  globalThis.halletResetLinks = {panels, businessSlug, loginReturn};

  const opening = document.querySelector('.reset-shell[data-reset-opening]');
  if (opening) {
    document.addEventListener('DOMContentLoaded', () => {
      if (!opening.hasAttribute('data-reset-opening')) return;
      opening.removeAttribute('data-reset-opening');
      document.getElementById('reset-loading').hidden = true;
      document.getElementById('reset-unavailable').hidden = false;
    }, {once:true});
  }

  const link = document.querySelector('[data-reset-panel]');
  const panel = link?.dataset.resetPanel;
  if (!Object.hasOwn(panels, panel)) return;
  const panelInfo = panels[panel];
  const slugInput = panelInfo.business ? document.getElementById('slug') : null;

  function updateLink() {
    const query = new URLSearchParams({panel});
    const pathSlug = panelInfo.path.exec(location.pathname)?.[1];
    const slug = panelInfo.business ? businessSlug(pathSlug || slugInput?.value.trim()) : '';
    const pathname = slug && !pathSlug ? panelInfo.home + '/' + slug : location.pathname;
    const returnPath = loginReturn(panel, pathname + location.search + location.hash);
    if (slug) query.set('slug', slug);
    if (returnPath) query.set('return', returnPath);
    link.href = '/sifre-sifirla?' + query;
  }

  updateLink();
  slugInput?.addEventListener('input', updateLink);
  window.addEventListener('hashchange', updateLink);
  link.addEventListener('focus', updateLink);
  link.addEventListener('click', updateLink);
})();
