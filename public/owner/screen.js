'use strict';
const byId = id => document.getElementById(id);
const loginLoading = halletLoginLoading.mount(byId('login-form'));
const slug = location.pathname.split('/')[2] || '';
const ownerOpening = byId('owner-opening');
const setupLoading = byId('owner-setup-loading');
let setupHandoff = Boolean(slug && new URLSearchParams(location.search).get('kurulum') === '1');
const sessionKey = 'hallet.owner.' + slug;
const viewKey = 'hallet.owner.view.' + slug;
globalThis.halletMotion.loadingPreference();
const viewHeadings = {agenda:'agenda-title',reports:'reports-title',cash:'cash-title',team:'team-title',services:'services-title',campaigns:'campaigns-title',hours:'hours-title',shifts:'shifts-title',profile:'profile-title',telegram:'telegram-title',domains:'domains-title',membership:'membership-title',levels:'levels-title',market:'market-title',support:'support-title'};
const weekdays = ['Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi','Pazar'];
const icons = {
  calendar:'M8 3v4m8-4v4M4 10h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  team:'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-2-3.5M13 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm3-3a3 3 0 0 1 0 6',
  services:'M6 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm0 8a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm2-4 12 9m-12-4 12-9',
  campaigns:'M3 4h7.5L21 14.5 14.5 21 3 9.5V4Zm4 4h.01',
  clock:'M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  profile:'M4 21V8l8-5 8 5v13H4Zm5-10h1m4 0h1m-6 4h1m4 0h1m-5 6v-3h4v3',
  telegram:'m21 3-6 18-4-8-8-4 18-6Zm0 0L11 13',
  medal:'M8 3h8l-1.8 6m-4.4 0L8 3m10 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-8 0 1.5 1.5L14 14',
  chart:'M4 4v16h16M8 16v-4m5 4V8m5 8V5',
  support:'M4 13v-1a8 8 0 0 1 16 0v3a5 5 0 0 1-5 5h-2M4 12h2a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2v-1a2 2 0 0 1 1-2Zm16 0h-2a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h1a2 2 0 0 0 2-2v-1a2 2 0 0 0-1-2Z',
  wallet:'M20 8H6a2 2 0 1 1 0-4h11m3 4v3m-2 5h2v4H6a2 2 0 0 1-2-2V6m12 5h5v5h-5a2.5 2.5 0 1 1 0-5Z',
  market:'M4 8h16l1 13H3L4 8Zm4 2V7a4 4 0 0 1 8 0v3',
  globe:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18m-9-9a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z',
  back:'m15 18-6-6 6-6',next:'m9 18 6-6-6-6',down:'m6 9 6 6 6-6',plus:'M12 5v14M5 12h14',close:'m6 6 12 12M18 6 6 18'
};
for (const item of document.querySelectorAll('[data-icon]')) {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  const path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.classList.add('icon');
  path.setAttribute('d',icons[item.dataset.icon]);
  svg.append(path);item.append(svg);
  item.setAttribute('aria-hidden','true');
}
if(slug){byId('slug').value=slug;byId('slug-field').hidden=true;byId('slug').disabled=true;}
let token, overview, ownerIdentity, activeView=readOwnerView(), agendaMode='week', agendaDate='', agendaRequest;
let agendaOutcome='all';
const agendaOutcomeButtons=[...document.querySelectorAll('[data-outcome]')];
let editorSave, editorOnSaved, editorSetupStep, requestNumber=0, saving=false;
let membershipRequest,reportRequest,teamPortraitsRequest;
let viewLoadNumber=0, pendingOwnerView, ownerSetupStep;
const seenMembershipBadges=new Map();
try{token=sessionStorage.getItem(sessionKey);}catch{}
function ownerShortcutView() { return halletPanelLoading.ownerShortcut(); }
function readOwnerView() {
  if (location.hash === '#duyurular') {
    history.replaceState(history.state, '', location.pathname + location.search);
    return 'agenda';
  }
  return halletPanelLoading.ownerView(viewKey);
}
function el(tag, value, className) {
  const node=document.createElement(tag);
  if(value!==undefined)node.textContent=value;
  if(className)node.className=className;
  return node;
}
function action(text, callback, className='secondary') {
  const button=el('button',text,'button '+className);
  button.type='button';button.onclick=callback;
  return button;
}
function field(text, control) {
  const label=el('label',undefined,'field');
  label.append(el('span',text),control);
  return label;
}
function control(name,value='',type='text') {
  const input=el('input');input.name=name;input.type=type;input.value=value;return input;
}
function checkbox(name,checked) {
  const input=control(name,'','checkbox');input.checked=checked;return input;
}
function option(value,label) {
  const item=el('option',label);item.value=value;return item;
}
function saveSession(value) {
  token=value;
  try{if(value)sessionStorage.setItem(sessionKey,value);else sessionStorage.removeItem(sessionKey);}catch{}
}
async function api(path,{method='GET',body,auth=true,key,signal,binary=false}={}) {
  const requestToken=token;
  const headers={Accept:binary?'image/png':'application/json'};
  const image=body instanceof Blob;
  if(body!==undefined)headers['Content-Type']=image?body.type:'application/json';
  if(auth && requestToken)headers.Authorization='Bearer '+requestToken;
  if(key)headers['Idempotency-Key']=key;
  let response;
  try{
    response=await fetch('/api/v1/'+path,{method,headers,signal,body:image||body===undefined?body:JSON.stringify(body),cache:'no-store',redirect:'error'});
  }catch{throw new Error('Sunucuya ulaşılamadı. Yeniden deneyin.');}
  if(binary && response.ok)return response.blob();
  const data=await response.json().catch(()=>({}));
  if(!response.ok){
    if(auth && token===requestToken && (response.status===401 || (response.status===403 && path==='owner/overview')))signOut(data.error);
    throw Object.assign(new Error(data.error || 'İşlem tamamlanamadı.'),{status:response.status,code:data.code,priceQuote:data.priceQuote});
  }
  return data;
}
function signOut(message='') {
  const showLogin=byId('login').hidden;
  viewLoadNumber++;pendingOwnerView=undefined;ownerSetupStep=undefined;clearOwnerLoading();
  saveSession(null);requestNumber++;overview=null;ownerIdentity=null;
  agendaRequest?.abort();
  membershipRequest?.abort();
  reportRequest?.abort();
  teamPortraitsRequest?.abort();
  announcements.clear();
  support.clear();
  levels.clear();
  market.clear();
  domains.clear();
  campaigns.clear();
  telegram.clear();
  cash.clear();
  clearServiceCards({resetFilters:true});
  ownerOnboarding.clear();
  agendaMoveMessage('');
  ownerMenuDialog.close();
  ownerMenuTrigger.disabled=true;
  byId('workspace').hidden=true;byId('login').hidden=false;
  account.hide();
  for(const id of ['agenda-body','agenda-result','team-body','services-body','hours-list','shift-body','profile-body','membership-body','report-body','cash-body','editor-inputs','overview-state'])byId(id).replaceChildren();
  byId('report-date').value='';byId('report-branch').replaceChildren();
  if(byId('editor').open)byId('editor').close();
  byId('login-message').textContent=message;
  byId('email').focus();
  if(showLogin)globalThis.halletMotion?.enter(byId('login'));
}
function showState(target, text, retry) {
  const state=el('div',undefined,'notice state');
  const message=el('p',text);message.setAttribute('role',retry?'alert':'status');state.append(message);
  if(retry)state.append(action('Yeniden dene',retry));
  target.replaceChildren(state);
}
function showOwnerLoading(view) {
  const {skeleton,title}=halletPanelLoading.ownerSkeleton(view);
  const state=byId('overview-state');
  state.setAttribute('aria-busy','true');
  state.replaceChildren(skeleton);
  byId('owner-loading-status').textContent=title+' yükleniyor.';
}
function clearOwnerLoading() {
  ownerOpening.remove();
  const state=byId('overview-state');
  state.removeAttribute('aria-busy');
  state.replaceChildren();
  byId('owner-loading-status').textContent='';
  setupLoading.hidden=true;
}
function showOwnerOverviewLoading() {
  ownerOpening.remove();
  if(!setupHandoff){showOwnerLoading(activeView || readOwnerView());return;}
  byId('overview-state').replaceChildren();
  byId('owner-loading-status').textContent='İşletme kurulumu hazırlanıyor.';
  setupLoading.hidden=false;
}
function refreshOptions(id,{module,all=false,allLabel='Tüm şubeler'}={}) {
  const select=byId(id), selected=select.value;
  const branches=module?allowedBranches(module):(ownerAccess().full?overview.branches:[]);
  select.replaceChildren(...(all && ownerAccess().full?[option('',allLabel)]:[]),
    ...branches.map(b=>option(b.id,b.name)));
  if([...select.options].some(o=>o.value===selected))select.value=selected;
}
const viewFeatures={reports:'reports',cash:'finance'};
const adminModules={agenda:'Ajanda',cash:'Kasa',reports:'Raporlar'};
const fullOwnerAccess={full:true,canManageAdmins:true,branches:null};
const ownerMenuTrigger=byId('owner-menu-trigger');
const ownerMenuDialog=byId('owner-menu-sheet');
const ownerViews=byId('owner-views');
const ownerViewButtons=Array.from(ownerViews.querySelectorAll('[data-view]'));
const ownerMenuViewport=matchMedia('(max-width: 760px)');
function hasPlanFeature(feature) {
  return overview?.entitlements?.features?.[feature]!==false;
}
function ownerAccess() {
  return overview?.access ?? fullOwnerAccess;
}
function allowedBranches(module) {
  if(ownerAccess().full)return overview.branches;
  const permitted=new Set((ownerAccess().branches ?? []).filter(row=>row[module]===true).map(row=>String(row.branchId)));
  return overview.branches.filter(branch=>permitted.has(String(branch.id)));
}
function canOpenView(view) {
  if(!overview || !Object.hasOwn(viewHeadings,view) || !hasPlanFeature(viewFeatures[view]))return false;
  if(view==='campaigns')return overview.campaignsEnabled===true && ownerAccess().full;
  return ownerAccess().full || (Object.hasOwn(adminModules,view) && allowedBranches(view).length>0);
}
function canAccessBranch(module,branchId) {
  return canOpenView(module) && (ownerAccess().full || allowedBranches(module).some(branch=>String(branch.id)===String(branchId)));
}
function clearOwnerShortcut(view) {
  if(view==='support')halletOwnerSupport.writeTicketUrl(null,false);
  if((view==='market' && location.hash==='#market') || (view==='domains' && location.hash==='#alan-adi') ||
    (view==='telegram' && location.hash==='#telegram') || (view==='campaigns' && location.hash==='#kampanyalar')){
    history.replaceState(history.state,'',location.pathname+location.search);
  }
}
async function loadOverview({initialOverview}={}) {
  const activeToken=token;
  const loadNumber=++viewLoadNumber;
  const opening=!overview;
  pendingOwnerView=undefined;
  byId('login').hidden=true;byId('workspace').hidden=false;
  if(activeView)byId(activeView).hidden=true;
  clearServiceCards();
  teamPortraitsRequest?.abort();
  overview=null;
  ownerOnboarding.update(null);
  ownerViews.hidden=true;ownerMenuTrigger.hidden=true;ownerMenuDialog.close();
  showOwnerOverviewLoading();
  try{
    const data=initialOverview ?? await api('owner/overview');
    if(token!==activeToken || loadNumber!==viewLoadNumber)return;
    overview=data;
    byId('business-name').textContent=data.businessName;
    if(opening)globalThis.halletMotion?.enter(byId('workspace-title').closest('.intro'));
    refreshOptions('agenda-branch',{module:'agenda',all:true});
    refreshOptions('hours-branch');
    refreshOptions('report-branch',{module:'reports',all:true});
    refreshOptions('cash-branch',{module:'cash',all:true});
    if(canOpenView('agenda'))syncAgendaFilters();
    ownerOnboarding.update(ownerAccess().full?data.onboarding:null);
    if(setupHandoff){
      setupHandoff=false;
      const url=new URL(location.href);
      url.searchParams.delete('kurulum');
      history.replaceState(history.state,'',url);
      clearOwnerLoading();
      if(!byId('owner-onboarding').hidden && document.activeElement===document.body){
        byId('owner-onboarding-title').focus({preventScroll:true});
      }
    }
    showView(activeView || readOwnerView());
    syncOwnerAnnouncements();
    return true;
  }catch(error){
    if(token!==activeToken || loadNumber!==viewLoadNumber)return;
    clearOwnerLoading();
    showState(byId('overview-state'),error.message,loadOverview);
  }
}
byId('login-form').onsubmit=async event=>{
  event.preventDefault();
  const button=byId('login-submit');
  if(button.disabled || loginLoading.pending)return;
  button.disabled=true;
  byId('login-message').textContent='';
  loginLoading.show();
  try{
    await globalThis.halletPanelShortcuts.prepareBrowser();
    const result=await api('staff/login',{method:'POST',auth:false,body:{
      slug:slug||byId('slug').value.trim(),panel:'owner',email:byId('email').value.trim(),password:byId('password').value
    }});
    await acceptOwnerLogin(result);
  }catch(error){byId('login-message').textContent=error.message;}
  finally{button.disabled=false;loginLoading.hide(button);}
};
async function acceptOwnerLogin(result,announce=true,initialOverview) {
  if(typeof result.accessToken!=='string' || (result.canManageBusiness!==true && result.role!=='owner')){
    throw new Error('İşletme sahibi veya yetkili yönetici hesabınızla giriş yapın.');
  }
  if(!slug && result.slug)byId('slug').value=result.slug;
  if(token!==result.accessToken){
    if(token)ownerOnboarding.clear();
    overview=null;ownerIdentity=null;announcements.clear();support.clear();levels.clear();market.clear();domains.clear();telegram.clear();campaigns.clear();
    clearServiceCards({resetFilters:true});
    teamPortraitsRequest?.abort();
  }
  saveSession(result.accessToken);byId('password').value='';activeView=readOwnerView();agendaDate='';
  if(announce)globalThis.halletPanelShortcuts.notifyLogin();
  void loadOwnerAccount();
  await loadOverview({initialOverview});
}
async function loadOwnerAccount() {
  const activeToken=token;
  const identity=await account.show();
  if(token!==activeToken)return;
  ownerIdentity=identity;
  syncOwnerAnnouncements();
}
function syncOwnerAnnouncements() {
  if(!overview)return;
  if(!ownerAccess().full){announcements.clear();return;}
  if(ownerIdentity?.primaryEmail)void announcements.load([slug || byId('slug').value.trim(),ownerIdentity.primaryEmail]);
}
function showView(view,focus=false,{shiftSelection,reload=false,setupStep}={}) {
  if(!overview)return;
  const shortcut=ownerShortcutView();
  if(shortcut && !canOpenView(shortcut))clearOwnerShortcut(shortcut);
  if(!canOpenView(view))view=canOpenView(activeView)?activeView:Object.keys(viewHeadings).find(canOpenView);
  ownerSetupStep=setupStep;
  if(pendingOwnerView?.view===view && !shiftSelection && !reload)return pendingOwnerView.ready;
  const loadNumber=++viewLoadNumber;
  pendingOwnerView=undefined;
  const changing=view!==activeView;
  if(view!=='agenda'){
    agendaRequest?.abort();
    agendaMoveMessage('');
  }
  if(view!=='membership')membershipRequest?.abort();
  if(view!=='levels' && activeView==='levels')levels.clear();
  if(view!=='market' && activeView==='market'){
    market.clear();
    clearOwnerShortcut('market');
  }
  if(view!=='domains' && activeView==='domains'){
    domains.clear();
    clearOwnerShortcut('domains');
  }
  if(view!=='telegram' && activeView==='telegram'){
    telegram.clear();
    clearOwnerShortcut('telegram');
  }
  if(view!=='campaigns' && activeView==='campaigns'){
    campaigns.clear();
    clearOwnerShortcut('campaigns');
  }
  if(view!=='reports')reportRequest?.abort();
  if(view!=='cash' && activeView==='cash')cash.stop();
  if(view!=='services' && activeView==='services')clearServiceCards();
  if(view!=='team')teamPortraitsRequest?.abort();
  if(view!=='support' && activeView==='support'){
    support.clear();
    clearOwnerShortcut('support');
  }
  activeView=view;
  if(view){try{sessionStorage.setItem(viewKey,view);}catch{}}
  for(const key of Object.keys(viewHeadings))byId(key).hidden=true;
  for(const button of ownerViewButtons){
    button.hidden=!canOpenView(button.dataset.view);
    if(button.dataset.view===view){
      button.setAttribute('aria-current','page');
      byId('owner-menu-active').textContent=button.textContent.trim();
      byId('owner-menu-icon').replaceChildren(button.querySelector('.icon').cloneNode(true));
    }else button.removeAttribute('aria-current');
  }
  ownerViews.hidden=ownerMenuTrigger.hidden=ownerMenuTrigger.disabled=!view;
  if(!view){
    clearOwnerLoading();
    showState(byId('overview-state'),'Bu hesap için açık panel bölümü yok.');
    if(focus)byId('workspace-title').focus({preventScroll:true});
    return;
  }
  byId('cash-agenda').hidden=!canOpenView('agenda');
  if(focus){
    try{localStorage.setItem(viewKey,view);}catch{}
    if(view==='market'&&location.hash!=='#market')history.replaceState(history.state,'',location.pathname+location.search+'#market');
    if(view==='domains'&&location.hash!=='#alan-adi')history.replaceState(history.state,'',location.pathname+location.search+'#alan-adi');
    if(view==='telegram'&&location.hash!=='#telegram')history.replaceState(history.state,'',location.pathname+location.search+'#telegram');
    if(view==='campaigns'&&location.hash!=='#kampanyalar')history.replaceState(history.state,'',location.pathname+location.search+'#kampanyalar');
  }
  if(view!=='market')showOwnerLoading(view);
  const panel=byId(view), previousFocus=document.activeElement;
  const load=({agenda:loadAgenda,reports:loadReports,cash:cash.load,team:renderTeam,services:renderServices,campaigns:campaigns.load,hours:loadHours,
    profile:renderProfile,telegram:telegram.load,domains:domains.load,membership:loadMembership,levels:levels.load,market:market.load,support:support.load,
    shifts:()=>{
      const activeToken=token;
      return renderOwnerShifts({overview,api,el,action,field,control,selection:shiftSelection,
        onWeeklySaving:fields=>ownerSetupStep==='shift'?showSetupSaveSkeleton(fields,'shift'):undefined,
        onWeeklySaved:()=>{if(token===activeToken)void ownerOnboarding.refresh();}});
    }})[view];
  function reveal(){
    if(loadNumber!==viewLoadNumber)return;
    pendingOwnerView=undefined;
    clearOwnerLoading();
    panel.hidden=false;
    if(focus && (document.activeElement===previousFocus || document.activeElement===document.body))byId(viewHeadings[view]).focus({preventScroll:true});
    if(changing)globalThis.halletMotion?.enter(panel,'panel');
  }
  function fail(error){
    if(loadNumber!==viewLoadNumber)return;
    pendingOwnerView=undefined;
    clearOwnerLoading();
    showState(byId('overview-state'),error.message,()=>showView(view,true));
  }
  try{
    const result=load();
    if(!result?.then){reveal();return;}
    if(view==='market'){
      reveal();
      return result.catch(fail);
    }
    const ready=result.then(reveal,fail);
    pendingOwnerView={view,ready};
    return ready;
  }catch(error){fail(error);}
}
for(const button of ownerViewButtons)button.onclick=()=>{
  ownerMenuDialog.close();
  showView(button.dataset.view,true);
};
ownerMenuTrigger.onclick=()=>{
  if(!ownerMenuViewport.matches || ownerMenuDialog.open)return;
  ownerMenuTrigger.focus({preventScroll:true});
  ownerMenuDialog.append(ownerViews);
  ownerMenuDialog.showModal();
  ownerMenuTrigger.setAttribute('aria-expanded','true');
  ownerViews.querySelector('[aria-current=page]')?.focus();
};
byId('owner-menu-close').onclick=()=>ownerMenuDialog.close();
ownerMenuDialog.addEventListener('close',()=>{
  if(ownerMenuDialog.open)return;
  ownerMenuTrigger.after(ownerViews);
  ownerMenuTrigger.setAttribute('aria-expanded','false');
  if(!ownerMenuViewport.matches && !byId('workspace').hidden && document.activeElement===document.body){
    ownerViews.querySelector('[aria-current=page]')?.focus({preventScroll:true});
  }
});
ownerMenuDialog.addEventListener('click',event=>{
  if(event.target!==ownerMenuDialog)return;
  const {left,right,top,bottom}=ownerMenuDialog.getBoundingClientRect();
  if(event.clientX<left || event.clientX>right || event.clientY<top || event.clientY>bottom)ownerMenuDialog.close();
});
ownerMenuViewport.addEventListener('change',event=>{
  if(!event.matches)ownerMenuDialog.close();
});
window.addEventListener('hashchange',()=>{
  const view=ownerShortcutView();
  if(!view)return;
  if(overview)showView(view,true);
  else if(byId('overview-state').getAttribute('aria-busy')==='true'){
    activeView=view;
    showOwnerLoading(view);
  }
});
for(const id of ['report-period','report-date','report-branch'])byId(id).onchange=()=>{if(overview)void loadReports();};
byId('report-print').onclick=()=>window.print();
async function loadReports(){
  if(!canOpenView('reports'))return;
  const target=byId('report-body'), date=byId('report-date'), print=byId('report-print');
  reportRequest?.abort();
  print.disabled=true;
  if(!date.validity.valid){
    showState(target,'Geçerli bir rapor tarihi seçin.',()=>date.focus());
    return;
  }
  const request=reportRequest=new AbortController();
  const params=new URLSearchParams({period:byId('report-period').value});
  const branchId=byId('report-branch').value;
  if(date.value)params.set('date',date.value);
  if(branchId)params.set('branchId',branchId);
  const skeleton=el('div',undefined,'report-skeleton');
  skeleton.setAttribute('aria-hidden','true');
  for(let i=0;i<4;i++)skeleton.append(el('span'));
  const loading=el('p','Rapor hazırlanıyor…','muted');
  loading.setAttribute('role','status');
  target.replaceChildren(loading,skeleton);
  try{
    const data=await api('owner/reports?'+params,{signal:request.signal});
    if(request.signal.aborted)return;
    date.value=data.range.anchor;
    globalThis.renderOwnerReport(target,data,()=>{
      if(!canAccessBranch('cash',branchId))return;
      byId('cash-branch').value=branchId;
      showView('cash',true);
    });
    if(!canAccessBranch('cash',branchId)){
      const cashLink=target.querySelector('.cash-report .cash-more');
      if(cashLink)cashLink.hidden=true;
    }
    print.disabled=false;
  }catch(error){
    if(!request.signal.aborted)showState(target,error.message,loadReports);
  }
}
async function loadMembership() {
  membershipRequest?.abort();
  const request=membershipRequest=new AbortController(), target=byId('membership-body');
  showState(target,'Üyelik bilgileri yükleniyor…');
  try{
    const data=await api('owner/membership',{signal:request.signal});
    if(!request.signal.aborted)renderMembership(target,data);
  }catch(error){
    if(!request.signal.aborted)showState(target,error.message,loadMembership);
  }
}
function newMembershipBadge(businessId, current) {
  if(!businessId || !current)return false;
  const key='hallet.membership.badge.'+businessId;
  let seen=seenMembershipBadges.get(key) || 0;
  try{seen=Math.max(seen,Number(localStorage.getItem(key)) || 0);}catch{}
  if(current.months<=seen)return false;
  seenMembershipBadges.set(key,current.months);
  try{localStorage.setItem(key,String(current.months));}catch{}
  return true;
}
function badgeCelebration(badge) {
  const banner=el('div',undefined,'membership-celebration');
  const message=el('div');
  message.append(el('strong',badge.name+' rozeti açıldı!'),el('p',badge.honorary?badge.description:'Hallet ile '+badge.months+' ayı geride bıraktın.'));
  const sparkles=el('div',undefined,'membership-sparkles');
  sparkles.setAttribute('aria-hidden','true');
  for(let i=0;i<10;i++){
    const spark=el('i');
    spark.style.setProperty('--spark-angle',i*36+'deg');
    sparkles.append(spark);
  }
  banner.append(sparkles,globalThis.halletBadgeArt.medal(badge.months),message);
  return banner;
}
function renderMembership(target,{businessId,joinedOn,months,days,plan,term,badges,progress,specialBadges}) {
  const dateFormat=new Intl.DateTimeFormat('tr-TR',{dateStyle:'long',timeZone:'UTC'});
  function date(value){
    const node=el('time',dateFormat.format(new Date(value+'T00:00:00Z')));
    node.dateTime=value;
    return node;
  }
  const money = amount => new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY',maximumFractionDigits:2})
    .format(amount / 100);
  const current=badges.findLast(badge=>badge.earned), next=badges.find(badge=>!badge.earned&&!badge.revoked);
  const tenure=[months?months+' ay':'',days?days+' gün':''].filter(Boolean).join(' ') || 'Bugün başladı';
  const hero=el('div',undefined,'membership-hero');
  const intro=el('div');
  intro.append(el('p','Aktif işletme','membership-active'),el('p',tenure,'membership-tenure'));
  const since=el('p','Hallet’e katılım · ');
  since.append(date(joinedOn));
  intro.append(since);
  const stage=el('div',undefined,'membership-current');
  const stageText=el('div');
  stageText.append(el('p','Mevcut seviye'),el('strong',current?.name || 'Yeni üye'));
  if(current)stage.append(globalThis.halletBadgeArt.medal(current.months));
  stage.append(stageText);
  hero.append(intro,stage);

  const snapshot=el('dl',undefined,'membership-stats');
  function stat(label,value,detail){
    const item=el('div'), description=el('dd');
    description.append(value);
    if(detail)description.append(el('small',detail));
    item.append(el('dt',label),description);
    snapshot.append(item);
  }
  const period=plan ? (plan.period==='yearly'?'Yıllık':'Aylık') : '';
  stat('Paket',plan?.name || 'Paket seçilmedi',
    plan?.amountMinor==null ? period : period+' · Seçimdeki tutar '+money(plan.amountMinor));
  stat('Dönem başlangıcı',term ? date(term.startsOn) : 'Tanımlanmadı');
  stat('Dönem bitişi',term ? date(term.endsOn) : 'Tanımlanmadı');
  const status=term ? {
    active:term.remainingDays+' gün kaldı',
    scheduled:'Dönem planlandı',
    ended:'Dönem sona erdi'
  }[term.status] : 'Dönem tanımlanmadı';
  stat('Dönem durumu',status);

  const rewards=el('section',undefined,'membership-rewards');
  const heading=el('h3','Kıdem rozetleri');
  heading.id='membership-rewards-title';
  rewards.setAttribute('aria-labelledby',heading.id);
  rewards.append(heading);
  if(next && progress){
    const countdown=el('div',undefined,'membership-countdown');
    const label=el('div',undefined,'membership-countdown-top');
    const details=el('div');
    details.append(el('strong',(current?.honorary?'Sıradaki kıdem eşiği · ':'Sıradaki rozet · ')+next.name),date(next.on));
    label.append(details,el('strong',next.daysUntil+' gün kaldı','membership-countdown-days'));
    const bar=el('progress');
    bar.max=progress.totalDays;
    bar.value=progress.elapsedDays;
    bar.setAttribute('aria-label',next.name+' rozetine ilerleme');
    countdown.append(label,bar);
    rewards.append(countdown);
  }else if(badges.every(badge=>badge.earned)){
    rewards.append(el('p','Tüm kıdem rozetlerin açıldı.','muted'));
  }
  const list=el('ol',undefined,'membership-badges');
  for(const badge of badges){
    const tile=el('li',undefined,'membership-badge level-'+badge.months+(badge.earned?' earned':'')+(badge===next?' next':''));
    if(globalThis.halletBadgeArt.hasEffects(badge.months))tile.classList.add('featured');
    const status=badge.revoked?'Geri alındı':badge.earned?'Kazanıldı':badge===next?'Sıradaki':'Kilitli';
    const badgeStatus=badge.honorary?'Onursal rozet':badge.unlockedBy?'Açıldı':badge.months+' ay · '+status;
    tile.append(globalThis.halletBadgeArt.artwork(badge.months),el('strong',badge.name),
      el('span',badgeStatus,'membership-badge-status'));
    if(badge.title && badge.description){
      const meaning=el('div',undefined,'membership-badge-meaning');
      meaning.append(el('strong',badge.title),el('p',badge.description));
      tile.append(meaning);
    }
    list.append(tile);
  }
  rewards.append(list);
  const celebrate=newMembershipBadge(businessId,current);
  target.replaceChildren(hero,snapshot,...(celebrate?[badgeCelebration(current)]:[]),rewards,
    ...(specialBadges?[renderSpecialBadges(specialBadges,date)]:[]));
  if(celebrate)byId('workspace-status').textContent=current.name+' rozeti açıldı!';
}
function renderSpecialBadges({earned,revoked=[],campaign,counts},date) {
  const section=el('section',undefined,'membership-rewards special-rewards');
  const heading=el('h3','Özel rozetler');
  heading.id='special-rewards-title';
  section.setAttribute('aria-labelledby',heading.id);
  const list=el('ul',undefined,'special-badge-list');
  for(const badge of globalThis.halletSpecialBadges){
    const won=earned.includes(badge.code);
    const item=el('li',undefined,'special-badge-row'+(won?' earned':''));
    const mark=el('span',badge.mark,'special-badge-mark '+badge.code);
    mark.setAttribute('aria-hidden','true');
    const text=el('div');
    const detail=el('p',badge.description,'muted');
    text.append(el('strong',badge.name),detail);
    if(revoked.includes(badge.code)){
      text.append(el('p','Geri alındı','special-badge-state'));
    }else if(badge.target){
      const value=Math.min(counts[badge.code],badge.target);
      const progress=el('progress');
      progress.max=badge.target;
      progress.value=value;
      progress.setAttribute('aria-label',badge.name+' ilerlemesi');
      text.append(el('p',won?'Kazanıldı':value+' / '+badge.target,'special-badge-state'),progress);
    }else if(badge.code==='early-supporter'){
      const status=el('p',won?'Kazanıldı':campaign?{scheduled:'Başlangıç · ',open:'Son gün sınırı · ',closed:'Dağıtım sona erdi'}[campaign.status]:'Lansman bekleniyor','special-badge-state');
      if(!won && campaign?.status==='scheduled')status.append(date(campaign.startsOn));
      if(!won && campaign?.status==='open')status.append(date(campaign.endsOn));
      text.append(status);
    }else{
      text.append(el('p',won?'Kazanıldı':'Özel takdir','special-badge-state'));
    }
    item.append(mark,text);
    list.append(item);
  }
  section.append(heading,list);
  return section;
}
function localDay(date,zone) {
  return new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
}
const shift=(date,days)=>new Date(date.getTime()+days*86400000);
function agendaZone() {
  return overview.branches.find(branch=>branch.id===byId('agenda-branch').value)?.timeZone ||
    overview.branches[0]?.timeZone || 'Europe/Istanbul';
}
function activeAgendaStaff(branchId) {
  return overview.staff.filter(person=>person.active && (!branchId || person.branchIds.includes(branchId)));
}
function agendaStaffColumns(branchId,appointments,staffId) {
  const branch=overview.branches.find(row=>row.id===branchId);
  const columns=new Map(activeAgendaStaff(branchId).map(({id,name})=>[id,{id,name,disabled:!branch?.active}]));
  if(staffId)return columns.has(staffId)?[columns.get(staffId)]:[];
  for(const {staff} of appointments){
    for(const person of staff){
      const id=String(person.id);
      if(!columns.has(id))columns.set(id,{id,name:person.name,disabled:true});
    }
  }
  if(appointments.some(row=>!row.staff.length))columns.set('',{id:'',name:'Atanmamış',disabled:true});
  return [...columns.values()];
}
function syncAgendaFilters() {
  const branchId=byId('agenda-branch').value;
  const staff=byId('agenda-staff'),previous=staff.value;
  const visible=activeAgendaStaff(branchId);
  staff.replaceChildren(option('','Tüm kuaförler'),...visible.map(person=>option(person.id,person.name)));
  if(visible.some(person=>person.id===previous))staff.value=previous;
  const service=byId('agenda-service'),current=service.value;
  const eligible=new Set(staff.value?[staff.value]:visible.map(person=>person.id));
  const open=overview.branches.some(branch=>branch.id===branchId && branch.active);
  const offers=overview.services.filter(row=>row.active).flatMap(row=>row.offers
    .filter(offer=>open && offer.active && offer.branchId===branchId && offer.staffIds.some(id=>eligible.has(id)))
    .map(offer=>({...offer,name:row.name})));
  service.replaceChildren(...offers.map(offer=>option(offer.id,offer.name)));
  if(offers.some(offer=>offer.id===current))service.value=current;
  byId('agenda-service-field').hidden=!offers.length;
}
function agendaSelection(zone) {
  const today=localDay(new Date(),zone);
  const selected=new Date((agendaDate || today)+'T00:00:00Z');
  const daily=agendaMode==='day';
  const first=daily ? selected : shift(selected,-((selected.getUTCDay()+6)%7));
  const days=Array.from({length:daily?1:7},(_,index)=>shift(first,index).toISOString().slice(0,10));
  return {today,first,days,end:shift(first,days.length)};
}
function loadMoveSlots(row,start,finish,signal) {
  agendaMoveMessage('');
  const zone=overview.branches.find(branch=>branch.id===String(row.branchId))?.timeZone || agendaZone();
  const date=localDay(new Date(start),zone);
  const lastDate=localDay(new Date(finish-1),zone);
  const days=1+(Date.parse(lastDate)-Date.parse(date))/86400000;
  return api('owner/move-slots?'+new URLSearchParams({appointmentId:row.id,version:row.version,date,days}),{signal});
}
async function loadAgenda({keepCalendar=false,animateCalendar=false}={}) {
  if(!canOpenView('agenda'))return;
  agendaRequest?.abort();
  const request=agendaRequest=new AbortController();
  const version=++requestNumber,target=byId('agenda-body');
  const scrollLeft=keepCalendar && target.querySelector('.agenda-calendar-scroll')?.scrollLeft;
  const branchId=byId('agenda-branch').value,staffId=byId('agenda-staff').value;
  const outcome=agendaOutcome;
  for(const button of agendaOutcomeButtons)button.querySelector('[data-outcome-count]').textContent='';
  const offeringId=byId('agenda-service').value,zone=agendaZone();
  const {today,first,days,end}=agendaSelection(zone);
  const weekday=agendaMode==='day';
  const format=new Intl.DateTimeFormat('tr-TR',{timeZone:'UTC',day:'numeric',month:'long',year:'numeric'});
  byId('week-label').textContent=weekday?format.format(first):format.formatRange(first,shift(end,-1));
  byId('agenda-date').value=agendaDate || today;
  byId('previous-week').setAttribute('aria-label',weekday?'Önceki gün':'Önceki hafta');
  byId('next-week').setAttribute('aria-label',weekday?'Sonraki gün':'Sonraki hafta');
  const start=agendaStartOfDay(days[0],zone);
  const finish=agendaStartOfDay(end.toISOString().slice(0,10),zone);
  const params=new URLSearchParams({from:new Date(start).toISOString(),to:new Date(finish).toISOString()});
  if(branchId){
    params.set('branchId',branchId);
    params.set('date',days[0]);
    params.set('days',days.length);
  }
  const availability=byId('agenda-availability-note');
  const showSlots=outcome==='all' && branchId && offeringId;
  const slotParams=new URLSearchParams({branchId,offeringId,date:days[0],days:days.length});
  if(staffId)slotParams.set('staffId',staffId);
  availability.textContent=outcome!=='all'?'':showSlots?'Müsait saatler yükleniyor…':branchId
    ? staffId?'Seçili kuaförün bu şubede randevuya açık hizmeti bulunmuyor.':'Bu şubede randevuya açık hizmet bulunmuyor.'
    :'Kuaförlerin çalışma saatlerini, izinlerini ve müsait saatlerini görmek için şube seçin.';
  if(!keepCalendar)showState(target,'Takvim yükleniyor…');
  const [agendaResult,slotsResult]=await Promise.allSettled([
    finish>start?api('owner/agenda?'+params,{signal:request.signal}):Promise.resolve({appointments:[]}),
    showSlots?api('owner/calendar-slots?'+slotParams,{signal:request.signal}):Promise.resolve({})
  ]);
  if(request.signal.aborted || version!==requestNumber || activeView!=='agenda')return;
  if(agendaResult.status==='rejected'){
    availability.textContent='';
    showState(target,agendaResult.reason.message,loadAgenda);
    return;
  }
  const {appointments:rows,staffBlocks=[]}=agendaResult.value;
  const staffAppointments=rows.filter(row=>!staffId || row.staff.some(person=>String(person.id)===staffId));
  const appointments=outcome==='all'?staffAppointments:staffAppointments.filter(row=>row.status===outcome);
  const ids=new Set(), completed=new Set(), noShows=new Set();
  for(const row of staffAppointments){
    const appointmentId=String(row.id);
    ids.add(appointmentId);
    if(row.status==='completed')completed.add(appointmentId);
    if(row.status==='no_show')noShows.add(appointmentId);
  }
  const counts={all:ids.size,completed:completed.size,no_show:noShows.size};
  for(const button of agendaOutcomeButtons)button.querySelector('[data-outcome-count]').textContent=counts[button.dataset.outcome];
  if(outcome!=='all' && !appointments.length){
    availability.textContent=outcome==='completed'?'Seçili tarih ve filtrelerde tamamlanan randevu yok.':'Seçili tarih ve filtrelerde gelmedi olarak işaretlenen randevu yok.';
  }
  const {slots=[],slotGroups=[]}=slotsResult.status==='fulfilled'?slotsResult.value:{};
  const slotCount=slots.length+slotGroups.reduce((sum,group)=>sum+group.slots.length,0);
  if(showSlots){
    availability.textContent=slotsResult.status==='rejected'?'Müsait saatler yüklenemedi.':slotCount
      ?'Randevu eklemek için takvimdeki bir müsait saate dokunun.':'Bu tarihlerde seçili hizmet için müsait saat yok.';
    if(slotsResult.status==='rejected')availability.append(' ',action('Yeniden dene',loadAgenda));
  }
  const staffColumns=branchId?agendaStaffColumns(branchId,appointments,staffId):[];
  const singleStaffColumn=staffId && staffColumns.length;
  byId('agenda-status').textContent=outcome==='all'
    ?counts.all+' randevu, '+slotCount+' müsait başlangıç.'
    :counts[outcome]+' '+(outcome==='completed'?'tamamlanan':'gelmedi olarak işaretlenen')+' randevu.';
  renderAgendaCalendar(target,{days,zone,appointments,staffColumns,staffBlocks,overview,today,
    slots:singleStaffColumn?[]:slots,slotGroups:singleStaffColumn?[{staffId,slots}]:slotGroups,
    selectedDate:agendaDate || today,scrollToSelectedDate:!keepCalendar,
    onSlot:(slot,button,columnStaffId)=>showBookingEditor('create',undefined,{
      branchId,staffId:columnStaffId || staffId,offeringId,startsAt:slot.startsAt,date:localDay(new Date(slot.startsAt),zone)
    }),
    onBooking:showBookingDetails,onMove:confirmAgendaMove,
    getMoveSlots:(row,{signal})=>loadMoveSlots(row,start,finish,signal)});
  if(scrollLeft)target.querySelector('.agenda-calendar-scroll').scrollLeft=scrollLeft;
  if(animateCalendar)globalThis.halletMotion?.enter(target,'fade');
}
function updateAgenda(animateCalendar=true) {
  byId('agenda-result').replaceChildren();
  agendaMoveMessage('');
  loadAgenda({animateCalendar});
}
function agendaMoveMessage(text,state) {
  byId('agenda-move-feedback').dataset.state=state || '';
  byId('agenda-move-message').textContent=text;
  byId('agenda-move-dismiss').hidden=!text;
}
byId('agenda-move-dismiss').onclick=()=>{
  agendaMoveMessage('');
  byId('agenda-title').focus({preventScroll:true});
};
function confirmAgendaMove(row,startsAt,source,staffId,currentStaffId) {
  if(saving || editor.open || !overview)return;
  const branch=overview.branches.find(branch=>branch.id===String(row.branchId));
  const zone=branch?.timeZone || agendaZone();
  const oldStart=new Date(row.startsAt),oldEnd=new Date(row.endsAt),newStart=new Date(startsAt);
  const newEnd=new Date(+newStart+(oldEnd-oldStart));
  const date=new Intl.DateTimeFormat('tr-TR',{timeZone:zone,dateStyle:'long'});
  const hours={timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'};
  let clock=new Intl.DateTimeFormat('tr-TR',hours);
  if(+oldStart!==+newStart && date.format(oldStart)===date.format(newStart) && clock.format(oldStart)===clock.format(newStart)){
    clock=new Intl.DateTimeFormat('tr-TR',{...hours,timeZoneName:'shortOffset'});
  }
  const staffName=overview.staff.find(person=>person.id===staffId)?.name;
  const currentNames=row.staff.map(person=>person.name);
  const defaultId=currentStaffId ?? row.primaryStaffId;
  const defaultName=row.staff.find(person=>String(person.id)===String(defaultId))?.name;
  const targetName=staffId ? staffName || 'Seçili kuaför'
    : defaultName || (currentNames.length>1?'Mevcut birincil kuaför':currentNames[0] || 'İlk müsait kuaför');
  const comparison=el('div',undefined,'agenda-move-comparison');
  function schedule(title,start,end,name,highlight=false) {
    const panel=el('section',undefined,'agenda-move-summary');
    panel.setAttribute('aria-label',title);
    if(highlight)panel.classList.add('agenda-move-summary-target');
    const values=el('dl');
    const startDate=date.format(start),endDate=date.format(end);
    const range=clock.format(start)+' – '+clock.format(end)+(endDate!==startDate?' ('+endDate+')':'');
    for(const [label,value] of [['Tarih',startDate],['Saat',range],['Kuaför',name]]){
      values.append(el('dt',label),el('dd',value));
    }
    panel.append(el('h3',title),values);
    return panel;
  }
  comparison.append(schedule('Mevcut randevu',oldStart,oldEnd,currentNames.join(', ') || 'Atanmamış'),
    schedule('Yeni randevu',newStart,newEnd,targetName,true));
  const description=[row.customerName,row.serviceName].filter(Boolean).join(' · ');
  const nodes=description?[el('p',description,'muted'),comparison]:[comparison];
  const priceStatus=el('div',undefined,'booking-price-status');
  priceStatus.hidden=true;
  priceStatus.setAttribute('role','status');
  priceStatus.setAttribute('aria-atomic','true');
  nodes.push(priceStatus);
  const body={appointmentId:row.id,version:row.version,startsAt};
  if(staffId)body.staffId=staffId;
  const activeToken=token;
  source.focus({preventScroll:true});
  const moveEditor=openEditor('Randevu taşımasını onayla',nodes,async ()=>{
    try{
      return await api('owner/bookings',{method:'PATCH',body});
    }catch(error){
      if(error.status===409 && error.code==='PRICE_CHANGED' && error.priceQuote?.revision){
        body.priceRevision=error.priceQuote.revision;
        ownerBookingPrice.render(priceStatus,error.priceQuote,{changed:true,previousPrice:error.priceQuote.previousPrice ?? row.price});
        moveEditor.setLabel('Yeni fiyatla randevuyu taşı');
        throw error;
      }
      if(error.status===409 && /saat artık müsait değil/i.test(error.message)){
        const busy=staffName?staffName+' bu saatte müsait değil.':'Seçilen saat dolu veya müsait değil.';
        throw new Error(busy+' Randevu eski yerinde kaldı.');
      }
      if(error.status===404 && /çalışan bu hizmet için uygun değil/i.test(error.message)){
        throw new Error((staffName || 'Seçilen kuaför')+' bu hizmeti veremiyor. Randevu eski yerinde kaldı.');
      }
      if(error.status>=400 && error.status<500)throw error;
      throw new Error('Taşıma doğrulanamadı. Takvimi kontrol edip tekrar deneyin.');
    }
  },{label:'Taşımayı onayla',onSaved:async ()=>{
    if(token===activeToken && activeView==='agenda'){
      agendaDate=localDay(newStart,agendaZone());
      byId('agenda-result').replaceChildren();
      agendaMoveMessage('Randevu taşındı.','success');
      await loadAgenda({keepCalendar:true});
      byId('agenda-title').focus({preventScroll:true});
    }
  }});
  byId('cancel-editor').focus();
}
byId('agenda-branch').onchange=byId('agenda-staff').onchange=()=>{
  syncAgendaFilters();
  updateAgenda();
};
byId('agenda-service').onchange=()=>updateAgenda();
for(const button of agendaOutcomeButtons){
  button.onclick=()=>{
    if(button.dataset.outcome===agendaOutcome)return;
    agendaOutcome=button.dataset.outcome;
    for(const filter of agendaOutcomeButtons)filter.setAttribute('aria-pressed',String(filter===button));
    void updateAgenda();
  };
}
byId('agenda-date').onchange=event=>{
  if(!event.target.validity.valid)return;
  agendaDate=event.target.value;updateAgenda();
};
for(const mode of ['day','week']){
  byId('agenda-'+mode+'-view').onclick=()=>{
    const changing=agendaMode!==mode;
    agendaMode=mode;
    for(const name of ['day','week'])byId('agenda-'+name+'-view').setAttribute('aria-pressed',String(name===mode));
    updateAgenda(changing);
  };
}
for(const [id,direction] of [['previous-week',-1],['current-week',0],['next-week',1]]){
  byId(id).onclick=()=>{
    if(!overview)return;
    const zone=agendaZone();
    const current=new Date((agendaDate || localDay(new Date(),zone))+'T00:00:00Z');
    const nextDate=direction?shift(current,direction*(agendaMode==='day'?1:7)).toISOString().slice(0,10):'';
    const changing=Boolean(direction || agendaDate);
    agendaDate=nextDate;
    updateAgenda(changing);
  };
}
function showBookingDetails(row) {
  if(!canAccessBranch('agenda',row.branchId))return;
  const branch=overview.branches.find(item=>item.id===String(row.branchId));
  const zone=branch?.timeZone || agendaZone();
  const format=new Intl.DateTimeFormat('tr-TR',{timeZone:zone,dateStyle:'long',timeStyle:'short'});
  const summary=el('div',undefined,'booking-editor-summary');
  summary.append(el('strong',row.customerName||'Müşteri'),el('p',[row.serviceName,branch?.name,row.staff.map(person=>person.name).join(', ')].filter(Boolean).join(' · ')),
    el('p',format.format(new Date(row.startsAt))),el('p',({pending:'Bekliyor',confirmed:'Onaylı',cancelled:'İptal',completed:'Tamamlandı',no_show:'Gelmedi'})[row.status]||row.status));
  if(row.source==='phone')summary.append(el('p','Telefonla alındı'));
  if(/^\+[1-9]\d{6,14}$/.test(row.phone||'')){
    const link=el('a',row.phone);link.href='tel:'+row.phone;summary.append(link);
  }
  if(Number(row.canManage)===1){
    const controls=el('div',undefined,'appointment-actions');
    controls.append(action('Taşı',()=>showBookingEditor('move',row)),action('İptal et',()=>showBookingEditor('cancel',row)));
    summary.append(controls);
  }
  if(Number(row.canComplete)===1){
    const controls=el('div',undefined,'appointment-actions');
    controls.append(action('Tamamlandı olarak işaretle',()=>confirmBookingOutcome(row,'complete'),'primary'),
      action('Gelmedi olarak işaretle',()=>confirmBookingOutcome(row,'no-show')));
    summary.append(controls);
  }
  if(canAccessBranch('cash',row.branchId)){
    const payment=el('div',undefined,'appointment-actions');
    payment.append(action('Tahsilat ve iadeler',()=>cash.showAppointment(row)));
    summary.append(payment);
  }
  openEditor('Randevu ayrıntıları',[summary],null,{hideSave:true});
}
function confirmBookingOutcome(row,kind) {
  const noShow=kind==='no-show', outcome=noShow?'gelmedi':'tamamlandı';
  openEditor(noShow?'Randevuya katılım olmadı mı?':'Randevuyu tamamla',[
    el('p',(row.customerName || 'Müşteri')+' için '+row.serviceName+' randevusu '+outcome+' olarak kaydedilecek.')
  ],()=>api('owner/bookings/'+kind,{method:'POST',body:{appointmentId:String(row.id),version:Number(row.version)}}),
  {label:noShow?'Gelmedi olarak kaydet':'Tamamlandı olarak kaydet',
    onSaved:result=>bookingSaved(result,{kind,collectFor:noShow?null:row})});
}
function showBookingEditor(kind,row,prefill={}) {
  if(!canOpenView('agenda'))return;
  const bookingOverview=ownerAccess().full?overview:{...overview,branches:allowedBranches('agenda')};
  editOwnerBooking(kind,row,{overview:bookingOverview,api,openEditor,el,field,control,option,
    defaultBranchId:prefill.branchId || byId('agenda-branch').value,
    defaultStaffId:prefill.staffId || byId('agenda-staff').value,
    defaultOfferingId:prefill.offeringId,
    defaultStartsAt:prefill.startsAt,
    defaultDate:prefill.date || agendaDate,
    afterSave:bookingSaved,refreshAgenda:refreshAgendaFocus});
}
byId('add-appointment').onclick=()=>showBookingEditor('create');
const cash=globalThis.createOwnerCash({api,el,action,field,control,option,openEditor,showState,localDay,byId,
  getOverview:()=>overview,getBranches:()=>allowedBranches('cash'),canCollect:branchId=>canAccessBranch('cash',branchId),
  showCashView:()=>showView('agenda',true),onAgendaSaved:text=>{
    const message=el('p',text,'notice success');message.setAttribute('role','status');
    byId('agenda-result').replaceChildren(message);
    byId('agenda-title').focus({preventScroll:true});
  }
});

async function refreshAgendaFocus() {
  await loadAgenda();
  byId('agenda-title').focus({preventScroll:true});
}
async function bookingSaved(result,{kind,branchId,date,collectFor}) {
  if(!overview)return;
  const target=byId('agenda-result');
  const label={create:'Randevu oluşturuldu.',move:'Randevu taşındı.',cancel:'Randevu iptal edildi.',complete:'Randevu tamamlandı.',
    'no-show':'Randevu gelmedi olarak kaydedildi.'};
  const message=el('p',label[kind],'notice success');
  message.setAttribute('role','status');
  target.replaceChildren(message);
  if(kind==='create' && /^[\w-]{43}$/.test(result.manageToken||'') && /^[a-z0-9-]+$/.test(result.businessSlug||'')){
    const url=new URL('/s/'+result.businessSlug+'#r='+result.manageToken,location.origin).href;
    const link=control('management-link',url);link.readOnly=true;link.placeholder='Randevu bağlantısı';
    const copy=action('Bağlantıyı kopyala',async()=>{
      try{await navigator.clipboard.writeText(url);copy.textContent='Bağlantı kopyalandı';}
      catch{link.focus();link.select();}
    });
    const share=el('div',undefined,'agenda-management-link');
    share.append(field('Müşterinin yönetim bağlantısı',link),copy);
    target.append(share);
  }
  if(kind!=='cancel' && date){
    agendaDate=date;
    const branch=overview.branches.find(b=>b.id===String(branchId));
    if(branch){
      const selectedBranch=byId('agenda-branch');
      if(selectedBranch.value && selectedBranch.value!==branch.id)selectedBranch.value=branch.id;
      syncAgendaFilters();
      const staff=byId('agenda-staff');
      if(staff.value && result.staffId!=null && [...staff.options].some(o=>o.value===String(result.staffId))){
        staff.value=String(result.staffId);
        syncAgendaFilters();
      }
    }
  }
  if(collectFor && canAccessBranch('cash',collectFor.branchId)){
    byId('agenda-title').focus({preventScroll:true});
    void cash.showAppointment(collectFor,{collect:true});
    void loadAgenda({keepCalendar:true});
    return;
  }
  await refreshAgendaFocus();
}
function record(title,detail,status,edit,editLabel) {
  const item=el('li',undefined,'record');
  const copy=el('div');copy.append(el('h3',title),el('p',detail),el('span',status,'badge'));
  const button=action(editLabel || 'Düzenle',edit);
  if(!editLabel)button.setAttribute('aria-label',title+' kaydını düzenle');
  item.append(copy,button);return item;
}
function renderProfile() {
  const profile=overview.profile || {name:overview.businessName};
  const settings=el('ul',undefined,'record-list');
  const business=record(profile.name,profile.address || 'İşletme adresi eklenebilir','İşletme',
    ()=>editProfile(profile),'İşletme adını düzenle');
  business.classList.add('business-profile-record');
  if(profile.phone)business.firstChild.insertBefore(el('p',profile.phone),business.firstChild.lastChild);
  settings.append(business);
  const branches=el('ul',undefined,'record-list');
  for(const branch of overview.branches){
    branches.append(record(branch.name,branch.address || 'Şube adresi eklenebilir',branch.active===0?'Pasif':'Şube',()=>editBranch(branch)));
  }
  const branchSection=el('section',undefined,'admin-list');
  branchSection.append(el('h3','Şubeler'),branches.childElementCount?branches:el('p','Şube kaydı yok.'));
  const bookingSettings=el('section',undefined,'owner-booking-settings');
  bookingSettings.append(el('h3','Randevu ayarları'));
  if(overview.canManageBookingMode===true)bookingSettings.append(bookingModeSection());
  bookingSettings.append(appointmentPolicySection());
  byId('profile-body').replaceChildren(settings,bookingSettings,brandingSettings(profile),branchSection);
}
function brandingSettings(profile) {
  const branding=el('section',undefined,'branding-settings');
  branding.append(el('h3','Logo ve kapak fotoğrafı'));
  if(!hasPlanFeature('branding')){
    branding.append(el('p','Logo, kapak fotoğrafı ve müşteri kartı düzenlemeleri mevcut paketinize dahil değil.','muted'));
    return branding;
  }
  const editImage=kind=>editBusinessImage(kind,{openEditor,api,el,field,control});
  const images=el('div',undefined,'branding-images');
  for(const {kind,title,url,uploaded} of [
    {kind:'logo',title:'İşletme logosu',url:profile.image,uploaded:profile.imageKind==='uploaded-logo'},
    {kind:'cover',title:'Kapak fotoğrafı',url:profile.coverImage,uploaded:Boolean(profile.coverImage)}
  ]){
    const card=el('section',undefined,'branding-image');
    const preview=el('div',undefined,'branding-preview '+kind);
    preview.setAttribute('aria-hidden','true');
    const valid=typeof url==='string' && (
      /^\/booking\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(url) ||
      /^\/api\/v1\/salons\/[a-z0-9-]+\/(?:logo|cover)\?v=[a-f0-9]{64}$/.test(url)
    );
    if(valid)preview.style.backgroundImage='url("'+url+'")';
    if(!uploaded && kind==='logo')preview.classList.add('default-logo');
    preview.hidden=!valid;
    card.append(el('h4',title),preview);
    const buttons=el('div',undefined,'team-actions');
    buttons.append(action(kind==='logo'?(url?'Logo değiştir':'Logo yükle'):(url?'Kapağı değiştir':'Kapak yükle'),()=>editImage(kind),'primary'));
    if(uploaded){
      const caption=kind==='logo'?'Varsayılan logoya dön':'Kapak fotoğrafını kaldır';
      buttons.append(action(caption,()=>openEditor(caption,[
        el('p',kind==='logo'?'Yüklediğiniz logo kaldırılacak.':'Müşteri kartı logo görünümüne dönecek.')
      ],()=>api('owner/'+kind,{method:'DELETE'}))));
    }
    card.append(buttons);images.append(card);
  }
  const mode=el('select');
  const logoMode=option('logo','İşletme logosu'),coverMode=option('cover','Kapak fotoğrafı');
  coverMode.disabled=!profile.coverImage;
  mode.append(logoMode,coverMode);
  mode.value=profile.cardMode==='cover'?'cover':'logo';
  const modeForm=el('form',undefined,'card-display');
  const save=el('button','Görünümü kaydet','button primary');
  save.type='submit';
  const status=el('p',undefined,'notice');status.setAttribute('role','status');
  modeForm.append(field('Müşteri kartında göster',mode),save,status);
  modeForm.onsubmit=async event=>{
    event.preventDefault();
    save.disabled=mode.disabled=true;
    try {
      await api('owner/card',{method:'PUT',body:{mode:mode.value}});
      profile.cardMode=mode.value;
      status.textContent='Müşteri kartı güncellendi.';
    } catch(error){status.textContent=error.message;}
    finally{save.disabled=mode.disabled=false;}
  };
  branding.append(images,modeForm);
  return branding;
}

function bookingModeSection(){
  const section=el('section',undefined,'booking-mode-settings');
  const title=el('h4','Telefonla randevu modu');
  title.id='owner-booking-mode-title';
  const content=el('div');
  section.append(title,
    el('p','Bu mod açıldığında müşteriler tüm şubelerde “İşletmeyi ara” düğmesini görür. Online randevu alma ve saat değiştirme kapanır. Mevcut randevular kurallarınıza göre iptal edilebilir ve ajandadan manuel randevu ekleyebilirsiniz.','muted'),
    content);

  async function load(){
    const activeToken=token;
    const placeholder=el('div',undefined,'booking-mode-placeholder loading-sheen');
    placeholder.setAttribute('aria-hidden','true');
    const loading=el('span','Randevu modu yükleniyor…','tr-phone-sr');
    loading.setAttribute('role','status');
    content.replaceChildren(loading,placeholder);
    try{
      const saved=await api('owner/booking-mode');
      if(section.isConnected && token===activeToken)render(saved);
    }catch(error){
      if(section.isConnected && token===activeToken)showState(content,error.message,load);
    }
  }

  function render(saved){
    const form=el('form',undefined,'booking-mode-form');
    const controls=el('fieldset');
    controls.setAttribute('aria-labelledby',title.id);
    const mode=checkbox('phoneOnly',saved.phoneOnly===true);
    mode.setAttribute('role','switch');
    const toggle=el('label',undefined,'booking-mode-switch');
    toggle.append(mode,el('span','Yalnızca telefonla randevu al'));
    const current=el('span',undefined,'booking-mode-current');
    function updateSavedMode(phoneOnly){
      current.textContent=phoneOnly?'Telefonla randevu açık':'Telefonla randevu kapalı';
      current.dataset.phoneOnly=String(phoneOnly);
    }
    updateSavedMode(mode.checked);
    const switchRow=el('div',undefined,'booking-mode-row');
    switchRow.append(toggle,current);
    const phone=control('phone',saved.phone ?? '','tel');
    phone.autocomplete='off';
    const phoneField=field('Randevu telefonu',phone);
    const number=halletPhone.mount(phone);
    phone.placeholder='212 555 12 34';
    const phoneHelp=el('p','Müşterilerin arayacağı numarayı girin.','muted');
    phoneHelp.id='owner-booking-mode-phone-help';
    phone.setAttribute('aria-describedby',phone.getAttribute('aria-describedby')+' '+phoneHelp.id);
    const updateRequired=()=>{phone.required=mode.checked;};
    mode.addEventListener('change',updateRequired);
    phone.addEventListener('input',updateRequired);
    phone.addEventListener('change',updateRequired);
    updateRequired();
    const save=el('button','Randevu modunu kaydet','button primary');
    save.type='submit';
    const status=el('p',undefined,'notice success');
    status.setAttribute('role','status');
    const error=el('p',undefined,'notice error');
    error.setAttribute('role','alert');
    controls.append(switchRow,phoneField,phoneHelp,save);
    form.append(controls,status,error);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(controls.disabled)return;
      const activeToken=token, restoreFocus=document.activeElement===save;
      status.textContent='Randevu modu kaydediliyor…';
      error.textContent='';
      controls.disabled=true;
      try{
        const result=await api('owner/booking-mode',{method:'PUT',body:{phoneOnly:mode.checked,phone:number.value()||null}});
        mode.checked=result.phoneOnly===true;
        number.set(result.phone);
        updateRequired();
        updateSavedMode(mode.checked);
        status.textContent=mode.checked?'Telefonla randevu modu açıldı.':'Telefonla randevu modu kapatıldı.';
      }catch(failure){
        status.textContent='';
        error.textContent=failure.message;
      }finally{
        controls.disabled=false;
        if(restoreFocus && activeView==='profile' && token===activeToken && form.isConnected &&
           document.activeElement===document.body)save.focus({preventScroll:true});
      }
    };
    content.replaceChildren(form);
  }

  void load();
  return section;
}

