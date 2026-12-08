(() => {
  'use strict';
  const canEdit = () => globalThis.halletPlatformCan?.('entegrasyonlar', 'write') !== false;

  const services = {
    sms: {
      name: 'Twilio SMS', icon: 'icon-shield',
      description: 'Telefon numarası ve randevu doğrulama kodları.',
      disabled: 'Yeni SMS doğrulama işlemleri durur. Yeni WhatsApp randevu bildirimleri de SMS doğrulamasına bağlıdır.'
    },
    whatsapp: {
      name: 'Twilio WhatsApp', icon: 'icon-message',
      description: 'Randevu onayları ve zamanlanmış hatırlatmalar.',
      disabled: 'Randevu onayları ve hatırlatmaların WhatsApp gönderimi durur.'
    },
    smtp: {
      name: 'SMTP', icon: 'icon-mail',
      description: 'Doğrulama kodları ve destek yanıtı e-postaları.',
      disabled: 'Doğrulama e-postaları gönderilemez. Destek bildirimleri gönderim için bekler.'
    },
    google: {
      name: 'Google ile giriş', icon: 'icon-users',
      description: 'Müşteri, işletme, personel ve yönetim panellerinde Google oturumu.',
      disabled: 'Yeni Google girişleri durur. Mevcut oturumlar kullanılabilir.'
    },
    telegram: {
      name: 'Telegram', icon: 'icon-message',
      description: 'İşletme sahiplerine ve personele randevu ve çalışma saati bildirimleri.',
      disabled: 'Telegram hesap eşleştirmeleri ve bildirim gönderimi durur.'
    }
  };

  const telegramPreferencesPath = '/telegram/preferences';
  const resultLabels = {passed: 'Başarılı', failed: 'Başarısız', limited: 'Kısmen doğrulandı'};
  const explanations = {
    missing_configuration: 'Sunucu ortamında bağlantı bilgileri eksik.',
    invalid_configuration: 'Sunucudaki bağlantı bilgileri eksik veya geçersiz.',
    google_origin_unavailable: 'Bu panel adresi, sunucudaki dönüş adresiyle eşleşmiyor. Google bağlantısı bu adreste sınanamadı.',
    google_discovery_reachable: 'Google erişilebilir. Tam giriş akışı Google hesabıyla giriş yapılarak doğrulanır.',
    smtp_connection_ready: 'SMTP sunucusu bağlantıyı ve kimlik doğrulamasını kabul etti.',
    smtp_auth_rejected: 'SMTP sunucusu kimlik doğrulamasını kabul etmedi.',
    smtp_connection_failed: 'SMTP sunucusuna bağlanılamadı.',
    twilio_verify_service_ready: 'Twilio doğrulama servisine erişildi.',
    twilio_account_inactive: 'Twilio hesabı aktif görünmüyor.',
    twilio_whatsapp_templates_approved: 'Twilio hesabı erişilebilir ve WhatsApp şablonları onaylı.',
    twilio_whatsapp_sandbox_reachable: 'Twilio hesabına erişildi. Sandbox alıcı üyeliği gerçek bir gönderimle doğrulanabilir.',
    twilio_whatsapp_template_not_approved: 'Yapılandırılan WhatsApp şablonlarından biri gönderime onaylı değil.',
    telegram_polling_ready: 'Bot kimliği doğrulandı. Telegram bağlantısı düzenli yoklamaya hazır.',
    telegram_webhook_active: 'Botta etkin bir webhook var. Düzenli yoklama için botun webhook ayarını kaldır.',
    provider_timeout: 'Sağlayıcı zamanında yanıt vermedi.',
    provider_unavailable: 'Sağlayıcıya bağlanılamadı. Bir süre sonra tekrar dene.',
    provider_auth_rejected: 'Sağlayıcı kimlik doğrulamasını veya erişim yetkisini kabul etmedi.',
    provider_resource_not_found: 'Yapılandırılan sağlayıcı kaynağı bulunamadı.',
    provider_request_failed: 'Sağlayıcı bağlantı isteğini kabul etmedi.',
    provider_response_invalid: 'Sağlayıcının yanıtı doğrulanamadı.',
    provider_rate_limited: 'Sağlayıcının istek sınırına ulaşıldı. Bir süre sonra tekrar dene.'
  };
  const dateTime = new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul'
  });
  const fallbackResults = {
    passed: 'Sağlayıcı bağlantısı doğrulandı.',
    limited: 'Temel bağlantı doğrulandı. Bu test uçtan uca gönderimi veya girişi ölçmez.',
    failed: 'Bağlantı doğrulanamadı.'
  };

  function element(tag, text = '', className = '') {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  function audit(at, by) {
    const details = element('span', '', 'integration-audit');
    const date = new Date(at);
    if (at && Number.isFinite(date.getTime())) {
      const time = element('time', dateTime.format(date));
      time.dateTime = date.toISOString();
      details.append(time);
    }
    if (typeof by === 'string' && by) details.append(element('span', by));
    return details;
  }

  function createTelegramPreferences(node, request, onExpired) {
    const fields = node.querySelector('fieldset');
    const form = node.querySelector('form');
    const inputs = [...form.querySelectorAll('input')];
    const save = form.querySelector('button');
    const retry = node.querySelector('[data-preferences-retry]');
    const status = node.querySelector('[role="status"]');
    const alert = node.querySelector('[role="alert"]');
    let saved;
    let pending;
    let loadFailed = false;

    function values() {
      return Object.fromEntries(inputs.map(input => [input.name, input.checked]));
    }

    function update() {
      const editable = canEdit();
      const dirty = saved && inputs.some(input => input.checked !== saved[input.name]);
      fields.hidden = !saved;
      fields.disabled = !editable || Boolean(pending) || loadFailed;
      save.hidden = !editable;
      save.setAttribute('aria-disabled', String(!dirty || !editable || Boolean(pending) || loadFailed));
      retry.hidden = !loadFailed || Boolean(pending);
      form.setAttribute('aria-busy', String(Boolean(pending)));
    }

    async function sync(draft) {
      if (pending) return;
      const writing = Boolean(draft);
      const changes = saved && inputs.filter(input => input.checked !== saved[input.name]);
      const controller = pending = new AbortController();
      status.textContent = writing ? 'Bildirim tercihleri kaydediliyor…' : 'Bildirim tercihleri yükleniyor…';
      alert.textContent = '';
      update();
      try {
        const options = {signal: controller.signal};
        if (writing) Object.assign(options, {method: 'PUT', body: {events: draft}});
        const data = await request(telegramPreferencesPath, options);
        if (controller.signal.aborted) return;
        if (!inputs.every(input => typeof data?.events?.[input.name] === 'boolean')) {
          throw new Error('Invalid Telegram preferences');
        }
        saved = data.events;
        for (const input of inputs) {
          if (writing || !changes?.includes(input)) input.checked = saved[input.name];
        }
        loadFailed = false;
        status.textContent = writing ? 'Bildirim tercihleri kaydedildi.' : '';
      } catch (error) {
        if (controller.signal.aborted || onExpired(error)) return;
        loadFailed = !writing;
        status.textContent = '';
        alert.textContent = error.publicMessage || (writing
          ? 'Bildirim tercihleri kaydedilemedi. Tekrar dene.'
          : 'Bildirim tercihleri yüklenemedi.');
      } finally {
        if (pending === controller) {
          pending = null;
          update();
        }
      }
    }

    form.addEventListener('change', update);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (canEdit() && save.getAttribute('aria-disabled') === 'false') void sync(values());
    });
    retry.addEventListener('click', () => void sync());
    update();
    return {load: () => sync(), update, clear: () => pending?.abort()};
  }

  function create({request, onExpired}) {
    const el = suffix => document.getElementById('integrations-' + suffix);
    const grid = el('grid');
    const dialog = el('dialog');
    const cards = new Map();
    const pending = new Map();
    let readRequest;
    let confirmation;

    function lock(button, disabled) {
      button.setAttribute('aria-disabled', String(disabled));
    }

    function updateOverview() {
      const enabled = [...cards.values()].filter(({record}) => record.enabled).length;
      el('overview').textContent = cards.size ? `${enabled} / ${cards.size} bağlantı açık` :
        readRequest ? 'Bağlantı durumu yükleniyor…' : 'Bağlantı durumu';
      lock(el('refresh'), Boolean(readRequest || pending.size));
    }

    function setScope(value) {
      const labels = {local: 'Yerel ortam', production: 'Canlı ortam'};
      const label = typeof value !== 'string' ? '' :
        Object.hasOwn(labels, value) ? labels[value] : value.trim().slice(0, 50);
      el('scope').textContent = label;
      el('scope').hidden = !label;
    }

    function hintFor(record) {
      if (!record.configured) {
        if (record.key === 'telegram') return 'Telegram bot anahtarını sunucuda yapılandır.';
        return Object.hasOwn(explanations, record.configurationReason) ? explanations[record.configurationReason] : explanations.missing_configuration;
      }
      if (record.key === 'google' && record.requestedEnabled && !record.canDisable) {
        return 'Yönetim paneli için parola girişi tanımlanana kadar Google girişi açık kalır.';
      }
      if (record.key === 'whatsapp') {
        const mode = record.mode === 'sandbox' ? 'Sandbox ortamı.' : '';
        const sms = cards.get('sms')?.record;
        return [mode, sms && !sms.enabled ? 'Yeni randevu bildirimleri için SMS doğrulamasını da aç.' : ''].filter(Boolean).join(' ');
      }
      return '';
    }

    function controlAllowed(record, enable) {
      return enable ? record.canEnable === true : record.canDisable === true;
    }

    function update(card) {
      const {record, get, service} = card;
      const state = !record.configured ? 'setup' : record.enabled ? 'on' : 'off';
      get('status').dataset.state = state;
      get('status').textContent = {setup: 'Kurulum gerekli', on: 'Açık', off: 'Kapalı'}[state];
      const hint = hintFor(record);
      get('hint').textContent = hint;
      get('hint').hidden = !hint;
      for (const action of ['test', 'toggle']) {
        if (hint) get(action).setAttribute('aria-describedby', get('hint').id);
        else get(action).removeAttribute('aria-describedby');
      }
      const result = record.lastTest;
      const testResult = get('test-result');
      if (result && Object.hasOwn(resultLabels, result.status)) {
        const badge = element('span', resultLabels[result.status], 'integration-test-state');
        badge.dataset.state = result.status;
        const copy = Object.hasOwn(explanations, result.code) ? explanations[result.code] : fallbackResults[result.status];
        testResult.replaceChildren(badge, element('p', copy), audit(result.at, result.by));
      } else {
        testResult.textContent = 'Henüz test edilmedi';
      }
      get('settings-audit').hidden = !record.changedAt;
      get('change').replaceChildren(audit(record.changedAt, record.changedBy));
      if (record.key === 'telegram') {
        const worker = get('worker-result');
        get('worker-audit').hidden = false;
        if (record.lastWorkerStatus === 'succeeded' || record.lastWorkerStatus === 'failed') {
          worker.replaceChildren(element('span', record.lastWorkerStatus === 'succeeded' ? 'Başarılı' : 'Başarısız'), audit(record.lastWorkerAt));
        } else worker.textContent = 'Henüz çalışmadı';
        card.telegramPreferences.update();
      }
      const work = pending.get(record.key);
      const enable = !record.requestedEnabled;
      get('test').closest('.integration-actions').hidden = !canEdit();
      get('test-label').textContent = work?.kind === 'test' ? 'Test ediliyor…' : 'Bağlantıyı test et';
      get('test').setAttribute('aria-label', work?.kind === 'test' ? `${service.name} bağlantısı test ediliyor` : `${service.name} bağlantısını test et`);
      get('toggle').textContent = work?.kind === 'toggle' ? 'Kaydediliyor…' : enable ? 'Aç' : 'Kapat';
      get('toggle').setAttribute('aria-label', work?.kind === 'toggle' ? `${service.name} ayarı kaydediliyor` : `${service.name} bağlantısını ${enable ? 'aç' : 'kapat'}`);
      lock(get('test'), Boolean(work || readRequest || !record.configured));
      lock(get('toggle'), Boolean(work || readRequest || !controlAllowed(record, enable)));
    }

    function refreshCards() {
      for (const card of cards.values()) update(card);
      updateOverview();
    }

    function setRecords(records) {
      const unique = new Map(records.filter(row => Object.hasOwn(services, row?.key)).map(row => [row.key, row]));
      for (const [key, card] of cards) {
        if (!unique.has(key)) {
          card.telegramPreferences?.clear();
          card.node.remove();
          cards.delete(key);
        }
      }
      for (const [key, service] of Object.entries(services)) {
        const record = unique.get(key);
        if (!record) continue;
        if (cards.has(key)) {
          const card = cards.get(key);
          card.record = record;
          card.get('notice').textContent = '';
          card.get('error').textContent = '';
          continue;
        }
        const node = document.getElementById('integration-card-template').content.firstElementChild.cloneNode(true);
        node.dataset.service = key;
        const get = role => node.querySelector('[data-role="' + role + '"]');
        get('title').textContent = service.name;
        get('title').id = 'integration-title-' + key;
        get('hint').id = 'integration-hint-' + key;
        node.setAttribute('aria-labelledby', get('title').id);
        node.querySelector('.integration-icon use').setAttribute('href', '#' + service.icon);
        get('description').textContent = service.description;
        get('test').addEventListener('click', () => void act(key, 'test'));
        get('toggle').addEventListener('click', () => ask(key));
        const card = {record, node, get, service};
        if (key === 'telegram') {
          const preferences = document.getElementById('telegram-preferences-template').content.firstElementChild.cloneNode(true);
          node.append(preferences);
          card.telegramPreferences = createTelegramPreferences(preferences, request, onExpired);
        }
        cards.set(key, card);
        grid.append(node);
      }
      grid.hidden = !cards.size;
      el('empty').hidden = Boolean(cards.size);
      refreshCards();
    }

    async function open() {
      if (readRequest || pending.size) return;
      const controller = readRequest = new AbortController();
      el('error').hidden = true;
      el('empty').hidden = true;
      el('loading').hidden = Boolean(cards.size);
      el('results').setAttribute('aria-busy', 'true');
      refreshCards();
      try {
        const data = await request('/integrations', {signal: controller.signal});
        if (controller.signal.aborted) return;
        if (!Array.isArray(data?.integrations)) throw new Error('Invalid integration list');
        setScope(data.environmentScope);
        setRecords(data.integrations);
        void cards.get('telegram')?.telegramPreferences.load();
      } catch (error) {
        if (controller.signal.aborted || onExpired(error)) return;
        el('error').textContent = error.publicMessage || 'Bağlantı durumu alınamadı. Yenile ile tekrar dene.';
        el('error').hidden = false;
      } finally {
        if (readRequest === controller) {
          readRequest = null;
          el('loading').hidden = true;
          el('results').setAttribute('aria-busy', 'false');
          refreshCards();
        }
      }
    }

    async function act(key, kind, enabled) {
      const card = cards.get(key);
      if (!canEdit() || !card || pending.has(key) || readRequest) return;
      if (kind === 'test' && !card.record.configured) return;
      if (kind === 'toggle' && !controlAllowed(card.record, enabled)) return;
      const {get} = card;
      const controller = new AbortController();
      pending.set(key, {controller, kind});
      get('notice').textContent = '';
      get('error').textContent = '';
      refreshCards();
      try {
        const data = kind === 'test'
          ? await request('/integrations/' + key + '/test', {method: 'POST', body: {}, signal: controller.signal})
          : await request('/integrations/' + key, {method: 'PUT', body: {enabled}, signal: controller.signal});
        if (controller.signal.aborted) return;
        if (data?.integration?.key !== key) throw new Error('Invalid integration result');
        card.record = data.integration;
        if (kind === 'test') {
          const status = card.record.lastTest?.status;
          get('notice').textContent = Object.hasOwn(resultLabels, status)
            ? `Bağlantı testi tamamlandı. ${resultLabels[status]}.` : 'Bağlantı testi tamamlandı.';
        } else {
          get('notice').textContent = card.record.enabled ? 'Bağlantı açıldı.' : 'Bağlantı kapatıldı.';
        }
      } catch (error) {
        if (controller.signal.aborted || onExpired(error)) return;
        get('error').textContent = error.publicMessage || 'İşlem tamamlanamadı. Durumu yenileyip tekrar dene.';
      } finally {
        if (pending.get(key)?.controller === controller) {
          pending.delete(key);
          refreshCards();
        }
      }
    }

    function ask(key) {
      const card = cards.get(key);
      if (!canEdit() || !card || readRequest || pending.has(key) || dialog.open) return;
      const enabled = !card.record.requestedEnabled;
      if (!controlAllowed(card.record, enabled)) return;
      confirmation = {key, enabled};
      const action = enabled ? 'aç' : 'kapat';
      el('dialog-title').textContent = `${card.service.name} bağlantısını ${action}`;
      el('dialog-copy').textContent = enabled ? 'Bu bağlantı Hallet’te yeni işlemler için kullanılabilir olacak.' : card.service.disabled;
      el('confirm').textContent = enabled ? 'Bağlantıyı aç' : 'Bağlantıyı kapat';
      dialog.showModal();
    }

    el('refresh').addEventListener('click', () => void open());
    el('cancel').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { if (!dialog.open) confirmation = null; });
    el('confirm').addEventListener('click', () => {
      const action = confirmation;
      confirmation = null;
      dialog.close();
      if (action) void act(action.key, 'toggle', action.enabled);
    });

    function clear() {
      readRequest?.abort();
      readRequest = null;
      for (const {controller} of pending.values()) controller.abort();
      pending.clear();
      confirmation = null;
      if (dialog.open) dialog.close();
      for (const card of cards.values()) card.telegramPreferences?.clear();
      cards.clear();
      grid.replaceChildren();
      grid.hidden = true;
      el('loading').hidden = true;
      el('empty').hidden = true;
      el('error').hidden = true;
      setScope(null);
      el('results').setAttribute('aria-busy', 'false');
      updateOverview();
    }

    return {open, clear};
  }

  globalThis.halletPlatformIntegrations = {create};
})();
