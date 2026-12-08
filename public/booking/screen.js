'use strict';
const paths={
  calendar:'<rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M7.5 3v4m9-4v4m-13 3h17m-12 4h2m3 0h2"/>',
  pin:'<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.2"/>',
  scissors:'<circle cx="6" cy="6" r="2.7"/><circle cx="6" cy="18" r="2.7"/><path d="m8 8 12 12M8 16 20 4"/>',
  person:'<circle cx="12" cy="8" r="3.5"/><path d="M4.5 21v-2a7.5 7.5 0 0 1 15 0v2"/>',
  phone:'<path d="m7 3 3 4-2 2a14 14 0 0 0 7 7l2-2 4 3v2a2 2 0 0 1-2 2A18 18 0 0 1 3 5a2 2 0 0 1 2-2Z"/>',
  confirm:'<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8 12 3 3 5-6"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6.5v6l3.5 2"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  check:'<path d="m5 12 4.5 4.5L19 7"/>',right:'<path d="m9 5 7 7-7 7"/>',left:'<path d="m15 5-7 7 7 7"/>',
  book:'<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8.5 8h7M8.5 12h7m-7 4h4"/>',
  wallet:'<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M4 7V5l12-3v4m5 5h-5v4h5"/>',
  x:'<path d="m6 6 12 12M18 6 6 18"/>',copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V4H4v12h4"/>',
  people:'<circle cx="9" cy="8" r="3"/><path d="M2 20v-2a7 7 0 0 1 14 0v2m0-15a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 5"/>'
};
const icon=(name)=>'<svg class="ico" aria-hidden="true" viewBox="0 0 24 24">'+paths[name]+'</svg>';
document.querySelectorAll('[data-icon]').forEach(el=>el.replaceWith(document.createRange().createContextualFragment(icon(el.dataset.icon))));
const $=selector=>document.querySelector(selector), flow=$('#flow'),dialog=$('#dialog');
const loadingPanels=Object.fromEntries(Array.from(flow.querySelectorAll('[data-loading-panel]'),
  panel=>[panel.dataset.loadingPanel,panel.cloneNode(true)]));
const bookingLoadingStatus='Randevu bilgileri yükleniyor.', directoryLoadingStatus='Salonlar yükleniyor.';
const editLoadingStatus='Randevu değişikliği için tarih ve saat seçenekleri yükleniyor.';
const cancelLoadingStatus='Randevu iptal ediliyor…';
const saveLoadingStatus='Değişiklikler kaydediliyor…';
const createLoadingStatus='Randevu oluşturuluyor…';
const loadingCover=$('#booking-loading-cover'), salonCard=$('.salon-side .salon-card');
const salonHero=salonCard.querySelector('.hero');
const loadingMotion=globalThis.halletMotion.loadingPreference();
const steps=['Hizmet','Kuaför','Zaman','Bilgiler'], symbols=['scissors','person','calendar','confirm'];
function calendarView(dates) {
  const start = draft.week * 7;
  const days = dates.slice(start, start + 7);
  const first = days[0], last = days[days.length - 1];
  const range = bookingApi.dateFormat(first, {day:'numeric', month:first.slice(0,7) === last.slice(0,7) ? undefined : 'long'}) +
    ' – ' + bookingApi.dateFormat(last, {day:'numeric', month:'long', year:'numeric'});
  const dayButtons = days.map(day => {
    const today = day === dates[0];
    const label = bookingApi.dateFormat(day, {dateStyle:'full'});
    return '<button class="calendar-day" data-day="'+day+'" aria-pressed="'+(day===draft.day)+'" aria-label="'+(today?'Bugün, ':'')+label+'">'+
      '<small>'+(today?'Bugün':bookingApi.dateFormat(day,{weekday:'short'}))+'</small><b>'+Number(day.slice(-2))+'</b></button>';
  }).join('');
  return '<section class="calendar-panel" aria-labelledby="week-title"><header class="week-head">'+
    '<h3 id="week-title"><span class="week-icon">'+icon('calendar')+'</span>'+range+'</h3><div class="week-nav">'+
    '<button aria-label="Önceki yedi gün" data-week="-1" '+(start===0?'disabled':'')+'>'+icon('left')+'</button>'+
    '<button aria-label="Sonraki yedi gün" data-week="1" '+(start+7>=dates.length?'disabled':'')+'>'+icon('right')+'</button>'+
    '</div></header><div class="calendar-days">'+dayButtons+'</div></section>';
}

const api = bookingApi;
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
const tick = '<span class="tick">'+icon('check')+'</span>';
const tokenValid = value => /^[\w-]{43}$/.test(value || '');
const customSalon = $('meta[name="hallet-booking-slug"]')?.content;
const accountOrigin = $('meta[name="hallet-account-origin"]')?.content || '';
const centralSalonPath = slug => '/s/'+encodeURIComponent(slug);
const salonPath = slug => slug===customSalon?'/':centralSalonPath(slug);
const accountPath = accountOrigin+'/hesabim';
if(customSalon)$('.booking-header a').href=accountOrigin+'/';
const checkoutReturnKey = 'hallet.checkoutReturn';
const branchChoiceKey = slug => 'hallet.branch.'+slug;
const branchChoiceMaxAge = 2*60*1000;
const tokenFromUrl = () => new URLSearchParams(location.hash.slice(1)).get('r');
const bookingVerification = halletPhoneVerification.create('booking',{onBookingPause:handleBookingPause});
let phoneFlags = {};
let salon, branch, draft, entry, step, token, appointmentId, customerProfile, busy, message, draftNotice;
let slots, slotError, slotStatus, loadingSlots;
let quote, quoteRequest;
let managementUpdate, loadedRoute;
let generation = 0, slotRequest = 0, edit = false, createAttempt, lastDialogFocus;
let managementDeadlineWatch;
const managementAccess = () => ({token, appointmentId});
const routeKey = () => JSON.stringify([location.pathname,location.search,tokenFromUrl()]);
const customerMenu = globalThis.mountCustomerMenu($('#customer-menu'),{
  bookings:showGuestBookings,login:accountPath,showPanelLinks:!customSalon,loadingMotion,
  logout:async()=>{
    if(busy) throw new Error('Randevu işlemi tamamlanınca tekrar dene.');
    await api.customerLogout();
    await loadRoute();
  }
});

function accountContact(profile) {
  const firstName=profile?.firstName?.trim() || '', lastName=profile?.lastName?.trim() || '';
  const phone=api.normalizePhone(profile?.phone);
  return {name:[firstName,lastName].filter(Boolean).join(' '),phone,complete:Boolean(firstName && lastName && phone)};
}
function checkoutProfileChanged(profile) {
  bookingVerification.reset();
  customerProfile=profile;
  customerMenu.setProfile(profile);
  const {name,phone}=accountContact(profile);
  Object.assign(draft,{name,phone,whatsappOptIn:false});
  message=profile?'Hesap bilgilerin değişti. Randevunu oluşturmadan önce bilgileri kontrol et.':'Hesap oturumun sona erdi. Yeniden giriş yapabilir veya bilgilerini girerek devam edebilirsin.';
}
const salonAwards=$('#salon-awards');
const badgeGallery=globalThis.halletBadgeGallery;
const badgeShowcase=badgeGallery.showcase(salonAwards,dialog,openBadgeGuide);
let activeBadgeGuide, marketWatch;

function openBadgeGuide(trigger, preferredKey) {
  const profile=marketWatch?.profile;
  if(!profile || trigger.hidden || dialog.open || busy)return;
  activeBadgeGuide=badgeGallery.create(profile,{preferredKey});
  trigger.setAttribute('aria-expanded','true');
  openDialog('Hallet rozet koleksiyonu',activeBadgeGuide.root,trigger);
}
const marketThemeStyles=new Set(['ember','plum','forest']);
const catalogReceivedAt=new WeakMap();

async function readCatalog(slug) {
  const result=await api.catalog(slug);
  catalogReceivedAt.set(result,performance.now());
  return result;
}

function renderProfileBadges(profile) {
  const focused=document.activeElement;
  const theme=profile?.marketAppearance?.theme?.style;
  if(marketThemeStyles.has(theme))salonHero.dataset.marketTheme=theme;
  else delete salonHero.dataset.marketTheme;

  badgeShowcase.update(profile);
  if(dialog.open && activeBadgeGuide?.root.isConnected)activeBadgeGuide.refreshMarket(profile);
  else if(salonAwards.contains(focused) && focused.hidden)badgeFocusFallback().focus({preventScroll:true});
}

function badgeFocusFallback() {
  return salonAwards.querySelector('button:not([hidden])')
    || [$('#salon-info'),$('#view-title')].find(button=>button && !button.hidden)
    || $('#salon');
}

function stopMarketWatch() {
  marketWatch?.timer?.stop();
  marketWatch=undefined;
}

function scheduleMarketRefresh(watch,deadline) {
  watch.timer?.stop();
  watch.timer=halletActionDeadlines.watchActionDeadlines({market:deadline},()=>{
    void refreshMarketAppearance(watch);
  },{now:()=>performance.now()});
}

function watchMarketAppearance(watch,receivedAt) {
  const appearance=watch.profile.marketAppearance;
  const serverNow=Date.parse(appearance?.serverNow);
  const next=Date.parse(appearance?.nextChangeAt), end=Date.parse(appearance?.rental?.endsAt);
  const boundary=Math.min(Number.isFinite(next)?next:Infinity,Number.isFinite(end)?end:Infinity);
  if(!watch.slug || !Number.isFinite(boundary) || !Number.isFinite(serverNow))return;
  watch.boundary=boundary;
  scheduleMarketRefresh(watch,receivedAt+boundary-serverNow);
}

