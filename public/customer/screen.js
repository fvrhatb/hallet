'use strict';

const byId = id => document.getElementById(id);
const loginLoading = halletLoginLoading.mount(byId('auth-content'));
const customerApi = '/api/v1/customer/';
const returnKey = 'hallet.customer.oauth-return';
const query = new URLSearchParams(location.search);
const loadingMotion = globalThis.halletMotion.loadingPreference();
const googleResult = query.get('google');
const googleDestination = googleResult && googleResult!=='linked-error' ? takeGoogleDestination() : '';
const returnPath = salonPath(query.get('return')) || salonPath(googleDestination);
const returnToRepeat = returnPath.includes('?repeat=');
const openingRoot = document.documentElement;
const initialOpening = openingRoot.dataset.customerOpening;
const accountLoading = byId('account-loading');
const bookingLoading = accountLoading.querySelector('.booking-loading');
byId('communication-loading').append(accountLoading.querySelector('.communication-placeholder').cloneNode(true));
const statuses = {
  pending: 'Bekliyor', confirmed: 'Onaylandı', completed: 'Tamamlandı',
  cancelled: 'İptal edildi', no_show: 'Katılım olmadı'
};

let profile;
let sessionRequest;
let bookingRequest;
let communicationRequest;
let communicationLoaded = false;
let listStarted = false;
let kind = 'upcoming';
let cursor;
let authMode = 'login';
let authBusy = false;
let googleEnabled = false;
let announceGoogleLogin = googleResult === 'ready' || googleResult === 'linked-ready';
let registrationEmail = '';
let resendTimer;
const profilePhone = halletPhone.mount(byId('phone'));
const profileVerification = halletPhoneVerification.create('profile');
byId('profile-verification').append(profileVerification.element);
let verificationPhone;
byId('phone').addEventListener('input', () => {
  if (profilePhone.value() !== verificationPhone) profileVerification.reset();
});

const customerMenu = globalThis.mountCustomerMenu(byId('customer-menu'), {
  bookings: (returnPath.split('?')[0] || '/salonlar') + '?randevularim=1',
  login: returnPath ? '/hesabim?return=' + encodeURIComponent(returnPath) : '/hesabim',
  loadingMotion,
  logout: async () => {
    try {
      await globalThis.halletPanelShortcuts.logout();
    } catch (error) {
      if (error.status !== 401) throw error;
    }
    sessionRequest?.abort();
    showGuest('', true);
  }
});
const announcements = halletAnnouncementFeed.mount({
  audience: 'customer',
  fetchPage: (query, signal) => request('announcements' + query, {signal}),
  onError: error => {
    if (error.status === 401) showGuest('Oturumunuz sona erdi. Yeniden giriş yapın.', true);
  }
});

function salonPath(path) {
  if (typeof path !== 'string') return '';
  const [pathname, search, extra] = path.split('?');
  if (extra !== undefined || pathname.length > 104 || !/^\/s\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.test(pathname)) return '';
  if (search !== undefined && !/^repeat=[1-9]\d{0,19}$/.test(search)) return '';
  return path;
}

