const {readFile} = require('node:fs/promises');
const {readFileSync} = require('node:fs');
const {createHash} = require('node:crypto');
const path = require('node:path');
const {fail,canonicalSalonSlug} = require('./common.cjs');
const {defaultMaintenanceMessage}=require('./platform-settings.cjs');
const {browserId}=require('./browser-auth.cjs');

const publicRoot = path.join(__dirname, '..', 'public');
const panelLoadingScript = readFileSync(path.join(publicRoot, 'ui', 'panel-loading.js'), 'utf8').replace(/\r\n?/g, '\n');
const panelLoadingHash = createHash('sha256').update(panelLoadingScript).digest('base64');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const htmlChars={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>htmlChars[char]);

function supportLink(email,label){
  if(!email)return '';
  const address=encodeURIComponent(email).replace('%40','@');
  return `<a class="platform-contact" href="mailto:${escapeHtml(address)}">${label}</a>`;
}

function landingContent(content,{name,description,supportEmail}){
  let html=content.toString('utf8');
  if(name && name!=='Hallet'){
    const safeName=escapeHtml(name);
    const brandLabels=/Hallet(?= · İşletmeler için online randevu| ana sayfa| ürün önizlemesi| neler sunuyor\?)/g;
    html=html.replace(brandLabels,()=>safeName);
  }
  if(description){
    const safeDescription=escapeHtml(description);
    html=html.replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*(">)/g,
      (_,start,end)=>start+safeDescription+end);
    html=html.replace(/(<p class="intro">)[^<]*(<\/p>)/,(_,start,end)=>start+safeDescription+end);
  }
  return Buffer.from(html.replace('<!-- platform-contact -->',()=>supportLink(supportEmail,'Destek')));
}

async function serveMaintenance(req,res,settings){
  const html=await readFile(path.join(publicRoot,'maintenance','index.html'),'utf8');
  const tokens={name:escapeHtml(settings.name||'Hallet'),message:escapeHtml(settings.maintenanceMessage||defaultMaintenanceMessage),
    contact:supportLink(settings.supportEmail,'Destek ile iletişime geç')};
  const content=Buffer.from(html.replace(/\{\{(name|message|contact)\}\}/g,(_,key)=>tokens[key]));
  res.writeHead(503,{
    'Content-Type':types['.html'],'Content-Length':content.length,'Cache-Control':'no-store','Retry-After':'60',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  });
  res.end(req.method==='HEAD'?undefined:content);
  return true;
}

