(() => {
  'use strict';
  const canEdit = () => globalThis.halletPlatformCan?.('bildirimler', 'write') !== false;

  const channels = {
    sms: {label: 'SMS', icon: 'icon-message'},
    whatsapp: {label: 'WhatsApp', icon: 'icon-message'},
    email: {label: 'E-posta', icon: 'icon-mail'}
  };
  const statusNames = {
    pending: 'Kuyrukta',
    processing: 'İşleniyor',
    sent: 'Sağlayıcıya iletildi',
    delivered: 'Teslim edildi',
    failed: 'Başarısız',
    unknown: 'Sonucu belirsiz',
    cancelled: 'İptal edildi'
  };
  const purposes = {
    confirmation: 'Randevu onayı',
    day_before: 'Randevu hatırlatması · 1 gün önce',
    hour_before: 'Randevu hatırlatması · 1 saat önce',
    booking_sms: 'Randevu telefon doğrulaması',
    profile_sms: 'Profil telefon doğrulaması',
    staff_google_email: 'Personel Google hesabı doğrulaması',
    customer_signup_email: 'Müşteri e-posta doğrulaması',
    customer_existing_email: 'Mevcut müşteri hesabı bildirimi',
    business_signup_email: 'İşletme e-posta doğrulaması'
  };
  const retryReasons = {
    verification_code: 'Kodu ilgili kayıt veya hesap ekranından yeniden isteyebilirsin.',
    provider_disabled: 'WhatsApp gönderimi şu anda kapalı.',
    other_environment: 'Bu bildirim farklı bir çalışma ortamında oluşturulmuş.',
    expired: 'Gönderim süresi doldu.',
    stale_appointment: 'Randevu değişti veya işletme ya da şube pasif.',
    recipient_ineligible: 'Alıcı bilgisi veya WhatsApp izni artık geçerli değil.',
    retry_limit: 'Bu kayıt yeniden gönderim sınırına ulaştı.',
    retry_cooldown: 'Yeniden göndermek için biraz bekle ve listeyi yenile.',
    unsupported: 'Bu bildirim türü yeniden gönderime kapalı.',
    outcome_unknown: 'Gönderim sonucu belirsiz. Tekrar gönderim kapalı.'
  };
  const errorNames = {
    provider_unconfirmed: 'Sağlayıcı sonucu doğrulanamadı.',
    provider_exception: 'Sağlayıcıya bağlanırken sorun yaşandı.',
    sms_rate_limited: 'SMS sağlayıcısının gönderim sınırına ulaşıldı.',
    sms_rejected: 'SMS isteği sağlayıcı tarafından reddedildi.',
    sms_unconfirmed: 'SMS sağlayıcısının yanıtı doğrulanamadı.',
    smtp_unconfirmed: 'E-posta sağlayıcısının yanıtı doğrulanamadı.',
    lease_expired: 'Gönderim tamamlanmadan işlem süresi doldu.',
    stale_appointment: 'Randevunun durumu veya saati değişti.',
    notification_expired: 'Gönderim süresi doldu.',
    recipient_ineligible: 'Alıcı bilgisi veya bildirim izni artık geçerli değil.'
  };
  const dateFormat = new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    timeZone: 'Europe/Istanbul'
  });
  const numberFormat = new Intl.NumberFormat('tr-TR');
  const initialFilters = {channel: 'all', status: 'all', scope: 'all', q: ''};
  const named = (dictionary, key, fallback) => Object.hasOwn(dictionary, key) ? dictionary[key] : fallback;
  const errorCode = value => typeof value === 'string' && /^[a-z0-9_]{1,64}$/.test(value) ? value : '';

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function icon(name) {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    const use = document.createElementNS(namespace, 'use');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('viewBox', '0 0 24 24');
    use.setAttribute('href', `#${name}`);
    svg.append(use);
    return svg;
  }

  function time(value) {
    const date = new Date(value);
    if (!value || !Number.isFinite(date.getTime())) return document.createTextNode('—');
    const label = node('time', '', dateFormat.format(date));
    label.dateTime = date.toISOString();
    return label;
  }

  function fact(label, value) {
    const field = node('div');
    const description = node('dd');
    description.append(value);
    field.append(node('dt', '', label), description);
    return field;
  }

  function button(label) {
    const control = node('button', 'button', label);
    control.type = 'button';
    return control;
  }

  function create({request, onExpired}) {
    const element = id => document.getElementById(`notifications-${id}`);
    const section = element('view');
    const rows = element('rows');
    const search = element('search');
    const scope = element('scope');
    const filterStatus = element('filter-status');
    const listTitle = element('list-title');
    const more = element('more');
    const reload = element('retry-load');
    const channelControls = [...section.querySelectorAll('[data-notification-channel]')];
    let filters = {...initialFilters};
    let started = false;
    let listRequest = null;
    let writeRequest = null;
    let confirmation = null;
    let nextCursor = null;
    let retryCursor = null;

    function setChannel(channel) {
      for (const control of channelControls) {
        control.setAttribute('aria-pressed', String(control.dataset.notificationChannel === channel));
      }
    }

    function announce(id, text = '') {
      element(id).textContent = text;
    }

    function closeConfirmation(restoreFocus = false) {
      if (!confirmation) return;
      const {box, trigger} = confirmation;
      confirmation = null;
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-controls');
      box.remove();
      if (restoreFocus && trigger.isConnected) trigger.focus();
    }

    function renderDetails(item) {
      const details = node('details', 'notification-details');
      const facts = node('dl', 'notification-detail-facts');
      if (item.appointmentId) facts.append(fact('Randevu', `#${item.appointmentId}`));
      if (item.sentAt) facts.append(fact('Sağlayıcıya iletilme', time(item.sentAt)));
      if (item.deliveredAt) facts.append(fact('Teslim', time(item.deliveredAt)));
      if (item.attempts != null) facts.append(fact('Gönderim denemesi', numberFormat.format(item.attempts)));
      if (errorCode(item.errorCode)) facts.append(fact('Hata kodu', item.errorCode));
      if (Number(item.retryCount) > 0) facts.append(fact('Yeniden gönderim isteği', numberFormat.format(item.retryCount)));
      if (item.lastRetryAt) facts.append(fact('Son yeniden gönderim isteği', time(item.lastRetryAt)));
      if (item.lastRetryBy) facts.append(fact('Yeniden gönderimi isteyen', item.lastRetryBy));
      if (errorCode(item.previousError)) facts.append(fact('Önceki hata', item.previousError));
      if (!facts.children.length) return null;
      details.append(node('summary', '', 'Gönderim ayrıntıları'), facts);
      return details;
    }

    function messageRow(item) {
      const row = node('li', 'notification-row');
      const channel = named(channels, item.channel, {label: 'Bildirim', icon: 'icon-bell'});
      const purpose = named(purposes, item.purpose, item.source === 'verification' ? 'Doğrulama' : 'Randevu bildirimi');
      const business = item.businessName || 'Platform geneli';
      const status = named(statusNames, item.status, 'Durum bilinmiyor');
      const main = node('div', 'notification-row-main');
      const marker = node('span', 'notification-icon');
      marker.append(icon(channel.icon));
      const subject = node('div', 'notification-subject');
      const heading = node('h3', '', purpose);
      heading.tabIndex = -1;
      subject.append(node('span', 'notification-channel-label', channel.label), heading);
      const identity = node('div', 'notification-identity');
      identity.append(node('strong', '', business));
      if (item.recipient) identity.append(node('p', 'muted', item.recipient));
      const meta = node('div', 'notification-meta');
      const statusKey = Object.hasOwn(statusNames, item.status) ? item.status : 'unknown';
      meta.append(node('span', `badge notification-status-${statusKey}`, status), time(item.createdAt));
      main.append(marker, subject, identity, meta);
      row.append(main);

      const supplementary = node('div', 'notification-supplementary');
      const code = errorCode(item.errorCode);
      if (code) supplementary.append(node('p', 'notification-error-reason', named(errorNames, code, `Gönderim kodu ${code}`)));
      const reason = named(retryReasons, item.retryReason, '');
      if (reason) supplementary.append(node('p', 'muted', reason));
      const details = renderDetails(item);
      if (details) supplementary.append(details);
      if (canEdit() && item.retryable && item.source === 'appointment' && item.channel === 'whatsapp' && item.status === 'failed') {
        const trigger = button('Tekrar gönder');
        trigger.setAttribute('aria-label', `Tekrar gönder · ${purpose} · ${business}${item.appointmentId ? ` · #${item.appointmentId}` : ''}`);
        trigger.setAttribute('aria-expanded', 'false');
        trigger.dataset.notificationRetry = '';
        if (writeRequest) trigger.setAttribute('aria-disabled', 'true');
        trigger.addEventListener('click', () => showConfirmation(item, row, trigger, purpose));
        supplementary.append(trigger);
      }
      if (supplementary.children.length) row.append(supplementary);
      return row;
    }

    function showConfirmation(item, row, trigger, purpose) {
      if (!canEdit() || writeRequest) return;
      if (confirmation?.trigger === trigger) {
        closeConfirmation(true);
        return;
      }
      closeConfirmation();
      announce('notice');
      announce('action-error');
      const box = node('div', 'notification-confirm');
      box.id = 'notifications-confirmation';
      const heading = node('h4', '', 'Bildirimi tekrar gönder');
      heading.id = 'notifications-confirmation-title';
      heading.tabIndex = -1;
      box.setAttribute('role', 'group');
      box.setAttribute('aria-labelledby', heading.id);
      const text = node('p', 'muted', `${purpose}, ${item.recipient || 'kayıtlı alıcı'} için yeniden kuyruğa alınacak.`);
      const actions = node('div', 'notification-confirm-actions');
      const cancel = button('Vazgeç');
      const submit = button('Gönderimi onayla');
      submit.classList.add('primary');
      actions.append(cancel, submit);
      const pending = node('div');
      pending.hidden = true;
      const progress = node('p', 'muted', 'Bildirim yeniden gönderim kuyruğuna alınıyor…');
      progress.setAttribute('role', 'status');
      progress.tabIndex = -1;
      const skeleton = node('div', 'notification-confirm-actions notification-confirm-loading loading-sheen');
      skeleton.setAttribute('aria-hidden', 'true');
      skeleton.append(node('span', 'booking-sheen'), node('span', 'booking-sheen'));
      pending.append(progress, skeleton);
      box.append(heading, text, actions, pending);
      row.append(box);
      trigger.setAttribute('aria-controls', box.id);
      trigger.setAttribute('aria-expanded', 'true');
      const current = confirmation = {box, trigger, actions, submit, cancel, pending, progress};
      cancel.addEventListener('click', () => { if (!writeRequest) closeConfirmation(true); });
      box.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !writeRequest) {
          event.preventDefault();
          closeConfirmation(true);
        }
      });
      submit.addEventListener('click', () => void resend(item.id, current));
      heading.focus();
    }

    async function resend(id, current) {
      if (!canEdit() || writeRequest || confirmation !== current) return;
      const controller = writeRequest = new AbortController();
      current.cancel.disabled = current.submit.disabled = true;
      current.actions.hidden = true;
      current.pending.hidden = false;
      current.progress.focus({preventScroll:true});
      current.pending.scrollIntoView({block:'nearest'});
      for (const control of rows.querySelectorAll('[data-notification-retry]')) control.setAttribute('aria-disabled', 'true');
      try {
        await request(`/notifications/${encodeURIComponent(id)}/retry`, {body: {}, signal: controller.signal});
        if (writeRequest !== controller) return;
        announce('notice', 'Bildirim yeniden gönderim kuyruğuna alındı.');
      } catch (error) {
        if (writeRequest !== controller || onExpired(error)) return;
        announce('action-error', error.status ? error.publicMessage || 'Bildirim yeniden kuyruğa alınamadı.' :
          'İsteğin sonucu doğrulanamadı. Güncel gönderim durumu yükleniyor.');
      } finally {
        if (writeRequest === controller) {
          writeRequest = null;
          for (const control of rows.querySelectorAll('[data-notification-retry]')) control.removeAttribute('aria-disabled');
        }
      }
      if (controller.signal.aborted) return;
      const moveFocus = current.box.contains(document.activeElement);
      if (confirmation === current) closeConfirmation();
      await loadList(null, moveFocus ? 'title' : null);
    }

    async function loadList(before = null, focus = null) {
      listRequest?.abort();
      const controller = listRequest = new AbortController();
      const focusOrigin = document.activeElement;
      closeConfirmation();
      if (!before) {
        rows.replaceChildren();
        rows.hidden = true;
      }
      nextCursor = retryCursor = null;
      element('results').setAttribute('aria-busy', 'true');
      const loading = element('loading');
      loading.toggleAttribute('data-append', Boolean(before));
      loading.hidden = false;
      element('empty').hidden = element('error').hidden = true;
      element('footer').hidden = !before || focusOrigin === reload;
      more.setAttribute('aria-disabled', 'true');
      announce('status', before ? 'Diğer bildirimler yükleniyor.' : 'Gönderim geçmişi yükleniyor.');
      const query = new URLSearchParams(filters);
      if (before) query.set('before', before);
      const shouldFocus = () => focus && !section.hidden &&
        (document.activeElement === focusOrigin || document.activeElement === document.body);
      try {
        const result = await request(`/notifications?${query}`, {signal: controller.signal});
        if (listRequest !== controller) return;
        const added = result.items.map(messageRow);
        rows.append(...added);
        rows.hidden = !rows.children.length;
        nextCursor = result.nextCursor;
        element('footer').hidden = !nextCursor;
        element('empty').hidden = !rows.hidden;
        const emptyMessage = isFiltered() ? 'Bu filtrelere uyan gönderim bulunamadı.' : 'Bildirim gönderildikçe geçmiş burada görünecek.';
        announce('empty-text', emptyMessage);
        announce('status', rows.hidden ? emptyMessage : `${numberFormat.format(rows.children.length)} kayıt gösteriliyor.`);
        if (shouldFocus()) {
          const heading = focus === 'row' ? added[0]?.querySelector('h3') : null;
          (heading || listTitle).focus();
        }
      } catch (error) {
        if (listRequest !== controller || onExpired(error)) return;
        const stalePage = before && error.status === 400;
        retryCursor = stalePage ? null : before;
        announce('error-text', stalePage ? 'Kayıt listesi değişti. İlk sayfayı tekrar yükle.' :
          error.publicMessage || 'Gönderim geçmişi yüklenemedi.');
        announce('status');
        element('error').hidden = false;
        element('footer').hidden = true;
        if (shouldFocus()) reload.focus();
      } finally {
        if (listRequest === controller) {
          listRequest = null;
          loading.hidden = true;
          element('results').setAttribute('aria-busy', 'false');
          more.removeAttribute('aria-disabled');
        }
      }
    }

    function isFiltered() {
      return Object.keys(initialFilters).some(key => filters[key] !== initialFilters[key]);
    }

    function applyFilters(channel = filters.channel, focus = null) {
      filters = {channel, scope: scope.value, status: filterStatus.value, q: search.value.trim()};
      setChannel(channel);
      element('reset').hidden = !isFiltered();
      announce('notice');
      announce('action-error');
      void loadList(null, focus);
    }

    function resetControls() {
      search.value = '';
      search.disabled = false;
      scope.value = initialFilters.scope;
      filterStatus.value = initialFilters.status;
    }

    element('filters').addEventListener('submit', event => {
      event.preventDefault();
      applyFilters();
    });
    scope.addEventListener('change', () => {
      search.disabled = scope.value === 'platform';
      if (search.disabled) search.value = '';
      applyFilters();
    });
    filterStatus.addEventListener('change', () => applyFilters());
    for (const control of channelControls) {
      control.addEventListener('click', () => applyFilters(control.dataset.notificationChannel));
    }
    element('reset').addEventListener('click', () => {
      resetControls();
      applyFilters('all', 'title');
    });
    element('refresh').addEventListener('click', () => {
      announce('notice');
      announce('action-error');
      void loadList();
    });
    reload.addEventListener('click', () => { if (!listRequest) void loadList(retryCursor, retryCursor ? 'row' : 'title'); });
    more.addEventListener('click', () => { if (!listRequest && nextCursor) void loadList(nextCursor, 'row'); });

    return {
      open() {
        if (started) return;
        started = true;
        void loadList();
      },
      clear() {
        listRequest?.abort();
        writeRequest?.abort();
        listRequest = writeRequest = nextCursor = retryCursor = null;
        started = false;
        closeConfirmation();
        resetControls();
        filters = {...initialFilters};
        setChannel('all');
        rows.replaceChildren();
        for (const id of ['rows', 'footer', 'reset', 'loading', 'empty', 'error']) element(id).hidden = true;
        for (const id of ['status', 'notice', 'action-error', 'error-text']) announce(id);
        element('results').setAttribute('aria-busy', 'false');
        more.removeAttribute('aria-disabled');
      }
    };
  }

  globalThis.halletPlatformNotifications = {create};
})();