function appointmentPolicySection(){
  const section=el('section',undefined,'appointment-policy-settings');
  const content=el('div');
  section.append(el('h4','Randevu kuralları'),
    el('p','Müşterilerin tüm şubelerde randevularını ne zamana kadar iptal edebileceğini veya değiştirebileceğini belirleyin.','muted'),content);

  async function load(){
    const activeToken=token;
    showState(content,'Randevu kuralları yükleniyor…');
    try{
      const policy=await api('owner/appointment-policy');
      if(section.isConnected && token===activeToken)render(policy);
    }catch(error){
      if(section.isConnected && token===activeToken)showState(content,error.message,load);
    }
  }

  function render(policy){
    const form=el('form',undefined,'appointment-policy-form');
    const grid=el('div',undefined,'appointment-policy-grid');
    const settings=[['İptal','cancelNoticeMinutes','60'],['Değişiklik','changeNoticeMinutes','5']].map(([title,key,example])=>{
      const box=el('fieldset');
      const mode=el('select');
      mode.append(option('open','Müşteri yapabilir'),option('closed','Yalnızca işletme yapabilir'));
      const minutes=control(key,String(policy[key] ?? ''),'number');
      minutes.required=true;minutes.min='0';minutes.max='4294967295';minutes.step='1';minutes.placeholder=example;
      const minuteField=field('Randevudan en az kaç dakika önce?',minutes);
      const updateAvailability=()=>{minuteField.hidden=minutes.disabled=mode.value==='closed';};
      mode.value=policy[key]===null?'closed':'open';
      mode.onchange=updateAvailability;
      updateAvailability();
      box.append(el('legend',title),field('Çevrimiçi '+title.toLocaleLowerCase('tr'),mode),minuteField);
      grid.append(box);
      return {box,key,mode,minutes};
    });
    const inherited=el('p','Bazı şubelerde önceki süreler hâlâ geçerli. Kaydettiğiniz ayarlar tüm şubelerde uygulanır.','notice');
    inherited.hidden=!policy.usesBranchOverrides;
    const save=el('button','Kuralları kaydet','button primary');
    save.type='submit';
    const status=el('p',undefined,'muted');status.setAttribute('role','status');
    const error=el('p',undefined,'notice');error.setAttribute('role','alert');
    form.append(grid,el('p','60 dakika bir saattir. 0 dakika, randevu başlayana kadar işlem yapılabilmesini sağlar.','muted'),
      el('p','Kaydedilen kurallar mevcut ve yeni randevulara uygulanır.','muted'),inherited,save,status,error);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(save.disabled)return;
      const body=Object.fromEntries(settings.map(({key,mode,minutes})=>[key,mode.value==='closed'?null:minutes.valueAsNumber]));
      status.textContent='Kurallar kaydediliyor…';error.textContent='';
      save.disabled=true;for(const {box} of settings)box.disabled=true;
      try{
        await api('owner/appointment-policy',{method:'PUT',body});
        inherited.hidden=true;
        status.textContent='Kurallar tüm şubeler için kaydedildi.';
      }catch(failure){
        status.textContent='';error.textContent=failure.message;
      }finally{
        save.disabled=false;for(const {box} of settings)box.disabled=false;
      }
    };
    content.replaceChildren(form);
  }

  void load();
  return section;
}
function profileAddress(value) {
  const address=el('textarea');
  address.name='address';address.rows=3;address.maxLength=500;address.value=value || '';
  address.placeholder='Mahalle, sokak, kapı numarası';
  return address;
}
function editProfile(profile) {
  const name=control('name',profile.name),phone=control('phone','','tel'),address=profileAddress(profile.address);
  name.required=true;name.maxLength=160;
  name.placeholder='İşletme adını girin';
  name.oninput=()=>name.setCustomValidity(name.value && !name.value.trim()?'İşletme adını girin.':'');
  const phoneControl=field('Telefon',phone),number=halletPhone.mount(phone);
  number.set(profile.phone,{stored:true});
  openEditor('İşletme bilgilerini düzenle',[field('İşletme adı',name),phoneControl,field('İşletme adresi',address)],()=>api('owner/profile',{
    method:'PUT',body:{name:name.value.trim(),phone:number.value(),address:address.value}
  }));
  name.focus();
  name.select();
}
function editBranch(branch) {
  const name=control('name',branch.name),address=profileAddress(branch.address);
  name.required=true;name.maxLength=160;
  name.placeholder='Örn. Merkez';
  openEditor('Şube bilgilerini düzenle',[field('Şube adı',name),field('Şube adresi',address)],()=>api('owner/branch',{
    method:'PUT',body:{branchId:branch.id,name:name.value,address:address.value}
  }));
}
const staffPhotoPath=id=>'owner/staff/'+encodeURIComponent(id)+'/image';
function renderTeam() {
  teamPortraitsRequest?.abort();
  teamPortraitsRequest=new AbortController();
  const {signal}=teamPortraitsRequest;
  const target=byId('team-body'),list=el('ul',undefined,'record-list');
  const {limit,active}=staffCapacity();
  const capacity=limit==null?[]:[el('p',active+' / '+limit+' aktif personel','muted')];
  for(const person of overview.staff){
    const branches=overview.branches.filter(b=>person.branchIds.includes(b.id)).map(b=>b.name);
    const row=record(person.name,branches.join(' · ')||'Şube ataması yok',person.active?'Aktif':'Pasif',()=>editStaff(person));
    row.classList.add('team-person');
    const feedback=el('p','','team-photo-feedback');
    feedback.setAttribute('role','status');
    row.firstChild.append(feedback);
    let portrait=staffPortrait(person,signal);
    const actions=el('div',undefined,'team-person-actions');
    const photo=action('',()=>editStaffPhoto(person,photo,signal,message=>{
      const nextPortrait=staffPortrait(person,signal);
      portrait.replaceWith(nextPortrait);
      portrait=nextPortrait;
      labelPhoto();
      feedback.textContent=message;
    }));
    const labelPhoto=()=>{
      const label=person.imageVersion?'Fotoğrafı değiştir':'Fotoğraf ekle';
      photo.textContent=label;
      photo.setAttribute('aria-label',label+' · '+person.name);
    };
    labelPhoto();
    actions.append(row.lastChild,photo);
    row.prepend(portrait);
    row.append(actions);
    list.append(row);
  }
  const canManageAdmins=ownerAccess().canManageAdmins;
  byId('show-grants').hidden=!canManageAdmins;
  target.replaceChildren(...capacity,list.childElementCount?list:el('p','Personel kaydı yok.'));
  if(canManageAdmins)target.append(renderAdminGrants());
}
function staffPortrait(person,signal){
  const mark=el('span',undefined,'person-mark');
  mark.setAttribute('aria-hidden','true');
  mark.append(halletProfileAvatar.create());
  if(person.imageVersion)void load();
  return mark;

  async function load(){
    try{
      const png=await api(staffPhotoPath(person.id),{binary:true,signal});
      if(signal.aborted || !mark.isConnected || png.type!=='image/png' || !png.size)return;
      const image=el('img');image.alt='';image.decoding='async';
      const url=URL.createObjectURL(png);
      const release=()=>URL.revokeObjectURL(url);
      signal.addEventListener('abort',release,{once:true});
      try{
        image.src=url;
        await image.decode();
        if(!signal.aborted && mark.isConnected)mark.replaceChildren(image);
      }finally{
        signal.removeEventListener('abort',release);
        release();
      }
    }catch{ /* Keep the default portrait if the uploaded one cannot be loaded. */ }
  }
}
function renderAdminGrants() {
  const admin=el('section',undefined,'admin-list');
  admin.setAttribute('aria-labelledby','grants-title');
  const heading=el('h2','Yönetim yetkileri');
  heading.id='grants-title';heading.tabIndex=-1;
  admin.append(heading,el('p','Ajanda, Kasa ve Raporlar erişimini şube bazında ayarlayın. Yetkileri tanımlamak veya değiştirmek için Çok Şubeli paketinin etkin olması gerekir.','muted'));
  const grants=el('ul',undefined,'record-list admin-grants');
  for(const person of overview.adminMembers||[]){
    const row=el('li',undefined,'record admin-grant'),info=el('div',undefined,'admin-grant-info');
    row.dataset.membershipId=person.membershipId;
    const status=person.primary?'İlk yönetici':person.admin
      ?Array.isArray(person.permissions)?'Şube yetkili yönetici':'Tam erişim'
      :'Personel';
    info.append(el('h3',person.name),el('p',person.email),el('span',status,'badge'));
    if(person.self)info.append(el('span','Kendi hesabınız','admin-self'));
    if(person.admin && !person.primary && Array.isArray(person.permissions)){
      const permissions=el('ul',undefined,'admin-permissions');
      for(const grant of person.permissions){
        const branch=overview.branches.find(branch=>branch.active && String(branch.id)===String(grant.branchId));
        const labels=Object.entries(adminModules).filter(([module])=>grant[module]).map(([,label])=>label);
        if(!branch || labels.length===0)continue;
        const scope=el('li');scope.append(el('strong',branch.name),el('span',labels.join(' · ')));
        permissions.append(scope);
      }
      info.append(permissions.childElementCount?permissions:el('p','Etkin şube yetkisi yok.'));
    }
    row.append(info);
    if(!person.primary && !person.self){
      const actions=el('div',undefined,'admin-grant-actions');
      const editLabel=person.admin?'Yetkileri düzenle':'Yetki ver';
      const edit=action(editLabel,()=>editAdmin(person));
      edit.setAttribute('aria-label',person.name+' için '+editLabel.toLocaleLowerCase('tr'));
      actions.append(edit);
      if(person.admin){
        const revoke=action('Yetkiyi kaldır',()=>revokeAdmin(person),'secondary admin-revoke');
        revoke.setAttribute('aria-label',person.name+' için yetkiyi kaldır');
        actions.append(revoke);
      }
      row.append(actions);
    }
    grants.append(row);
  }
  admin.append(grants.childElementCount?grants:el('p','Aktif personel hesabı yok.'));
  return admin;
}
function staffCapacity(){
  return {limit:overview.entitlements?.staffLimit,active:overview.staff.filter(person=>person.active).length};
}
byId('show-grants').onclick=()=>byId('grants-title')?.focus();
const serviceSearchText=text=>text.toLocaleLowerCase('tr-TR').normalize('NFD').replace(/\p{M}/gu,'').replaceAll('ı','i');
const servicePhotoPath=id=>'owner/services/'+encodeURIComponent(id)+'/image';
let serviceCards;

