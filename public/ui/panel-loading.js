'use strict';

(() => {
  const ownerLayouts = {
    agenda: ['filters', 'calendar'], reports: ['filters', 'metrics', 'chart'], cash: ['filters', 'cash', 'ledger'],
    team: ['team'], services: ['filters', 'services'], campaigns: ['shortFilters', 'campaigns'],
    hours: ['branch', 'hours'], shifts: ['shortFilters', 'shifts'], profile: ['brand', 'shortRows'],
    telegram: ['connection', 'toggles'], domains: ['shortFilters', 'cash', 'dns'],
    membership: ['banner', 'badges'], levels: ['levels', 'team'], market: ['filters', 'market'], support: ['support'],
    login: ['login']
  };
  const ownerHashes = {'#destek':'support', '#alan-adi':'domains', '#telegram':'telegram', '#market':'market', '#kampanyalar':'campaigns'};
  const platformLayouts = {
    'genel-bakis':['hero','stats','table'], isletmeler:['filters','table'],
    'alan-adlari':['filters','domains'], abonelikler:['stats','filters','table'],
    paketler:['plans'], 'randevu-trafigi':['filters','stats','chart'],
    kullanicilar:['filters','people'], faturalandirma:['stats','ledger'],
    bildirimler:['filters','ledger'], duyurular:['filters','cards-2'],
    destek:['support'], entegrasyonlar:['cards-2','cards-2'],
    'sistem-durumu':['health','table'], rozetler:['badges','people'],
    seviyeler:['stats','chart','table'], market:['catalog','form'],
    'fotograf-galerisi':['filters','gallery'], yetkiler:['people','form'],
    'islem-gecmisi':['filters','timeline'], ayarlar:['settings']
  };
  const businessSections = {
    '#subeler':['Şubeler',['cards-2','table']], '#randevular':['Randevular',['filters','table']],
    '#ekip':['Ekip',['people']], '#hizmetler':['Hizmetler',['cards-3']],
    '#abonelik':['Abonelik',['stats','form']], '#gecmis':['İşlem geçmişi',['timeline']]
  };
  const detailPath = /^\/hallet-admin\/isletmeler\/([1-9]\d{0,19})\/?$/;
  const accountDetailPath = /^\/hallet-admin\/kullanicilar\/(customer|staff)\/([1-9]\d{0,19})\/?$/;
  const billingDetailPath = /^\/hallet-admin\/faturalandirma\/([1-9]\d{0,19})\/?$/;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function group(className, children) {
    const element = node('div', className);
    element.append(...children);
    return element;
  }

  const repeat = (count, build) => Array.from({length:count}, build);
  const ownerTicket = () => /^[1-9]\d{0,19}$/.test(new URLSearchParams(location.search).get('destek') || '');
  const ownerShortcut = () => ownerTicket() ? 'support' : Object.hasOwn(ownerHashes, location.hash) ? ownerHashes[location.hash] : undefined;

  function ownerView(key) {
    if (location.hash === '#duyurular') return 'agenda';
    const shortcut = ownerShortcut();
    if (shortcut) return shortcut;
    let view;
    try { view = sessionStorage.getItem(key); } catch {}
    if (view !== 'login' && Object.hasOwn(ownerLayouts, view)) return view;
    try { view = localStorage.getItem(key); } catch {}
    return view !== 'login' && Object.hasOwn(ownerLayouts, view) ? view : 'agenda';
  }

  function ownerSkeleton(view) {
    const title = view === 'login' ? 'İşletme girişi' : document.querySelector(`#owner-views [data-view="${view}"]`).textContent.trim();
    const bar = () => node('span', 'owner-skeleton-bar');
    const filters = count => group('owner-skeleton-filters', repeat(count, bar));
    const rows = (count, style = '') => group('owner-skeleton-rows ' + style, repeat(count, () =>
      group('owner-skeleton-row', [bar(), group('owner-skeleton-copy', [bar(), bar()]), bar()])));
    const cards = (count, style) => group('owner-skeleton-cards ' + style, repeat(count, () => group('owner-skeleton-tile', [bar(), bar(), bar()])));
    const shapes = {
      filters: () => filters(view === 'agenda' ? 4 : 3), shortFilters: () => filters(2), branch: () => filters(1),
      calendar: () => group('owner-skeleton-calendar', []),
      metrics: () => cards(4,'owner-skeleton-metrics'), cash: () => cards(3,'owner-skeleton-metrics'),
      chart: () => group('owner-skeleton-chart', repeat(7, bar)),
      ledger: () => rows(4,'owner-skeleton-ledger'), team: () => rows(4,'owner-skeleton-team'),
      services: () => cards(6,'owner-skeleton-products owner-skeleton-service-cards'),
      campaigns: () => rows(3,'owner-skeleton-campaigns'), hours: () => rows(7,'owner-skeleton-hours'),
      shifts: () => group('owner-skeleton-split', [rows(7,'owner-skeleton-hours'), cards(2,'owner-skeleton-stack')]),
      brand: () => cards(2,'owner-skeleton-brand'), shortRows: () => rows(3),
      connection: () => cards(2,'owner-skeleton-connection'), toggles: () => rows(4,'owner-skeleton-toggles'),
      dns: () => rows(2,'owner-skeleton-dns'), banner: () => cards(1,'owner-skeleton-banner'),
      badges: () => cards(5,'owner-skeleton-badges'), levels: () => cards(2,'owner-skeleton-levels'),
      market: () => cards(6,'owner-skeleton-products owner-skeleton-market-cards'),
      support: () => group('owner-skeleton-split owner-skeleton-support', [rows(4), cards(ownerTicket() ? 2 : 1,'owner-skeleton-stack')]),
      login: () => group('owner-skeleton-login', repeat(4, bar))
    };
    const skeleton = node('section', 'surface panel owner-skeleton loading-sheen');
    skeleton.dataset.ownerSkeleton = view;
    skeleton.setAttribute('aria-hidden', 'true');
    skeleton.append(group('owner-skeleton-heading', [node('h2', '', title), bar()]), ...ownerLayouts[view].map(shape => shapes[shape]()));
    return {skeleton, title};
  }

  function platformLayout(route, canRead = () => true) {
    const business = detailPath.test(location.pathname);
    const account = accountDetailPath.exec(location.pathname);
    const billing = billingDetailPath.test(location.pathname);
    const hash = location.hash;
    const detailSection = business && Object.hasOwn(businessSections, hash) &&
      (hash !== '#randevular' || canRead('randevu-trafigi')) && (hash !== '#abonelik' || canRead('abonelikler')) ? businessSections[hash] : null;
    const title = business ? 'İşletme detayı' + (detailSection ? ' · ' + detailSection[0] : '') :
      account ? (account[1] === 'customer' ? 'Müşteri detayı' : 'Personel detayı') : billing ? 'Faturalandırma detayı' :
      document.querySelector(`#module-nav a[href="#${route}"] span`).textContent;
    const parts = business ? ['detail', ...(detailSection?.[1] ?? ['cards-2','form'])] :
      account ? ['detail','cards-2','timeline'] : billing ? ['detail','stats','ledger'] : (platformLayouts[route] ?? []);
    const key = business ? 'isletme-detayi' + (detailSection ? hash : '') : account ? 'kullanici-detayi' : billing ? 'faturalandirma-detayi' : route;
    return {title, parts, key};
  }

  function platformSkeleton({title, parts}) {
    const bar = () => node('span', 'platform-placeholder-bar');
    const pack = (kind, count, make = bar) => {
      const classes = kind.split(' ').map(value => 'platform-placeholder-' + value);
      return group(['platform-placeholder-pack', ...classes].join(' '), repeat(count, make));
    };
    const row = () => group('platform-placeholder-row', [bar(), bar(), bar()]);
    const card = () => group('platform-placeholder-card', [bar(), bar(), bar()]);
    const shapes = {
      hero: () => pack('hero',3), detail: () => pack('detail',3),
      filters: () => pack('filters',3), stats: () => pack('stats',4,card),
      health: () => pack('stats health',3,card),
      table: () => pack('table',4,row), ledger: () => pack('table ledger',4,row),
      people: () => pack('table people',4,row), timeline: () => pack('table timeline',4,row),
      domains: () => pack('table domains',3,row), chart: () => pack('chart',7),
      plans: () => pack('cards plans',3,card), 'cards-2': () => pack('cards',2,card),
      'cards-3': () => pack('cards trio',3,card), badges: () => pack('badges',5),
      gallery: () => pack('gallery',6,card), catalog: () => pack('catalog',3,card),
      form: () => pack('form',4), settings: () => group('platform-placeholder-split', [pack('form',4),pack('form',3)]),
      support: () => group('platform-placeholder-split', [pack('table',4,row),pack('thread',5)])
    };
    return group('platform-route-skeleton loading-sheen', [node('h2','platform-placeholder-title',title), ...parts.map(kind => shapes[kind]())]);
  }

  globalThis.halletPanelLoading = {ownerView, ownerShortcut, ownerSkeleton, platformLayout, platformSkeleton, detailPath, accountDetailPath, billingDetailPath};

  try {
    if (new URLSearchParams(location.search).get('yukleme-animasyonu') === 'acik' || localStorage.getItem('hallet.booking.loading-motion') === 'on') {
      document.documentElement.setAttribute('data-booking-loading-motion', '');
    }
  } catch {}

  const ownerOpening = document.getElementById('owner-opening');
  if (ownerOpening && !ownerOpening.hidden) {
    const slug = location.pathname.split('/')[2];
    const {skeleton} = ownerSkeleton(slug ? ownerView('hallet.owner.view.' + slug) : 'login');
    ownerOpening.lastElementChild.replaceWith(skeleton);
  }
  const platformOpening = document.getElementById('platform-opening-content');
  if (platformOpening) {
    const hash = location.hash.slice(1);
    const layout = platformLayout(Object.hasOwn(platformLayouts, hash) ? hash : 'genel-bakis');
    platformOpening.replaceChildren(platformSkeleton(layout));
    platformOpening.dataset.loadingRoute = layout.key;
    document.getElementById('platform-route-status').textContent = layout.title + ' yükleniyor.';
  }
  document.querySelector('.skip, .skip-link')?.addEventListener('click', event => {
    if (platformOpening && document.getElementById('dashboard-view')?.hidden === false) return;
    event.preventDefault();
    document.getElementById('main').focus();
  });
})();
