const assert = require('node:assert/strict');
const {randomBytes, randomUUID} = require('node:crypto');
const {DateTime} = require('luxon');
const {connect} = require('../database/connection.cjs');
const {createServer} = require('../app.cjs');
const {hashPassword} = require('./staff.cjs');
const {sessionDigest} = require('./browser-auth.cjs');

const zone = 'Europe/Istanbul';
const cleanupTables = [
  'reminder_outbox', 'appointment_policy_records', 'appointment_manage_tokens', 'appointment_events',
  'resource_occupancies', 'appointment_item_resources', 'appointment_items', 'appointments', 'customers',
  'business_policy_versions', 'offering_capacity_rules', 'offering_resources', 'resource_days_off',
  'resource_date_overrides', 'branch_date_overrides', 'resource_weekly_hours', 'branch_weekly_hours',
  'branch_resources', 'resources', 'business_admin_grants', 'memberships', 'offerings', 'services',
  'business_subscription_periods', 'branches'
];

async function seedBusiness(db, fixtures, {slug, name, branchCount, passwordHash, weekday}) {
  const insertId = async (sql, params) => String((await db.query(sql, params)).insertId);
  const id = await insertId('INSERT INTO businesses (slug,name) VALUES (?,?)', [slug, name]);
  const business = {id, slug, name, branches: []};
  fixtures.businesses.push(business);

  async function makeMember(role, suffix = role) {
    const email = `${slug}-${suffix}@example.invalid`;
    const userId = await insertId('INSERT INTO users (email_key,password_hash) VALUES (?,?)', [email, passwordHash]);
    fixtures.users.push({id: userId, email});
    const memberId = await insertId('INSERT INTO memberships (business_id,user_id,role) VALUES (?,?,?)', [id, userId, role]);
    return {email, id: memberId};
  }

  business.owner = await makeMember('owner');
  business.serviceId = await insertId('INSERT INTO services (business_id,name) VALUES (?,?)', [id, 'Kesim']);
  for (let branchNumber = 1; branchNumber <= branchCount; branchNumber++) {
    const branchName = `Şube ${branchNumber}`;
    const worker = await makeMember('staff', `staff-${branchNumber}`);
    const resourceId = await insertId(
      "INSERT INTO resources (business_id,membership_id,kind,name) VALUES (?,?,'staff',?)",
      [id, worker.id, `Çalışan ${branchNumber}`]
    );
    const branchId = await insertId('INSERT INTO branches (business_id,slug,name) VALUES (?,?,?)', [id, `sube-${branchNumber}`, branchName]);
    const offeringId = await insertId(
      'INSERT INTO offerings (business_id,branch_id,service_id,duration_minutes,price_amount) VALUES (?,?,?,30,200)',
      [id, branchId, business.serviceId]
    );
    await db.query('INSERT INTO branch_resources (business_id,branch_id,resource_id) VALUES (?,?,?)', [id, branchId, resourceId]);
    await db.query('INSERT INTO offering_resources (business_id,branch_id,offering_id,resource_id) VALUES (?,?,?,?)',
      [id, branchId, offeringId, resourceId]);
    await db.query('INSERT INTO branch_weekly_hours VALUES (?,?,?,540,1020)', [id, branchId, weekday]);
    await db.query('INSERT INTO resource_weekly_hours VALUES (?,?,?,?,540,1020)', [id, branchId, resourceId, weekday]);
    business.branches.push({id: branchId, name: branchName, offeringId, resourceId, worker});
  }
  return business;
}

async function cleanup(db, fixtures) {
  await db.beginTransaction();
  try {
    for (const {id, slug} of fixtures.businesses) {
      const matched = await db.query('SELECT id FROM businesses WHERE id=? AND slug=? FOR UPDATE', [id, slug]);
      assert.equal(matched.length, 1, `Test işletmesi kapsamı: ${slug}`);
      for (const table of cleanupTables) await db.query(`DELETE FROM ${table} WHERE business_id=?`, [id]);
      assert.equal((await db.query('DELETE FROM businesses WHERE id=? AND slug=?', [id, slug])).affectedRows, 1);
    }
    for (const {id, email} of fixtures.users) {
      assert.equal((await db.query('DELETE FROM users WHERE id=? AND email_key=?', [id, email])).affectedRows, 1);
    }
    for (const browser of fixtures.browsers) await db.query('DELETE FROM browser_auth_sessions WHERE id=?',[sessionDigest(browser)]);
    await db.commit();
    console.log('PASS: test salonları ve kullanıcıları temizlendi.');
  } catch (error) {
    await db.rollback();
    throw error;
  }
}

