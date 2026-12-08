(() => {
  'use strict';
  const canEdit = () => globalThis.halletPlatformCan?.('kullanicilar', 'write') !== false;

  const numbers = new Intl.NumberFormat('tr-TR');
  const dateOptions = {dateStyle:'medium', timeZone:'Europe/Istanbul'};
  const date = new Intl.DateTimeFormat('tr-TR', dateOptions);
  const dateTime = new Intl.DateTimeFormat('tr-TR', {...dateOptions,timeStyle:'short'});
  const roleLabels = new Map([
    ['customer', 'Müşteri'],
    ['staff', 'Personel'],
    ['owner', 'İşletme sahibi'],
    ['manager', 'İşletme yöneticisi'],
    ['receptionist', 'Resepsiyon görevlisi'],
    ['admin', 'Panel yöneticisi']
  ]);

  const element = id => document.getElementById(id);
  const roleLabel = role => roleLabels.get(role) || 'Bilinmeyen rol';

  function node(tag, text, className) {
    const item = document.createElement(tag);
    if (text != null) item.textContent = text;
    if (className) item.className = className;
    return item;
  }

  function dateNode(value, includeTime = false) {
    const parsed = value && new Date(value);
    if (!parsed || Number.isNaN(parsed.getTime())) return document.createTextNode('—');
    const time = node('time', (includeTime ? dateTime : date).format(parsed));
    time.dateTime = value;
    return time;
  }

  function userPath(kind, id) {
    return '/users/' + encodeURIComponent(kind) + '/' + encodeURIComponent(id);
  }

  function badge(label, tone) {
    const item = node('span', label, 'detail-badge');
    item.dataset.tone = tone;
    return item;
  }

  function accountBadge(banned) {
    return banned ? badge('Askıda', 'blocked') : badge('Aktif', 'active');
  }

  function accountName(user) {
    return user.name || 'Adsız hesap';
  }

  function rowCell(label, value) {
    const cell = node('td');
    cell.setAttribute('role', 'cell');
    const mobileLabel = node('span', label, 'cell-label');
    mobileLabel.setAttribute('aria-hidden', 'true');
    cell.append(mobileLabel, value);
    return cell;
  }

  function userRow(user) {
    const row = node('tr');
    row.setAttribute('role', 'row');
    const name = node('th');
    name.scope = 'row';
    name.setAttribute('role', 'rowheader');
    const link = node('a', accountName(user), 'user-name-link');
    link.href = '/hallet-admin/kullanicilar/' + encodeURIComponent(user.kind) + '/' + encodeURIComponent(user.id);
    name.append(link, node('small', user.email, 'cell-detail'));
    row.append(
      name,
      rowCell('Roller', user.roles.map(roleLabel).join(', ') || '—'),
      rowCell('Durum', accountBadge(user.banned)),
      rowCell('İşletme sayısı', numbers.format(user.businessCount)),
      rowCell('Kayıt tarihi', dateNode(user.createdAt))
    );
    return row;
  }

  function createBusinessFilter({request,onExpired,onChange}) {
    const filter = element('user-business-filter');
    const search = element('user-business-search');
    const select = element('user-business-select');
    const summary = element('user-business-filter-name');
    const status = element('user-business-status');
    const errorText = element('user-business-error');
    const more = element('user-business-more');
    const retry = element('user-business-retry');
    let selected, controller, timer, cursor, retryCursor;
    let started = false;
    let businesses = [];

    function renderOptions() {
      const choices = new Map(businesses.map(business => [business.id,business]));
      if (selected && !choices.has(selected.id)) choices.set(selected.id, selected);
      select.replaceChildren(new Option('Tüm işletmeler',''), ...[...choices.values()].map(
        business => new Option(business.name + ' · ' + business.slug, business.id)
      ));
      select.value = selected?.id || '';
      summary.textContent = selected?.name || 'Tüm işletmeler';
    }

    function stop() {
      clearTimeout(timer);
      controller?.abort();
      controller = null;
    }

    async function load(before = null) {
      stop();
      started = true;
      const pending = controller = new AbortController();
      if (!before) {
        businesses = [];
        cursor = null;
        renderOptions();
        more.hidden = true;
      }
      errorText.hidden = true;
      for (const button of [more,retry]) button.setAttribute('aria-disabled', 'true');
      status.textContent = before ? 'Daha fazla işletme yükleniyor…' : 'İşletmeler yükleniyor…';
      const query = new URLSearchParams({section:'kullanicilar'});
      if (search.value.trim()) query.set('q', search.value.trim());
      if (before) query.set('before', before);
      try {
        const result = await request('/business-options?' + query, {signal:pending.signal});
        if (pending.signal.aborted) return;
        const focused = document.activeElement;
        businesses.push(...result.businesses);
        cursor = result.nextCursor;
        renderOptions();
        status.textContent = businesses.length
          ? numbers.format(businesses.length) + ' işletme seçilebilir.'
          : 'Eşleşen işletme bulunamadı.';
        more.hidden = !cursor;
        retry.hidden = true;
        if (focused === retry) (cursor ? more : status).focus();
        if (focused === more && !cursor) status.focus();
      } catch (error) {
        if (pending.signal.aborted || onExpired(error)) return;
        status.textContent = '';
        errorText.hidden = false;
        retry.hidden = false;
        if (document.activeElement === more) retry.focus();
        more.hidden = true;
        retryCursor = before;
      } finally {
        if (!pending.signal.aborted) {
          controller = null;
          for (const button of [more,retry]) button.removeAttribute('aria-disabled');
        }
      }
    }

    function reset({collapse = false} = {}) {
      stop();
      started = false;
      selected = cursor = retryCursor = null;
      businesses = [];
      search.value = '';
      status.textContent = '';
      for (const button of [more,retry]) {
        button.hidden = true;
        button.removeAttribute('aria-disabled');
      }
      errorText.hidden = true;
      if (collapse) filter.open = false;
      renderOptions();
      if (filter.open) load();
    }

    filter.addEventListener('toggle', () => {
      if (filter.open && !started) load();
    });
    search.addEventListener('input', () => {
      stop();
      businesses = [];
      cursor = null;
      renderOptions();
      more.hidden = retry.hidden = errorText.hidden = true;
      status.textContent = 'İşletmeler aranıyor…';
      timer = setTimeout(load, 250);
    });
    element('user-business-search-form').addEventListener('submit', event => {
      event.preventDefault();
      load();
    });
    select.addEventListener('change', () => {
      selected = businesses.find(business => business.id === select.value)
        || (selected?.id === select.value ? selected : null);
      summary.textContent = selected?.name || 'Tüm işletmeler';
      onChange();
    });
    more.addEventListener('click', () => { if (cursor && !controller) load(cursor); });
    retry.addEventListener('click', () => { if (!controller) load(retryCursor); });
    summary.textContent = 'Tüm işletmeler';
    return {reset, get id() { return selected?.id || ''; }};
  }

  function createDirectory({request,onExpired}) {
    const search = element('user-search');
    const role = element('user-role');
    const status = element('user-status');
    const clearButton = element('users-clear');
    const live = element('users-list-status');
    const results = element('users-results');
    const table = element('users-table');
    const rows = element('users-rows');
    const skeleton = element('users-loading');
    const empty = element('users-empty');
    const emptyButton = element('users-empty-clear');
    const errorView = element('users-error');
    const retry = element('users-retry');
    const footer = element('users-footer');
    const countText = element('users-count');
    const more = element('users-more');
    const businessFilter = createBusinessFilter({request,onExpired,onChange:() => load()});
    let controller, timer, cursor, retryCursor;
    let started = false;

    function stop() {
      clearTimeout(timer);
      controller?.abort();
      controller = null;
    }

    function readFilters() {
      return {role:role.value,status:status.value,q:search.value.trim(),businessId:businessFilter.id};
    }

    function setLoading(before, filtered) {
      if (!before) {
        rows.replaceChildren();
        cursor = null;
        table.hidden = footer.hidden = true;
      }
      clearButton.hidden = !filtered;
      skeleton.hidden = Boolean(before);
      empty.hidden = true;
      results.setAttribute('aria-busy', 'true');
      more.setAttribute('aria-disabled', 'true');
      retry.setAttribute('aria-disabled', 'true');
      more.textContent = 'Yükleniyor…';
      live.textContent = before ? 'Daha fazla kullanıcı yükleniyor…' : 'Kullanıcılar yükleniyor…';
    }

    function isFiltered(filters) {
      return filters.role !== 'all' || filters.status !== 'all' || Boolean(filters.q || filters.businessId);
    }

    async function load(before = null) {
      stop();
      started = true;
      const pending = controller = new AbortController();
      const filters = readFilters();
      const filtered = isFiltered(filters);
      setLoading(before, filtered);
      errorView.hidden = document.activeElement !== retry;
      const query = new URLSearchParams(filters);
      for (const key of ['q','businessId']) if (!filters[key]) query.delete(key);
      if (before) query.set('before', before);
      try {
        const result = await request('/users?' + query, {signal:pending.signal});
        if (pending.signal.aborted) return;
        rows.append(...result.users.map(userRow));
        cursor = result.nextCursor;
        const count = rows.childElementCount;
        const focused = document.activeElement;
        errorView.hidden = true;
        table.hidden = footer.hidden = !count;
        more.hidden = !cursor;
        if (count) {
          countText.textContent = numbers.format(count) + ' kullanıcı gösteriliyor.';
          live.textContent = countText.textContent;
          if (focused === retry || (focused === more && !cursor)) countText.focus();
        } else {
          const title = element('users-empty-title');
          clearButton.hidden = true;
          title.textContent = filtered ? 'Eşleşen hesap bulunamadı' : 'Henüz kayıtlı hesap yok';
          element('users-empty-text').textContent = filtered
            ? 'Aramayı değiştirin veya filtreleri temizleyin.'
            : 'Yeni kaydolan müşteriler ve panel kullanıcıları burada görünür.';
          emptyButton.hidden = !filtered;
          empty.hidden = false;
          live.textContent = title.textContent;
          if (focused === retry) title.focus();
        }
      } catch (error) {
        if (pending.signal.aborted || onExpired(error)) return;
        retryCursor = before;
        element('users-error-text').textContent = before ? 'Sonraki kullanıcılar yüklenemedi.' : 'Kullanıcılar yüklenemedi.';
        errorView.hidden = false;
        if (document.activeElement === more) retry.focus();
        more.hidden = true;
        live.textContent = '';
      } finally {
        if (!pending.signal.aborted) {
          controller = null;
          skeleton.hidden = true;
          results.removeAttribute('aria-busy');
          more.removeAttribute('aria-disabled');
          retry.removeAttribute('aria-disabled');
          more.textContent = 'Daha fazla kullanıcı göster';
        }
      }
    }

    function resetFilters() {
      search.value = '';
      role.value = status.value = 'all';
      businessFilter.reset({collapse:true});
    }

    function clearFilters() {
      resetFilters();
      search.focus();
      load();
    }

    element('user-filter-form').addEventListener('submit', event => {
      event.preventDefault();
      load();
    });
    search.addEventListener('input', () => {
      stop();
      errorView.hidden = true;
      setLoading(null, isFiltered(readFilters()));
      timer = setTimeout(load, 250);
    });
    for (const control of [role,status]) control.addEventListener('change', () => load());
    for (const button of [clearButton,emptyButton]) button.addEventListener('click', clearFilters);
    more.addEventListener('click', () => { if (cursor && !controller) load(cursor); });
    retry.addEventListener('click', () => { if (!controller) load(retryCursor); });

    return {
      open() { if (!started) load(); },
      clear() {
        stop();
        started = false;
        cursor = retryCursor = null;
        resetFilters();
        rows.replaceChildren();
        countText.textContent = live.textContent = '';
        table.hidden = footer.hidden = skeleton.hidden = empty.hidden = errorView.hidden = clearButton.hidden = true;
        results.removeAttribute('aria-busy');
        more.removeAttribute('aria-disabled');
        retry.removeAttribute('aria-disabled');
      }
    };
  }

  function detailSection(title) {
    const card = node('section', null, 'detail-card user-card');
    card.append(node('h2', title));
    return card;
  }

  function facts(pairs, className = 'user-facts') {
    const list = node('dl', null, className);
    for (const [label,value] of pairs) {
      const pair = node('div');
      const description = node('dd');
      description.append(value ?? '—');
      pair.append(node('dt', label), description);
      list.append(pair);
    }
    return list;
  }

  function profileCard(detail) {
    const profile = detailSection('Profil ve roller');
    profile.append(facts([
      ['Hesap türü', detail.kind === 'customer' ? 'Müşteri hesabı' : 'İşletme paneli hesabı'],
      ['Roller', detail.roles.map(roleLabel).join(', ') || '—'],
      ['E-posta', detail.email],
      ['Telefon', detail.phone],
      ['Google bağlantısı', detail.googleLinked ? 'Bağlı' : 'Bağlı değil'],
      ['Kayıt tarihi', dateNode(detail.createdAt)]
    ]));
    return profile;
  }

  function businessCard(detail) {
    const card = detailSection(detail.kind === 'customer' ? 'Randevu alınan işletmeler' : 'İşletme üyelikleri');
    if (detail.businesses.length) {
      const list = node('ul', null, 'user-detail-list');
      for (const business of detail.businesses) {
        const item = node('li');
        const mayOpen = globalThis.halletPlatformCan?.('isletmeler', 'read') !== false;
        const link = node(mayOpen ? 'a' : 'strong', business.name, mayOpen ? 'user-name-link' : undefined);
        if (mayOpen) link.href = '/hallet-admin/isletmeler/' + encodeURIComponent(business.id);
        const membership = detail.kind !== 'customer' && business.role;
        const appointmentCount = business.appointmentCount != null
          ? numbers.format(business.appointmentCount) + ' randevu'
          : null;
        const metadata = [membership ? roleLabel(business.role) : null, appointmentCount].filter(Boolean);
        const identity = node('div');
        identity.append(link);
        if (metadata.length) identity.append(node('p', metadata.join(' · '), 'muted'));
        item.append(identity);
        if (business.active != null) {
          const label = detail.kind === 'customer' ? 'İşletme' : 'Üyelik';
          item.append(badge(label + (business.active ? ' aktif' : ' pasif'), business.active ? 'active' : 'neutral'));
        }
        list.append(item);
      }
      card.append(list);
    } else {
      card.append(node('p', detail.kind === 'customer'
        ? 'Bu hesapla ilişkilendirilmiş işletme bulunamadı.'
        : 'Bu hesaba bağlı işletme üyeliği bulunamadı.', 'muted'));
    }
    return card;
  }

  function appointmentCard(activity) {
    const card = detailSection('Randevu etkinliği');
    card.append(facts([
      ['Toplam', numbers.format(activity.total)],
      ['Tamamlanan', numbers.format(activity.completed)],
      ['İptal edilen', numbers.format(activity.cancelled)],
      ['Gelmedi', numbers.format(activity.noShow)]
    ], 'user-facts user-appointment-stats'));
    return card;
  }

  function historyCard(history) {
    const card = detailSection('İşlem geçmişi');
    if (!history.length) {
      card.append(node('p', 'Bu hesabın erişimiyle ilgili işlem kaydı yok.', 'muted'));
      return card;
    }
    const list = node('ol', null, 'user-detail-list user-history');
    for (const event of history) {
      const item = node('li');
      const copy = node('div');
      const label = event.action === 'ban' ? 'Hesap askıya alındı'
        : event.action === 'unban' ? 'Askı kaldırıldı' : 'Hesap erişimi işlemi';
      copy.append(node('strong', label), node('p', event.reason, 'user-reason'), node('p', event.actorEmail, 'muted'));
      item.append(copy, dateNode(event.createdAt, true));
      list.append(item);
    }
    card.append(list);
    return card;
  }

  function createDetail({request,onExpired}) {
    const title = element('user-detail-title');
    const meta = element('user-detail-meta');
    const status = element('user-detail-badge');
    const feedback = element('user-detail-feedback');
    const announcement = element('user-detail-announcement');
    const content = element('user-detail-content');
    const maxReason = 300;
    let path, detail, reading, saving, draft, confirm, notice;

    function clear() {
      reading?.abort();
      saving?.abort();
      path = detail = reading = saving = draft = confirm = notice = null;
      content.replaceChildren();
      content.removeAttribute('aria-busy');
      title.textContent = 'Kullanıcı detayı';
      meta.textContent = announcement.textContent = '';
      status.replaceChildren();
      meta.hidden = status.hidden = true;
      feedback.hidden = true;
      feedback.replaceChildren();
    }

    function message(text, error = false) {
      feedback.hidden = !text;
      feedback.classList.toggle('detail-feedback-error', error);
      feedback.replaceChildren();
      if (text) {
        const paragraph = node('p');
        paragraph.setAttribute('role', error ? 'alert' : 'status');
        feedback.append(paragraph);
        paragraph.textContent = text;
      }
    }

    function showSkeleton() {
      const skeleton = node('div', null, 'detail-skeletons loading-sheen');
      skeleton.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 2; i++) {
        const card = node('div', null, 'detail-card detail-skeleton');
        card.append(node('span'),node('span'),node('span'));
        skeleton.append(card);
      }
      content.replaceChildren(skeleton);
    }

    function showLoadError(error, focus) {
      const card = node('div', null, 'detail-card section-state');
      const gone = error.status === 404;
      const text = node('p', gone ? 'Kullanıcı hesabı bulunamadı.' : 'Hesap bilgileri yüklenemedi.', 'error-text');
      text.setAttribute('role', 'alert');
      text.tabIndex = -1;
      card.append(text);
      if (!gone) {
        const retry = node('button', 'Tekrar dene', 'button');
        retry.type = 'button';
        retry.addEventListener('click', () => load({focus:true}));
        card.append(retry);
        if (focus) queueMicrotask(() => retry.focus());
      } else if (focus) {
        queueMicrotask(() => text.focus());
      }
      content.replaceChildren(card);
    }

    function accessCard() {
      const card = detailSection('Hesap erişimi');
      card.append(accountBadge(detail.banned));
      if (detail.ban) card.append(facts([
        ['Askıya alınma tarihi', dateNode(detail.ban.bannedAt, true)],
        ['Askıya alma gerekçesi', node('span', detail.ban.reason, 'user-reason')]
      ]));
      if (detail.protected) {
        card.append(node('p', 'Korunan yönetici hesabı. Bu panelde hesap erişimi değiştirilemez.', 'user-protected'));
        return card;
      }
      if (!canEdit()) return card;
      const scope = detail.kind === 'customer'
        ? 'Askı, müşteri hesabının açık oturumlarını kapatır ve yeniden girişini durdurur.'
        : 'Askı, bu hesabın tüm işletmelerdeki panel oturumlarını kapatır ve personel, işletme sahibi ve yönetici olarak yeniden girişini durdurur.';
      card.append(node('p', scope + ' Mevcut randevular ve aynı e-postayla açılmış diğer hesap türü korunur.', 'muted'));
      const toggle = node('button', detail.banned ? 'Askıyı kaldır' : 'Hesabı askıya al', 'button user-access-toggle');
      toggle.id = 'user-access-toggle';
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', String(Boolean(confirm)));
      toggle.setAttribute('aria-controls', 'user-access-confirm');
      const form = node('form', null, 'user-access-form');
      form.id = 'user-access-confirm';
      form.hidden = !confirm;
      const subject = detail.kind === 'customer' ? 'Bu müşteri hesabı' : 'Bu işletme paneli hesabı';
      const affected = detail.kind === 'customer' ? 'müşteri hesabını' : 'tüm işletmelerdeki panel erişimini';
      const prompt = node('p', detail.banned
        ? subject + ' yeniden kullanılabilecek.'
        : accountName(detail) + ' adlı kullanıcının ' + affected + ' askıya almayı onaylayın.');
      const label = node('label', 'İşlem gerekçesi');
      label.htmlFor = 'user-access-reason';
      const reason = node('textarea');
      reason.id = 'user-access-reason';
      reason.name = 'reason';
      reason.required = true;
      reason.maxLength = maxReason;
      reason.placeholder = 'İşlemin gerekçesini yazın';
      reason.rows = 3;
      reason.value = draft || '';
      reason.setAttribute('aria-describedby', 'user-access-hint user-access-error');
      const hint = node('p', 'Zorunlu. En fazla 300 karakter. Gerekçe işlem geçmişine kaydedilir.', 'muted');
      hint.id = 'user-access-hint';
      const errorView = node('p', null, 'error-text');
      errorView.id = 'user-access-error';
      errorView.setAttribute('role', 'alert');
      const controls = node('div', null, 'user-access-controls');
      const submit = node('button', detail.banned ? 'Kaldırmayı onayla' : 'Askıya almayı onayla', 'button primary');
      submit.type = 'submit';
      const cancel = node('button', 'Vazgeç', 'button');
      cancel.type = 'button';
      controls.append(submit, cancel);
      form.append(prompt,label,reason,hint,errorView,controls);
      function showConfirm(open) {
        if (saving) return;
        confirm = open;
        form.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        if (open) {
          reason.focus();
        } else {
          reason.value = draft = '';
          reason.removeAttribute('aria-invalid');
          errorView.textContent = '';
          toggle.focus();
        }
      }
      toggle.addEventListener('click', () => showConfirm(!confirm));
      cancel.addEventListener('click', () => showConfirm(false));
      form.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !saving) {
          event.preventDefault();
          showConfirm(false);
        }
      });
      reason.addEventListener('input', () => {
        draft = reason.value;
        errorView.textContent = '';
        reason.removeAttribute('aria-invalid');
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (!canEdit() || saving || reading || !confirm) return;
        const value = reason.value.trim();
        if (!value || value.length > maxReason) {
          errorView.textContent = '1 ile 300 karakter arasında bir işlem gerekçesi girin.';
          reason.setAttribute('aria-invalid', 'true');
          reason.focus();
          return;
        }
        save({value,reason,submit,cancel,toggle,errorView});
      });
      card.append(toggle, form);
      return card;
    }

    function render(focus) {
      title.textContent = accountName(detail);
      document.title = title.textContent + ' | Hallet Yönetim';
      meta.textContent = detail.kind === 'customer' ? 'Müşteri hesabı' : 'İşletme paneli hesabı';
      meta.hidden = false;
      status.replaceChildren(accountBadge(detail.banned));
      status.hidden = false;
      const grid = node('div', null, 'user-detail-grid');
      grid.append(profileCard(detail), accessCard());
      const cards = [grid, businessCard(detail)];
      if (detail.activity) cards.push(appointmentCard(detail.activity));
      cards.push(historyCard(detail.history));
      content.replaceChildren(...cards);
      if (focus) {
        const target = element(confirm ? 'user-access-reason' : 'user-access-toggle');
        (target || title).focus({preventScroll:true});
      }
    }

    async function load({focus = false} = {}) {
      reading?.abort();
      const pending = reading = new AbortController();
      const previous = detail;
      content.setAttribute('aria-busy', 'true');
      announcement.textContent = 'Hesap bilgileri yükleniyor…';
      showSkeleton();
      try {
        const data = await request(path, {signal:pending.signal});
        if (pending.signal.aborted) return;
        if (notice?.conflict && (data.banned !== previous?.banned || data.protected)) confirm = false;
        detail = data;
        render(focus);
        if (notice) message(notice.text, notice.conflict);
        announcement.textContent = 'Hesap bilgileri yüklendi.';
      } catch (error) {
        if (pending.signal.aborted || onExpired(error)) return;
        status.hidden = true;
        showLoadError(error, focus);
        if (notice) message(notice.text, notice.conflict);
        announcement.textContent = '';
      } finally {
        if (!pending.signal.aborted) {
          reading = null;
          content.removeAttribute('aria-busy');
        }
      }
    }

    async function save({value,reason,submit,cancel,toggle,errorView}) {
      if (!canEdit()) return;
      const pending = saving = new AbortController();
      const expectedBanned = detail.banned;
      const submitText = submit.textContent;
      draft = reason.value;
      reason.readOnly = true;
      for (const button of [submit,cancel,toggle]) button.setAttribute('aria-disabled', 'true');
      submit.textContent = 'Kaydediliyor…';
      errorView.textContent = '';
      notice = null;
      message(null);
      try {
        const result = await request(path + '/suspension', {
          method:'PUT',
          body:{banned:!expectedBanned,expectedBanned,reason:value},
          signal:pending.signal
        });
        if (pending.signal.aborted) return;
        notice = {text:result.banned ? 'Hesap askıya alındı.' : 'Hesabın askısı kaldırıldı.'};
        draft = '';
        confirm = false;
      } catch (error) {
        if (pending.signal.aborted || onExpired(error)) return;
        if (error.status === 409) {
          notice = {conflict:true,text:'Hesap durumu değişti. Güncel erişim durumunu kontrol edin.'};
        } else {
          errorView.textContent = error.publicMessage || 'İşlem kaydedilemedi. Tekrar deneyin.';
        }
      } finally {
        if (!pending.signal.aborted) {
          saving = null;
          reason.readOnly = false;
          for (const button of [submit,cancel,toggle]) button.removeAttribute('aria-disabled');
          submit.textContent = submitText;
        }
      }
      if (notice && !pending.signal.aborted) {
        if (!notice.conflict) status.replaceChildren(accountBadge(!expectedBanned));
        load({focus:true});
      }
    }

    return {
      open(kind,id) {
        const nextPath = userPath(kind,id);
        if (path === nextPath) return;
        clear();
        document.title = 'Kullanıcı detayı | Hallet Yönetim';
        path = nextPath;
        load();
      },
      clear
    };
  }

  window.halletPlatformUsers = {
    create(options) {
      const directory = createDirectory(options);
      const detail = createDetail(options);
      return {
        open() {
          detail.clear();
          directory.open();
        },
        openDetail(kind,id) { detail.open(kind,id); },
        clear() {
          directory.clear();
          detail.clear();
        }
      };
    }
  };
})();