function clearServiceCards({resetFilters=false}={}){
  if(serviceCards){
    serviceCards.observer?.disconnect();
    serviceCards.request.abort();
    for(const url of serviceCards.photoUrls)URL.revokeObjectURL(url);
    byId('services-body').replaceChildren();
    serviceCards=undefined;
  }
  if(resetFilters){
    byId('service-search').value='';
    byId('service-status').value='';
    byId('service-branch').replaceChildren(option('','Tümü'));
  }
}
function serviceMedia(service,scope){
  const media=el('div',undefined,'service-media');
  const image=el('img');image.alt='';image.loading='lazy';image.decoding='async';
  const fallback=globalThis.halletServiceArt?.fallback(service.name);
  if(fallback)image.src=fallback;
  else image.hidden=true;
  const caption=el('span',service.imageVersion?'Fotoğraf yükleniyor…':fallback?'Örnek fotoğraf':'Fotoğraf yok','service-image-label');
  media.append(image,caption);
  if(!service.imageVersion)return media;

  const retry=action('Yeniden dene',()=>void load(),'secondary service-image-retry');
  retry.setAttribute('aria-label',service.name+' fotoğrafını yeniden yükle');
  retry.hidden=true;
  media.append(retry);
  const {signal}=scope.request;
  async function load(){
    retry.hidden=true;
    caption.textContent='Fotoğraf yükleniyor…';
    try{
      const png=await api(servicePhotoPath(service.id),{binary:true,signal});
      if(signal.aborted)return;
      if(png.type!=='image/png' || !png.size)throw new Error('Fotoğraf açılamadı.');
      const url=URL.createObjectURL(png);
      scope.photoUrls.add(url);
      image.src=url;image.hidden=false;
      caption.textContent='İşletme fotoğrafı';
    }catch{
      if(signal.aborted)return;
      caption.textContent='Fotoğraf yüklenemedi';
      retry.hidden=false;
    }
  }
  if(scope.observer){
    scope.pending.set(media,load);
    scope.observer.observe(media);
  }else void load();
  return media;
}
function updateServiceFilters(){
  if(!serviceCards)return;
  const search=serviceSearchText(byId('service-search').value.trim());
  const branch=byId('service-branch').value;
  const status=byId('service-status').value;
  let shown=0;
  for(const row of serviceCards.rows){
    const branchMatches=!branch||row.offers.some(offer=>offer.branchId===branch);
    const statusMatches=!status||row.active===(status==='active');
    row.card.hidden=!branchMatches||!statusMatches||!row.searchText.includes(search);
    if(row.card.hidden)continue;
    shown++;
    for(const offer of row.offers)offer.node.hidden=Boolean(branch&&offer.branchId!==branch);
  }
  byId('service-results').textContent=shown+' hizmet';
  serviceCards.empty.hidden=Boolean(shown);
}
function renderServices(){
  clearServiceCards();
  const target=byId('services-body');
  const hasServices=overview.services.length>0;
  byId('service-filters').hidden=!hasServices;
  byId('service-results').textContent='';
  if(!hasServices){
    const empty=el('div',undefined,'service-empty');
    empty.append(el('h3','Henüz hizmet eklenmedi'),el('p','İlk hizmetinizi ekleyip sunulduğu şubeyi, süresini ve fiyatını belirleyin.'));
    target.replaceChildren(empty);
    return;
  }
  refreshOptions('service-branch',{all:true,allLabel:'Tümü'});
  const branches=new Map(overview.branches.map(branch=>[String(branch.id),branch]));
  const list=el('ul',undefined,'service-grid');
  const empty=el('div',undefined,'service-empty');
  empty.append(el('h3','Eşleşen hizmet yok'),el('p','Başka bir hizmet adı deneyin veya filtreleri temizleyin.'),
    action('Filtreleri temizle',()=>{
      for(const id of ['service-search','service-branch','service-status'])byId(id).value='';
      updateServiceFilters();
      byId('service-search').focus();
    }));
  const scope=serviceCards={request:new AbortController(),photoUrls:new Set(),pending:new Map(),rows:[],empty};
  if('IntersectionObserver' in window)scope.observer=new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(!entry.isIntersecting||scope.request.signal.aborted)continue;
      scope.observer.unobserve(entry.target);
      const load=scope.pending.get(entry.target);
      scope.pending.delete(entry.target);
      if(load)void load();
    }
  },{rootMargin:'160px'});
  for(const service of overview.services){
    const card=el('li',undefined,'service-card');card.dataset.serviceId=service.id;
    const body=el('div',undefined,'service-card-body');
    const title=el('div',undefined,'service-card-title');
    title.append(el('h3',service.name),el('span',service.active?'Aktif':'Pasif','service-status '+(service.active?'is-active':'is-inactive')));
    body.append(title);
    if(service.description)body.append(el('p',service.description,'service-description'));

    const offerList=el('ul',undefined,'service-offers');
    const offers=service.offers.map(offer=>{
      const branchId=String(offer.branchId);
      const branch=branches.get(branchId);
      const node=el('li',undefined,'service-offer');
      const details=el('div',undefined,'service-offer-details');
      const amount=globalThis.bookingApi.price({...offer,currency:offer.currency??'TRY'});
      details.append(el('span',offer.durationMinutes+' dk'),el('strong',amount));
      const location=el('div',undefined,'service-offer-branch');
      location.append(el('strong',branch?.name||'Şube'));
      if(!offer.active||(branch&&!branch.active))location.append(el('span','Pasif','service-offer-inactive'));
      node.append(location,details);
      offerList.append(node);
      return {branchId,node};
    });
    body.append(offers.length?offerList:el('p','Bu hizmet için şube tanımlanmadı.','service-no-offers'));
    const actions=el('div',undefined,'service-card-actions');
    const edit=action('Düzenle',()=>editService(service),'secondary');
    edit.dataset.serviceAction='edit';
    edit.setAttribute('aria-label',service.name+' hizmetini düzenle');
    const photoLabel=service.imageVersion?'Fotoğrafı değiştir':'Fotoğraf ekle';
    const photo=action(photoLabel,()=>editServicePhoto(service),'secondary service-photo-action');
    photo.dataset.serviceAction='photo';
    photo.setAttribute('aria-label',photoLabel+' · '+service.name);
    actions.append(edit,photo);
    card.append(serviceMedia(service,scope),body,actions);
    list.append(card);
    scope.rows.push({card,offers,active:service.active,searchText:serviceSearchText(service.name+' '+(service.description||''))});
  }
  target.replaceChildren(list,empty);
  updateServiceFilters();
}
byId('service-search').oninput=updateServiceFilters;
byId('service-branch').onchange=byId('service-status').onchange=updateServiceFilters;
const editor=byId('editor');
function openEditor(title,nodes,save,{label="Kaydet",cancelLabel,disabled=false,onSaved,danger=false,hideSave=false,setupStep}={}){
  byId('editor-title').textContent=title;
  byId('editor-error').textContent='';
  clearSetupEditorLoading();
  byId('editor-inputs').replaceChildren(...nodes);
  byId('save-editor').textContent=label;
  byId('save-editor').hidden=hideSave;
  byId('cancel-editor').textContent=cancelLabel ?? (hideSave?'Kapat':'Vazgeç');
  byId('save-editor').classList.toggle('danger',danger);
  editorSave=save;
  editorOnSaved=onSaved;
  editorSetupStep=setupStep;
  let blocked=disabled;
  const setSaveDisabled=value=>{
    blocked=Boolean(value);
    byId('save-editor').disabled=saving||blocked;
  };
  setSaveDisabled(disabled||hideSave);
  byId('editor-form').restoreSave=()=>setSaveDisabled(blocked);
  if(!editor.open)editor.showModal();
  if(hideSave)byId('cancel-editor').focus();
  return {setSaveDisabled,setLabel:value=>{byId('save-editor').textContent=value;}};
}
for(const id of ['close-editor','cancel-editor'])byId(id).onclick=()=>{if(!saving)editor.close();};
editor.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
editor.addEventListener('close',()=>{if(!editor.open)clearSetupEditorLoading();});
byId('editor-form').onsubmit=async event=>{
  event.preventDefault();
  if(saving || byId('save-editor').disabled)return;
  const save=editorSave,onSaved=editorOnSaved,setupStep=editorSetupStep;
  const previousFocus=document.activeElement;
  const fields=byId('editor-fields');
  let finishLoading,saveFailed=false;
  saving=true;byId('save-editor').disabled=true;
  byId('cancel-editor').disabled=byId('close-editor').disabled=true;
  fields.disabled=true;
  byId('editor-error').textContent='';
  try{
    if(setupStep){
      finishLoading=showSetupSaveSkeleton(fields,setupStep);
      byId('setup-editor-status').textContent=setupStep==='staff'?'Personel kaydediliyor…':'Hizmet kaydediliyor…';
    }
    const result=await save();
    if(editorSave!==save || !editor.open)return;
    editor.close();
    if(onSaved)await onSaved(result);
    else {
      await loadOverview();
      if(overview){byId('workspace-status').textContent='Değişiklik kaydedildi.';byId('workspace-title').focus();}
    }
  }catch(error){
    saveFailed=true;
    if(editorSave===save && editor.open)byId('editor-error').textContent=error.message;
  }
  finally{
    finishLoading?.();
    if(setupStep && editorSave===save)clearSetupEditorLoading();
    saving=false;byId('editor-form').restoreSave();
    byId('cancel-editor').disabled=byId('close-editor').disabled=false;
    fields.disabled=false;
    if(setupStep && saveFailed && editorSave===save && editor.open && editor.contains(previousFocus) &&
      (document.activeElement===document.body || document.activeElement===editor))previousFocus.focus({preventScroll:true});
  }
};
function editAdmin(person){
  const branches=overview.branches.filter(branch=>branch.active);
  const title=person.admin?'Yönetim yetkilerini düzenle':'Yönetim yetkisi ver';
  const member=el('p',person.name,'admin-editor-member');
  if(branches.length===0){
    openEditor(title,[member,el('p','Yetki verilebilecek aktif şube yok.')],null,{hideSave:true});
    return;
  }
  const current=new Map((person.permissions ?? []).map(row=>[String(row.branchId),row]));
  const cards=el('div',undefined,'admin-scope-list');
  const choices=branches.map(branch=>{
    const branchId=String(branch.id), grant=current.get(branchId);
    const group=el('fieldset',undefined,'editor-group admin-scope');
    const fields=el('div',undefined,'admin-scope-modules');
    group.append(el('legend',branch.name),fields);
    const inputs=Object.entries(adminModules).map(([module,label])=>{
      const input=checkbox(module,grant?.[module]===true);
      fields.append(field(label,input));
      return [module,input];
    });
    cards.append(group);
    return {branchId,inputs};
  });
  const help=person.admin && !Array.isArray(person.permissions)
    ?'İşaretlediğiniz şube ve bölümler bu hesabın mevcut tam erişiminin yerini alır.'
    :'En az bir şube için erişim verilecek bölümleri seçin.';
  const hasSelection=()=>choices.some(({inputs})=>inputs.some(([,input])=>input.checked));
  const reload=action('Güncel yetkileri yükle',()=>{
    editor.close();
    void refreshAdminGrant(person);
  },'secondary admin-reload');
  reload.hidden=true;
  const {setSaveDisabled}=openEditor(title,[member,el('p',help,'muted'),cards,reload],async ()=>{
    const permissions=choices
      .filter(({inputs})=>inputs.some(([,input])=>input.checked))
      .map(({branchId,inputs})=>({branchId,...Object.fromEntries(inputs.map(([module,input])=>[module,input.checked]))}));
    try{
      return await api('owner/admins',{method:'PUT',body:{
        membershipId:person.membershipId,admin:true,permissions,expectedVersion:person.permissionVersion
      }});
    }catch(error){
      reload.hidden=error.status!==409;
      throw error;
    }
  },{label:'Yetkileri kaydet',disabled:!hasSelection(),onSaved:()=>refreshAdminGrant(person,'Yönetim yetkileri kaydedildi.')});
  cards.addEventListener('change',()=>setSaveDisabled(!hasSelection()));
  choices[0].inputs[0][1].focus({preventScroll:true});
}
function revokeAdmin(person){
  openEditor('Yönetim yetkisini kaldır',[
    el('p',person.name+' yönetim paneline erişimini kaybedecek. Kişisel ajandasına erişmeye devam edecek.')
  ],()=>api('owner/admins',{method:'PUT',body:{membershipId:person.membershipId,admin:false}}),
  {label:'Yetkiyi kaldır',danger:true,onSaved:()=>refreshAdminGrant(person,'Yönetim yetkisi kaldırıldı.')});
  byId('cancel-editor').focus({preventScroll:true});
}
async function refreshAdminGrant(person,message){
  if(!await loadOverview() || activeView!=='team')return;
  byId('workspace-status').textContent=message ?? '';
  const row=[...byId('team-body').querySelectorAll('[data-membership-id]')].find(row=>row.dataset.membershipId===String(person.membershipId));
  (row?.querySelector('button') || byId('grants-title'))?.focus({preventScroll:true});
}
function editStaff(person,setup){
  const name=control('name',person?.name);name.required=true;name.maxLength=160;name.placeholder='Ad ve soyad';
  const {limit,active:activeCount}=staffCapacity();
  const activationBlocked=!person?.active && limit!=null && activeCount>=limit;
  const active=checkbox('active',person?.active??!activationBlocked);
  active.disabled=activationBlocked;
  const group=el('fieldset',undefined,'editor-group');group.append(el('legend','Görevli şubeler'));
  const branches=overview.branches.map(branch=>{
    const input=checkbox('branch',person?.branchIds.includes(branch.id)??(setup?.branchId===String(branch.id)));input.value=branch.id;
    group.append(field(branch.name,input));return input;
  });
  const fields=[field('Personel adı',name),field('Aktif personel',active)];
  if(activationBlocked)fields.push(el('p','Paketinizin aktif personel sınırına ulaştınız. Yeni bir kişiyi etkinleştirmek için önce başka bir personeli pasife alın.','muted'));
  openEditor(person?'Personeli düzenle':'Personel ekle',[...fields,group],()=>api('owner/staff',{method:'PUT',
    body:{id:person?.id,name:name.value.trim(),active:active.checked,branchIds:branches.filter(b=>b.checked).map(b=>b.value)}
  }),{setupStep:ownerSetupStep==='staff'?'staff':undefined,onSaved:setup?afterOnboardingEditorSave:undefined});
  if(setup)name.focus();
}
function editService(service,setup){
  if(!canOpenView('services'))return;
  const name=control('name',service?.name);name.required=true;name.maxLength=160;name.placeholder='Örn. Saç kesimi';
  const description=el('textarea');
  description.id='service-description';description.name='description';description.rows=3;
  description.value=service?.description??'';
  const originalDescription=description.value;
  const descriptionChanged=()=>description.value!==originalDescription;
  description.setAttribute('aria-describedby','service-description-hint');
  description.oninput=()=>description.setCustomValidity(descriptionChanged()&&[...description.value.trim()].length>280?'Açıklama en fazla 280 karakter olabilir.':'');
  const descriptionHint=el('p','İsteğe bağlı. Randevu sayfanızda görünür. En fazla 280 karakter.','service-editor-hint');
  descriptionHint.id='service-description-hint';
  const active=checkbox('active',service?.active??true);
  const offers=overview.branches.map(branch=>{
    const offer=service?.offers.find(o=>o.branchId===branch.id);
    const group=el('fieldset',undefined,'editor-group');group.append(el('legend',branch.name));
    const setupBranch=setup?.branchId===String(branch.id);
    const enabled=checkbox('offer',offer?.active??setupBranch),duration=control('duration',offer?.durationMinutes??30,'number');
    duration.min='1';duration.max='65535';duration.required=true;duration.placeholder='Örn. 30';
    const mode=el('select');mode.append(option('fixed','Sabit fiyat'),option('from','Başlangıç fiyatı'),option('quote','Salondan öğren'));mode.value=offer?.priceMode||'quote';
    const price=control('price',offer?.price??'','number');price.min='0';price.max='9999999999.99';price.step='0.01';price.required=true;price.placeholder='Örn. 500';
    const priceField=field('Fiyat ('+(offer?.currency??'TRY')+')',price),options=el('div',undefined,'offer-options');
    const staff=overview.staff.filter(s=>s.branchIds.includes(branch.id)).map(s=>{
      const input=checkbox('staff',offer?.staffIds.includes(s.id)??(setupBranch&&setup.resourceId===String(s.id)));input.value=s.id;
      return {input,label:field(s.name+(s.active?'':' (pasif)'),input)};
    });
    const staffGroup=el('fieldset',undefined,'staff-options');staffGroup.append(el('legend','Hizmeti veren kuaförler'),...staff.map(s=>s.label));
    if(!staff.length)staffGroup.append(el('p','Bu şubeye atanmış kuaför yok.'));
    options.append(field('Süre (dakika)',duration),field('Fiyatlandırma',mode),priceField,staffGroup);
    const sync=()=>{options.hidden=!enabled.checked;duration.disabled=mode.disabled=staffGroup.disabled=!enabled.checked;price.disabled=!enabled.checked||mode.value==='quote';priceField.hidden=mode.value==='quote';};
    enabled.onchange=mode.onchange=sync;sync();group.append(field('Bu şubede sun',enabled),options);
    return {group,read:()=>!enabled.checked&&!offer?null:{
      branchId:branch.id,durationMinutes:enabled.checked?Number(duration.value):offer.durationMinutes,
      priceMode:enabled.checked?mode.value:offer.priceMode,price:enabled.checked?(mode.value==='quote'?null:price.value):offer.price,
      active:enabled.checked,staffIds:staff.filter(s=>s.input.checked).map(s=>s.input.value)
    }};
  });
  const activeToken=token;
  openEditor(service?'Hizmeti düzenle':'Hizmet ekle',[
    field('Hizmet adı',name),field('Açıklama',description),descriptionHint,field('Aktif hizmet',active),...offers.map(o=>o.group)
  ],()=>api('owner/services',{
    method:'PUT',body:{
      id:service?.id,name:name.value.trim(),active:active.checked,offers:offers.map(o=>o.read()).filter(Boolean),
      ...(descriptionChanged()?{description:description.value.trim()}:{})
    }
  }),{setupStep:ownerSetupStep==='service'?'service':undefined,onSaved:setup?afterOnboardingEditorSave:async result=>{
    if(token!==activeToken||!await loadOverview())return;
    byId('workspace-status').textContent='Hizmet kaydedildi.';
    if(activeView==='services')focusServiceAction(result.id,'edit');
  }});
  name.focus({preventScroll:true});
}
function focusServiceAction(serviceId,actionName){
  const card=serviceCards?.rows.find(row=>row.card.dataset.serviceId===String(serviceId))?.card;
  const target=card&&!card.hidden?card.querySelector('[data-service-action="'+actionName+'"]'):byId('services-title');
  target?.focus({preventScroll:true});
}
function editServicePhoto(service){
  if(!canOpenView('services'))return;
  const activeToken=token;
  const path=servicePhotoPath(service.id);
  const updatePhoto=(result,message)=>{
    if(token!==activeToken||!canOpenView('services'))return;
    const current=overview.services.find(row=>row.id===service.id);
    if(!current)return;
    current.imageVersion=result.imageVersion;
    byId('workspace-status').textContent=message;
    if(activeView==='services'){
      renderServices();
      focusServiceAction(service.id,'photo');
    }
  };
  let remove;
  if(service.imageVersion){
    remove=action('Fotoğrafı kaldır',()=>{
      openEditor('Hizmet fotoğrafını kaldır',[
        el('p',service.name+' için yüklediğiniz fotoğraf kaldırılacak. Randevu sayfasında örnek fotoğraf kullanılacak.')
      ],()=>api(path,{method:'DELETE',body:{}}),{
        label:'Fotoğrafı kaldır',danger:true,onSaved:result=>updatePhoto(result,'Hizmet fotoğrafı kaldırıldı.')
      });
      byId('cancel-editor').focus({preventScroll:true});
    },'quiet service-photo-remove');
    remove.id='remove-service-image';
  }
  editBusinessImage('service',{openEditor,api,el,field,control,path,remove,
    onSaved:result=>updatePhoto(result,'Hizmet fotoğrafı kaydedildi.')});
}
function editStaffPhoto(person,trigger,signal,onSaved){
  if(activeView!=='team' || !canOpenView('team') || signal.aborted || editor.open)return;
  const activeToken=token,activeOverview=overview;
  const path=staffPhotoPath(person.id);
  const sameTeam=()=>token===activeToken && overview===activeOverview && canOpenView('team');
  const visibleTeam=()=>sameTeam() && activeView==='team' && !signal.aborted;
  async function save(path,options){
    if(!visibleTeam())throw new Error('Ekip ekranını yeniden açıp tekrar deneyin.');
    const result=await api(path,options);
    const version=result?.imageVersion;
    const deleted=options.method==='DELETE';
    if(result?.saved!==true || (deleted?version!==null:typeof version!=='string'||!version)){
      throw new Error('Fotoğraf işlemi doğrulanamadı. Ekip ekranını yeniden açıp tekrar deneyin.');
    }
    return result;
  }
  function updatePhoto({imageVersion},message){
    if(!sameTeam())return;
    person.imageVersion=imageVersion;
    if(visibleTeam())onSaved(message);
  }
  editor.addEventListener('close',()=>{
    if(!editor.open && visibleTeam())trigger.focus({preventScroll:true});
  },{once:true});
  let remove;
  if(person.imageVersion){
    remove=action('Fotoğrafı kaldır',()=>{
      openEditor('Personel fotoğrafını kaldır',[
        el('p',person.name+' için yüklenen fotoğraf kaldırılacak. Randevu sayfasında baş harfleri görünecek.')
      ],()=>save(path,{method:'DELETE',body:{}}),{
        label:'Fotoğrafı kaldır',danger:true,onSaved:result=>updatePhoto(result,'Personel fotoğrafı kaldırıldı.')
      });
      byId('cancel-editor').focus({preventScroll:true});
    },'quiet team-photo-remove');
  }
  editBusinessImage('staff',{openEditor,api:save,el,field,control,path,remove,
    onSaved:result=>updatePhoto(result,'Personel fotoğrafı kaydedildi.')});
}
byId('add-staff').onclick=()=>editStaff();
byId('add-service').onclick=()=>editService();
async function openOnboardingStep(step,setup){
  const view={hours:'hours',staff:'team',shift:'shifts',service:'services'}[step];
  if(!canOpenView(view))return;
  const addStaff=step==='staff'&&!overview.staff.length;
  const addService=step==='service'&&setup.resourceId&&!overview.services.length;
  let ready;
  if(step==='hours'){
    const branch=byId('hours-branch');
    const branchChanged=branch.value!==String(setup.branchId);
    if(activeView!==view||branchChanged||byId('hours-form').hidden){
      branch.value=setup.branchId;
      ready=showView(view,true,{reload:branchChanged,setupStep:step});
    }else{
      ownerSetupStep=step;
      byId(viewHeadings[view]).focus({preventScroll:true});
    }
  }else ready=showView(view,!(addStaff||addService),{shiftSelection:step==='shift'?setup:undefined,setupStep:step});
  const selectedViewLoad=viewLoadNumber;
  if(ready){
    byId('overview-state').scrollIntoView({block:'start'});
    await ready;
  }
  if(selectedViewLoad!==viewLoadNumber || activeView!==view || !overview || byId(view).hidden)return;
  if(addStaff || addService)void openSetupEditor(step,setup,selectedViewLoad);
  else byId(view).scrollIntoView({block:'start'});
}

