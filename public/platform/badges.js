'use strict';

(() => {
  const canEdit = () => globalThis.halletPlatformCan?.('rozetler', 'write') !== false;
  const node = (tag, className, text) => {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (text) item.textContent = text;
    return item;
  };
  const idPattern = /^[1-9]\d{0,19}$/;
  const titles = new Map([
    ['automatic', 'Otomatik kazanım'], ['manual', 'Yönetim verdi'], ['legacy', 'Önceden verilmiş']
  ]);
  const tenure = globalThis.halletMembershipMilestones.map(level => ({
    ...level, code:'tenure-' + level.months, kind:level.months + ' ay kıdem'
  }));
  const special = globalThis.halletSpecialBadges;
  const catalog = new Map([...tenure, ...special].map(badge => [badge.code, badge]));
  const timestamp = new Intl.DateTimeFormat('tr-TR', {
    dateStyle:'medium', timeStyle:'short', timeZone:'Europe/Istanbul'
  });
  const report = (element, message) => {
    element.textContent = message;
    element.hidden = !message;
  };

  function icon(name) {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    const use = document.createElementNS(namespace, 'use');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('viewBox', '0 0 24 24');
    use.setAttribute('href', '#icon-' + name);
    svg.append(use);
    return svg;
  }

  function time(value) {
    const date = new Date(value);
    if (!value || !Number.isFinite(+date)) return document.createTextNode('—');
    const element = node('time', '', timestamp.format(date));
    element.dateTime = date.toISOString();
    return element;
  }

  function art(badge) {
    if (badge.months) return globalThis.halletBadgeArt.medal(badge.months);
    const mark = node('span', 'special-badge-mark ' + badge.code, badge.mark);
    mark.setAttribute('aria-hidden', 'true');
    return mark;
  }

  function actionButton(label, className = 'button') {
    const button = node('button', className, label);
    button.type = 'button';
    return button;
  }

  function rosterBadge(state) {
    const badge = catalog.get(state.code);
    const element = node('span', 'badge-roster-mark' + (state.visible ? '' : ' is-revoked'));
    const label = badge.name + (state.visible ? '' : ' · geri alındı');
    element.title = label;
    element.append(art(badge), node('span', 'sr-only', label));
    return element;
  }

  function group(title, entries, card) {
    const section = node('section', 'badge-group');
    const heading = node('h3', '', title);
    const list = node('ul', 'badge-card-grid');
    for (const badge of entries) list.append(card(badge));
    section.append(heading, list);
    return section;
  }

  function cardHeader(badge) {
    const header = node('div', 'badge-card-header');
    const identity = node('div', 'badge-card-identity');
    identity.append(node('span', 'badge-kind', badge.kind), node('h4', '', badge.name));
    header.append(art(badge), identity);
    return header;
  }

  function guideCard(badge) {
    const card = node('li', 'badge-card');
    card.append(cardHeader(badge), node('p', 'badge-card-description', badge.description));
    return card;
  }

  function detailSkeleton() {
    const line = () => node('span', 'booking-sheen');
    const copy = () => {
      const element = node('div', 'badge-skeleton-copy');
      element.append(line(), line());
      return element;
    };
    const skeleton = node('div', 'badge-panel badge-detail-skeleton loading-sheen');
    skeleton.setAttribute('aria-hidden', 'true');
    const header = node('div', 'badge-selection-header');
    header.append(copy(), node('span', 'booking-sheen badge-skeleton-back'));
    const card = node('div', 'badge-card');
    const cardHead = node('div', 'badge-card-header');
    cardHead.append(node('span', 'booking-sheen badge-skeleton-mark'), copy());
    card.append(cardHead, line(), line());
    const grid = node('div', 'badge-card-grid');
    grid.append(card, card.cloneNode(true));
    const group = node('div', 'badge-group');
    group.append(line(), grid);
    skeleton.append(header, group, group.cloneNode(true));
    return skeleton;
  }

  function create({request, onExpired}) {
    const el = name => document.getElementById('badges-' + name);
    const list = el('businesses');
    const detail = el('detail');
    const dialog = el('dialog');
    const reason = el('reason');
    const businesses = new Map();
    let active = false;
    let query = '';
    let cursor = null;
    let failedCursor = null;
    let selected = null;
    let selection = null;
    let listRequest;
    let detailRequest;
    let mutationRequest;
    let operation;

    el('catalog').append(group('Kıdem rozetleri', tenure, guideCard), group('Özel rozetler', special, guideCard));

    function rosterRow(business) {
      const row = node('li', 'badge-roster-row');
      const button = actionButton('', 'badge-roster-button');
      button.dataset.business = business.id;
      button.setAttribute('aria-controls', 'badges-detail');
      button.setAttribute('aria-pressed', String(selected === business.id));
      const identity = node('span', 'badge-roster-identity');
      identity.append(node('strong', '', business.name), node('span', 'muted', 's/' + business.slug));
      const status = node('span', 'badge-state', business.active ? 'Aktif' : 'Pasif');
      status.dataset.tone = business.active ? 'good' : 'quiet';
      const marks = node('span', 'badge-roster-marks');
      const badges = (business.badges || []).filter(badge => catalog.has(badge.code));
      marks.append(...badges.map(rosterBadge));
      if (!badges.length) marks.append(node('span', 'muted', 'Rozet yok'));
      button.append(identity, status, marks);
      button.addEventListener('click', () => {
        if (selected === business.id) clearSelection();
        else void loadDetail(business.id, true);
      });
      row.append(button);
      return row;
    }

    function renderRoster(preferredId) {
      list.replaceChildren(...[...businesses.values()].map(rosterRow));
      list.hidden = !businesses.size;
      if (preferredId) rowButton(preferredId)?.focus();
    }

    function rowButton(id) {
      if (!idPattern.test(id || '')) return null;
      return list.querySelector('[data-business="' + id + '"]');
    }

    function markSelection() {
      for (const button of list.querySelectorAll('[data-business]')) {
        button.setAttribute('aria-pressed', String(button.dataset.business === selected));
      }
    }

    async function loadBusinesses(before = null, focusNext = false) {
      listRequest?.abort();
      const controller = listRequest = new AbortController();
      if (!before) {
        businesses.clear();
        cursor = null;
        renderRoster();
      }
      failedCursor = before;
      list.setAttribute('aria-busy', 'true');
      el('list-loading').hidden = Boolean(before);
      el('list-empty').hidden = true;
      el('list-error').hidden = true;
      el('more').setAttribute('aria-disabled', 'true');
      if (!before) el('pagination').hidden = true;
      const params = new URLSearchParams();
      if (query) params.set('q', query);
      if (before) params.set('before', before);
      try {
        const response = await request('/badges' + (params.size ? '?' + params : ''), {signal:controller.signal});
        if (listRequest !== controller || controller.signal.aborted) return;
        let firstId = null;
        for (const business of response.businesses) {
          if (!businesses.has(business.id)) firstId ??= business.id;
          businesses.set(business.id, business);
        }
        cursor = response.nextCursor || null;
        if (selection && businesses.has(selection.business.id)) {
          const {business,badges} = selection;
          businesses.set(business.id, {...business,badges:badges.filter(badge => badge.visible || badge.override === 'revoked')});
        }
        renderRoster(focusNext ? firstId : null);
        if (!businesses.size) report(el('list-empty'), query ? 'Aramana uyan işletme bulunamadı.' : 'Henüz işletme bulunamadı.');
        el('pagination').hidden = !cursor;
        el('directory-status').textContent = businesses.size ? businesses.size + ' işletme gösteriliyor.' : '';
      } catch (error) {
        if (listRequest !== controller || controller.signal.aborted || onExpired(error)) return;
        report(el('list-error-text'), error.publicMessage || 'İşletmeler yüklenemedi.');
        el('list-error').hidden = false;
        el('pagination').hidden = true;
        if (focusNext) el('list-retry').focus();
      } finally {
        if (listRequest === controller) {
          listRequest = null;
          el('list-loading').hidden = true;
          el('more').removeAttribute('aria-disabled');
          list.setAttribute('aria-busy', 'false');
        }
      }
    }

    function badgeCard(badge, data) {
      const card = node('li', 'badge-card');
      const current = data || {};
      if (current.visible) card.dataset.visible = '';
      if (current.override === 'revoked') card.dataset.revoked = '';
      const state = node('span', 'badge-state', current.visible ? 'Görünür' : current.override === 'revoked' ? 'Geri alındı' : 'Henüz yok');
      state.dataset.tone = current.visible ? 'good' : current.override === 'revoked' ? 'warning' : 'quiet';
      const states = node('div', 'badge-card-states');
      states.append(state);
      if (titles.has(current.source)) states.append(node('span', 'badge-origin', titles.get(current.source)));
      card.append(cardHeader(badge), states, node('p', 'badge-card-description', badge.description));
      if (current.reason) card.append(node('p', 'badge-card-reason', current.reason));
      if (canEdit() && (current.canGrant || current.canRevoke)) {
        const controls = node('div', 'badge-card-actions');
        const action = current.canRevoke ? 'revoke' : 'grant';
        const label = action === 'revoke' ? 'Geri al' : current.override === 'revoked' ? 'Yeniden ver' : 'Rozet ver';
        const button = actionButton(label, 'button badge-card-action');
        button.dataset.code = badge.code;
        button.setAttribute('aria-label', badge.name + ' · ' + label);
        button.addEventListener('click', () => showOperation(badge, current, action, button));
        controls.append(button);
        card.append(controls);
      } else if (badge.code === 'early-supporter' && !current.visible && !current.canGrant) {
        card.append(node('p', 'badge-card-description', 'Bu rozet yalnızca kampanya koşullarını sağlayan işletmelere verilir.'));
      }
      return card;
    }

    function auditHistory(history) {
      const section = node('section', 'badge-panel badge-audit');
      const header = node('div', 'badge-section-heading');
      const heading = node('h3', '', 'Rozet geçmişi');
      header.append(heading);
      section.append(header);
      if (!history.length) {
        section.append(node('p', 'badge-feedback muted', 'Henüz bu işletme için yönetim işlemi yapılmamış.'));
        return section;
      }
      const list = node('ol', 'badge-audit-list');
      for (const entry of history) {
        const item = node('li', 'badge-audit-row');
        const mark = node('span', 'badge-audit-icon');
        mark.append(icon(entry.action === 'revoke' ? 'history' : 'medal'));
        const value = node('div', 'badge-audit-entry');
        const action = entry.action === 'revoke' ? 'geri alındı' : 'verildi';
        const metadata = node('p', 'badge-audit-meta muted');
        metadata.append(time(entry.createdAt), ' · ', entry.actorEmail || 'Hallet Yönetim');
        value.append(node('strong', '', (catalog.get(entry.code)?.name || entry.code) + ' ' + action), metadata,
          node('p', 'badge-audit-reason', entry.reason));
        item.append(mark, value);
        list.append(item);
      }
      section.append(list);
      return section;
    }

    function renderDetail(response) {
      selection = response;
      const {business,badges,history} = response;
      const indexed = new Map(badges.map(badge => [badge.code,badge]));
      const panel = node('section', 'badge-panel badge-catalog');
      const header = node('div', 'badge-selection-header');
      const headText = node('div', 'badge-selection-copy');
      const heading = node('h2', '', business.name);
      heading.id = 'badges-business-title';
      heading.tabIndex = -1;
      const count = badges.filter(badge => badge.visible).length;
      headText.append(heading, node('p', 'muted', count + ' görünür rozet · s/' + business.slug));
      const next = actionButton('Seçimi kaldır', 'button badge-desktop-back');
      next.addEventListener('click', clearSelection);
      header.append(headText, next);
      panel.setAttribute('aria-labelledby', heading.id);
      const card = badge => badgeCard(badge, indexed.get(badge.code));
      panel.append(header, group('Kıdem rozetleri',tenure,card), group('Özel rozetler',special,card));
      detail.replaceChildren(panel, auditHistory(history));
      detail.hidden = false;
      el('detail-status').hidden = true;
      if (businesses.has(business.id)) {
        businesses.set(business.id,{...business,badges:badges.filter(badge => badge.visible || badge.override === 'revoked')});
        const oldRow = rowButton(business.id)?.closest('li');
        if (oldRow) oldRow.replaceWith(rosterRow(businesses.get(business.id)));
      }
      return heading;
    }

    async function loadDetail(id, focus = false) {
      detailRequest?.abort();
      const controller = detailRequest = new AbortController();
      selection = null;
      selected = id;
      report(el('notice'),'');
      markSelection();
      el('layout').classList.add('has-selection');
      el('back-wrap').hidden = false;
      el('guide').hidden = true;
      detail.setAttribute('aria-busy','true');
      detail.replaceChildren(detailSkeleton());
      detail.hidden = false;
      el('detail-status').hidden = true;
      el('detail-loading').textContent = 'İşletmenin rozetleri yükleniyor…';
      el('detail-error').hidden = true;
      el('detail-retry').hidden = true;
      let heading;
      try {
        const data = await request('/badges/' + encodeURIComponent(id), {signal:controller.signal});
        if (detailRequest !== controller || controller.signal.aborted) return;
        heading = renderDetail(data);
      } catch (error) {
        if (detailRequest !== controller || controller.signal.aborted || onExpired(error)) return;
        detail.hidden = true;
        detail.replaceChildren();
        el('detail-status').hidden = false;
        report(el('detail-error'),error.publicMessage || 'İşletmenin rozetleri yüklenemedi.');
        el('detail-retry').hidden = false;
        if (focus) el('detail-retry').focus();
      } finally {
        if (detailRequest === controller) {
          detailRequest = null;
          detail.setAttribute('aria-busy','false');
          el('detail-loading').textContent = '';
        }
      }
      if (focus) heading?.focus();
    }

    function clearSelection(restoreFocus = true) {
      const previous = selected;
      detailRequest?.abort();
      detailRequest = null;
      selection = selected = null;
      markSelection();
      el('layout').classList.remove('has-selection');
      el('back-wrap').hidden = true;
      el('guide').hidden = false;
      el('detail-status').hidden = true;
      el('detail-loading').textContent = '';
      report(el('notice'),'');
      detail.hidden = true;
      detail.replaceChildren();
      detail.setAttribute('aria-busy','false');
      if (restoreFocus) (rowButton(previous) || el('directory-title')).focus();
    }

    function showOperation(badge,current,action,trigger) {
      if (!canEdit() || mutationRequest || !selection) return;
      const business = selection.business;
      operation = {badge,current,action,trigger,business};
      const revoke = action === 'revoke';
      el('dialog-title').textContent = revoke ? 'Rozeti geri al' : 'Rozet ver';
      el('dialog-copy').textContent = business.name + ' · ' + badge.name + (revoke ? ' rozeti görünümden kaldırılacak.' : ' rozeti görünür olacak.');
      el('submit').textContent = revoke ? 'Rozeti geri al' : 'Rozet ver';
      reason.value = '';
      reason.setCustomValidity('');
      report(el('action-error'),'');
      dialog.showModal();
    }

    function setSaving(saving) {
      el('cancel').disabled = saving;
      el('submit').disabled = saving;
      reason.readOnly = saving;
      el('action-form').setAttribute('aria-busy',String(saving));
    }

    function closeDialog(restoreFocus = true) {
      const trigger = operation?.trigger;
      operation = null;
      setSaving(false);
      if (dialog.open) dialog.close();
      if (restoreFocus && trigger?.isConnected) trigger.focus();
    }

    async function updateBadge(event) {
      event.preventDefault();
      if (!canEdit() || !operation || mutationRequest) return;
      const value = reason.value.trim();
      if (!value) {
        reason.setCustomValidity('İşlem gerekçesini yaz.');
        reason.reportValidity();
        return;
      }
      const {business,badge,current,action} = operation;
      const controller = mutationRequest = new AbortController();
      report(el('action-error'),'');
      setSaving(true);
      try {
        const response = await request('/badges/' + encodeURIComponent(business.id) + '/' + encodeURIComponent(badge.code), {
          method:'PUT', body:{action,reason:value,expectedOverride:current.override ?? null,expectedRevision:current.revision ?? null},
          signal:controller.signal
        });
        if (controller.signal.aborted || mutationRequest !== controller) return;
        closeDialog(false);
        renderDetail(response);
        const text = badge.name + (action === 'revoke' ? ' rozeti geri alındı.' : ' rozeti verildi.');
        report(el('notice'),text);
        el('result').textContent = text;
        (detail.querySelector('[data-code="' + badge.code + '"]') || el('business-title')).focus();
      } catch (error) {
        if (controller.signal.aborted || mutationRequest !== controller || onExpired(error)) return;
        if (error.status === 409) {
          closeDialog(false);
          await loadDetail(business.id,true);
          if (active && selected === business.id) {
            report(el('notice'),error.publicMessage || 'Rozetin durumu değişmiş. Güncel bilgiyi incele ve tekrar dene.');
            el('result').textContent = el('notice').textContent;
          }
        } else {
          report(el('action-error'),error.publicMessage || 'Rozet değişikliği tamamlanamadı. Yeniden dene.');
        }
      } finally {
        if (mutationRequest === controller) {
          mutationRequest = null;
          setSaving(false);
        }
      }
    }

    el('search-form').addEventListener('submit',event => {
      event.preventDefault();
      query = el('search').value.trim();
      clearSelection(false);
      void loadBusinesses();
    });
    el('more').addEventListener('click',() => {if (!listRequest && cursor) void loadBusinesses(cursor,true);});
    el('list-retry').addEventListener('click',() => void loadBusinesses(failedCursor,true));
    el('detail-retry').addEventListener('click',() => {if (selected) void loadDetail(selected,true);});
    el('back').addEventListener('click',() => clearSelection());
    el('cancel').addEventListener('click',() => closeDialog());
    dialog.addEventListener('cancel',event => {
      event.preventDefault();
      if (!mutationRequest) closeDialog();
    });
    reason.addEventListener('input',() => reason.setCustomValidity(''));
    el('action-form').addEventListener('submit',event => void updateBadge(event));

    return {
      open() {
        if (active) return;
        active = true;
        void loadBusinesses();
      },
      clear() {
        active = false;
        if (dialog.open) closeDialog(false);
        mutationRequest?.abort();
        listRequest?.abort();
        listRequest = mutationRequest = null;
        clearSelection(false);
        businesses.clear();
        renderRoster();
        list.setAttribute('aria-busy','false');
        el('list-loading').hidden = true;
        el('list-error').hidden = true;
        el('list-empty').hidden = true;
        el('pagination').hidden = true;
        el('more').removeAttribute('aria-disabled');
        el('search').value = '';
        el('directory-status').textContent = el('result').textContent = '';
        query = '';
        cursor = failedCursor = null;
      }
    };
  }

  globalThis.halletPlatformBadges = {create};
})();