function restoreBaseAppearance(watch) {
  const {profile,crossedAt}=watch;
  const {base,rental}=profile.marketAppearance || {};
  if(!base || !(Date.parse(rental?.endsAt)<=crossedAt))return;
  const badges=profile.marketBadges?.filter(badge=>badge.kind!=='rental');
  const equipped=base.badge && badges?.find(badge=>base.badge.id
    ? String(badge.id)===String(base.badge.id)
    : badge.style===base.badge.style && badge.name===base.badge.name);
  profile.marketAppearance={...base,base,rental:null};
  profile.marketBadges=badges?.map(badge=>({...badge,equipped:badge===equipped}));
  renderProfileBadges(profile);
}

async function refreshMarketAppearance(watch) {
  if(watch!==marketWatch)return;
  watch.crossedAt=Math.max(watch.crossedAt,watch.boundary);
  restoreBaseAppearance(watch);
  try {
    const result=await readCatalog(watch.slug);
    if(watch!==marketWatch)return;
    const {marketAppearance,marketBadges}=result;
    const serverNow=Date.parse(marketAppearance?.serverNow);
    if(!Number.isFinite(serverNow) || serverNow<watch.crossedAt || Date.parse(marketAppearance?.nextChangeAt)<=serverNow
      || Date.parse(marketAppearance?.rental?.endsAt)<=serverNow)throw new Error('Güncel vitrin bilgisi alınamadı.');
    Object.assign(watch.profile,{marketAppearance,marketBadges});
    watch.retryDelay=1000;
    renderProfileBadges(watch.profile);
    watchMarketAppearance(watch,catalogReceivedAt.get(result));
  } catch {
    if(watch!==marketWatch)return;
    scheduleMarketRefresh(watch,performance.now()+watch.retryDelay);
    watch.retryDelay=Math.min(watch.retryDelay*2,30_000);
  }
}

