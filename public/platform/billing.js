(() => {
  'use strict';
  const canEdit = () => globalThis.halletPlatformCan?.('faturalandirma', 'write') !== false;

  const dayFormat = new Intl.DateTimeFormat('tr-TR', {dateStyle: 'medium', timeZone: 'UTC'});
  const timestampFormat = new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul'
  });
  const numberFormat = new Intl.NumberFormat('tr-TR');
  const currencyFormat = new Intl.NumberFormat('tr-TR', {style: 'currency', currency: 'TRY'});
  const methods = {transfer: 'Havale / EFT', cash: 'Nakit', other: 'Diğer'};
  const emptyLists = {
    all: 'Henüz kayıtlı işletme yok.', debt: 'Borcu olan işletme yok.',
    overdue: 'Vadesi geçmiş borcu olan işletme yok.', settled: 'Borcu kapanan işletme yok.'
  };
  const sectionNames = {charges: 'Borç kayıtları', payments: 'Tahsilat geçmişi'};
  const maxAmountMinor = 4_294_967_295;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function button(text, className = 'button', type = 'button') {
    const element = node('button', className, text);
    element.type = type;
    return element;
  }

  function money(value) {
    const minor = BigInt(value);
    const fraction = String(minor % 100n).padStart(2, '0');
    return currencyFormat.formatToParts(minor / 100n)
      .map(part => part.type === 'fraction' ? fraction : part.value).join('');
  }

  function amountMinor(value) {
    const text = value.trim();
    const amount = /^([0-9]{1,3}(?:\.[0-9]{3})+)(?:,([0-9]{1,2}))?$/.exec(text)
      || /^([0-9]+)(?:[,.]([0-9]{1,2}))?$/.exec(text);
    if (!amount) return 0;
    const minor = Number(amount[1].replaceAll('.', '') + (amount[2] || '').padEnd(2, '0'));
    return Number.isSafeInteger(minor) ? minor : 0;
  }

  function date(value, withTime = false) {
    const dateValue = new Date(withTime ? value : `${value}T00:00:00Z`);
    if (!value || Number.isNaN(dateValue.getTime())) return node('span', '', '—');
    const element = node('time', '', (withTime ? timestampFormat : dayFormat).format(dateValue));
    element.dateTime = value;
    return element;
  }

  function fact(title, value, className) {
    const pair = node('div', className);
    const description = node('dd');
    description.append(value);
    pair.append(node('dt', '', title), description);
    return pair;
  }

  function badge(text, state) {
    return node('span', `badge billing-badge-${state}`, text);
  }

  function formField(form, name, title, tag = 'input', attributes = {}) {
    const field = node('div', 'billing-field');
    const control = node(tag);
    Object.assign(control, {id: `${form.id}-${name}`, name}, attributes);
    const label = node('label', '', title);
    label.htmlFor = control.id;
    field.append(label, control);
    form.querySelector('fieldset').append(field);
    return control;
  }

  function detailUrl(id) {
    return `/hallet-admin/faturalandirma/${encodeURIComponent(id)}`;
  }

  function retryState(message) {
    const state = node('div', 'billing-state section-state');
    const error = node('p', 'error-text', message);
    error.role = 'alert';
    const retry = button('Tekrar dene');
    state.append(error, retry);
    return {state, retry, error};
  }

  function loadingState() {
    const state = node('div', 'billing-state section-state loading-sheen');
    state.setAttribute('aria-hidden', 'true');
    state.append(node('div', 'row-placeholder'), node('div', 'row-placeholder'), node('div', 'row-placeholder'));
    return state;
  }

  // The original body lives in the open editor. Keep only its fingerprint and UUID in tab storage.
  async function requestIdentity(path, body, identities) {
    const input = new TextEncoder().encode(JSON.stringify([path, body]));
    const digest = await crypto.subtle.digest('SHA-256', input);
    const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    const key = `hallet-billing-retry:${fingerprint}`;
    if (identities.has(key)) return {key, requestId: identities.get(key)};
    let requestId = crypto.randomUUID();
    try {
      const saved = sessionStorage.getItem(key);
      if (/^[0-9a-f-]{36}$/i.test(saved || '')) requestId = saved;
      else sessionStorage.setItem(key, requestId);
    } catch { /* The open editor also retains the UUID. */ }
    identities.set(key, requestId);
    return {key, requestId};
  }

  function forgetRequest(identity, identities) {
    if (!identity) return;
    identities.delete(identity.key);
    try { sessionStorage.removeItem(identity.key); } catch { /* Storage can be unavailable. */ }
  }

  function create({request, onExpired}) {
    const element = id => document.getElementById(`billing-${id}`);
    const list = element('rows');
    const search = element('search');
    const filters = [...element('view').querySelectorAll('[data-billing-status]')];
    const more = element('more');
    const retry = element('retry');
    const content = element('detail-content');
    let filter = 'all';
    let searchTerm = '';
    let listStarted = false;
    let listRequest = null;
    let nextCursor = null;
    let retryCursor = null;
    let detailId = null;
    let detailRequest = null;
    let writeRequest = null;
    let editor = null;
    let asOf = '';
    const pages = new Map();
    const identities = new Map();

    function setFilter(value) {
      filter = value;
      for (const control of filters) control.setAttribute('aria-pressed', String(control.dataset.billingStatus === value));
    }

    function renderSummary(summary, reportDate) {
      const summaryFields = [
        ['business-count', summary ? numberFormat.format(summary.businessCount) : ''],
        ['debt', summary ? money(summary.debtMinor) : ''],
        ['overdue', summary ? money(summary.overdueMinor) : ''],
        ['paid', summary ? money(summary.paidMinor) : '']
      ];
      for (const [id, formatted] of summaryFields) element(id).textContent = formatted;
      const report = element('date');
      report.hidden = !reportDate;
      report.textContent = reportDate ? date(reportDate).textContent : '';
      report.dateTime = reportDate || '';
    }

    function businessRow(business) {
      const row = node('li', 'billing-row billing-business-row');
      const identity = node('div', 'billing-identity');
      const link = node('a', 'text-link billing-business-link', business.name);
      link.href = detailUrl(business.id);
      identity.append(link, node('p', 'muted billing-small', business.slug));
      if (!business.active) identity.append(badge('Pasif işletme', 'neutral'));
      const figures = node('dl', 'billing-facts');
      figures.append(
        fact('Açık borç', money(business.debtMinor)),
        fact('Vadesi geçen', money(business.overdueMinor), Number(business.overdueMinor) > 0 ? 'billing-figure-overdue' : ''),
        fact('Tahsil edilen', money(business.paidMinor))
      );
      row.append(identity, figures);
      return row;
    }

    async function loadList(before = null, moveFocus = false) {
      listRequest?.abort();
      const controller = listRequest = new AbortController();
      const focusTarget = document.activeElement;
      if (!before) {
        list.replaceChildren();
        list.hidden = true;
        element('summary').setAttribute('aria-busy', 'true');
      }
      nextCursor = retryCursor = null;
      element('results').setAttribute('aria-busy', 'true');
      element('loading').hidden = Boolean(before);
      element('empty').hidden = element('error').hidden = true;
      element('footer').hidden = !before || focusTarget === retry;
      more.setAttribute('aria-disabled', 'true');
      element('status').textContent = before ? 'Diğer işletmeler yükleniyor.' : 'İşletme hesapları yükleniyor.';
      const query = new URLSearchParams({status: filter, q: searchTerm});
      if (before) query.set('before', before);
      try {
        const result = await request(`/billing?${query}`, {signal: controller.signal});
        if (listRequest !== controller) return;
        renderSummary(result.summary, result.asOf);
        const rows = result.businesses.map(businessRow);
        list.append(...rows);
        list.hidden = !list.childElementCount;
        nextCursor = result.nextCursor;
        element('footer').hidden = !nextCursor;
        element('empty').hidden = !list.hidden;
        const emptyMessage = searchTerm ? 'Aramana ve filtrelere uyan işletme bulunamadı.' : emptyLists[filter];
        element('empty-text').textContent = emptyMessage;
        element('reset').hidden = !(searchTerm || filter !== 'all');
        element('status').textContent = list.hidden ? emptyMessage : `${numberFormat.format(list.childElementCount)} işletme gösteriliyor.`;
        if (moveFocus && [focusTarget, document.body].includes(document.activeElement)) {
          (rows[0]?.querySelector('a') || element('list-title')).focus();
        }
      } catch (error) {
        if (listRequest !== controller || onExpired(error)) return;
        const staleCursor = before && error.status === 400;
        retryCursor = staleCursor ? null : before;
        element('error-text').textContent = staleCursor ? 'İşletme listesi değişti. İlk sayfayı yeniden yükle.' :
          error.publicMessage || (before ? 'Diğer işletmeler yüklenemedi.' : 'İşletme hesapları yüklenemedi.');
        element('status').textContent = '';
        element('error').hidden = false;
        element('footer').hidden = true;
        if (moveFocus && [focusTarget, document.body].includes(document.activeElement)) retry.focus();
      } finally {
        if (listRequest === controller) {
          listRequest = null;
          element('loading').hidden = true;
          element('results').setAttribute('aria-busy', 'false');
          element('summary').setAttribute('aria-busy', 'false');
          more.removeAttribute('aria-disabled');
        }
      }
    }

    function updateSearch() {
      const submitted = search.value.trim();
      if (submitted === searchTerm) return;
      searchTerm = submitted;
      void loadList();
    }

    function closeEditor(restoreFocus = false) {
      if (!editor) return;
      const {form, trigger} = editor;
      form.remove();
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-controls');
      editor = null;
      if (restoreFocus) trigger.focus();
    }

    function setEditorState(active, busy) {
      active.form.setAttribute('aria-busy', String(busy));
      active.fields.disabled = busy || Boolean(active.pending);
      active.submit.setAttribute('aria-disabled', String(busy));
      active.cancel.setAttribute('aria-disabled', String(busy));
      active.submit.textContent = busy ? 'Kaydediliyor…' : active.pending ? 'Aynı işlemi tekrar dene' : active.submitLabel;
      active.cancel.textContent = active.pending || active.hasConflict ? 'Kapat ve kayıtları yenile' : 'Vazgeç';
    }

    function dismissEditor(active) {
      if (writeRequest) return;
      if (active.pending || active.hasConflict) {
        void loadDetail(detailId, active.focus);
      } else {
        closeEditor(true);
      }
    }

    function entryButton(label, accessibleName, id) {
      const trigger = button(label, 'button billing-action');
      trigger.id = id;
      trigger.setAttribute('aria-expanded', 'false');
      if (accessibleName) trigger.setAttribute('aria-label', accessibleName);
      return trigger;
    }

    function showEditor(config) {
      if (!canEdit()) return;
      if (writeRequest || editor?.pending) {
        editor?.submit.focus();
        return;
      }
      if (editor?.trigger === config.trigger) {
        closeEditor(true);
        return;
      }
      closeEditor();
      element('detail-notice').textContent = '';
      const form = node('form', 'billing-editor');
      form.id = `${config.trigger.id}-editor`;
      const heading = node('h3', '', config.title);
      heading.id = `${form.id}-title`;
      form.setAttribute('aria-labelledby', heading.id);
      config.trigger.setAttribute('aria-expanded', 'true');
      config.trigger.setAttribute('aria-controls', form.id);
      const fields = node('fieldset');
      const error = node('p', 'error-text billing-write-error');
      error.role = 'alert';
      error.hidden = true;
      const actions = node('div', 'billing-actions');
      const submit = button(config.submitLabel, 'button primary', 'submit');
      const cancel = button('Vazgeç');
      actions.append(submit, cancel);
      form.append(heading);
      if (config.hint) form.append(node('p', 'muted billing-editor-hint', config.hint));
      form.append(fields, error, actions);
      config.host.append(form);

      const active = editor = {...config, form, fields, submit, cancel, error, pending: null, hasConflict: false};
      const readBody = config.buildFields(form);
      cancel.addEventListener('click', () => dismissEditor(active));
      form.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || writeRequest) return;
        event.preventDefault();
        dismissEditor(active);
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (writeRequest || editor !== active) return;
        if (active.pending) {
          void save(active, active.pending);
          return;
        }
        const body = readBody();
        if (body) void save(active, {body});
      });
      fields.querySelector('input, select, textarea').focus();
    }

    function checkedText(control) {
      const value = control.value.trim();
      if (value) return value;
      control.setCustomValidity('Bu alanı doldur.');
      control.reportValidity();
      return null;
    }

    function checkedAmount(control, maximum) {
      const value = amountMinor(control.value);
      if (value > 0 && value <= maximum) return value;
      control.setCustomValidity(value > maximum ? `Tutar en fazla ${money(maximum)} olabilir.` :
        'Sıfırdan büyük bir tutar gir. Örnek: 1250,50');
      control.reportValidity();
      return null;
    }

    function chargeEditor(form) {
      const label = formField(form, 'label', 'Borç açıklaması', 'input', {
        required: true, maxLength: 160, placeholder: 'Örn. Aralık abonelik bedeli'
      });
      const amount = formField(form, 'amount', 'Tutar (₺)', 'input', {
        required: true, inputMode: 'decimal', maxLength: 22, placeholder: 'Örn. 1250,50'
      });
      const dueOn = formField(form, 'dueOn', 'Vade tarihi', 'input', {
        type: 'date', value: asOf, min: '1000-01-01', max: '9999-12-31', required: true
      });
      const note = formField(form, 'note', 'Not (isteğe bağlı)', 'textarea', {
        rows: 2, maxLength: 300, placeholder: 'Örn. Dönem veya referans bilgisi'
      });
      form.addEventListener('input', event => event.target.setCustomValidity(''));
      return () => {
        const description = checkedText(label);
        if (!description) return null;
        const value = checkedAmount(amount, maxAmountMinor);
        return value ? {label: description, amountMinor: value, dueOn: dueOn.value, note: note.value.trim()} : null;
      };
    }

    function paymentEditor(form, charge) {
      const amount = formField(form, 'amount', 'Tahsil edilen tutar (₺)', 'input', {
        required: true, inputMode: 'decimal', maxLength: 22, placeholder: 'Örn. 1250,50'
      });
      const paidOn = formField(form, 'paidOn', 'Tahsilat tarihi', 'input', {
        type: 'date', value: asOf, min: '1000-01-01', max: asOf, required: true
      });
      const method = formField(form, 'method', 'Tahsilat yöntemi', 'select', {required: true});
      method.append(new Option('Yöntem seç', ''));
      for (const [value, label] of Object.entries(methods)) method.append(new Option(label, value));
      const note = formField(form, 'note', 'Not (isteğe bağlı)', 'textarea', {
        rows: 2, maxLength: 300, placeholder: 'Örn. Dekont referansı'
      });
      amount.addEventListener('input', () => amount.setCustomValidity(''));
      return () => {
        const value = checkedAmount(amount, Number(charge.remainingMinor));
        return value ? {chargeId: charge.id, amountMinor: value, paidOn: paidOn.value, method: method.value, note: note.value.trim()} : null;
      };
    }

    function voidEditor(form) {
      const reason = formField(form, 'reason', 'İptal nedeni', 'textarea', {
        required: true, rows: 2, maxLength: 300, placeholder: 'Örn. Çift kayıt girildi'
      });
      reason.addEventListener('input', () => reason.setCustomValidity(''));
      return () => {
        const value = checkedText(reason);
        return value ? {reason: value} : null;
      };
    }

    async function save(active, attempt) {
      if (!canEdit()) return;
      const id = detailId;
      const controller = writeRequest = new AbortController();
      const path = `/billing/${encodeURIComponent(id)}${active.path}`;
      active.error.hidden = true;
      setEditorState(active, true);
      let succeeded = false;
      try {
        if (active.hasRequestId && !attempt.identity) attempt.identity = await requestIdentity(path, attempt.body, identities);
        if (writeRequest !== controller) return;
        const body = attempt.identity ? {...attempt.body, requestId: attempt.identity.requestId} : attempt.body;
        await request(path, {method: 'POST', body, signal: controller.signal});
        forgetRequest(attempt.identity, identities);
        succeeded = true;
      } catch (error) {
        if (writeRequest !== controller || onExpired(error)) return;
        const uncertain = (!active.hasRequestId || attempt.identity) && (!error.status || error.status === 408 || error.status >= 500);
        active.pending = uncertain ? attempt : null;
        active.hasConflict = error.status === 409;
        if (!uncertain) forgetRequest(attempt.identity, identities);
        active.error.textContent = uncertain ? 'İşlemin kaydedilip kaydedilmediği doğrulanamadı. Aynı işlemi tekrar dene veya kayıtları yenile.' :
          error.publicMessage || 'İşlem kaydedilemedi. Tekrar dene.';
        active.error.hidden = false;
      } finally {
        if (writeRequest === controller) {
          writeRequest = null;
          setEditorState(active, false);
          if (active.pending && document.activeElement === document.body) active.submit.focus();
        }
      }
      if (!succeeded || controller.signal.aborted || detailId !== id) return;
      element('detail-notice').textContent = active.success;
      listStarted = false;
      const target = active.form.contains(document.activeElement) || document.activeElement === document.body ? active.focus : null;
      await loadDetail(id, target);
    }

    function ledgerMetadata(entry) {
      const metadata = node('div', 'billing-entry-meta');
      const recorded = node('p', 'muted billing-small');
      recorded.append('Kaydedildi · ', date(entry.createdAt, true));
      if (entry.actorEmail) recorded.append(' · ', entry.actorEmail);
      metadata.append(recorded);
      if (entry.note) {
        const note = node('p', 'billing-entry-note');
        note.append(node('strong', '', 'Not · '), entry.note);
        metadata.append(note);
      }
      if (entry.voidedAt) {
        const voided = node('p', 'billing-void-meta');
        voided.append('İptal edildi · ', date(entry.voidedAt, true));
        if (entry.voidedBy) voided.append(' · ', entry.voidedBy);
        metadata.append(voided, node('p', 'billing-entry-note', entry.voidReason));
      }
      return metadata;
    }

    function addVoidAction(type, entry, title, actions, row) {
      const kind = type === 'charges' ? 'Borcu' : 'Tahsilatı';
      const trigger = entryButton(`${kind} iptal et`, `${kind} iptal et (${title})`, `billing-void-${type}-${entry.id}`);
      trigger.addEventListener('click', () => showEditor({
        trigger, host: row, title: `${kind} iptal et`, buildFields: voidEditor,
        hint: type === 'charges' ? 'İptal edilen borç bakiyeden düşer ve geçmişte görünür.' :
          'İptal edilen tahsilat geçmişte görünür. Tutar, ilgili borcun bakiyesine geri eklenir.',
        path: `/${type}/${encodeURIComponent(entry.id)}/void`, submitLabel: 'İptali kaydet',
        success: type === 'charges' ? 'Borç iptal edildi.' : 'Tahsilat iptal edildi.', focus: `${type}-title`
      }));
      actions.append(trigger);
    }

    function chargeRow(entry) {
      const row = node('li', 'billing-row billing-ledger-row');
      const header = node('header', 'billing-entry-header');
      const open = Number(entry.remainingMinor) > 0;
      const overdue = open && entry.dueOn && entry.dueOn < asOf;
      const status = entry.voidedAt ? badge('İptal edildi', 'neutral') : overdue ? badge('Vadesi geçti', 'overdue') :
        open ? badge('Açık borç', 'open') : badge('Tahsil edildi', 'paid');
      header.append(node('h3', '', entry.label), status);
      const figures = node('dl', 'billing-facts billing-entry-facts');
      figures.append(fact('Tutar', money(entry.amountMinor)), fact('Vade', date(entry.dueOn)));
      if (!entry.voidedAt) {
        figures.append(fact('Tahsil edilen', money(entry.paidMinor)),
          fact('Kalan', money(entry.remainingMinor), overdue ? 'billing-figure-overdue' : ''));
      }
      row.append(header, figures, ledgerMetadata(entry));
      if (!canEdit() || entry.voidedAt) return row;

      const actions = node('div', 'billing-actions');
      if (open) {
        const trigger = entryButton('Tahsilat kaydet', `Tahsilat kaydet (${entry.label})`, `billing-pay-${entry.id}`);
        trigger.addEventListener('click', () => showEditor({
          trigger, host: row, title: `${entry.label} için tahsilat`,
          hint: `Açık bakiye ${money(entry.remainingMinor)}. Kısmi tahsilat kaydedebilirsin.`,
          path: '/payments', hasRequestId: true, submitLabel: 'Tahsilatı kaydet',
          success: 'Tahsilat kaydedildi.', focus: 'charges-title', buildFields: form => paymentEditor(form, entry)
        }));
        actions.append(trigger);
      }
      if (Number(entry.paidMinor) === 0) addVoidAction('charges', entry, entry.label, actions, row);
      if (actions.childElementCount) row.append(actions);
      return row;
    }

    function paymentRow(entry) {
      const row = node('li', 'billing-row billing-ledger-row');
      const header = node('header', 'billing-entry-header');
      header.append(node('h3', '', entry.chargeLabel));
      if (entry.voidedAt) header.append(badge('İptal edildi', 'neutral'));
      const figures = node('dl', 'billing-facts billing-entry-facts');
      figures.append(fact('Tutar', money(entry.amountMinor)), fact('Tahsilat tarihi', date(entry.paidOn)),
        fact('Yöntem', methods[entry.method] || '—'));
      row.append(header, figures, ledgerMetadata(entry));
      if (canEdit() && !entry.voidedAt) {
        const actions = node('div', 'billing-actions');
        addVoidAction('payments', entry, entry.chargeLabel, actions, row);
        row.append(actions);
      }
      return row;
    }

    function ledgerPanel(type, entries, cursor) {
      const panel = node('section', 'billing-panel billing-ledger');
      const header = node('header', 'billing-panel-header');
      const title = node('h2', '', sectionNames[type]);
      title.id = `billing-${type}-title`;
      title.tabIndex = -1;
      panel.setAttribute('aria-labelledby', title.id);
      header.append(title);
      panel.append(header);
      if (type === 'charges' && canEdit()) {
        const trigger = entryButton('Borç ekle', '', 'billing-add-charge');
        trigger.classList.add('primary');
        trigger.addEventListener('click', () => showEditor({
          trigger, host: header, title: 'Manuel borç ekle', buildFields: chargeEditor,
          path: '/charges', hasRequestId: true, submitLabel: 'Borcu kaydet', success: 'Borç kaydedildi.', focus: 'add-charge'
        }));
        header.append(trigger);
      }
      const rows = node('ul', 'billing-rows');
      rows.setAttribute('role', 'list');
      const render = type === 'charges' ? chargeRow : paymentRow;
      if (entries.length) {
        rows.append(...entries.map(render));
        panel.append(rows);
      } else {
        const empty = node('div', 'billing-state section-state');
        empty.append(node('p', 'muted', type === 'charges' ? 'Bu işletme için henüz borç kaydı yok.' :
          'Bu işletme için henüz tahsilat kaydı yok.'));
        panel.append(empty);
      }
      const failure = retryState('Diğer kayıtlar yüklenemedi.');
      failure.state.hidden = true;
      const footer = node('footer', 'billing-footer');
      const loadMore = button(type === 'charges' ? 'Daha fazla borç göster' : 'Daha fazla tahsilat göster');
      loadMore.addEventListener('click', () => { void loadLedgerPage(type); });
      failure.retry.addEventListener('click', () => { void loadLedgerPage(type); });
      footer.hidden = !cursor;
      footer.append(loadMore);
      panel.append(failure.state, footer);
      pages.set(type, {request: null, panel, title, rows, render, cursor, footer, loadMore, failure});
      return panel;
    }

    function resetPages() {
      for (const page of pages.values()) page.request?.abort();
      pages.clear();
    }

    async function loadLedgerPage(type) {
      const page = pages.get(type);
      if (!page || !page.cursor || page.request || writeRequest) return;
      const controller = page.request = new AbortController();
      const status = element('detail-status');
      status.textContent = 'Diğer kayıtlar yükleniyor.';
      page.loadMore.setAttribute('aria-disabled', 'true');
      page.failure.retry.setAttribute('aria-disabled', 'true');
      page.panel.setAttribute('aria-busy', 'true');
      const beforeKey = type === 'charges' ? 'chargeBefore' : 'paymentBefore';
      const nextKey = type === 'charges' ? 'nextChargeCursor' : 'nextPaymentCursor';
      const query = new URLSearchParams({[beforeKey]: page.cursor});
      const focused = document.activeElement;
      const moveFocus = () => [page.loadMore, page.failure.retry, document.body].includes(document.activeElement)
        && [page.loadMore, page.failure.retry].includes(focused);
      try {
        const result = await request(`/billing/${encodeURIComponent(detailId)}?${query}`, {signal: controller.signal});
        if (pages.get(type) !== page) return;
        const rows = result[type].map(page.render);
        page.rows.append(...rows);
        page.cursor = result[nextKey];
        page.footer.hidden = !page.cursor;
        page.failure.state.hidden = true;
        status.textContent = `${sectionNames[type]} · ${numberFormat.format(page.rows.childElementCount)} kayıt gösteriliyor.`;
        if (moveFocus()) page.title.focus();
      } catch (error) {
        if (pages.get(type) !== page || onExpired(error)) return;
        status.textContent = '';
        page.failure.error.textContent = error.publicMessage || 'Diğer kayıtlar yüklenemedi.';
        page.footer.hidden = true;
        page.failure.state.hidden = false;
        if (moveFocus()) page.failure.retry.focus();
      } finally {
        if (pages.get(type) === page) {
          page.request = null;
          page.loadMore.removeAttribute('aria-disabled');
          page.failure.retry.removeAttribute('aria-disabled');
          page.panel.setAttribute('aria-busy', 'false');
        }
      }
    }

    function renderDetail(result) {
      asOf = result.asOf;
      const {business} = result;
      element('detail-title').textContent = business.name;
      element('detail-crumb').textContent = business.name;
      const meta = element('detail-meta');
      meta.replaceChildren(business.slug, ' · ', business.active ? 'Aktif işletme' : 'Pasif işletme', ' · ', date(asOf));
      meta.hidden = false;
      const metrics = node('dl', 'billing-metrics billing-detail-metrics');
      metrics.setAttribute('aria-label', 'İşletme hesabı özeti');
      metrics.append(fact('Toplam borç kaydı', money(business.chargeMinor)), fact('Tahsil edilen', money(business.paidMinor)),
        fact('Açık borç', money(business.debtMinor)), fact('Vadesi geçen', money(business.overdueMinor), 'billing-metric-overdue'));
      content.replaceChildren(metrics, ledgerPanel('charges', result.charges, result.nextChargeCursor),
        ledgerPanel('payments', result.payments, result.nextPaymentCursor));
    }

    async function loadDetail(id, focusId = null) {
      detailRequest?.abort();
      resetPages();
      closeEditor();
      const controller = detailRequest = new AbortController();
      const status = element('detail-status');
      content.setAttribute('aria-busy', 'true');
      content.replaceChildren(loadingState());
      status.textContent = 'İşletme hesabı yükleniyor.';
      try {
        const result = await request(`/billing/${encodeURIComponent(id)}`, {signal: controller.signal});
        if (detailRequest !== controller) return;
        renderDetail(result);
        status.textContent = `${result.business.name} hesabı yüklendi.`;
        if (focusId && document.activeElement === document.body) (element(focusId) || element('detail-title')).focus();
      } catch (error) {
        if (detailRequest !== controller || onExpired(error)) return;
        status.textContent = '';
        const failure = retryState(error.publicMessage || 'İşletme hesabı yüklenemedi.');
        failure.retry.addEventListener('click', () => { void loadDetail(id, focusId || 'detail-title'); });
        content.replaceChildren(failure.state);
        if (focusId && document.activeElement === document.body) failure.retry.focus();
      } finally {
        if (detailRequest === controller) {
          detailRequest = null;
          content.setAttribute('aria-busy', 'false');
        }
      }
    }

    for (const control of filters) control.addEventListener('click', () => {
      if (control.dataset.billingStatus === filter) return;
      setFilter(control.dataset.billingStatus);
      void loadList();
    });
    element('search-form').addEventListener('submit', event => {
      event.preventDefault();
      updateSearch();
    });
    search.addEventListener('input', () => { if (!search.value) updateSearch(); });
    element('reset').addEventListener('click', () => {
      search.value = searchTerm = '';
      setFilter('all');
      filters[0].focus();
      void loadList();
    });
    retry.addEventListener('click', () => { if (!listRequest) void loadList(retryCursor, true); });
    more.addEventListener('click', () => { if (!listRequest && nextCursor) void loadList(nextCursor, true); });

    function open() {
      if (listStarted) return;
      listStarted = true;
      void loadList();
    }

    function openDetail(id) {
      if (detailId === id) return;
      writeRequest?.abort();
      writeRequest = null;
      detailId = id;
      element('detail-title').textContent = 'İşletme hesabı';
      element('detail-crumb').textContent = 'İşletme hesabı';
      element('detail-meta').hidden = true;
      element('detail-notice').textContent = '';
      void loadDetail(id);
    }

    function clear() {
      listRequest?.abort();
      detailRequest?.abort();
      writeRequest?.abort();
      listRequest = detailRequest = writeRequest = null;
      listStarted = false;
      detailId = nextCursor = retryCursor = null;
      search.value = searchTerm = asOf = '';
      setFilter('all');
      closeEditor();
      resetPages();
      list.replaceChildren();
      content.replaceChildren();
      element('detail-title').textContent = 'İşletme hesabı';
      element('detail-crumb').textContent = 'İşletme hesabı';
      element('detail-meta').replaceChildren();
      element('detail-meta').hidden = true;
      for (const id of ['status', 'detail-status', 'detail-notice']) element(id).textContent = '';
      for (const id of ['rows', 'loading', 'empty', 'error', 'footer']) element(id).hidden = true;
      for (const id of ['results', 'detail-content']) element(id).setAttribute('aria-busy', 'false');
      more.removeAttribute('aria-disabled');
      renderSummary(null);
      element('summary').setAttribute('aria-busy', 'true');
    }

    return {open, openDetail, clear};
  }

  window.halletPlatformBilling = {create};
})();