function clearSetupEditorLoading(){
  byId('editor-inputs').removeAttribute('aria-busy');
  byId('setup-editor-status').textContent='';
}

function setupFormSkeleton(step){
  const skeleton=el('div',undefined,'setup-editor-skeleton loading-sheen');
  skeleton.setAttribute('aria-hidden','true');
  const shapes={
    staff:['input','toggle','group'],
    service:['input','textarea','toggle','group'],
    hours:['group',...Array(7).fill('schedule')],
    shift:Array(7).fill('schedule')
  }[step];
  for(const shape of shapes){
    const row=el('div',undefined,'setup-editor-skeleton-row setup-editor-skeleton-'+shape);
    row.append(el('span'),el('span'));
    skeleton.append(row);
  }
  return skeleton;
}

function showSetupSaveSkeleton(fields,step){
  const skeleton=setupFormSkeleton(step);
  skeleton.dataset.setupSaving=step;
  skeleton.style.minBlockSize=fields.getBoundingClientRect().height+'px';
  fields.before(skeleton);
  fields.hidden=true;
  return ()=>{
    fields.hidden=false;
    skeleton.remove();
  };
}

async function openSetupEditor(step,setup,selectedViewLoad){
  const staff=step==='staff';
  const title=staff?'Personel ekle':'Hizmet ekle';
  const skeleton=setupFormSkeleton(step);
  skeleton.dataset.setupEditor=step;
  openEditor(title,[skeleton],null,{hideSave:true,cancelLabel:'Vazgeç'});
  byId('editor-inputs').setAttribute('aria-busy','true');
  byId('setup-editor-status').textContent=(staff?'Personel':'Hizmet')+' formu hazırlanıyor.';
  // Let the dialog paint before building its fields from the loaded setup data.
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(!editor.open || !skeleton.isConnected)return;
  if(selectedViewLoad!==viewLoadNumber){editor.close();return;}
  try{
    if(staff)editStaff(undefined,setup);
    else editService(undefined,setup);
  }catch{
    const retry=action('Yeniden dene',()=>openSetupEditor(step,setup,selectedViewLoad),'secondary');
    openEditor(title,[retry],null,{hideSave:true});
    byId('editor-error').textContent='Form hazırlanamadı.';
    retry.focus();
  }
}
async function afterOnboardingEditorSave(){
  if(!await loadOverview())return;
  byId('workspace-status').textContent='Değişiklik kaydedildi.';
  byId(byId('owner-onboarding').hidden?'workspace-title':'owner-onboarding-title').focus();
}
const minuteText=value=>String(Math.floor(value/60)).padStart(2,'0')+':'+String(value%60).padStart(2,'0');
const shortWeekdays=['Pzt','Sal','Çar','Per','Cum','Cmt','Paz'];

