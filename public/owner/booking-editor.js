'use strict';

function ownerQuoteConditions(campaign) {
  if (!campaign?.startsAt || !campaign.endsAt) return null;
  const start = new Date(campaign.startsAt), end = new Date(campaign.endsAt);
  if (!Number.isFinite(+start) || !Number.isFinite(+end)) return null;
  const dates = new Intl.DateTimeFormat('tr-TR', {
    timeZone:campaign.timeZone || 'Europe/Istanbul',dateStyle:'medium',timeStyle:'short'
  });
  const basis = campaign.basis === 'booking' ? 'Rezervasyon zamanı' : 'Randevu zamanı';
  const weekdays = ['Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi','Pazar'];
  const days = (campaign.weekdays || []).map(day=>weekdays[day-1]).filter(Boolean);
  const hours = campaign.startTime && campaign.endTime ? `${campaign.startTime}–${campaign.endTime}` : '';
  return {
    window:`${basis} · ${dates.format(start)} – ${dates.format(end)}`,
    recurring:[days.length===7 ? 'Her gün' : days.join(', '),hours].filter(Boolean).join(' · ')
  };
}

globalThis.ownerBookingPrice = {
  render(target, quote, {changed=false, previousPrice=quote?.previousPrice}={}) {
    target.replaceChildren();
    target.hidden = !quote;
    if (!quote) return;
    const make = (tag, text) => Object.assign(document.createElement(tag), {textContent:text});
    const amount = (price, priceMode='fixed') => bookingApi.price({price,priceMode,currency:quote.currency || 'TRY'});
    const facts = make('dl', '');
    const row = (label, value) => facts.append(make('dt', label), make('dd', value));
    if (quote.serviceName) row('Hizmet', quote.serviceName);
    if (Number(quote.durationMinutes)>0) row('Süre', quote.durationMinutes + ' dk');
    if (changed && previousPrice !== undefined) row('Önceki tutar', amount(previousPrice));
    if (quote.campaign && quote.basePrice != null) {
      row('Normal fiyat', amount(quote.basePrice));
      row('İndirim', '−' + amount(quote.discount));
    }
    row(changed ? 'Yeni tutar' : 'Randevu tutarı', amount(quote.price, quote.priceMode));
    const title = make('strong', changed ? 'Yeni fiyatı onaylayın' : (quote.campaign?.title || 'Hizmet fiyatı'));
    target.append(title, facts);
    const conditions = ownerQuoteConditions(quote.campaign);
    if (conditions) {
      const notice = make('div','');
      notice.className = 'booking-price-conditions';
      if (changed) notice.append(make('strong',quote.campaign.title));
      notice.append(make('p',conditions.window));
      if (conditions.recurring) notice.append(make('p',conditions.recurring));
      target.append(notice);
    }
    if (changed) target.dataset.changed = 'true';
    else delete target.dataset.changed;
  }
};