function takeGoogleDestination() {
  try {
    const saved = sessionStorage.getItem(returnKey);
    sessionStorage.removeItem(returnKey);
    return saved === '#iletisim' ? saved : salonPath(saved);
  } catch {
    return '';
  }
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function action(text, handler) {
  const button = element('button', 'button quiet', text);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

function link(text, href) {
  const anchor = element('a', 'button quiet', text);
  anchor.href = href;
  return anchor;
}

async function request(path, { method = 'GET', body, signal } = {}) {
  if(path==='login' || path==='verify')await globalThis.halletPanelShortcuts.prepareBrowser();
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(`${customerApi}${path}`, {
      method, headers, signal, cache: 'no-store', body: body ? JSON.stringify(body) : undefined
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Bağlantı kurulamadı. Tekrar deneyin.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const message = response.status < 500 && typeof data?.error === 'string'
      ? data.error : 'İşlem tamamlanamadı. Tekrar deneyin.';
    throw Object.assign(new Error(message), { status: response.status, code: data?.code });
  }
  return data;
}

function requestedAuthMode() {
  return new URLSearchParams(location.search).get('mod') === 'kayit' ? 'register' : 'login';
}

function setRegistrationUrl(registering) {
  const url = new URL(location.href);
  if (registering) url.searchParams.set('mod', 'kayit');
  else url.searchParams.delete('mod');
  if (url.href !== location.href) history.replaceState(history.state, '', url);
}

function finishCustomerOpening(signedIn) {
  delete openingRoot.dataset.customerOpening;
  try {
    if (signedIn) sessionStorage.setItem('hallet.customer.account-hint', '1');
    else sessionStorage.removeItem('hallet.customer.account-hint');
  } catch { /* The opening screen can still work without storage. */ }
}

function showAuthMode(mode, focus = true) {
  authMode = mode;
  setRegistrationUrl(mode !== 'login');
  for (const name of ['login', 'register', 'verify']) {
    byId(`${name}-form`).hidden = name !== mode;
    byId(`${name}-error`).textContent = '';
  }
  byId('open-register').hidden = mode !== 'login';
  byId('open-login').hidden = mode === 'login';
  byId('google-option').hidden = !googleEnabled || mode === 'verify';
  if (focus) byId(`${mode}-title`).focus();
}

async function loadGoogleOption() {
  try {
    const response = await fetch('/api/v1/staff/google/status', { cache: 'no-store' });
    const data = response.ok && await response.json();
    googleEnabled = data?.enabled === true;
    byId('google-option').hidden = !googleEnabled || authMode === 'verify';
  } catch { /* E-posta ile giriş kullanılabilir. */ }
}

function showGuest(message = '', focus = false) {
  bookingRequest?.abort();
  bookingRequest = undefined;
  listStarted = false;
  resetCommunication();
  announcements.clear();
  profile = null;
  finishCustomerOpening(false);
  customerMenu.setProfile(null);
  halletProfileAvatar.set(byId('profile-avatar'));
  byId('account').hidden = true;
  accountLoading.hidden = true;
  byId('auth').hidden = false;
  byId('auth-content').hidden = false;
  byId('page-error').textContent = message;
  byId('profile-form').reset();
  profilePhone.set('');
  profileVerification.reset();
  for (const id of ['booking-results', 'booking-status', 'profile-email', 'greeting', 'profile-status', 'profile-error']) {
    byId(id).replaceChildren();
  }
  showAuthMode(requestedAuthMode(), focus);
  if (focus) globalThis.halletMotion?.enter(byId('auth'));
  void loadGoogleOption();
}

function fillProfile(value) {
  profile = value;
  customerMenu.setProfile(value);
  halletProfileAvatar.set(byId('profile-avatar'), value.avatar);
  byId('profile-email').textContent = value.email;
  byId('first-name').value = value.firstName || '';
  byId('last-name').value = value.lastName || '';
  profilePhone.set(value.phone, {stored:true});
  profileVerification.reset();
  const greeting = byId('greeting');
  greeting.textContent = value.firstName ? `Merhaba, ${value.firstName}` : '';
  greeting.hidden = Boolean(returnPath) || !value.firstName;
}

function resumeBooking(value) {
  if (!returnPath || (!returnToRepeat && (!value.firstName || !value.lastName || !value.phone))) return false;
  location.replace(returnPath);
  return true;
}

function accountView() {
  if (returnPath || location.hash === '#profilim') return 'profile-panel';
  return location.hash === '#iletisim' ? 'communication-panel' : 'appointments';
}

function renderAccountView(focus = false, animate = false) {
  if (!profile) return;
  if (location.hash === '#duyurular') history.replaceState(history.state, '', '#randevularim');
  const active = accountView();
  const view = byId(active);
  for (const [id, controls] of [['show-profile', 'profile-panel'], ['show-bookings', 'appointments'], ['show-communication', 'communication-panel']]) {
    byId(controls).hidden = controls !== active;
    if (controls === active) byId(id).setAttribute('aria-current', 'location');
    else byId(id).removeAttribute('aria-current');
  }
  if (active === 'appointments' && !listStarted) {
    listStarted = true;
    selectKind('upcoming');
  }
  if (active === 'communication-panel' && !communicationLoaded) void loadCommunication();
  if (focus) view.querySelector('h2').focus();
  if (animate) globalThis.halletMotion?.enter(view, 'panel');
}

function showAccount(value, focus = false) {
  if (!value) throw new Error('Hesabınıza erişilemedi. Tekrar deneyin.');
  finishCustomerOpening(true);
  setRegistrationUrl(false);
  if (resumeBooking(value)) return;
  if (profile && profile.id !== value.id) {
    bookingRequest?.abort();
    bookingRequest = undefined;
    listStarted = false;
    resetCommunication();
    announcements.clear();
    for (const id of ['booking-results', 'booking-status', 'profile-status', 'profile-error']) byId(id).replaceChildren();
  }
  const completingProfile = Boolean(returnPath);
  byId('account-label').textContent = completingProfile ? 'Profilinizi tamamlayın' : 'Hesabım';
  byId('account-layout').classList.toggle('checkout-profile', completingProfile);
  byId('checkout-help').hidden = !completingProfile;
  byId('account-nav').hidden = completingProfile;
  byId('auth').hidden = true;
  accountLoading.hidden = true;
  byId('account').hidden = false;
  byId('page-error').textContent = '';
  byId('login-password').value = '';
  byId('verify-form').reset();
  clearTimeout(resendTimer);
  registrationEmail = '';
  fillProfile(value);
  renderAccountView(focus && !completingProfile);
  if (focus && completingProfile) byId('account-title').focus();
  globalThis.halletMotion?.enter(byId('account'));
  if (!completingProfile) void announcements.load(value.id);
}

function resetCommunication() {
  communicationRequest?.abort();
  communicationRequest = undefined;
  communicationLoaded = false;
  byId('communication-loading').hidden = true;
  byId('communication-form').hidden = true;
  for (const id of ['communication-email', 'communication-status', 'communication-error']) byId(id).textContent = '';
}

async function loadCommunication() {
  if (!profile || communicationRequest) return;
  const controller = communicationRequest = new AbortController();
  byId('communication-loading').hidden = false;
  byId('communication-retry').hidden = true;
  byId('communication-error').textContent = '';
  byId('communication-status').textContent = 'İletişim tercihleri yükleniyor…';
  try {
    const data = await request('communication', {signal:controller.signal});
    if (controller.signal.aborted) return;
    byId('communication-email').textContent = data.email;
    byId('return-reminder-email').checked = data.returnReminderEmail;
    communicationLoaded = true;
    byId('communication-form').hidden = false;
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error.status === 401) return showGuest('Oturumunuz sona erdi. Yeniden giriş yapın.', true);
    byId('communication-error').textContent = 'İletişim tercihleri yüklenemedi.';
    byId('communication-retry').hidden = false;
  } finally {
    if (communicationRequest === controller) {
      communicationRequest = undefined;
      byId('communication-status').textContent = '';
      byId('communication-loading').hidden = true;
    }
  }
}

byId('communication-retry').addEventListener('click', () => void loadCommunication());
byId('communication-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!profile || communicationRequest || !communicationLoaded) return;
  const controller = communicationRequest = new AbortController();
  const toggle = byId('return-reminder-email');
  const save = event.currentTarget.querySelector('button[type="submit"]');
  const status = byId('communication-status');
  toggle.disabled = save.disabled = true;
  status.textContent = 'Kaydediliyor…';
  byId('communication-error').textContent = '';
  try {
    const data = await request('communication', {method:'PUT',body:{returnReminderEmail:toggle.checked},signal:controller.signal});
    if (controller.signal.aborted) return;
    status.textContent = data.returnReminderEmail ? 'Yeniden randevu hatırlatması açıldı.' : 'Yeniden randevu hatırlatması kapatıldı.';
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error.status === 401) return showGuest('Oturumunuz sona erdi. Yeniden giriş yapın.', true);
    status.textContent = '';
    byId('communication-error').textContent = 'Tercihiniz kaydedilemedi. Tekrar deneyin.';
  } finally {
    if (communicationRequest === controller) communicationRequest = undefined;
    toggle.disabled = save.disabled = false;
  }
});

