(function () {
  'use strict';

  const eventLabels = {
    newBooking: 'Yeni randevu',
    hourReminder: 'Randevudan bir saat önce',
    opening: 'Şube açılışı',
    closing: 'Şube kapanışı'
  };
  const eventKeys = Object.keys(eventLabels);
  const clock = new Intl.DateTimeFormat('tr-TR', {hour:'2-digit', minute:'2-digit'});

  function settingRow(name, label, restriction = false) {
    return `<div class="telegram-setting">
      <label class="telegram-toggle"><span>${label}</span>
        <input type="checkbox" name="${name}">
      </label>
      ${restriction ? `<p class="telegram-policy" id="telegram-policy-${name}" hidden>Hallet bu bildirimi kapattı.</p>` : ''}
    </div>`;
  }

  function mount(root, {request, path, manage = false, loading}) {
    root.innerHTML = `
      <div class="telegram-skeleton" aria-hidden="true" hidden><span></span><span></span></div>
      <div class="state telegram-retry" hidden>
        <p role="alert">Telegram durumu yüklenemedi.</p>
        <button class="button secondary" type="button">Yeniden dene</button>
      </div>
      <p class="sr-only" data-telegram-load role="status"></p>
      <div class="telegram-grid${manage ? ' telegram-grid-owner' : ''}" hidden>
        ${manage ? `<form class="telegram-card telegram-settings" aria-labelledby="telegram-settings-title">
          <h3 id="telegram-settings-title">İşletme bildirimleri</h3>
          ${settingRow('enabled', 'Telegram bildirimlerini etkinleştir')}
          <fieldset>
            <legend>Bildirim türleri</legend>
            ${eventKeys.map(key => settingRow(key, eventLabels[key], true)).join('')}
          </fieldset>
          <div class="telegram-actions"><button class="button primary" type="submit">Ayarları kaydet</button></div>
          <p class="notice success" data-telegram-saved role="status"></p>
          <p class="notice error" data-telegram-save-error role="alert"></p>
        </form>` : ''}
        <section class="telegram-card" aria-labelledby="telegram-account-title">
          <div class="telegram-account-heading">
            <h3 id="telegram-account-title">Telegram hesabım</h3>
            <span class="badge" data-telegram-badge></span>
          </div>
          <p class="telegram-description" data-telegram-description></p>
          <div class="telegram-pair" hidden>
            <p id="telegram-start-instructions">Telegram’da <strong>Başlat</strong> (Start) düğmesine dokunun. Ardından bağlantı durumunu yenileyin.</p>
            <p class="telegram-policy" data-telegram-expiry></p>
            <a class="button primary" data-telegram-link target="_blank" rel="noopener noreferrer" aria-describedby="telegram-start-instructions">Telegram’ı aç <span class="sr-only">(yeni sekmede)</span></a>
          </div>
          <div class="telegram-actions">
            <button class="button primary" data-telegram-create type="button">Bağlantı oluştur</button>
            <button class="button secondary" data-telegram-disconnect type="button">Bağlantıyı kaldır</button>
            <button class="button secondary" data-telegram-refresh type="button">Bağlantı durumunu yenile</button>
          </div>
          <p class="notice success" data-telegram-feedback role="status"></p>
          <p class="notice error" data-telegram-link-error role="alert"></p>
        </section>
      </div>`;

    const select = query => root.querySelector(query);
    const defaultSkeleton = select('.telegram-skeleton');
    const skeleton = loading?.cloneNode(true) ?? defaultSkeleton;
    if (loading) {
      skeleton.hidden = true;
      defaultSkeleton.replaceWith(skeleton);
    }
    const loadMessage = select('[data-telegram-load]');
    const retry = select('.telegram-retry');
    const retryButton = retry.querySelector('button');
    const content = select('.telegram-grid');
    const form = select('form');
    const save = form?.querySelector('button');
    const saved = select('[data-telegram-saved]');
    const saveError = select('[data-telegram-save-error]');
    const badge = select('[data-telegram-badge]');
    const description = select('[data-telegram-description]');
    const pair = select('.telegram-pair');
    const expiry = select('[data-telegram-expiry]');
    const link = select('[data-telegram-link]');
    const create = select('[data-telegram-create]');
    const disconnect = select('[data-telegram-disconnect]');
    const refresh = select('[data-telegram-refresh]');
    const feedback = select('[data-telegram-feedback]');
    const linkError = select('[data-telegram-link-error]');

    let status, pendingLink, expiryTimer, controller, changed = false;

    function clearPair() {
      clearTimeout(expiryTimer);
      pendingLink = null;
      link.removeAttribute('href');
    }

    function updateControls() {
      const busy = Boolean(controller);
      const canLink = status?.available && status.enabled;
      create.hidden = !canLink || status.linked;
      disconnect.hidden = !status?.linked;
      pair.hidden = !pendingLink || !canLink || status.linked;
      create.textContent = pendingLink ? 'Yeni bağlantı oluştur' : 'Bağlantı oluştur';
      create.disabled = disconnect.disabled = refresh.disabled = retryButton.disabled = busy;
      if (!form) return;
      save.disabled = form.elements.enabled.disabled = busy;
      for (const key of eventKeys) {
        const blocked = status?.platformEvents?.[key] !== true;
        const input = form.elements[key];
        const policy = select(`#telegram-policy-${key}`);
        input.disabled = busy || blocked;
        policy.hidden = !blocked;
        if (blocked) input.setAttribute('aria-describedby', policy.id);
        else input.removeAttribute('aria-describedby');
      }
    }

    function applyStatus(next, replaceSettings = false) {
      if ([next?.available, next?.enabled, next?.linked].some(value => typeof value !== 'boolean')) {
        throw new Error('Geçerli bir Telegram durumu alınamadı.');
      }
      status = next;
      if (!next.available || !next.enabled || next.linked) clearPair();
      content.hidden = false;
      badge.textContent = next.linked ? 'Bağlı' : 'Bağlı değil';
      badge.classList.toggle('confirmed', next.linked);
      description.textContent = !next.available ? 'Telegram şu anda Hallet’te kullanılamıyor.' :
        !next.enabled ? 'İşletme Telegram bildirimlerini kapattı.' :
        next.linked ? 'Etkin bildirimler bağladığınız Telegram hesabına gönderilir.' :
        'Bildirimleri almak için Telegram hesabınızı tek kullanımlık bağlantıyla bağlayın.';
      if (form && (!changed || replaceSettings)) {
        form.elements.enabled.checked = next.enabled;
        for (const key of eventKeys) form.elements[key].checked = next.events?.[key] === true;
        changed = false;
      }
    }

    async function run(handler, onError, after = () => {}) {
      if (controller) return;
      const active = new AbortController();
      controller = active;
      updateControls();
      try {
        await handler(active.signal);
      } catch (error) {
        if (!active.signal.aborted) onError(error.message);
      } finally {
        if (controller === active) {
          controller = null;
          updateControls();
          after();
        }
      }
    }

    function showInitial() {
      if (controller || status) return;
      const retryFocused = document.activeElement === retryButton;
      retry.hidden = true;
      skeleton.hidden = false;
      loadMessage.textContent = 'Telegram yükleniyor.';
      return run(async signal => {
        const next = await request(path, {signal});
        if (signal.aborted) return;
        applyStatus(next);
        loadMessage.textContent = 'Telegram durumu yüklendi.';
      }, () => {
        retry.hidden = false;
        loadMessage.textContent = '';
      }, () => {
        skeleton.hidden = true;
        if (retryFocused && document.activeElement === document.body) {
          (status ? (form?.elements.enabled || refresh) : retryButton).focus({preventScroll:true});
        }
      });
    }

    function pairingAction(source, handler, nextFocus, loadingMessage) {
      if (controller) return;
      const focused = document.activeElement === source;
      const showSkeleton = Boolean(loading && loadingMessage);
      linkError.textContent = feedback.textContent = '';
      if (showSkeleton) {
        content.hidden = true;
        skeleton.hidden = false;
        loadMessage.textContent = loadingMessage;
      }
      let failure = '';
      return run(handler, message => { failure = message; }, () => {
        if (showSkeleton) {
          skeleton.hidden = true;
          content.hidden = false;
          loadMessage.textContent = '';
        }
        linkError.textContent = failure;
        if (focused && (document.activeElement === source || document.activeElement === document.body)) {
          (failure ? source : nextFocus()).focus({preventScroll:true});
        }
      });
    }

    retryButton.onclick = showInitial;
    refresh.onclick = () => pairingAction(refresh, async signal => {
      const next = await request(path, {signal});
      if (signal.aborted) return;
      applyStatus(next);
      feedback.textContent = next.linked ? 'Telegram hesabınız bağlı.' :
        pendingLink ? 'Bağlantı henüz tamamlanmadı.' : 'Bağlantı durumu güncellendi.';
    }, () => refresh, pendingLink ? 'Telegram bağlantısı kontrol ediliyor.' : '');

    create.onclick = () => pairingAction(create, async signal => {
      clearPair();
      updateControls();
      const next = await request(`${path}/link`, {method:'POST', body:{}, signal});
      if (signal.aborted) return;
      const expiresAt = Date.parse(next?.expiresAt);
      if (typeof next?.link !== 'string' || next.link.trim() !== next.link ||
        !/^https:\/\/t\.me\/[A-Za-z0-9_]{3,64}\?start=[A-Za-z0-9_-]{1,64}$/.test(next.link) ||
        !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
        throw new Error('Geçerli bir Telegram bağlantısı alınamadı.');
      }
      pendingLink = next.link;
      link.href = pendingLink;
      expiry.textContent = `Bağlantının süresi saat ${clock.format(expiresAt)} itibarıyla dolacak.`;
      expiryTimer = setTimeout(() => {
        const focused = document.activeElement === link;
        clearPair();
        updateControls();
        feedback.textContent = 'Bağlantının süresi doldu. Yeni bir bağlantı oluşturabilirsiniz.';
        if (focused && !create.disabled) create.focus({preventScroll:true});
      }, expiresAt - Date.now());
      feedback.textContent = 'Tek kullanımlık Telegram bağlantısı hazır.';
    }, () => link, 'Telegram bağlantısı hazırlanıyor.');

    disconnect.onclick = () => pairingAction(disconnect, async signal => {
      const next = await request(`${path}/link`, {method:'DELETE', body:{}, signal});
      if (signal.aborted) return;
      applyStatus(next);
      feedback.textContent = 'Telegram bağlantısı kaldırıldı.';
    }, () => create.hidden ? refresh : create, 'Telegram bağlantısı kaldırılıyor.');

    if (form) {
      form.onchange = () => { changed = true; saved.textContent = saveError.textContent = ''; };
      form.onsubmit = event => {
        event.preventDefault();
        const focused = document.activeElement === save;
        saved.textContent = saveError.textContent = '';
        const events = Object.fromEntries(eventKeys.map(key => [key, status.platformEvents?.[key] === true ?
          form.elements[key].checked : status.events?.[key] === true]));
        const body = {enabled:form.elements.enabled.checked, events};
        return run(async signal => {
          const next = await request(path, {method:'PUT', body, signal});
          if (signal.aborted) return;
          applyStatus(next, true);
          saved.textContent = 'Telegram ayarları kaydedildi.';
        }, message => { saveError.textContent = message; }, () => {
          if (focused && document.activeElement === document.body) save.focus({preventScroll:true});
        });
      };
    }

    function clear() {
      controller?.abort();
      controller = null;
      status = null;
      changed = false;
      clearPair();
      content.hidden = retry.hidden = skeleton.hidden = true;
      loadMessage.textContent = feedback.textContent = linkError.textContent = '';
      if (form) saved.textContent = saveError.textContent = '';
    }

    return {load:showInitial, clear};
  }

  globalThis.halletTelegram = {mount};
})();