function setHero(name, locationText, profile=salon || entry) {
  $('#salon').innerHTML=esc(name)+'<span aria-hidden="true">.</span>';
  $('#branch-label').textContent=locationText || '';
  $('.hero-meta').hidden=!locationText;
  $('#salon-info').hidden=!salon && !entry;
  if(marketWatch?.profile!==profile){
    stopMarketWatch();
    if(profile){
      marketWatch={profile,slug:profile.slug || profile.businessSlug,crossedAt:-Infinity,retryDelay:1000};
      watchMarketAppearance(marketWatch,catalogReceivedAt.get(profile) ?? performance.now());
    }
  }
  renderProfileBadges(profile);
  const photo=profile?.cardMode==='cover' && typeof profile.coverImage==='string' &&
    /^\/api\/v1\/salons\/[a-z0-9-]+\/cover\?v=[a-f0-9]{64}$/.test(profile.coverImage)?profile.coverImage:'';
  const uploaded=typeof profile?.image==='string' && /^\/api\/v1\/salons\/[a-z0-9-]+\/logo\?v=[a-f0-9]{64}$/.test(profile.image);
  const cover=(uploaded || assetPath(profile?.image))?'url("'+profile.image+'")':'';
  const logo=Boolean(!photo && cover && (uploaded || profile.imageKind==='logo'));
  salonHero.classList.toggle('brand-cover',logo);
  salonHero.style.backgroundImage=photo?'url("'+photo+'")':logo?'':cover;
  salonHero.classList.toggle('photo-cover',Boolean(photo));
  $('.salon-mark').hidden=!logo;
  $('.salon-mark').classList.toggle('uploaded-logo',uploaded);
  $('.salon-mark').style.backgroundImage=logo?cover:'';
}
function assetPath(value) {
  return typeof value==='string' && /^\/booking\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(value);
}
function showBookingLoading(view, {keepSalon=false,status}={}) {
  stopManagementDeadlineWatch();
  $('.salon-side > .summary')?.remove();
  document.body.classList.remove('booking-open');
  const restoreFocus=flow.contains(document.activeElement);
  flow.setAttribute('aria-busy','true');
  const existing=flow.querySelector(`[data-loading-panel="${view}"]`);
  if(!existing || flow.childElementCount!==1)flow.replaceChildren(existing || loadingPanels[view].cloneNode(true));
  flow.closest('.board').dataset.bookingView=view;
  const heading=flow.querySelector('h2');
  $('.skip').setAttribute('href','#'+heading.id);
  if(!keepSalon){
    salonCard.hidden=true;
    loadingCover.hidden=false;
  }
  $('#status').textContent=status ?? (view==='directory'?directoryLoadingStatus:bookingLoadingStatus);
  if(restoreFocus)heading.focus({preventScroll:true});
}
function showAppointmentResultLoading(status) {
  showBookingLoading('detail',{keepSalon:true,status});
  const title=$('#detail-loading-title');
  title.textContent=status;
  title.focus({preventScroll:true});
}
function finishBookingLoading(restoreFocus) {
  if(!flow.hasAttribute('aria-busy'))return;
  flow.removeAttribute('aria-busy');
  salonCard.hidden=false;
  loadingCover.hidden=true;
  const status=$('#status');
  if([bookingLoadingStatus,directoryLoadingStatus,editLoadingStatus,cancelLoadingStatus,saveLoadingStatus,createLoadingStatus].includes(status.textContent))status.textContent='';
  $('.skip').setAttribute('href','#view-title');
  if(restoreFocus)$('#view-title').focus({preventScroll:true});
}
function showPanel(title, content='', motion='view') {
  stopManagementDeadlineWatch();
  $('.salon-side > .summary')?.remove();
  document.body.classList.remove('booking-open');
  document.title=title+' | hallet';
  const restoreFocus=flow.querySelector('[data-loading-panel]')?.contains(document.activeElement);
  flow.innerHTML='<section class="manage"><h2 id="view-title" tabindex="-1">'+esc(title)+'</h2>'+content+'</section>';
  finishBookingLoading(restoreFocus);
  if(motion)globalThis.halletMotion?.enter(flow.firstElementChild,motion);
}
function focusView() {
  const title=flow.querySelector('h2');
  if(!title)return;
  title.focus({preventScroll:true});
  title.scrollIntoView({block:'nearest'});
}
function phoneBookingNotice(mode, upcoming=false) {
  const number=/^\+90[1-9]\d{9}$/.test(mode.phone || '')?mode.phone:'';
  const display=number.replace(/^(\+90)(\d{3})(\d{3})(\d{2})(\d{2})$/, '$1 $2 $3 $4 $5');
  return '<div class="phone-booking-notice"><p>'+
    (upcoming?'Saatini değiştirmek için işletmeyi arayabilirsin.':'Bu işletme şu anda randevuları yalnızca telefonla alıyor.')+
    '</p>'+(number?'<div class="phone-booking-contact"><a class="primary" href="tel:'+number+'">'+icon('phone')+'İşletmeyi ara</a>'+
      '<span>'+display+'</span></div>':'')+'</div>';
}
function renderPhoneBooking() {
  showPanel('Telefonla randevu al',phoneBookingNotice(salon.bookingMode));
}
function handleBookingPause(error) {
  if(error.code!=='ONLINE_BOOKING_PAUSED' || error.bookingMode?.phoneOnly!==true)return false;
  ++slotRequest;
  edit=false;
  draft=null;
  message='';
  resetQuote();
  bookingVerification.reset();
  $('#status').textContent='';
  if(entry){
    entry.bookingMode=error.bookingMode;
    renderManagement();
  } else {
    salon.bookingMode=error.bookingMode;
    renderPhoneBooking();
  }
  focusView();
  return true;
}
function showError(error) {
  if(error.status===401) {
    const repeat=new URLSearchParams(location.search).get('repeat');
    const repeatPath=/^[1-9]\d{0,19}$/.test(repeat||'') ? location.pathname+'?repeat='+repeat : '';
    const login=accountPath+(repeatPath?'?return='+encodeURIComponent(repeatPath):'');
    showPanel('Hesabına giriş yap','<p class="hint">Bu randevuya ulaşmak için hesabına giriş yap.</p><div class="actions"><a class="primary" href="'+esc(login)+'">Giriş yap</a></div>');
    return;
  }
  showPanel(error.status===404?'Kayıt bulunamadı':'Bilgiler yüklenemedi','<p role="alert" class="hint">'+esc(error.message)+'</p><div class="actions"><button class="secondary" data-act="reload">Yeniden dene</button><a class="back" href="/salonlar">Salonlar</a></div>');
}
function openDialog(title, body, trigger=document.activeElement) {
  badgeShowcase.close();
  if(!dialog.open) lastDialogFocus=trigger;
  const dialogBody=$('#dialog-body');
  const markup=typeof body==='string';
  dialogBody.innerHTML='<div class="dialog-top"><h2 id="dialog-title" class="dialog-heading">'+esc(title)+'</h2><button type="button" class="icon-btn" data-act="close" aria-label="Kapat">'+icon('x')+'</button></div>'+(markup?body:'');
  if(!markup)dialogBody.append(body);
  dialog.setAttribute('aria-labelledby','dialog-title');
  if(!dialog.open) dialog.showModal();
}
dialog.addEventListener('close',()=>{
  activeBadgeGuide=undefined;
  if(lastDialogFocus?.isConnected){
    const target=lastDialogFocus.hidden && salonAwards.contains(lastDialogFocus)
      ? badgeFocusFallback():lastDialogFocus.disabled?lastDialogFocus.nextElementSibling:lastDialogFocus;
    target?.focus({preventScroll:true});
  }
  badgeShowcase.resetExpanded();
});
function savedLinks() {
  try { return JSON.parse(sessionStorage.getItem('hallet.management') || '[]').filter(x=>tokenValid(x.token) && typeof x.slug==='string'); }
  catch {return [];}
}
function remember(row) {
  const link={slug:row.businessSlug,name:row.businessName,service:row.serviceName,token};
  try { sessionStorage.setItem('hallet.management',JSON.stringify([link,...savedLinks().filter(x=>x.token!==token)].slice(0,30))); } catch {}
}
function resetDate() {
  slotRequest++; slots=[]; loadingSlots=false; slotError=''; slotStatus=''; draft.time=''; draft.day=''; draft.week=0;
  resetQuote();
  $('#status').textContent='';
}
function rememberBranch(chosen) {
  try {
    localStorage.setItem(branchChoiceKey(salon.slug),JSON.stringify({id:String(chosen.id),chosenAt:Date.now()}));
  } catch {}
}
function rememberedBranch() {
  try {
    const saved=JSON.parse(localStorage.getItem(branchChoiceKey(salon.slug)));
    if(typeof saved?.id!=='string' || !Number.isFinite(saved.chosenAt)) return;
    const age=Date.now()-saved.chosenAt;
    if(age>=0 && age<branchChoiceMaxAge) return salon.branches.find(b=>String(b.id)===saved.id);
  } catch {}
}
function selectBranch(nextBranch) {
  bookingVerification.reset();
  branch=nextBranch;
  const {name,phone}=accountContact(customerProfile);
  draft={service:String(branch?.offerings[0]?.id || ''),staff:'',name,phone};
  resetDate();
  setHero(salon.name,[branch?.name,branch?.address || salon.address].filter(Boolean).join(' · '));
}
async function readAccountBooking(slug, id) {
  if(!/^[1-9]\d{0,19}$/.test(id)) throw missingBooking();
  const row=await api.get({appointmentId:id});
  if(row.businessSlug!==slug) throw missingBooking();
  return row;
}
function missingBooking() {
  return Object.assign(new Error('Randevu bulunamadı.'),{status:404});
}
function preselectBooking({branchId,offeringId,staffId}) {
  const previousBranch=salon.branches.find(b=>String(b.id)===String(branchId));
  if(!previousBranch?.offerings.length) return 'branch';
  selectBranch(previousBranch);
  const offering=previousBranch.offerings.find(s=>String(s.id)===String(offeringId));
  if(!offering) return 'offering';
  draft.service=String(offering.id);
  step=1;
  if(staffId!=null && !offering.staff.some(p=>String(p.id)===String(staffId))) return 'staff';
  draft.staff=String(staffId ?? '');
  step=2;
  return '';
}
function startRepeat(row) {
  const fallback=preselectBooking(row);
  draftNotice={
    branch:'Önceki şubende şu anda randevu alınamıyor. Randevuya açık bir şube ve hizmet seç.',
    offering:'Önceki hizmetin şu anda randevuya açık değil. Bu şubede başka bir hizmet seç.',
    staff:'Önceki kuaförün bu hizmet için şu anda seçilemiyor. Başka bir kuaför seç.'
  }[fallback] || 'Önceki randevunun seçimleri hazır. Yeni bir tarih ve saat seç.';
}
function saveCheckout() {
  if(step!==3 || edit || !draft?.time) return;
  try {
    const {service,staff,day,time}=draft;
    sessionStorage.setItem(checkoutReturnKey,JSON.stringify({slug:salon.slug,branchId:branch.id,offeringId:service,staffId:staff || null,day,time,savedAt:Date.now()}));
  } catch {}
}
function takeCheckout(slug) {
  try {
    const saved=JSON.parse(sessionStorage.getItem(checkoutReturnKey));
    if(saved?.slug!==slug) return null;
    sessionStorage.removeItem(checkoutReturnKey);
    return Date.now()-saved.savedAt<30*60*1000?saved:null;
  } catch {return null;}
}
async function restoreCheckout(saved, session) {
  if(preselectBooking(saved)){
    draftNotice='Önceki seçimlerin güncel değil. Randevu tercihlerini yeniden seç.';
  } else {
    const days=api.dates(branch.timeZone,branch.bookingHorizonDays), dayIndex=days.indexOf(saved.day);
    if(dayIndex>=0){
      draft.day=saved.day;
      draft.week=Math.floor(dayIndex/7);
      const request=slotRequest+1;
      await fetchSlots();
      if(session!==generation || request!==slotRequest || step!==2) return;
      if(slots.some(s=>s.startsAt===saved.time)){
        draft.time=saved.time;
        step=3;
        void fetchQuote();
      } else if(!slotError){
        draftNotice='Seçtiğin saat artık müsait değil. Başka bir saat seç.';
      }
    } else {
      draftNotice='Seçtiğin tarih artık randevuya açık değil. Başka bir tarih seç.';
    }
  }
  render(false,'view');
}
async function loadRoute() {
  const session=++generation;
  loadedRoute=routeKey();
  ++slotRequest; busy=false; edit=false; message=''; draftNotice=''; createAttempt=null; managementUpdate='';
  resetQuote();
  $('#status').textContent='';
  bookingVerification.reset(); phoneFlags={};
  const query=new URLSearchParams(location.search), slug=customSalon || location.pathname.split('/')[2];
  const openSaved=query.get('randevularim')==='1';
  let redirecting=false;
  const accountSession=(customSalon?Promise.resolve({profile:null}):api.customerSession()).then(({profile})=>{
    if(session===generation) customerMenu.setProfile(profile);
    return profile;
  },()=>{
    if(session===generation) customerMenu.setProfile(null);
    return null;
  });
  token=tokenFromUrl(); appointmentId=token===null?query.get('appointment'):null;
  entry=null; salon=null; branch=null; draft=null; step=0; customerProfile=null;
  if(dialog.open) dialog.close();
  setHero('Hallet','');
  showBookingLoading(token!==null || appointmentId!==null ? 'detail' : slug ? 'booking' : 'directory');
  const loadingStartedAt=performance.now();
  try {
    if(token!==null) {
      if(!tokenValid(token)) throw Object.assign(new Error('Randevu bağlantısı geçersiz.'),{status:404});
      const row=await api.get({token});
      if(session!==generation) return;
      entry=row; remember(row); renderManagement(); return;
    }
    if(appointmentId!==null) {
      if(customSalon){
        redirecting=true;
        location.replace(accountOrigin+centralSalonPath(slug)+'?appointment='+encodeURIComponent(appointmentId));
        return;
      }
      const row=await readAccountBooking(slug,appointmentId);
      if(session!==generation) return;
      entry=row; renderManagement(); return;
    }
    if(!slug) {
      const {salons}=await api.directory();
      if(session!==generation) return;
      if(salons.length===1 && openSaved){
        redirecting=true;
        location.replace(salonPath(salons[0].slug)+(openSaved?'?randevularim=1':''));
        return;
      }
      showPanel('Salonlar',salons.length?salons.map(b=>'<a class="booking-link" href="'+salonPath(b.slug)+'">'+esc(b.name)+icon('right')+'</a>').join(''):'<p class="hint">Şu anda randevuya açık salon bulunmuyor.</p>');
      return;
    }
    const repeat=query.get('repeat');
    if(customSalon && repeat!==null){
      redirecting=true;
      location.replace(accountOrigin+centralSalonPath(slug)+'?repeat='+encodeURIComponent(repeat));
      return;
    }
    void halletPhoneVerification.settings().then(flags=>{
      if(session!==generation)return;
      phoneFlags=flags;
      syncWhatsAppChoice();
    });
    const [result,profile]=await Promise.all([readCatalog(slug),accountSession]);
    // Let the first sweep be visible even when the catalogue resolves within a frame.
    const remainingSweep=340-(performance.now()-loadingStartedAt);
    if(session===generation && remainingSweep>0 && !document.hidden && loadingMotion.plays()){
      await new Promise(resolve=>setTimeout(resolve,remainingSweep));
    }
    if(session!==generation) return;
    salon=result; customerProfile=profile;
    selectBranch(rememberedBranch() || salon.branches.find(b=>b.offerings.length) || salon.branches[0]);
    if(salon.bookingMode?.phoneOnly===true){renderPhoneBooking();return;}
    const previous=repeat===null?null:await readAccountBooking(slug,repeat);
    if(session!==generation)return;
    if(previous && !profile) throw Object.assign(new Error('Hesap oturumun sona erdi.'),{status:401});
    if(previous) startRepeat(previous);
    else {
      const saved=takeCheckout(salon.slug);
      if(saved){await restoreCheckout(saved,session);return;}
    }
    render(false,'view');
  } catch(error){ if(session===generation)showError(error); }
  finally {
    if(openSaved && !redirecting && session===generation){
      const current=new URL(location.href);
      current.searchParams.delete('randevularim');
      history.replaceState(history.state,'',current);
      loadedRoute=routeKey();
      showGuestBookings();
    }
  }
}
function service(){ return branch?.offerings.find(s=>String(s.id)===draft.service); }
function staffName(){return service()?.staff.find(s=>String(s.id)===draft.staff)?.name || (edit?entry.staffName:'İlk müsait kuaför') || 'Salon ekibi';}
function summaryLine(label,value,field) {
  return '<div class="line"><dt>'+esc(label)+'</dt><dd'+(!value?' class="unset"':'')+
    (field?' data-booking-field="'+field+'"':'')+'>'+esc(value || 'Seçilecek')+'</dd></div>';
}
function summaryTable(name, staff, dayTime, minutes, live=false){
  return '<dl>'+summaryLine('Hizmet',name,live?'serviceName':null)+summaryLine('Kuaför',staff)+summaryLine('Tarih & saat',dayTime)+
    summaryLine('Süre',minutes+' dk',live?'durationMinutes':null)+'</dl>';
}
const otherDate='Başka bir tarih seçebilirsin.';
const slotEmptyMessages=new Map([
  ['schedule_unpublished',['Çalışma saatleri henüz yayımlanmadı.',otherDate]],
  ['staff_unavailable',['Tüm personel izinli görünüyor.',otherDate]],
  ['selected_staff_unavailable',['Seçtiğin kuaför bu tarihte çalışmıyor.','Başka bir tarih veya kuaför seçebilirsin.']],
  ['service_staff_unavailable',['Bu hizmeti veren ekipten bu tarihte çalışan kimse yok.',otherDate]],
  ['fully_booked',['Seçtiğin hizmet için bu tarihte boş randevu kalmadı.','Başka bir tarih seçebilir veya daha sonra tekrar deneyebilirsin.']],
  ['outside_booking_window',['Bu tarih randevuya açık aralığın dışında.',otherDate]],
  ['no_slots',['Seçtiğin tarih için uygun saat bulunamadı.',otherDate]]
]);
function slotEmptyMessage() {
  if(slotStatus==='branch_closed'){
    const [today]=api.dates(branch.timeZone,0);
    return [draft.day===today?'Şube bugün kapalı.':'Şube seçtiğin tarihte kapalı.',otherDate];
  }
  return slotEmptyMessages.get(slotStatus) || slotEmptyMessages.get('no_slots');
}
function slotButton(slot) {
  const {campaignPrice:offer}=slot;
  const price=offer?'<span class="slot-offer"><strong><span class="sr-only">İndirimli fiyat </span>'+esc(api.price(offer))+'</strong>'+
    '<span class="slot-offer-badge">'+esc(discountBadge(offer.kind,offer.value,offer.discount,offer.currency))+'<span class="sr-only"> indirim</span></span></span>':'';
  return '<button type="button" class="slot'+(offer?' slot-campaign':'')+'" data-time="'+esc(slot.startsAt)+'" aria-pressed="'+
    (draft.time===slot.startsAt)+'"><span class="slot-clock">'+esc(slot.display)+'</span>'+price+'</button>';
}
function timeView() {
  const title='<h3 class="time-title" id="slot-title" tabindex="-1">Müsait saatler</h3>';
  if(!draft.day) return title+'<p class="time-help">'+icon('lock')+'Önce bir tarih seç.</p>';
  if(loadingSlots) return title+slotLoadingGrid();
  if(slotError) return title+'<p class="notice error" role="alert">'+esc(slotError.message)+'</p>'+(slotError.status===401?'<a class="back" href="'+accountPath+'">Hesabıma git</a>':'<button type="button" class="back" data-act="slots">Tekrar dene</button>');
  if(!slots.length){
    const [heading,detail]=slotEmptyMessage();
    const refresh=slotStatus==='fully_booked' || slotStatus==='schedule_unpublished';
    return title+'<div class="time-help time-empty">'+icon('calendar')+'<div><strong>'+esc(heading)+'</strong><p>'+esc(detail)+'</p>'+
      (refresh?'<button type="button" class="back" data-act="slots">Saatleri yenile</button>':'')+'</div></div>';
  }
  return title+[['Sabah','00:00','12:00'],['Öğleden sonra','12:00','17:00'],['Akşam','17:00','24:00']].map(([label,start,end])=>{
    const group=slots.filter(s=>s.label>=start && s.label<end);
    if(!group.length) return '';
    const hasCampaign=group.some(slot=>slot.campaignPrice);
    return '<fieldset class="time-group"><legend>'+label+'</legend><div class="slots'+(hasCampaign?' slots-campaign':'')+'">'+
      group.map(slotButton).join('')+'</div></fieldset>';
  }).join('');
}
function slotLoadingGrid() {
  return '<div class="slots booking-skeleton-slots loading-sheen" aria-hidden="true">'+
    '<span class="booking-sheen"></span>'.repeat(8)+'</div>';
}
async function fetchSlots(focusTimes=false) {
  const request=++slotRequest;
  resetQuote();
  slots=[]; loadingSlots=true; slotError=''; slotStatus=''; draft.time=''; render();
  const liveStatus=$('#status');
  liveStatus.textContent='Müsait saatler yükleniyor…';
  if(focusTimes) $('#slot-title').focus({preventScroll:true});
  try {
    const data=await api.slots({slug:salon.slug,branchId:branch.id,offeringId:draft.service,staffId:draft.staff || null,date:draft.day,...(edit?managementAccess():{})});
    if(request!==slotRequest) return;
    slots=data.slots.map(s=>({...s,label:api.clock(s.startsAt,data.timeZone)}));
    slotStatus=data.status;
    const labels=slots.map(s=>s.label);
    for(const s of slots) s.display=labels.indexOf(s.label)===labels.lastIndexOf(s.label)?s.label:new Intl.DateTimeFormat('tr-TR',{timeZone:data.timeZone,hour:'2-digit',minute:'2-digit',timeZoneName:'shortOffset'}).format(new Date(s.startsAt));
  } catch(error){
    if(request!==slotRequest || handleBookingPause(error))return;
    slotError=error;
  }
  if(request===slotRequest){
    loadingSlots=false;
    const panel=$('#time-panel');
    liveStatus.textContent=panel && !slotError?(slots.length?'Müsait saatler yüklendi.':slotEmptyMessage().join(' ')):'';
    if(!panel) return;
    const focused=panel.contains(document.activeElement);
    panel.innerHTML=timeView();
    panel.removeAttribute('aria-busy');
    if(focused) (panel.querySelector('[data-time], [data-act="slots"], a[href]') || $('#slot-title')).focus({preventScroll:true});
  }
}
const campaignDays=['Pzt','Sal','Çar','Per','Cum','Cmt','Paz'];
function campaignTerms(campaign, currency) {
  const discount=campaign.kind==='percent'?'%'+new Intl.NumberFormat('tr-TR').format(Number(campaign.value)):
    campaign.kind==='amount'?api.price({price:campaign.value,currency}):'';
  const date=new Intl.DateTimeFormat('tr-TR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:campaign.timeZone || branch.timeZone});
  const window=Number.isFinite(Date.parse(campaign.startsAt)) && Number.isFinite(Date.parse(campaign.endsAt))
    ?date.formatRange(new Date(campaign.startsAt),new Date(campaign.endsAt)):'';
  const weekdays=(campaign.weekdays || []).map(day=>campaignDays[Number(day)-1]).filter(Boolean).join(', ');
  const hours=campaign.startTime && campaign.endTime?campaign.startTime+'–'+campaign.endTime:'';
  const basis=campaign.basis==='appointment'?'Randevu saatine göre':'Randevu alma zamanına göre';
  return [discount&&!campaign.pricePreview?discount+' indirim':'',basis,window,weekdays,hours].filter(Boolean).join(' · ');
}
function serviceCampaigns(service) {
  if(!service.campaigns?.length)return '';
  const campaigns=[...service.campaigns].sort((a,b)=>Number(Boolean(b.pricePreview))-Number(Boolean(a.pricePreview)));
  const rows=campaigns.slice(0,2).map(campaign=>'<span class="booking-offer"><span class="booking-offer-name">'+
    esc(campaign.title)+'</span>'+esc(campaignTerms(campaign,service.currency))+
    (campaign.description?'<span class="booking-offer-description">'+esc(campaign.description)+'</span>':'')+'</span>');
  if(service.campaigns.length>2)rows.push('<span>+'+(service.campaigns.length-2)+' kampanya</span>');
  return '<span class="booking-offers">'+rows.join('')+'</span>';
}
function previewCampaign(service) {
  return service.campaigns?.find(campaign=>campaign.pricePreview);
}
function discountBadge(kind,value,discount,currency) {
  return kind==='percent'?'%'+new Intl.NumberFormat('tr-TR').format(Number(value)):api.price({price:discount,currency});
}
function servicePrice(service,campaign) {
  if(!campaign)return '<b>'+esc(api.price(service))+'</b>';
  const {basePrice,price,discount}=campaign.pricePreview;
  const money=value=>esc(api.price({price:value,currency:service.currency}));
  const badge=esc(discountBadge(campaign.kind,campaign.value,discount,service.currency));
  return '<span class="campaign-price"><del><span class="sr-only">Normal fiyat </span>'+money(basePrice)+'</del>'+
    '<strong><span class="sr-only">İndirimli fiyat </span>'+money(price)+'</strong>'+
    '<span class="campaign-price-badge">'+badge+' indirim</span></span>';
}
function serviceChoice(service) {
  const art=globalThis.halletServiceArt;
  const fallback=art.fallback(service.name);
  const image=art.isUploadFor(service.image,salon.slug) || assetPath(service.image) ? service.image : fallback;
  const description=typeof service.description==='string' && service.description
    ? '<span class="service-description">'+esc(service.description)+'</span>' : '';
  const campaign=previewCampaign(service);
  const style=service.priceMode==='quote'?' quote':campaign?' has-campaign-price':'';
  return '<button class="choice'+style+'" data-service="'+esc(service.id)+
    '" aria-pressed="'+(String(service.id)===draft.service)+'"><img alt="" loading="lazy" decoding="async" src="'+esc(image)+
    '" data-service-photo="'+fallback+'"><span class="detail"><strong>'+esc(service.name)+'</strong><small>'+
    icon('clock')+esc(service.durationMinutes)+' dk</small>'+servicePrice(service,campaign)+description+serviceCampaigns(service)+'</span>'+tick+'</button>';
}
function branchCard() {
  if(salon.branches.length<2) return '';
  return '<section class="branch-card" aria-labelledby="branch-title">'+
    '<div class="branch-current"><span class="branch-pin">'+icon('pin')+'</span><div class="branch-location">'+
    '<h3 id="branch-title">Randevu şubesi</h3><strong>'+esc(branch.name)+'</strong>'+
    (branch.address?'<p>'+esc(branch.address)+'</p>':'')+'</div></div>'+
    '<button type="button" class="branch-trigger" id="branch-choice" data-act="branches" aria-haspopup="dialog" aria-describedby="branch-help">Şube değiştir '+icon('right')+'</button>'+
    '<p class="branch-help" id="branch-help">Hizmetler, kuaförler ve müsait saatler seçtiğin şubeye göre gösterilir.</p></section>';
}
function staffChoice({id,name,image,generic}) {
  const upload=typeof image==='string' && /^\/api\/v1\/salons\/([a-z0-9]+(?:-[a-z0-9]+)*)\/staff-images\/([1-9]\d{0,19})\?v=[a-f0-9]{64}$/.exec(image);
  const hasPhoto=assetPath(image) || (upload && upload[1]===salon.slug && upload[2]===String(id));
  const fallback=generic?icon('people'):'<img alt="" src="'+halletProfileAvatar.fallback+'">';
  const avatar='<span class="avatar" aria-hidden="true">'+fallback+
    (hasPhoto?'<img alt="" decoding="async" data-staff-photo hidden src="'+esc(image)+'">':'')+'</span>';
  return '<button type="button" class="choice" data-staff="'+(generic?'any':esc(id))+'" aria-pressed="'+(String(id)===draft.staff)+'">'+
    avatar+'<span class="detail"><strong>'+esc(name)+'</strong></span>'+tick+'</button>';
}
function staffChoices() {
  const automatic={id:'',name:edit?(entry.staffName || 'Mevcut ekip'):'İlk müsait kuaför',generic:true};
  const people=service().staff.filter(p=>!edit || String(p.id)!==String(entry.staffId));
  return '<div class="choices staff-choices">'+[automatic,...people].map(staffChoice).join('')+'</div>';
}
function mountStaffPhotos() {
  for(const image of flow.querySelectorAll('[data-staff-photo]')){
    const show=()=>{
      if(!image.naturalWidth)return;
      image.previousElementSibling.hidden=true;
      image.hidden=false;
    };
    if(image.complete) show();
    else image.addEventListener('load',show,{once:true});
  }
}
function quoteNeeded() {
  return !edit && salon?.campaignsEnabled===true && Boolean(draft?.time);
}
function quoteBlocked() {
  return quoteNeeded() && quote?.status!=='ready';
}
function resetQuote() {
  quoteRequest?.abort();
  quoteRequest=null;
  quote=null;
}
function checkoutPrice() {
  if(quoteBlocked())return quote?.status==='error'?'Fiyat alınamadı':'Hesaplanıyor…';
  const selected=edit?entry:service();
  if(!selected)return '—';
  const confirmed=quote?.offer || (edit && entry?.priceQuote);
  if(confirmed)return api.price(confirmed);
  const preview=!edit && previewCampaign(selected)?.pricePreview;
  return api.price(preview?{price:preview.price,currency:selected.currency}:selected);
}
function checkoutService(selected=service()) {
  const offer=quote?.offer;
  return {
    serviceName:offer?.serviceName || (edit?entry?.serviceName:selected?.name),
    durationMinutes:offer?.durationMinutes ?? (edit?entry?.durationMinutes:selected?.durationMinutes)
  };
}
function changedServiceFields(offer,previous) {
  return {
    name:Boolean(previous?.serviceName && offer?.serviceName && previous.serviceName!==offer.serviceName),
    duration:previous?.durationMinutes!=null && offer?.durationMinutes!=null && previous.durationMinutes!==offer.durationMinutes
  };
}
function dockPriceLabel(durationMinutes) {
  return durationMinutes==null?'Toplam':'Toplam · '+durationMinutes+' dk';
}
function priceBreakdown(offer,{changed=false,previousPrice,previousService,includeService=true}={}) {
  const discounted=Boolean(offer.campaign) && Number(offer.discount)>0;
  const hasService=includeService && Boolean(offer.serviceName || offer.durationMinutes!=null);
  if(!discounted && !changed && !hasService)return '';
  const serviceChanged=changedServiceFields(offer,previousService);
  const title=changed?(serviceChanged.name || serviceChanged.duration?'Güncel randevu bilgilerini kontrol et':'Güncel fiyatı kontrol et'):
    discounted?'Kampanya özeti':'Randevu bilgileri';
  const money=(price)=>api.price({price,currency:offer.currency});
  const previous=changed && previousPrice!=null && Number(previousPrice)!==Number(offer.price)
    ?summaryLine(edit?'Önceki randevu tutarı':'Önceki tutar',money(previousPrice)):'';
  const serviceDetails=hasService?(serviceChanged.name?summaryLine('Önceki hizmet',previousService.serviceName):'')+
    (offer.serviceName?summaryLine('Hizmet',offer.serviceName):'')+
    (serviceChanged.duration?summaryLine('Önceki süre',previousService.durationMinutes+' dk'):'')+
    (offer.durationMinutes!=null?summaryLine('Süre',offer.durationMinutes+' dk'):''):'';
  const discount=discounted?summaryLine('Normal fiyat',money(offer.basePrice))+summaryLine('İndirim','−'+money(offer.discount)):'';
  return '<section class="booking-quote" aria-labelledby="booking-quote-title"><h3 id="booking-quote-title" tabindex="-1">'+title+'</h3>'+
    (discounted?'<p>'+esc(offer.campaign.title)+'</p>':'')+'<dl>'+serviceDetails+previous+discount+summaryLine('Randevu tutarı',api.price(offer))+'</dl></section>';
}
function quoteContent() {
  if(!quote)return '';
  if(quote.status==='loading')return '<div class="booking-quote" aria-busy="true"><h3 id="booking-quote-title" tabindex="-1">Fiyat kontrol ediliyor…</h3><span class="booking-quote-skeleton booking-sheen" aria-hidden="true"></span></div>';
  if(quote.status==='error')return '<div class="booking-quote"><p class="error" role="alert">Güncel fiyat alınamadı. Devam etmek için yeniden dene.</p><button class="back" type="button" data-act="retry-quote">Fiyatı tekrar kontrol et</button></div>';
  return quote.offer?priceBreakdown(quote.offer,quote):'';
}
function syncQuoteView() {
  const panel=$('#booking-quote');
  const retryFocus=panel?.contains(document.activeElement);
  if(panel)panel.innerHTML=quoteContent();
  const details=checkoutService();
  const summaryName=$('[data-booking-field="serviceName"]'), summaryDuration=$('[data-booking-field="durationMinutes"]');
  if(summaryName)summaryName.textContent=details.serviceName;
  if(summaryDuration)summaryDuration.textContent=details.durationMinutes+' dk';
  const dockLabel=$('[data-booking-dock-label]');
  if(dockLabel)dockLabel.textContent=dockPriceLabel(details.durationMinutes);
  for(const total of document.querySelectorAll('[data-booking-total]'))total.textContent=checkoutPrice();
  const next=flow.querySelector('[data-act="next"]');
  if(next && step>=2)next.disabled=busy || !draft.time || quoteBlocked();
  if(retryFocus)(panel.querySelector('button, h3') || next)?.focus({preventScroll:true});
}
async function fetchQuote() {
  resetQuote();
  if(!quoteNeeded())return;
  const request=new AbortController();
  quoteRequest=request;
  quote={status:'loading'};
  syncQuoteView();
  $('#status').textContent='Güncel fiyat kontrol ediliyor.';
  try {
    const {priceQuote}=await api.quote({slug:salon.slug,branchId:branch.id,offeringId:draft.service,startsAt:draft.time},request.signal);
    if(request!==quoteRequest)return;
    quote={status:'ready',offer:priceQuote};
    const duration=priceQuote?.durationMinutes;
    $('#status').textContent='Randevu tutarı '+checkoutPrice()+'.'+(duration==null?'':' Hizmet süresi '+duration+' dakika.');
  } catch(error) {
    if(request!==quoteRequest || handleBookingPause(error))return;
    quote={status:'error'};
    $('#status').textContent='';
  } finally {
    if(request===quoteRequest){quoteRequest=null;syncQuoteView();}
  }
}
function stepContent() {
  if(step===0) {
    const branches=branchCard();
    if(!branch?.offerings.length) return branches+'<p class="notice">Bu şubede henüz randevuya açık hizmet yok.</p>';
    return branches+'<div class="choices">'+branch.offerings.map(serviceChoice).join('')+'</div>';
  }
  if(step===1) return staffChoices();
  if(step===2) {
    const dates=api.dates(branch.timeZone,branch.bookingHorizonDays);
    const pilotDates=(salon.pilotDates || []).filter(day=>day>=dates[0]);
    const coverage=pilotDates.map(day=>api.dateFormat(day,{day:'numeric',month:'long'})).join(', ');
    const notice=coverage?'<p class="notice">Yerel deneme için aktarılan tarihler: '+esc(coverage)+'. Eski ajandadaki sonraki değişiklikler burada görünmez.</p>':'';
    return notice+calendarView(dates)+
      '<section id="time-panel" aria-labelledby="slot-title"'+(loadingSlots?' aria-busy="true"':'')+'>'+timeView()+'</section><div id="booking-quote">'+quoteContent()+'</div>';
  }
  const prices='<div id="booking-quote">'+quoteContent()+'</div>';
  if(edit) return prices+'<p class="notice">'+(appointmentId?'Güncel randevuna hesabından ulaşabilirsin.':'Kaydettiğinde aynı bağlantıdan güncel randevuna ulaşabilirsin.')+'</p>';
  const rules=prices+checkoutPolicy(branch.appointmentPolicy);
  const extras='<div id="checkout-verification"></div><label class="booking-whatsapp" hidden><input id="checkout-whatsapp" type="checkbox"><span>Randevu onayı ve hatırlatmalarını WhatsApp’tan almak istiyorum.</span></label>';
  const contact=accountContact(customerProfile);
  if(contact.complete) return rules+'<section class="checkout-account" aria-labelledby="checkout-account-title"><h3 id="checkout-account-title">Hesap bilgilerin</h3><dl>'+summaryLine('Ad soyad',contact.name)+summaryLine('Telefon',contact.phone)+'</dl></section>'+extras;
  const accountTitle=customerProfile?'Profil bilgileri':'Hesabın var mı?';
  const accountHint=customerProfile?'Profiline eklediğin bilgileri sonraki randevularında kullanabilirsin.':'Kayıtlı bilgilerini kullanmak için giriş yap. Üye olmadan da randevu alabilirsin.';
  const accountAction=customerProfile?'Profilimi tamamla':'Giriş yap';
  const account='<section class="checkout-account" aria-labelledby="checkout-account-title"><h3 id="checkout-account-title">'+accountTitle+'</h3><p class="hint">'+accountHint+'</p><a class="back" '+(customSalon?'':'data-save-checkout ' )+'href="'+accountPath+'?return='+encodeURIComponent(centralSalonPath(salon.slug))+'">'+accountAction+' '+icon('right')+'</a></section>';
  return rules+account+'<form id="details"><label class="field">Ad soyad<input name="name" required maxlength="160" autocomplete="name" placeholder="Adın ve soyadın"></label><label class="field"><span>Telefon</span><input name="phone" required type="tel" autocomplete="tel-national" placeholder="5xx xxx xx xx"></label><button class="sr-only" tabindex="-1" type="submit">Randevuyu oluştur</button></form>'+extras;
}
function primaryLabel() {
  if(busy)return 'Kaydediliyor…';
  const changed=changedServiceFields(quote?.offer,quote?.previousService);
  const confirm=quote?.changed?(changed.name || changed.duration?'Güncel bilgileri onayla':'Yeni fiyatı onayla'):
    edit?'Değişiklikleri kaydet':'Randevuyu oluştur';
  return ['Kuaför seçimine geç','Tarih ve saat seç','Bilgilerime geç',confirm][step];
}
function primary() {
  const disabled=busy || !service() || (step>=2 && (!draft.time || quoteBlocked()));
  return '<button class="primary" data-act="next" '+(disabled?'disabled':'')+'>'+esc(primaryLabel())+icon('right')+'</button>';
}
function render(focus=false,motion) {
  stopManagementDeadlineWatch();
  const s=service();
  const selection=checkoutService(s);
  const titles=['Hizmetini seç','Kuaförünü seç','Tarih ve saat seç',edit?'Değişikliği kontrol et':'Randevunu tamamla'];
  const checkoutHint=customerProfile?(accountContact(customerProfile).complete?'Randevunu hesabındaki bilgilerle oluştur.':'Eksik iletişim bilgilerini tamamla. Randevunu hesabından yönetebilirsin.'):'İletişim bilgilerini girip seçimlerini onayla.';
  const hints=['Her randevuda bir hizmet seçebilirsin.','Müsait saatler kuaför seçimine göre gösterilir.',branch?'Saat dilimi: '+branch.timeZone:'',edit?'Kaydetmeden önce yeni seçimlerini kontrol et.':checkoutHint];
  const price=checkoutPrice();
  const when=draft.day?api.dateFormat(draft.day,{month:'short',day:'numeric'})+(draft.time?' · '+api.clock(draft.time,branch.timeZone):''):'';
  const canGoBack=step>(edit?1:0);
  const back=canGoBack?'<button type="button" class="booking-dock-back" data-act="back" '+(busy?'disabled':'')+'>'+icon('left')+'Geri</button>':'';
  document.body.classList.add('booking-open');
  document.title=titles[step]+' · '+salon.name+' | hallet';
  const progress=steps.map((label,i)=>'<li><button data-step="'+i+'" '+(busy || i>=step || (edit && i===0)?'disabled':'')+' '+(i===step?'class="current" aria-current="step"':i<step?'class="done"':'')+'>'+icon(i<step?'check':symbols[i])+label+'</button></li>').join('');
  const restoreFocus=flow.querySelector('[data-loading-panel]')?.contains(document.activeElement);
  flow.innerHTML='<div class="workspace"><section class="content"><header class="progress-head"><strong>'+(edit?'Randevuyu değiştir':'Randevu al')+'</strong><span>Adım '+(step+1)+' / 4</span></header><ol class="steps" aria-label="Randevu adımları">'+progress+'</ol>'+
    '<div class="stage"><h2 id="view-title" tabindex="-1">'+titles[step]+'<span aria-hidden="true">.</span></h2><p class="hint">'+esc(hints[step])+'</p>'+(draftNotice?'<p class="notice">'+esc(draftNotice)+'</p>':'')+stepContent()+
    (message?'<p id="booking-message" class="notice error" role="alert">'+esc(message)+'</p>':'')+
    (edit?'<button class="back" data-act="abandon">Değişiklikten vazgeç</button>':'')+'</div></section>'+
    '<aside class="summary"><h2><span class="summary-icon">'+icon('book')+'</span>Randevu özeti</h2>'+(s?summaryTable(selection.serviceName,staffName(),when,selection.durationMinutes,true):'')+'<div class="sum-total"><span>Toplam</span><strong data-booking-total>'+esc(price)+'</strong></div></aside></div>'+
    '<div class="booking-dock-rail wrap"><div class="booking-dock'+(canGoBack?' has-back':'')+'"><div class="booking-dock-total"><small data-booking-dock-label>'+esc(dockPriceLabel(selection.durationMinutes))+'</small><strong data-booking-total>'+esc(price)+'</strong></div><div class="booking-dock-actions">'+back+primary()+'</div></div></div>';
  finishBookingLoading(restoreFocus);
  for(const image of flow.querySelectorAll('[data-service-photo]')){
    if(image.getAttribute('src')!==image.dataset.servicePhoto){
      image.addEventListener('error',()=>{image.src=image.dataset.servicePhoto;},{once:true});
    }
  }
  if(step===1) mountStaffPhotos();
  $('.salon-side > .summary')?.remove();
  $('.salon-side').append(flow.querySelector('.summary'));
  const form=$('#details');
  if(form) {
    form.elements.name.value=draft.name;
    const phone=halletPhone.mount(form.elements.phone);
    phone.set(draft.phone,{stored:draft.phone===accountContact(customerProfile).phone});
    form.oninput=()=>{
      const name=form.elements.name.value, number=phone.draftValue();
      const phoneChanged=api.normalizePhone(draft.phone)!==api.normalizePhone(number);
      if(draft.name.trim()!==name.trim() || phoneChanged) bookingVerification.reset();
      if(phoneChanged){
        draft.whatsappOptIn=false;
        syncWhatsAppChoice();
      }
      draft.name=name;
      draft.phone=number;
      form.elements.name.setCustomValidity('');
    };
    form.onsubmit=e=>{e.preventDefault();next();};
    for(const input of form.elements) input.disabled=busy;
  }
  $('#checkout-verification')?.append(bookingVerification.element);
  syncWhatsAppChoice();
  if(focus)focusView();
  if(motion)globalThis.halletMotion?.enter(flow.querySelector('.stage'),motion);
}
function syncWhatsAppChoice() {
  const input=$('#checkout-whatsapp');
  if(!input) return;
  input.closest('label').hidden=phoneFlags.whatsappEnabled!==true;
  input.checked=draft.whatsappOptIn===true;
  input.disabled=busy;
  input.onchange=()=>{draft.whatsappOptIn=input.checked;};
}
function setCheckoutBusy() {
  for(const input of flow.querySelectorAll('#details input, #details button, #checkout-whatsapp, [data-step]:not([aria-current]), [data-act="back"]')){
    input.disabled=busy;
  }
  for(const button of flow.querySelectorAll('[data-act="next"]')){
    button.disabled=busy || quoteBlocked();
    button.innerHTML=esc(primaryLabel())+icon('right');
  }
}
function policyDuration(minutes) {
  if(minutes % 1440===0)return minutes/1440+' gün';
  if(minutes % 60===0)return minutes/60+' saat';
  return minutes+' dakika';
}
function policyDescription(minutes) {
  if(minutes===null)return 'Çevrimiçi kapalı';
  if(minutes===0)return 'Randevu başlayana kadar';
  return 'Randevudan en az '+policyDuration(minutes)+' önce';
}
function checkoutPolicy(policy) {
  if(!policy)return '';
  return '<section class="booking-policy" aria-labelledby="checkout-policy-title"><h3 id="checkout-policy-title">İptal ve değişiklik koşulları</h3><dl>'+
    summaryLine('İptal',policyDescription(policy.cancelNoticeMinutes))+summaryLine('Değişiklik',policyDescription(policy.changeNoticeMinutes))+'</dl>'+
    (policy.cancelNoticeMinutes===null || policy.changeNoticeMinutes===null?'<p>Çevrimiçi kapalı işlemler için salonla iletişime geç.</p>':'')+'</section>';
}
function managementDeadlines(booking) {
  const deadlines=booking.appointmentDeadlines;
  if(!deadlines)return '';
  const active=['pending','confirmed'].includes(booking.status);
  const dateOptions={day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',
    hourCycle:'h23',timeZone:booking.timeZone};
  const format=new Intl.DateTimeFormat('tr-TR',dateOptions);
  const deadlineMarkup=value=>{
    if(!value)return 'Çevrimiçi kapalı';
    const date=new Date(value);
    if(date.getUTCFullYear()<=0)return esc(new Intl.DateTimeFormat('tr-TR',{...dateOptions,era:'short'}).format(date));
    return '<time datetime="'+esc(value)+'">'+esc(format.format(date))+'</time>';
  };
  const row=(label,value)=>'<div class="line"><dt>'+label+'</dt><dd>'+deadlineMarkup(value)+'</dd></div>';
  const change=booking.bookingMode?.phoneOnly===true?'':row('Değişiklik için son saat',deadlines.changeAt);
  return '<section class="booking-policy" aria-labelledby="appointment-deadlines-title"><h3 id="appointment-deadlines-title">Son işlem saatleri</h3><dl>'+
    row('İptal için son saat',deadlines.cancelAt)+change+'</dl>'+
    (active?'<p id="appointment-action-help" '+(booking.canCancel && booking.canChange?'hidden':'')+'>Yardım için salonla iletişime geç.</p>':'')+'</section>';
}
function managementActions(booking) {
  if(!['pending','confirmed'].includes(booking.status))return '';
  const change=booking.bookingMode?.phoneOnly!==true && (booking.canChange || booking.appointmentDeadlines?.changeAt)
    ?appointmentAction('edit','Randevuyu değiştir','primary',booking.canChange):'';
  const cancel=booking.canCancel || booking.appointmentDeadlines?.cancelAt
    ?appointmentAction('cancel','Randevuyu iptal et','secondary',booking.canCancel):'';
  return change || cancel?'<div class="actions appointment-actions">'+change+cancel+'</div>':'';
}
function appointmentAction(action,label,style,allowed){
  return '<div class="appointment-action"><button class="'+style+'" data-act="'+action+'" '+(allowed?'':'disabled')+'>'+label+'</button>'+
    '<small class="action-expiry" tabindex="-1" '+(allowed?'hidden':'')+'>Süre doldu</small><span class="sr-only" role="status"></span></div>';
}
function stopManagementDeadlineWatch(){
  managementDeadlineWatch?.stop();
  managementDeadlineWatch=undefined;
}
function disableExpiredAction(button,announcement){
  if(!button)return;
  const note=button.nextElementSibling;
  const hadFocus=document.activeElement===button;
  button.disabled=true;
  note.hidden=false;
  if(hadFocus)note.focus({preventScroll:true});
  else if(announcement)note.nextElementSibling.textContent=announcement;
}
function watchManagementDeadlines(booking){
  const {actionExpiration,watchActionDeadlines}=halletActionDeadlines;
  const change=flow.querySelector('[data-act="edit"]:enabled'),cancel=flow.querySelector('[data-act="cancel"]:enabled');
  if(!change && !cancel)return;
  const due={edit:change?actionExpiration(booking,'change'):null,cancel:cancel?actionExpiration(booking,'cancel'):null};
  managementDeadlineWatch=watchActionDeadlines(due,action=>{
    const button=action==='edit'?change:cancel;
    if(!button?.isConnected)return;
    const announcement=action==='edit'?'Randevu değiştirme süresi doldu.':'Randevu iptal süresi doldu.';
    const confirmation=action==='cancel' && dialog.open?dialog.querySelector('[data-act="confirm-cancel"]'):null;
    disableExpiredAction(button,confirmation?null:announcement);
    if(confirmation)disableExpiredAction(confirmation,announcement);
    const help=$('#appointment-action-help');
    if(help)help.hidden=false;
  },{now:()=>api.timeFor(booking)});
}
function renderManagement() {
  const r=entry;
  setHero(r.businessName,[r.branchName,r.address].filter(Boolean).join(' · '),r);
  const finished={completed:'Randevun tamamlandı',no_show:'Randevuna katılım olmadı',cancelled:'Randevun iptal edildi'};
  const title=finished[r.status] || (managementUpdate==='moved'?'Randevun güncellendi':managementUpdate==='created'?'Randevun oluşturuldu':'Randevu bilgileri');
  const when=new Intl.DateTimeFormat('tr-TR',{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:r.timeZone}).format(new Date(r.startsAt));
  const upcoming=['pending','confirmed'].includes(r.status) && Date.parse(r.startsAt)>api.timeFor(r);
  const phoneOnly=r.bookingMode?.phoneOnly===true;
  const nextLinks=appointmentId
    ?'<div class="actions"><a class="back" href="'+accountPath+'">Hesabımdaki randevular</a>'+
      (phoneOnly?'':'<a class="back" href="'+salonPath(r.businessSlug)+'?repeat='+encodeURIComponent(r.id)+'">Yeniden randevu al</a>')+'</div>'
    :(!upcoming && !phoneOnly?'<a class="back" href="'+salonPath(r.businessSlug)+'">Yeni randevu al</a>':'')+'<div class="actions"><button class="back" data-act="copy">'+icon('copy')+'Randevu bağlantısını kopyala</button></div><p class="hint">Bağlantıyı sakla. Bağlantıyı açan kişi randevu bilgilerine ve açık işlemlere erişebilir.</p>';
  const prices=(r.priceQuote && priceBreakdown(r.priceQuote,{includeService:false})) || '<div class="sum-total"><span>Toplam</span><strong>'+esc(api.price(r))+'</strong></div>';
  showPanel(title, '<p class="hint">'+esc(r.businessName)+' · '+esc(r.branchName)+'</p>'+summaryTable(r.serviceName,r.staffName || 'Salon ekibi',when,r.durationMinutes)+prices+
    (message?'<p class="notice" role="status">'+esc(message)+'</p>':'')+
    (phoneOnly?phoneBookingNotice(r.bookingMode,upcoming):'')+managementDeadlines(r)+managementActions(r)+nextLinks);
  watchManagementDeadlines(r);
}
function go(i) {
  const motion=i<step?'back':'forward';
  step=i;
  if(step<3) bookingVerification.reset();
  message='';draftNotice='';
  render(true,motion);
}
function showEditLoading() {
  const restoreFocus=flow.contains(document.activeElement);
  const days='<div class="calendar-day"><span class="booking-sheen"></span><span class="booking-sheen"></span></div>'.repeat(7);
  showPanel('Randevuyu değiştir','<div class="calendar-panel booking-skeleton-calendar loading-sheen" aria-hidden="true">'+
    '<div class="week-head"><span class="booking-sheen"></span><span class="booking-sheen"></span></div>'+
    '<div class="calendar-days">'+days+'</div></div><h3 class="time-title">Müsait saatler</h3>'+slotLoadingGrid(),null);
  flow.setAttribute('aria-busy','true');
  $('#status').textContent=editLoadingStatus;
  if(restoreFocus)$('#view-title').focus({preventScroll:true});
}
async function startEdit() {
  const session=generation;
  busy=true;
  showEditLoading();
  try {
    const [data,latest]=await Promise.all([readCatalog(entry.businessSlug),api.get(managementAccess())]);
    if(session!==generation)return;
    entry=latest;
    if(latest.bookingMode?.phoneOnly===true){
      renderManagement();
      focusView();
      return;
    }
    const expiration=halletActionDeadlines.actionExpiration(latest,'change');
    if(!latest.canChange || (expiration!==null && expiration<=api.timeFor(latest))){
      throw new Error('Çevrimiçi değişiklik şu anda yapılamıyor.');
    }
    const selected=data.branches.find(b=>String(b.id)===String(entry.branchId));
    if(!selected?.offerings.some(s=>String(s.id)===String(entry.offeringId))) throw new Error('Bu hizmet artık randevuya açık değil. Değişiklik için salonla iletişime geç.');
    salon=data;selectBranch(selected);draft.service=String(entry.offeringId);edit=true;busy=false;go(1);
  } catch(error){if(session===generation){message=error.message;renderManagement();focusView();}}
  finally {if(session===generation)busy=false;}
}
async function refreshManagement(text) {
  const session=++generation;
  ++slotRequest; edit=false; busy=true;
  resetQuote();
  try {
    const latest=await api.get(managementAccess());
    if(session!==generation)return;
    entry=latest;managementUpdate='';message=text;renderManagement();
  } catch(error){if(session===generation)showError(error);}
  finally{if(session===generation){busy=false;focusView();}}
}
async function bookingRequestKey(slug, body) {
  const payload=JSON.stringify([slug,body]);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload));
  const fingerprint=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  if(createAttempt?.fingerprint===fingerprint) return createAttempt.key;
  try {
    const saved=JSON.parse(sessionStorage.getItem('hallet.pending'));
    if(saved?.fingerprint===fingerprint && tokenValid(saved.key)){createAttempt=saved;return saved.key;}
  } catch {}
  createAttempt={fingerprint,key:api.newKey()};
  try {sessionStorage.setItem('hallet.pending',JSON.stringify(createAttempt));} catch {}
  return createAttempt.key;
}
async function next() {
  if(busy || !service() || (step>=2 && quoteBlocked()))return;
  if(step<3){if(step===2 && !draft.time)return;go(step+1);return;}
  let body={startsAt:draft.time};
  const accountId=edit?null:customerProfile?.id;
  if(draft.staff)body.staffId=draft.staff;
  if(edit) body.version=entry.version;
  else {
    body={...body,branchId:branch.id,offeringId:draft.service};
    if(accountId)Object.assign(body,{useAccount:true,accountId});
    const form=$('#details');
    if(form){
      const name=form.elements.name.value.trim(),phone=halletPhone.mount(form.elements.phone).value();
      form.elements.name.setCustomValidity(name?'':'Adını ve soyadını gir.');
      if(!form.reportValidity())return;
      draft.name=name;draft.phone=phone;
      body.customer={name,phone};
    }
  }
  const session=generation,slug=salon.slug;
  let verificationContext, repriced=false;
  busy=true;message='';
  if(!edit) {
    $('#booking-message')?.remove();
    setCheckoutBusy();
  }
  try{
    if(accountId){
      const {profile}=await api.customerSession();
      if(session!==generation)return;
      if(profile?.id!==accountId || ['firstName','lastName','phone'].some(field=>profile[field]!==customerProfile[field])){
        checkoutProfileChanged(profile);
        return;
      }
    }
    let result;
    if(edit){
      if(quote?.offer?.revision)body.priceRevision=quote.offer.revision;
      showAppointmentResultLoading(saveLoadingStatus);
      result=await api.move(managementAccess(),body);
    }
    else {
      const contact=body.customer || accountContact(customerProfile);
      const key=await bookingRequestKey(slug,body.customer?body:{...body,customer:{name:contact.name,phone:contact.phone}});
      verificationContext={phone:contact.phone,slug,bookingKey:key};
      const flags=await halletPhoneVerification.settings();
      if(session!==generation)return;
      phoneFlags=flags;
      syncWhatsAppChoice();
      if(phoneFlags.verificationEnabled===true || !bookingVerification.element.hidden){
        const verification=await bookingVerification.ensure(verificationContext);
        if(session!==generation || !verification)return;
        Object.assign(body,verification);
      }
      if(phoneFlags.whatsappEnabled===true)body.whatsappOptIn=draft.whatsappOptIn===true;
      if(branch.appointmentPolicy)body.appointmentPolicy=branch.appointmentPolicy;
      if(quote?.offer?.revision)body.priceRevision=quote.offer.revision;
      showAppointmentResultLoading(createLoadingStatus);
      result=await api.create(slug,body,key);
    }
    if(session!==generation)return;
    managementUpdate=edit?'moved':'created';
    if(!edit){
      appointmentId=accountId?result.id:null;
      token=accountId?null:result.manageToken;
      try {sessionStorage.removeItem('hallet.pending');} catch {}
      const path=salonPath(result.businessSlug)+(appointmentId?'?appointment='+encodeURIComponent(appointmentId):'#r='+token);
      history.pushState(null,'',path);
      loadedRoute=routeKey();
    }
    entry=result;createAttempt=null;draft=null;edit=false;
    resetQuote();
    bookingVerification.reset();
    if(token)remember(entry);
    renderManagement();
    $('#view-title').focus();
  } catch(error){
    if(session!==generation)return;
    if(handleBookingPause(error))return;
    if(error.code==='PRICE_CHANGED' && error.priceQuote?.revision){
      const previousPrice=error.priceQuote.previousPrice ?? (edit?entry.price:quote?.offer?.price ?? service().price);
      const previousService=checkoutService();
      quote={status:'ready',offer:error.priceQuote,changed:true,previousPrice,previousService};
      repriced=true;
      $('#status').textContent=error.message;
      return;
    }
    if(error.code==='APPOINTMENT_POLICY_CHANGED' && error.appointmentPolicy){
      branch.appointmentPolicy=error.appointmentPolicy;
      draftNotice=error.message;
      $('#status').textContent=draftNotice;
      return;
    }
    if(verificationContext && halletPhoneVerification.requiresVerification(error)){
      bookingVerification.reset();
      if(flow.querySelector('[data-loading-panel="detail"]'))render();
      if(await bookingVerification.ensure(verificationContext) && session===generation) message=error.message;
      return;
    }
    message=error.message;
    if(error.status===401 && accountId){
      const {profile}=await api.customerSession().catch(()=>({profile:null}));
      if(session===generation) checkoutProfileChanged(profile);
    } else if(edit && (error.status===401 || error.status===409 || !error.status)){
      await refreshManagement('Güncel randevun aşağıda. '+error.message);
      return;
    }
    if(error.status===409){bookingVerification.reset();step=2;await fetchSlots();}
  } finally {
    if(session===generation){
      busy=false;
      if(draft && (!entry || edit)){
        if(repriced){render();$('#booking-quote-title')?.focus();}
        else if(edit || message || draftNotice || step!==3) render(Boolean(message || draftNotice));
        else setCheckoutBusy();
      }
    }
  }
}
async function confirmCancel() {
  const session=generation;
  busy=true;
  try{
    dialog.close();
    showAppointmentResultLoading(cancelLoadingStatus);
    const result=await api.cancel(managementAccess(),entry.version);
    if(session!==generation)return;
    entry=result;message='';renderManagement();$('#view-title').focus();
  }catch(error){
    if(session!==generation)return;
    await refreshManagement(error.message);
  }finally{if(session===generation)busy=false;}
}
$('.skip').onclick=e=>{
  e.preventDefault();
  focusView();
};
$('#salon-info').onclick=()=>{
  if(busy || (!entry && !salon))return;
  const name=branch?.name || entry?.branchName, addr=branch?.address || entry?.address || salon?.address || entry?.businessAddress;
  const profile=salon || entry;
  openDialog('Salon bilgileri','<dl class="info-list">'+summaryLine('Salon',salon?.name || entry.businessName)+(name?summaryLine('Şube',name):'')+(addr?summaryLine('Adres',addr):'')+(profile.phone?summaryLine('Telefon',profile.phone):'')+(profile.openingHoursText?summaryLine('Çalışma saatleri',profile.openingHoursText):'')+'</dl>');
};
function showGuestBookings(){
  if(busy)return;
  const links=savedLinks();
  const account='<a class="booking-link" href="'+accountPath+'"><strong>Hesabımdaki randevular</strong>'+icon('right')+'</a>';
  const guest=links.length?links.map(x=>'<a class="booking-link" href="'+salonPath(x.slug)+'#r='+encodeURIComponent(x.token)+'"><span><strong>'+esc(x.service)+'</strong><small>'+esc(x.name)+'</small></span>'+icon('right')+'</a>').join(''):'<p class="hint">Bu sekmede açılmış randevun yok. Misafir randevuna yönetim bağlantısından ulaşabilirsin.</p>';
  openDialog('Randevularım',account+'<h3 class="saved-bookings-title">Bu sekmedeki randevular</h3>'+guest);
}
document.addEventListener('click',async e=>{
  if(e.target.closest('[data-save-checkout]'))saveCheckout();
  if(dialog.open && e.target.closest('a.booking-link'))dialog.close();
  const btn=e.target.closest('button');if(!btn || btn.disabled || busy)return;
  const d=btn.dataset;
  if(d.act==='edit' || d.act==='cancel' || d.act==='confirm-cancel'){
    managementDeadlineWatch?.refresh();
    if(btn.disabled)return;
  }
  if(d.act==='branches'){
    openDialog('Randevu şubeni seç','<p class="branch-dialog-help">Adresleri karşılaştır ve randevuya gitmek istediğin şubeyi seç.</p>'+
      salon.branches.map(b=>'<button type="button" class="branch-option" data-branch="'+esc(b.id)+'" aria-pressed="'+(b===branch)+'">'+
        '<span class="branch-pin">'+icon('pin')+'</span><span class="branch-location"><strong>'+esc(b.name)+'</strong>'+
        (b.address?'<small>'+esc(b.address)+'</small>':'')+'</span>'+icon(b===branch?'check':'right')+'</button>').join(''));
    return;
  }
  if(d.branch){
    const chosen=salon.branches.find(b=>String(b.id)===d.branch);
    dialog.close();
    if(chosen) rememberBranch(chosen);
    if(chosen && chosen!==branch){selectBranch(chosen);render(false,'view');$('#branch-choice').focus({preventScroll:true});}
    return;
  }
  if(d.week){const week=draft.week+Number(d.week); resetDate();draft.week=week;render();flow.querySelector('[data-day]').focus({preventScroll:true});return;}
  if(d.service || d.staff){
    if(d.service && d.service!==draft.service){draft.service=d.service;draft.staff='';resetDate();}
    if(d.staff){const id=d.staff==='any'?'':d.staff;if(id!==draft.staff){draft.staff=id;resetDate();}}
    message='';render();
    const key=d.service?'service':'staff';flow.querySelector('[data-'+key+'="'+CSS.escape(d[key])+'"]')?.focus({preventScroll:true});return;
  }
  if(d.day){draft.day=d.day;message='';const request=fetchSlots();flow.querySelector('[data-day="'+d.day+'"]')?.focus({preventScroll:true});await request;return;}
  if(d.time && slots.some(s=>s.startsAt===d.time)){
    draft.time=d.time;message='';void fetchQuote();render();
    flow.querySelector('[data-time="'+CSS.escape(d.time)+'"]')?.focus({preventScroll:true});return;
  }
  if(d.step!==undefined){go(Number(d.step));return;}
  switch(d.act){
    case 'reload':loadRoute();break;
    case 'slots':fetchSlots(true);break;
    case 'retry-quote':await fetchQuote();break;
    case 'back':go(step-1);break;
    case 'next':await next();break;
    case 'close':dialog.close();break;
    case 'edit':await startEdit();break;
    case 'abandon':await refreshManagement('');break;
    case 'cancel':openDialog('Randevu iptal edilsin mi?','<p class="hint">İptal edersen ayrılan saat yeniden müsait olacak.</p><div class="dialog-actions"><button class="secondary" data-act="close">Vazgeç</button>'+appointmentAction('confirm-cancel','Evet, iptal et','danger',true)+'</div>');break;
    case 'confirm-cancel':await confirmCancel();break;
    case 'copy':{
      const link=customSalon?accountOrigin+centralSalonPath(customSalon)+'#r='+encodeURIComponent(token):location.href;
      try{await navigator.clipboard.writeText(link);btn.textContent='Bağlantı kopyalandı';}
      catch{openDialog('Randevu bağlantısı','<label class="field">Kopyalanacak bağlantı<input class="copy-field" readonly placeholder="Randevuna özel yönetim bağlantısı"></label>');$('.copy-field').value=link;$('.copy-field').select();}
      break;
    }
  }
});
function onLocationChange(){if(loadedRoute!==routeKey())loadRoute();}
window.addEventListener('hashchange',onLocationChange);
window.addEventListener('popstate',onLocationChange);
function refreshPageDeadlines() {
  managementDeadlineWatch?.refresh();
  marketWatch?.timer?.refresh();
}
window.addEventListener('focus',refreshPageDeadlines);
window.addEventListener('pagehide',()=>{
  stopManagementDeadlineWatch();
  stopMarketWatch();
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshPageDeadlines();});
window.addEventListener('pageshow',e=>{if(e.persisted) loadRoute();});
loadRoute();