async function loadSession(focus = false, fromLogin = false) {
  openingRoot.setAttribute('data-customer-started', '');
  sessionRequest?.abort();
  const requestState = sessionRequest = new AbortController();
  const active = accountView();
  const googleReturning = !profile && announceGoogleLogin;
  const showProfileLoading = !profile && !googleReturning && !returnPath && active === 'profile-panel';
  const loadingStartedAt = performance.now();
  byId('session-failure').hidden = true;
  if (!profile) {
    accountLoading.dataset.view = active;
    byId('account-loading-layout').classList.toggle('checkout-profile', Boolean(returnPath));
    accountLoading.hidden = googleReturning;
    byId('auth').hidden = !googleReturning;
    if (googleReturning) {
      delete openingRoot.dataset.customerOpening;
      byId('auth-content').hidden = false;
      loginLoading.showGoogleSession();
    } else if (!openingRoot.dataset.customerOpening) {
      openingRoot.dataset.customerOpening = requestedAuthMode() === 'register' ? 'register'
        : initialOpening === 'account' ? 'account' : 'login';
    }
    byId('main').setAttribute('aria-busy', 'true');
  }
  byId('session-status').textContent = googleReturning ? '' : showProfileLoading ? 'Profiliniz yükleniyor.' : 'Hesabınız kontrol ediliyor.';
  try {
    const { profile: value } = await request('session', {signal:requestState.signal});
    if (requestState.signal.aborted) return;
    const remainingSweep = 340 - (performance.now() - loadingStartedAt);
    if (value && showProfileLoading && remainingSweep > 0 && !document.hidden && loadingMotion.plays()) {
      await new Promise(resolve => setTimeout(resolve, remainingSweep));
      if (requestState.signal.aborted) return;
    }
    byId('session-status').textContent = '';
    if (value) {
      if (announceGoogleLogin) {
        announceGoogleLogin = false;
        globalThis.halletPanelShortcuts.notifyLogin();
      }
      if (!fromLogin || profile?.id !== value.id) showAccount(value, focus);
    }
    else showGuest(googleResult==='linked-error'?'Bağlı Google oturumu kullanılamadı. Google ile giriş yaparak randevularını açabilirsin.'
      :googleResult?'Google ile giriş tamamlanamadı. Tekrar deneyin.':'',focus);
  } catch {
    if (requestState.signal.aborted) return;
    customerMenu.setProfile(profile);
    if (!profile) byId('auth').hidden = false;
    if (googleReturning) byId('auth-content').hidden = true;
    byId('session-failure').hidden = false;
    byId('session-status').textContent = 'Hesabınıza erişilemedi.';
    if (focus) byId('session-retry').focus();
  } finally {
    if (sessionRequest === requestState) {
      sessionRequest = undefined;
      delete openingRoot.dataset.customerOpening;
      accountLoading.hidden = true;
      byId('main').removeAttribute('aria-busy');
      if (googleReturning) loginLoading.hide(byId('google-link'));
    }
  }
}

