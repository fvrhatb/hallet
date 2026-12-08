'use strict';

const byId = id => document.getElementById(id);
const loginLoading = halletLoginLoading.mount(byId('login-form'));
const apiBase = '/api/v1/staff/';
const appSlug = /^\/panel\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/.exec(location.pathname)?.[1] || '';
const storageKey = 'hallet.staff.session';
const defaultZone = 'Europe/Istanbul';
const weekdays = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const statuses = {
  pending: 'Bekliyor', confirmed: 'Onaylandı', completed: 'Tamamlandı', cancelled: 'İptal edildi', no_show: 'Gelmedi'
};
const icons = {
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h.01M12 15h.01M16 15h.01"/>',
  levels: '<path d="m12 2 7 4v8c0 3-3 6-7 8-4-2-7-5-7-8V6l7-4zM9 12l2 2 4-4"/>',
  telegram: '<path d="m21 3-6 18-4-8-8-4 18-6Zm0 0L11 13"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  back: '<path d="m14 6-6 6 6 6"/>',
  next: '<path d="m10 6 6 6-6 6"/>'
};
const viewHashes={agenda:'#ajanda',levels:'#seviyem',telegram:'#telegram'};

const state = {
  session: readSession(),
  branches: [],
  branchIndex: 0,
  overviewLoaded: false,
  overviewRequest: null,
  agendaRequest: null,
  weekOffset: 0
};

function readSession() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(storageKey));
    if (typeof stored?.token === 'string' && typeof stored.slug === 'string' && (!appSlug || appSlug === stored.slug)) {
      return stored;
    }
  } catch { /* The panel can keep a session in memory. */ }
  return null;
}

