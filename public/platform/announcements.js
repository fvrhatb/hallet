(() => {
  'use strict';
  const canEdit = () => globalThis.halletPlatformCan?.('duyurular', 'write') !== false;

  const audiences = {
    business: 'İşletme yöneticileri',
    staff: 'Personel',
    customer: 'Üyeler'
  };
  const maxTargets = 100;
  const dateFormat = new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul'
  });
  const numberFormat = new Intl.NumberFormat('tr-TR');
  const nameList = new Intl.ListFormat('tr', {type: 'conjunction'});
  const element = name => document.getElementById('announcements-' + name);

  function node(tag, className, title) {
    const value = document.createElement(tag);
    if (className) value.className = className;
    if (title) value.textContent = title;
    return value;
  }

  function button(title) {
    const value = node('button', 'button', title);
    value.type = 'button';
    return value;
  }

  function makeTime(value) {
    const date = new Date(value);
    if (!value || !Number.isFinite(date.getTime())) return document.createTextNode('Tarih bilinmiyor');
    const time = node('time', '', dateFormat.format(date));
    time.dateTime = date.toISOString();
    return time;
  }

  async function publishIdentity(body) {
    const value = new TextEncoder().encode(JSON.stringify(body));
    const digest = await crypto.subtle.digest('SHA-256', value);
    const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    const storageKey = 'hallet-announcement-publish:' + fingerprint;
    let requestId = crypto.randomUUID();
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(saved || '')) requestId = saved;
      else sessionStorage.setItem(storageKey, requestId);
    } catch { /* A new key is safe when storage access is unavailable. */ }
    return {requestId, storageKey};
  }

  function create({request, onExpired}) {
    const form = element('form');
    const rows = element('rows');
    const editor = element('editor');
    const dialog = element('dialog');
    const audienceFilter = element('audience-filter');
    const statusFilter = element('status-filter');
    const scope = element('target');
    const search = element('business-search');
    const businesses = element('businesses');
    const businessesMore = element('businesses-more');
    const selectedList = element('selected');
    const selected = new Map();
    let started = false;
    let readRequest;
    let pickerRequest;
    let writeRequest;
    let nextCursor;
    let failedCursor;
    let pickerCursor;
    let pickerQuery = '';
    let pendingAction;

    const announce = (name, title = '') => { element(name).textContent = title; };
    const activeAudience = () => form.elements.audience.value;

    function showEditor(show, focus = true) {
      if (show && !canEdit()) return;
      editor.hidden = !show;
      element('new').setAttribute('aria-expanded', String(show));
      if (show && focus) element('editor-title').focus();
      if (!show && focus) element('new').focus();
      if (show) syncScope();
    }

    function syncScope() {
      const audience = activeAudience();
      const allLabel = audience === 'customer' ? 'Tüm üyeler' : 'Tüm işletmeler';
      scope.options[0].textContent = allLabel;
      const specific = scope.value === 'selected';
      const picker = element('picker');
      const wasHidden = picker.hidden;
      picker.hidden = !specific;
      const description = audience === 'customer'
        ? (specific ? 'Seçili işletmelerden Hallet hesabıyla randevu almış üyeler duyuruyu görür.' : 'Üyeler duyuruyu müşteri hesabında görür.')
        : audience === 'staff' ? 'Duyuru kapsam dahilindeki işletmelerin personel panelinde görünür.'
          : 'Duyuru kapsam dahilindeki işletmelerin yönetim panelinde görünür.';
      announce('scope-hint', description);
      announce('form-error');
      if (specific && wasHidden) void loadBusinesses(search.value.trim());
    }

    function refreshSelection() {
      selectedList.replaceChildren();
      announce('selection-count', String(selected.size));
      selectedList.hidden = selected.size === 0;
      for (const business of selected.values()) {
        const item = node('li');
        const remove = button(business.name + ' ×');
        remove.setAttribute('aria-label', business.name + ' seçimini kaldır');
        remove.addEventListener('click', () => {
          selected.delete(business.id);
          announce('form-error');
          refreshSelection();
          const same = Array.from(businesses.querySelectorAll('input')).find(control => control.value === business.id);
          (same || search).focus();
        });
        item.append(remove);
        selectedList.append(item);
      }
      for (const control of businesses.querySelectorAll('input')) control.checked = selected.has(control.value);
    }

    function addBusiness(business) {
      if (!business.active) return;
      const item = node('li');
      const label = node('label', 'announcement-business');
      const check = node('input');
      check.type = 'checkbox';
      check.value = String(business.id);
      check.checked = selected.has(check.value);
      label.append(check, node('span', '', business.name));
      item.append(label);
      businesses.append(item);

      check.addEventListener('change', () => {
        announce('form-error');
        if (check.checked && selected.size >= maxTargets) {
          check.checked = false;
          announce('form-error', 'Bir duyuruda en fazla 100 işletme seçebilirsin.');
          return;
        }
        if (check.checked) selected.set(check.value, {...business, id: check.value});
        else selected.delete(check.value);
        refreshSelection();
      });
    }

    async function loadBusinesses(query, before = null) {
      if (!canEdit()) return;
      pickerRequest?.abort();
      const controller = pickerRequest = new AbortController();
      const params = new URLSearchParams({section:'duyurular'});
      if (query) params.set('q', query);
      if (before) params.set('before', before);
      else businesses.replaceChildren();
      pickerQuery = query;
      pickerCursor = null;
      businesses.hidden = !businesses.children.length;
      businessesMore.hidden = true;
      businesses.setAttribute('aria-busy', 'true');
      announce('picker-status', 'İşletmeler yükleniyor…');
      try {
        const result = await request('/business-options?' + params, {signal: controller.signal});
        if (pickerRequest !== controller) return;
        result.businesses.forEach(addBusiness);
        pickerCursor = result.nextCursor;
        businesses.hidden = !businesses.children.length;
        businessesMore.textContent = 'Daha fazla işletme';
        businessesMore.hidden = !pickerCursor;
        announce('picker-status', businesses.hidden ? 'Bu sayfada seçilebilir işletme bulunamadı.' : '');
      } catch (error) {
        if (pickerRequest !== controller || onExpired(error)) return;
        announce('picker-status', error.publicMessage || 'İşletmeler yüklenemedi. Tekrar dene.');
        pickerCursor = before;
        businessesMore.textContent = 'Tekrar dene';
        businessesMore.hidden = !before;
      } finally {
        if (pickerRequest === controller) {
          pickerRequest = null;
          businesses.setAttribute('aria-busy', 'false');
        }
      }
    }

    function entry(item) {
      const row = node('li', 'announcement-row');
      const head = node('div', 'announcement-row-head');
      const audience = Object.hasOwn(audiences, item.audience) ? audiences[item.audience] : 'Hedef kitle';
      const archived = Boolean(item.archivedAt);
      const status = node('span', 'badge ' + (archived ? 'announcement-archived' : 'announcement-published'), archived ? 'Arşivde' : 'Yayında');
      const title = node('h3', '', item.title);
      title.tabIndex = -1;
      head.append(title, status, node('span', 'badge', audience));
      const state = node('p', 'announcement-meta');
      const targets = (item.targets || []).map(target => target.name);
      const audienceScope = item.targetMode === 'selected'
        ? (targets.length ? numberFormat.format(targets.length) + ' işletme' : 'Seçili işletme kalmadı')
        : item.audience === 'customer' ? 'Tüm üyeler' : 'Tüm işletmeler';
      state.append(audienceScope, ' · ', makeTime(item.publishedAt));
      if (item.publishedBy) state.append(' · ', item.publishedBy);
      row.append(head, state, node('p', 'announcement-message', item.body));
      if (targets.length) {
        const detail = node('details', 'announcement-targets');
        detail.append(node('summary', '', 'Hedef işletmeler'), node('p', 'announcement-meta', nameList.format(targets)));
        row.append(detail);
      }
      if (archived) {
        const archivedMeta = node('p', 'announcement-meta');
        archivedMeta.append('Yayından kaldırıldı · ', makeTime(item.archivedAt));
        if (item.archivedBy) archivedMeta.append(' · ', item.archivedBy);
        row.append(archivedMeta);
      } else if (canEdit()) {
        const actions = node('div', 'announcement-actions');
        const archive = button('Yayından kaldır');
        archive.setAttribute('aria-label', 'Yayından kaldır · ' + item.title);
        archive.addEventListener('click', () => confirmAction({
          kind: 'archive', id: item.id, title: item.title, trigger: archive,
          details: 'Bu duyuru alıcı panellerinden kalkacak ve duyuru geçmişinde kalacak.'
        }));
        actions.append(archive);
        row.append(actions);
      }
      return row;
    }

    async function load(before = null, focus = false) {
      readRequest?.abort();
      const controller = readRequest = new AbortController();
      const audience = audienceFilter.value;
      const status = statusFilter.value;
      const params = new URLSearchParams({audience, status});
      if (before) params.set('before', before);
      else rows.replaceChildren();
      for (const name of ['empty', 'error', 'footer']) element(name).hidden = true;
      rows.hidden = !rows.children.length;
      const loading = element('loading');
      loading.toggleAttribute('data-append', Boolean(before));
      loading.hidden = false;
      element('results').setAttribute('aria-busy', 'true');
      announce('list-status', before ? 'Diğer duyurular yükleniyor…' : 'Duyurular yükleniyor…');
      try {
        const result = await request('/announcements?' + params, {signal: controller.signal});
        if (readRequest !== controller) return;
        const first = rows.children.length;
        for (const current of result.announcements) rows.append(entry(current));
        nextCursor = result.nextCursor;
        failedCursor = null;
        rows.hidden = !rows.children.length;
        element('empty').hidden = !rows.hidden;
        element('footer').hidden = !nextCursor;
        const filtered = audience !== 'all' || status !== 'all';
        announce('empty-text', filtered ? 'Bu filtrelere uyan duyuru yok.' : 'İlk duyurunu yayınladığında burada görünecek.');
        element('empty-new').hidden = filtered || !canEdit();
        announce('list-status', numberFormat.format(rows.children.length) + ' duyuru gösteriliyor.');
        if (focus) (rows.children[first]?.querySelector('h3') || element('list-title')).focus();
      } catch (error) {
        if (readRequest !== controller || onExpired(error)) return;
        failedCursor = before;
        element('error').hidden = false;
        announce('list-status');
        announce('error-text', error.publicMessage || 'Duyuru geçmişi yüklenemedi.');
        if (focus) element('retry').focus();
      } finally {
        if (readRequest === controller) {
          readRequest = null;
          loading.hidden = true;
          element('results').setAttribute('aria-busy', 'false');
        }
      }
    }

    function confirmAction(action) {
      if (!canEdit() || writeRequest || dialog.open) return;
      pendingAction = action;
      const publish = action.kind === 'publish';
      announce('confirm-title', publish ? 'Duyuruyu yayınla' : 'Duyuruyu yayından kaldır');
      announce('confirm-target', action.details);
      announce('confirm-subject', action.title);
      announce('confirm-body', publish ? action.body.body : '');
      announce('confirm-error');
      element('confirm').textContent = publish ? 'Yayını onayla' : 'Yayından kaldır';
      dialog.showModal();
    }

    function askPublish(event) {
      event.preventDefault();
      if (!canEdit()) return;
      const values = new FormData(form);
      const title = values.get('title').trim();
      const body = values.get('body').trim();
      const audience = activeAudience();
      const targetMode = scope.value;
      const businessIds = targetMode === 'selected' ? Array.from(selected.keys()).sort() : [];
      if (!title || !body) {
        announce('form-error', 'Başlık ve duyuru metnini doldur.');
        element(!title ? 'subject' : 'message').focus();
        return;
      }
      if (targetMode === 'selected' && !businessIds.length) {
        announce('form-error', 'En az bir işletme seç.');
        search.focus();
        return;
      }
      const selectedText = numberFormat.format(businessIds.length) + ' seçili işletme';
      const labels = {
        business: targetMode === 'all' ? 'Tüm işletmelerin yönetim panelinde' : selectedText + ' yönetim panelinde',
        staff: targetMode === 'all' ? 'Tüm işletmelerin personel panelinde' : selectedText + ' personelinin panelinde',
        customer: targetMode === 'all' ? 'Tüm üyelerin müşteri hesabında' : selectedText + ' üzerinden randevu almış üyelerin müşteri hesabında'
      };
      confirmAction({kind: 'publish', title, body: {title, body, audience, targetMode, businessIds},
        details: labels[audience] + ' yayınlanacak.', trigger: element('preview')});
    }

    function setConfirmPending(kind) {
      const pending = Boolean(kind);
      element('confirm').disabled = element('cancel').disabled = pending;
      element('confirm-actions').hidden = pending;
      element('confirm-loading').hidden = !pending;
      const progress = element('confirm-progress');
      progress.textContent = !pending ? '' : kind === 'publish' ? 'Duyuru yayınlanıyor…' : 'Duyuru yayından kaldırılıyor…';
      if (pending) progress.focus({preventScroll:true});
    }

    async function commit() {
      if (!canEdit() || !pendingAction || writeRequest) return;
      const action = pendingAction;
      const controller = writeRequest = new AbortController();
      announce('confirm-error');
      setConfirmPending(action.kind);
      try {
        const publish = action.kind === 'publish';
        if (publish) {
          action.identity ??= await publishIdentity(action.body);
          if (writeRequest !== controller) return;
          await request('/announcements', {body: {...action.body, requestId: action.identity.requestId}, signal: controller.signal});
          try { sessionStorage.removeItem(action.identity.storageKey); } catch { /* Storage can be unavailable. */ }
        } else {
          await request('/announcements/' + encodeURIComponent(action.id) + '/archive', {body: {}, signal: controller.signal});
        }
        if (writeRequest !== controller) return;
        if (publish) {
          resetEditor();
          audienceFilter.value = action.body.audience;
          statusFilter.value = 'published';
        }
        pendingAction = null;
        if (dialog.open) dialog.close();
        announce('notice', publish ? 'Duyuru yayınlandı.' : 'Duyuru yayından kaldırıldı ve arşive alındı.');
        element('list-title').focus();
        void load();
      } catch (error) {
        if (writeRequest !== controller || onExpired(error)) return;
        announce('confirm-error', error.publicMessage || 'İşlem tamamlanamadı. Tekrar dene.');
      } finally {
        if (writeRequest === controller) {
          writeRequest = null;
          setConfirmPending();
          if (dialog.open) element('confirm').focus({preventScroll:true});
        }
      }
    }

    function resetEditor() {
      pickerRequest?.abort();
      pickerRequest = null;
      pickerCursor = null;
      pickerQuery = '';
      form.reset();
      search.value = '';
      businesses.replaceChildren();
      businesses.setAttribute('aria-busy', 'false');
      businesses.hidden = businessesMore.hidden = true;
      announce('picker-status');
      selected.clear();
      refreshSelection();
      syncScope();
      showEditor(false, false);
    }

    function filterChanged() {
      announce('notice');
      void load();
    }

    element('new').addEventListener('click', () => showEditor(editor.hidden));
    element('empty-new').addEventListener('click', () => showEditor(true));
    element('close-editor').addEventListener('click', () => showEditor(false));
    form.addEventListener('submit', askPublish);
    form.addEventListener('change', event => {
      if (event.target.name === 'audience' || event.target === scope) syncScope();
    });
    form.addEventListener('input', event => {
      if (event.target.matches('textarea, input[type="text"]')) announce('form-error');
    });
    const searchBusinesses = () => void loadBusinesses(search.value.trim());
    element('search-button').addEventListener('click', searchBusinesses);
    search.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        searchBusinesses();
      }
    });
    businessesMore.addEventListener('click', () => { if (pickerCursor) void loadBusinesses(pickerQuery, pickerCursor); });
    element('refresh').addEventListener('click', filterChanged);
    audienceFilter.addEventListener('change', filterChanged);
    statusFilter.addEventListener('change', filterChanged);
    element('retry').addEventListener('click', () => void load(failedCursor, true));
    element('more').addEventListener('click', () => { if (!readRequest && nextCursor) void load(nextCursor, true); });
    element('cancel').addEventListener('click', () => { if (!writeRequest) dialog.close(); });
    element('confirm').addEventListener('click', () => void commit());
    dialog.addEventListener('keydown', event => { if (writeRequest && event.key === 'Escape') event.preventDefault(); });
    dialog.addEventListener('cancel', event => { if (writeRequest) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      // A successful action or session reset clears the pending action before closing.
      const trigger = pendingAction?.trigger;
      pendingAction = null;
      if (trigger?.isConnected) trigger.focus();
    });

    return {
      open() {
        element('new').hidden = !canEdit();
        if (started) return;
        started = true;
        void load();
      },
      clear() {
        readRequest?.abort();
        writeRequest?.abort();
        readRequest = writeRequest = null;
        nextCursor = failedCursor = null;
        pendingAction = null;
        if (dialog.open) dialog.close();
        setConfirmPending();
        started = false;
        rows.replaceChildren();
        audienceFilter.value = statusFilter.value = 'all';
        for (const name of ['rows', 'loading', 'empty', 'error', 'footer']) element(name).hidden = true;
        element('results').setAttribute('aria-busy', 'false');
        announce('notice');
        announce('list-status');
        resetEditor();
      }
    };
  }

  globalThis.halletPlatformAnnouncements = {create};
})();