async function servePublic(pathname, req, res, searchParams, {loadSettings,bookingDomain}={}) {
  const salon = /^\/s\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/.exec(pathname);
  const isHome = pathname === '/' || pathname === '/index.html';
  const isSignup = pathname === '/isletme-kayit' || pathname === '/isletme-kayit/';
  const isDirectory = pathname === '/salonlar' || pathname === '/salonlar/';
  const isBooking = isDirectory || (salon && salon[1].length <= 100);
  const showGuestBookings = isHome && searchParams?.get('randevularim') === '1';
  const panel = /^\/panel(?:\/([a-z0-9]+(?:-[a-z0-9]+)*))?\/?$/.exec(pathname);
  const isPanel = panel && (!panel[1] || panel[1].length <= 100);
  const owner = /^\/isletme(?:\/([a-z0-9]+(?:-[a-z0-9]+)*))?\/?$/.exec(pathname);
  const isOwner = owner && (!owner[1] || owner[1].length <= 100);
  const isCustomer = pathname === '/hesabim' || pathname === '/hesabim/';
  const isPasswordReset = pathname === '/sifre-sifirla' || pathname === '/sifre-sifirla/';
  const isPasswordResetAsset = /^\/reset\/(?:style\.css|screen\.js|link\.js)$/.test(pathname);
  const isPlatform = /^\/hallet-admin(?:\/(?:isletmeler|faturalandirma|kullanicilar\/(?:customer|staff))\/[1-9]\d{0,19})?\/?$/.test(pathname);
  const isBrandAsset = /^\/brand\/hallet-(?:favicon\.ico|favicon-32\.png|apple-touch-icon\.png|icon-(?:192|512)\.png|maskot(?:-logo)?\.png|wordmark\.png|og-twitter\.jpg)$/.test(pathname);
  const isAsset = /^\/(?:favicon\.ico|hallet-logo\.png|og-twitter\.jpg|ui\/(?:motion\.js|panel-shortcuts\.(?:js|css)|transitions\.(?:js|css))|(?:staff|owner|customer|landing)\/(?:screen\.js|style\.css)|landing\/(?:plans\.js|signup\.(?:js|css))|staff\/(?:account\.(?:js|css)|login\.css)|owner\/(?:shifts\.js|(?:image-crop|booking-editor|agenda-calendar|reports|finance|onboarding|services)\.(?:js|css))|booking\/(?:[a-z0-9_-]+\.(?:js|css|jpg|png)|fonts\/[a-z0-9_-]+\.woff2))$/.test(pathname);
  const isPlatformAsset = /^\/platform\/(?:screen\.js|style\.css|(?:business-detail|subscriptions|plans|traffic|users|billing|notifications|announcements|support|integrations|system-status|badges|permissions|audit|settings|levels|market|domains|service-gallery)\.(?:js|css))$/.test(pathname);
  const isSharedAsset = /^\/ui\/(?:announcement-feed|level-badges|telegram)\.(?:js|css)$/.test(pathname) || pathname==='/ui/profile-avatar.js' ||
    ['/ui/market.css','/ui/market-rental-clock.js','/ui/login-loading.js'].includes(pathname);
  const isOwnerAsset = /^\/owner\/(?:support|levels|market|domains|campaigns)\.(?:js|css)$/.test(pathname);
  const isStaffLevelAsset = /^\/staff\/levels\.(?:js|css)$/.test(pathname);
  const isMaintenanceAsset = pathname==='/maintenance/style.css';
  const isAppPage = isHome || isSignup || isBooking || isPanel || isOwner || isCustomer ||
    (isPasswordReset && searchParams?.get('panel')!=='platform');
  if (!isAppPage && !isPlatform && !isPasswordReset && !isPasswordResetAsset && !isAsset && !isBrandAsset && !isPlatformAsset && !isSharedAsset && !isOwnerAsset && !isStaffLevelAsset && !isMaintenanceAsset) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    fail(405, 'Yöntem desteklenmiyor.');
  }
  const settings=isAppPage?await loadSettings?.():null;
  if(settings?.maintenanceEnabled)return serveMaintenance(req,res,settings);

  const slug=(owner || panel || salon)?.[1];
  if(slug && slug.length<=100){
    const canonical=canonicalSalonSlug(slug);
    if(slug!==canonical){
      const query=searchParams?.toString();
      res.writeHead(308,{Location:'/'+pathname.split('/')[1]+'/'+canonical+(query?'?'+query:''),'Cache-Control':'no-cache','Referrer-Policy':'no-referrer'});
      res.end();
      return true;
    }
  }

  const filename = isPasswordReset ? 'reset/index.html' : isPlatform ? 'platform/index.html' : isOwner ? 'owner/index.html' : isPanel ? 'staff/index.html' : isCustomer ? 'customer/index.html'
    : isBooking || showGuestBookings ? 'booking/index.html' : isHome ? 'index.html' : isSignup ? 'landing/signup.html' : pathname.slice(1);
  let content;
  try {
    content = await readFile(path.join(publicRoot, filename));
  } catch (error) {
    if (error.code === 'ENOENT') fail(404, 'Adres bulunamadı.');
    throw error;
  }
  if(filename==='index.html' && settings)content=landingContent(content,settings);
  if(isOwner && owner[1] && searchParams?.get('kurulum')==='1'){
    content=Buffer.from(content.toString('utf8')
      .replace('id="owner-opening"','id="owner-opening" hidden')
      .replace('id="workspace" hidden','id="workspace"')
      .replace('id="owner-setup-loading" hidden','id="owner-setup-loading"'));
  }
  if(isOwner || isPlatform){
    content=Buffer.from(content.toString('utf8').replace('<!-- panel-loading-script -->',()=>`<script>${panelLoadingScript}</script>`));
  }
  if(isOwner && !browserId(req)){
    content=Buffer.from(content.toString('utf8').replace('<html lang="tr">','<html lang="tr" data-owner-session-absent>'));
  }
  if(isPasswordReset && ['staff','owner'].includes(searchParams?.get('panel'))){
    content=Buffer.from(content.toString('utf8').replace('id="reset-loading"', 'id="reset-loading" data-business'));
  }
  if(filename==='booking/index.html'){
    let html=content.toString('utf8');
    const view=searchParams?.has('appointment')?'detail':(isDirectory || showGuestBookings)?'directory':null;
    if(view){
      html=html.replace('<main class="wrap board">',`<main class="wrap board" data-booking-view="${view}">`)
        .replace('href="#view-title"',`href="#${view}-loading-title"`);
      if(view==='directory')html=html.replace('>Randevu bilgileri yükleniyor.</div>','>Salonlar yükleniyor.</div>');
    }
    if(bookingDomain){
      const meta=`<meta name="hallet-booking-slug" content="${escapeHtml(bookingDomain.slug)}">
  <meta name="hallet-account-origin" content="${escapeHtml(bookingDomain.origin)}">`;
      html=html.replace('</head>',()=>meta+'\n</head>');
    }
    content=Buffer.from(html);
  }
  res.writeHead(200, {
    'Content-Type': types[path.extname(filename)],
    'Content-Length': content.length,
    'Cache-Control': isOwner || isPasswordReset?'no-store':'no-cache',
    'Referrer-Policy': 'no-referrer',
    ...(isPlatform||isPasswordReset?{'Content-Security-Policy':"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"+
      (isPlatform?`; img-src 'self' data:; script-src 'self' 'sha256-${panelLoadingHash}'`:'')}:{}),
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(req.method === 'HEAD' ? undefined : content);
  return true;
}

module.exports = {servePublic};