function clearHoursFeedback(){
  byId('hours-error').textContent=byId('hours-note').textContent='';
  for(const input of byId('hours-list').querySelectorAll('[aria-invalid]')){
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }
}

function updateHoursSummary(){
  const days=[...byId('hours-list').children];
  const openCount=days.filter(day=>day.dataset.open==='true').length;
  const count=byId('hours-week-count'),message=openCount+' gün açık · '+(days.length-openCount)+' gün kapalı';
  if(count.textContent!==message)count.textContent=message;
  for(const [index,button] of [...byId('hours-week-days').querySelectorAll('button')].entries()){
    const open=days[index].dataset.open==='true';
    button.classList.toggle('is-open',open);
    button.setAttribute('aria-label',weekdays[index]+' · '+(open?'Açık':'Kapalı'));
  }
}

function hoursDay(name,weekday,intervals){
  const day=el('fieldset',undefined,'branch-hours-day');
  day.dataset.weekday=weekday;
  const title=el('h3',name);title.tabIndex=-1;
  const status=el('span',undefined,'branch-hours-pill');
  const label=el('div',undefined,'branch-hours-day-label');label.append(title,status);
  const editor=el('fieldset',undefined,'branch-hours-intervals');
  const rows=el('div',undefined,'branch-hours-rows');
  const editArea=el('div',undefined,'branch-hours-edit');
  const add=action('Aralık ekle',()=>{
    clearHoursFeedback();
    addInterval('','').focus();
  },'quiet branch-hours-add');
  add.setAttribute('aria-label',name+' gününe aralık ekle');
  const toggle=action('',()=>{
    clearHoursFeedback();
    setOpen(day.dataset.open!=='true');
    updateHoursSummary();
  },'secondary branch-hours-toggle');
  toggle.dataset.dayToggle='';

  function numberRows(){
    for(const [index,row] of [...rows.children].entries()){
      const suffix=rows.children.length>1?' '+(index+1):'';
      row.children[0].firstChild.textContent='Açılış'+suffix;
      row.children[1].firstChild.textContent='Kapanış'+suffix;
      row.lastChild.hidden=rows.children.length===1;
      row.lastChild.setAttribute('aria-label',name+' · '+(index+1)+'. aralığı kaldır');
    }
  }

  function addInterval(start,end){
    const row=el('div',undefined,'branch-hours-interval');
    const from=control('start',start),to=control('end',end);
    from.placeholder='09:00';to.placeholder='18:00';
    for(const input of [from,to]){
      input.required=true;
      input.maxLength=5;
      input.autocomplete='off';
    }
    const remove=action('Kaldır',()=>{
      clearHoursFeedback();
      row.remove();
      numberRows();
      add.focus();
    },'quiet branch-hours-remove');
    row.append(field('',from),field('',to),remove);
    rows.append(row);
    numberRows();
    return from;
  }

  function setOpen(open){
    day.dataset.open=String(open);
    editArea.hidden=editor.disabled=!open;
    status.textContent=open?'Açık':'Kapalı';
    toggle.textContent=open?'Günü kapat':'Günü aç';
    toggle.setAttribute('aria-label',name+' gününü '+(open?'kapat':'aç'));
    if(open && !rows.childElementCount)addInterval('09:00','18:00');
  }

  for(const {startMinute,endMinute} of intervals)addInterval(minuteText(startMinute),minuteText(endMinute));
  editor.append(el('legend','Çalışma aralıkları','sr-only'),rows,add);
  editArea.append(editor);
  day.append(el('legend',name,'sr-only'),label,editArea,toggle);
  setOpen(intervals.length>0);
  return day;
}

