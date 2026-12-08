'use strict';

(() => {
  const activeKey = 'hallet.panel.active';
  const logoutKey = 'hallet.auth.logout';
  const loginKey = 'hallet.auth.login';
  const staffKey = 'hallet.staff.session';
  const ownerKey = 'hallet.owner.';
  const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const panels = {
    admin: {label:'Yönetim paneli',prefix:'/isletme/',icon:'M12 22s7-3.4 7-10V6l-7-3-7 3v6c0 6.6 7 10 7 10Zm-3-10 2 2 4-4'},
    owner: {label:'İşletme paneli',prefix:'/isletme/',icon:'M4 21h16m-15 0V8l7-4 7 4v13M9 11h.01M15 11h.01M9 15h.01M15 15h.01m-5 6v-3h4v3'},
    staff: {label:'Personel paneli',prefix:'/panel/',icon:'M8 3v4m8-4v4M4 10h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm3 10 2 2 4-4'}
  };
  const platformPath = '/hallet-admin';
  const accountShortcuts = {
    platform: {label:'Hallet Yönetim paneli',icon:panels.admin.icon},
    customer: {label:'Müşteri paneli',icon:'M8 8a4 4 0 1 0 8 0 4 4 0 0 0-8 0ZM5 21a7 7 0 0 1 14 0'}
  };

  function storage() {
    try { return sessionStorage; } catch { return null; }
  }
  function read(key) {
    const value = storage()?.getItem(key);
    try { return JSON.parse(value); } catch { return null; }
  }
  function scopedOwners(store) {
    return Array.from({length:store.length}, (_, index) => store.key(index))
      .filter(key => key?.startsWith(ownerKey) && (key === ownerKey || slugPattern.test(key.slice(ownerKey.length))));
  }
  function forget(token) {
    if (!token) return;
    const store = storage();
    if (!store) return;
    const active = read(activeKey)?.token;
    if (active === token) store.setItem(activeKey,'null');
    if (read(staffKey)?.token === token) store.removeItem(staffKey);
    for (const key of scopedOwners(store)) {
      if (store.getItem(key) === token) store.removeItem(key);
    }
  }
  function remember(session) {
    const {token, slug} = session;
    const store = storage();
    if (!store) return;
    const value = JSON.stringify({token, slug});
    try {
      store.setItem(activeKey, value);
      if (session.panels.includes('staff')) store.setItem(staffKey, value);
      if (session.panels.includes('admin') || session.panels.includes('owner')) store.setItem(ownerKey + slug, token);
      else {
        for (const key of [ownerKey + slug,ownerKey]) if (store.getItem(key) === token) store.removeItem(key);
      }
    } catch { /* Links can still work while the browser limits storage. */ }
  }

  function readLogout() {
    try { return localStorage.getItem(logoutKey); } catch { return null; }
  }
  let lastLogout=readLogout();
  let lastLogin;
  function loginSince(time){
    const since=Math.floor(time);
    const recent=marker=>typeof marker==='string' && Number(marker.split(':',1)[0])>=since;
    if(recent(lastLogin))return true;
    try{return recent(localStorage.getItem(loginKey));}catch{return false;}
  }
  const logoutChannel=typeof BroadcastChannel==='function'?new BroadcastChannel(logoutKey):null;
  const loginChannel=typeof BroadcastChannel==='function'?new BroadcastChannel(loginKey):null;
  function applyLogin(marker){
    if(!marker || marker===lastLogin)return;
    lastLogin=marker;
    window.dispatchEvent(new Event(loginKey));
  }
  function notifyLogin(){
    const marker=Date.now()+':'+Math.random();
    lastLogin=marker;
    try { localStorage.setItem(loginKey,marker); } catch { /* The browser channel can still notify other tabs. */ }
    loginChannel?.postMessage(marker);
  }
  function clearPanelStorage(){
    const store=storage();
    if(!store)return;
    store.setItem(activeKey,'null');
    store.removeItem(staffKey);
    for(const key of scopedOwners(store))store.removeItem(key);
  }
  function applyLogout(marker,reload){
    if(!marker || marker===lastLogout)return;
    lastLogout=marker;
    try { clearPanelStorage(); } catch { /* The server already closed the session. */ }
    window.dispatchEvent(new Event(logoutKey));
    if(reload)location.reload();
  }
  function logoutNotice(){
    const marker=Date.now()+':'+Math.random();
    applyLogout(marker,false);
    try { localStorage.setItem(logoutKey,marker); } catch { /* Try the browser channel as well. */ }
    logoutChannel?.postMessage(marker);
  }
  function authRequest(url,input={},token){
    return fetch(url,{method:'POST',cache:'no-store',redirect:'error',credentials:'same-origin',
      headers:{'Content-Type':'application/json',Accept:'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(input)});
  }
  async function resumePanel(panel,slug,token){
    const response=await authRequest('/api/v1/staff/resume',{panel,...(slug?{slug}:{})},token);
    if(!response.ok)throw new Error('Panel oturumu kontrol edilemedi.');
    return (await response.json()).session;
  }
  function withAuthLock(work){
    return navigator.locks? navigator.locks.request('hallet-browser-auth',work):work();
  }
  function prepareBrowser(){
    return withAuthLock(async()=>{
      const url='/api/v1/browser/session';
      let response=await authRequest(url);
      if(response.status===401)response=await authRequest(url);
      if(!response.ok)throw new Error('Tarayıcı oturumu hazırlanamadı. Yeniden deneyin.');
    });
  }
  function logout(){
    return withAuthLock(async()=>{
      const response=await authRequest('/api/v1/customer/logout');
      if(!response.ok)throw new Error('Çıkış yapılamadı. Yeniden deneyin.');
      logoutNotice();
    });
  }
  function openLinkedPanel(event){
    if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    const target=event.currentTarget.href;
    void prepareBrowser().catch(()=>{}).then(()=>location.assign(target));
  }
  logoutChannel?.addEventListener('message',event=>{
    if(typeof event.data==='string')applyLogout(event.data,true);
  });
  window.addEventListener('storage',event=>{
    if(event.key===logoutKey)applyLogout(event.newValue,true);
    if(event.key===loginKey)applyLogin(event.newValue);
  });
  loginChannel?.addEventListener('message',event=>{if(typeof event.data==='string')applyLogin(event.data);});
  window.addEventListener('pageshow',event=>{if(event.persisted)applyLogout(readLogout(),true);});

  function candidates() {
    const store = storage();
    if (!store) return [];
    const saved = [read(staffKey)];
    for (const key of scopedOwners(store)) {
      saved.push({token:store.getItem(key),slug:key.slice(ownerKey.length)});
    }
    const unique = new Map();
    for (const item of saved) {
      if (typeof item?.token === 'string' && item.token && !unique.has(item.token)) unique.set(item.token,item);
    }
    return [...unique.values()];
  }
  async function load(candidate,signal) {
    if (!candidate?.token) return null;
    const response = await fetch('/api/v1/staff/panels',{cache:'no-store',redirect:'error',signal,
      headers:{Accept:'application/json',Authorization:'Bearer '+candidate.token}});
    if (response.status === 401) {
      if (!signal.aborted) forget(candidate.token);
      return null;
    }
    if (!response.ok) throw new Error('Paneller yüklenemedi.');
    return normalize(await response.json(),candidate);
  }
  function normalize(data,candidate={}) {
    if (typeof data?.slug !== 'string' || data.slug.length > 100 || !slugPattern.test(data.slug) ||
        (candidate.slug && candidate.slug !== data.slug) || !Array.isArray(data.panels)) return null;
    const allowed = [...new Set(data.panels.filter(key => Object.hasOwn(panels,key)))];
    return allowed.length ? {slug:data.slug,businessName:data.businessName,email:data.email,panels:allowed,token:candidate.token} : null;
  }
  async function linkedPanels(signal) {
    const response=await fetch('/api/v1/customer/panels',{cache:'no-store',redirect:'error',credentials:'same-origin',signal});
    if(!response.ok)throw new Error('Bağlı paneller yüklenemedi.');
    const {businesses}=await response.json();
    if(!Array.isArray(businesses))return [];
    return businesses.map(item=>normalize(item)).filter(Boolean);
  }
  async function loadPlatformShortcuts(signal,platformOperator) {
    const page = location.pathname.replace(/\/$/,'');
    if (!platformOperator && page === platformPath) return [];
    const endpoint = platformOperator ? '/api/v1/platform/panels' : '/api/v1/platform/access';
    const response = await fetch(endpoint,{cache:'no-store',redirect:'error',credentials:'same-origin',signal,
      headers:{Accept:'application/json'}});
    if (!response.ok) return [];
    const data = await response.json();
    if (!platformOperator) return data?.available === true ? [{key:'platform',target:platformPath}] : [];

    const shortcuts = new Map();
    if (data?.customer === true) {
      const target = '/hesabim#randevularim';
      shortcuts.set(target,{key:'customer',target});
    }
    for (const item of Array.isArray(data?.businesses) ? data.businesses : []) {
      const business = normalize(item);
      if (!business) continue;
      for (const key of business.panels) {
        const target = panels[key].prefix + business.slug;
        if (!shortcuts.has(target)) shortcuts.set(target,{key,target,businessName:business.businessName});
      }
    }
    return [...shortcuts.values()];
  }
  function hasPanelToken(token,panel) {
    const store = storage();
    if (!store) return true;
    return panel === 'staff' ? read(staffKey)?.token === token
      : store.getItem(ownerKey + (location.pathname.split('/')[2] || '')) === token;
  }
  async function discover(signal) {
    if ((storage()?.getItem(activeKey) ?? null) !== null) return load(read(activeKey),signal);
    for (const candidate of candidates()) {
      const session = await load(candidate,signal);
      if (session || signal.aborted) return session;
    }
    return null;
  }

  function icon(path, className) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('class',className);
    const line = document.createElementNS(svg.namespaceURI,'path');
    line.setAttribute('d',path);
    svg.append(line);
    return svg;
  }
  function createSection({getSession,includeLinkedPanels,onAccess,identifyAccount=false,platformOperator=false}={}) {
    const section = document.createElement('div');
    section.className = 'panel-shortcuts';
    section.hidden = true;
    section.setAttribute('role','group');
    let controller, signature, session, linked=[], platform=[];

    function render() {
      const covered=new Set(linked.flatMap(item=>item.panels.map(key=>panels[key].prefix+item.slug)));
      const local=session?.panels.filter(key=>!covered.has(panels[key].prefix+session.slug)) ?? [];
      const next=JSON.stringify([session?.slug,session?.businessName,session?.email,local,linked,platform]);
      if(signature===next)return;
      signature=next;
      const available=Boolean(local.length || linked.length || platform.length);
      section.hidden=!available;
      section.setAttribute('aria-label',identifyAccount && local.length && !linked.length && !platform.length?'Panel oturumu':'Paneller');
      section.replaceChildren();
      if(linked.length)appendGroup(linked,'Bağlı hesabın panelleri',null,true);
      if(local.length)appendGroup([{...session,panels:local}],identifyAccount?'Panel oturumu':'Paneller',identifyAccount?session.email:null);
      for (const shortcut of platform) appendLink(shortcut);
      onAccess?.(available,session);
    }

    function appendGroup(businesses,title,identityText,linked=false) {
      const caption = document.createElement('p');
      caption.className = 'panel-shortcuts-heading';
      caption.textContent = title;
      section.append(caption);
      if (identityText) {
        const identity = document.createElement('p');
        identity.className = 'panel-shortcuts-identity';
        identity.textContent = identityText;
        section.append(identity);
      }
      const page = location.pathname.replace(/\/$/,'');
      for (const business of businesses) for(const key of business.panels) {
        const panel = panels[key];
        const path = panel.prefix + business.slug;
        const target = linked
          ? '/api/v1/customer/panel-entry?' + new URLSearchParams({slug:business.slug,panel:key==='staff'?'staff':'owner'})
          : path;
        appendLink({key,target,businessName:business.businessName,linked,current:page === path || page === panel.prefix.slice(0,-1)});
      }
    }
    function appendLink({key,target,businessName,linked=false,current=false}) {
      const panel = panels[key] ?? accountShortcuts[key];
      const link = document.createElement('a');
      link.className = 'panel-shortcut';
      link.href = target;
      if (linked) link.addEventListener('click',openLinkedPanel);
      if (current) link.setAttribute('aria-current','page');
      const badge = document.createElement('span');
      badge.className = 'panel-shortcut-icon panel-shortcut-' + key;
      badge.append(icon(panel.icon,'panel-shortcut-glyph'));
      const text = document.createElement('span');
      text.className = 'panel-shortcut-text';
      text.textContent = panel.label;
      if (businessName) {
        const name = document.createElement('small');
        name.textContent = businessName;
        text.append(name);
      }
      link.append(badge,text,icon('m9 6 6 6-6 6','panel-shortcut-next'));
      section.append(link);
    }
    async function refresh({restart=false}={}) {
      if (controller && !restart) return;
      controller?.abort();
      const request = controller = new AbortController();
      try {
        if (platformOperator === true) {
          const shortcuts = await loadPlatformShortcuts(request.signal,true).catch(()=>[]);
          if (request.signal.aborted) return;
          platform = shortcuts;
          render();
          return;
        }
        const candidate = getSession?.();
        const [active,connected,platformAccess]=await Promise.allSettled([
          getSession ? load(candidate,request.signal) : discover(request.signal),
          includeLinkedPanels?.() ? linkedPanels(request.signal) : [],
          loadPlatformShortcuts(request.signal,false)
        ]);
        if (request.signal.aborted || (getSession && getSession()?.token !== candidate?.token)) return;
        if(active.status==='fulfilled'){
          session=active.value;
          if(session)remember(session);
        }
        if(connected.status==='fulfilled')linked=connected.value;
        platform=platformAccess.status==='fulfilled'?platformAccess.value:[];
        render();
      } catch { /* Keep the verified links during a temporary connection error. */ }
      finally { if (controller === request) controller = null; }
    }
    function clear() {
      controller?.abort();
      controller = null;
      session=null;
      linked=[];
      platform=[];
      render();
    }
    window.addEventListener(logoutKey,clear);
    window.addEventListener('pagehide', () => {
      controller?.abort();
      controller = null;
    });
    return {section,refresh,clear};
  }

  globalThis.halletPanelShortcuts = {createSection,hasPanelToken,prepareBrowser,logout,resumePanel,notifyLogin,loginSince,
    onLogin:listener=>window.addEventListener(loginKey,listener)};
})();