async function runForm(form, errorId, pendingLabel, submit) {
  const button = form.querySelector('button[type="submit"]');
  if (button.getAttribute('aria-disabled') === 'true') return;
  const data = new FormData(form);
  const label = button.textContent;
  const inputs = form.querySelectorAll('input:not(.phone-verification-code)');
  for (const input of inputs) input.readOnly = true;
  button.setAttribute('aria-disabled', 'true');
  button.textContent = pendingLabel;
  const error = byId(errorId);
  error.textContent = '';
  try {
    await submit(data);
  } catch (failure) {
    if (!form.closest('[hidden]')) error.textContent = failure.message;
  } finally {
    for (const input of inputs) input.readOnly = false;
    button.removeAttribute('aria-disabled');
    button.textContent = label;
  }
}

function authSubmit(mode, label, submit) {
  const form = byId(`${mode}-form`);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (authBusy || loginLoading.pending) return;
    authBusy = true;
    byId('open-login').disabled = byId('open-register').disabled = byId('edit-email').disabled = true;
    loginLoading.show(label, {fieldCount: mode === 'register' ? 1 : 2});
    try {
      await runForm(form, `${mode}-error`, label, submit);
    } finally {
      authBusy = false;
      byId('open-login').disabled = byId('open-register').disabled = byId('edit-email').disabled = false;
      const focus = authMode === mode ? form.querySelector('button[type="submit"]') : byId(`${authMode}-title`);
      loginLoading.hide(focus);
    }
  });
}

