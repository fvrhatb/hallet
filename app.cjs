const http = require('node:http');
const {isIP}=require('node:net');
const {connect} = require('./database/connection.cjs');
const {browserId,ensureBrowser}=require('./api/browser-auth.cjs');
const {fail,id,salonSlug,transaction} = require('./api/common.cjs');
const {listSlots} = require('./api/availability.cjs');
const {createBooking,readBooking,replacementSlots,moveBooking,cancelBooking} = require('./api/bookings.cjs');
const {bookingMode,requireOnlineSalon} = require('./api/booking-mode.cjs');
const {loadCampaigns,offerCampaigns}=require('./api/campaigns.cjs');
const {readPriceQuote}=require('./api/booking-price.cjs');
const {resumeStaffSession,authenticate,agenda,staffPanels} = require('./api/staff.cjs');
const {staffSchedule} = require('./api/schedule.cjs');
const {ownerApi,requireOwner} = require('./api/owner.cjs');
const {servePublic} = require('./api/public.cjs');
const {wantsHttpErrorPage,serveHttpError,serveHttpErrorResource}=require('./api/http-errors.cjs');
const {readProfile} = require('./api/profile.cjs');
const {policyJoin,policyColumns,appointmentPolicy}=require('./api/appointment-policy.cjs');
const {maxLogoBytes,maxCoverBytes,serveImage,sendPng} = require('./api/logo.cjs');
const {maxServiceImageBytes,readPublicServiceImage}=require('./api/service-images.cjs');
const {maxStaffImageBytes,readPublicStaffImage}=require('./api/staff-images.cjs');
const {maxGalleryJsonBytes,listGallery,readPhoto,addPhoto,updatePhoto}=require('./api/service-gallery.cjs');
const {addCategory,updateCategory,removeCategory}=require('./api/service-gallery-categories.cjs');
const {readAccount,saveAccount,requestGoogleEmail,confirmGoogleEmail} = require('./api/account.cjs');
const {createGoogleLogin} = require('./api/google-login.cjs');
const {customerApi,requireCustomer,requireCustomerOrigin} = require('./api/customer-routes.cjs');
const {readCustomerSession,loginStaffWithPassword,clearCustomerSession} = require('./api/customer-account.cjs');
const {requestPasswordReset,confirmPasswordReset}=require('./api/password-reset.cjs');
const {createPlatformAdmin,platformOverview,platformBusinesses}=require('./api/platform-admin.cjs');
const {checkPlatformPermission,canUsePlatformModule,listOperators,readOperator,createOperator,updateOperator,platformBusinessOptions}=require('./api/platform-permissions.cjs');
const {businessChanges,readPlatformBusiness,changePlatformBusiness}=require('./api/platform-business-detail.cjs');
const {platformSubscriptions,renewPlatformSubscription}=require('./api/platform-subscriptions.cjs');
const {platformAppointmentTraffic}=require('./api/platform-traffic.cjs');
const {platformUsers,readPlatformUser,changePlatformUserSuspension}=require('./api/platform-users.cjs');
const {platformBilling,readPlatformBilling,recordCharge,recordPayment,voidBillingEntry}=require('./api/platform-billing.cjs');
const {listPlatformNotifications,retryPlatformNotification,trackVerificationMail}=require('./api/platform-notifications.cjs');
const {publishAnnouncement,archiveAnnouncement,listAnnouncements,announcementFeed}=require('./api/platform-announcements.cjs');
const {replyToTicket,resolveTicket,readTicket,listTickets}=require('./api/support-tickets.cjs');
const {dispatchSupportReply}=require('./api/support-mail.cjs');
const {readPlans,updatePlan}=require('./api/plan-catalog.cjs');
const {hasActiveMultiPlan}=require('./api/plan-benefits.cjs');
const {phoneApi,bookingPhoneScope,alreadyVerified} = require('./api/phone-routes.cjs');
const {createPhoneVerification} = require('./api/phone-verification.cjs');
const {createAppointmentNotifications} = require('./api/appointment-notifications.cjs');
const {createIntegrationProviders,createIntegrationControl,integrationScope}=require('./api/platform-integrations.cjs');
const {createIntegrationProbes}=require('./api/integration-probes.cjs');
const {readTelegramPlatform,saveTelegramPlatform,readTelegramMember,saveTelegramBusiness,beginTelegramLink,unlinkTelegram,
  telegramBookingScope}=require('./api/telegram.cjs');
const {readPlatformSystemStatus}=require('./api/platform-system-status.cjs');
const {defaultMaintenanceMessage,readPlatformSettings,updatePlatformSettings,createPlatformSettingsCache,maintenanceActive}=require('./api/platform-settings.cjs');
const {readPlatformAudit}=require('./api/platform-audit.cjs');
const {writePlatformAuditCsv}=require('./api/platform-audit-csv.cjs');
const {saveLevelConfig,listLevelBusinesses,readLevelDetails,setBusinessLevelPreference,adjustLevelPoints,
  readLevelBadgeCatalog,saveLevelBadgeCatalog}=require('./api/platform-levels.cjs');
const {readStaffLevels}=require('./api/staff-levels.cjs');
const {marketProducts,saveMarketProduct,listMarketBusinesses,readMarketBusiness,changeMarketCredit,readMarketAppearance,readPublicMarketBadges}=require('./api/market.cjs');
const {sendBusinessCode,createBusiness} = require('./api/business-signup.cjs');
const {publicMembershipOverview} = require('./api/membership.cjs');
const {readPublicSpecialBadges}=require('./api/special-badges.cjs');
const {readBadgeOverrides}=require('./api/badge-overrides.cjs');
const {listPlatformBadges,readPlatformBadges,changePlatformBadge}=require('./api/platform-badges.cjs');
const {createDomainService,readRequestHostname,customRequestPath,isCustomPublicAsset,proofPath}=require('./api/custom-domains.cjs');

