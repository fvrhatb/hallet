const assert=require('node:assert/strict');
const {createHmac,randomBytes,randomInt,randomUUID}=require('node:crypto');
const {DateTime}=require('luxon');
const {connect}=require('../database/connection.cjs');
const {createServer}=require('../app.cjs');
const {sessionDigest}=require('./browser-auth.cjs');
const {hashPassword}=require('./staff.cjs');
const {provisionStaff}=require('./create-staff.cjs');
const {createPhoneVerification}=require('./phone-verification.cjs');
const {createAppointmentNotifications}=require('./appointment-notifications.cjs');

async function run() {
  let db=await connect();
  const tag=randomUUID(), password=randomBytes(24).toString('base64url');
  const keepAlive=setInterval(()=>db.query('SELECT 1').catch(()=>{}),10_000);
  keepAlive.unref();
  const issuedBrowsers=new Set();
  const mail=new Map(),secret=randomBytes(32).toString('hex');
  const profilePhone='+90555'+randomInt(1000000,6000000);
  const guestPhone='+90555'+randomInt(6000000,10000000);
  const phoneVerification=createPhoneVerification({secret,
    env:{HALLET_PHONE_VERIFICATION_PROVIDER:'twilio',HALLET_PHONE_VERIFICATION_PILOT_PHONES:[profilePhone,guestPhone].join(',')},
    provider:{async send(){return {reference:'test-verification'};},async check({code}){
      return {status:code==='123456'?'approved':'pending'};
    }}
  });
  const notifications=createAppointmentNotifications({env:{},provider:{async send(){
    throw new Error('The test must never send a real notification');
  }}});
  const server=createServer({secret,phoneVerification,notifications,mailer:{
    ready:true,sendCode:async message=>{mail.set(message.email,message.code);}
  }});
  const businesses=[],users=[];
  const campaignsOnly=process.argv.includes('--campaigns');
  const emails=['customer-'+tag+'-a@example.invalid','customer-'+tag+'-b@example.invalid'];
  let committed=false;
  try {
    const day=DateTime.now().setZone('Europe/Istanbul').plus({days:2}).startOf('day');
    await db.beginTransaction();
    async function fixture(suffix) {
      const slug='api-'+tag+'-'+suffix;
      const b=(await db.query('INSERT INTO businesses (slug,name) VALUES (?,?)',[slug,'API doğrulama'])).insertId;
      businesses.push(b);
      const br=(await db.query("INSERT INTO branches (business_id,slug,name,address) VALUES (?,'merkez','Merkez','Test Caddesi')",[b])).insertId;
      const s=(await db.query("INSERT INTO services (business_id,name) VALUES (?,'Kesim')",[b])).insertId;
      const o=(await db.query('INSERT INTO offerings (business_id,branch_id,service_id,duration_minutes,price_amount) VALUES (?,?,?,30,250)',[b,br,s])).insertId;
      const createMember=async(role)=>{
        const email=slug+'-'+role+'@example.invalid';
        const u=(await db.query('INSERT INTO users (email_key,password_hash) VALUES (?,?)',[email,await hashPassword(password)])).insertId;
        users.push(u);
        const m=(await db.query('INSERT INTO memberships (business_id,user_id,role) VALUES (?,?,?)',[b,u,role])).insertId;
        return {email,m};
      };
      const owner=await createMember('owner'),staff=await createMember('staff');
      const resourceIds=[];
      for (const member of [staff.m,null]) {
        const r=(await db.query("INSERT INTO resources (business_id,membership_id,kind,name) VALUES (?,?,'staff','Test')",[b,member])).insertId;
        resourceIds.push(String(r));
        await db.query('INSERT INTO branch_resources (business_id,branch_id,resource_id) VALUES (?,?,?)',[b,br,r]);
        await db.query('INSERT INTO offering_resources (business_id,branch_id,offering_id,resource_id) VALUES (?,?,?,?)',[b,br,o,r]);
        await db.query('INSERT INTO resource_weekly_hours VALUES (?,?,?,?,540,1020)',[b,br,r,day.weekday-1]);
      }
      await db.query('INSERT INTO branch_weekly_hours VALUES (?,?,?,540,1020)',[b,br,day.weekday-1]);
      return {b,slug,owner,staff,br:String(br),o:String(o),r:resourceIds};
    }
    const a=await fixture('a'),b=await fixture('b');
    await db.commit(); committed=true;
    console.log('Test işletmeleri: api-'+tag+'-{a,b}');
    const secondWorker={email:a.slug+'-staff-two@example.invalid'};
    const provision={slug:a.slug,resourceId:a.r[1],email:secondWorker.email,passwordHash:await hashPassword(password)};
    await provisionStaff(db,provision);
    users.push((await db.query('SELECT id FROM users WHERE email_key=?',[secondWorker.email]))[0].id);
    await assert.rejects(provisionStaff(db,provision),{status:400});
    await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
    const origin='http://127.0.0.1:'+server.address().port,base=origin+'/api/v1';
    const staffCookies=new Map();
    async function request(path,{method='GET',token,key,body,cookie,source=origin}={}) {
      const headers={};
      if(token) headers.Authorization='Bearer '+token;
      if(key) headers['Idempotency-Key']=key;
      if(cookie || staffCookies.has(token))headers.Cookie=[cookie,staffCookies.get(token)].filter(Boolean).join('; ');
      if(method!=='GET') headers.Origin=source;
      if(body) headers['Content-Type']='application/json';
      const response=await fetch(base+path,{method,headers,body:body&&JSON.stringify(body)});
      const data=await response.json();
      const cookies=response.headers.getSetCookie();
      const browserCookie=cookies.find(value=>value.startsWith('hallet_browser_session='))?.split(';')[0];
      if(browserCookie){
        const tokenValue=browserCookie.slice(browserCookie.indexOf('=')+1);
        if(tokenValue)issuedBrowsers.add(tokenValue);
        if(data.accessToken)staffCookies.set(data.accessToken,browserCookie);
      }
      return {status:response.status,data,cookie:(cookies.find(value=>value.startsWith('hallet_customer_session='))||cookies[0])?.split(';')[0]};
    }
    const ok=(res,expected=200)=>{assert.equal(res.status,expected,JSON.stringify(res.data.error)); return res.data;};
    const catalog='/salons/'+a.slug, bookings=catalog+'/bookings', manage='/me/booking';
    const directory=ok(await request('/salons')).salons.filter(s=>s.slug===a.slug||s.slug===b.slug);
    assert.deepEqual(directory,[a,b].map(s=>({name:'API doğrulama',slug:s.slug})));
    const branch=ok(await request(catalog)).branches[0];
    assert.equal(branch.bookingHorizonDays,60);
    assert.equal(branch.offerings[0].staff.length,2);
    const slots=(staff)=>catalog+'/availability?'+new URLSearchParams({date:day.toISODate(),branchId:a.br,offeringId:a.o,staffId:staff});
    const hours=ok(await request(slots(a.r[0]))).slots;
    assert.equal(hours.length,31);
    const body={branchId:a.br,offeringId:a.o,staffId:a.r[0],startsAt:hours[0].startsAt,customer:{name:'Test Müşteri',phone:'+905550000001'}};
    const make=()=>randomBytes(32).toString('base64url');
    const login=async(salon,member)=>ok(await request('/staff/login',{method:'POST',body:{slug:salon.slug,email:member.email,password}})).accessToken;
    if(campaignsOnly){
      await verifyCampaigns(await login(a,a.owner),await login(a,a.staff),await login(b,b.owner));
      return;
    }
    const key=make(), create=(data,k=make())=>request(bookings,{method:'POST',key:k,body:data});
    const first=ok(await create({...body,appointmentPolicy:branch.appointmentPolicy},key),201);
    function assertBookingDetails(booking,changeable) {
      const fields={businessSlug:a.slug,businessName:'API doğrulama',branchName:'Merkez',address:'Test Caddesi',
        timeZone:'Europe/Istanbul',staffId:a.r[0],staffName:'Test',durationMinutes:30,priceMode:'fixed',priceNote:null,canChange:changeable};
      for(const [field,value] of Object.entries(fields)) assert.equal(booking[field],value,field);
    }
    assertBookingDetails(first,true);
    assert.equal(ok(await create(body,key),201).manageToken,first.manageToken);
    assert.equal((await create({...body,startsAt:hours[4].startsAt},key)).status,409);
    assert.equal((await create(body)).status,409);
    assert.ok(!ok(await request(slots(a.r[0]))).slots.some(x=>x.startsAt===body.startsAt));
    const replacements=ok(await request(manage+'/availability?date='+day.toISODate(),{token:first.manageToken}));
    assert.ok(replacements.slots.some(x=>x.startsAt===hours[1].startsAt));
    const second=ok(await create({...body,staffId:a.r[1]}),201);
    const read=ok(await request(manage,{token:first.manageToken}));
    assert.equal(read.id,first.id);
    assertBookingDetails(read,true);
    assert.equal((await request(manage,{token:make()})).status,404);
    const missed=await request(manage,{method:'PATCH',token:first.manageToken,body:{version:1,startsAt:body.startsAt,staffId:a.r[1]}});
    assert.equal(missed.status,409);
    assert.equal(ok(await request(manage,{token:first.manageToken})).version,1);
    assert.ok(!ok(await request(slots(a.r[0]))).slots.some(x=>x.startsAt===body.startsAt));
    const partial=ok(await request(manage,{method:'PATCH',token:first.manageToken,body:{startsAt:hours[1].startsAt,version:1}}));
    assert.equal(partial.startsAt,hours[1].startsAt);
    const moved=ok(await request(manage,{method:'PATCH',token:first.manageToken,body:{startsAt:hours[6].startsAt,version:2}}));
    assert.equal(moved.version,3);
    assertBookingDetails(moved,true);
    assert.ok(ok(await request(slots(a.r[0]))).slots.some(x=>x.startsAt===body.startsAt));
    const agenda='/staff/agenda?'+new URLSearchParams({from:day.toUTC().toISO(),to:day.plus({days:1}).toUTC().toISO()});
    const ownerToken=await login(a,a.owner),workerToken=await login(a,a.staff),otherToken=await login(b,b.owner);
    const secondWorkerToken=await login(a,secondWorker);
    const resume=(cookie,panel,slug=a.slug)=>request('/staff/resume',{method:'POST',body:{slug,panel},cookie});
    const ownerCookie=staffCookies.get(ownerToken),workerCookie=staffCookies.get(workerToken);
    assert.equal(ok(await resume(undefined,'owner')).session,null);
    assert.equal(ok(await resume(ownerCookie,'staff')).session,null);
    assert.equal(ok(await resume(workerCookie,'owner')).session,null);
    assert.equal(ok(await resume(ownerCookie,'owner',b.slug)).session,null);
    const resumed=ok(await resume(ownerCookie,'owner')).session;
    assert.ok(resumed.accessToken!==ownerToken && resumed.expiresIn<=8*3600);
    assert.deepEqual(ok(await request('/staff/panels',{token:resumed.accessToken,cookie:ownerCookie})).panels,['owner']);
    assert.equal((await request('/staff/panels',{token:resumed.accessToken,cookie:workerCookie})).status,401);
    assert.equal(ok(await resume(workerCookie,'staff')).session.role,'staff');
    const combined=await request('/staff/login',{method:'POST',body:{slug:a.slug,email:a.owner.email,password}});
    const combinedCookie=combined.cookie;
    ok(await request('/staff/login',{method:'POST',body:{slug:b.slug,email:b.staff.email,password},cookie:combinedCookie}));
    const openGeneric=panel=>request('/staff/resume',{method:'POST',body:{panel},cookie:combinedCookie});
    assert.equal(ok(await openGeneric('owner')).session.slug,a.slug);
    assert.equal(ok(await openGeneric('staff')).session.slug,b.slug);
    ok(await request('/staff/login',{method:'POST',body:{slug:a.slug,email:a.staff.email,password},cookie:combinedCookie}));
    assert.equal(ok(await openGeneric('owner')).session,null);
    assert.equal(ok(await resume(combinedCookie,'owner')).session,null);
    assert.equal(ok(await resume(combinedCookie,'staff')).session.slug,a.slug);
    assert.equal(ok(await request(agenda,{token:ownerToken})).appointments.length,2);
    assert.deepEqual(ok(await request(agenda,{token:workerToken})).appointments.map(x=>x.id),[first.id]);
    assert.deepEqual(ok(await request(agenda,{token:secondWorkerToken})).appointments.map(x=>x.id),[second.id]);
    assert.equal(ok(await request(agenda,{token:otherToken})).appointments.length,0);
    assert.equal((await request(agenda,{token:first.manageToken})).status,401);
    assert.equal((await request(agenda)).status,401);
    assert.equal((await request(manage,{method:'DELETE',token:first.manageToken,body:{version:1}})).status,409);
    const cancelled=ok(await request(manage,{method:'DELETE',token:first.manageToken,body:{version:3}}));
    assert.equal(cancelled.status,'cancelled');
    assertBookingDetails(cancelled,false);
    assert.ok(ok(await request(slots(a.r[0]))).slots.some(x=>x.startsAt===moved.startsAt));
    assert.equal(ok(await request(manage,{token:second.manageToken})).status,'confirmed');
    const schedule='/staff/schedule', ownerSchedule='/owner/schedule', assignment={branchId:a.br,resourceId:a.r[0]};
    const weekly=[{weekday:day.weekday-1,startMinute:600,endMinute:660}];
    const staffSchedule=(method,body,token=workerToken)=>request(schedule,{method,body,token});
    const manageSchedule=(method,body,token=ownerToken)=>request(ownerSchedule,{method,body,token});
    const scheduleFor=scope=>schedule+'?'+new URLSearchParams(scope);
    assert.deepEqual(ok(await staffSchedule('GET')).assignments.map(x=>[x.branchId,x.resourceId]),[[a.br,a.r[0]]]);
    assert.equal((await staffSchedule('GET',undefined,ownerToken)).status,403);
    assert.equal((await request(schedule)).status,401);
    assert.equal((await request(scheduleFor({...assignment,resourceId:a.r[1]}),{token:workerToken})).status,404);
    assert.equal((await staffSchedule('PUT',{...assignment,hours:weekly})).status,403);
    assert.equal((await manageSchedule('PUT',{...assignment,hours:weekly},workerToken)).status,403);
    assert.equal((await manageSchedule('PUT',{...assignment,hours:weekly},otherToken)).status,404);
    assert.equal((await manageSchedule('PUT',{...assignment,branchId:b.br,hours:weekly})).status,404);
    assert.equal((await manageSchedule('PUT',{...assignment,hours:[...weekly,{...weekly[0],startMinute:630,endMinute:690}]})).status,400);
    ok(await manageSchedule('PUT',{...assignment,hours:weekly}));
    assert.deepEqual(ok(await request(scheduleFor(assignment),{token:workerToken})).hours,weekly);
    assert.deepEqual(ok(await request(slots(a.r[0]))).slots.map(x=>x.startsAt),hours.slice(4,7).map(x=>x.startsAt));
    const leave={...assignment,date:day.toISODate()};
    assert.equal((await staffSchedule('POST',leave)).status,403);
    assert.equal((await staffSchedule('DELETE',leave)).status,403);
    ok(await manageSchedule('POST',leave));
    assert.deepEqual(ok(await request(scheduleFor(assignment),{token:workerToken})).daysOff,[leave.date]);
    assert.equal(ok(await request(slots(a.r[0]))).slots.length,0);
    assert.ok(ok(await request(slots(a.r[1]))).slots.length>0);
    ok(await manageSchedule('DELETE',leave));
    assert.equal(ok(await request(slots(a.r[0]))).slots.length,3);
    const shift=[{startMinute:720,endMinute:780}];
    const shiftDetails=ok(await manageSchedule('PUT',{...leave,hours:shift}));
    assert.deepEqual(shiftDetails.overrides,[{date:leave.date,hours:shift}]);
    assert.deepEqual(ok(await request(ownerSchedule+'?'+new URLSearchParams(assignment),{token:ownerToken})),shiftDetails);
    assert.equal(ok(await request(slots(a.r[0]))).slots[0].startsAt,hours[12].startsAt);
    ok(await manageSchedule('POST',leave));
    assert.equal(ok(await request(slots(a.r[0]))).slots.length,0);
    ok(await manageSchedule('DELETE',leave));
    assert.equal(ok(await request(slots(a.r[0]))).slots[0].startsAt,hours[12].startsAt);
    ok(await manageSchedule('DELETE',{...leave,kind:'shift'}));
    assert.equal(ok(await request(slots(a.r[0]))).slots.length,3);
    ok(await manageSchedule('PUT',{...assignment,hours:[{...weekly[0],startMinute:540,endMinute:1020}]}));
    const conflict=await Promise.all([create({...body,startsAt:hours[12].startsAt}),create({...body,startsAt:hours[12].startsAt})]);
    assert.deepEqual(conflict.map(x=>x.status).sort(),[201,409]);
    const confirmed=conflict.find(x=>x.status===201).data;
    ok(await manageSchedule('PUT',{...leave,hours:[{startMinute:780,endMinute:840}]}));
    assert.equal(ok(await request(manage,{token:confirmed.manageToken})).status,'confirmed');
    assert.ok(ok(await request(agenda,{token:workerToken})).appointments.some(x=>x.id===confirmed.id));
    ok(await manageSchedule('DELETE',{...leave,kind:'shift'}));
    ok(await manageSchedule('POST',leave));
    assert.equal(ok(await request(manage,{token:confirmed.manageToken})).status,'confirmed');
    assert.ok(ok(await request(agenda,{token:workerToken})).appointments.some(x=>x.id===confirmed.id));
    assert.equal(ok(await request(slots(a.r[0]))).slots.length,0);
    ok(await manageSchedule('DELETE',leave));
    await db.query("INSERT INTO offering_capacity_rules (business_id,branch_id,offering_id,resource_kind,start_offset_minutes,end_offset_minutes) VALUES (?,?,?,'chair',0,30)",[a.b,a.br,a.o]);
    assert.equal(ok(await request(slots(a.r[0]))).slots.length,0);
    await db.query('DELETE FROM offering_capacity_rules WHERE business_id=?',[a.b]);
    await db.query('INSERT INTO resource_date_overrides (business_id,branch_id,resource_id,local_date) VALUES (?,?,?,?)',[a.b,a.br,a.r[0],day.toISODate()]);
    assert.equal(ok(await request(slots(a.r[0]))).slots.length,0);
    assert.ok(ok(await request(slots(a.r[1]))).slots.length>0);
    const legacy=ok(await manageSchedule('PUT',{...leave,hours:shift}));
    assert.deepEqual(legacy.daysOff,[leave.date]);
    assert.deepEqual(legacy.overrides,[{date:leave.date,hours:shift}]);
    assert.equal(ok(await request(slots(a.r[0]))).slots.length,0);
    ok(await manageSchedule('DELETE',leave));
    assert.ok(ok(await request(slots(a.r[0]))).slots.length>0);
    await db.query('UPDATE branches SET cancel_notice_minutes=10080 WHERE business_id=? AND id=?',[a.b,a.br]);
    assert.equal(ok(await request(manage,{token:second.manageToken})).canChange,false);
    assert.equal((await request(manage,{method:'DELETE',token:second.manageToken,body:{version:1}})).status,409);

    const customer='/customer';
    const signUp=async(email)=>{
      ok(await request(customer+'/register',{method:'POST',body:{email}}));
      const code=mail.get(email);
      assert.match(code,/^\d{6}$/);
      assert.equal((await request(customer+'/login',{method:'POST',body:{email,password}})).status,401);
      const verified=await request(customer+'/verify',{method:'POST',body:{email,code,password}});
      assert.equal(ok(verified).profile.email,email);
      assert.ok(verified.cookie);
      assert.notEqual((await request(customer+'/verify',{method:'POST',body:{email,code,password}})).status,200);
      return verified.cookie;
    };
    assert.equal((await request(customer+'/register',{method:'POST',body:{email:emails[0]},source:'https://another.example.invalid'})).status,403);
    assert.deepEqual(ok(await request(customer+'/session')),{profile:null});
    assert.equal((await request(customer+'/bookings?kind=upcoming')).status,401);
    const [customerCookie,otherCookie]=[await signUp(emails[0]),await signUp(emails[1])];
    const communication=customer+'/communication';
    const preferences=(cookie)=>request(communication,{cookie});
    const setReminder=(cookie,value,source)=>request(communication,{method:'PUT',cookie,body:{returnReminderEmail:value},source});
    assert.equal((await preferences()).status,401);
    assert.deepEqual(ok(await preferences(customerCookie)),{email:emails[0],returnReminderEmail:false});
    assert.equal((await setReminder(customerCookie,true,'https://another.example.invalid')).status,403);
    assert.equal((await setReminder(customerCookie,'true')).status,400);
    assert.equal(ok(await setReminder(customerCookie,true)).returnReminderEmail,true);
    assert.equal(ok(await preferences(customerCookie)).returnReminderEmail,true);
    assert.equal(ok(await preferences(otherCookie)).returnReminderEmail,false);
    assert.equal(ok(await setReminder(customerCookie,false)).returnReminderEmail,false);
    assert.equal(ok(await preferences(customerCookie)).returnReminderEmail,false);
    const confirmPhone=async(body,cookie)=>{
      const started=ok(await request('/phone/start',{method:'POST',body,cookie}));
      assert.equal(started.required,true);
      const {challenge}=started;
      const wrong=await request('/phone/check',{method:'POST',body:{...body,challenge,code:'000000'},cookie});
      assert.equal(wrong.data.code,'PHONE_VERIFICATION_INCORRECT_CODE');
      const checked=ok(await request('/phone/check',{method:'POST',body:{...body,challenge,code:'123456'},cookie}));
      assert.deepEqual(checked,{approved:true,challenge});
      return challenge;
    };
    const details={firstName:'Deneme',lastName:'Müşteri',phone:profilePhone};
    const saveProfile=body=>request(customer+'/profile',{method:'PUT',cookie:customerCookie,body});
    assert.equal((await saveProfile(details)).status,422);
    const profileRequest={purpose:'profile',phone:profilePhone};
    const approvedPhone=await confirmPhone(profileRequest,customerCookie);
    assert.equal((await request(customer+'/profile',{method:'PUT',cookie:otherCookie,body:{...details,phoneChallenge:approvedPhone}})).status,422);
    const profile=ok(await saveProfile({...details,phoneChallenge:approvedPhone})).profile;
    assert.deepEqual(ok(await request('/phone/start',{method:'POST',body:profileRequest,cookie:customerCookie})),{required:false});
    for(const [field,value] of Object.entries(details)) assert.equal(profile[field],value);
    const accountOrder={...body,staffId:a.r[1],startsAt:hours[20].startsAt,useAccount:true,accountId:profile.id};
    delete accountOrder.customer;
    assert.equal((await request(bookings,{method:'POST',key:make(),body:accountOrder})).status,401);
    assert.equal((await request(bookings,{method:'POST',key:make(),cookie:otherCookie,body:accountOrder})).status,401);
    const accountKey=make();
    const linked=ok(await request(bookings,{method:'POST',key:accountKey,cookie:customerCookie,body:accountOrder}),201);
    assert.equal(ok(await request(bookings,{method:'POST',key:accountKey,cookie:customerCookie,body:accountOrder}),201).id,linked.id);
    const [savedContact]=await db.query(`SELECT c.display_name,c.phone_e164 FROM appointments a JOIN customers c
      ON c.business_id=a.business_id AND c.id=a.customer_id WHERE a.id=?`,[linked.id]);
    assert.equal(savedContact.display_name,'Deneme Müşteri');
    assert.equal(savedContact.phone_e164,details.phone);
    const otherSalonOrder={...accountOrder,branchId:b.br,offeringId:b.o,staffId:b.r[0],startsAt:hours[22].startsAt,whatsappOptIn:true};
    const elsewhere=ok(await request('/salons/'+b.slug+'/bookings',{method:'POST',key:make(),cookie:customerCookie,body:otherSalonOrder}),201);
    const accountBookings=customer+'/bookings',linkedPath=accountBookings+'/'+linked.id,otherPath=accountBookings+'/'+elsewhere.id;
    const jobs=async(appointmentId,state)=>await db.query(`SELECT reminder_key,appointment_version FROM reminder_outbox
      WHERE appointment_id=? AND status=? AND channel='whatsapp' ORDER BY reminder_key`,[appointmentId,state]);
    assert.deepEqual(await jobs(linked.id,'pending'),[]);
    assert.deepEqual((await jobs(elsewhere.id,'pending')).map(row=>row.reminder_key),['confirmation','day_before','hour_before']);
    assert.deepEqual(ok(await request(accountBookings+'?kind=upcoming',{cookie:customerCookie})).bookings.map(row=>row.id),[linked.id,elsewhere.id]);
    assert.deepEqual(ok(await request(accountBookings+'?kind=upcoming',{cookie:otherCookie})).bookings,[]);
    assert.equal((await request(linkedPath,{cookie:otherCookie})).status,404);
    assert.equal((await request(accountBookings+'/'+second.id,{cookie:customerCookie})).status,404);
    assert.equal((await request(linkedPath,{method:'DELETE',cookie:customerCookie,body:{version:1}})).status,409);
    const available=ok(await request(otherPath+'/availability?date='+day.toISODate(),{cookie:customerCookie})).slots;
    assert.ok(available.some(slot=>slot.startsAt===hours[24].startsAt));
    const movedAccount=ok(await request(otherPath,{method:'PATCH',cookie:customerCookie,body:{version:1,startsAt:hours[24].startsAt}}));
    assert.equal(movedAccount.startsAt,hours[24].startsAt);
    assert.deepEqual((await jobs(elsewhere.id,'pending')).map(row=>[row.reminder_key,row.appointment_version]),[['day_before',2],['hour_before',2]]);
    assert.equal(ok(await request(otherPath,{method:'DELETE',cookie:customerCookie,body:{version:2}})).status,'cancelled');
    assert.deepEqual(await jobs(elsewhere.id,'pending'),[]);
    assert.equal(ok(await request(accountBookings+'?kind=past',{cookie:customerCookie})).bookings[0].id,elsewhere.id);

    const policyPath='/owner/appointment-policy',policy=(method='GET',body,token=ownerToken)=>request(policyPath,{method,body,token});
    assert.deepEqual(ok(await policy()),{cancelNoticeMinutes:0,changeNoticeMinutes:0,usesBranchOverrides:true});
    assert.equal((await policy('PUT',{cancelNoticeMinutes:60,changeNoticeMinutes:5},workerToken)).status,403);
    assert.equal((await policy('PUT',{cancelNoticeMinutes:-1,changeNoticeMinutes:5})).status,400);
    assert.equal((await policy('PUT',{cancelNoticeMinutes:60})).status,400);
    const separate={cancelNoticeMinutes:10080,changeNoticeMinutes:5};
    assert.deepEqual(ok(await policy('PUT',separate)),{...separate,usesBranchOverrides:false});
    assert.deepEqual(ok(await policy()),{...separate,usesBranchOverrides:false});
    assert.deepEqual(ok(await policy('GET',undefined,otherToken)),{cancelNoticeMinutes:0,changeNoticeMinutes:0,usesBranchOverrides:false});
    assert.deepEqual(ok(await request(catalog)).branches[0].appointmentPolicy,separate);
    const policyChanged=await create({...body,appointmentPolicy:branch.appointmentPolicy});
    assert.equal(policyChanged.status,409);
    assert.equal(policyChanged.data.code,'APPOINTMENT_POLICY_CHANGED');
    assert.deepEqual(policyChanged.data.appointmentPolicy,separate);
    assert.equal(ok(await create({...body,appointmentPolicy:branch.appointmentPolicy},key),201).id,first.id);
    const managed=ok(await request(manage,{token:second.manageToken}));
    assert.deepEqual(managed.appointmentDeadlines,{
      cancelAt:new Date(Date.parse(managed.startsAt)-10080*60000).toISOString(),
      changeAt:new Date(Date.parse(managed.startsAt)-5*60000).toISOString()
    });
    assert.equal(managed.canCancel,false);
    assert.equal(managed.canChange,true);
    assert.equal((await request(manage,{method:'DELETE',token:second.manageToken,body:{version:1}})).status,409);
    const booked=ok(await request(linkedPath,{cookie:customerCookie}));
    assert.equal(booked.appointmentDeadlines.changeAt,new Date(Date.parse(booked.startsAt)-5*60000).toISOString());
    assert.equal(booked.canCancel,false);
    assert.equal(booked.canChange,true);
    ok(await policy('PUT',{cancelNoticeMinutes:null,changeNoticeMinutes:null}));
    assert.equal((await request(manage+'/availability?date='+day.toISODate(),{token:second.manageToken})).status,409);
    assert.equal((await request(linkedPath+'/availability?date='+day.toISODate(),{cookie:customerCookie})).status,409);
    const manual=ok(await request('/owner/bookings',{method:'DELETE',token:ownerToken,body:{appointmentId:second.id,version:1}}));
    assert.equal(manual.status,'cancelled');
    console.log('PASS: ayrı müşteri iptal ve değişiklik kuralları, şube kataloğu, işletme kapsamı ve ajanda istisnası.');

    const sameBrowser=[customerCookie,staffCookies.get(ownerToken)].join('; ');
    ok(await request(customer+'/logout',{method:'POST',cookie:sameBrowser,body:{}}));
    assert.equal((await request('/staff/panels',{token:ownerToken})).status,401);
    assert.equal(ok(await resume(ownerCookie,'owner')).session,null);
    assert.equal((await request('/staff/panels',{token:resumed.accessToken,cookie:ownerCookie})).status,401);
    assert.equal((await request('/staff/panels',{token:workerToken})).status,200);
    assert.equal((await request(otherPath,{cookie:customerCookie})).status,401);
    assert.equal(ok(await request(customer+'/login',{method:'POST',body:{email:emails[0],password}})).profile.id,profile.id);
    const guestKey=make();
    const guestOrder={...body,staffId:a.r[1],startsAt:hours[24].startsAt,customer:{name:'Misafir Test',phone:guestPhone},whatsappOptIn:true};
    assert.equal((await create(guestOrder,guestKey)).status,422);
    const approvedGuest=await confirmPhone({purpose:'booking',phone:guestPhone,slug:a.slug,bookingKey:guestKey});
    const guestApprovedOrder={...guestOrder,phoneChallenge:approvedGuest};
    assert.equal((await create(guestApprovedOrder,make())).status,422);
    const guestBooked=ok(await create(guestApprovedOrder,guestKey),201);
    assert.equal(ok(await create(guestApprovedOrder,guestKey),201).id,guestBooked.id);
    assert.equal((await jobs(guestBooked.id,'pending')).length,3);
    console.log('PASS: profil SMS onayı, misafir SMS onayı, kapsam ve tekrar, WhatsApp izni, onay ve hatırlatma kuyruğu.');
    await verifyCampaigns(await login(a,a.owner),workerToken,otherToken);
    console.log('PASS: kodla aktivasyon, müşteri oturumu ve profil, iki işletmenin randevuları, sahiplik, taşıma ve iptal.');
    console.log('PASS: eksik koltuk kapasitesi, çalışan izin günü, kişisel taşıma saatleri ve kısmi saat örtüşmesi.');
    console.log('PASS: HTTP katalog, saatler, müşteri yönetimi, atomik taşıma, iptal, sürüm ve tekrar, iki salon ve personel ajandası, eşzamanlı rezervasyon.');
    console.log('PASS: yönetici vardiya ve izin kapsamı ile haftalık, tarihli vardiya ve izin değişikliklerinin müşteri müsaitliğine etkisi.');

    async function verifyCampaigns(ownerToken,workerToken,otherToken){
      const campaignPath='/owner/campaigns', campaignCatalog='/salons/'+b.slug;
      const draft={title:'Sabah kesimi',description:'Merkez şubesinde geçerli.',kind:'percent',value:'20',basis:'appointment',
        startsAt:day.toFormat("yyyy-MM-dd'T'HH:mm"),endsAt:day.plus({days:1}).toFormat("yyyy-MM-dd'T'HH:mm"),
        weekdays:[day.weekday],startTime:'09:00',endTime:'10:00',branchIds:[b.br],serviceIds:[],state:'published'};
      const saveCampaign=(input,token=otherToken)=>request(campaignPath,{method:'PUT',body:input,token});
      assert.equal((await saveCampaign(draft,workerToken)).status,403);
      const campaign=ok(await saveCampaign(draft)).campaigns[0];
      assert.equal((await saveCampaign({...draft,id:campaign.id,branchIds:[a.br]},ownerToken)).status,404);
      const campaignOffer=ok(await request(campaignCatalog)).branches[0].offerings[0];
      assert.equal(campaignOffer.campaigns[0].id,campaign.id);
      const discountedOrder={...body,branchId:b.br,offeringId:b.o,staffId:b.r[0]};
      const quoteParams=order=>new URLSearchParams({branchId:order.branchId,offeringId:order.offeringId,startsAt:order.startsAt});
      const campaignQuote=async(order,path=campaignCatalog+'/quote',token)=>ok(await request(path+'?'+quoteParams(order),{token})).priceQuote;
      assert.equal((await request(catalog+'/quote?'+quoteParams(discountedOrder))).status,404);
      const oldQuote=await campaignQuote(discountedOrder);
      assert.equal(oldQuote.price,'200.00');
      assert.equal(oldQuote.campaign.id,campaign.id);
      const revisedCampaign=ok(await saveCampaign({...draft,id:campaign.id,expectedRevision:campaign.revision,value:'25'})).campaigns[0];
      const staleCampaign=await saveCampaign({...draft,id:campaign.id,expectedRevision:campaign.revision,state:'paused'});
      assert.equal(staleCampaign.data.code,'CAMPAIGN_CHANGED');
      const discountKey=make();
      const createDiscounted=order=>request(campaignCatalog+'/bookings',{method:'POST',key:discountKey,body:order});
      const changedPrice=await createDiscounted({...discountedOrder,priceRevision:oldQuote.revision});
      assert.equal(changedPrice.status,409);
      assert.equal(changedPrice.data.code,'PRICE_CHANGED');
      assert.equal(changedPrice.data.priceQuote.price,'187.50');
      const campaignBooking=ok(await createDiscounted({...discountedOrder,priceRevision:changedPrice.data.priceQuote.revision}),201);
      assert.equal(campaignBooking.priceQuote.price,'187.50');
      assert.equal(campaignBooking.priceQuote.basePrice,'250.00');
      assert.equal(ok(await createDiscounted({...discountedOrder,priceRevision:changedPrice.data.priceQuote.revision}),201).id,campaignBooking.id);

      const manualOrder={...discountedOrder,staffId:b.r[1],startsAt:hours[2].startsAt};
      const manualQuote=await campaignQuote(manualOrder,'/owner/booking-quote',otherToken);
      const bookedByOwner=ok(await request('/owner/bookings',{method:'POST',token:otherToken,key:make(),
        body:{...manualOrder,priceRevision:manualQuote.revision}}),201);
      assert.equal(bookedByOwner.priceQuote.price,campaignBooking.priceQuote.price);
      assert.equal(ok(await request(campaignPath,{token:otherToken})).campaigns[0].stats.bookings,2);

      ok(await saveCampaign({...draft,id:campaign.id,expectedRevision:revisedCampaign.revision,state:'paused',value:'25'}));
      assert.equal((await campaignQuote(discountedOrder)).campaign,null);
      const moveCampaign=(startsAt,version,priceRevision)=>request(manage,{method:'PATCH',token:campaignBooking.manageToken,
        body:{startsAt,version,priceRevision}});
      const tooLate=await moveCampaign(hours[6].startsAt,1);
      assert.equal(tooLate.status,409);
      assert.equal(tooLate.data.code,'PRICE_CHANGED');
      assert.equal(tooLate.data.priceQuote.price,'250.00');
      assert.equal(tooLate.data.priceQuote.previousPrice,'187.50');
      const beforeApproval=ok(await request(manage,{token:campaignBooking.manageToken}));
      assert.equal(beforeApproval.version,1);
      assert.equal(beforeApproval.startsAt,discountedOrder.startsAt);
      assert.equal(ok(await moveCampaign(hours[6].startsAt,1,tooLate.data.priceQuote.revision)).priceQuote.price,'250.00');
      const restored=await moveCampaign(hours[0].startsAt,2);
      assert.equal(restored.status,409);
      assert.equal(restored.data.priceQuote.price,'187.50');
      assert.equal(ok(await moveCampaign(hours[0].startsAt,2,restored.data.priceQuote.revision)).priceQuote.campaign.id,campaign.id);
      console.log('PASS: kampanya kapsamı, fiyat değişikliği onayı, manuel fiyat, saklanan fiyat ve atomik taşıma.');
    }
  } finally {
    clearInterval(keepAlive);
    if(server.listening) await new Promise(resolve=>server.close(resolve));
    await db.end().catch(()=>{});
    try {
      if(committed) {
        db=await connect();
        await db.beginTransaction();
        for(const browser of issuedBrowsers)await db.query('DELETE FROM browser_auth_sessions WHERE id=?',[sessionDigest(browser)]);
        for(const table of ['reminder_outbox','appointment_manage_tokens','appointment_events','resource_occupancies','appointment_item_resources','appointment_items','appointments','business_campaigns','customers','offering_capacity_rules','offering_resources','resource_days_off','resource_date_overrides','resource_weekly_hours','branch_weekly_hours','branch_resources','resources','memberships','offerings','services','branches']) {
          await db.query('DELETE FROM '+table+' WHERE business_id IN (?,?)',businesses);
        }
        for(const b of businesses) assert.equal((await db.query("DELETE FROM businesses WHERE id=? AND slug LIKE ?",[b,'api-'+tag+'-%'])).affectedRows,1);
        for(const u of users) assert.equal((await db.query('DELETE FROM users WHERE id=?',[u])).affectedRows,1);
        for(const email of emails){
          await db.query('DELETE FROM customer_email_challenges WHERE email=?',[email]);
          await db.query('DELETE FROM customer_accounts WHERE email=?',[email]);
        }
        for(const phone of [profilePhone,guestPhone]){
          const digest=createHmac('sha256',secret).update('phone:'+phone).digest();
          await db.query('DELETE FROM phone_verification_approvals WHERE phone_hash=?',[digest]);
          await db.query('DELETE FROM phone_verification_destinations WHERE phone_hash=?',[digest]);
        }
        await db.commit(); console.log('PASS: test işletmeleri ve kullanıcıları temizlendi.');
      }
    } finally {await db.end().catch(()=>{});}
  }
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