function beginResendWait(seconds = 60) {
  clearTimeout(resendTimer);
  const button = byId('resend');
  button.disabled = true;
  byId('verify-status').textContent = `Yeni kodu ${seconds} saniye sonra isteyebilirsiniz.`;
  resendTimer = setTimeout(() => {
    button.disabled = false;
    byId('verify-status').textContent = '';
  }, seconds * 1000);
}

function bookingDate(booking, options) {
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: booking.timeZone || 'Europe/Istanbul', ...options
  }).format(new Date(booking.startsAt));
}

function bookingCard(booking) {
  const row = element('li', 'booking');
  const date = element('time', 'booking-date');
  date.dateTime = booking.startsAt;
  date.append(element('strong', '', bookingDate(booking, { day: 'numeric', month: 'short', year: 'numeric' })),
    element('span', '', bookingDate(booking, { hour: '2-digit', minute: '2-digit' })));
  const details = element('div', 'booking-details');
  details.append(element('h3', '', booking.serviceName),
    element('p', 'muted', [booking.businessName, booking.branchName, booking.staffName].filter(Boolean).join(' · ')),
    element('p', 'booking-status-label', statuses[booking.status] || 'Randevu'));
  row.append(date, details);
  const path = salonPath(`/s/${booking.businessSlug}`);
  if (path) {
    const id = encodeURIComponent(booking.id);
    if (kind === 'past' && booking.canRepeat !== false && !booking.bookingMode?.phoneOnly) row.append(link('Tekrar randevu al', `${path}?repeat=${id}`));
    else row.append(link(booking.canChange || booking.canCancel ? 'Randevuyu yönet' : 'Randevuyu görüntüle', `${path}?appointment=${id}`));
  }
  return row;
}

function bookingState(title, detail, control) {
  const box = element('div', 'booking-state');
  box.insertAdjacentHTML('afterbegin', '<span class="section-icon" aria-hidden="true"><svg class="line-icon" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4m8-4v4M4 10h16"/></svg></span>');
  box.append(element('h3', '', title), element('p', 'muted', detail));
  if (control) box.append(control);
  return box;
}