async function checkApi(base, db, {salon, otherSalon, day, password, browsers}) {
  const cookies = new Map();
  async function request(path, {method = 'GET', token, key, body} = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cookies.has(token)) headers.Cookie = cookies.get(token);
    if (key) headers['Idempotency-Key'] = key;
    if (body) headers['Content-Type'] = 'application/json';
    if (method !== 'GET') headers.Origin = new URL(base).origin;
    const response = await fetch(base + path, {method, headers, body: body && JSON.stringify(body)});
    const data = await response.json();
    if(path==='/staff/login' && response.ok && data.accessToken){
      const browserCookie=response.headers.getSetCookie().find(line=>line.startsWith('hallet_browser_session='))?.split(';')[0];
      if(browserCookie){
        cookies.set(data.accessToken,browserCookie);
        browsers.add(browserCookie.slice(browserCookie.indexOf('=')+1));
      }
    }
    return {status: response.status, data, method, path};
  }

  function expect(response, status = 200) {
    assert.equal(response.status, status, `${response.method} ${response.path}: ${response.data.error ?? ''}`);
    return response.data;
  }

  function expectRejected(response) {
    assert.ok([400, 404].includes(response.status), `${response.method} ${response.path}: ${response.status}`);
  }

  async function signIn(business, member, role) {
    const info = expect(await request('/staff/login', {method: 'POST', body: {slug: business.slug, email: member.email, password}}));
    assert.equal(info.role, role);
    assert.ok(info.accessToken);
    return info.accessToken;
  }

  const [firstBranch, secondBranch] = salon.branches;
  const [otherBranch] = otherSalon.branches;
  const ownerToken = await signIn(salon, salon.owner, 'owner');
  const otherOwnerToken = await signIn(otherSalon, otherSalon.owner, 'owner');
  const workerToken = await signIn(salon, firstBranch.worker, 'staff');
  const secondWorkerToken = await signIn(salon, secondBranch.worker, 'staff');
  const owner = (path, options = {}) => request(`/owner${path}`, {token: ownerToken, ...options});
  const overview = async (token = ownerToken) => expect(await owner('/overview', {token}));
  const put = (path, body, options) => owner(path, {method: 'PUT', body, ...options});
  const publicPath = `/salons/${salon.slug}`;
  const weekday = day.weekday - 1;
  const initialHours = [{weekday, startMinute: 540, endMinute: 1020}];
  const weeklyHours = [{weekday, startMinute: 600, endMinute: 660}];
  const hoursPath = branchId => `/hours?${new URLSearchParams({branchId})}`;
  const startsAt = (minutes, date = day) => date.plus({minutes}).toJSDate().toISOString();
  const dates = {from: day.toUTC().toISO(), to: day.plus({days: 1}).toUTC().toISO()};
  const agendaPath = (params = {}) => `/agenda?${new URLSearchParams({...dates, ...params})}`;

  expect(await owner('/overview', {token: null}), 401);
  assert.equal((await overview()).branches.find(branch=>branch.id===firstBranch.id).slotStepMinutes,15);
  for (const path of ['/overview', agendaPath(), hoursPath(firstBranch.id)]) {
    expect(await owner(path, {token: workerToken}), 403);
  }
  const newStaff = {name: 'Yeni Çalışan', active: true, branchIds: [firstBranch.id, secondBranch.id]};
  const offerFor = (branchId, staffIds) => ({branchId, durationMinutes: 30, priceMode: 'fixed', price: 325.5, active: true, staffIds});
  const sampleService = {name: 'Bakım', active: true, offers: [offerFor(firstBranch.id, [firstBranch.resourceId])]};
  const agendaGrant = branchId => [{branchId, agenda: true, cash: false, reports: false}];
  const adminChange = (membershipId, admin, token = ownerToken, permissions) => put('/admins', {membershipId, admin, permissions}, {token});
  expect(await put('/staff', newStaff, {token: workerToken}), 403);
  expect(await put('/services', sampleService, {token: workerToken}), 403);
  expect(await put('/hours', {branchId: firstBranch.id, hours: weeklyHours}, {token: workerToken}), 403);
  expect(await adminChange(firstBranch.worker.id, true, workerToken), 403);
  expect(await request('/staff/login', {method: 'POST', body: {slug: otherSalon.slug, email: salon.owner.email, password}}), 401);

  const initial = await overview();
  assert.equal(initial.businessName, salon.name);
  assert.deepEqual(initial.branches.map(({id, name, timeZone}) => [id, name, timeZone]),
    salon.branches.map(branch => [branch.id, branch.name, zone]));
  assert.deepEqual(initial.staff.map(person => person.id).sort(), [firstBranch.resourceId, secondBranch.resourceId].sort());
  assert.deepEqual(initial.services.map(service => service.id), [salon.serviceId]);
  assert.ok(!initial.adminMembers.some(member => member.membershipId === salon.owner.id));
  const workerMember = initial.adminMembers.find(member => member.membershipId === firstBranch.worker.id);
  assert.equal(workerMember.email, firstBranch.worker.email);
  assert.equal(workerMember.admin, false);
  assert.equal(workerMember.primary, false);
  assert.equal(workerMember.self, false);
  const other = await overview(otherOwnerToken);
  assert.equal(other.businessName, otherSalon.name);
  assert.deepEqual(other.branches.map(branch => branch.id), [otherBranch.id]);
  assert.deepEqual(other.staff.map(person => person.id), [otherBranch.resourceId]);
  assert.deepEqual(other.services.map(service => service.id), [otherSalon.serviceId]);
  expect(await owner(agendaPath({branchId: otherBranch.id})), 404);
  expect(await owner(hoursPath(otherBranch.id)), 404);
  expect(await put('/hours', {branchId: otherBranch.id, hours: weeklyHours}), 404);
  expectRejected(await put('/staff', {...newStaff, id: otherBranch.resourceId}));
  expectRejected(await put('/staff', {...newStaff, branchIds: [otherBranch.id]}));
  expectRejected(await put('/services', {...sampleService, id: otherSalon.serviceId}));
  expectRejected(await put('/services', {...sampleService, offers: [offerFor(firstBranch.id, [otherBranch.resourceId])]}));
  expect(await adminChange(otherBranch.worker.id, true), 404);
  assert.deepEqual(await overview(otherOwnerToken), other);

  async function book(branch, offeringId, staffId, minutes, customerName, date = day) {
    return expect(await request(`${publicPath}/bookings`, {
      method: 'POST', key: randomBytes(32).toString('base64url'),
      body: {branchId: branch.id, offeringId, staffId, startsAt: startsAt(minutes, date), customer: {name: customerName, phone: '+905550000001'}}
    }), 201);
  }

  const firstAppointment = await book(firstBranch, firstBranch.offeringId, firstBranch.resourceId, 540, 'İlk Müşteri');
  const secondAppointment = await book(secondBranch, secondBranch.offeringId, secondBranch.resourceId, 600, 'İkinci Müşteri');
  const listAgenda = async (params, options) => expect(await owner(agendaPath(params), options)).appointments;
  const agenda = await listAgenda();
  assert.deepEqual(agenda.map(({id, branchId}) => [id, branchId]),
    [[firstAppointment.id, firstBranch.id], [secondAppointment.id, secondBranch.id]]);
  assert.deepEqual(agenda.map(row=>row.primaryStaffId),[firstBranch.resourceId,secondBranch.resourceId]);
  assert.deepEqual((await listAgenda({branchId: firstBranch.id})).map(appointment => appointment.id), [firstAppointment.id]);
  assert.deepEqual((await listAgenda({branchId: secondBranch.id})).map(appointment => appointment.id), [secondAppointment.id]);
  assert.deepEqual(await listAgenda({}, {token: otherOwnerToken}), []);
  expect(await owner(agendaPath(), {token: firstAppointment.manageToken}), 401);
  console.log('PASS: salon sahibi oturumu, işletme sınırları ve iki şubenin ajandası.');

  const workScope=[salon.id,firstBranch.id,firstBranch.resourceId];
  const past=day.minus({weeks:4});
  const legacyLeave=past.plus({days:1});
  const dateOverride=[salon.id,firstBranch.id,past.toISODate()];
  await db.query('INSERT INTO branch_date_overrides (business_id,branch_id,local_date) VALUES (?,?,?)',dateOverride);
  await db.query('INSERT INTO branch_override_hours VALUES (?,?,?,570,990)',dateOverride);
  await db.query('INSERT INTO resource_date_overrides (business_id,branch_id,resource_id,local_date) VALUES (?,?,?,?),(?,?,?,?)',
    [...workScope,past.toISODate(),...workScope,legacyLeave.toISODate()]);
  await db.query('INSERT INTO resource_override_hours VALUES (?,?,?,?,600,720),(?,?,?,?,780,960)',
    [...workScope,past.toISODate(),...workScope,past.toISODate()]);
  await db.query(`INSERT INTO resource_occupancies (business_id,branch_id,resource_id,occupancy_kind,starts_at_utc,ends_at_utc)
    VALUES (?,?,?,'time_off',?,?)`,[...workScope,past.plus({minutes:630}).toJSDate(),past.plus({minutes:660}).toJSDate()]);
  const workAgenda=(first,days)=>agendaPath({
    branchId:firstBranch.id,from:first.toUTC().toISO(),to:first.plus({days}).toUTC().toISO(),date:first.toISODate(),days
  });
  const agendaBlock=(date,start,end,reason)=>({
    startsAt:date.plus({minutes:start}).toJSDate().toISOString(),endsAt:date.plus({minutes:end}).toJSDate().toISOString(),reason
  });
  assert.equal(expect(await owner(agendaPath({branchId:firstBranch.id}))).staffBlocks,undefined);
  expect(await owner(agendaPath({date:past.toISODate(),days:3})),400);
  expect(await owner(agendaPath({branchId:firstBranch.id,date:past.toISODate(),days:8})),400);
  expect(await owner(workAgenda(past,3),{token:otherOwnerToken}),404);
  expect(await owner(workAgenda(past,3),{token:workerToken}),403);
  const pastWork=expect(await owner(workAgenda(past,3)));
  assert.deepEqual(pastWork.staffBlocks,[{staffId:firstBranch.resourceId,blocks:[
    agendaBlock(past,0,570,'branch_closed'),
    agendaBlock(past,570,600,'off_shift'),
    agendaBlock(past,630,660,'time_off'),
    agendaBlock(past,720,780,'off_shift'),
    agendaBlock(past,960,990,'off_shift'),
    agendaBlock(past,990,1440,'branch_closed'),
    agendaBlock(legacyLeave,0,1440,'day_off'),
    agendaBlock(past.plus({days:2}),0,1440,'branch_closed')
  ]}]);
  const leave={branchId:firstBranch.id,resourceId:firstBranch.resourceId,date:day.toISODate()};
  expect(await owner('/schedule',{method:'POST',body:leave}));
  const blockedAgenda=expect(await owner(workAgenda(day,1)));
  assert.deepEqual(blockedAgenda.staffBlocks,[{staffId:firstBranch.resourceId,blocks:[agendaBlock(day,0,1440,'day_off')]}]);
  assert.deepEqual(blockedAgenda.appointments.map(appointment=>appointment.id),[firstAppointment.id]);
  expect(await owner('/schedule',{method:'DELETE',body:leave}));
  console.log('PASS: izin, bölünmüş vardiya, saatlik takvim bloğu, şube kapalılığı ve mevcut randevular aynı ajandada.');

  expect(await adminChange(firstBranch.worker.id, true, ownerToken, agendaGrant(firstBranch.id)), 403);
  await db.query(`INSERT INTO business_subscription_periods (business_id,plan_code,billing_period,starts_on,ends_on)
    VALUES (?,'multi','monthly',?,?)`,[salon.id,day.minus({days:3}).toISODate(),day.plus({days:29}).toISODate()]);
  expect(await adminChange(firstBranch.worker.id, true, ownerToken, agendaGrant(firstBranch.id)));
  const workerOverview = await overview(workerToken);
  const promoted = (await overview()).adminMembers.find(member => member.membershipId === firstBranch.worker.id);
  assert.equal(promoted.admin, true);
  assert.equal(promoted.primary, false);
  assert.deepEqual(promoted.permissions, agendaGrant(firstBranch.id));
  assert.equal(workerOverview.access.canManageAdmins, false);
  const appointments = entries => entries.map(appointment => appointment.id);
  expect(await owner(agendaPath(), {token: workerToken}), 403);
  expect(await owner(agendaPath({branchId: secondBranch.id}), {token: workerToken}), 404);
  assert.deepEqual(appointments(await listAgenda({branchId: firstBranch.id}, {token: workerToken})), [firstAppointment.id]);
  const ownAppointments = expect(await request(`/staff${agendaPath()}`, {token: workerToken})).appointments;
  assert.deepEqual(appointments(ownAppointments), [firstAppointment.id]);
  expect(await adminChange(secondBranch.worker.id, true, workerToken, agendaGrant(secondBranch.id)), 403);
  expect(await adminChange(secondBranch.worker.id, true, ownerToken, agendaGrant(secondBranch.id)));
  assert.deepEqual(appointments(await listAgenda({branchId: secondBranch.id}, {token: secondWorkerToken})), [secondAppointment.id]);
  expect(await adminChange(firstBranch.worker.id, false));
  expect(await owner('/overview', {token: workerToken}), 403);
  const personalAfterRevocation = expect(await request(`/staff${agendaPath()}`, {token: workerToken})).appointments;
  assert.deepEqual(appointments(personalAfterRevocation), [firstAppointment.id]);
  expect(await adminChange(secondBranch.worker.id, false));
  expect(await owner('/overview', {token: secondWorkerToken}), 403);
  console.log('PASS: aktif paket kontrolü, şube bazlı yetki verme, kişisel ajanda ve açık oturumda yetki kaldırma.');

  expect(await put('/staff', newStaff));
  const staff = (await overview()).staff.find(person => person.name === newStaff.name);
  assert.ok(staff);
  assert.equal(staff.active, true);
  assert.deepEqual([...staff.branchIds].sort(), [...newStaff.branchIds].sort());
  const updatedStaff = {...newStaff, id: staff.id, name: 'Düzenlenen Çalışan', branchIds: [firstBranch.id]};
  expect(await put('/staff', updatedStaff));
  const savedStaff = (await overview()).staff.find(person => person.id === staff.id);
  assert.equal(savedStaff.name, updatedStaff.name);
  assert.deepEqual(savedStaff.branchIds, [firstBranch.id]);

  const service = {...sampleService, offers: [offerFor(firstBranch.id, [staff.id]), offerFor(secondBranch.id, [secondBranch.resourceId])]};
  expect(await put('/services', service));
  const createdService = (await overview()).services.find(item => item.name === service.name);
  assert.ok(createdService);
  assert.equal(createdService.active, true);
  assert.deepEqual(createdService.offers.map(offer => offer.branchId).sort(), [firstBranch.id, secondBranch.id].sort());

  const updatedService = {...service, id: createdService.id, name: 'Bakım ve Şekillendirme', offers: [
    {...service.offers[0], durationMinutes: 45, price: 410.75}, {...service.offers[1], active: false}
  ]};
  expect(await put('/services', updatedService));
  const attemptForeignBranch = {...updatedService, name: 'Geçersiz Güncelleme', offers: [
    {...updatedService.offers[0], price: 500}, offerFor(otherBranch.id, [otherBranch.resourceId])
  ]};
  expectRejected(await put('/services', attemptForeignBranch));
  const savedService = (await overview()).services.find(item => item.id === createdService.id);
  assert.equal(savedService.name, updatedService.name);
  const savedOffer = savedService.offers.find(offer => offer.branchId === firstBranch.id);
  assert.equal(savedOffer.durationMinutes, 45);
  assert.equal(savedOffer.priceMode, 'fixed');
  assert.equal(Number(savedOffer.price), 410.75);
  assert.deepEqual(savedOffer.staffIds, [staff.id]);
  assert.equal(savedService.offers.find(offer => offer.branchId === secondBranch.id).active, false);

  async function publicOffer(branch, name) {
    const catalog = expect(await request(publicPath));
    return catalog.branches.find(item => item.id === branch.id).offerings.find(item => item.name === name);
  }

  const offer = await publicOffer(firstBranch, updatedService.name);
  assert.ok(offer);
  assert.deepEqual(offer.staff, [{id: staff.id, name: updatedStaff.name}]);
  assert.equal(offer.durationMinutes, 45);
  assert.equal(offer.priceMode, 'fixed');
  assert.equal(Number(offer.price), 410.75);
  assert.equal(await publicOffer(secondBranch, updatedService.name), undefined);

  // Set the employee's shift independently to exercise the salon's weekly and special hours.
  await db.query('INSERT INTO resource_weekly_hours VALUES (?,?,?,?,540,1020) ON DUPLICATE KEY UPDATE end_minute=1020',
    [salon.id, firstBranch.id, staff.id, weekday]);
  const slotPath = (date = day, staffId = staff.id) => `${publicPath}/availability?${new URLSearchParams({
    branchId: firstBranch.id, offeringId: offer.id, staffId, date: date.toISODate()
  })}`;
  const slots = async (date = day) => expect(await request(slotPath(date))).slots.map(slot => slot.startsAt);
  assert.equal((await slots())[0], startsAt(540));
  const readHours = async branchId => expect(await owner(hoursPath(branchId))).hours;
  assert.deepEqual(await readHours(firstBranch.id), initialHours);
  expect(await put('/hours', {branchId: firstBranch.id, hours: [...weeklyHours, {weekday, startMinute: 630, endMinute: 690}]}), 400);
  assert.deepEqual(await readHours(firstBranch.id), initialHours);
  expect(await put('/hours', {branchId: firstBranch.id, hours: weeklyHours}));
  assert.deepEqual(await readHours(firstBranch.id), weeklyHours);
  assert.deepEqual(await readHours(secondBranch.id), initialHours);
  assert.deepEqual(await slots(), [startsAt(600), startsAt(615)]);

  const specialDay = day.plus({weeks: 1});
  const specialScope = [salon.id, firstBranch.id, specialDay.toISODate()];
  await db.query('INSERT INTO branch_date_overrides (business_id,branch_id,local_date) VALUES (?,?,?)', specialScope);
  await db.query('INSERT INTO branch_override_hours VALUES (?,?,?,780,840)', specialScope);
  assert.deepEqual(await slots(specialDay), [startsAt(780, specialDay), startsAt(795, specialDay)]);

  const newAppointment = await book(firstBranch, offer.id, staff.id, 600, 'Bakım Müşterisi');
  expect(await put('/staff', {...updatedStaff, active: false}));
  assert.equal((await overview()).staff.find(person => person.id === staff.id).active, false);
  assert.deepEqual((await publicOffer(firstBranch, updatedService.name)).staff, []);
  expect(await request(slotPath()), 404);

  expect(await put('/services', {...updatedService, active: false}));
  assert.equal((await overview()).services.find(item => item.id === createdService.id).active, false);
  assert.equal(await publicOffer(firstBranch, updatedService.name), undefined);
  expect(await request(slotPath()), 404);
  const retained = (await listAgenda({branchId: firstBranch.id})).find(appointment => appointment.id === newAppointment.id);
  assert.ok(retained);
  assert.equal(retained.status, 'confirmed');
  assert.equal(retained.serviceName, updatedService.name);
  assert.deepEqual(retained.staff, [{id: staff.id, name: updatedStaff.name}]);
  console.log('PASS: personel, hizmet, fiyat ve çalışma saatleri değişiklikleri ile müşteriye açık müsaitlik ve geçmiş randevu kayıtları.');
  const profile={name:'Güncel salon adı',phone:'+905551234567',address:'Test işletme adresi'};
  const branch={branchId:firstBranch.id,name:'Güncel şube adı',address:'Test şube adresi'};
  expect(await put('/profile',profile,{token:workerToken}),403);
  expect(await put('/branch',{...branch,branchId:otherBranch.id}),404);
  expect(await put('/profile',profile));
  expect(await put('/branch',branch));
  const publicView=expect(await request(publicPath));
  assert.equal(publicView.name,profile.name);
  assert.equal(publicView.address,profile.address);
  assert.equal(publicView.phone,profile.phone);
  const publicBranch=publicView.branches.find(row=>row.id===branch.branchId);
  assert.equal(publicBranch.name,branch.name);
  assert.equal(publicBranch.address,branch.address);
  const currentOverview=await overview();
  assert.equal(currentOverview.businessName,profile.name);
  assert.equal(currentOverview.branches.find(row=>row.id===branch.branchId).address,branch.address);
  expect(await put('/profile',{...profile,phone:'',address:''}));
  assert.equal(expect(await request(publicPath)).phone,null);
  assert.deepEqual(await overview(otherOwnerToken),other);
  console.log('PASS: işletme profili, şube adresi, müşteri kataloğu ve rol kapsamı.');

  const {PNG}=require('pngjs');
  const sampleLogo=new PNG({width:512,height:512});
  sampleLogo.data.fill(255);
  const logoBytes=PNG.sync.write(sampleLogo);
  const upload=(token,body)=>fetch(base+'/owner/logo',{method:'PUT',headers:{
    Authorization:'Bearer '+token,Cookie:cookies.get(token),'Content-Type':'image/png'
  },body});
  assert.equal((await upload(workerToken,logoBytes)).status,403);
  assert.equal((await upload(ownerToken,Buffer.from('logo'))).status,400);
  assert.equal((await upload(ownerToken,logoBytes)).status,200);
  const publicLogo=expect(await request(publicPath)).image;
  assert.match(publicLogo,/\/logo\?v=[a-f0-9]{64}$/);
  assert.equal((await overview()).profile.image,publicLogo);
  const staffSchedule=expect(await request('/staff/schedule',{token:workerToken}));
  assert.equal(staffSchedule.image,publicLogo);
  const card=(mode,token=ownerToken)=>put('/card',{mode},{token});
  expect(await card('cover'),409);
  expect(await card('cover',workerToken),403);
  const coverBytes=PNG.sync.write(new PNG({width:960,height:720}));
  const uploadCover=body=>fetch(base+'/owner/cover',{method:'PUT',headers:{
    Authorization:'Bearer '+ownerToken,Cookie:cookies.get(ownerToken),'Content-Type':'image/png'
  },body});
  assert.equal((await uploadCover(logoBytes)).status,400);
  assert.equal((await uploadCover(Buffer.alloc(3*1024*1024+1))).status,413);
  assert.equal((await uploadCover(coverBytes)).status,200);
  const beforeSelection=expect(await request(publicPath));
  assert.equal(beforeSelection.cardMode,'logo');
  const coverUrl=beforeSelection.coverImage;
  assert.match(coverUrl,/\/cover\?v=[a-f0-9]{64}$/);
  expect(await card('cover'));
  const afterSelection=expect(await request(publicPath));
  assert.equal(afterSelection.cardMode,'cover');
  assert.equal(afterSelection.image,publicLogo);
  assert.equal((await fetch(new URL(coverUrl,base))).headers.get('content-type'),'image/png');
  assert.equal((await fetch(new URL(coverUrl,base),{method:'HEAD'})).status,200);
  expect(await owner('/cover',{method:'DELETE'}));
  assert.equal(expect(await request(publicPath)).cardMode,'logo');
  assert.equal((await fetch(new URL(coverUrl,base))).status,404);
  const published=await fetch(new URL(publicLogo,base));
  assert.equal(published.headers.get('content-type'),'image/png');
  assert.deepEqual(PNG.sync.read(Buffer.from(await published.arrayBuffer())).data,sampleLogo.data);
  assert.equal(expect(await request('/salons/'+otherSalon.slug)).image,null);
  expect(await owner('/logo',{method:'DELETE'}));
  assert.equal((await fetch(new URL(publicLogo,base))).status,404);
  assert.equal(expect(await request(publicPath)).image,null);
  console.log('PASS: logo yükleme, işletme kapsamı, herkese açık PNG ve geri alma.');
  console.log('PASS: kapak boyutu ve çözünürlüğü, farklı görsel seçimi, logo bağımsızlığı ve kapağı kaldırma.');

  const phoneDay = day.plus({weeks: 1});
  const branchId = secondBranch.id;
  const offeringId = secondBranch.offeringId;
  const originalStaff = secondBranch.resourceId;
  const replacementStaff = firstBranch.resourceId;
  const scope = [salon.id, branchId];
  await db.query('INSERT INTO branch_resources (business_id,branch_id,resource_id) VALUES (?,?,?)', [...scope, replacementStaff]);
  await db.query('INSERT INTO offering_resources (business_id,branch_id,offering_id,resource_id) VALUES (?,?,?,?)',
    [...scope, offeringId, replacementStaff]);
  await db.query('INSERT INTO resource_weekly_hours VALUES (?,?,?,?,540,1020)', [...scope, replacementStaff, weekday]);
  await db.query('UPDATE branches SET cancel_notice_minutes=20160 WHERE business_id=? AND id=?', scope);

  const phoneStart = startsAt(540, phoneDay);
  const occupiedStart = startsAt(600, phoneDay);
  const newStart = startsAt(660, phoneDay);
  const blocker = await book(secondBranch, offeringId, replacementStaff, 600, 'Mevcut Randevu', phoneDay);
  const customer = {name: 'Telefonla Randevu Müşterisi', phone: '+905550000002'};
  const phoneInput = {branchId, offeringId, staffId: originalStaff, startsAt: phoneStart, customer};
  const phoneKey = randomBytes(32).toString('base64url');
  const createPhone = (body = phoneInput, options = {}) => owner('/bookings', {method: 'POST', key: phoneKey, body, ...options});
  const phoneSlotsPath = params => `/booking-slots?${new URLSearchParams({date: phoneDay.toISODate(), ...params})}`;
  const createSlots = phoneSlotsPath({branchId, offeringId, staffId: originalStaff});
  const calendarSlots = (days, staffId = originalStaff) => '/calendar-slots?'+new URLSearchParams({
    branchId,offeringId,date:phoneDay.toISODate(),days,...(staffId ? {staffId} : {})
  });
  const publicSlots = async staffId => expect(await request(`${publicPath}/availability?${new URLSearchParams({
    branchId, offeringId, staffId, date: phoneDay.toISODate()
  })}`)).slots.map(slot => slot.startsAt);
  const phoneAgenda = {branchId, from: phoneDay.toUTC().toISO(), to: phoneDay.plus({days: 1}).toUTC().toISO()};

  expect(await owner(createSlots, {token: secondWorkerToken}), 403);
  expect(await owner(createSlots, {token: otherOwnerToken}), 404);
  expect(await createPhone(phoneInput, {token: secondWorkerToken}), 403);
  expect(await createPhone(phoneInput, {token: otherOwnerToken}), 404);
  expect(await createPhone(phoneInput, {key: null}), 400);
  assert.ok(expect(await owner(createSlots)).slots.some(slot => slot.startsAt === phoneStart));
  assert.deepEqual(expect(await owner(calendarSlots(1))).slots,expect(await owner(createSlots)).slots);
  expect(await owner(calendarSlots(8)),400);
  expect(await owner(calendarSlots(7),{token:otherOwnerToken}),404);
  expect(await owner(calendarSlots(7),{token:secondWorkerToken}),403);
  expect(await owner(calendarSlots(7,null),{token:otherOwnerToken}),404);
  expect(await owner(calendarSlots(7,null),{token:secondWorkerToken}),403);
  expect(await owner(calendarSlots(7,otherBranch.resourceId)),404);
  const phone = expect(await createPhone(), 201);
  assert.equal(phone.branchId, branchId);
  assert.equal(phone.startsAt, phoneStart);
  assert.equal(phone.businessSlug, salon.slug);
  assert.equal(phone.version, 1);
  assert.match(phone.manageToken, /^[\w-]{43}$/);
  const retry = expect(await createPhone(), 201);
  assert.equal(retry.id, phone.id);
  assert.equal(retry.manageToken, phone.manageToken);
  expect(await createPhone({...phoneInput, startsAt: newStart}), 409);
  expect(await request(`${publicPath}/bookings`, {method: 'POST', key: phoneKey, body: phoneInput}), 409);
  assert.ok(!(await publicSlots(originalStaff)).includes(phoneStart));
  const calendarWeek=expect(await owner(calendarSlots(7)));
  assert.deepEqual(calendarWeek.slots,expect(await owner(createSlots)).slots);
  assert.ok(!calendarWeek.slots.some(slot=>slot.startsAt===phoneStart));
  const groupedWeek=expect(await owner(calendarSlots(7,null)));
  const groupedSlots=new Map(groupedWeek.slotGroups.map(group=>[group.staffId,group.slots]));
  assert.equal(groupedWeek.timeZone,calendarWeek.timeZone);
  assert.deepEqual([...groupedSlots.keys()].sort(),[originalStaff,replacementStaff].sort());
  assert.deepEqual(groupedSlots.get(originalStaff),calendarWeek.slots);
  assert.deepEqual(groupedSlots.get(replacementStaff),expect(await owner(calendarSlots(7,replacementStaff))).slots);
  assert.ok(!groupedSlots.get(replacementStaff).some(slot=>slot.startsAt===occupiedStart));
  assert.ok(groupedSlots.get(originalStaff).some(slot=>slot.startsAt===occupiedStart));
  const phoneEntries = (await listAgenda(phoneAgenda)).filter(appointment => appointment.source === 'phone');
  assert.equal(phoneEntries.length, 1);
  assert.deepEqual([phoneEntries[0].id, phoneEntries[0].customerName, phoneEntries[0].phone, phoneEntries[0].offeringId],
    [phone.id, customer.name, customer.phone, offeringId]);
  assert.ok(phoneEntries[0].canManage);
  assert.equal(phoneEntries[0].manageToken, undefined);
  expect(await owner(agendaPath(phoneAgenda), {token: otherOwnerToken}), 404);
  expect(await owner(agendaPath(phoneAgenda), {token: phone.manageToken}), 401);
  assert.ok(!JSON.stringify(expect(await request(publicPath))).includes(customer.phone));
  const manage = (method = 'GET', body) => request('/me/booking', {token: phone.manageToken, method, body});
  function stableBooking({serverTime,marketAppearance,...booking}) {
    if(!marketAppearance)return booking;
    const {serverNow,...appearance}=marketAppearance;
    return {...booking,marketAppearance:appearance};
  }
  const beforeMove = expect(await manage());
  assert.equal(beforeMove.id, phone.id);
  assert.equal(Number(beforeMove.price), 200);
  assert.equal(beforeMove.canChange, false);
  assert.ok(!JSON.stringify(beforeMove).includes(customer.phone));
  expect(await manage('DELETE', {version: 1}), 409);
  console.log('PASS: telefon randevusu, yinelenen istek, müşteri bağlantısı ve özel ajanda kapsamı.');

  const replaceSlots = staffId => phoneSlotsPath({appointmentId: phone.id, staffId});
  assert.ok(expect(await owner(replaceSlots(originalStaff))).slots.some(slot => slot.startsAt === phoneStart));
  const replacementSlots = expect(await owner(replaceSlots(replacementStaff))).slots.map(slot => slot.startsAt);
  assert.ok(replacementSlots.includes(newStart));
  assert.ok(!replacementSlots.includes(occupiedStart));
  expect(await owner(replaceSlots(replacementStaff), {token: otherOwnerToken}), 404);
  expect(await owner(replaceSlots(replacementStaff), {token: secondWorkerToken}), 403);
  const move = (startsAt, version = 1, token = ownerToken, staffId = replacementStaff) => owner('/bookings', {
    method: 'PATCH', token, body: {appointmentId: phone.id, version, startsAt, staffId}
  });
  expect(await move(newStart, 1, otherOwnerToken), 404);
  expect(await move(newStart, 1, secondWorkerToken), 403);
  expect(await move(occupiedStart), 409);
  expect(await move(startsAt(525, phoneDay)), 409);
  expect(await move(newStart, 1, ownerToken, otherBranch.resourceId), 404);
  assert.deepEqual(stableBooking(expect(await manage())), stableBooking(beforeMove));
  assert.ok(!(await publicSlots(originalStaff)).includes(phoneStart));
  await db.query('UPDATE offerings SET price_amount=250 WHERE business_id=? AND branch_id=? AND id=?', [...scope, offeringId]);
  const moved = expect(await move(newStart));
  assert.equal(moved.version, 2);
  assert.equal(moved.startsAt, newStart);
  const afterMove = expect(await manage());
  assert.equal(afterMove.id, phone.id);
  assert.equal(afterMove.startsAt, newStart);
  assert.equal(afterMove.staffId, replacementStaff);
  assert.equal(afterMove.price, beforeMove.price);
  expect(await owner('/bookings', {method:'PATCH', body: {
    appointmentId:phone.id, version:2, startsAt:occupiedStart
  }}), 409);
  assert.deepEqual(stableBooking(expect(await manage())), stableBooking(afterMove));
  assert.ok((await publicSlots(originalStaff)).includes(phoneStart));
  assert.ok(!(await publicSlots(replacementStaff)).includes(newStart));
  expect(await move(startsAt(720, phoneDay)), 409);
  console.log('PASS: randevu taşıma, dolu saatte geri alma, sürüm kontrolü ve fiyat koruması.');

  const cancel = (version, token = ownerToken) => owner('/bookings', {
    method: 'DELETE', token, body: {appointmentId: phone.id, version}
  });
  expect(await cancel(2, otherOwnerToken), 404);
  expect(await cancel(2, secondWorkerToken), 403);
  expect(await cancel(1), 409);
  expect(await adminChange(secondBranch.worker.id, true, ownerToken, agendaGrant(secondBranch.id)));
  const cancelled = expect(await cancel(2, secondWorkerToken));
  assert.equal(cancelled.version, 3);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(expect(await manage()).status, 'cancelled');
  assert.ok((await publicSlots(replacementStaff)).includes(newStart));
  assert.ok(!(await publicSlots(replacementStaff)).includes(occupiedStart));
  assert.equal(expect(await request('/me/booking', {token: blocker.manageToken})).status, 'confirmed');
  expect(await cancel(3), 409);
  const [record] = await db.query('SELECT source FROM appointments WHERE business_id=? AND branch_id=? AND id=?', [...scope, phone.id]);
  assert.equal(record.source, 'phone');
  const events = await db.query(`SELECT appointment_version version,event_type type,actor_kind kind,actor_membership_id actor
    FROM appointment_events WHERE business_id=? AND branch_id=? AND appointment_id=? ORDER BY appointment_version`, [...scope, phone.id]);
  assert.deepEqual(events.map(({version, type, kind, actor}) => [version, type, kind, String(actor)]), [
    [1, 'created', 'member', salon.owner.id],
    [2, 'rescheduled', 'member', salon.owner.id],
    [3, 'status_changed', 'member', secondBranch.worker.id]
  ]);
  console.log('PASS: yönetici iptali, kaynağın ve işlemi yapan üyelerin kaydı, diğer randevuların korunması.');

  expect(await owner('/bookings', {method: 'PATCH', body: {
    appointmentId: blocker.id, version: 1, startsAt: newStart
  }}));
  const webAfterMove = expect(await request('/me/booking', {token: blocker.manageToken}));
  assert.equal(webAfterMove.id, blocker.id);
  assert.equal(webAfterMove.version, 2);
  assert.equal(webAfterMove.startsAt, newStart);
  assert.equal(webAfterMove.staffId, replacementStaff);
  assert.equal(Number(webAfterMove.price), 200);
  console.log('PASS: internet randevusunu yönetici taşıdığında müşteri bağlantısı ve fiyat korunur.');
  console.log('PASS: takvim taşıması kuaförü korur, dolu saatte randevu ve sürüm değişmez.');

  const serviceId=(await db.query('INSERT INTO services (business_id,name) VALUES (?,?)',
    [salon.id,'Uzun hizmet'])).insertId;
  const longOffering=String((await db.query(`INSERT INTO offerings
    (business_id,branch_id,service_id,duration_minutes,buffer_after_minutes,price_amount) VALUES (?,?,?,60,15,400)`,
  [...scope,serviceId])).insertId);
  await db.query('INSERT INTO offering_resources (business_id,branch_id,offering_id,resource_id) VALUES (?,?,?,?),(?,?,?,?)',
    [...scope,longOffering,originalStaff,...scope,longOffering,replacementStaff]);
  const longBooking=await book(secondBranch,longOffering,originalStaff,540,'Uzun Hizmet Randevusu',phoneDay);
  await db.query(`INSERT INTO resource_occupancies
    (business_id,branch_id,resource_id,occupancy_kind,starts_at_utc,ends_at_utc) VALUES (?,?,?,'time_off',?,?)`,
  [...scope,originalStaff,phoneDay.plus({minutes:780}).toJSDate(),phoneDay.plus({minutes:810}).toJSDate()]);
  const moveSlotsPath=(params={})=>'/move-slots?'+new URLSearchParams({
    appointmentId:longBooking.id,version:longBooking.version,date:phoneDay.toISODate(),days:9,...params
  });
  const preview=expect(await owner(moveSlotsPath()));
  assert.equal(preview.durationMinutes,60);
  assert.equal(preview.currentStaffId,originalStaff);
  const byStaff=new Map(preview.slotGroups.map(group=>[group.staffId,group]));
  assert.deepEqual([...byStaff.keys()].sort(),[originalStaff,replacementStaff].sort());
  const previewOriginal=byStaff.get(originalStaff),previewTarget=byStaff.get(replacementStaff);
  assert.ok(previewOriginal.slots.some(slot=>slot.startsAt===startsAt(555,phoneDay)));
  assert.ok(!previewOriginal.busyStarts.includes(startsAt(555,phoneDay)));
  assert.ok(!previewOriginal.slots.some(slot=>slot.startsAt===startsAt(765,phoneDay)));
  assert.ok(!previewOriginal.busyStarts.includes(startsAt(765,phoneDay)));
  assert.deepEqual(previewTarget.slots.find(slot=>slot.startsAt===startsAt(585,phoneDay)),{
    startsAt:startsAt(585,phoneDay),endsAt:startsAt(645,phoneDay)
  });
  assert.ok(previewTarget.busyStarts.includes(startsAt(600,phoneDay))); // Buffer touches the next appointment.
  assert.ok(previewTarget.busyStarts.includes(startsAt(615,phoneDay))); // Service overlaps the next appointment.
  assert.ok(!previewTarget.busyStarts.includes(startsAt(525,phoneDay))); // Outside the shift.
  expect(await owner(moveSlotsPath({days:10})),400);
  expect(await owner(moveSlotsPath({version:longBooking.version+1})),409);
  expect(await owner(moveSlotsPath(),{token:otherOwnerToken}),404);
  expect(await owner(moveSlotsPath(),{token:workerToken}),403);
  await db.query('UPDATE offerings SET duration_minutes=45 WHERE business_id=? AND branch_id=? AND id=?',[...scope,longOffering]);
  expect(await owner(moveSlotsPath()),409);
  console.log('PASS: taşıma önizlemesi randevu süresini ve hazırlık aralığını, çakışmayı, izinleri ve işletme kapsamını doğrular.');
}

async function run() {
  const fixtures = {businesses: [], users: [], browsers: new Set()};
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  const server = createServer({secret: randomBytes(32).toString('hex'),integrationEnv:{},domainEnv:{},platformEnv:{},settingsEnabled:false});
  const db = await connect();
  const tag = `owner-api-${randomUUID()}`;
  const day = DateTime.now().setZone(zone).plus({days: 2}).startOf('day');
  const options = {passwordHash, weekday: day.weekday - 1};
  let committed = false;
  try {
    await db.beginTransaction();
    const salon = await seedBusiness(db, fixtures, {...options, slug: `${tag}-a`, name: 'Sahip API Deneme Salonu', branchCount: 2});
    const otherSalon = await seedBusiness(db, fixtures, {...options, slug: `${tag}-b`, name: 'Sahip API Diğer Salon', branchCount: 1});
    await db.commit();
    committed = true;
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    await checkApi(`http://127.0.0.1:${server.address().port}/api/v1`, db, {salon, otherSalon, day, password,browsers:fixtures.browsers});
  } finally {
    try {
      if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    } finally {
      try {
        if (committed) await cleanup(db, fixtures);
        else await db.rollback();
      } finally {
        await db.end();
      }
    }
  }
}

run().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