function renderHours(hours){
  const days=weekdays.map((name,weekday)=>hoursDay(name,weekday,hours.filter(entry=>Number(entry.weekday)===weekday)));
  byId('hours-list').replaceChildren(...days);
  byId('hours-week-days').replaceChildren(...days.map((day,index)=>{
    const item=el('li');
    const button=action(shortWeekdays[index],()=>day.querySelector('h3').focus(),'branch-hours-day-jump');
    item.append(button);
    return item;
  }));
  updateHoursSummary();
  byId('hours-state').replaceChildren();
  byId('hours-form').hidden=false;
}

function loadingHours(target){
  const state=el('div',undefined,'branch-hours-loading');
  const status=el('p','Şube saatleri yükleniyor…');
  status.setAttribute('role','status');
  state.append(status);
  for(let row=0;row<3;row++){
    const placeholder=el('span',undefined,'branch-hours-placeholder loading-sheen');
    placeholder.setAttribute('aria-hidden','true');
    state.append(placeholder);
  }
  target.replaceChildren(state);
}

async function loadHours(){
  const version=++requestNumber,branchId=byId('hours-branch').value;
  byId('hours-form').hidden=true;
  clearHoursFeedback();
  const target=byId('hours-state');
  if(!branchId){showState(target,'Düzenlenecek şube yok.');return;}
  const retryFocused=target.contains(document.activeElement);
  loadingHours(target);
  try{
    const data=await api('owner/hours?'+new URLSearchParams({branchId}));
    if(version!==requestNumber || activeView!=='hours')return;
    renderHours(data.hours);
    if(retryFocused && document.activeElement===document.body)byId('hours-branch').focus();
  }catch(error){
    if(version!==requestNumber || activeView!=='hours')return;
    showState(target,error.message,loadHours);
    if(retryFocused && document.activeElement===document.body)target.querySelector('button')?.focus();
  }
}