async function loadBookings(more = false) {
  if (!profile || bookingRequest) return;
  const results = byId('booking-results');
  const status = byId('booking-status');
  const controller = new AbortController();
  bookingRequest = controller;
  const params = new URLSearchParams({ kind });
  const previousList = more ? results.querySelector('ul') : null;
  const moreButton = more ? results.querySelector('button') : null;
  if (moreButton) moreButton.setAttribute('aria-disabled', 'true');
  if (!more) results.replaceChildren(bookingLoading.cloneNode(true));
  status.textContent = 'Randevular yükleniyor.';
  if (more && cursor) params.set('cursor', cursor);
  try {
    const { bookings, nextCursor } = await request(`bookings?${params}`, { signal: controller.signal });
    if (controller.signal.aborted) return;
    cursor = nextCursor;
    if (!previousList && !bookings.length) {
      const upcoming = kind === 'upcoming';
      results.replaceChildren(bookingState(upcoming ? 'Yaklaşan randevunuz yok' : 'Geçmiş randevunuz yok',
        upcoming ? 'Bir salon seçerek yeni randevu oluşturabilirsiniz.' : 'Geçmiş randevularınız burada görünür.',
        upcoming ? link('Randevu sayfasına git', returnPath || '/salonlar') : null));
      status.textContent = upcoming ? 'Yaklaşan randevunuz yok.' : 'Geçmiş randevunuz yok.';
      return;
    }
    const rows = bookings.map(bookingCard);
    const list = previousList || element('ul', 'booking-list');
    list.setAttribute('role', 'list');
    list.append(...rows);
    if (moreButton && document.activeElement === moreButton) {
      const target = rows[0]?.querySelector('h3') || byId(kind);
      if (rows.length) target.tabIndex = -1;
      target.focus();
    }
    if (list !== previousList) results.replaceChildren(list);
    else results.querySelector('.booking-footer')?.remove();
    if (cursor) {
      const footer = element('div', 'booking-footer');
      footer.append(action('Daha fazla göster', () => void loadBookings(true)));
      results.append(footer);
    }
    status.textContent = `${bookings.length} randevu yüklendi.`;
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error.status === 401) {
      showGuest('Oturumunuz sona erdi. Yeniden giriş yapın.', true);
      return;
    }
    status.textContent = 'Randevular yüklenemedi.';
    const retry = action('Tekrar dene', () => {
      if (!more) byId(kind).focus();
      void loadBookings(more);
    });
    if (more && previousList) {
      const footer = results.querySelector('.booking-footer');
      const hadFocus = document.activeElement === moreButton;
      footer.replaceChildren(element('p', 'error', 'Daha fazla randevu yüklenemedi.'), retry);
      if (hadFocus) retry.focus();
    } else {
      results.replaceChildren(bookingState('Randevular yüklenemedi', 'Bağlantınızı kontrol edip yeniden deneyin.', retry));
    }
  } finally {
    if (bookingRequest === controller) bookingRequest = undefined;
  }
}

function selectKind(value) {
  bookingRequest?.abort();
  bookingRequest = undefined;
  kind = value;
  cursor = null;
  for (const option of ['upcoming', 'past']) byId(option).setAttribute('aria-pressed', String(option === kind));
  void loadBookings();
}

byId('salon-link').href = returnPath || '/salonlar';
if (googleResult) {
  query.delete('google');
  if (returnPath) query.set('return', returnPath);
  const hash = location.hash || (googleDestination === '#iletisim' ? googleDestination : '');
  history.replaceState(null, '', `${location.pathname}${query.size ? `?${query}` : ''}${hash}`);
}
byId('google-link').addEventListener('click', async event => {
  if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  if(authBusy || loginLoading.pending)return;
  const link=event.currentTarget;
  const pending=loginLoading.waitForGoogle(link);
  try {
    if (returnPath || location.hash === '#iletisim') sessionStorage.setItem(returnKey, returnPath || location.hash);
    else sessionStorage.removeItem(returnKey);
  } catch { /* Oturum depolaması kapalı olabilir. */ }
  try{
    await globalThis.halletPanelShortcuts.prepareBrowser();
    if(pending())location.assign(link.href);
  }catch(error){
    if(!pending())return;
    byId('page-error').textContent=error.message;
    loginLoading.hide(link);
  }
});
byId('session-retry').addEventListener('click', () => void loadSession(true));
for (const option of ['upcoming', 'past']) {
  byId(option).addEventListener('click', () => {
    if (kind !== option) selectKind(option);
  });
}
byId('open-register').addEventListener('click', () => {
  byId('register-email').value = byId('login-email').value;
  byId('login-password').value = '';
  showAuthMode('register');
});
byId('open-login').addEventListener('click', () => {
  byId('login-email').value = byId('register-email').value;
  byId('verify-form').reset();
  showAuthMode('login');
});
byId('edit-email').addEventListener('click', () => {
  byId('verify-form').reset();
  showAuthMode('register');
});

