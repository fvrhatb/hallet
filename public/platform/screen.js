'use strict';

(() => {
  const element = id => document.getElementById(id);
  const loginLoading = halletLoginLoading.mount(element('login-view'));
  const api = '/api/v1/platform';
  globalThis.halletMotion.loadingPreference();
  const shared = globalThis.halletPanelShortcuts;
  const shortcuts = shared?.createSection({platformOperator:true, includeLinkedPanels:() => true});
  const profile = element('profile');
  const dashboard = element('dashboard-view');
  const opening = element('platform-opening');
  const routeLoading = element('platform-route-loading');
  const menu = element('mobile-menu');
  const menuOpen = element('menu-open');
  const desktopNav = element('module-nav');
  const mobileNav = desktopNav.cloneNode(true);
  mobileNav.removeAttribute('id');
  element('mobile-menu-content').append(mobileNav);

  const overviewRoute = 'genel-bakis';
  const businessesRoute = 'isletmeler';
  const domainsRoute = 'alan-adlari';
  const subscriptionsRoute = 'abonelikler';
  const plansRoute = 'paketler';
  const trafficRoute = 'randevu-trafigi';
  const usersRoute = 'kullanicilar';
  const billingRoute = 'faturalandirma';
  const notificationsRoute = 'bildirimler';
  const announcementsRoute = 'duyurular';
  const supportRoute = 'destek';
  const integrationsRoute = 'entegrasyonlar';
  const systemStatusRoute = 'sistem-durumu';
  const badgesRoute = 'rozetler';
  const levelsRoute = 'seviyeler';
  const marketRoute = 'market';
  const serviceGalleryRoute = 'fotograf-galerisi';
  const permissionsRoute = 'yetkiler';
  const auditRoute = 'islem-gecmisi';
  const settingsRoute = 'ayarlar';
  const sectionViews = {
    [overviewRoute]: {view:'overview-view',title:'dashboard-title'},
    [businessesRoute]: {view:'businesses-view',title:'business-title'},
    [domainsRoute]: {view:'domains-view',title:'domains-title'},
    [subscriptionsRoute]: {view:'subscriptions-view',title:'subscriptions-title'},
    [plansRoute]: {view:'plans-view',title:'plans-title'},
    [trafficRoute]: {view:'traffic-view',title:'traffic-title'},
    [usersRoute]: {view:'users-view',title:'users-title'},
    [billingRoute]: {view:'billing-view',title:'billing-title'},
    [notificationsRoute]: {view:'notifications-view',title:'notifications-title',inlineLoading:true},
    [announcementsRoute]: {view:'announcements-view',title:'announcements-title',inlineLoading:true},
    [supportRoute]: {view:'support-view',title:'support-title',inlineLoading:true},
    [integrationsRoute]: {view:'integrations-view',title:'integrations-title'},
    [systemStatusRoute]: {view:'system-status-view',title:'system-status-title',inlineLoading:true},
    [badgesRoute]: {view:'badges-view',title:'badges-title'},
    [levelsRoute]: {view:'levels-view',title:'levels-title'},
    [marketRoute]: {view:'market-view',title:'market-title',inlineLoading:true},
    [serviceGalleryRoute]: {view:'service-gallery-view',title:'service-gallery-title',inlineLoading:true},
    [permissionsRoute]: {view:'permissions-view',title:'permissions-title'},
    [auditRoute]: {view:'audit-view',title:'audit-title'},
    [settingsRoute]: {view:'settings-view',title:'settings-title'}
  };
  const googleSectionKey = 'hallet:platform-google-section';
  const platformHome = '/hallet-admin';
  const {detailPath, accountDetailPath, billingDetailPath} = halletPanelLoading;
  const sectionLinks = new Map([...desktopNav.querySelectorAll('.nav-item')].map(link => [link.hash.slice(1), link]));
  const navigationLinks = dashboard.querySelectorAll('.nav-item');
  const workspaceViews = dashboard.querySelectorAll('.workspace-view');
  for (const placeholder of dashboard.querySelectorAll('.workspace-view [id$="-loading"][aria-hidden="true"]')) {
    placeholder.classList.add('loading-sheen');
  }
  const plannedTitle = element('planned-title');
  const mobileLayout = matchMedia('(max-width: 950px)');
  const recentList = element('recent-list');
  const search = element('business-search');
  const rows = element('business-rows');
  const loadMore = element('business-more');
  const businessStatus = element('business-status');
  const metrics = element('metrics');
  const metricFields = {
    businesses: element('metric-businesses'),
    activeBusinesses: element('metric-active-businesses'),
    activeSubscriptions: element('metric-active-subscriptions'),
    renewalsDue: element('metric-renewals-due')
  };
  const subscriptionLabels = {active:'Aktif', scheduled:'Planlandı', ended:'Sona erdi', none:'Abonelik yok'};
  const periodLabels = {monthly:'Aylık', yearly:'Yıllık'};
  const numberFormat = new Intl.NumberFormat('tr-TR');
  const dateFormat = new Intl.DateTimeFormat('tr-TR', {
    day:'numeric', month:'long', year:'numeric', timeZone:'UTC'
  });
  let operator;
  let currentRoute;
  let overviewStarted = false;
  let businessesStarted = false;
  let loginPending = false;
  let sessionRequest;
  let sessionValidation;
  let overviewRequest;
  let recentRequest;
  let listRequest;
  let searchTimer;
  let query = '';
  let cursor = null;
  let retryCursor = null;
  let count = 0;
  let routeLoad;
  let sectionRequests;

  if (shortcuts) element('profile-panels').append(shortcuts.section);

  function can(section, mode = 'read') {
    if (!operator) return false;
    if (!operator.id && !operator.permissions) return true;
    if (section === settingsRoute || section === levelsRoute || section === marketRoute) return false;
    if (section === domainsRoute) section = businessesRoute;
    const granted = operator.permissions && Object.hasOwn(operator.permissions, section) ? operator.permissions[section] : undefined;
    return granted === 'write' || (mode === 'read' && granted === 'read');
  }

  globalThis.halletPlatformCan = can;

  function syncNavigation() {
    for (const item of navigationLinks) item.hidden = !can(item.hash.slice(1));
    for (const group of dashboard.querySelectorAll('.nav-group')) group.hidden = !group.querySelector('.nav-item:not([hidden])');
    element('overview-business-link').hidden = !can(businessesRoute);
    element('recent-title').closest('section').hidden = !can(businessesRoute);
    const showSubscriptions = can(subscriptionsRoute);
    for (const id of ['metric-active-subscriptions','metric-renewals-due']) element(id).closest('.metric').hidden = !showSubscriptions;
    element('business-subscription-copy').hidden = !showSubscriptions;
    for (const column of element('business-table').querySelectorAll('thead th:nth-child(n+4)')) column.hidden = !showSubscriptions;
    menuOpen.hidden = ![...sectionLinks.keys()].some(key => can(key));
  }

  function activeHeading() {
    if (!currentRoute) return element('access-empty-title');
    if (detailId) return element('business-detail-title');
    if (accountDetail) return element('user-detail-title');
    if (billingDetailId) return element('billing-detail-title');
    const title = sectionViews[currentRoute]?.title;
    return title ? element(title) : plannedTitle;
  }

  function focusSection() {
    if (menu.open) menu.close();
    (routeLoading.hidden ? activeHeading() : element('main')).focus({preventScroll:true});
    window.scrollTo(0, 0);
  }

  function requestedRoute() {
    const hash = location.hash.slice(1);
    return detailId ? businessesRoute : accountDetail ? usersRoute : billingDetailId ? billingRoute :
      sectionLinks.has(hash) ? hash : overviewRoute;
  }

  function showRouteLoading(route = requestedRoute()) {
    const layout = halletPanelLoading.platformLayout(route, section => !operator || can(section));
    if (routeLoading.hidden || routeLoading.dataset.loadingRoute !== layout.key) {
      routeLoading.dataset.loadingRoute = layout.key;
      routeLoading.replaceChildren(halletPanelLoading.platformSkeleton(layout));
    }
    routeLoading.hidden = false;
    routeLoading.parentElement.setAttribute('aria-busy','true');
    element('platform-route-status').textContent = layout.title + ' yükleniyor.';
  }

  function clearRouteLoading() {
    routeLoad = undefined;
    routeLoading.hidden = true;
    routeLoading.replaceChildren();
    routeLoading.parentElement.removeAttribute('aria-busy');
    element('platform-route-status').textContent = '';
  }

  function openSection(route, visibleView, focus) {
    const requests = sectionRequests = [];
    try { openWorkspace(route); }
    finally { sectionRequests = null; }
    if (sectionViews[route]?.inlineLoading || (!requests.length && routeLoad?.view !== visibleView)) {
      clearRouteLoading();
      if (focus) focusSection();
      return;
    }
    showRouteLoading(route);
    if (focus) focusSection();
    if (!requests.length) {
      routeLoad.focus ||= focus;
      return;
    }
    const loading = routeLoad = {view:visibleView, focus};
    void Promise.allSettled(requests).then(() => {
      if (routeLoad !== loading) return;
      clearRouteLoading();
      if (loading.focus && [document.body,element('main')].includes(document.activeElement)) focusSection();
    });
  }

  function renderSection({focus = false} = {}) {
    if (!operator) return;
    const requested = requestedRoute();
    const route = can(requested) ? requested : [...sectionLinks.keys()].find(key => can(key));
    if (!route) {
      clearRouteLoading();
      domainsWorkspace?.clear();
      serviceGalleryWorkspace?.clear();
      currentRoute = null;
      document.title = 'Hallet Yönetim';
      for (const view of workspaceViews) view.hidden = view.id !== 'access-empty-view';
      if (focus) focusSection();
      return;
    }
    if (route !== requested) {
      if (isDetail) {
        location.replace(platformHome + '#' + route);
        return;
      }
      history.replaceState(history.state, '', platformHome + '#' + route);
    }
    const link = sectionLinks.get(route);
    const title = link.querySelector('span').textContent;
    const isPlanned = Boolean(link.dataset.planned);
    const visibleView = detailId ? 'business-detail-view' : accountDetail ? 'user-detail-view' : billingDetailId ? 'billing-detail-view' :
      sectionViews[route]?.view ?? 'planned-view';
    if (currentRoute === domainsRoute && route !== domainsRoute) domainsWorkspace?.clear();
    if (currentRoute === supportRoute && route !== supportRoute) supportWorkspace?.clear();
    if (currentRoute === integrationsRoute && route !== integrationsRoute) integrationsWorkspace?.clear();
    if (currentRoute === systemStatusRoute && route !== systemStatusRoute) systemStatusWorkspace?.clear();
    if (currentRoute === badgesRoute && route !== badgesRoute) badgesWorkspace?.clear();
    if (currentRoute === levelsRoute && route !== levelsRoute) levelsWorkspace?.clear();
    if (currentRoute === marketRoute && route !== marketRoute) marketWorkspace?.clear();
    if (currentRoute === serviceGalleryRoute && route !== serviceGalleryRoute) serviceGalleryWorkspace?.clear();
    if (currentRoute === permissionsRoute && route !== permissionsRoute) permissionsWorkspace?.clear();
    if (currentRoute === auditRoute && route !== auditRoute) auditWorkspace?.clear();
    if (currentRoute === settingsRoute && route !== settingsRoute) settingsWorkspace?.clear();
    currentRoute = route;

    if (isPlanned) {
      plannedTitle.textContent = title;
      element('planned-group').textContent = link.closest('.nav-group').querySelector('.nav-label').textContent;
      element('planned-description').textContent = link.dataset.planned;
      const icon = element('planned-view').querySelector('.planned-icon use');
      icon.setAttribute('href', link.querySelector('use').getAttribute('href'));
    }
    for (const view of workspaceViews) view.hidden = view.id !== visibleView;
    for (const item of navigationLinks) {
      if (item.hash === link.hash) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    document.title = `${title} | Hallet Yönetim`;
    openSection(route, visibleView, focus);
  }

  function openWorkspace(route) {
    if (detailId) {
      void businessDetail.open(detailId);
      businessDetail.syncSection();
      return;
    }
    if (accountDetail) {
      usersWorkspace.openDetail(accountDetail[1],accountDetail[2]);
    } else if (billingDetailId) {
      billingWorkspace.openDetail(billingDetailId);
    } else if (route === overviewRoute && !overviewStarted) {
      overviewStarted = true;
      void loadOverview();
      if (can(businessesRoute)) void loadRecentBusinesses();
    } else if (route === businessesRoute && !businessesStarted) {
      businessesStarted = true;
      void loadBusinesses();
    } else if (route === domainsRoute) {
      domainsWorkspace.open();
    } else if (route === subscriptionsRoute) {
      subscriptions.open();
    } else if (route === plansRoute) {
      planWorkspace.open();
    } else if (route === trafficRoute) {
      trafficWorkspace.open();
    } else if (route === usersRoute) {
      usersWorkspace.open();
    } else if (route === billingRoute) {
      billingWorkspace.open();
    } else if (route === notificationsRoute) {
      notificationsWorkspace.open();
    } else if (route === announcementsRoute) {
      announcementsWorkspace.open();
    } else if (route === supportRoute) {
      supportWorkspace.open();
    } else if (route === integrationsRoute) {
      integrationsWorkspace.open();
    } else if (route === systemStatusRoute) {
      systemStatusWorkspace.open();
    } else if (route === badgesRoute) {
      badgesWorkspace.open();
    } else if (route === levelsRoute) {
      levelsWorkspace.open();
    } else if (route === marketRoute) {
      marketWorkspace.open();
    } else if (route === serviceGalleryRoute) {
      serviceGalleryWorkspace.open();
    } else if (route === permissionsRoute) {
      permissionsWorkspace.open();
    } else if (route === auditRoute) {
      auditWorkspace.open();
    } else if (route === settingsRoute) {
      settingsWorkspace.open();
    }
  }

  function googleReturn() {
    if (!globalThis.location) return null;
    const url = new URL(location.href);
    const result = url.searchParams.get('google');
    if (result !== 'error' && result !== 'ready') return null;
    url.searchParams.delete('google');
    try {
      const section = sessionStorage.getItem(googleSectionKey);
      sessionStorage.removeItem(googleSectionKey);
      if (section?.startsWith(`${platformHome}/`)) {
        const target = new URL(section, url.origin);
        if (target.origin === url.origin && [detailPath,accountDetailPath,billingDetailPath].some(path => path.test(target.pathname))) {
          url.pathname = target.pathname;
          url.hash = target.hash;
        }
      } else if (section === `${platformHome}?abonelik=due#${subscriptionsRoute}`) {
        url.searchParams.set('abonelik', 'due');
        url.hash = subscriptionsRoute;
      } else if (!url.hash && sectionLinks.has(section)) url.hash = section;
    } catch { /* Google sign-in also works when tab storage is unavailable. */ }
    history.replaceState(history.state, '', url);
    return result;
  }

  let googleResult = googleReturn();
  const detailId = detailPath.exec(location.pathname)?.[1];
  const accountDetail = accountDetailPath.exec(location.pathname);
  const billingDetailId = billingDetailPath.exec(location.pathname)?.[1];
  const isDetail = Boolean(detailId || accountDetail || billingDetailId);
  const domainsWorkspace = isDetail ? null : globalThis.halletPlatformDomains.create({
    request,
    canCheck: () => can(domainsRoute, 'write'),
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const subscriptions = isDetail ? null : globalThis.halletPlatformSubscriptions.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error),
    onChanged: () => { overviewStarted = businessesStarted = false; }
  });
  const planWorkspace = isDetail ? null : globalThis.halletPlatformPlans.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const trafficWorkspace = isDetail ? null : globalThis.halletPlatformTraffic.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const usersWorkspace = !isDetail || accountDetail ? globalThis.halletPlatformUsers.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  }) : null;
  const billingWorkspace = !isDetail || billingDetailId ? globalThis.halletPlatformBilling.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  }) : null;
  const notificationsWorkspace = isDetail ? null : globalThis.halletPlatformNotifications.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const announcementsWorkspace = isDetail ? null : globalThis.halletPlatformAnnouncements.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const supportWorkspace = isDetail ? null : globalThis.halletPlatformSupport.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const integrationsWorkspace = isDetail ? null : globalThis.halletPlatformIntegrations.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const systemStatusWorkspace = isDetail ? null : globalThis.halletPlatformSystemStatus.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const badgesWorkspace = isDetail ? null : globalThis.halletPlatformBadges.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const levelsWorkspace = isDetail ? null : globalThis.halletPlatformLevels.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const marketWorkspace = isDetail ? null : globalThis.halletPlatformMarket.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const serviceGalleryWorkspace = isDetail ? null : globalThis.halletPlatformServiceGallery.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const permissionsWorkspace = isDetail ? null : globalThis.halletPlatformPermissions.create({
    request,
    readOperator: () => operator,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const auditWorkspace = isDetail ? null : globalThis.halletPlatformAudit.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const settingsWorkspace = isDetail ? null : globalThis.halletPlatformSettings.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error)
  });
  const businessDetail = detailId ? globalThis.halletPlatformBusinessDetail.create({
    request,
    onExpired: error => error.status === 401 && handleExpiredSession(error),
    onChanged: () => { void shortcuts?.refresh({restart:true}); }
  }) : null;
  if (isDetail) {
    for (const link of navigationLinks) link.href = platformHome + link.hash;
  }

  function request(path, options) {
    const pending = fetchPlatform(path, options);
    sectionRequests?.push(pending);
    return pending;
  }

  async function fetchPlatform(path, {signal, body, method = body ? 'POST' : 'GET'} = {}) {
    const headers = {Accept:'application/json'};
    const options = {method, cache:'no-store', credentials:'same-origin', redirect:'error', headers, signal};
    if (body) {
      options.body = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(api + path, options);
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      const error = new Error('Platform isteği başarısız.');
      if (typeof result?.error === 'string') error.publicMessage = result.error;
      if (typeof result?.code === 'string') error.code = result.code;
      error.status = response.status;
      if (response.status === 403 && error.code === 'PLATFORM_PERMISSION_DENIED' && path !== '/session') void revalidateSession();
      throw error;
    }
    return response.json();
  }

  function message(id, text = '') {
    const target = element(id);
    target.textContent = text;
    target.hidden = !text;
  }

  function setPasswordVisible(visible) {
    element('login-password').type = visible ? 'text' : 'password';
    element('login-password-toggle').setAttribute('aria-label', visible ? 'Parolayı gizle' : 'Parolayı göster');
    element('login-password-icon').setAttribute('href', visible ? '#icon-eye-off' : '#icon-eye');
  }

  function showEntry(view, focus = false) {
    element('entry-view').hidden = false;
    for (const name of ['session', 'setup', 'login']) element(`${name}-view`).hidden = name !== view;
    if (focus) element(`${view}-title`).focus();
  }

  function presentSession(session, focus) {
    operator = session.operator;
    if (!operator) {
      clearRouteLoading();
      dashboard.hidden = true;
      delete dashboard.dataset.sessionPending;
      document.title = 'Hallet Yönetim';
      const passwordEnabled = session.passwordEnabled !== false;
      element('google-entry').hidden = !session.googleEnabled;
      element('login-form').hidden = !passwordEnabled;
      element('login-divider').hidden = !passwordEnabled;
      if (session.configured && (passwordEnabled || session.googleEnabled)) return showEntry('login', focus);
      element('setup-title').textContent = session.configured ? 'Giriş geçici olarak kullanılamıyor' : 'Kurulum bekleniyor';
      element('setup-message').textContent = session.configured
        ? 'Giriş yeniden kullanılabilir olduğunda Hallet yönetici hesabınızla devam edebilirsiniz.'
        : 'İlk Hallet yönetici hesabı oluşturulduğunda bu panelden giriş yapabilirsiniz.';
      return showEntry('setup', focus);
    }

    element('entry-view').hidden = true;
    delete dashboard.dataset.sessionPending;
    element('operator-email').textContent = operator.email;
    halletProfileAvatar.set(element('operator-avatar'), operator.avatar);
    syncNavigation();
    profile.hidden = false;
    dashboard.hidden = false;
    renderSection({focus});
    void shortcuts?.refresh();
  }

  function stopListRequest() {
    clearTimeout(searchTimer);
    listRequest?.abort();
  }

  function clearDashboard() {
    operator = null;
    currentRoute = null;
    clearRouteLoading();
    delete dashboard.dataset.sessionPending;
    businessDetail?.clear();
    domainsWorkspace?.clear();
    subscriptions?.clear();
    planWorkspace?.clear();
    trafficWorkspace?.clear();
    usersWorkspace?.clear();
    billingWorkspace?.clear();
    notificationsWorkspace?.clear();
    announcementsWorkspace?.clear();
    supportWorkspace?.clear();
    integrationsWorkspace?.clear();
    systemStatusWorkspace?.clear();
    badgesWorkspace?.clear();
    levelsWorkspace?.clear();
    marketWorkspace?.clear();
    serviceGalleryWorkspace?.clear();
    permissionsWorkspace?.clear();
    auditWorkspace?.clear();
    settingsWorkspace?.clear();
    overviewRequest?.abort();
    metrics.classList.remove('loading-sheen');
    recentRequest?.abort();
    stopListRequest();
    if (menu.open) menu.close();
    menuOpen.hidden = true;
    dashboard.hidden = true;
    profile.hidden = true;
    profile.open = false;
    overviewStarted = businessesStarted = false;
    shortcuts?.clear();
    element('operator-email').textContent = '';
    halletProfileAvatar.set(element('operator-avatar'));
    element('overview-date').hidden = true;
    element('report-date').textContent = '';
    element('report-date').dateTime = '';
    for (const metric of Object.values(metricFields)) metric.textContent = '';
    recentList.replaceChildren();
    search.value = '';
    query = '';
    clearBusinesses();
    element('login-email').value = '';
    element('login-password').value = '';
    setPasswordVisible(false);
    message('login-error');
    message('logout-error');
  }

  async function loadSession({focus = false, notice = ''} = {}) {
    sessionRequest?.abort();
    const controller = sessionRequest = new AbortController();
    const googleReturning = googleResult === 'ready';
    clearDashboard();
    if (googleReturning) {
      showEntry('login');
      loginLoading.showGoogleSession();
    } else {
      element('entry-view').hidden = true;
      dashboard.dataset.sessionPending = '';
      dashboard.hidden = false;
      if (!opening.hidden) {
        const initial = element('platform-opening-content');
        routeLoading.dataset.loadingRoute = initial.dataset.loadingRoute;
        routeLoading.replaceChildren(...initial.children);
        routeLoading.hidden = false;
      }
      showRouteLoading();
      if (focus) element('main').focus({preventScroll:true});
    }
    opening.hidden = true;
    element('session-error').hidden = true;
    try {
      const session = await request('/session', {signal:controller.signal});
      if (controller.signal.aborted) return;
      presentSession(session, focus);
      if (operator && googleResult === 'ready') shared?.notifyLogin();
      if (session.configured && !operator) {
        message('login-error', notice || (googleResult
          ? 'Google girişi tamamlanamadı. Hallet yönetici hesabınıza bağlı Google hesabıyla tekrar deneyin.' : ''));
      }
      googleResult = null;
    } catch {
      if (!controller.signal.aborted) {
        element('session-title').textContent = 'Oturum kontrol edilemedi';
        clearRouteLoading();
        delete dashboard.dataset.sessionPending;
        dashboard.hidden = true;
        element('session-error').hidden = false;
        showEntry('session');
        if (focus && [document.body,element('main')].includes(document.activeElement)) element('session-retry').focus();
      }
    } finally {
      if (googleReturning && sessionRequest === controller) loginLoading.hide(element('google-login'));
    }
  }

  async function login(event) {
    event.preventDefault();
    if (loginPending || loginLoading.pending) return;
    const submit = element('login-submit');
    const password = element('login-password');
    loginPending = true;
    submit.disabled = true;
    message('login-error');
    loginLoading.show();
    try {
      await shared?.prepareBrowser();
      const session = await request('/login', {
        body:{email:element('login-email').value.trim(), password:password.value}
      });
      presentSession(session, true);
      if (operator) shared?.notifyLogin();
    } catch (error) {
      const messages = {
        401:'E-posta veya parola hatalı.',
        403:'Bu hesapla platforma giriş yapılamadı.',
        429:'Çok fazla giriş denemesi yapıldı. Bir süre sonra tekrar deneyin.'
      };
      message('login-error', messages[error.status] || 'Giriş yapılamadı. Tekrar deneyin.');
    } finally {
      loginPending = false;
      submit.disabled = false;
      password.value = '';
      setPasswordVisible(false);
      loginLoading.hide(password);
    }
  }

  function loginWithGoogle(event) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (loginPending || loginLoading.pending) {
      event.preventDefault();
      return;
    }
    message('login-error');
    // The Google start route prepares the browser session as part of the navigation.
    try {
      const section = location.hash.slice(1);
      if (isDetail) sessionStorage.setItem(googleSectionKey, location.pathname + location.hash);
      else if (section === subscriptionsRoute && new URLSearchParams(location.search).get('abonelik') === 'due') {
        sessionStorage.setItem(googleSectionKey, `${platformHome}?abonelik=due#${subscriptionsRoute}`);
      }
      else if (sectionLinks.has(section)) sessionStorage.setItem(googleSectionKey, section);
      else sessionStorage.removeItem(googleSectionKey);
    } catch { /* The provider can still open without saving the selected section. */ }
    loginLoading.waitForGoogle(event.currentTarget);
  }

  async function logout() {
    const button = element('logout');
    button.disabled = true;
    message('logout-error');
    try {
      if (shared) {
        await shared.logout();
        await loadSession({focus:true});
      } else {
        const session = await request('/logout', {body:{}});
        clearDashboard();
        presentSession(session, true);
      }
    } catch {
      message('logout-error', 'Çıkış yapılamadı. Tekrar deneyin.');
    } finally {
      button.disabled = false;
    }
  }

  function handleExpiredSession(error) {
    if (error.status !== 401) return false;
    void loadSession({focus:true, notice:'Oturumunuz sona erdi. Tekrar giriş yapın.'});
    return true;
  }

  function operatorSignature(value) {
    if (!value) return null;
    return JSON.stringify([value.id, value.email, value.name, ...Array.from(sectionLinks.keys(), key => value.permissions?.[key])]);
  }

  async function revalidateSession({navigate = false, shortcutsChanged = false} = {}) {
    if (!operator) return loadSession();
    if (!sessionValidation) {
      const controller = new AbortController();
      sessionRequest?.abort();
      sessionRequest = controller;
      sessionValidation = {controller, pending:request('/session',{signal:controller.signal})};
    }
    const {controller, pending} = sessionValidation;
    try {
      const session = await pending;
      if (controller.signal.aborted) return;
      if (operatorSignature(session.operator) !== operatorSignature(operator)) {
        clearDashboard();
        presentSession(session, true);
        if (!operator && !element('login-view').hidden) message('login-error', 'Oturumunuz sona erdi. Tekrar giriş yapın.');
        return;
      }
      operator = session.operator;
      halletProfileAvatar.set(element('operator-avatar'), operator?.avatar);
      if (navigate) {
        if (detailId) businessDetail.syncSection();
        else if (!isDetail) renderSection({focus:true});
      }
      if (shortcutsChanged) void shortcuts?.refresh({restart:true});
    } catch {
      if (!controller.signal.aborted) void loadSession({focus:true});
    } finally {
      if (sessionValidation?.controller === controller) sessionValidation = null;
    }
  }

  async function loadOverview() {
    overviewRequest?.abort();
    const controller = overviewRequest = new AbortController();
    element('overview-error').hidden = true;
    metrics.hidden = false;
    metrics.setAttribute('aria-busy', 'true');
    metrics.classList.add('loading-sheen');
    element('overview-status').textContent = 'Platform özeti yükleniyor.';
    try {
      const result = await request('/overview', {signal:controller.signal});
      if (controller.signal.aborted) return;
      for (const [name, metric] of Object.entries(metricFields)) {
        metric.textContent = result.metrics[name] == null ? '—' : numberFormat.format(result.metrics[name]);
      }
      const reportDate = element('report-date');
      reportDate.dateTime = result.asOf;
      reportDate.textContent = formatDate(result.asOf);
      element('overview-date').hidden = false;
      element('overview-status').textContent = 'Platform özeti yüklendi.';
    } catch (error) {
      if (controller.signal.aborted || handleExpiredSession(error)) return;
      metrics.hidden = true;
      element('overview-error').hidden = false;
      element('overview-status').textContent = '';
    } finally {
      if (!controller.signal.aborted) {
        metrics.setAttribute('aria-busy', 'false');
        metrics.classList.remove('loading-sheen');
      }
    }
  }

  function formatDate(value) {
    return dateFormat.format(new Date(`${value}T00:00:00Z`));
  }

  function node(tag, className, text) {
    const target = document.createElement(tag);
    if (className) target.className = className;
    if (text) target.textContent = text;
    return target;
  }

  function badge(label, status) {
    return node('span', status ? `badge badge-${status}` : 'badge', label);
  }

  function detailLink(business) {
    const link = node('a', 'business-detail-link', business.name);
    link.href = `${platformHome}/isletmeler/${business.id}`;
    return link;
  }

  async function loadRecentBusinesses() {
    if (!can(businessesRoute)) return;
    recentRequest?.abort();
    const controller = recentRequest = new AbortController();
    const section = recentList.closest('section');
    const loading = element('recent-loading');
    const empty = element('recent-empty');
    const errorView = element('recent-error');
    section.setAttribute('aria-busy', 'true');
    loading.hidden = false;
    recentList.hidden = empty.hidden = errorView.hidden = true;
    try {
      const result = await request('/businesses', {signal:controller.signal});
      if (controller.signal.aborted) return;
      const items = result.businesses.slice(0, 3).map(business => {
        const item = node('li');
        const identity = node('div', 'recent-identity');
        identity.append(detailLink(business), node('span', 'muted', business.slug));
        item.append(identity, badge(business.active ? 'Aktif' : 'Pasif', business.active ? 'active' : ''));
        return item;
      });
      recentList.replaceChildren(...items);
      recentList.hidden = !items.length;
      empty.hidden = Boolean(items.length);
    } catch (error) {
      if (!controller.signal.aborted && !handleExpiredSession(error)) errorView.hidden = false;
    } finally {
      if (!controller.signal.aborted) {
        loading.hidden = true;
        section.setAttribute('aria-busy', 'false');
      }
    }
  }

  function cell(label, value, detail) {
    const td = node('td');
    td.setAttribute('role', 'cell');
    const caption = node('span', 'cell-label', label);
    caption.setAttribute('aria-hidden', 'true');
    td.append(caption, value);
    if (detail) td.append(node('small', 'cell-detail', detail));
    return td;
  }

  function businessRow(business) {
    const row = node('tr');
    row.setAttribute('role', 'row');
    const name = node('th');
    name.scope = 'row';
    name.setAttribute('role', 'rowheader');
    name.append(detailLink(business), node('small', 'cell-detail', business.slug));
    const end = business.endsOn ? node('time', '', formatDate(business.endsOn)) : '—';
    if (business.endsOn) end.dateTime = business.endsOn;
    row.append(name,cell('İşletme durumu', business.active ? badge('Aktif', 'active') : badge('Pasif')),
      cell('Şube', numberFormat.format(business.branchCount)));
    if (can(subscriptionsRoute)) row.append(
      cell('Plan', business.planName || '—', periodLabels[business.period]),
      cell('Abonelik durumu', badge(subscriptionLabels[business.subscriptionStatus] || 'Bilinmiyor', business.subscriptionStatus)),
      cell('Bitiş tarihi', end)
    );
    return row;
  }

  function clearBusinesses() {
    cursor = retryCursor = null;
    count = 0;
    rows.replaceChildren();
    element('business-table').hidden = true;
    element('business-footer').hidden = true;
    element('business-empty').hidden = true;
    element('business-error').hidden = true;
    businessStatus.textContent = '';
  }

  function showListLoading(more) {
    element('business-error').hidden = true;
    element('business-empty').hidden = true;
    element('business-loading').hidden = more;
    loadMore.setAttribute('aria-disabled', 'true');
    loadMore.textContent = 'Yükleniyor…';
    element('business-results').setAttribute('aria-busy', 'true');
    businessStatus.textContent = more ? 'Daha fazla işletme yükleniyor.' : 'İşletmeler yükleniyor.';
  }

  async function loadBusinesses(before = null) {
    if (!can(businessesRoute)) return;
    stopListRequest();
    const controller = listRequest = new AbortController();
    if (!before) clearBusinesses();
    showListLoading(Boolean(before));
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (before) params.set('before', before);
    const path = `/businesses${params.size ? `?${params}` : ''}`;
    try {
      const result = await request(path, {signal:controller.signal});
      if (controller.signal.aborted) return;
      const focusMore = document.activeElement === loadMore;
      rows.append(...result.businesses.map(businessRow));
      count += result.businesses.length;
      cursor = result.nextCursor;
      element('business-table').hidden = !count;
      element('business-footer').hidden = !cursor;
      loadMore.hidden = !cursor;
      if (count) {
        businessStatus.textContent = `${numberFormat.format(count)} işletme gösteriliyor.`;
      } else {
        const empty = query ? 'Aramanızla eşleşen işletme bulunamadı.' : 'Henüz kayıtlı işletme yok.';
        element('business-empty').hidden = false;
        element('business-empty-text').textContent = empty;
        element('business-clear').hidden = !query;
        businessStatus.textContent = empty;
      }
      if (before && !cursor && focusMore) businessStatus.focus();
    } catch (error) {
      if (controller.signal.aborted || handleExpiredSession(error)) return;
      const focusMore = document.activeElement === loadMore;
      retryCursor = before;
      element('business-footer').hidden = true;
      element('business-error').hidden = false;
      element('business-error-text').textContent = before ? 'Sonraki işletmeler yüklenemedi.' : 'İşletmeler yüklenemedi.';
      businessStatus.textContent = '';
      if (before && focusMore) element('business-retry').focus();
    } finally {
      if (!controller.signal.aborted) {
        element('business-loading').hidden = true;
        element('business-results').setAttribute('aria-busy', 'false');
        loadMore.removeAttribute('aria-disabled');
        loadMore.textContent = 'Daha fazla göster';
      }
    }
  }

  function updateSearch({delay = false} = {}) {
    const value = search.value.trim();
    if (delay && value === query) return;
    query = value;
    stopListRequest();
    if (!delay) return loadBusinesses();
    clearBusinesses();
    showListLoading(false);
    searchTimer = setTimeout(loadBusinesses, 240);
  }

  element('session-retry').addEventListener('click', () => loadSession({focus:true}));
  element('setup-retry').addEventListener('click', () => loadSession({focus:true}));
  element('login-form').addEventListener('submit', login);
  element('login-password-toggle').addEventListener('click', () => {
    setPasswordVisible(element('login-password').type === 'password');
  });
  element('google-login').addEventListener('click', loginWithGoogle);
  element('logout').addEventListener('click', logout);
  menuOpen.addEventListener('click', () => {
    profile.open = false;
    if (!menu.open) menu.showModal();
  });
  element('menu-close').addEventListener('click', () => menu.close());
  menu.addEventListener('click', event => {
    if (event.target === menu) menu.close();
  });
  mobileNav.addEventListener('click', event => {
    const link = event.target.closest('.nav-item');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!isDetail && link.hash === location.hash) focusSection();
    else menu.close();
  });
  mobileLayout.addEventListener('change', event => {
    if (!event.matches && menu.open) {
      menu.close();
      sectionLinks.get(currentRoute)?.focus({preventScroll:true});
    }
  });
  globalThis.addEventListener('hashchange', () => {
    if (!operator) {
      if (dashboard.hasAttribute('data-session-pending')) showRouteLoading();
      return;
    }
    if (operator.id || operator.permissions) {
      if (!isDetail) {
        if (routeLoad?.view !== sectionViews[requestedRoute()]?.view) routeLoad = undefined;
        showRouteLoading();
      }
      void revalidateSession({navigate:true});
      return;
    }
    if (detailId) businessDetail.syncSection();
    else if (!isDetail) renderSection({focus:true});
  });
  document.querySelector('.skip-link').addEventListener('click', event => {
    if (!operator) return;
    event.preventDefault();
    activeHeading().focus();
  });
  profile.addEventListener('toggle', () => {
    if (profile.open) void shortcuts?.refresh({restart:true});
  });
  profile.addEventListener('keydown', event => {
    if (event.key === 'Escape' && profile.open) {
      event.preventDefault();
      profile.open = false;
      element('profile-trigger').focus();
    }
  });
  profile.addEventListener('focusout', event => {
    if (event.relatedTarget && !profile.contains(event.relatedTarget)) profile.open = false;
  });
  document.addEventListener('pointerdown', event => {
    if (profile.open && !profile.contains(event.target)) profile.open = false;
  });
  element('overview-retry').addEventListener('click', () => {
    element('dashboard-title').focus();
    return loadOverview();
  });
  element('recent-retry').addEventListener('click', () => {
    element('recent-title').focus();
    return loadRecentBusinesses();
  });
  element('business-retry').addEventListener('click', () => {
    element('business-title').focus();
    return loadBusinesses(retryCursor);
  });
  loadMore.addEventListener('click', () => {
    if (cursor && !loadMore.hasAttribute('aria-disabled')) return loadBusinesses(cursor);
  });
  search.addEventListener('input', () => updateSearch({delay:true}));
  element('business-search-form').addEventListener('submit', event => {
    event.preventDefault();
    return updateSearch();
  });
  element('business-clear').addEventListener('click', () => {
    search.value = '';
    search.focus();
    return updateSearch();
  });
  globalThis.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    void loadSession();
  });
  shared?.onLogin(() => {
    if (!loginPending) void revalidateSession({shortcutsChanged:true});
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && operator && (operator.id || operator.permissions)) void revalidateSession();
  });
  void loadSession();
})();