function invalidHours(input,message){
  input.setAttribute('aria-invalid','true');
  input.setAttribute('aria-describedby','hours-error');
  input.focus();
  throw new Error(message);
}

function parseHoursTime(input){
  const value=input.value.trim();
  if(!/^(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00)$/.test(value))invalidHours(input,'Saatleri 09:00 biçiminde girin.');
  const [hour,minute]=value.split(':').map(Number);
  return hour*60+minute;
}

function readBranchHours(){
  const hours=[];
  for(const day of byId('hours-list').querySelectorAll('[data-open="true"]')){
    const intervals=[...day.querySelectorAll('.branch-hours-interval')].map(row=>{
      const [from,to]=row.querySelectorAll('input');
      const startMinute=parseHoursTime(from),endMinute=parseHoursTime(to);
      if(startMinute>=endMinute)invalidHours(to,'Kapanış saati açılış saatinden sonra olmalı.');
      return {from,startMinute,endMinute};
    }).sort((left,right)=>left.startMinute-right.startMinute);
    for(const [index,{from,startMinute,endMinute}] of intervals.entries()){
      if(index>0 && startMinute<intervals[index-1].endMinute)invalidHours(from,'Aynı güne ait çalışma aralıkları çakışamaz.');
      hours.push({weekday:Number(day.dataset.weekday),startMinute,endMinute});
    }
  }
  return hours;
}

