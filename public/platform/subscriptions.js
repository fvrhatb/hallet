(() => {
  'use strict';

  const statuses = {active:'Aktif', scheduled:'Planlandı', ended:'Sona erdi', none:'Abonelik yok'};
  const periods = {monthly:'1 ay', yearly:'12 ay'};
  const dateFormat = new Intl.DateTimeFormat('tr-TR', {dateStyle:'long', timeZone:'UTC'});
  const numberFormat = new Intl.NumberFormat('tr-TR');
  const canEdit = () => globalThis.halletPlatformCan?.('abonelikler', 'write') !== false;
  const canReadBusiness = () => globalThis.halletPlatformCan?.('isletmeler', 'read') !== false;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function formatDate(value) {
    return dateFormat.format(new Date(`${value}T00:00:00Z`));
  }

  function date(value) {
    const time = node('time', '', formatDate(value));
    time.dateTime = value;
    return time;
  }

  function detailLink(business, text, className) {
    if (!canReadBusiness()) return node('strong', '', text);
    const link = node('a', className, text);
    link.href = `/hallet-admin/isletmeler/${encodeURIComponent(business.id)}#abonelik`;
    return link;
  }

  function fact(label, ...values) {
    const item = node('div');
    const detail = node('dd');
    detail.append(...values);
    item.append(node('dt', '', label), detail);
    return item;
  }

  function create({request, onExpired, onChanged}) {
    const element = id => document.getElementById(`subscription-${id}`);
    const view = document.getElementById('subscriptions-view');
    const filters = [...view.querySelectorAll('button[data-status]')];
    const counts = [...view.querySelectorAll('[data-count]')];
    const daysInput = element('days');
    const search = element('search');
    const list = element('rows');
    const listStatus = element('status');
    const more = element('more');
    let started = false;
    let status = 'all';
    let searchTerm = '';
    let nextCursor = null;
    let retryCursor = null;
    let listRequest;
    let writeRequest;
    let editor;

    function showNotice(text = '', theme = '') {
      const notice = element('notice');
      notice.className = `subscription-notice${theme ? ` subscription-notice-${theme}` : ''}`;
      notice.textContent = text;
    }

    function setFilter(value) {
      status = value;
      for (const button of filters) button.setAttribute('aria-pressed', String(button.dataset.status === status));
    }

    function renderSummary(summary, asOf) {
      for (const count of counts) {
        count.textContent = summary ? numberFormat.format(summary[count.dataset.count]) : '';
      }
      const reportDate = element('as-of');
      reportDate.textContent = asOf ? formatDate(asOf) : '';
      if (asOf) reportDate.dateTime = asOf;
      else reportDate.removeAttribute('datetime');
      element('date').hidden = !asOf;
    }

    function renderRow(business) {
      const row = node('li', 'subscription-row');
      const overview = node('div', 'subscription-row-overview');
      const identity = node('div', 'subscription-identity');
      identity.append(detailLink(business, business.name, 'subscription-business-link business-detail-link'));
      if (business.slug) identity.append(node('span', 'subscription-slug muted', business.slug));
      if (!business.businessActive) identity.append(node('span', 'badge subscription-business-inactive', 'İşletme pasif'));
      const facts = node('dl', 'subscription-facts');
      const planName = business.planName || business.planCode;
      const plan = fact('Plan', planName || '—');
      if (planName && periods[business.period]) plan.lastChild.append(node('small', 'muted', periods[business.period]));
      const due = business.status === 'active' && business.remainingDays != null &&
        business.remainingDays <= Number(daysInput.value) && business.nextStartsOn !== business.endsOn;
      const state = fact('Durum', node('span', `badge badge-${due ? 'due' : business.status}`, due ? 'Yakında biten' : statuses[business.status]));
      if (business.status === 'active' && business.remainingDays != null) {
        const remaining = business.remainingDays === 0 ? 'Bugün bitiyor' : `${numberFormat.format(business.remainingDays)} gün kaldı`;
        state.lastChild.append(node('small', 'muted', remaining));
      }
      const termLabel = business.status === 'scheduled' ? 'Planlanan dönem' : business.status === 'ended' ? 'Son dönem' : 'Abonelik dönemi';
      const term = fact(termLabel, business.startsOn && business.endsOn ? '' : '—');
      if (business.startsOn && business.endsOn) {
        term.lastChild.append(date(business.startsOn), ' – ', date(business.endsOn));
      }
      if (business.nextStartsOn && business.nextEndsOn) {
        const next = node('small', 'subscription-next');
        next.append(node('strong', '', 'Sıradaki dönem planlandı'), date(business.nextStartsOn), ' – ', date(business.nextEndsOn));
        term.lastChild.append(next);
        if (business.status === 'active' && business.endsOn < business.nextStartsOn) {
          term.lastChild.append(node('small', 'subscription-next', 'Dönemler arasında abonelik boşluğu var.'));
          if (canReadBusiness()) term.lastChild.append(detailLink(business, 'Boşluğu işletme detayında incele', 'text-link subscription-gap-link'));
        }
      }
      facts.append(plan, state, term);
      const actions = node('div', 'subscription-row-actions');
      if (canEdit() && business.renewalPlanCode && business.renewalStartsOn) {
        const button = node('button', 'button subscription-extend', 'Süreyi uzat');
        button.type = 'button';
        button.id = `subscription-extend-${business.id}`;
        button.setAttribute('aria-label', `Süreyi uzat – ${business.name}`);
        button.setAttribute('aria-expanded', 'false');
        button.addEventListener('click', () => {
          if (writeRequest) return;
          if (editor?.button === button) closeEditor();
          else openEditor(business, row, button);
        });
        actions.append(button);
      } else if (canEdit() && globalThis.halletPlatformCan?.('isletmeler', 'write') !== false) {
        actions.append(detailLink(business, 'Abonelik tanımla', 'text-link subscription-setup'));
      }
      overview.append(identity, facts);
      if (actions.childElementCount) overview.append(actions);
      row.append(overview);
      return row;
    }

    function closeEditor(returnFocus = false) {
      if (!editor) return;
      const {button, form} = editor;
      button.setAttribute('aria-expanded', 'false');
      button.removeAttribute('aria-controls');
      form.remove();
      editor = null;
      if (returnFocus) button.focus();
    }

    function openEditor(business, row, button) {
      if (!canEdit()) return;
      closeEditor();
      showNotice();
      const form = node('form', 'subscription-renewal');
      form.id = `subscription-renewal-${business.id}`;
      const heading = node('h3', '', `${business.name} için süreyi uzat`);
      heading.id = `subscription-renewal-title-${business.id}`;
      form.setAttribute('aria-labelledby', heading.id);
      const terms = node('dl', 'subscription-renewal-terms');
      terms.append(fact('Korunacak plan', business.renewalPlanName || business.renewalPlanCode), fact('Yeni dönem başlangıcı', date(business.renewalStartsOn)));
      const duration = node('div', 'subscription-renewal-duration');
      const durationLabel = node('label', '', 'Süre');
      const period = node('select');
      period.id = `subscription-period-${business.id}`;
      period.name = 'period';
      durationLabel.htmlFor = period.id;
      for (const [value, label] of Object.entries(periods)) {
        const option = node('option', '', label);
        option.value = value;
        period.append(option);
      }
      period.value = business.renewalPeriod === 'yearly' ? 'yearly' : 'monthly';
      duration.append(durationLabel, period);
      const hint = node(
        'p', 'muted subscription-renewal-hint', business.nextStartsOn || business.status === 'scheduled'
          ? 'Seçtiğin süre, son planlanan dönemin bitiminden sonra başlayacak.'
          : 'Seçtiğin süre kadar yeni bir dönem kaydedilir.'
      );
      const controls = node('div', 'subscription-renewal-actions');
      const submit = node('button', 'button primary', 'Uzatmayı kaydet');
      submit.type = 'submit';
      const cancel = node('button', 'button', 'Vazgeç');
      cancel.type = 'button';
      cancel.addEventListener('click', () => { if (!writeRequest) closeEditor(true); });
      controls.append(submit, cancel);
      const error = node('p', 'error-text subscription-renewal-error');
      error.setAttribute('role', 'alert');
      error.hidden = true;
      form.append(heading, terms, duration, hint, controls, error);
      button.setAttribute('aria-expanded', 'true');
      button.setAttribute('aria-controls', form.id);
      form.addEventListener('submit', event => {
        event.preventDefault();
        void renew(business);
      });
      form.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !writeRequest) {
          event.preventDefault();
          closeEditor(true);
        }
      });
      row.append(form);
      editor = {button, form, period, submit, cancel, error};
      period.focus();
    }

    function setWriteBusy(busy) {
      for (const control of [...filters, daysInput, search, element('search-submit'), more]) control.disabled = busy;
      for (const control of list.querySelectorAll('.subscription-extend')) {
        if (busy) control.setAttribute('aria-disabled', 'true');
        else control.removeAttribute('aria-disabled');
      }
      if (!editor) return;
      editor.period.disabled = busy;
      editor.submit.setAttribute('aria-disabled', String(busy));
      editor.cancel.setAttribute('aria-disabled', String(busy));
      editor.submit.textContent = busy ? 'Kaydediliyor…' : 'Uzatmayı kaydet';
    }

    async function renew(business) {
      if (!canEdit()) return;
      if (writeRequest || !editor) return;
      const activeEditor = editor;
      activeEditor.error.hidden = true;
      const body = {
        businessId:business.id,
        period:activeEditor.period.value,
        expectedLatestEndsOn:business.latestEndsOn ?? null
      };
      const controller = writeRequest = new AbortController();
      setWriteBusy(true);
      let result;
      let conflict = false;
      try {
        result = await request('/subscriptions/renew', {method:'POST', body, signal:controller.signal});
      } catch (error) {
        if (writeRequest !== controller || onExpired(error)) return;
        conflict = error.status === 409;
        if (!conflict) {
          activeEditor.error.textContent = error.publicMessage || 'Abonelik süresi uzatılamadı. Tekrar dene.';
          activeEditor.error.hidden = false;
        }
      } finally {
        if (writeRequest === controller) {
          writeRequest = null;
          setWriteBusy(false);
        }
      }

      if (controller.signal.aborted || (!result && !conflict)) return;
      const focusId = activeEditor.form.contains(document.activeElement) ? activeEditor.button.id : null;
      if (conflict) {
        showNotice('Abonelik değişti. Güncel dönemi kontrol edip yeniden dene.', 'warning');
      } else {
        showNotice(`${business.name} için yeni dönem kaydedildi. ${formatDate(result.startsOn)} – ${formatDate(result.endsOn)}.`, 'success');
        onChanged();
      }
      await load({focusId});
    }

    function resetRows() {
      closeEditor();
      list.replaceChildren();
      list.hidden = true;
      element('count').hidden = true;
      element('empty').hidden = true;
      element('footer').hidden = true;
      retryCursor = nextCursor = null;
    }

    async function load({before = null, focusId = null} = {}) {
      listRequest?.abort();
      const controller = listRequest = new AbortController();
      const focusMore = document.activeElement === more;
      if (!before) resetRows();
      element('results').setAttribute('aria-busy', 'true');
      element('error').hidden = true;
      element('loading').hidden = false;
      more.setAttribute('aria-disabled', 'true');
      listStatus.textContent = before ? 'Diğer işletmeler yükleniyor.' : 'Abonelikler yükleniyor.';
      const query = new URLSearchParams({status, days:daysInput.value, q:searchTerm});
      if (before) query.set('before', before);

      try {
        const result = await request(`/subscriptions?${query}`, {signal:controller.signal});
        if (listRequest !== controller) return;
        renderSummary(result.summary, result.asOf);
        const rows = result.subscriptions.map(renderRow);
        list.append(...rows);
        list.hidden = !list.children.length;
        const count = `${numberFormat.format(list.children.length)} işletme gösteriliyor.`;
        element('count').textContent = count;
        element('count').hidden = list.hidden;
        nextCursor = result.nextCursor;
        element('footer').hidden = !nextCursor;
        element('empty').hidden = !list.hidden;
        if (list.hidden) {
          if (searchTerm) element('empty-text').textContent = 'Aramana uyan işletme bulunamadı.';
          else if (status === 'due') element('empty-text').textContent = `Önümüzdeki ${daysInput.value} gün içinde yenilenmesi gereken abonelik yok.`;
          else if (status === 'all') element('empty-text').textContent = 'Henüz kayıtlı işletme yok.';
          else element('empty-text').textContent = 'Bu durumda aboneliği olan işletme yok.';
        }
        element('reset').hidden = !(searchTerm || status !== 'all');
        listStatus.textContent = list.hidden ? element('empty-text').textContent : count;
        if (focusId && document.activeElement === document.body) {
          (document.getElementById(focusId) || element('list-title')).focus();
        } else if (before && focusMore && (document.activeElement === more || (!nextCursor && document.activeElement === document.body))) {
          (rows[0]?.querySelector('.subscription-business-link') || element('list-title')).focus();
        }
      } catch (error) {
        if (listRequest !== controller || onExpired(error)) return;
        const pageExpired = before && error.status === 400;
        retryCursor = pageExpired ? null : before;
        listStatus.textContent = '';
        element('error-text').textContent = pageExpired ? 'Abonelik listesi değişti. İlk sayfayı yeniden yükle.' :
          error.publicMessage || (before ? 'Diğer işletmeler yüklenemedi.' : 'Abonelikler yüklenemedi.');
        element('error').hidden = false;
        element('footer').hidden = true;
        if ((focusId || focusMore) && document.activeElement === document.body) element('retry').focus();
      } finally {
        if (listRequest === controller) {
          listRequest = null;
          element('loading').hidden = true;
          element('results').setAttribute('aria-busy', 'false');
          more.removeAttribute('aria-disabled');
        }
      }
    }

    function changeSearch() {
      const query = search.value.trim();
      if (query === searchTerm || writeRequest) return;
      searchTerm = query;
      showNotice();
      void load();
    }

    for (const button of filters) {
      button.addEventListener('click', () => {
        if (button.dataset.status === status || writeRequest) return;
        setFilter(button.dataset.status);
        showNotice();
        void load();
      });
    }
    daysInput.addEventListener('change', () => {
      showNotice();
      void load();
    });
    element('search-form').addEventListener('submit', event => {
      event.preventDefault();
      changeSearch();
    });
    search.addEventListener('input', () => { if (!search.value) changeSearch(); });
    element('reset').addEventListener('click', () => {
      setFilter('all');
      search.value = searchTerm = '';
      showNotice();
      filters[0].focus();
      void load();
    });
    element('retry').addEventListener('click', () => { if (!listRequest && !writeRequest) void load({before:retryCursor, focusId:'subscription-list-title'}); });
    more.addEventListener('click', () => { if (nextCursor && !listRequest && !writeRequest) void load({before:nextCursor}); });

    function clear() {
      listRequest?.abort();
      writeRequest?.abort();
      listRequest = writeRequest = null;
      started = false;
      setWriteBusy(false);
      resetRows();
      setFilter('all');
      search.value = searchTerm = '';
      daysInput.value = '14';
      renderSummary(null);
      showNotice();
      element('count').textContent = listStatus.textContent = '';
      element('loading').hidden = element('error').hidden = true;
      element('results').setAttribute('aria-busy', 'false');
      more.removeAttribute('aria-disabled');
    }

    function open() {
      if (started) return;
      started = true;
      const url = new URL(window.location.href);
      if (url.searchParams.get('abonelik') === 'due') {
        setFilter('due');
        url.searchParams.delete('abonelik');
        window.history.replaceState(window.history.state, '', url);
      }
      void load();
    }

    return {open, clear};
  }

  window.halletPlatformSubscriptions = {create};
})();