globalThis.editOwnerBooking = function editOwnerBooking(kind, row, {
  overview, api, openEditor, el, field, control, option,
  defaultBranchId, defaultDate, defaultStaffId, defaultOfferingId, defaultStartsAt, afterSave, refreshAgenda
}) {
  const creating = kind === 'create';
  const cancelling = kind === 'cancel';
  const branchRecord = id => overview.branches.find(branch => String(branch.id) === id);
  const zoneFor = id => branchRecord(id)?.timeZone || 'Europe/Istanbul';
  const panel = el('div', undefined, cancelling ? 'booking-editor booking-cancel' : 'booking-editor');
  const quotesEnabled = creating && (overview.campaignQuotesEnabled === true || overview.campaignsEnabled === true);
  let editor;
  let stale = false;

  function appointmentChanged(error) {
    return (error.status === 409 && (error.code === 'stale_version' || /randevu değişti|değişiklik süresi kapalı/i.test(error.message))) ||
      (error.status === 404 && /randevu bulunamadı/i.test(error.message));
  }

  function requireFreshAgenda() {
    stale = true;
    editor.setSaveDisabled(true);
    const refresh = el('button', 'Ajandayı yenile', 'button secondary');
    refresh.type = 'button';
    refresh.onclick = () => {
      panel.closest('dialog').close();
      refreshAgenda?.();
    };
    panel.append(refresh);
  }

  if (!creating) {
    const when = new Intl.DateTimeFormat('tr-TR', {
      timeZone: zoneFor(String(row.branchId)), dateStyle: 'long', timeStyle: 'short'
    }).format(new Date(row.startsAt));
    const summary = el('div', undefined, 'booking-editor-summary');
    const details = [row.serviceName, branchRecord(String(row.branchId))?.name,
      row.staff?.map(person => person.name).join(', ')].filter(Boolean);
    summary.append(el('strong', row.customerName || 'Müşteri'), el('p', details.join(' · ')), el('p', when));
    panel.append(summary);
  }

  if (cancelling) {
    panel.append(el('p', 'Bu randevuyu iptal etmek istediğinizi onaylayın.'));
    editor = openEditor('Randevuyu iptal et', [panel], async () => {
      try {
        return await api('owner/bookings', {method:'DELETE', body:{appointmentId:row.id, version:row.version}});
      } catch (error) {
        if (appointmentChanged(error)) requireFreshAgenda();
        throw error;
      }
    }, {label:'Randevuyu iptal et', danger:true, onSaved:result => afterSave?.(result, {kind})});
    panel.closest('dialog').querySelector('#cancel-editor')?.focus();
    return;
  }

  function select(name) {
    const node = el('select');
    node.name = name;
    node.required = true;
    return node;
  }
  function fillOptions(node, prompt, entries, selected = '') {
    node.replaceChildren(option('', prompt), ...entries.map(entry => option(String(entry.id), entry.name)));
    node.value = entries.some(entry => String(entry.id) === selected) ? selected : '';
    node.disabled = !entries.length;
  }
  const branch = select('branchId');
  const service = select('offeringId');
  const staff = select('staffId');
  const start = select('startsAt');
  const day = control('date', '', 'date');
  day.required = true;
  const customer = control('name');
  customer.required = true;
  customer.maxLength = 160;
  customer.autocomplete = 'off';
  customer.placeholder = 'Ad ve soyad';
  customer.oninput = () => customer.setCustomValidity(customer.value && !customer.value.trim() ? 'Müşteri adını girin.' : '');
  const phone = control('phone', '', 'tel');
  phone.required = true;
  phone.autocomplete = 'off';
  let customerPhone;

  const grid = el('div', undefined, 'booking-editor-grid booking-editor-settings');
  const slotStatus = el('p', undefined, 'notice booking-slot-status');
  slotStatus.setAttribute('role', 'status');
  slotStatus.id = 'booking-slot-status';
  start.setAttribute('aria-describedby', slotStatus.id);
  const retry = el('button', 'Saatleri yeniden yükle', 'button secondary');
  retry.type = 'button';
  retry.hidden = true;
  retry.onclick = () => {
    day.focus();
    loadSlots();
  };
  const scheduling = el('div', undefined, 'booking-editor-scheduling');
  const priceStatus = el('div', undefined, 'booking-price-status');
  priceStatus.setAttribute('role', 'status');
  priceStatus.setAttribute('aria-atomic', 'true');
  priceStatus.hidden = true;
  const priceRetry = el('button', 'Fiyatı yeniden yükle', 'button secondary');
  priceRetry.type = 'button';
  priceRetry.hidden = true;
  if (creating) {
    for (const label of [field('Şube', branch), field('Hizmet', service)]) {
      label.classList.add('booking-editor-wide-field');
      grid.append(label);
    }
  }
  grid.append(field('Personel', staff), field('Randevu tarihi', day));
  scheduling.append(field('Müsait saat', start), slotStatus, retry, priceStatus, priceRetry);
  panel.append(grid, scheduling);
  if (creating) {
    const contact = el('div', undefined, 'booking-editor-grid');
    contact.append(field('Müşteri adı', customer), field('Telefon', phone));
    customerPhone = halletPhone.mount(phone);
    panel.append(contact);
  }

  const serviceOffers = overview.services.flatMap(service => service.offers.map(offer => ({
    ...offer, name:service.name, active:service.active && offer.active
  })));
  const activeBranches = overview.branches.filter(branch => branch.active);
  if (creating) {
    fillOptions(branch, activeBranches.length ? 'Şube seçin' : 'Aktif şube bulunamadı', activeBranches,
      String(defaultBranchId || (activeBranches.length === 1 ? activeBranches[0].id : '')));
  }

  const selectedBranch = () => creating ? branch.value : String(row.branchId);
  const selectedOffer = () => creating ? service.value : String(row.offeringId);
  const today = () => bookingApi.dates(zoneFor(selectedBranch()), 0)[0];
  const previousStaff = String(row?.staff?.[0]?.id ?? '');
  const branchDay = date => new Intl.DateTimeFormat('sv-SE', {
    timeZone:zoneFor(selectedBranch()), year:'numeric', month:'2-digit', day:'2-digit'
  }).format(new Date(date));
  const preferredInstant = creating ? Date.parse(defaultStartsAt) : NaN;
  let requestedStart = Number.isFinite(preferredInstant) ? preferredInstant : null;
  const initialDate = creating ? (defaultDate || (requestedStart !== null ? branchDay(requestedStart) : '')) : branchDay(row.startsAt);
  day.min = today();
  day.value = initialDate || day.min;
  if (day.value < day.min) day.value = day.min;

  function updateOfferChoices(selected) {
    fillOptions(service, branch.value ? 'Hizmet seçin' : 'Önce şube seçin',
      serviceOffers.filter(offer => offer.active && String(offer.branchId) === branch.value), selected);
  }
  function updateStaffChoices(selected) {
    const offer = serviceOffers.find(item => String(item.id) === selectedOffer());
    const eligible = new Set(offer?.staffIds.map(String));
    const personnel = overview.staff.filter(person => person.active && eligible.has(String(person.id)) &&
      person.branchIds.some(id => String(id) === selectedBranch()));
    fillOptions(staff, offer ? 'Personel seçin' : 'Önce hizmet seçin', personnel, selected);
  }
  function syncSave() {
    editor.setSaveDisabled(stale || !start.value || (quotesEnabled && !priceReady));
  }

  const defaultLabel = creating ? 'Randevu oluştur' : 'Yeni saati kaydet';
  let slotRequest, priceRequest, priceQuote;
  let priceReady = !quotesEnabled;

  function resetQuote() {
    priceRequest?.abort();
    priceQuote = null;
    priceReady = !quotesEnabled;
    priceRetry.hidden = true;
    ownerBookingPrice.render(priceStatus, null);
    editor.setLabel?.(defaultLabel);
  }

  async function loadQuote() {
    const restoreRetryFocus = document.activeElement === priceRetry;
    resetQuote();
    if (restoreRetryFocus) start.focus();
    syncSave();
    const startsAt = start.value;
    if (!quotesEnabled || !startsAt) return;
    const request = new AbortController();
    priceRequest = request;
    priceStatus.hidden = false;
    priceStatus.textContent = 'Güncel fiyat yükleniyor…';
    const query = new URLSearchParams({branchId:selectedBranch(),offeringId:selectedOffer(),startsAt});
    const current = () => priceRequest === request && !request.signal.aborted && panel.closest('dialog')?.open;
    try {
      const {priceQuote:quote} = await api('owner/booking-quote?' + query, {signal:request.signal});
      if (!current()) return;
      priceQuote = quote;
      priceReady = true;
      ownerBookingPrice.render(priceStatus, quote);
      syncSave();
    } catch (error) {
      if (!current()) return;
      priceStatus.textContent = error.message || 'Güncel fiyat yüklenemedi.';
      priceRetry.hidden = false;
    }
  }

  priceRetry.onclick = loadQuote;

  async function loadSlots() {
    slotRequest?.abort();
    resetQuote();
    retry.hidden = true;
    const staffId = staff.value, date = day.value;
    const branchId = selectedBranch(), offeringId = selectedOffer();
    const ready = branchId && offeringId && staffId && date && day.validity.valid;
    fillOptions(start, ready ? 'Saatler yükleniyor…' : 'Saat seçin', []);
    syncSave();
    if (!ready || stale) {
      slotStatus.textContent = requestedStart !== null ? 'Ajandadaki seçim artık kullanılamıyor. Şube, hizmet, personel ve tarihi kontrol edin.' :
        !branchId && branch.disabled ? 'Randevu için aktif bir şube gerekli.' :
        branchId && creating && service.disabled ? 'Bu şubede aktif hizmet bulunamadı.' :
        offeringId && staff.disabled ? 'Bu hizmeti verebilecek aktif personel bulunamadı.' :
        'Müsait saatleri görmek için personel ve tarih seçin.';
      requestedStart = null;
      return;
    }
    const request = new AbortController();
    slotRequest = request;
    slotStatus.textContent = 'Müsait saatler yükleniyor…';
    const query = new URLSearchParams(creating ? {branchId, offeringId, staffId, date} : {appointmentId:row.id, staffId, date});
    const current = () => !request.signal.aborted && panel.closest('dialog')?.open;
    try {
      const {timeZone, slots} = await api('owner/booking-slots?' + query, {signal:request.signal});
      if (!current()) return;
      const options = slots.filter(slot => creating || staffId !== previousStaff || Date.parse(slot.startsAt) !== Date.parse(row.startsAt))
        .map(slot => ({id:slot.startsAt, name:bookingApi.clock(slot.startsAt,timeZone)}));
      const names = options.map(item => item.name);
      const offsetClock = new Intl.DateTimeFormat('tr-TR', {
        timeZone, hour:'2-digit', minute:'2-digit', hourCycle:'h23', timeZoneName:'shortOffset'
      });
      for (const item of options) {
        if (names.indexOf(item.name) !== names.lastIndexOf(item.name)) item.name = offsetClock.format(new Date(item.id));
      }
      const preselected = requestedStart === null ? '' : options.find(item => Date.parse(item.id) === requestedStart)?.id || '';
      const missedStart = requestedStart !== null && !preselected;
      requestedStart = null;
      fillOptions(start, options.length ? 'Saat seçin' : 'Müsait saat yok', options, preselected);
      syncSave();
      if (preselected) void loadQuote();
      if (missedStart) {
        slotStatus.textContent = 'Ajandada seçilen saat artık müsait değil. ' +
          (options.length ? 'Başka bir saat seçin.' : 'Başka bir tarih seçin.');
      } else {
        slotStatus.textContent = options.length ? `${options.length} müsait saat.` : 'Bu tarihte müsait saat bulunamadı. Başka bir tarih seçin.';
      }
    } catch (error) {
      if (!current()) return;
      fillOptions(start, 'Saatler yüklenemedi', []);
      slotStatus.textContent = error.status >= 400 && error.status < 500 ? error.message : 'Müsait saatler yüklenemedi. Yeniden deneyin.';
      if (!creating && appointmentChanged(error)) requireFreshAgenda();
      else retry.hidden = false;
    }
  }

  const requestKeys = new Map();
  let savedContext;
  async function save() {
    const startsAt = start.value, staffId = staff.value;
    if (stale || !startsAt) throw new Error('Müsait bir saat seçin.');
    savedContext = {kind, branchId:selectedBranch(), date:day.value};
    try {
      const priceRevision = priceQuote?.revision;
      if (!creating) {
        const body = {appointmentId:row.id, version:row.version, startsAt, staffId};
        if (priceRevision) body.priceRevision = priceRevision;
        return await api('owner/bookings', {method:'PATCH', body});
      }
      const name = customer.value.trim(), normalized = customerPhone.value();
      if (!name || !normalized) throw new Error('Müşteri adı ve geçerli bir telefon numarası girin.');
      const body = {branchId:selectedBranch(), offeringId:selectedOffer(), staffId, startsAt, customer:{name, phone:normalized}};
      const payload = JSON.stringify(body);
      if (!requestKeys.has(payload)) requestKeys.set(payload, bookingApi.newKey());
      if (priceRevision) body.priceRevision = priceRevision;
      return await api('owner/bookings', {method:'POST', body, key:requestKeys.get(payload)});
    } catch (error) {
      if (error.status === 409 && error.code === 'PRICE_CHANGED' && error.priceQuote?.revision) {
        const previousPrice = error.priceQuote.previousPrice ?? priceQuote?.price ?? row?.price;
        priceQuote = error.priceQuote;
        priceReady = true;
        ownerBookingPrice.render(priceStatus, priceQuote, {changed:true,previousPrice});
        editor.setLabel?.(creating ? 'Yeni fiyatla randevu oluştur' : 'Yeni fiyatla randevuyu taşı');
        syncSave();
        throw error;
      }
      const slotConflict = error.status === 409 && (error.code === 'slot_unavailable' || /saat artık müsait değil/i.test(error.message));
      if (slotConflict) {
        loadSlots();
      } else if (!creating && appointmentChanged(error)) {
        requireFreshAgenda();
      }
      throw error;
    }
  }

  function changeSchedule() {
    requestedStart = null;
    loadSlots();
  }

  branch.onchange = () => {
    const previousMin = day.min;
    day.min = today();
    if (day.value === previousMin || (day.value && day.value < day.min)) day.value = day.min;
    updateOfferChoices();
    updateStaffChoices();
    changeSchedule();
  };
  service.onchange = () => {
    updateStaffChoices();
    changeSchedule();
  };
  day.oninput = staff.onchange = changeSchedule;
  start.onchange = loadQuote;
  if (creating) updateOfferChoices(String(defaultOfferingId ?? ''));
  updateStaffChoices(creating ? String(defaultStaffId ?? '') : previousStaff);
  const title = creating ? 'Yeni randevu' : 'Randevuyu taşı';
  editor = openEditor(title, [panel], save, {label:defaultLabel, disabled:true, onSaved:result => afterSave?.(result, savedContext)});
  if (creating) {
    if (requestedStart !== null && staff.value) customer.focus();
    else (branch.value && !service.disabled ? service : branch).focus();
  } else (staff.value || staff.disabled ? day : staff).focus();
  loadSlots();
};