byId('hours-branch').onchange=loadHours;
byId('hours-form').oninput=clearHoursFeedback;
byId('hours-form').onsubmit=async event=>{
  event.preventDefault();
  const branch=byId('hours-branch'),fields=byId('hours-fields'),button=byId('save-hours');
  if(button.disabled)return;
  clearHoursFeedback();
  const branchId=branch.value,activeToken=token;
  const restoreSaveFocus=document.activeElement===button;
  let finishLoading;
  try{
    const hours=readBranchHours();
    branch.disabled=fields.disabled=button.disabled=true;
    if(ownerSetupStep==='hours'){
      finishLoading=showSetupSaveSkeleton(fields,'hours');
      byId('hours-status').textContent='Şube saatleri kaydediliyor…';
    }
    const data=await api('owner/hours',{method:'PUT',body:{branchId,hours}});
    if(token!==activeToken)return;
    if(overview && activeView==='hours' && branch.value===branchId){
      requestNumber++;
      renderHours(data.hours);
      byId('hours-note').textContent='Saatler kaydedildi.';
    }
    void ownerOnboarding.refresh();
  }catch(error){
    if(token===activeToken)byId('hours-error').textContent=error.message;
  }finally{
    finishLoading?.();
    if(finishLoading)byId('hours-status').textContent='';
    branch.disabled=fields.disabled=button.disabled=false;
    if(restoreSaveFocus && token===activeToken && activeView==='hours' && document.activeElement===document.body)button.focus({preventScroll:true});
  }
};
const announcements=halletAnnouncementFeed.mount({
  audience:'business',
  fetchPage:(query,signal)=>api('owner/announcements'+query,{signal})
});
const support=halletOwnerSupport.mount(byId('support'),{
  request:api,
  readBusiness:()=>slug||byId('slug').value.trim()
});
const levels=halletOwnerLevels.mount(byId('levels'),{request:api});
const market=halletOwnerMarket.mount(byId('market'),{request:api});
const domains=halletOwnerDomains.mount(byId('domains'),{request:api,readBusiness:()=>slug||byId('slug').value.trim()});
const campaigns=halletOwnerCampaigns.mount(byId('campaigns'),{request:api,readOverview:()=>overview,openEditor});
const telegram=halletTelegram.mount(byId('telegram-body'),{request:api,path:'owner/telegram',manage:true});
const ownerOnboarding=createOwnerOnboarding({
  root:byId('owner-onboarding'),byId,el,action,api,deferKey:'hallet.owner.onboarding.defer.'+slug,
  onStep:openOnboardingStep,
  onComplete:()=>{
    byId('workspace-status').textContent='İşletme kurulumu tamamlandı.';
    byId(byId('owner-booking-share').hidden?'workspace-title':'owner-booking-share-title').focus();
  }
});
const supportGoogleKey='hallet.owner.support-return.'+slug;
const supportGoogleState=new URLSearchParams(location.search).get('google');
if(slug && ['ready','error'].includes(supportGoogleState)){
  try{
    const previous=JSON.parse(sessionStorage.getItem(supportGoogleKey));
    sessionStorage.removeItem(supportGoogleKey);
    if(previous && /^([1-9]\d{0,19})$/.test(previous.id) && Date.now()-previous.savedAt<20*60*1000){
      halletOwnerSupport.writeTicketUrl(previous.id);
      activeView='support';
    }
  }catch{ /* The panel can still open without tab storage. */ }
}
byId('google-entry').addEventListener('click',()=>{
  const id=halletOwnerSupport.ticketFromUrl();
  if(!slug || !id)return;
  try{sessionStorage.setItem(supportGoogleKey,JSON.stringify({id,savedAt:Date.now()}));}catch{}
},{capture:true});
const account=mountHalletAccount({
  panel:'owner',
  loginLoading,
  readSlug:()=>slug||byId('slug').value.trim(),
  readToken:()=>token,
  onLogin:result=>acceptOwnerLogin(result),
  onLogout:signOut
});
let restoring=false, restoreAgain=false;
function showOwnerLogin(){
  const opening=byId('login').hidden;
  clearOwnerLoading();
  byId('workspace').hidden=true;
  byId('login').hidden=false;
  if(opening)globalThis.halletMotion?.enter(byId('login'));
}
async function restoreOwnerSession(){
  if(restoring){restoreAgain=true;return;}
  if(byId('login-submit').disabled)return;
  restoring=true;
  const previous=token;
  try{
    const {session:result,overview:initialOverview}=await api('staff/resume',{method:'POST',body:{
      panel:'owner',...(slug?{slug}:{}),includeOwnerOverview:!overview
    }});
    if(token!==previous || byId('login-submit').disabled)return;
    if(result && result.accessToken===previous && overview)return;
    if(result){if(previous && previous!==result.accessToken)signOut();await acceptOwnerLogin(result,false,initialOverview);}
    else if(previous)signOut();
    else if(!overview)showOwnerLogin();
  }catch{
    if(previous && token===previous){void loadOwnerAccount();await loadOverview();}
    else if(!overview && !token)showOwnerLogin();
  }finally{
    restoring=false;
    if(restoreAgain){restoreAgain=false;void restoreOwnerSession();}
  }
}
const googleReturning=halletLoginLoading.isGoogleReturn();
if(googleReturning){
  showOwnerLogin();
  loginLoading.showGoogleSession();
}else if(slug || token){
  byId('login').hidden=true;
  byId('workspace').hidden=false;
  showOwnerOverviewLoading();
}
globalThis.halletPanelShortcuts.onLogin(()=>void restoreOwnerSession());
void account.resumeGoogle().then(resumed=>{
  if(!resumed){
    const recentLogin=globalThis.halletPanelShortcuts.loginSince?.(performance.timeOrigin);
    if(!token && !recentLogin && document.documentElement.hasAttribute('data-owner-session-absent'))showOwnerLogin();
    else return restoreOwnerSession();
    return;
  }
  const state=byId('overview-state');
  if(!overview && (!state.firstElementChild || state.hasAttribute('aria-busy')))showOwnerLogin();
}).finally(()=>{
  if(googleReturning)loginLoading.hide(document.querySelector('#google-entry button'));
});
