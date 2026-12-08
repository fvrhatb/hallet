'use strict';

globalThis.mountCustomerMenu = (navigation, {bookings, login, logout, panelOnly=false,showPanelLinks=true,loadingMotion}) => {
  const icons = {
    bookings: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4m8-4v4M4 10h16m-11 5 2 2 4-4"/>',
    login: '<path d="M13 5h5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5M3 12h11m-4-4 4 4-4 4"/>',
    profile: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20v-1a7 7 0 0 1 14 0v1"/>',
    motion: '<path d="M3 12h3l3-6 4 12 3-6h5"/>',
    logout: '<path d="M11 5H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h5m-1-7h11m-4-4 4 4-4 4"/>'
  };
  const icon = name => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[name]+'</svg>';
  navigation.innerHTML = `<button type="button" class="customer-menu-trigger" aria-label="Profil menüsü" aria-expanded="false" aria-controls="customer-menu-panel" disabled>
    <img src="/booking/customer-avatar.jpg" alt="" width="44" height="44">
    <span class="customer-menu-chevron" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg></span>
  </button>
  <div class="customer-menu-panel" id="customer-menu-panel" hidden>
    <div class="customer-menu-items"></div>
    <p class="customer-menu-error" role="alert"></p>
  </div>`;
  const trigger = navigation.querySelector('button');
  const portrait = trigger.querySelector('img');
  const panel = navigation.querySelector('.customer-menu-panel');
  const items = navigation.querySelector('.customer-menu-items');
  const status = navigation.querySelector('.customer-menu-error');
  let portraitRequest;
  let signedIn = false, profileKey, signingOut = false;
  const shortcuts = showPanelLinks?globalThis.halletPanelShortcuts.createSection({identifyAccount:true,
    includeLinkedPanels:()=>signedIn || panelOnly,onAccess:(available,session)=>{
    if (!panelOnly) return;
    if (!available && !panel.hidden) toggle(false);
    navigation.hidden = !available;
    navigation.parentElement.querySelector('.header-login').hidden = available;
    portraitRequest?.abort();
    halletProfileAvatar.set(portrait);
    if (available) void readLandingAvatar(session);
  }}):null;
  if (panelOnly) trigger.disabled = false;

  async function readLandingAvatar(session) {
    const controller = portraitRequest = new AbortController();
    const options = {cache:'no-store',redirect:'error',signal:controller.signal};
    async function read(path,headers) {
      const response = await fetch('/api/v1/'+path,{...options,headers});
      return response.ok ? response.json() : null;
    }
    try {
      const account = session?.token
        ? await read('staff/account',{Authorization:'Bearer '+session.token})
        : (await read('customer/session'))?.profile;
      const avatar = account?.avatar ?? (!session && !account ? (await read('platform/session'))?.operator?.avatar : null);
      if (!controller.signal.aborted) halletProfileAvatar.set(portrait,avatar);
    } catch { /* The shared portrait is available while profile data is unavailable. */ }
  }

  function toggle(open, restoreFocus = false) {
    panel.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      globalThis.halletMotion?.enter(panel, 'menu');
      void shortcuts?.refresh({restart:true});
      items.querySelector('a, button')?.focus();
    } else if (restoreFocus) trigger.focus();
  }

  function addItem(text, glyph, action, danger = false) {
    const isLink = typeof action === 'string';
    const item = document.createElement(isLink ? 'a' : 'button');
    item.className = 'customer-menu-item' + (danger ? ' customer-menu-danger' : '');
    item.innerHTML = icon(glyph);
    item.append(text);
    if (isLink) item.href = action;
    else item.type = 'button';
    item.addEventListener('click', isLink ? () => toggle(false, true) : action);
    items.append(item);
    return item;
  }

  function render() {
    items.replaceChildren();
    status.textContent = '';
    if (panelOnly) {
      if(shortcuts)items.append(shortcuts.section);
    } else if (signedIn) {
      addItem('Profilim', 'profile', '/hesabim#profilim');
      if(shortcuts)items.append(shortcuts.section);
      addItem('Çıkış yap', 'logout', async event => {
        if (signingOut) return;
        const button = event.currentTarget;
        signingOut = true;
        button.setAttribute('aria-disabled', 'true');
        status.textContent = '';
        try {
          await logout();
          setProfile(null);
        } catch (error) {
          status.textContent = error.message || 'Çıkış yapılamadı. Tekrar deneyin.';
        } finally {
          signingOut = false;
          button.removeAttribute('aria-disabled');
        }
      }, true);
    } else {
      addItem('Randevularım', 'bookings', typeof bookings === 'string' ? bookings : () => {
        toggle(false, true);
        bookings();
      });
      addItem('Giriş Yap', 'login', login);
      if(shortcuts)items.append(shortcuts.section);
    }
    if (loadingMotion) {
      const state = document.createElement('span');
      state.className = 'customer-menu-motion-state';
      state.setAttribute('aria-hidden','true');
      const button = addItem('Hareketli yükleme','motion',() => {
        loadingMotion.setEnabled(!loadingMotion.isEnabled());
        syncMotion();
      });
      button.classList.add('customer-menu-motion');
      button.append(state);
      function syncMotion() {
        const enabled=loadingMotion.isEnabled();
        button.setAttribute('aria-pressed',String(enabled));
        state.textContent=enabled?'Açık':'Kapalı';
      }
      syncMotion();
    }
  }

  function setProfile(profile) {
    trigger.disabled = false;
    halletProfileAvatar.set(portrait, profile?.avatar);
    const identity=profile?.id ?? profile?.email;
    if(signedIn===Boolean(profile) && identity===profileKey)return;
    signedIn=Boolean(profile);
    profileKey=identity;
    if (!panel.hidden) toggle(false, navigation.contains(document.activeElement));
    shortcuts?.clear();
    render();
    void shortcuts?.refresh();
  }

  trigger.addEventListener('click', () => toggle(panel.hidden, true));
  navigation.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) {
      event.preventDefault();
      toggle(false, true);
    }
  });
  navigation.addEventListener('focusout', event => {
    if (event.relatedTarget && !navigation.contains(event.relatedTarget)) toggle(false);
  });
  document.addEventListener('pointerdown', event => {
    if (!panel.hidden && !navigation.contains(event.target)) toggle(false);
  });
  render();
  if(shortcuts){
    void shortcuts.refresh();
    globalThis.halletPanelShortcuts.onLogin(() => void shortcuts.refresh({restart:true}));
    window.addEventListener('pageshow', event => { if (event.persisted) void shortcuts.refresh(); });
  }
  return {setProfile};
};

for (const menu of document.querySelectorAll('[data-landing-panel-menu]')) {
  globalThis.mountCustomerMenu(menu,{panelOnly:true});
}