function storeSession(session) {
  state.session = session;
  try {
    if (session) sessionStorage.setItem(storageKey, JSON.stringify(session));
    else sessionStorage.removeItem(storageKey);
  } catch { /* Session storage can be unavailable. */ }
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function setIcon(node, name) {
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = `<svg viewBox="0 0 24 24" class="icon" focusable="false">${icons[name]}</svg>`;
}

function action(text, className, handler) {
  const button = element('button', `button ${className}`, text);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

async function request(path, { method = 'GET', body, signal, session = state.session } = {}) {
  const headers = { Accept: 'application/json' };
  if (session) headers.Authorization = `Bearer ${session.token}`;
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(`${apiBase}${path}`, {
      method, headers, body: body ? JSON.stringify(body) : undefined, signal, cache: 'no-store'
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Bağlantı kurulamadı. Tekrar deneyin.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    if (response.status === 401 && session && state.session === session) {
      signOut('Oturumunuz sona erdi. Yeniden giriş yapın.');
    }
    const message = response.status < 500 && result?.error;
    throw new Error(typeof message === 'string' ? message : 'İşlem tamamlanamadı. Tekrar deneyin.');
  }
  return result;
}

function showState(target, title, detail, retry) {
  const card = element('div', 'state');
  card.append(element('h3', '', title));
  if (detail) card.append(element('p', '', detail));
  if (retry) card.append(action('Tekrar dene', 'secondary', retry));
  target.replaceChildren(card);
}

function showAgendaLoading() {
  const body = byId('agenda-body');
  if (body.hasAttribute('aria-busy')) return;
  body.setAttribute('aria-busy', 'true');
  body.replaceChildren(byId('agenda-loading-template').content.cloneNode(true));
  byId('agenda-status').textContent = 'Ajanda yükleniyor.';
}

async function signIn(event) {
  event.preventDefault();
  const submit = byId('login-submit');
  if (submit.disabled || loginLoading.pending) return;
  submit.disabled = true;
  byId('login-message').textContent = '';
  loginLoading.show();
  const slug = appSlug || byId('slug').value.trim();
  try {
    await globalThis.halletPanelShortcuts.prepareBrowser();
    const result = await request('login', {
      method: 'POST', session: null,
      body: { slug, panel:'staff', email: byId('email').value.trim(), password: byId('password').value }
    });
    acceptLogin(result, slug);
  } catch (error) {
    byId('login-message').textContent = error.message;
  } finally {
    submit.disabled = false;
    loginLoading.hide(submit);
  }
}

function acceptLogin(result, slug, announce = true) {
  if (result.role !== 'staff' || typeof result.accessToken !== 'string') {
    throw new Error('Bu panele personel hesabınızla giriş yapın.');
  }
  const canonical=result.slug || slug;
  if(!appSlug)byId('slug').value=canonical;
  if(state.session?.token!==result.accessToken){
    announcements.clear();
    levels.clear();
    telegram.clear();
  }
  storeSession({token:result.accessToken,slug:canonical});
  byId('password').value = '';
  if (announce) globalThis.halletPanelShortcuts.notifyLogin();
  openWorkspace(announce);
}

function showStaffLogin(focus = false) {
  const login = byId('login');
  const opening = login.hidden;
  byId('staff-session-loading').hidden = true;
  login.hidden = false;
  if (focus) byId('login-title').focus();
  if (opening) globalThis.halletMotion?.enter(login);
}

function signOut(message = '') {
  storeSession(null);
  state.overviewRequest?.abort();
  state.agendaRequest?.abort();
  announcements.clear();
  levels.clear();
  telegram.clear();
  state.branches = [];
  state.overviewLoaded = false;
  state.branchIndex = 0;
  state.weekOffset = 0;
  account.hide();
  for (const id of ['business-name', 'staff-name', 'agenda-branch-field', 'workspace']) {
    byId(id).hidden = true;
  }
  for (const id of ['business-name', 'staff-name', 'week-label', 'agenda-body', 'agenda-status']) {
    byId(id).replaceChildren();
  }
  byId('agenda-body').removeAttribute('aria-busy');
  byId('login-message').textContent = message;
  showStaffLogin(true);
}

function openWorkspace(focus = false) {
  const opening = byId('workspace').hidden;
  byId('staff-session-loading').hidden = true;
  byId('login').hidden = true;
  byId('workspace').hidden = false;
  const session = state.session;
  void account.show().then(identity => {
    if (identity?.primaryEmail && state.session?.token === session?.token) {
      void announcements.load([session.slug, identity.primaryEmail]);
    }
  });
  if (focus) byId('workspace-title').focus();
  if (opening) globalThis.halletMotion?.enter(byId('workspace-title').closest('.intro'));
  showStaffView();
  loadOverview();
}

function currentStaffView() {
  return Object.keys(viewHashes).find(name => viewHashes[name] === location.hash) ?? 'agenda';
}

function showStaffView(focus = false) {
  if (!state.session || byId('workspace').hidden) return;
  if (location.hash === '#duyurular') history.replaceState(history.state, '', viewHashes.agenda);
  const view = currentStaffView();
  for(const name of Object.keys(viewHashes))byId(name).hidden=name!==view;
  for (const button of document.querySelectorAll('[data-staff-view]')) {
    if (button.dataset.staffView === view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if(view==='levels')void levels.load();
  else levels.clear();
  if(view==='telegram')void telegram.load();
  else telegram.clear();
  if (focus) {
    byId(view + '-title').focus({preventScroll: true});
    globalThis.halletMotion?.enter(byId(view), 'panel');
  }
}

function setText(id, content) {
  const node = byId(id);
  node.textContent = content || '';
  node.hidden = !content;
}

function option(text, index) {
  const entry = element('option', '', text);
  entry.value = String(index);
  return entry;
}

async function loadOverview() {
  state.overviewRequest?.abort();
  const controller = new AbortController();
  state.overviewRequest = controller;
  showAgendaLoading();
  try {
    const { businessName, assignments } = await request('schedule', { signal: controller.signal });
    if (controller.signal.aborted) return;
    state.overviewLoaded = true;
    state.branches = [...new Map(assignments.map(entry => [String(entry.branchId), entry])).values()];
    setText('business-name', businessName);
    const staffNames = [...new Set(assignments.map(entry => entry.staffName).filter(Boolean))];
    setText('staff-name', staffNames.length === 1 ? staffNames[0] : '');
    account.setFallback(staffNames[0]);
    byId('agenda-branch').replaceChildren(...state.branches.map((entry, index) => option(entry.branchName, index)));
    byId('agenda-branch-field').hidden = state.branches.length < 2;
    loadAgenda();
  } catch {
    if (controller.signal.aborted) return;
    byId('agenda-status').textContent = 'Görev yerleri yüklenemedi.';
    showState(byId('agenda-body'), 'Görev yerleri yüklenemedi', 'Bağlantınızı kontrol edip yeniden deneyin.', loadOverview);
    byId('agenda-body').removeAttribute('aria-busy');
  }
}

function localDates(timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
}

function dateKey(instant, formatter) {
  const parts = formatter.formatToParts(instant);
  const { year, month, day } = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${year}-${month}-${day}`;
}

function offsetDate(date, days) {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

function startOfDate(date, formatter) {
  const midnight = Date.parse(`${date}T00:00:00Z`) / 60000;
  let earlier = midnight - 1440;
  let later = midnight + 1440;
  // Search for the first minute of the local date, including dates that start after a clock change.
  while (later - earlier > 1) {
    const minute = Math.floor((earlier + later) / 2);
    if (dateKey(minute * 60000, formatter) < date) earlier = minute;
    else later = minute;
  }
  return new Date(later * 60000).toISOString();
}

function dateLabel(date, options) {
  return new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', ...options }).format(new Date(`${date}T00:00:00Z`));
}

function weekIn(formatter) {
  const today = dateKey(Date.now(), formatter);
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const first = offsetDate(today, state.weekOffset * 7 - weekday);
  return { first, last: offsetDate(first, 6), end: offsetDate(first, 7) };
}

async function loadAgenda({ motion } = {}) {
  if (!state.session) return;
  state.agendaRequest?.abort();
  const controller = new AbortController();
  state.agendaRequest = controller;
  const branch = state.branches[state.branchIndex];
  const timeZone = branch?.timeZone || defaultZone;
  const dates = localDates(timeZone);
  const { first, last, end } = weekIn(dates);
  const labelOptions = { day: 'numeric', month: 'long' };
  byId('week-label').textContent = `${dateLabel(first, labelOptions)} – ${dateLabel(last, { ...labelOptions, year: 'numeric' })}`;
  const body = byId('agenda-body');
  const status = byId('agenda-status');
  const parameters = new URLSearchParams({ from: startOfDate(first, dates), to: startOfDate(end, dates) });
  showAgendaLoading();
  try {
    const { appointments } = await request(`agenda?${parameters}`, { signal: controller.signal });
    if (controller.signal.aborted) return;
    const rows = branch ? appointments.filter(entry => String(entry.branchId) === String(branch.branchId)) : appointments;
    status.textContent = rows.length ? `${byId('week-label').textContent}. Ajanda yüklendi.` : 'Bu hafta randevunuz yok.';
    if (!rows.length) {
      showState(body, 'Bu hafta randevunuz yok', 'Diğer haftaları tarih oklarıyla görüntüleyebilirsiniz.');
    } else {
      renderAgenda(body, rows, timeZone, dates);
    }
    if (motion) globalThis.halletMotion?.enter(body, motion);
  } catch {
    if (controller.signal.aborted) return;
    status.textContent = 'Ajanda yüklenemedi.';
    showState(body, 'Ajanda yüklenemedi', 'Bağlantınızı kontrol edip yeniden deneyin.', loadAgenda);
  } finally {
    if (!controller.signal.aborted) body.removeAttribute('aria-busy');
  }
}

function renderAgenda(target, rows, timeZone, dates) {
  const time = new Intl.DateTimeFormat('tr-TR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const groups = new Map();
  for (const row of rows) {
    const date = dateKey(new Date(row.startsAt), dates);
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(row);
  }
  const days = [...groups].map(([date, appointments]) => {
    const day = element('section', 'day');
    const heading = element('h3');
    heading.append(element('span', 'day-date', dateLabel(date, { day: 'numeric', month: 'long' })),
      element('span', '', dateLabel(date, { weekday: 'long' })));
    const list = element('ul', 'appointments');
    list.append(...appointments.map(row => appointment(row, time)));
    day.append(heading, list);
    return day;
  });
  target.replaceChildren(...days);
}

function appointment(row, time) {
  const item = element('li', 'appointment');
  const range = element('div', 'appointment-time');
  const start = element('time', '', time.format(new Date(row.startsAt)));
  const end = element('time', '', time.format(new Date(row.endsAt)));
  const endLabel = element('small');
  start.dateTime = row.startsAt;
  end.dateTime = row.endsAt;
  endLabel.append(end);
  range.append(start, endLabel);
  const title = element('div', 'appointment-title');
  title.append(element('strong', '', row.customerName || 'Müşteri'), element('small', '', row.serviceName));
  item.append(range, title);
  if (row.phone && /^\+[1-9]\d{7,14}$/.test(row.phone)) {
    const formatted = row.phone.replace(/^\+90(\d{3})(\d{3})(\d{2})(\d{2})$/, '+90 $1 $2 $3 $4');
    const link = element('a', 'appointment-phone', formatted);
    link.href = `tel:${row.phone}`;
    item.append(link);
  } else {
    item.append(element('span', 'appointment-phone', 'Telefon kaydı yok'));
  }
  const knownStatus = Object.hasOwn(statuses, row.status);
  item.append(element('span', knownStatus ? `badge ${row.status}` : 'badge', knownStatus ? statuses[row.status] : 'Durum bilinmiyor'));
  return item;
}

for (const node of document.querySelectorAll('[data-icon]')) setIcon(node, node.dataset.icon);
if (appSlug) {
  byId('slug').value = appSlug;
  byId('slug-field').hidden = true;
}
byId('login-form').addEventListener('submit', signIn);
byId('agenda-branch').addEventListener('change', event => {
  state.branchIndex = Number(event.target.value);
  loadAgenda({motion:'fade'});
});
for (const [id, step] of [['previous-week', -1], ['current-week', 0], ['next-week', 1]]) {
  byId(id).addEventListener('click', () => {
    const previous = state.weekOffset;
    state.weekOffset = step ? state.weekOffset + step : 0;
    if (state.overviewLoaded || byId('week-label').textContent) {
      const motion = state.weekOffset === previous ? undefined : state.weekOffset > previous ? 'forward' : 'back';
      loadAgenda({motion});
    }
  });
}
const announcements = halletAnnouncementFeed.mount({
  audience: 'staff',
  fetchPage: (query, signal) => request('announcements' + query, {signal})
});
const sessionLoading = byId('staff-session-loading');
const levels = halletStaffLevels.create({
  fetchScore: signal => request('levels', {signal}),
  loading: sessionLoading.querySelector('.staff-level-skeleton')
});
const telegram = halletTelegram.mount(byId('telegram-body'), {
  request, path: 'telegram', loading: sessionLoading.querySelector('.telegram-skeleton')
});
for (const button of document.querySelectorAll('[data-staff-view]')) {
  button.addEventListener('click', () => {
    const hash = viewHashes[button.dataset.staffView];
    if (location.hash !== hash) location.hash = hash;
  });
}
window.addEventListener('hashchange', () => showStaffView(true));
const account = mountHalletAccount({
  panel:'staff',
  loginLoading,
  readSlug:() => appSlug || byId('slug').value.trim(),
  readToken:() => state.session?.token,
  onLogin:acceptLogin,
  onLogout:signOut
});
let restoring = false, restoreAgain = false;
async function restoreStaffSession() {
  if (restoring) { restoreAgain = true; return; }
  if (byId('login-submit').disabled) return;
  restoring = true;
  const previous = state.session;
  try {
    const result = await globalThis.halletPanelShortcuts.resumePanel('staff',appSlug,previous?.token);
    if (state.session !== previous || byId('login-submit').disabled) return;
    if (result?.accessToken === previous?.token && !byId('workspace').hidden) return;
    if (result) {
      if (previous && previous.token !== result.accessToken) signOut();
      acceptLogin(result,appSlug,false);
    }
    else if (previous) signOut();
    else showStaffLogin();
  } catch {
    if (state.session !== previous) return;
    if (previous) openWorkspace();
    else showStaffLogin();
  } finally {
    restoring = false;
    if (restoreAgain) { restoreAgain = false; void restoreStaffSession(); }
  }
}
const googleReturning = halletLoginLoading.isGoogleReturn();
if (googleReturning) {
  showStaffLogin();
  loginLoading.showGoogleSession();
}
globalThis.halletPanelShortcuts.onLogin(() => void restoreStaffSession());
void account.resumeGoogle().then(resumed => {
  if (!resumed) return restoreStaffSession();
  if (!restoring && byId('workspace').hidden) showStaffLogin();
}, restoreStaffSession).finally(() => {
  if (googleReturning) loginLoading.hide(document.querySelector('#google-entry button'));
});
