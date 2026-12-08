'use strict';

globalThis.bookingApi = (() => {
  const salons = '/api/v1/salons';
  const manage = '/api/v1/me/booking';
  const customer = '/api/v1/customer';
  const phone = '/api/v1/phone';
  const serverClocks = new WeakMap();
  const salonPath = slug => salons + '/' + encodeURIComponent(slug);
  const managementPath = appointmentId => appointmentId ? customer + '/bookings/' + encodeURIComponent(appointmentId) : manage;

  function failure(status, message) {
    const error = new Error(message);
    error.status = status;
    return error;
  }

  async function request(path, {method = 'GET', body, token, key, signal} = {}) {
    const headers = {Accept: 'application/json'};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = 'Bearer ' + token;
    if (key) headers['Idempotency-Key'] = key;

    let response;
    try {
      response = await fetch(path, {
        method, headers, body: JSON.stringify(body), signal,
        cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer'
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw failure(0, 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.');
    }
    const receivedAt = performance.now();
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const fallback = response.status === 429 ? 'Biraz bekleyip tekrar dene.' : 'İstek tamamlanamadı. Tekrar dene.';
      const error = failure(response.status, typeof data?.error === 'string' && data.error ? data.error : fallback);
      error.code = data?.code;
      if(error.code==='APPOINTMENT_POLICY_CHANGED')error.appointmentPolicy=data.appointmentPolicy;
      if(error.code==='PRICE_CHANGED')error.priceQuote=data.priceQuote;
      if(error.code==='ONLINE_BOOKING_PAUSED')error.bookingMode=data.bookingMode;
      error.retryAfterSeconds = Number(data?.retryAfterSeconds || data?.details?.retryAfterSeconds || response.headers.get('Retry-After')) || 0;
      throw error;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw failure(response.status, 'Sunucudan geçerli bir yanıt alınamadı. Tekrar dene.');
    }
    if (Number.isFinite(data.serverTime)) serverClocks.set(data, {serverTime:data.serverTime,receivedAt});
    return data;
  }

  function slots({slug, branchId, offeringId, staffId, date, token, appointmentId}) {
    const query = new URLSearchParams({date});
    const managing = token || appointmentId;
    if (!managing) {
      query.set('branchId', branchId);
      query.set('offeringId', offeringId);
    }
    if (staffId != null && staffId !== '') query.set('staffId', staffId);
    const base = managing ? managementPath(appointmentId) : salonPath(slug);
    return request(base + '/availability?' + query, {token});
  }

  function quote({slug, branchId, offeringId, startsAt}, signal) {
    const query = new URLSearchParams({branchId, offeringId, startsAt});
    return request(salonPath(slug) + '/quote?' + query, {signal});
  }

  function newKey() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function normalizePhone(value) {
    if (typeof value !== 'string') return '';
    let number = value.replace(/[\s().-]/g, '');
    if (number.startsWith('00')) number = '+' + number.slice(2);
    else if (/^0?[1-9]\d{9}$/.test(number)) number = '+90' + number.slice(-10);
    else if (/^90[1-9]\d{9}$/.test(number)) number = '+' + number;
    return /^\+[1-9]\d{6,14}$/.test(number) ? number : '';
  }

  function dateFormat(day, options) {
    return new Intl.DateTimeFormat('tr-TR', {...options, timeZone: 'UTC'})
      .format(new Date(day + 'T00:00:00Z'));
  }

  function dates(zone, horizonDays) {
    const parts = new Intl.DateTimeFormat('en', {
      year: 'numeric', month: 'numeric', day: 'numeric', timeZone: zone
    }).formatToParts(new Date());
    const today = Object.fromEntries(parts.map(part => [part.type, part.value]));
    // Advance calendar dates independently of daylight-saving changes in the branch's zone.
    const start = Date.UTC(Number(today.year), Number(today.month) - 1, Number(today.day));
    return Array.from({length: Number(horizonDays) + 1}, (_, i) =>
      new Date(start + i * 86400000).toISOString().slice(0, 10));
  }

  function clock(instant, zone) {
    return new Intl.DateTimeFormat('tr-TR', {
      timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).format(new Date(instant));
  }

  function price({price: amount, priceMode, currency, priceNote}) {
    if (priceMode === 'quote' || amount == null) return priceNote || 'Salondan öğren';
    const value = new Intl.NumberFormat('tr-TR', {
      style: 'currency', currency, minimumFractionDigits: 0
    }).format(Number(amount));
    const label = priceMode === 'from' ? 'Başlangıç fiyatı ' + value : value;
    return priceNote ? label + ' · ' + priceNote : label;
  }

  return {
    directory: () => request(salons),
    catalog: slug => request(salonPath(slug)),
    customerSession: () => request(customer + '/session'),
    customerLogout: () => globalThis.halletPanelShortcuts.logout(),
    phoneStatus: () => request(phone + '/status'),
    phoneStart: body => request(phone + '/start', {method: 'POST', body}),
    phoneCheck: body => request(phone + '/check', {method: 'POST', body}),
    get: ({token, appointmentId}) => request(managementPath(appointmentId), {token}),
    slots, quote,
    create: (slug, body, key) => request(salonPath(slug) + '/bookings', {method: 'POST', body, key}),
    move: ({token, appointmentId}, body) => request(managementPath(appointmentId), {method: 'PATCH', token, body}),
    cancel: ({token, appointmentId}, version) => request(managementPath(appointmentId), {method: 'DELETE', token, body: {version}}),
    timeFor: booking => {
      const clock=serverClocks.get(booking);
      return clock?clock.serverTime+(performance.now()-clock.receivedAt):Date.now();
    },
    newKey, normalizePhone, dateFormat, dates, clock, price
  };
})();