authSubmit('login', 'Giriş yapılıyor…', async data => {
  const { profile: value } = await request('login', {
    method: 'POST', body: { email: data.get('email').trim(), password: data.get('password') }
  });
  sessionRequest?.abort();
  globalThis.halletPanelShortcuts.notifyLogin();
  showAccount(value, true);
});
authSubmit('register', 'Kod gönderiliyor…', async data => {
  const email = data.get('email').trim();
  const result = await request('register', { method: 'POST', body: { email } });
  registrationEmail = result.email || email;
  byId('verify-recipient').textContent = `Kodu ${registrationEmail} adresine gönderdik.`;
  beginResendWait(result.resendAfterSeconds);
  showAuthMode('verify', false);
});
authSubmit('verify', 'Hesap oluşturuluyor…', async data => {
  const { profile: value } = await request('verify', {
    method: 'POST', body: { email: registrationEmail, code: data.get('code'), password: data.get('password') }
  });
  sessionRequest?.abort();
  globalThis.halletPanelShortcuts.notifyLogin();
  showAccount(value, true);
});
byId('resend').addEventListener('click', async event => {
  if (authBusy || loginLoading.pending) return;
  const button = event.currentTarget;
  let focus = button;
  button.disabled = true;
  authBusy = byId('open-login').disabled = byId('edit-email').disabled = true;
  byId('verify-error').textContent = '';
  loginLoading.show('Kod yeniden gönderiliyor…');
  try {
    const result = await request('register', { method: 'POST', body: { email: registrationEmail } });
    beginResendWait(result.resendAfterSeconds);
    byId('verify-code').value = '';
    focus = byId('verify-code');
  } catch (error) {
    byId('verify-error').textContent = error.message;
    button.disabled = false;
  } finally {
    authBusy = byId('open-login').disabled = byId('edit-email').disabled = false;
    loginLoading.hide(focus);
  }
});

byId('profile-form').addEventListener('submit', event => {
  event.preventDefault();
  const current = profile;
  if (!current) return;
  byId('profile-status').textContent = '';
  void runForm(event.currentTarget, 'profile-error', 'Kaydediliyor…', async data => {
    const firstName = data.get('firstName').trim();
    const lastName = data.get('lastName').trim();
    const phone = profilePhone.value();
    if (!firstName || !lastName || !phone) throw new Error('Ad, soyad ve telefon bilgilerinizi girin.');
    if (`${firstName} ${lastName}`.length > 160) throw new Error('Ad ve soyad en fazla 160 karakter olabilir.');
    const body = { firstName, lastName, phone };
    verificationPhone = phone;
    try {
      const { verificationEnabled } = await halletPhoneVerification.settings();
      if (profile !== current) return;
      if (verificationEnabled === true || !profileVerification.element.hidden) {
        const verification = await profileVerification.ensure({phone});
        if (profile !== current || !verification) return;
        Object.assign(body, verification);
      }
      const { profile: value } = await request('profile', { method: 'PUT', body });
      if (profile !== current) return;
      fillProfile(value);
      if (resumeBooking(value)) return;
      byId('profile-status').textContent = 'Profiliniz güncellendi.';
    } catch (error) {
      if (profile !== current) return;
      if (halletPhoneVerification.requiresVerification(error)) {
        profileVerification.reset();
        if (!await profileVerification.ensure({phone})) return;
      }
      if (profile === current && error.status === 401) showGuest('Oturumunuz sona erdi. Yeniden giriş yapın.', true);
      else throw error;
    }
  });
});

window.addEventListener('hashchange', () => {
  if (!accountLoading.hidden) accountLoading.dataset.view = accountView();
  renderAccountView(true, true);
});
window.addEventListener('pageshow', event => {
  if (event.persisted) void loadSession();
});
globalThis.halletPanelShortcuts.onLogin(() => { if (!authBusy) void loadSession(false,true); });

void loadSession();