async function readBody(req,contentType,limit) {
  if(req.headers['content-type']?.split(';')[0].trim()!==contentType) fail(415,contentType+' gerekli.');
  if(Number(req.headers['content-length'])>limit) fail(413,'İstek gövdesi çok büyük.');
  const chunks=[]; let len=0;
  for await(const chunk of req) {
    len+=chunk.length;
    if(len>limit) fail(413,'İstek gövdesi çok büyük.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,len);
}
async function jsonBody(req,limit=16384) {
  const buffer=await readBody(req,'application/json',limit);
  let value;
  try { value=JSON.parse(buffer.toString('utf8')); } catch {fail(400,'JSON okunamadı.');}
  if(!value || typeof value!=='object' || Array.isArray(value)) fail(400,'JSON nesnesi gerekli.');
  return value;
}
function fields(obj,allowed) {
  if(Object.keys(obj).some(key=>!allowed.includes(key))) fail(400,'Beklenmeyen istek alanı.');
  return obj;
}
function queuePasswordMail(mailer,method,message) {
  if(!message || !mailer.ready || typeof mailer[method]!=='function')return;
  // SMTP latency must not reveal whether the address matched an account.
  setImmediate(async()=>{
    try {await mailer[method](message);}
    catch {console.error('password_reset_mail_failed');}
  });
}
async function publicBusinessBadges(conn,business){
  const badgeOverrides=await readBadgeOverrides(conn,[business.id]);
  const marketAppearance=await readMarketAppearance(conn,business.id);
  const marketBadges=await readPublicMarketBadges(conn,business.id);
  if(marketAppearance.rental){
    const {id,name,description,endsAt}=marketAppearance.rental;
    for(const badge of marketBadges)badge.equipped=false;
    marketBadges.unshift({id:'rental-'+id,name,description,endsAt,kind:'rental',style:marketAppearance.badge.style,equipped:true});
  }
  return {...publicMembershipOverview({...business,badgeOverrides}),
    specialBadges:await readPublicSpecialBadges(conn,business.id,undefined,badgeOverrides),
    marketAppearance,marketBadges};
}

async function catalog(conn,slug,campaignsEnabled) {
  const [business]=await conn.query(`SELECT b.id,b.name,b.slug,b.created_at createdAt,b.time_zone zone,g.badge_months grantedMonths,g.reason grantReason,
    bm.phone_only,bm.phone FROM businesses b LEFT JOIN business_badge_grants g ON g.business_id=b.id
    LEFT JOIN business_booking_modes bm ON bm.business_id=b.id WHERE b.slug=? AND b.is_active`,[salonSlug(slug)]);
  if(!business) fail(404,'Salon bulunamadı.');
  const branches=await conn.query(`SELECT br.id,br.slug,br.name,br.address,COALESCE(br.time_zone,b.time_zone) timeZone,
    COALESCE(br.booking_horizon_days,b.booking_horizon_days) bookingHorizonDays,${policyColumns}
    FROM branches br JOIN businesses b ON b.id=br.business_id ${policyJoin} WHERE br.business_id=? AND br.is_active ORDER BY br.name`,[business.id]);
  const offerings=await conn.query(`SELECT o.id,o.branch_id branchId,s.name,s.description,s.id serviceId,i.digest imageVersion,
    o.duration_minutes durationMinutes,o.price_mode priceMode,o.price_amount price,o.currency_code currency,o.price_note priceNote
    FROM offerings o JOIN services s ON s.business_id=o.business_id AND s.id=o.service_id JOIN branches br ON br.business_id=o.business_id AND br.id=o.branch_id
    LEFT JOIN service_images i ON i.business_id=s.business_id AND i.service_id=s.id
    WHERE o.business_id=? AND s.is_active AND o.is_active AND br.is_active ORDER BY s.name`,[business.id]);
  const staff=await conn.query(`SELECT r.id,r.name,er.offering_id offeringId,i.digest imageVersion FROM offering_resources er
    JOIN resources r ON r.business_id=er.business_id AND r.id=er.resource_id JOIN branch_resources br ON br.business_id=er.business_id AND br.branch_id=er.branch_id AND br.resource_id=er.resource_id
    LEFT JOIN staff_images i ON i.business_id=r.business_id AND i.resource_id=r.id
    WHERE er.business_id=? AND er.is_active AND br.is_active AND r.is_active AND r.kind='staff' ORDER BY r.name`,[business.id]);
  const campaignContext=campaignsEnabled?await loadCampaigns(conn,business.id,{timeZone:business.zone}):null;
  const now=new Date();
  const result={name:business.name,slug,...(campaignContext?{campaignsEnabled:true}:{}),branches:branches.map(({cancel_notice,change_notice,...b})=>({
    ...b,appointmentPolicy:appointmentPolicy({cancel_notice,change_notice}),
    offerings:offerings.filter(o=>o.branchId===b.id).map(({serviceId,imageVersion,...o})=>({
      ...o,description:o.description??null,image:imageVersion?`/api/v1/salons/${slug}/service-images/${serviceId}?v=${imageVersion}`:null,
      ...(campaignContext?{campaigns:offerCampaigns(campaignContext,{id:o.id,branch_id:o.branchId,service_id:serviceId,
        price_mode:o.priceMode,price_amount:o.price,currency_code:o.currency},{now})}:{}),
      staff:staff.filter(s=>s.offeringId===o.id).map(s=>({id:s.id,name:s.name,
        image:s.imageVersion?`/api/v1/salons/${slug}/staff-images/${s.id}?v=${s.imageVersion}`:null}))
    }))}))};
  return {...result,...await readProfile(conn,business.id,slug),...await publicBusinessBadges(conn,business),
    bookingMode:bookingMode(business,{publicView:true})};
}
function createServer({secret=process.env.HALLET_API_SECRET,open=connect,mailer,google,phoneVerification,notifications,telegramBot,
  platformEnv=process.env,integrationEnv=process.env,integrationProbe,settingsEnabled=open===connect,settingsNow=Date.now,
  domainEnv=process.env,domainService,campaignsEnabled=open===connect && process.env.HALLET_CAMPAIGNS_ENABLED!=='0'}={}) {
  if(typeof secret!=='string'||Buffer.byteLength(secret)<32) throw new Error('HALLET_API_SECRET en az 32 bayt olmalı.');
  const attempts=new Map();
  const underPassenger=Boolean(globalThis.PhusionPassenger);
  const domains=domainService??createDomainService({env:domainEnv,secret});
  const platform=createPlatformAdmin(platformEnv);
  const googleLogin=google ?? createGoogleLogin({secret,platform,env:integrationEnv});
  const providers=createIntegrationProviders({env:integrationEnv,secret,google:googleLogin,phoneVerification,notifications,mailer});
  const environmentScope=integrationScope(integrationEnv);
  const telegram=telegramBot??providers.telegram;
  const settingsScope=integrationScope({HALLET_BIND_HOST:integrationEnv.HALLET_BIND_HOST,GOOGLE_REDIRECT_URI:integrationEnv.GOOGLE_REDIRECT_URI});
  const controls=createIntegrationControl({profiles:providers.profiles,scope:environmentScope,
    probe:integrationProbe??createIntegrationProbes({env:integrationEnv,google:googleLogin,mailer:providers.smtp}),
    googleRequired:async conn=>platform.primaryGoogleConfigured&&!platform.passwordConfigured&&!await platform.hasPrimaryPassword(conn)});
  const platformSession=(req,operator=null,activeGoogle=false)=>({configured:platform.configured,passwordEnabled:platform.configured,
    googleEnabled:activeGoogle && platform.googleConfigured && googleLogin.isAvailable(req),operator});
  const noSMS=createPhoneVerification({env:{},secret});
  const noWhatsApp=createAppointmentNotifications({env:{}});
  const noSMTP={ready:false};
  const routesUsingIntegrations={
    platformSession:['google'],platformLogin:['google'],platformLogout:['google'],
    googleStart:['google'],googleFinish:['google'],staffCustomerReturn:['google'],customerPanelEntry:['google'],
    phoneStart:['sms'],phoneCheck:['sms'],customerProfile:['sms'],bookings:['sms','whatsapp'],
    manage:['whatsapp'],customerBooking:['whatsapp'],ownerBookings:['whatsapp'],
    platformNotifications:['whatsapp'],platformNotificationRetry:['whatsapp'],
    businessCode:['smtp'],customerRegister:['smtp'],requestGoogleEmail:['smtp'],platformSupportReply:['smtp'],
    passwordResetRequest:['smtp'],passwordResetConfirm:['smtp'],
    ownerTelegram:['telegram'],ownerTelegramLink:['telegram'],staffTelegram:['telegram'],staffTelegramLink:['telegram']
  };
  let connectionsInUse=0;
  const settingsCache=createPlatformSettingsCache(async()=>{
    if(connectionsInUse>=12)fail(503,'Ajanda meşgul. Biraz sonra tekrar deneyin.');
    connectionsInUse++;
    let connection;
    try {
      connection=await open();
      return await readPlatformSettings(connection,settingsScope);
    }finally{
      if(connection)await connection.end().catch(()=>{});
      connectionsInUse--;
    }
  });
  const publicOptions=settingsEnabled?{loadSettings:async()=>{
    const settings=await settingsCache.load();
    return settings&&{...settings,maintenanceEnabled:maintenanceActive(settings,settingsNow())};
  }}:undefined;
  async function requestIntegrationState(keys){
    if(!keys.some(key=>providers.profiles[key].configured))return controls.runtime(null,keys);
    if(connectionsInUse>=12)fail(503,'Ajanda meşgul. Biraz sonra tekrar deneyin.');
    connectionsInUse++;
    let conn;
    try {
      conn=await open();
      return await controls.runtime(conn,keys);
    } finally {
      if(conn)await conn.end().catch(()=>{});
      connectionsInUse--;
    }
  }
  function limit(key,max) {
    const now=Date.now();
    if(attempts.size>4096) for(const [k,v] of attempts) if(v.until<=now) attempts.delete(k);
    let state=attempts.get(key);
    if(!state || state.until<=now) {
      if(!state && attempts.size>=8192) fail(429,'Biraz sonra tekrar deneyin.');
      state={count:0,until:now+60000}; attempts.set(key,state);
    }
    if(++state.count>max) fail(429,'Biraz sonra tekrar deneyin.');
  }
  return http.createServer({requestTimeout:15000,headersTimeout:12000},async(req,res)=>{
    let conn, reserved=false, requestedPath;
    const reply=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value,(_,v)=>typeof v==='bigint'?String(v):v));};
    try {
      const url=new URL(req.url,'http://localhost');
      const passengerAddress=underPassenger?req.headers['!~passenger-client-address']:undefined;
      const ip=typeof passengerAddress==='string'&&isIP(passengerAddress)?passengerAddress:req.socket.remoteAddress;
      requestedPath=url.pathname;
      if(await serveHttpErrorResource(requestedPath,req,res))return;
      async function connection(){
        if(conn)return conn;
        if(connectionsInUse>=12)fail(503,'Ajanda meşgul. Biraz sonra tekrar deneyin.');
        connectionsInUse++;
        reserved=true;
        conn=await open();
        return conn;
      }
      let customHost;
      if(domains.configured){
        const hostname=readRequestHostname(req.headers.host);
        if(url.pathname==='/_edge/custom-domain'){
          if(req.method!=='GET' || !domains.allowedMain.has(hostname) || !domains.edgeAuthorized(url.searchParams.get('key'))){
            fail(404,'Adres bulunamadı.');
          }
          limit('domain-edge:'+ip,120);
          const claimed=readRequestHostname(url.searchParams.get('domain'));
          if(!claimed || claimed!==url.searchParams.get('domain'))fail(404,'Adres bulunamadı.');
          const row=await domains.host(await connection(),claimed);
          if(row?.dnsStatus!=='verified' || row.routingStatus!=='ready' || !await hasActiveMultiPlan(conn,row.businessId)){
            fail(404,'Adres bulunamadı.');
          }
          res.writeHead(204,{'Cache-Control':'no-store'});return res.end();
        }
        if(!domains.allowedMain.has(hostname)){
          if(!hostname)fail(404,'Adres bulunamadı.');
          if(isCustomPublicAsset(url.pathname) && await servePublic(url.pathname,req,res,url.searchParams))return;
          customHost=await domains.host(await connection(),hostname);
          if(!customHost || !await hasActiveMultiPlan(conn,customHost.businessId))fail(404,'Adres bulunamadı.');
          if(url.pathname===proofPath && req.method==='HEAD' && customHost.dnsStatus==='verified'){
            res.writeHead(204,{'X-Hallet-Domain-Proof':domains.proofFor(customHost),'Cache-Control':'no-store'});return res.end();
          }
          if(!domains.isActive(customHost))fail(404,'Bu alan adı henüz etkin değil.');
          const pathname=customRequestPath(url.pathname,customHost.businessSlug);
          if(!pathname)fail(404,'Adres bulunamadı.');
          url.pathname=pathname;
        }
      }
      if(url.pathname==='/healthz'){
        if(!['GET','HEAD'].includes(req.method)){
          res.setHeader('Allow','GET, HEAD');
          fail(405,'Yöntem desteklenmiyor.');
        }
        return reply(200,{status:'up'});
      }
      const bookingDomain=customHost?{slug:customHost.businessSlug,origin:domains.origin}:undefined;
      if(await servePublic(url.pathname,req,res,url.searchParams,{...publicOptions,bookingDomain})) return;
      const paths=/^\/api\/v1\/salons\/([a-z0-9-]+)(?:\/(availability|bookings|quote|logo|cover))?$/.exec(url.pathname);
      const serviceImage=/^\/api\/v1\/salons\/([a-z0-9-]+)\/service-images\/([1-9]\d{0,19})$/.exec(url.pathname);
      const ownerServiceImage=/^\/api\/v1\/owner\/services\/([1-9]\d{0,19})\/image$/.exec(url.pathname);
      const staffImage=/^\/api\/v1\/salons\/([a-z0-9-]+)\/staff-images\/([1-9]\d{0,19})$/.exec(url.pathname);
      const ownerStaffImage=/^\/api\/v1\/owner\/staff\/([1-9]\d{0,19})\/image$/.exec(url.pathname);
      const galleryImage=/^\/api\/v1\/service-gallery\/([1-9]\d{0,19})\/image$/.exec(url.pathname);
      const platformGalleryPhoto=/^\/api\/v1\/platform\/service-gallery\/([1-9]\d{0,19})(\/image)?$/.exec(url.pathname);
      const platformGalleryCategory=/^\/api\/v1\/platform\/service-gallery\/categories\/([a-z0-9][a-z0-9-]{0,31})$/.exec(url.pathname);
      const customerBooking=/^\/api\/v1\/customer\/bookings\/([1-9]\d{0,19})(\/availability)?$/.exec(url.pathname);
      const platformBusiness=/^\/api\/v1\/platform\/businesses\/([^/]+)(?:\/([a-z-]+))?$/.exec(url.pathname);
      const platformPlan=/^\/api\/v1\/platform\/plans\/([^/]+)$/.exec(url.pathname);
      const platformOperator=/^\/api\/v1\/platform\/operators\/([1-9]\d{0,19})$/.exec(url.pathname);
      const platformUser=/^\/api\/v1\/platform\/users\/([^/]+)\/([^/]+)(\/suspension)?$/.exec(url.pathname);
      const billing=/^\/api\/v1\/platform\/billing\/([^/]+)(?:\/(charges|payments)(?:\/([^/]+)\/void)?)?$/.exec(url.pathname);
      const billingRoute=billing && (billing[3]?'platformBillingVoid':billing[2]?'platformBillingRecord':'platformBillingDetail');
      const notificationRetry=/^\/api\/v1\/platform\/notifications\/([1-9]\d{0,19})\/retry$/.exec(url.pathname);
      const announcementArchive=/^\/api\/v1\/platform\/announcements\/([1-9]\d{0,19})\/archive$/.exec(url.pathname);
      const platformSupport=/^\/api\/v1\/platform\/support\/([1-9]\d{0,19})(?:\/(replies|resolve))?$/.exec(url.pathname);
      const ownerSupport=/^\/api\/v1\/owner\/support\/([1-9]\d{0,19})(\/replies)?$/.exec(url.pathname);
      const integrationPath=/^\/api\/v1\/platform\/integrations\/([a-z-]+)(\/test)?$/.exec(url.pathname);
      const badgePath=/^\/api\/v1\/platform\/badges\/([1-9]\d{0,19})(?:\/([a-z0-9-]+))?$/.exec(url.pathname);
      const platformLevel=/^\/api\/v1\/platform\/levels\/([1-9]\d{0,19})(\/adjustments)?$/.exec(url.pathname);
      const marketProduct=/^\/api\/v1\/platform\/market\/products\/([1-9]\d{0,19})$/.exec(url.pathname);
      const marketBusiness=/^\/api\/v1\/platform\/market\/businesses\/([1-9]\d{0,19})(\/credits)?$/.exec(url.pathname);
      const ownerDomain=/^\/api\/v1\/owner\/domains\/([1-9]\d{0,19})(\/check)?$/.exec(url.pathname);
      const platformDomain=/^\/api\/v1\/platform\/domains\/([1-9]\d{0,19})\/check$/.exec(url.pathname);
      const supportRoute=platformSupport?(platformSupport[2]==='replies'?'platformSupportReply':platformSupport[2]==='resolve'?'platformSupportResolve':'platformSupportDetail'):
        ownerSupport?(ownerSupport[2]?'ownerSupportReply':'ownerSupportDetail'):null;
      const businessAction=platformBusiness?.[2];
      const businessRoute=platformBusiness && (businessAction===undefined?'platformBusinessDetail':
        Object.hasOwn(businessChanges,businessAction)?'platformBusinessChange':undefined);
      const userRoute=platformUser && (platformUser[3]?'platformUserSuspension':'platformUserDetail');
      const route=paths ? (paths[2]||'catalog') : customerBooking ? (customerBooking[2]?'customerAvailability':'customerBooking') : businessRoute || userRoute || billingRoute ||
        (serviceImage&&'serviceImage') || (ownerServiceImage&&'ownerServiceImage') ||
        (staffImage&&'staffImage') || (ownerStaffImage&&'ownerStaffImage') ||
        (galleryImage&&'galleryImage') || (platformGalleryPhoto&&(platformGalleryPhoto[2]?'platformGalleryImage':'platformGalleryEdit')) ||
        (platformGalleryCategory&&'platformGalleryCategoryEdit') ||
        (notificationRetry && 'platformNotificationRetry') || (announcementArchive && 'platformAnnouncementArchive') ||
        supportRoute || (integrationPath && (integrationPath[2]?'platformIntegrationTest':'platformIntegrationChange')) ||
        (badgePath && (badgePath[2]?'platformBadgeChange':'platformBadgeDetail')) ||
        (platformLevel && (platformLevel[2]?'platformLevelAdjustment':'platformLevelBusiness')) ||
        (marketProduct&&'platformMarketProductEdit') || (marketBusiness&&(marketBusiness[2]?'platformMarketCredits':'platformMarketBusiness')) ||
        (ownerDomain&&(ownerDomain[2]?'ownerDomainCheck':'ownerDomainRemove')) || (platformDomain&&'platformDomainCheck') ||
        (platformPlan && 'platformPlanChange') || (platformOperator && 'platformOperatorDetail') || ({
        '/api/v1/salons':'salons','/api/v1/staff/login':'login','/api/v1/staff/resume':'staffResume','/api/v1/staff/agenda':'agenda','/api/v1/staff/schedule':'schedule',
        '/api/v1/staff/account':'staffAccount','/api/v1/staff/panels':'staffPanels','/api/v1/staff/customer-return':'staffCustomerReturn','/api/v1/staff/google-email':'requestGoogleEmail',
        '/api/v1/staff/google-email/verify':'confirmGoogleEmail',
        '/api/v1/staff/google/status':'googleStatus','/api/v1/staff/google/start':'googleStart',
        '/api/v1/staff/google/callback':'googleCallback','/api/v1/staff/google/finish':'googleFinish',
        '/api/v1/browser/session':'browserSession','/api/v1/customer/session':'customerSession','/api/v1/customer/panels':'customerPanels','/api/v1/customer/panel-entry':'customerPanelEntry','/api/v1/customer/register':'customerRegister',
        '/api/v1/customer/verify':'customerVerify','/api/v1/customer/login':'customerLogin',
        '/api/v1/password-reset/request':'passwordResetRequest','/api/v1/password-reset/confirm':'passwordResetConfirm',
        '/api/v1/customer/logout':'customerLogout','/api/v1/customer/profile':'customerProfile',
        '/api/v1/customer/communication':'customerCommunication',
        '/api/v1/customer/bookings':'customerBookings',
        '/api/v1/business/signup/code':'businessCode','/api/v1/business/signup':'businessSignup',
        '/api/v1/plans':'plans','/api/v1/platform/plans':'platformPlans',
        '/api/v1/platform/session':'platformSession','/api/v1/platform/login':'platformLogin','/api/v1/platform/logout':'platformLogout',
        '/api/v1/platform/access':'platformAccess','/api/v1/platform/panels':'platformPanels',
        '/api/v1/platform/overview':'platformOverview','/api/v1/platform/businesses':'platformBusinesses',
        '/api/v1/platform/subscriptions':'platformSubscriptions','/api/v1/platform/subscriptions/renew':'platformSubscriptionRenew',
        '/api/v1/platform/appointment-traffic':'platformAppointmentTraffic',
        '/api/v1/platform/users':'platformUsers',
        '/api/v1/platform/billing':'platformBilling',
        '/api/v1/platform/notifications':'platformNotifications',
        '/api/v1/platform/announcements':'platformAnnouncements',
        '/api/v1/owner/announcements':'ownerAnnouncements',
        '/api/v1/staff/announcements':'staffAnnouncements',
        '/api/v1/staff/levels':'staffLevels',
        '/api/v1/customer/announcements':'customerAnnouncements',
        '/api/v1/platform/support':'platformSupport','/api/v1/owner/support':'ownerSupport',
        '/api/v1/platform/integrations':'platformIntegrations',
        '/api/v1/platform/telegram/preferences':'platformTelegramPreferences',
        '/api/v1/owner/telegram':'ownerTelegram','/api/v1/owner/telegram/link':'ownerTelegramLink',
        '/api/v1/staff/telegram':'staffTelegram','/api/v1/staff/telegram/link':'staffTelegramLink',
        '/api/v1/platform/system-status':'platformSystemStatus',
        '/api/v1/platform/settings':'platformSettings',
        '/api/v1/platform/levels':'platformLevels',
        '/api/v1/platform/levels/badges':'platformLevelBadges',
        '/api/v1/platform/market':'platformMarket',
        '/api/v1/platform/service-gallery':req.method==='POST'?'platformGalleryCreate':'platformGallery',
        '/api/v1/platform/service-gallery/categories':'platformGalleryCategoryCreate',
        '/api/v1/owner/service-gallery':'ownerGallery',
        '/api/v1/platform/domains':'platformDomains','/api/v1/owner/domains':'ownerDomains',
        '/api/v1/platform/market/products':'platformMarketProductNew',
        '/api/v1/platform/market/businesses':'platformMarketBusinesses',
        '/api/v1/platform/audit':'platformAudit',
        '/api/v1/platform/audit/export':'platformAuditExport',
        '/api/v1/platform/badges':'platformBadges',
        '/api/v1/platform/operators':'platformOperators',
        '/api/v1/platform/business-options':'platformBusinessOptions',
        '/api/v1/phone/status':'phoneStatus','/api/v1/phone/start':'phoneStart','/api/v1/phone/check':'phoneCheck',
        '/api/v1/me/booking':'manage','/api/v1/me/booking/availability':'replacement',
        '/api/v1/owner/overview':'ownerOverview','/api/v1/owner/agenda':'ownerAgenda',
        '/api/v1/owner/campaigns':'ownerCampaigns','/api/v1/owner/booking-quote':'ownerBookingQuote',
        '/api/v1/owner/membership':'ownerMembership','/api/v1/owner/reports':'ownerReports',
        '/api/v1/owner/levels':'ownerLevels',
        '/api/v1/owner/market':'ownerMarket','/api/v1/owner/market/purchase':'ownerMarketPurchase','/api/v1/owner/market/equip':'ownerMarketEquip',
        '/api/v1/owner/market/welcome':'ownerMarketWelcome',
        '/api/v1/owner/market/rentals':'ownerMarketRent','/api/v1/owner/market/rentals/look':'ownerMarketRentalLook',
        '/api/v1/owner/cash':'ownerCash','/api/v1/owner/cash/appointment':'ownerAppointmentCash',
        '/api/v1/owner/cash/appointments':'ownerCashAppointments',
        '/api/v1/owner/cash/void':'ownerCashVoid',
        '/api/v1/owner/staff':'ownerStaff','/api/v1/owner/services':'ownerServices',
        '/api/v1/owner/hours':'ownerHours','/api/v1/owner/admins':'ownerAdmins','/api/v1/owner/onboarding':'ownerOnboarding',
        '/api/v1/owner/profile':'ownerProfile','/api/v1/owner/appointment-policy':'ownerAppointmentPolicy','/api/v1/owner/booking-mode':'ownerBookingMode',
        '/api/v1/owner/branch':'ownerBranch','/api/v1/owner/schedule':'ownerSchedule',
        '/api/v1/owner/logo':'ownerLogo','/api/v1/owner/cover':'ownerCover','/api/v1/owner/card':'ownerCard',
        '/api/v1/owner/bookings':'ownerBookings','/api/v1/owner/booking-slots':'ownerBookingSlots',
        '/api/v1/owner/bookings/complete':'ownerBookingComplete','/api/v1/owner/bookings/no-show':'ownerBookingNoShow',
        '/api/v1/owner/calendar-slots':'ownerCalendarSlots','/api/v1/owner/move-slots':'ownerMoveSlots'
      })[url.pathname];
      const methods={salons:['GET'],catalog:['GET'],availability:['GET'],quote:['GET'],bookings:['POST'],login:['POST'],staffResume:['POST'],agenda:['GET'],
        staffAccount:['GET','PUT'],staffPanels:['GET'],staffCustomerReturn:['POST'],requestGoogleEmail:['POST'],confirmGoogleEmail:['POST'],
        googleStatus:['GET'],googleStart:['GET'],googleCallback:['GET'],googleFinish:['POST'],
        browserSession:['POST'],customerSession:['GET'],customerPanels:['GET'],customerPanelEntry:['GET'],customerRegister:['POST'],customerVerify:['POST'],customerLogin:['POST'],
        customerLogout:['POST'],customerProfile:['PUT'],customerBookings:['GET'],customerBooking:['GET','PATCH','DELETE'],customerAvailability:['GET'],
        customerCommunication:['GET','PUT'],
        businessCode:['POST'],businessSignup:['POST'],plans:['GET'],platformPlans:['GET'],platformPlanChange:['PUT'],
        passwordResetRequest:['POST'],passwordResetConfirm:['POST'],
        platformSession:['GET'],platformLogin:['POST'],platformLogout:['POST'],platformAccess:['GET'],platformPanels:['GET'],
        platformOverview:['GET'],platformBusinesses:['GET'],platformBusinessDetail:['GET'],platformBusinessChange:['PUT'],
        platformSubscriptions:['GET'],platformSubscriptionRenew:['POST'],platformAppointmentTraffic:['GET'],
        platformUsers:['GET'],platformUserDetail:['GET'],platformUserSuspension:['PUT'],
        platformBilling:['GET'],platformBillingDetail:['GET'],platformBillingRecord:['POST'],platformBillingVoid:['POST'],
        platformNotifications:['GET'],platformNotificationRetry:['POST'],
        platformAnnouncements:['GET','POST'],platformAnnouncementArchive:['POST'],
        ownerAnnouncements:['GET'],staffAnnouncements:['GET'],staffLevels:['GET'],customerAnnouncements:['GET'],
        platformSupport:['GET'],platformSupportDetail:['GET'],platformSupportReply:['POST'],platformSupportResolve:['POST'],
        ownerSupport:['GET','POST'],ownerSupportDetail:['GET'],ownerSupportReply:['POST'],
        platformIntegrations:['GET'],platformIntegrationTest:['POST'],platformIntegrationChange:['PUT'],
        platformTelegramPreferences:['GET','PUT'],ownerTelegram:['GET','PUT'],ownerTelegramLink:['POST','DELETE'],
        staffTelegram:['GET'],staffTelegramLink:['POST','DELETE'],
        platformSystemStatus:['GET'],platformSettings:['GET','PUT'],
        platformLevels:['GET','PUT'],platformLevelBadges:['GET','PUT'],platformLevelBusiness:['GET','PUT'],platformLevelAdjustment:['POST'],
        platformMarket:['GET'],platformMarketProductNew:['POST'],platformMarketProductEdit:['PUT'],platformMarketBusinesses:['GET'],
        platformMarketBusiness:['GET'],platformMarketCredits:['POST'],ownerMarket:['GET'],ownerMarketWelcome:['POST'],ownerMarketPurchase:['POST'],ownerMarketEquip:['PUT'],
        ownerMarketRent:['POST'],ownerMarketRentalLook:['PUT'],
        platformDomains:['GET'],platformDomainCheck:['POST'],ownerDomains:['GET','POST'],ownerDomainCheck:['POST'],ownerDomainRemove:['DELETE'],
        platformAudit:['GET'],platformAuditExport:['GET'],
        platformBadges:['GET'],platformBadgeDetail:['GET'],platformBadgeChange:['PUT'],
        platformOperators:['GET','POST'],platformOperatorDetail:['GET','PUT'],platformBusinessOptions:['GET'],
        phoneStatus:['GET'],phoneStart:['POST'],phoneCheck:['POST'],
        schedule:['GET','PUT','POST','DELETE'],manage:['GET','PATCH','DELETE'],replacement:['GET'],
        ownerOverview:['GET'],ownerMembership:['GET'],ownerLevels:['GET','PUT'],ownerReports:['GET'],ownerCash:['GET','POST'],ownerAppointmentCash:['GET'],ownerCashAppointments:['GET'],ownerCashVoid:['POST'],ownerAgenda:['GET'],ownerStaff:['PUT'],ownerServices:['PUT'],ownerHours:['GET','PUT'],ownerAdmins:['PUT'],
        ownerOnboarding:['PUT'],ownerProfile:['PUT'],ownerAppointmentPolicy:['GET','PUT'],ownerBookingMode:['GET','PUT'],ownerBranch:['PUT'],ownerSchedule:['GET','PUT','POST','DELETE'],
        ownerLogo:['PUT','DELETE'],ownerCover:['PUT','DELETE'],ownerCard:['PUT'],logo:['GET','HEAD'],cover:['GET','HEAD'],
        ownerServiceImage:['GET','PUT','DELETE'],serviceImage:['GET','HEAD'],
        ownerStaffImage:['GET','PUT','DELETE'],staffImage:['GET','HEAD'],
        ownerGallery:['GET'],galleryImage:['GET','HEAD'],platformGallery:['GET'],platformGalleryCreate:['POST'],
        platformGalleryEdit:['PATCH'],platformGalleryImage:['GET'],
        platformGalleryCategoryCreate:['POST'],platformGalleryCategoryEdit:['PATCH','DELETE'],
        ownerBookings:['POST','PATCH','DELETE'],ownerBookingComplete:['POST'],ownerBookingNoShow:['POST'],ownerBookingSlots:['GET'],ownerCalendarSlots:['GET'],ownerMoveSlots:['GET'],
        ownerCampaigns:['GET','PUT'],ownerBookingQuote:['GET']};
      if(!Object.hasOwn(methods,route)) fail(404,'Adres bulunamadı.');
      if(!methods[route].includes(req.method)){
        res.setHeader('Allow',methods[route].join(', '));
        fail(405,'Yöntem desteklenmiyor.');
      }
      const platformRoute=route.startsWith('platform');
      const passwordResetRoute=route==='passwordResetRequest' || route==='passwordResetConfirm';
      let recoveryMaintenance;
      let adminGoogle=false;
      if(route==='googleStart'){
        const panels=url.searchParams.getAll('panel');
        adminGoogle=panels.length===1&&panels[0]==='platform';
      }
      if(route==='googleCallback'){
        const states=url.searchParams.getAll('state');
        adminGoogle=states.length===1&&states[0].startsWith('pa.');
      }
      if(settingsEnabled&&!platformRoute&&!adminGoogle&&route!=='browserSession'){
        const settings=await settingsCache.load();
        if(maintenanceActive(settings,settingsNow())){
          const message=settings.maintenanceMessage||defaultMaintenanceMessage;
          if(passwordResetRoute)recoveryMaintenance=message;
          else{
            res.setHeader('Retry-After','60');
            return reply(503,{error:message,code:'PLATFORM_MAINTENANCE'});
          }
        }
      }
      const queryFields={
        availability:['branchId','offeringId','staffId','date'],agenda:['from','to'],replacement:['date','staffId'],logo:['v'],cover:['v'],serviceImage:['v'],staffImage:['v'],
        galleryImage:['v'],platformGalleryImage:['v'],
        googleStart:['slug','panel'],customerPanelEntry:['slug','panel'],customerBookings:['kind','cursor'],customerAvailability:['date','staffId'],
        platformBusinesses:['q','before'],platformSubscriptions:['status','days','q','before'],
        platformAppointmentTraffic:['from','to','businessId','status'],platformUsers:['role','businessId','status','q','before'],
        platformBilling:['status','q','before'],platformBillingDetail:['chargeBefore','paymentBefore'],
        platformNotifications:['channel','status','q','scope','before'],platformAnnouncements:['audience','status','before'],
        ownerAnnouncements:['before'],staffAnnouncements:['before'],customerAnnouncements:['before']
      };
      queryFields.platformSupport=['status','q','before'];
      queryFields.platformBadges=['q','before'];
      if(req.method==='GET')queryFields.platformLevels=['q','before'];
      queryFields.platformMarketBusinesses=['q','before'];
      queryFields.platformDomains=['q','before'];
      queryFields.platformAuditExport=['actor','actorEmail','business','businessId','scope','type','from','to'];
      queryFields.platformAudit=[...queryFields.platformAuditExport,'before','event','limit'];
      queryFields.platformBusinessOptions=['section','q','before'];
      if(req.method==='GET')queryFields.platformOperators=['before'];
      queryFields.platformSupportDetail=['messageBefore'];
      queryFields.ownerSupport=['status','before'];
      queryFields.ownerSupportDetail=['messageBefore'];
      if(route==='schedule' && req.method==='GET') queryFields.schedule=['branchId','resourceId'];
      queryFields.ownerAgenda=['from','to','branchId','date','days'];
      queryFields.ownerReports=['period','date','branchId'];
      queryFields.ownerCash=['period','date','branchId','before'];
      queryFields.ownerAppointmentCash=['appointmentId'];
      queryFields.ownerCashAppointments=['branchId','date'];
      queryFields.ownerBookingSlots=['branchId','offeringId','staffId','date','appointmentId'];
      queryFields.quote=queryFields.ownerBookingQuote=['branchId','offeringId','startsAt'];
      queryFields.ownerCalendarSlots=['branchId','offeringId','staffId','date','days'];
      queryFields.ownerMoveSlots=['appointmentId','version','date','days'];
      if(req.method==='GET') queryFields.ownerHours=['branchId'];
      if(req.method==='GET') queryFields.ownerSchedule=['branchId','resourceId'];
      if(req.method==='PUT') queryFields.ownerServiceImage=['galleryId','galleryVersion'];
      const token=/^Bearer ([A-Za-z0-9_.-]{1,256})$/.exec(req.headers.authorization||'')?.[1];
      if(route==='googleCallback'){
        limit('googleCallback:'+ip,25);
        const {google:oauthEnabled}=await requestIntegrationState(['google']);
        const input=Object.fromEntries(['code','state','error'].map(key=>[key,url.searchParams.get(key)]));
        return await googleLogin.callback(req,res,input,async()=>{
          if(connectionsInUse>=12)fail(503,'Ajanda meşgul. Biraz sonra tekrar deneyin.');
          connectionsInUse++; reserved=true;
          return open();
        },oauthEnabled);
      }
      const q=fields(Object.fromEntries(url.searchParams),queryFields[route]||[]);
      if(['platformSubscriptions','platformAppointmentTraffic','platformUsers','platformBilling','platformBillingDetail','platformBadges','serviceImage','ownerServiceImage','staffImage','galleryImage','platformGalleryImage',
        'platformOperators','platformBusinessOptions','platformAudit','platformAuditExport','platformLevels','platformMarketBusinesses'].includes(route) &&
        url.searchParams.size!==Object.keys(q).length){
        fail(400,'Sorgu alanları tekrarlanamaz.');
      }
      if(route==='customerPanels' && !req.headers.cookie)return reply(200,{businesses:[]});
      if(route==='googleStatus'){
        limit('googleStatus:'+ip,80);
        const {google:oauthEnabled}=await requestIntegrationState(['google']);
        return reply(200,{enabled:oauthEnabled&&googleLogin.isAvailable(req)});
      }
      if(route==='phoneStatus'){
        limit('phoneStatus:'+ip,80);
        const {sms,whatsapp}=await requestIntegrationState(['sms','whatsapp']);
        return reply(200,{verificationEnabled:sms,whatsappEnabled:sms&&whatsapp});
      }
      if(route==='googleStart')limit('googleStart:'+ip,25);
      if(route==='googleStart' && q.panel==='platform'){
        if(req.headers['sec-fetch-site']==='cross-site')fail(403,'Hallet sayfasından giriş yapın.');
        if(!platform.googleConfigured || !googleLogin.isAvailable(req))fail(503,'Hallet yönetimi için Google girişi kullanılamıyor.');
      }
      if(platformRoute && req.method!=='GET')requireCustomerOrigin(req);
      if(['ownerDomains','ownerDomainCheck','ownerDomainRemove','ownerServiceImage','ownerStaffImage'].includes(route) && req.method!=='GET')requireCustomerOrigin(req);
      if(route==='ownerAdmins'||route==='ownerOnboarding')requireCustomerOrigin(req);
      if(['ownerDomainCheck','platformDomainCheck'].includes(route))limit('domain-check:'+ip,12);
      if(customHost && ['bookings','manage'].includes(route) && req.method!=='GET')requireCustomerOrigin(req);
      if(route==='ownerLevels'&&req.method==='PUT')requireCustomerOrigin(req);
      if(['ownerMarketWelcome','ownerMarketPurchase','ownerMarketEquip','ownerMarketRent','ownerMarketRentalLook'].includes(route))requireCustomerOrigin(req);
      if(route==='platformLogin'){
        if(!platform.configured)fail(503,'Hallet yönetim girişi hazır değil.');
        limit('platformLogin:'+ip,6);
        limit('platformLogin:global',30);
      }
      if(route==='platformSession' && (!platform.configured || !platform.tokenFor(req) || !browserId(req))){
        limit('platformSessionPublic:'+ip,60);
        const activeGoogle=platform.googleConfigured && (await requestIntegrationState(['google'])).google;
        return reply(200,platformSession(req,null,activeGoogle));
      }
      if(route==='platformAccess' && (!platform.configured || !req.headers.cookie))return reply(200,{available:false});
      if(platformRoute && !['platformLogin','platformLogout','platformSession','platformAccess'].includes(route) &&
        (!platform.configured || !platform.tokenFor(req) || !browserId(req))){
        fail(401,'Hallet yönetim oturumu gerekli.');
      }
      if(route==='platformIntegrationTest')limit('platformIntegrationTest:'+ip,8);
      if(route==='platformGalleryCreate')limit('platformGalleryCreate:'+ip,12);
      if(route==='browserSession' || route==='staffResume'){
        requireCustomerOrigin(req);
        limit(route+':'+ip,45);
      }
      if(route==='customerPanelEntry')limit('googleStart:'+ip,25);
      if(route==='googleFinish')limit('googleFinish:'+ip,25);
      if(route==='login'){
        if(req.headers.origin || req.headers['sec-fetch-site'])requireCustomerOrigin(req);
        limit('login:'+ip,20);
      }
      if(route==='bookings') limit('book:'+ip,30);
      if(route==='quote') limit('quote:'+ip,100);
      const accountRoute=['staffAccount','staffPanels','staffCustomerReturn','requestGoogleEmail','confirmGoogleEmail'].includes(route);
      const telegramPanelRoute=['ownerTelegram','ownerTelegramLink','staffTelegram','staffTelegramLink'].includes(route);
      if(accountRoute || telegramPanelRoute || route==='staffAnnouncements' || route==='staffLevels' || route==='manage' || route==='agenda' || route==='replacement' || route==='schedule' || route.startsWith('owner')) {
        if(!token) fail(401,'Bearer erişim anahtarı gerekli.');
      }
      if(telegramPanelRoute && req.method!=='GET'){
        requireCustomerOrigin(req);
        limit('telegramPreferences:'+ip,25);
      }
      if(req.method==='POST' && (route.startsWith('ownerSupport') || route.startsWith('platformSupport'))){
        if(route.startsWith('ownerSupport'))requireCustomerOrigin(req);
        limit(route+':'+ip,30);
      }
      if(route==='staffCustomerReturn'){
        requireCustomerOrigin(req);
        limit('googleStart:'+ip,25);
      }
      if(route==='requestGoogleEmail')limit('requestGoogleEmail:'+ip,8);
      if(route==='confirmGoogleEmail')limit('confirmGoogleEmail:'+ip,20);
      const customerRoute=route.startsWith('customer');
      if(customerRoute && req.method!=='GET') requireCustomerOrigin(req);
      if(route==='customerRegister') {
        limit('customerRegister:'+ip,6);
        limit('customerRegister:global',30);
      }
      if(route==='customerLogin' || route==='customerVerify') limit(route+':'+ip,15);
      if(passwordResetRoute){
        requireCustomerOrigin(req);
        limit(route+':'+ip,route==='passwordResetRequest'?8:20);
        if(route==='passwordResetRequest')limit('passwordResetRequest:global',35);
      }
      if(route==='businessCode' || route==='businessSignup'){
        requireCustomerOrigin(req);
        limit(route+':'+ip,route==='businessCode'?5:15);
        if(route==='businessCode') limit('businessCode:global',30);
      }
      const phoneRoute=route==='phoneStart' || route==='phoneCheck';
      if(phoneRoute){
        requireCustomerOrigin(req);
        limit(route+':'+ip,route==='phoneStart'?5:15);
        if(route==='phoneStart')limit('phoneStart:global',25);
      }
      const brandingImage=route==='ownerLogo' || route==='ownerCover';
      const imageLimit={ownerLogo:maxLogoBytes,ownerCover:maxCoverBytes,ownerServiceImage:maxServiceImageBytes,ownerStaffImage:maxStaffImageBytes}[route];
      if(imageLimit && req.method!=='GET') limit('ownerImage:'+ip,20);
      const jsonLimits={staffAccount:700*1024,businessSignup:300*1024,platformAnnouncements:32*1024,
        platformGalleryCreate:maxGalleryJsonBytes,
        ownerSupport:32*1024,ownerSupportReply:32*1024,platformSupportReply:32*1024,
        passwordResetRequest:2048,passwordResetConfirm:4096};
      const body=imageLimit && req.method==='PUT'?await readBody(req,'image/png',imageLimit):brandingImage?null:
        ['POST','PUT','PATCH','DELETE'].includes(req.method)?await jsonBody(req,jsonLimits[route]):{};
      await connection();
      const browser=browserId(req);
      const active=await controls.runtime(conn,routesUsingIntegrations[route]??[]);
      const mailer=active.smtp?providers.smtp:noSMTP;
      const verification=active.sms?providers.sms:noSMS;
      const whatsappNotifications=active.whatsapp?providers.whatsapp:noWhatsApp;
      const appointmentNotifications=open===connect?telegramBookingScope(whatsappNotifications,environmentScope):whatsappNotifications;
      if(route==='passwordResetRequest'){
        const input=fields(body,['panel','email','slug']);
        if(recoveryMaintenance && input.panel!=='platform'){
          res.setHeader('Retry-After','60');
          return reply(503,{error:recoveryMaintenance,code:'PLATFORM_MAINTENANCE'});
        }
        if(!mailer.ready || typeof mailer.sendCode!=='function')fail(503,'Parola sıfırlama e-postası şu anda gönderilemiyor.');
        const {response,mail}=await requestPasswordReset(conn,input,{secret,platform});
        reply(200,response);
        return queuePasswordMail(mailer,'sendCode',mail);
      }
      if(route==='passwordResetConfirm'){
        const email=await confirmPasswordReset(conn,fields(body,['requestId','code','password']),
          {secret,platform,maintenanceMessage:recoveryMaintenance});
        reply(200,{ok:true});
        return queuePasswordMail(mailer,'sendPasswordChanged',email);
      }
      if(platformRoute){
        if(route==='platformLogin')return reply(200,platformSession(req,await platform.signInPassword(conn,req,res,
          fields(body,['email','password']),{includeAvatar:true}),active.google));
        if(route==='platformLogout'){
          fields(body,[]);
          await clearCustomerSession(conn,req,res);
          platform.clearCookie(req,res);
          return reply(200,platformSession(req,null,active.google));
        }
        if(route==='platformAccess')return reply(200,{available:await platform.canAccess(conn,req)});
        const operator=await platform.operator(conn,req,{includeAvatar:route==='platformSession'});
        if(route==='platformSession')return reply(200,platformSession(req,operator,active.google));
        if(!operator)fail(401,'Hallet yönetim oturumu gerekli.');
        checkPlatformPermission(operator,route,{method:req.method,businessAction,section:q.section});
        if(route==='platformTelegramPreferences'){
          const preferences=req.method==='GET'?await readTelegramPlatform(conn,environmentScope)
            :await saveTelegramPlatform(conn,environmentScope,fields(body,['events']));
          return reply(200,preferences);
        }
        if(route==='platformGallery')return reply(200,await transaction(conn,()=>listGallery(conn,{platform:true})));
        if(route==='platformGalleryCreate')return reply(201,await addPhoto(conn,fields(body,['name','category','published','image','requestId'])));
        if(route==='platformGalleryEdit')return reply(200,await updatePhoto(conn,platformGalleryPhoto[1],fields(body,['name','category','published','revision'])));
        if(route==='platformGalleryCategoryCreate')return reply(201,await addCategory(conn,fields(body,['label'])));
        if(route==='platformGalleryCategoryEdit'){
          const key=platformGalleryCategory[1];
          if(req.method==='DELETE')return reply(200,await removeCategory(conn,key,fields(body,['revision'])));
          return reply(200,await updateCategory(conn,key,fields(body,['label','revision'])));
        }
        if(route==='platformGalleryImage'){
          const photo=await readPhoto(conn,platformGalleryPhoto[1],q.v,{platform:true});
          return sendPng(req,res,photo,'private, no-store');
        }
        if(route==='platformDomains')return reply(200,await domains.listPlatform(conn,q));
        if(route==='platformDomainCheck'){
          fields(body,[]);
          return reply(200,{domain:await domains.check(conn,platformDomain[1],undefined,{requireEntitlement:true})});
        }
        if(route==='platformOperators'){
          if(req.method==='GET')return reply(200,await listOperators(conn,operator.email,q));
          return reply(201,await createOperator(conn,fields(body,['email','name','permissions']),operator.email));
        }
        if(route==='platformOperatorDetail'){
          if(req.method==='GET')return reply(200,await readOperator(conn,platformOperator[1]));
          return reply(200,await updateOperator(conn,platformOperator[1],fields(body,['name','permissions','revision','active']),operator.email));
        }
        if(route==='platformBusinessOptions')return reply(200,await platformBusinessOptions(conn,q));
        if(route==='platformAudit')return reply(200,await readPlatformAudit(conn,q));
        if(route==='platformAuditExport')return await writePlatformAuditCsv(conn,q,res);
        if(route==='platformSystemStatus')return reply(200,await readPlatformSystemStatus(conn,{scope:environmentScope,controls,profiles:providers.profiles}));
        if(route==='platformSettings'){
          const settings=req.method==='GET'?await readPlatformSettings(conn,settingsScope):await updatePlatformSettings(conn,settingsScope,body,operator.email,settingsNow);
          if(req.method!=='GET')settingsCache.remember(settings);
          const serverTime=settingsNow();
          return reply(200,{settings:{...settings,maintenanceActive:maintenanceActive(settings,serverTime),serverTime}});
        }
        if(route==='platformLevels'){
          if(req.method==='GET')return reply(200,await listLevelBusinesses(conn,q));
          return reply(200,{config:await saveLevelConfig(conn,body,operator.email)});
        }
        if(route==='platformLevelBadges'){
          if(req.method==='GET')return reply(200,await transaction(conn,()=>readLevelBadgeCatalog(conn)));
          return reply(200,await saveLevelBadgeCatalog(conn,body,operator.email));
        }
        if(route==='platformMarket')return reply(200,{products:await marketProducts(conn)});
        if(route==='platformMarketProductNew'||route==='platformMarketProductEdit'){
          const product=await transaction(conn,()=>saveMarketProduct(conn,marketProduct?.[1]??null,body,operator.email));
          return reply(req.method==='POST'?201:200,{product});
        }
        if(route==='platformMarketBusinesses')return reply(200,await listMarketBusinesses(conn,q));
        if(route==='platformMarketBusiness')return reply(200,await transaction(conn,()=>readMarketBusiness(conn,marketBusiness[1])));
        if(route==='platformMarketCredits')return reply(200,await changeMarketCredit(conn,marketBusiness[1],body,operator.email));
        if(route==='platformLevelBusiness'||route==='platformLevelAdjustment'){
          const businessId=platformLevel[1];
          if(route==='platformLevelAdjustment')await adjustLevelPoints(conn,businessId,body,operator.email);
          else if(req.method==='PUT')await setBusinessLevelPreference(conn,businessId,body);
          return reply(200,await transaction(conn,()=>readLevelDetails(conn,businessId,{preview:true})));
        }
        if(route==='platformBadges')return reply(200,await listPlatformBadges(conn,q));
        if(route==='platformBadgeDetail')return reply(200,await readPlatformBadges(conn,badgePath[1]));
        if(route==='platformBadgeChange')return reply(200,await changePlatformBadge(conn,badgePath[1],badgePath[2],
          fields(body,['action','reason','expectedOverride','expectedRevision']),operator.email));
        if(route==='platformIntegrations')return reply(200,{environmentScope,integrations:await controls.list(conn)});
        if(route==='platformIntegrationChange'){
          const {enabled}=fields(body,['enabled']);
          return reply(200,{integration:await controls.change(conn,integrationPath[1],enabled,operator.email)});
        }
        if(route==='platformIntegrationTest'){
          fields(body,[]);
          return reply(200,{integration:await controls.test(conn,integrationPath[1],operator.email,req)});
        }
        if(route==='platformPlans')return reply(200,await readPlans(conn,{includeUpdatedAt:true}));
        if(route==='platformPlanChange')return reply(200,await updatePlan(conn,platformPlan[1],body,operator.email));
        if(route==='platformBusinessDetail')return reply(200,await readPlatformBusiness(conn,platformBusiness[1],{
          includeSubscriptions:canUsePlatformModule(operator,'abonelikler'),includeAppointments:canUsePlatformModule(operator,'randevu-trafigi'),
          subscriptionSummaryOnly:Boolean(operator.id)
        }));
        if(route==='platformSubscriptions')return reply(200,await platformSubscriptions(conn,q));
        if(route==='platformAppointmentTraffic')return reply(200,await platformAppointmentTraffic(conn,q));
        if(route==='platformUsers')return reply(200,await platformUsers(conn,q));
        if(route==='platformBilling')return reply(200,await platformBilling(conn,q));
        if(route==='platformBillingDetail')return reply(200,await readPlatformBilling(conn,billing[1],q));
        if(route==='platformBillingRecord'){
          const common=['amountMinor','note','requestId'];
          return reply(200,billing[2]==='charges'
            ? await recordCharge(conn,billing[1],fields(body,[...common,'label','dueOn']),operator.email)
            : await recordPayment(conn,billing[1],fields(body,[...common,'chargeId','paidOn','method']),operator.email));
        }
        if(route==='platformBillingVoid')return reply(200,await voidBillingEntry(conn,billing[1],billing[2],billing[3],fields(body,['reason']),operator.email));
        if(route==='platformNotifications')return reply(200,await listPlatformNotifications(conn,q,appointmentNotifications,environmentScope));
        if(route==='platformNotificationRetry'){
          fields(body,[]);
          return reply(200,await retryPlatformNotification(conn,notificationRetry[1],operator.email,appointmentNotifications,environmentScope));
        }
        if(route==='platformAnnouncements'){
          if(req.method==='GET')return reply(200,await listAnnouncements(conn,q));
          return reply(200,await publishAnnouncement(conn,fields(body,['requestId','title','body','audience','targetMode','businessIds']),operator.email));
        }
        if(route==='platformAnnouncementArchive'){
          fields(body,[]);
          return reply(200,await archiveAnnouncement(conn,announcementArchive[1],operator.email));
        }
        if(route==='platformSupport')return reply(200,await listTickets(conn,q));
        if(route==='platformSupportDetail')return reply(200,await readTicket(conn,platformSupport[1],q));
        if(route==='platformSupportResolve'){
          fields(body,[]);
          return reply(200,await resolveTicket(conn,platformSupport[1],operator));
        }
        if(route==='platformSupportReply'){
          const input=fields(body,['message','requestId']);
          const result=await transaction(conn,()=>replyToTicket(conn,platformSupport[1],operator,input,{environmentScope}));
          if(result.emailStatus==='pending'){
            try{
              result.emailStatus=await dispatchSupportReply(conn,mailer,BigInt(result.messageId),{
                environmentScope,isEnabled:async()=>(await controls.runtime(conn,['smtp'])).smtp
              })??'pending';
            }catch{console.error('support_reply_dispatch_error');}
          }
          return reply(200,result);
        }
        if(route==='platformUserDetail')return reply(200,await readPlatformUser(conn,platformUser[1],platformUser[2],platform.isProtectedAccount));
        if(route==='platformUserSuspension')return reply(200,await changePlatformUserSuspension(conn,platformUser[1],platformUser[2],
          fields(body,['banned','expectedBanned','reason']),operator.email,platform.isProtectedAccount));
        if(route==='platformSubscriptionRenew')return reply(200,await renewPlatformSubscription(conn,
          fields(body,['businessId','period','expectedLatestEndsOn']),operator.email));
        if(route==='platformBusinessChange'){
          const input=fields(body,businessChanges[businessAction].fields);
          return reply(200,await changePlatformBusiness(conn,platformBusiness[1],businessAction,input,operator.email));
        }
        if(route==='platformOverview'){
          const data=await platformOverview(conn);
          if(!canUsePlatformModule(operator,'abonelikler'))data.metrics.activeSubscriptions=data.metrics.renewalsDue=null;
          return reply(200,data);
        }
        if(route==='platformPanels')return reply(200,await platform.panelLinks(conn,operator));
        if(route==='platformBusinesses'){
          const data=await platformBusinesses(conn,q);
          if(!canUsePlatformModule(operator,'abonelikler')){
            data.businesses=data.businesses.map(row=>({...row,planName:null,period:null,subscriptionStatus:null,endsOn:null}));
          }
          return reply(200,data);
        }
        fail(404,'Adres bulunamadı.');
      }
      if(route==='browserSession'){
        fields(body,[]);
        await ensureBrowser(conn,req,res);
        return reply(200,{ready:true});
      }
      if(route==='googleStart'){
        if(!active.google)fail(503,'Google ile giriş şu anda kapalı.');
        const googleBrowser=await ensureBrowser(conn,req,res,{replaceExpired:adminGoogle});
        return googleLogin.start(req,res,q,undefined,googleBrowser);
      }
      if(route==='logo' || route==='cover') return await serveImage(conn,salonSlug(paths[1]),req,res,route);
      if(galleryImage){
        const photo=await readPhoto(conn,galleryImage[1],q.v);
        return sendPng(req,res,photo,'no-store');
      }
      if(serviceImage || staffImage) {
        const [,slug,subjectId]=serviceImage || staffImage;
        const readImage=serviceImage?readPublicServiceImage:readPublicStaffImage;
        const image=await readImage(conn,salonSlug(slug),subjectId,q.v,customHost?.businessId);
        return sendPng(req,res,image);
      }
      let data;
      if(route==='plans') return reply(200,await readPlans(conn));
      if(route==='businessCode'){
        const trackedMailer={...mailer,sendCode:trackVerificationMail(conn,mailer.sendCode)};
        return reply(200,await sendBusinessCode(conn,fields(body,['email']),secret,trackedMailer));
      }
      if(route==='businessSignup'){
        const input=fields(body,['email','code','plan','planRevision','period','slug','name','branch','address','additionalBranches','owner','password']);
        const signupBrowser=await ensureBrowser(conn,req,res);
        return reply(201,await createBusiness(conn,input,secret,signupBrowser,platform.reconcileStaff));
      }
      if(route==='salons') data={salons:await conn.query('SELECT name,slug FROM businesses WHERE is_active ORDER BY name,slug')};
      if(route==='catalog') data=await catalog(conn,paths[1],campaignsEnabled);
      if(route==='quote') data=await transaction(conn,async()=>{
        await requireOnlineSalon(conn,paths[1]);
        return readPriceQuote(conn,paths[1],q,campaignsEnabled);
      });
      if(route==='availability') {
        await requireOnlineSalon(conn,paths[1]);
        data=await listSlots(conn,{...q,slug:paths[1]},{includeStatus:true,includeCampaignPrices:campaignsEnabled});
      }
      if(route==='bookings') {
        fields(body,['branchId','offeringId','staffId','startsAt','customer','useAccount','accountId','phoneChallenge','whatsappOptIn','appointmentPolicy','priceRevision']);
        if(body.useAccount!==undefined && typeof body.useAccount!=='boolean') fail(400,'Geçersiz müşteri hesabı seçimi.');
        if(!body.useAccount && body.accountId!==undefined) fail(400,'Geçersiz müşteri hesabı seçimi.');
        if(body.whatsappOptIn!==undefined && typeof body.whatsappOptIn!=='boolean') fail(400,'Geçersiz bildirim tercihi.');
        let profile;
        if(customHost && body.useAccount)fail(403,'Müşteri hesabınızı Hallet adresinden kullanın.');
        if(body.useAccount){
          requireCustomerOrigin(req);
          profile=await requireCustomer(conn,req);
          if(id(body.accountId)!==profile.id) fail(401,'Müşteri oturumu değişti. Hesabınızı kontrol edin.');
          if(profile.firstName && profile.lastName && profile.phone) body.customer={name:profile.firstName+' '+profile.lastName,phone:profile.phone};
        }
        const idempotencyKey=req.headers['idempotency-key'];
        const requirePhone=verification.required(body.customer?.phone);
        const verifyContact=requirePhone?async phone=>{
          requireCustomerOrigin(req);
          const signedIn=profile ?? await readCustomerSession(conn,req);
          if(await alreadyVerified(conn,verification,signedIn,phone))return;
          await verification.requireApproved(conn,{phone,scope:bookingPhoneScope(paths[1],idempotencyKey),challenge:body.phoneChallenge});
        }:undefined;
        const optIn=Boolean(requirePhone && body.whatsappOptIn && appointmentNotifications.allows(body.customer?.phone));
        data=await createBooking(conn,{...body,slug:paths[1],idempotencyKey},secret,profile?.id,
          {verifyContact,notifications:appointmentNotifications,optIn,campaignsEnabled});
      }
      if(phoneRoute){
        const input=fields(body,['purpose','phone','slug','bookingKey',...(route==='phoneCheck'?['challenge','code']:[])]);
        if(customHost && (input.purpose!=='booking' || input.slug!==customHost.businessSlug))fail(404,'Adres bulunamadı.');
        data=await phoneApi(conn,req,route,input,verification);
      }
      if(route==='customerPanelEntry')return await googleLogin.startLinked(conn,req,res,q,active.google);
      if(customerRoute){
        if(route==='customerLogout' && platform.tokenFor(req))platform.clearCookie(req,res);
        const bodyFields={customerRegister:['email'],customerVerify:['email','code','password'],customerLogin:['email','password'],
          customerLogout:[],customerProfile:['firstName','lastName','phone','phoneChallenge'],
          customerCommunication:['returnReminderEmail'],
          customerBooking:req.method==='PATCH'?['version','startsAt','staffId','priceRevision']:['version']};
        const input=req.method==='GET'?q:fields(body,bodyFields[route]);
        const trackedMailer=route==='customerRegister'?{...mailer,sendCode:trackVerificationMail(conn,mailer.sendCode)}:mailer;
        data=await customerApi(conn,req,res,route,input,{secret,mailer:trackedMailer,appointmentId:customerBooking?.[1],
          phoneVerification:verification,notifications:appointmentNotifications,platform,environmentScope});
      }
      if(route==='login') data=await loginStaffWithPassword(conn,req,res,fields(body,['slug','email','password','panel']),platform.reconcileStaff);
      if(route==='staffResume'){
        const {includeOwnerOverview,...input}=fields(body,['slug','panel','includeOwnerOverview']);
        if(includeOwnerOverview!==undefined && (typeof includeOwnerOverview!=='boolean' || input.panel!=='owner')){
          fail(400,'Geçersiz işletme oturumu isteği.');
        }
        const session=await resumeStaffSession(conn,browser,input,token);
        data={session};
        if(session && includeOwnerOverview){
          try{
            data.overview=await ownerApi(conn,session.accessToken,'ownerOverview','GET',{},secret,appointmentNotifications,browser,{campaignsEnabled});
          }catch(error){
            if(error.status===401 || error.status===403)data={session:null};
            else if(!error.status || error.status>=500)console.error('Owner resume overview:',error.code || error.name);
            else throw error;
          }
        }
      }
      if(route==='googleFinish'){
        if(!active.google)fail(503,'Google ile giriş şu anda kapalı.');
        data=await googleLogin.finish(conn,req,res,fields(body,['slug','panel','linked']));
      }
      if(accountRoute){
        const member=await authenticate(conn,token,browser);
        if(route==='staffAccount'){
          data=req.method==='GET'?await readAccount(conn,member):await saveAccount(conn,member,fields(body,['displayName','avatar']));
        }else if(route==='staffPanels'){
          data=await staffPanels(conn,member);
        }else if(route==='staffCustomerReturn'){
          fields(body,[]);
          data=await googleLogin.customerReturn(conn,req,res,member,active.google);
        }else if(route==='requestGoogleEmail'){
          if(!mailer.ready)fail(503,'Doğrulama e-postası şu anda gönderilemiyor.');
          data=await requestGoogleEmail(conn,member,fields(body,['email']),secret,trackVerificationMail(conn,mailer.sendCode,member.business_id));
        }else{
          data=await confirmGoogleEmail(conn,member,fields(body,['email','code']),secret);
        }
      }
      if(route==='agenda') data=await agenda(conn,token,q,browser);
      if(telegramPanelRoute){
        const owner=route.startsWith('owner');
        const audience=owner?'owner':'staff';
        const member=await authenticate(conn,token,browser);
        if(owner)await requireOwner(conn,member);
        else if(member.role!=='staff')fail(403,'Personel oturumu gerekli.');
        const available=Boolean(active.telegram&&telegram.configured);
        if(req.method==='GET')return reply(200,await readTelegramMember(conn,environmentScope,member,available,audience));
        if(req.method==='POST'){
          fields(body,[]);
          return reply(200,await beginTelegramLink(conn,environmentScope,member,telegram,available,audience));
        }
        const result=await transaction(conn,async()=>{
          if(req.method==='PUT'){
            const [business]=await conn.query('SELECT id FROM businesses WHERE id=? AND is_active FOR UPDATE',[member.business_id]);
            if(!business)fail(403,'İşletme erişimi gerekli.');
            const current=await requireOwner(conn,await authenticate(conn,token,browser,true));
            if(String(current.business_id)!==String(member.business_id))fail(403,'İşletme erişimi gerekli.');
            await saveTelegramBusiness(conn,environmentScope,current,fields(body,['enabled','events']));
          }else{
            fields(body,[]);
            await unlinkTelegram(conn,environmentScope,member,audience);
          }
          return readTelegramMember(conn,environmentScope,member,available,audience);
        });
        return reply(200,result);
      }
      if(route==='staffLevels')data=await transaction(conn,async()=>readStaffLevels(conn,await authenticate(conn,token,browser)));
      if(route==='staffAnnouncements'){
        const member=await authenticate(conn,token,browser);
        if(member.role!=='staff')fail(403,'Personel duyuruları için personel oturumu gerekli.');
        data=await announcementFeed(conn,'staff',member.business_id,q);
      }
      if(route.startsWith('owner')) {
        if(['ownerDomains','ownerDomainCheck','ownerDomainRemove'].includes(route)){
          const list=async businessId=>({...await domains.listOwner(conn,businessId),entitled:await hasActiveMultiPlan(conn,businessId)});
          if(req.method==='GET')return reply(200,await transaction(conn,async()=>{
            const member=await requireOwner(conn,await authenticate(conn,token,browser));
            return list(member.business_id);
          }));
          const member=await requireOwner(conn,await authenticate(conn,token,browser));
          const businessId=member.business_id;
          const entitled=await hasActiveMultiPlan(conn,businessId);
          const requireCurrentOwner=async lock=>{
            const current=await requireOwner(conn,await authenticate(conn,token,browser,lock));
            if(String(current.business_id)!==String(businessId))fail(401,'Geçerli işletme oturumu gerekli.');
          };
          const requireEntitlement=async()=>{
            if(!await hasActiveMultiPlan(conn,businessId))fail(403,'Özel alan adı için aktif Çok Şubeli paketi gerekiyor.');
          };
          if(route==='ownerDomainRemove'){
            fields(body,[]);
            return reply(200,{...await domains.remove(conn,businessId,ownerDomain[1],{authorize:()=>requireCurrentOwner(true)}),entitled});
          }
          if(!entitled)fail(403,'Özel alan adı için aktif Çok Şubeli paketi gerekiyor.');
          const authorize=async()=>{
            await requireCurrentOwner(true);
            await requireEntitlement();
          };
          if(route==='ownerDomains')return reply(201,{...await domains.add(conn,businessId,fields(body,['hostname']),{authorize}),entitled});
          fields(body,[]);
          await domains.check(conn,ownerDomain[1],businessId,{authorize});
          return reply(200,await transaction(conn,async()=>{
            await requireCurrentOwner(false);
            return list(businessId);
          }));
        }
        if(ownerServiceImage || ownerStaffImage){
          if(req.method==='DELETE')fields(body,[]);
          const subject=ownerServiceImage?{serviceId:ownerServiceImage[1]}:{resourceId:ownerStaffImage[1]};
          const image=await ownerApi(conn,token,route,req.method,{...subject,...q,bytes:body},secret,appointmentNotifications,browser);
          if(req.method==='GET')return sendPng(req,res,image,'private, no-store');
          return reply(200,image);
        }
        const ownerFields={ownerStaff:['id','name','active','branchIds'],ownerServices:['id','name','active','offers','description'],
          ownerSupport:['subject','category','message','requestId'],ownerSupportReply:['message','requestId'],
          ownerHours:['branchId','hours'],ownerAdmins:['membershipId','admin','permissions','expectedVersion'],
          ownerOnboarding:[],
          ownerProfile:['name','phone','address'],ownerAppointmentPolicy:['cancelNoticeMinutes','changeNoticeMinutes'],ownerBookingMode:['phoneOnly','phone'],
          ownerBranch:['branchId','name','address'],ownerCard:['mode'],ownerLevels:['enabled','revision'],
          ownerMarketWelcome:[],ownerMarketPurchase:['productId','expectedPrice','expectedRevision'],ownerMarketEquip:['slot','productId'],
          ownerMarketRent:['productId','expectedPrice','expectedRevision','requestId','startsAt','lookIndex'],ownerMarketRentalLook:['rentalId','lookIndex'],
          ownerBookingComplete:['appointmentId','version'],ownerBookingNoShow:['appointmentId','version'],
          ownerCash:['kind','appointmentId','itemId','branchId','serviceId','method','category','date','amount','currency','note','key'],
          ownerCashVoid:['entryId','reason'],
          ownerCampaigns:['id','expectedRevision','title','description','kind','value','startsAt','endsAt','basis','weekdays','startTime','endTime','branchIds','serviceIds','state'],
          ownerBookings:req.method==='POST'?['branchId','offeringId','staffId','startsAt','customer','priceRevision']:
            req.method==='PATCH'?['appointmentId','version','startsAt','staffId','priceRevision']:['appointmentId','version'],
          ownerSchedule:['branchId','resourceId','date',...(req.method==='PUT'?['hours']:req.method==='DELETE'?['kind']:[])]};
        const input=req.method==='GET'?q:brandingImage?body:fields(body,ownerFields[route]);
        if(ownerSupport)input.ticketId=ownerSupport[1];
        if(route==='ownerBookings' && req.method==='POST')input.idempotencyKey=req.headers['idempotency-key'];
        data=await ownerApi(conn,token,route,req.method,input,secret,appointmentNotifications,browser,{campaignsEnabled});
      }
      if(route==='schedule') {
        const input=req.method==='GET'?q:fields(body,['branchId','resourceId',req.method==='PUT'?'hours':'date']);
        data=await staffSchedule(conn,token,req.method,input,browser);
      }
      if(route==='replacement') data=await replacementSlots(conn,token,q,customHost?.businessSlug);
      if(route==='manage') {
        if(req.method==='GET') data=await readBooking(conn,token,customHost?.businessSlug);
        if(req.method==='PATCH') data=await moveBooking(conn,token,fields(body,['version','startsAt','staffId','priceRevision']),appointmentNotifications,customHost?.businessSlug);
        if(req.method==='DELETE') data=await cancelBooking(conn,token,fields(body,['version']),appointmentNotifications,customHost?.businessSlug);
      }
      if(data?.businessSlug){
        const [business]=await conn.query(`SELECT b.id,b.created_at createdAt,b.time_zone zone,g.badge_months grantedMonths,g.reason grantReason
          FROM businesses b LEFT JOIN business_badge_grants g ON g.business_id=b.id WHERE b.slug=?`,[data.businessSlug]);
        if(business){
          const {image,imageKind,coverImage,cardMode,phone,address,openingHoursText}=await readProfile(conn,business.id,data.businessSlug);
          data={...data,image,imageKind,coverImage,cardMode,phone,openingHoursText,businessAddress:address,...await publicBusinessBadges(conn,business)};
        }
      }
      if(data?.appointmentDeadlines)data.serverTime=Date.now();
      reply((route==='bookings' || route==='ownerBookings') && req.method==='POST'?201:200,data);
    } catch(e) {
      if(e.code==='ERR_STREAM_PREMATURE_CLOSE'&&res.destroyed)return;
      if(!e.status) console.error('API error:',e.code || e.name);
      if(res.destroyed||res.headersSent){res.destroy();return;}
      const result={error:e.status?e.message:'İstek tamamlanamadı.'};
      if(e.status===409 && e.code==='APPOINTMENT_POLICY_CHANGED'){
        result.code=e.code;
        result.appointmentPolicy=e.appointmentPolicy;
      }
      if(e.status===409 && e.code==='PRICE_CHANGED'){
        result.code=e.code;
        result.priceQuote=e.priceQuote;
      }
      if(e.status===409 && e.code==='ONLINE_BOOKING_PAUSED'){
        result.code=e.code;
        result.bookingMode=e.bookingMode;
      }
      if(e.status===409 && ['CAMPAIGN_CHANGED','PLAN_CHANGED','SUPPORT_REQUEST_ID_CONFLICT','GALLERY_PHOTO_UNPUBLISHED',
        'GALLERY_CATEGORY_EXISTS','GALLERY_CATEGORY_CHANGED','GALLERY_CATEGORY_IN_USE','GALLERY_CATEGORY_UNAVAILABLE'].includes(e.code))result.code=e.code;
      if(e.status===403 && e.code==='PLATFORM_PERMISSION_DENIED')result.code=e.code;
      if(e.status===503 && e.code==='PLATFORM_MAINTENANCE'){
        result.code=e.code;
        res.setHeader('Retry-After','60');
      }
      if(e.status && /^(?:PHONE_VERIFICATION|PASSWORD_RESET)_[A-Z_]+$/.test(e.code||'')){
        result.code=e.code;
        const seconds=e.details?.retryAfterSeconds;
        if(Number.isSafeInteger(seconds) && seconds>0) result.details={retryAfterSeconds:seconds};
      }
      const status=e.status||500;
      if(wantsHttpErrorPage(req,requestedPath) && await serveHttpError(req,res,status))return;
      reply(status,result);
    } finally {
      if(conn) await conn.end().catch(()=>{});
      if(reserved) connectionsInUse--;
    }
  });
}
if(require.main===module) {
  const host=process.env.HALLET_BIND_HOST || undefined;
  if(['127.0.0.1','localhost','::1'].includes(host)){
    try{process.loadEnvFile?.(require('node:path').join(__dirname,'.env.local'));}
    catch(error){if(error.code!=='ENOENT')throw error;}
  }
  createServer().listen(Number(process.env.PORT||3000),host);
}
module.exports={createServer};
