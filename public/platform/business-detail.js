(() => {
  'use strict';

  const weekdays = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
  const periods = {monthly:'Aylık', yearly:'Yıllık'};
  const termLabels = {active:'Aktif', scheduled:'Planlandı', ended:'Sona erdi'};
  const bookingLabels = {pending:'Bekliyor', confirmed:'Onaylı', cancelled:'İptal edildi', completed:'Tamamlandı', no_show:'Gelmedi'};
  const actionLabels = {
    profile:'İşletme profili kaydedildi',
    status:'İşletme durumu değiştirildi',
    branch:'Şube bilgileri kaydedildi',
    hours:'Çalışma saatleri kaydedildi',
    policy:'Randevu ayarları kaydedildi',
    staff:'Ekip kaydı kaydedildi',
    services:'Hizmet kaydı kaydedildi',
    subscription:'Abonelik dönemi kaydedildi'
  };
  const sections = [
    ['#genel', 'Genel bakış', 'grid'],
    ['#subeler', 'Şubeler', 'business'],
    ['#randevular', 'Randevular', 'calendar'],
    ['#ekip', 'Ekip', 'users'],
    ['#hizmetler', 'Hizmetler', 'box'],
    ['#abonelik', 'Abonelik', 'card'],
    ['#gecmis', 'İşlem geçmişi', 'history']
  ];
  const sectionPermissions = {'#randevular':'randevu-trafigi', '#abonelik':'abonelikler'};
  const hasPermission = (key, mode) => globalThis.halletPlatformCan?.(key, mode) !== false;
  const canEdit = segment => hasPermission('isletmeler', 'write') &&
    (segment !== 'subscription' || hasPermission('abonelikler', 'write')) &&
    (segment !== 'policy' || hasPermission('randevu-trafigi', 'read'));
  const longDate = new Intl.DateTimeFormat('tr-TR', {dateStyle:'long', timeZone:'UTC'});
  const numbers = new Intl.NumberFormat('tr-TR');
  const currency = new Intl.NumberFormat('tr-TR', {style:'currency', currency:'TRY'});

  function node(tag, value, className) {
    const element = document.createElement(tag);
    if (value !== undefined && value !== null) element.textContent = value;
    if (className) element.className = className;
    return element;
  }

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('viewBox', '0 0 24 24');
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', '#icon-' + name);
    svg.append(use);
    return svg;
  }

  function button(label, primary = false, type = 'button') {
    const control = node('button', label, primary ? 'button primary' : 'button');
    control.type = type;
    return control;
  }

  function badge(label, tone = 'neutral') {
    const item = node('span', label, 'detail-badge');
    item.dataset.tone = tone;
    return item;
  }

  function statusBadge(active) {
    return badge(active ? 'Aktif' : 'Pasif', active ? 'active' : 'neutral');
  }

  function input(name, value, attributes = {}) {
    const control = node('input');
    control.name = name;
    Object.assign(control, attributes);
    control.value = value ?? '';
    return control;
  }

  function select(name, value, choices) {
    const control = node('select');
    control.name = name;
    for (const [key, label] of choices) {
      const option = node('option', label);
      option.value = key;
      control.append(option);
    }
    control.value = value ?? '';
    return control;
  }

  function field(label, control) {
    const container = node('label', undefined, 'detail-field');
    container.append(node('span', label), control);
    return container;
  }

  function checkbox(name, label, checked, value = 'yes') {
    const container = node('label', undefined, 'detail-check');
    container.append(input(name, value, {type:'checkbox', checked}), node('span', label));
    return container;
  }

  function group(label, className = 'detail-choices') {
    const container = node('fieldset', undefined, className);
    container.append(node('legend', label));
    return container;
  }

  function compactDate(value, timeZone = 'Europe/Istanbul', withTime = false) {
    if (!value) return node('span', '—');
    const parsed = new Date(withTime ? value : value + 'T00:00:00Z');
    if (Number.isNaN(parsed.getTime())) return node('span', '—');
    let formatter = longDate;
    if (withTime) {
      const options = {dateStyle:'medium', timeStyle:'short', timeZone};
      try {
        formatter = new Intl.DateTimeFormat('tr-TR', options);
      } catch {
        formatter = new Intl.DateTimeFormat('tr-TR', {...options, timeZone:'UTC'});
      }
    }
    const time = node('time', formatter.format(parsed));
    time.dateTime = value;
    return time;
  }

  function info(entries) {
    const list = node('dl', undefined, 'detail-info');
    for (const [label, value] of entries) {
      const item = node('div');
      const description = node('dd');
      description.append(value || (value === 0 ? '0' : '—'));
      item.append(node('dt', label), description);
      list.append(item);
    }
    return list;
  }

  function textList(items, renderItem, empty) {
    if (!items.length) return node('p', empty, 'detail-empty muted');
    const list = node('ul', undefined, 'detail-list');
    for (const item of items) {
      const row = node('li', undefined, 'detail-list-item');
      row.append(...renderItem(item));
      list.append(row);
    }
    return list;
  }

  function heading(title, intro) {
    const header = node('header', undefined, 'detail-card-heading');
    header.append(node('h2', title));
    if (intro) header.append(node('p', intro, 'muted'));
    return header;
  }

  function card(title, intro, ...children) {
    const section = node('section', undefined, 'detail-card');
    section.append(heading(title, intro), ...children);
    return section;
  }

  function disclosure(key, label, summary, ...children) {
    const details = node('details', undefined, 'detail-disclosure');
    details.dataset.detailKey = key;
    const trigger = node('summary');
    trigger.append(node('span', label), ...(summary ? [summary] : []), icon('chevron'));
    const content = node('div', undefined, 'detail-disclosure-body');
    content.append(...children);
    details.append(trigger, content);
    return details;
  }

  function timeText(minutes) {
    const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
    const rest = String(minutes % 60).padStart(2, '0');
    return hours + ':' + rest;
  }

  function parseTime(value) {
    if (!/^(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00)$/.test(value)) {
      throw new Error('Saatleri 09:00 biçiminde girin. Gün sonu için 24:00 kullanabilirsiniz.');
    }
    const [hours, minutes] = value.split(':').map(Number);
    return hours * 60 + minutes;
  }

  function optional(value) {
    return value.trim() || null;
  }

  function todayInZone(timeZone) {
    const options = {year:'numeric', month:'2-digit', day:'2-digit'};
    let formatter;
    try {
      formatter = new Intl.DateTimeFormat('en-CA', {...options, timeZone});
    } catch {
      formatter = new Intl.DateTimeFormat('en-CA', {...options, timeZone:'UTC'});
    }
    const parts = Object.fromEntries(formatter.formatToParts(new Date()).map(({type, value}) => [type, value]));
    return parts.year + '-' + parts.month + '-' + parts.day;
  }

  function create({request, onExpired, onChanged}) {
    const element = id => document.getElementById('business-detail-' + id);
    const title = element('title');
    const crumb = element('crumb');
    const mark = element('mark');
    const meta = element('meta');
    const heroBadge = element('badge');
    const nav = element('nav');
    const announcement = element('announcement');
    const feedback = element('feedback');
    const content = element('content');
    const sectionLinks = new Map(sections.map(([hash, text, symbol]) => {
      const link = node('a');
      link.href = hash;
      link.append(icon(symbol), node('span', text));
      return [hash, link];
    }));
    nav.replaceChildren(...sectionLinks.values());

    let session;
    let detail;
    let visibleSection;
    let editorsLocked = false;
    const drafts = new Map();
    const openSections = new Map();

    function keepDraft(control) {
      const form = control.closest('.detail-form');
      if (form) drafts.set(form.dataset.detailKey, form);
    }
    content.addEventListener('input', event => keepDraft(event.target));
    content.addEventListener('change', event => keepDraft(event.target));

    function activeSection() {
      return sectionLinks.has(location.hash) && canOpenSection(location.hash) ? location.hash : '#genel';
    }

    function canOpenSection(hash) {
      const key = sectionPermissions[hash];
      return !key || hasPermission(key, 'read');
    }

    function announce(message) {
      announcement.textContent = message;
    }

    function showFeedback(message, {error = false, retry} = {}) {
      feedback.replaceChildren();
      feedback.hidden = !message;
      feedback.classList.toggle('detail-feedback-error', error);
      if (!message) return;
      const text = node('p', message);
      text.setAttribute('role', error ? 'alert' : 'status');
      feedback.append(text);
      if (retry) {
        const control = button('Tekrar dene');
        control.addEventListener('click', retry);
        feedback.append(control);
      }
    }

    function renderHero() {
      const name = detail?.profile.name || 'İşletme detayı';
      if (session) document.title = name + ' | Hallet Yönetim';
      title.textContent = name;
      crumb.textContent = name;
      mark.replaceChildren(icon('business'));
      const image = detail?.profile.image;
      if (typeof image === 'string' && image.startsWith('/') && !/^\/[\/\\]/.test(image)) {
        const logo = node('img');
        logo.alt = '';
        logo.width = 66;
        logo.height = 66;
        logo.addEventListener('error', () => logo.remove(), {once:true});
        logo.src = image;
        mark.append(logo);
      }
      const branchCount = detail?.branches.length;
      meta.textContent = detail ? detail.slug + ' · ' + numbers.format(branchCount) + ' şube' : '';
      meta.hidden = !detail;
      heroBadge.replaceChildren(...(detail ? [statusBadge(detail.active)] : []));
      heroBadge.hidden = !detail;
      nav.hidden = !detail;
    }

    function renderLoading() {
      document.title = 'İşletme detayı | Hallet Yönetim';
      content.setAttribute('aria-busy', 'true');
      announce('İşletme bilgileri yükleniyor.');
      const placeholders = node('div', undefined, 'detail-skeletons loading-sheen');
      placeholders.setAttribute('aria-hidden', 'true');
      for (let index = 0; index < 2; index += 1) {
        const placeholder = node('div', undefined, 'detail-skeleton detail-card');
        placeholder.append(node('span'), node('span'), node('span'));
        placeholders.append(placeholder);
      }
      content.replaceChildren(placeholders);
    }

    function clear() {
      session?.controller.abort();
      session = undefined;
      detail = undefined;
      visibleSection = undefined;
      editorsLocked = false;
      drafts.clear();
      openSections.clear();
      announce('');
      showFeedback('');
      renderHero();
      content.removeAttribute('aria-busy');
      content.replaceChildren();
    }

    function current(target) {
      return session === target && !target.controller.signal.aborted;
    }

    function route(target) {
      return '/businesses/' + encodeURIComponent(target.id);
    }

    function lockEditors(locked) {
      editorsLocked = locked;
      for (const fields of content.querySelectorAll('.detail-form-controls')) fields.disabled = locked || !canEdit(fields.dataset.segment);
      const statusToggle = content.querySelector('#detail-status-action');
      if (statusToggle) statusToggle.disabled = locked;
    }

    async function load(target, refresh = false) {
      if (refresh) showFeedback('');
      else renderLoading();
      try {
        const result = await request(route(target), {signal:target.controller.signal});
        if (!current(target)) return false;
        detail = result;
        renderHero();
        syncSection(true);
        if (!refresh) announce('İşletme bilgileri yüklendi.');
        return true;
      } catch (error) {
        if (!current(target)) return false;
        if (error.status === 401) {
          onExpired?.(error);
          return false;
        }
        announce('');
        if (refresh) {
          lockEditors(true);
          showFeedback('Güncel işletme bilgileri alınamadı.', {error:true, retry:async () => {
            if (target.refreshing) return;
            target.refreshing = true;
            try {
              if (await load(target, true)) {
                lockEditors(false);
                showFeedback('İşletme bilgileri güncellendi.');
              }
            } finally {
              target.refreshing = false;
            }
          }});
        } else {
          content.replaceChildren();
          showFeedback(error.status === 404 ? 'İşletme bulunamadı.' : 'İşletme bilgileri yüklenemedi.', {
            error:true,
            retry:error.status === 404 ? undefined : () => {
              if (target.loading) return;
              showFeedback('');
              title.focus();
              startLoad(target);
            }
          });
        }
        return false;
      } finally {
        if (current(target)) content.removeAttribute('aria-busy');
      }
    }

    function startLoad(target) {
      target.loading = load(target).finally(() => { target.loading = undefined; });
      return target.loading;
    }

    function open(id) {
      if (session?.id === id) return session.loading;
      clear();
      session = {id, controller:new AbortController()};
      return startLoad(session);
    }

    function saveForm(segment, key, children, formatPayload, options = {}) {
      const writable = canEdit(segment);
      const form = node(writable ? 'form' : 'div', undefined, 'detail-form');
      form.dataset.detailKey = key;
      const controls = node('fieldset', undefined, 'detail-form-controls');
      controls.dataset.segment = segment;
      controls.disabled = editorsLocked || !writable;
      if (!writable) {
        controls.append(...children);
        form.append(controls);
        return form;
      }
      const actions = node('div', undefined, 'detail-actions');
      const submit = button(options.label || 'Değişiklikleri kaydet', !options.danger, 'submit');
      if (options.danger) submit.classList.add('detail-danger');
      actions.append(submit);
      if (options.cancel) actions.append(options.cancel);
      const errorText = node('p', undefined, 'error-text');
      errorText.setAttribute('role', 'alert');
      errorText.hidden = true;
      controls.append(...children, actions);
      form.append(controls, errorText);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (editorsLocked || !session || !canEdit(segment)) return;
        const target = session;
        errorText.hidden = true;
        showFeedback('');
        let payload;
        try {
          payload = formatPayload(new FormData(form), form);
        } catch (error) {
          errorText.textContent = error.message;
          errorText.hidden = false;
          return;
        }
        const hadFocus = form.contains(document.activeElement);
        const editingSection = visibleSection;
        lockEditors(true);
        announce('Değişiklikler kaydediliyor.');
        try {
          await request(route(target) + '/' + segment, {method:'PUT', body:payload, signal:target.controller.signal});
          if (!current(target)) return;
          drafts.delete(key);
          onChanged?.();
          if (await load(target, true)) {
            lockEditors(false);
            announce('');
            showFeedback(options.success || 'Değişiklikler kaydedildi.');
            if (hadFocus && visibleSection === editingSection && document.activeElement === document.body) {
              const selector = '[data-detail-key="' + key + '"] button[type="submit"]:not([disabled])';
              const nextFocus = options.focus ? content.querySelector(options.focus) : content.querySelector(selector);
              (nextFocus || content.querySelector('h2'))?.focus();
            }
          }
        } catch (error) {
          if (!current(target)) return;
          if (error.status === 401) {
            onExpired?.(error);
            return;
          }
          lockEditors(false);
          announce('');
          const message = error.publicMessage || 'Değişiklikler kaydedilemedi.';
          if (error.status === 409 && segment === 'status') {
            lockEditors(true);
            if (await load(target, true)) {
              lockEditors(false);
              showFeedback('İşletme durumu başka bir işlemle değişti. Güncel durumu kontrol edin.', {error:true});
              if (visibleSection === editingSection) content.querySelector('#detail-status-action')?.focus();
            }
          } else if (form.isConnected) {
            errorText.textContent = message;
            errorText.hidden = false;
            if (hadFocus && document.activeElement === document.body) submit.focus();
          } else {
            showFeedback(message, {error:true});
          }
        }
      });
      return form;
    }

    function renderProfile() {
      const {profile, owners, active, branches, staff, services} = detail;
      const name = field('İşletme adı', input('name', profile.name, {
        required:true, maxLength:160, autocomplete:'organization', placeholder:'İşletme adını girin'
      }));
      const phoneInput = input('phone', '', {type:'tel'});
      const phone = field('Telefon', phoneInput);
      const phoneNumber = globalThis.halletPhone.mount(phoneInput);
      phoneNumber.set(profile.phone, {stored:true});
      const addressInput = node('textarea');
      addressInput.name = 'address';
      addressInput.value = profile.address ?? '';
      addressInput.maxLength = 500;
      addressInput.autocomplete = 'street-address';
      addressInput.placeholder = 'Mahalle, sokak, kapı numarası';
      const columns = node('div', undefined, 'detail-field-grid');
      columns.append(name, phone);
      const profileForm = saveForm('profile', 'profile', [columns, field('Adres', addressInput)], fields => ({
        name:fields.get('name').trim(),
        phone:phoneNumber.value() || null,
        address:optional(fields.get('address'))
      }));

      const ownersList = textList(owners, owner => {
        const identity = node('div');
        const role = owner.role === 'admin' ? 'İşletme yöneticisi' : 'İşletme sahibi';
        identity.append(node('strong', owner.name || role));
        if (owner.name) identity.append(node('p', role, 'muted'));
        if (owner.email) {
          const link = node('a', owner.email);
          link.href = 'mailto:' + encodeURIComponent(owner.email).replace('%40', '@');
          identity.append(link);
        }
        return [identity, statusBadge(owner.active)];
      }, 'İşletme sahibi veya yönetici kaydı bulunamadı.');
      const state = card('İşletme durumu', null, statusBadge(active));
      if (canEdit('status')) appendStatusActions(state, active);
      const sidebar = node('div', undefined, 'detail-rail');
      sidebar.append(state, card('Sahip ve yöneticiler', null, ownersList));

      const stats = node('div', undefined, 'detail-stats');
      for (const [label, value, hash, symbol] of [
        ['Şube', branches.length, '#subeler', 'business'],
        ['Ekip üyesi', staff.length, '#ekip', 'users'],
        ['Hizmet', services.length, '#hizmetler', 'box']
      ]) {
        const link = node('a', undefined, 'detail-stat');
        link.href = hash;
        const copy = node('span');
        copy.append(node('strong', numbers.format(value)), node('span', label));
        link.append(icon(symbol), copy, icon('arrow'));
        stats.append(link);
      }
      const layout = node('div', undefined, 'detail-overview');
      layout.append(card('İşletme profili', null, profileForm), sidebar);
      return [stats, layout];
    }

    function appendStatusActions(state, active) {
      const toggle = button(active ? 'Pasife al' : 'Aktifleştir');
      toggle.id = 'detail-status-action';
      toggle.disabled = editorsLocked;
      const cancel = button('Vazgeç');
      const impact = node('p', active
        ? 'Yeni randevu alımı ve ekibin bu işletmeye erişimi durur. Mevcut randevular korunur ve bu randevuların bildirimleri gönderilmeye devam eder.'
        : 'Müşteriler yeniden randevu alabilir ve ekip bu işletmeye tekrar erişebilir.');
      impact.id = 'detail-status-impact';
      const stateForm = saveForm('status', 'status', [impact], () => ({active:!active, expectedActive:active}), {
        label:active ? 'Pasife almayı onayla' : 'Aktifleştirmeyi onayla',
        danger:active,
        cancel,
        focus:'#detail-status-action',
        success:'İşletme durumu güncellendi.'
      });
      stateForm.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-controls', 'detail-status-confirmation');
      stateForm.id = 'detail-status-confirmation';
      const confirmButton = stateForm.querySelector('button[type="submit"]');
      confirmButton.setAttribute('aria-describedby', impact.id);
      function confirm(asking) {
        toggle.setAttribute('aria-expanded', String(asking));
        toggle.hidden = asking;
        stateForm.hidden = !asking;
        if (asking) confirmButton.focus();
        else toggle.focus();
      }
      toggle.addEventListener('click', () => confirm(true));
      cancel.addEventListener('click', () => confirm(false));
      stateForm.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !editorsLocked) confirm(false);
      });
      const statusActions = node('div', undefined, 'detail-state-actions');
      statusActions.append(toggle, stateForm);
      state.append(statusActions);
    }

    function hoursEditor(branch) {
      if (!canEdit('hours')) {
        return info(weekdays.map((day, weekday) => {
          const slots = branch.hours.filter(interval => interval.weekday === weekday)
            .map(({startMinute,endMinute}) => timeText(startMinute) + ' – ' + timeText(endMinute));
          return [day, slots.join(', ') || 'Kapalı'];
        }));
      }
      function rowFor(weekday, startMinute, endMinute, addButton) {
        const row = node('div', undefined, 'detail-interval');
        row.dataset.weekday = weekday;
        const start = input('start', timeText(startMinute), {required:true, maxLength:5, placeholder:'09:00'});
        const end = input('end', timeText(endMinute), {required:true, maxLength:5, placeholder:'18:00'});
        const remove = button('Kaldır');
        remove.setAttribute('aria-label', weekdays[weekday] + ' çalışma aralığını kaldır');
        remove.addEventListener('click', () => {
          row.remove();
          if (!addButton.previousElementSibling.childElementCount) addButton.previousElementSibling.hidden = true;
          keepDraft(addButton);
          addButton.focus();
        });
        row.append(field('Başlangıç', start), field('Bitiş', end), remove);
        return row;
      }
      const week = node('div', undefined, 'detail-week');
      for (const [weekday, label] of weekdays.entries()) {
        const day = group(label, 'detail-day');
        const intervals = node('div', undefined, 'detail-intervals');
        const add = button('Aralık ekle');
        add.setAttribute('aria-label', label + ' için çalışma aralığı ekle');
        const saved = branch.hours.filter(interval => interval.weekday === weekday);
        for (const interval of saved) intervals.append(rowFor(weekday, interval.startMinute, interval.endMinute, add));
        intervals.hidden = !saved.length;
        add.addEventListener('click', () => {
          intervals.hidden = false;
          const row = rowFor(weekday, 540, 1080, add);
          intervals.append(row);
          keepDraft(add);
          row.querySelector('input').focus();
        });
        day.append(intervals, add);
        week.append(day);
      }
      return saveForm('hours', 'hours-' + branch.id, [
        node('p', 'Saatleri SS:DD biçiminde girin. Aralık eklenmeyen günler kapalı kalır.', 'muted'),
        week
      ], (_, form) => {
        const hours = [...form.querySelectorAll('.detail-interval')].map(row => {
          const startMinute = parseTime(row.querySelector('[name="start"]').value);
          const endMinute = parseTime(row.querySelector('[name="end"]').value);
          if (startMinute >= endMinute) throw new Error('Bitiş saati başlangıç saatinden sonra olmalı.');
          return {weekday:Number(row.dataset.weekday), startMinute, endMinute};
        });
        return {branchId:branch.id, hours};
      }, {label:'Saatleri kaydet'});
    }

    function renderBranches() {
      const branches = detail.branches.map(branch => {
        const about = info([
          ['Şube kodu', branch.slug],
          ['Saat dilimi', branch.timeZone || detail.timeZone],
          ['Randevu aralığı', Number.isFinite(branch.slotStepMinutes) ? branch.slotStepMinutes + ' dk.' : null]
        ]);
        const branchForm = saveForm('branch', 'branch-' + branch.id, [
          field('Şube adı', input('name', branch.name, {required:true, maxLength:160, placeholder:'Örn. Merkez'})),
          field('Adres', input('address', branch.address, {maxLength:500, placeholder:'Mahalle, sokak, kapı numarası'}))
        ], fields => ({branchId:branch.id, name:fields.get('name').trim(), address:optional(fields.get('address'))}));
        const hours = disclosure('weekly-' + branch.id, 'Haftalık çalışma saatleri', null, hoursEditor(branch));
        return disclosure('branch-' + branch.id, branch.name, statusBadge(branch.active), about, branchForm, hours);
      });
      return [card('Şubeler', null, ...(branches.length ? branches : [node('p', 'Kayıtlı şube yok.', 'detail-empty muted')]))];
    }

    function policyField(label, key, value) {
      const enabled = checkbox(key + '-enabled', 'Müşteriler ' + label.toLocaleLowerCase('tr-TR') + ' yapabilir', value !== null);
      const minutes = input(key, value ?? 0, {type:'number', min:'0', max:'4294967295', step:'1', required:true, disabled:value === null});
      const checkboxControl = enabled.querySelector('input');
      checkboxControl.addEventListener('change', () => { minutes.disabled = !checkboxControl.checked; });
      const block = group(label, 'detail-policy');
      block.append(enabled, field('Son işlem süresi (dakika)', minutes));
      return block;
    }

    function renderBookings() {
      const policy = detail.policy;
      const columns = node('div', undefined, 'detail-field-grid');
      columns.append(
        policyField('İptal', 'cancelNoticeMinutes', policy.cancelNoticeMinutes),
        policyField('Değişiklik', 'changeNoticeMinutes', policy.changeNoticeMinutes)
      );
      const settings = saveForm('policy', 'policy', [
        ...(policy.usesBranchOverrides ? [node('p', 'Kaydedildiğinde bu kurallar tüm şubelerde geçerli olur ve mevcut şube kurallarının yerini alır.', 'detail-note')] : []),
        columns,
        node('p', '0 dakika seçildiğinde, müşteriler randevu başlayana kadar işlem yapabilir.', 'muted')
      ], fields => ({
        cancelNoticeMinutes:fields.has('cancelNoticeMinutes') ? Number(fields.get('cancelNoticeMinutes')) : null,
        changeNoticeMinutes:fields.has('changeNoticeMinutes') ? Number(fields.get('changeNoticeMinutes')) : null
      }));
      const list = textList(detail.activity, entry => {
        const copy = node('div');
        const names = Array.isArray(entry.services)
          ? entry.services.map(service => typeof service === 'string' ? service : service.name).filter(Boolean).join(', ')
          : entry.services;
        copy.append(node('strong', names || 'Randevu'));
        const note = node('p', undefined, 'muted');
        if (entry.branchName) note.append(entry.branchName + ' · ');
        note.append(compactDate(entry.startsAt, entry.timeZone || detail.timeZone, true));
        copy.append(note);
        return [copy, badge(bookingLabels[entry.status] || entry.status || 'Bilinmiyor',
          ['confirmed', 'completed'].includes(entry.status) ? 'active' : 'neutral')];
      }, 'Yaklaşan randevu yok.');
      return [card('Yaklaşan randevular', null, list), card('Randevu ayarları', null, settings)];
    }

    function renderStaff() {
      function memberEditor(member) {
        const key = 'staff-' + (member?.id || 'new');
        const branches = group('Görevli olduğu şubeler');
        if (!detail.branches.length) branches.append(node('p', 'Atanabilecek şube yok.', 'muted'));
        for (const branch of detail.branches) {
          branches.append(checkbox('branchIds', branch.name, member?.branchIds.includes(branch.id), branch.id));
        }
        return saveForm('staff', key + '-form', [
          field('Adı', input('name', member?.name, {required:true, maxLength:160, placeholder:'Ad soyad'})),
          checkbox('active', 'Ekip üyesi aktif', member?.active ?? true),
          branches
        ], fields => ({
          ...(member ? {id:member.id} : {}),
          name:fields.get('name').trim(),
          active:fields.has('active'),
          branchIds:fields.getAll('branchIds')
        }), {label:member ? 'Ekip üyesini kaydet' : 'Ekip üyesi ekle'});
      }
      const members = detail.staff.map(member => disclosure('staff-' + member.id, member.name, statusBadge(member.active), memberEditor(member)));
      if (!members.length) members.push(node('p', 'Kayıtlı ekip üyesi yok.', 'detail-empty muted'));
      if (canEdit('staff')) members.push(disclosure('staff-new', 'Yeni ekip üyesi', null, memberEditor()));
      return [card('Ekip', null, ...members)];
    }

    function renderServices() {
      function offerEditor(branch, offer) {
        const section = group(branch.name, 'detail-offer');
        section.dataset.branchId = branch.id;
        section.dataset.configured = String(Boolean(offer));
        const availability = checkbox('offerActive', 'Bu şubede sun', offer?.active ?? false);
        const enabled = availability.querySelector('input');
        const fields = node('fieldset', undefined, 'detail-offer-fields');
        fields.append(node('legend', 'Hizmet ayrıntıları', 'sr-only'));
        fields.disabled = !offer;
        fields.hidden = !offer;
        const priceMode = select('priceMode', offer?.priceMode || 'fixed', [
          ['fixed', 'Sabit fiyat'], ['from', 'Başlangıç fiyatı'], ['quote', 'Teklif usulü']
        ]);
        const amount = input('price', offer?.price, {type:'text', inputMode:'decimal', required:true, maxLength:13, placeholder:'Örn. 500,00'});
        const amountField = field('Fiyat (₺)', amount);
        function updatePrice() {
          amount.disabled = priceMode.value === 'quote';
          amountField.hidden = amount.disabled;
        }
        updatePrice();
        priceMode.addEventListener('change', updatePrice);
        if (!offer) enabled.addEventListener('change', () => { fields.hidden = fields.disabled = !enabled.checked; });
        const columns = node('div', undefined, 'detail-field-grid');
        columns.append(
          field('Süre (dakika)', input('durationMinutes', offer?.durationMinutes ?? 30, {type:'number', min:'1', max:'65535', step:'1', required:true})),
          field('Fiyat biçimi', priceMode),
          amountField
        );
        const staff = group('Hizmeti veren ekip üyeleri');
        const assigned = detail.staff.filter(member => member.branchIds.includes(branch.id));
        if (!assigned.length) staff.append(node('p', 'Bu şubeye atanmış ekip üyesi yok.', 'muted'));
        for (const member of assigned) {
          staff.append(checkbox('staffIds', member.name, offer?.staffIds.includes(member.id), member.id));
        }
        fields.append(columns, staff);
        section.append(availability, fields);
        return section;
      }

      function serviceEditor(service) {
        const offers = node('div', undefined, 'detail-offers');
        if (!detail.branches.length) offers.append(node('p', 'Hizmet eklenebilecek şube yok.', 'muted'));
        for (const branch of detail.branches) offers.append(offerEditor(branch, service?.offers.find(offer => offer.branchId === branch.id)));
        return saveForm('services', 'service-' + (service?.id || 'new') + '-form', [
          field('Hizmet adı', input('name', service?.name, {required:true, maxLength:160, placeholder:'Örn. Saç kesimi'})),
          checkbox('active', 'Hizmet aktif', service?.active ?? true),
          offers
        ], (fields, form) => {
          const branches = [...form.querySelectorAll('.detail-offer')]
            .filter(section => section.dataset.configured === 'true' || section.querySelector('[name="offerActive"]').checked);
          const branchOffers = branches.map(section => {
            const priceMode = section.querySelector('[name="priceMode"]').value;
            const numericPrice = section.querySelector('[name="price"]').value.trim().replace(',', '.');
            if (priceMode !== 'quote' && !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(numericPrice)) {
              throw new Error('Negatif olmayan ve en fazla iki ondalık basamaklı bir fiyat girin.');
            }
            return {
              branchId:section.dataset.branchId,
              durationMinutes:Number(section.querySelector('[name="durationMinutes"]').value),
              priceMode,
              price:priceMode === 'quote' ? null : numericPrice,
              active:section.querySelector('[name="offerActive"]').checked,
              staffIds:[...section.querySelectorAll('[name="staffIds"]:checked')].map(control => control.value)
            };
          });
          return {
            ...(service ? {id:service.id} : {}),
            name:fields.get('name').trim(),
            active:fields.has('active'),
            offers:branchOffers
          };
        }, {label:service ? 'Hizmeti kaydet' : 'Hizmet ekle'});
      }

      const services = detail.services.map(service => disclosure('service-' + service.id, service.name, statusBadge(service.active), serviceEditor(service)));
      if (!services.length) services.push(node('p', 'Kayıtlı hizmet yok.', 'detail-empty muted'));
      if (canEdit('services')) services.push(disclosure('service-new', 'Yeni hizmet', null, serviceEditor()));
      return [card('Hizmetler', null, ...services)];
    }

    function renderSubscription() {
      const membership = detail.membership;
      const term = membership?.term;
      const plan = membership?.plan;
      const recorded = detail.subscriptionPeriods ?? [];
      const summary = info([
        ['Plan', plan?.name],
        ['Dönem', periods[plan?.period]],
        ['Durum', term ? badge(termLabels[term.status] || term.status, term.status === 'active' ? 'active' : 'neutral') : 'Abonelik dönemi yok'],
        ['Başlangıç', compactDate(term?.startsOn)],
        ['Bitiş', compactDate(term?.endsOn)],
        ['Kalan gün', term ? numbers.format(term.remainingDays) : undefined],
        ['Ücret', plan?.amountMinor == null ? null : currency.format(plan.amountMinor / 100)]
      ]);
      const summaryCard = card('Abonelik bilgileri', null, summary);
      const history = card('Kayıtlı abonelik dönemleri', null, textList(recorded, entry => {
        const copy = node('div');
        copy.append(node('strong', [entry.planName, periods[entry.period]].filter(Boolean).join(' · ')));
        const dates = node('p', undefined, 'muted');
        dates.append(compactDate(entry.startsOn), ' – ', compactDate(entry.endsOn));
        copy.append(dates);
        const status = badge(termLabels[entry.status] || entry.status, entry.status === 'active' ? 'active' : 'neutral');
        return [copy, status];
      }, 'Kayıtlı abonelik dönemi yok.'));
      if (!canEdit('subscription')) return [summaryCard, history];
      if (!detail.plans.length) return [summaryCard, history, card('Yeni dönem', null, node('p', 'Dönem eklemek için kullanılabilir abonelik planı yok.', 'detail-empty muted'))];
      const availablePlans = detail.plans.map(entry => [entry.code, entry.name]);
      const planInput = select('planCode', availablePlans[0][0], availablePlans);
      const savedPlan = detail.plans.find(entry => entry.name === plan?.name);
      if (savedPlan) planInput.value = savedPlan.code;
      const latestEnd = [term?.endsOn, ...recorded.map(entry => entry.endsOn)].reduce(
        (date, end) => end && end > date ? end : date, todayInZone(detail.timeZone)
      );
      const form = saveForm('subscription', 'subscription', [
        field('Plan', planInput),
        field('Faturalandırma dönemi', select('period', plan?.period || 'monthly', Object.entries(periods))),
        field('Başlangıç tarihi', input('startsOn', latestEnd, {type:'date', required:true, min:'1000-01-01', max:'9999-12-31'}))
      ], fields => ({planCode:fields.get('planCode'), period:fields.get('period'), startsOn:fields.get('startsOn')}),
      {label:'Abonelik dönemi ekle'});
      return [summaryCard, card('Yeni dönem', null, form), history];
    }

    function renderHistory() {
      const audit = detail.audit.filter(event =>
        (event.action !== 'subscription' || canOpenSection('#abonelik')) &&
        (event.action !== 'policy' || canOpenSection('#randevular')));
      const history = textList(audit, event => {
        const copy = node('div');
        copy.append(node('strong', actionLabels[event.action] || 'İşletme işlemi'));
        if (event.actorEmail) copy.append(node('p', event.actorEmail, 'muted'));
        return [copy, compactDate(event.createdAt, detail.timeZone, true)];
      }, 'Bu işletme için henüz bir yönetim işlemi kaydedilmemiş.');
      return [card('İşlem geçmişi', null, history)];
    }

    const renderers = {
      '#genel':renderProfile, '#subeler':renderBranches, '#randevular':renderBookings,
      '#ekip':renderStaff, '#hizmetler':renderServices, '#abonelik':renderSubscription, '#gecmis':renderHistory
    };

    function syncSection(refresh = false) {
      if (!detail) return;
      const next = activeSection();
      if (next === visibleSection && !refresh) return;
      const moveFocus = visibleSection && next !== visibleSection && !refresh;
      if (visibleSection) openSections.set(visibleSection,
        new Set([...content.querySelectorAll('details[open]')].map(editor => editor.dataset.detailKey)));
      visibleSection = next;
      for (const [hash, link] of sectionLinks) {
        link.hidden = !canOpenSection(hash);
        if (hash === next) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      }
      content.replaceChildren(...renderers[next]());
      const openEditors = openSections.get(next);
      for (const editor of content.querySelectorAll('details')) editor.open = openEditors?.has(editor.dataset.detailKey) ?? false;
      for (const form of content.querySelectorAll('.detail-form')) {
        const draft = drafts.get(form.dataset.detailKey);
        if (draft && canEdit(form.querySelector('.detail-form-controls')?.dataset.segment)) form.replaceWith(draft);
      }
      lockEditors(editorsLocked);
      for (const header of content.querySelectorAll('h2')) header.tabIndex = -1;
      if (moveFocus) content.querySelector('h2')?.focus();
    }

    renderHero();
    return {open, clear, syncSection};
  }

  window.halletPlatformBusinessDetail = {create};
})();
