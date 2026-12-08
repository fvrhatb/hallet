(() => {
  'use strict';

  const statuses = {open:'Açık', answered:'Yanıtlandı', resolved:'Çözüldü'};
  const categories = {
    booking:'Randevular', billing:'Abonelik ve ödeme', technical:'Teknik sorun',
    account:'Hesap ve erişim', other:'Diğer'
  };
  const ticketIdPattern = /^[1-9]\d{0,19}$/;
  const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const dateTime = new Intl.DateTimeFormat('tr-TR', {
    dateStyle:'medium', timeStyle:'short', timeZone:'Europe/Istanbul'
  });
  const countsFormat = new Intl.NumberFormat('tr-TR');

  function ticketFromUrl() {
    const value = new URLSearchParams(location.search).get('destek');
    return ticketIdPattern.test(value || '') ? value : null;
  }

  function writeTicketUrl(id, active = true) {
    const url = new URL(location.href);
    if (id) url.searchParams.set('destek', id);
    else url.searchParams.delete('destek');
    if (active) url.hash = 'destek';
    else if (url.hash === '#destek') url.hash = '';
    if (url.href !== location.href) history.replaceState(history.state, '', url);
  }

  function element(tag, text = '', className) {
    const value = document.createElement(tag);
    if (text) value.textContent = text;
    if (className) value.className = className;
    return value;
  }

  function time(value) {
    const date = new Date(value);
    if (!value || !Number.isFinite(date.getTime())) return document.createTextNode('—');
    const result = element('time', dateTime.format(date));
    result.dateTime = date.toISOString();
    return result;
  }

  function status(value) {
    const known = Object.hasOwn(statuses, value);
    return element('span', known ? statuses[value] : '—', 'owner-support-badge' + (known ? ' is-' + value : ''));
  }

  function category(value) {
    return Object.hasOwn(categories, value) ? categories[value] : categories.other;
  }

  function state(target, text, retry, skeleton) {
    const block = element('div', '', 'owner-support-state');
    const content = element('p', text, retry ? 'owner-support-error' : 'muted');
    content.setAttribute('role', retry ? 'alert' : 'status');
    block.append(content);
    if (skeleton) {
      const tickets = skeleton === 'tickets';
      const placeholder = element('div', '', 'owner-support-skeleton loading-sheen is-' + skeleton);
      placeholder.setAttribute('aria-hidden', 'true');
      for (let index = 0; index < (tickets ? 3 : 2); index++) {
        const row = element('div', '', 'owner-support-skeleton-row');
        row.append(element('span', '', 'booking-sheen'), element('span', '', 'booking-sheen'));
        if (tickets) row.append(element('span', '', 'booking-sheen'));
        placeholder.append(row);
      }
      block.append(placeholder);
    }
    if (retry) {
      const button = element('button', 'Yeniden dene', 'button secondary');
      button.type = 'button';
      button.addEventListener('click', retry);
      block.append(button);
    }
    target.replaceChildren(block);
  }

  function formLoading(form, kind, message, fields) {
    const loading = element('div', '', 'owner-support-form owner-support-submit-loading');
    if (kind === 'reply') loading.classList.add('owner-support-reply');
    loading.dataset.supportSubmitLoading = kind;
    loading.hidden = true;
    const status = element('p', '', 'owner-support-submit-status');
    status.setAttribute('role', 'status');
    status.tabIndex = -1;
    const shapes = element('div', '', 'owner-support-submit-shapes loading-sheen');
    shapes.setAttribute('aria-hidden', 'true');
    for (const field of fields) {
      const row = element('div', '', 'owner-support-submit-field ' + field);
      row.append(element('span', '', 'booking-sheen'), element('span', '', 'booking-sheen'));
      shapes.append(row);
    }
    shapes.append(element('span', '', 'booking-sheen owner-support-submit-action'));
    loading.append(status, shapes);
    form.before(loading);
    return {loading, status, message};
  }

  function mount(root, {request, readBusiness}) {
    const byId = id => root.querySelector('#support-' + id);
    const grid = byId('grid');
    const list = byId('tickets');
    const listState = byId('list-state');
    const filter = byId('filter');
    const createForm = byId('create-form');
    const replyForm = byId('reply-form');
    const createLoading = formLoading(createForm, 'create', 'Destek talebi gönderiliyor…', ['input', 'input', 'textarea']);
    const replyLoading = formLoading(replyForm, 'reply', 'Yanıt gönderiliyor…', ['textarea']);
    const messageList = byId('messages');
    const countNodes = [...byId('counts').querySelectorAll('[data-support-count]')];
    let active = false;
    let mode = 'list';
    let activeTicket = null;
    let ticketRows = [];
    let messageRows = [];
    let listCursor;
    let messageCursor;
    let listRequest;
    let detailRequest;
    let writeRequest;
    const fingerprints = new Map();
    const formWrites = new WeakMap();

    function setMode(nextMode) {
      mode = nextMode;
      grid.dataset.viewMode = mode;
      byId('new').setAttribute('aria-expanded', String(mode === 'compose'));
      byId('compose').hidden = mode !== 'compose';
      byId('detail').hidden = mode !== 'detail';
      byId('placeholder').hidden = mode !== 'list';
    }

    function renderList() {
      const rows = ticketRows.map(item => {
        const card = element('button', '', 'owner-support-ticket');
        card.type = 'button';
        card.dataset.id = item.id;
        if (item.id === activeTicket) card.setAttribute('aria-current', 'true');
        const title = element('strong', item.subject);
        const lead = element('span', '', 'owner-support-ticket-lead');
        lead.append(element('span', '#' + item.id), status(item.status));
        const line = element('span', '', 'owner-support-ticket-meta');
        line.append(category(item.category), ' · ', time(item.updatedAt || item.createdAt));
        card.append(lead, title, line);
        card.addEventListener('click', () => openTicket(item.id, true));
        const row = element('li');
        row.append(card);
        return row;
      });
      list.replaceChildren(...rows);
      byId('more').hidden = !listCursor;
    }

    async function loadList(before = null) {
      listRequest?.abort();
      const current = listRequest = new AbortController();
      const {signal} = current;
      const newPage = before === null;
      byId('list-region').setAttribute('aria-busy', 'true');
      byId('more').disabled = true;
      if (newPage) {
        state(listState, 'Talepler yükleniyor…', null, ticketRows.length === 0 ? 'tickets' : undefined);
      } else {
        state(listState, 'Daha fazla talep yükleniyor…');
      }
      try {
        const query = new URLSearchParams({status:filter.value});
        if (before) query.set('before', before);
        const data = await request('owner/support?' + query, {signal});
        if (signal.aborted) return;
        if (!Array.isArray(data.tickets)) throw new Error('Talep listesi yüklenemedi.');
        const known = new Set(newPage ? [] : ticketRows.map(row => row.id));
        const added = data.tickets.filter(row => !known.has(row.id));
        ticketRows = newPage ? data.tickets : [...ticketRows, ...added];
        listCursor = data.nextCursor;
        for (const node of countNodes) {
          const count = Number(data.counts?.[node.dataset.supportCount]);
          node.textContent = Number.isFinite(count) ? countsFormat.format(count) : '—';
        }
        listState.replaceChildren();
        renderList();
        if (ticketRows.length === 0) {
          state(listState, filter.value === 'all' ? 'Henüz bir destek talebiniz yok.' : 'Bu durumda talep bulunmuyor.');
        } else if (!newPage) {
          const firstNew = Array.from(list.querySelectorAll('button')).find(button => button.dataset.id === added[0]?.id);
          (firstNew || byId('inbox-title')).focus({preventScroll:true});
        }
      } catch (error) {
        if (!signal.aborted) state(listState, error.message || 'Talepler yüklenemedi.', () => loadList(before));
      } finally {
        if (listRequest === current) {
          byId('list-region').setAttribute('aria-busy', 'false');
          byId('more').disabled = false;
        }
      }
    }

    function renderMessages() {
      messageList.replaceChildren(...messageRows.map(message => {
        const support = message.authorRole === 'support';
        const row = element('li', '', 'owner-support-message ' + (support ? 'from-support' : 'from-business'));
        row.tabIndex = -1;
        if (message.id) row.dataset.id = message.id;
        const bubble = element('article', '', 'owner-support-bubble');
        const header = element('header');
        header.append(element('strong', message.authorLabel || (support ? 'Hallet Destek' : 'İşletme')), time(message.createdAt));
        bubble.append(header, element('p', message.body));
        row.append(bubble);
        return row;
      }));
      byId('older').hidden = !messageCursor;
    }

    function resetDetail() {
      messageRows = [];
      messageCursor = null;
      messageList.replaceChildren();
      byId('detail-state').replaceChildren();
      byId('detail-title').textContent = 'Talep ayrıntıları';
      byId('detail-meta').replaceChildren();
      byId('detail-status').replaceChildren();
      byId('older').hidden = true;
      byId('resolved').hidden = true;
      byId('reply-error').textContent = '';
      replyForm.reset();
      replyForm.hidden = true;
    }

    async function loadThread(id, before = null, focus = false) {
      detailRequest?.abort();
      const current = detailRequest = new AbortController();
      const {signal} = current;
      const firstPage = before === null;
      byId('thread').setAttribute('aria-busy', 'true');
      byId('older').disabled = true;
      if (!messageRows.length || !firstPage) {
        state(byId('detail-state'), 'Konuşma yükleniyor…', null, firstPage ? 'thread' : undefined);
      }
      try {
        const args = before ? '?' + new URLSearchParams({messageBefore:before}) : '';
        const data = await request('owner/support/' + encodeURIComponent(id) + args, {signal});
        if (signal.aborted) return;
        if (!data.ticket || !Array.isArray(data.messages)) throw new Error('Konuşma yüklenemedi.');
        const ticket = data.ticket;
        const known = new Set(firstPage ? [] : messageRows.map(message => message.id));
        const added = data.messages.filter(message => !known.has(message.id));
        messageRows = firstPage ? data.messages : [...added, ...messageRows];
        messageCursor = data.nextMessageCursor;
        byId('detail-state').replaceChildren();
        byId('detail-title').textContent = ticket.subject;
        byId('detail-meta').replaceChildren('#' + ticket.id + ' · ' + category(ticket.category) + ' · ', time(ticket.createdAt));
        byId('detail-status').replaceChildren(status(ticket.status));
        const resolved = ticket.status === 'resolved';
        byId('resolved').hidden = !resolved;
        replyForm.hidden = resolved;
        renderMessages();
        if (!messageRows.length) state(byId('detail-state'), 'Bu talepte henüz mesaj yok.');
        if (focus && firstPage) byId('detail-title').focus();
        if (!firstPage) {
          const firstNew = Array.from(messageList.children).find(message => message.dataset.id === added[0]?.id);
          (firstNew || byId('detail-title')).focus();
        }
      } catch (error) {
        if (!signal.aborted) state(byId('detail-state'), error.message || 'Konuşma yüklenemedi.', () => loadThread(id, before, focus));
      } finally {
        if (detailRequest === current) {
          byId('thread').setAttribute('aria-busy', 'false');
          byId('older').disabled = false;
        }
      }
    }

    function openTicket(id, focus = false) {
      if (!ticketIdPattern.test(id)) return;
      if (mode !== 'detail' || activeTicket !== id) {
        writeRequest?.abort();
        resetDetail();
      }
      byId('notice').textContent = '';
      activeTicket = id;
      writeTicketUrl(id);
      setMode('detail');
      for (const row of list.querySelectorAll('button')) {
        if (row.dataset.id === id) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
      }
      if (focus) byId('detail-title').focus();
      return loadThread(id, null, false);
    }

    function openList() {
      const previous = activeTicket;
      detailRequest?.abort();
      writeRequest?.abort();
      resetDetail();
      activeTicket = null;
      byId('create-error').textContent = '';
      setMode('list');
      writeTicketUrl(null);
      let target;
      for (const row of list.querySelectorAll('button')) {
        if (row.dataset.id === previous) target = row;
        row.removeAttribute('aria-current');
      }
      (target || byId('inbox-title')).focus({preventScroll:true});
    }

    function openComposer() {
      detailRequest?.abort();
      writeRequest?.abort();
      activeTicket = null;
      resetDetail();
      for (const row of list.querySelectorAll('button')) row.removeAttribute('aria-current');
      byId('notice').textContent = '';
      writeTicketUrl(null);
      setMode('compose');
      createForm.elements.category.focus();
    }

    async function identity(path, body) {
      const value = JSON.stringify([readBusiness(), path, body]);
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
      const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      const storageKey = 'hallet-owner-support:' + fingerprint;
      let id = fingerprints.get(storageKey);
      if (!id) {
        try { id = sessionStorage.getItem(storageKey); } catch { /* Storage can be unavailable. */ }
        if (!requestIdPattern.test(id || '')) {
          id = crypto.randomUUID();
          try { sessionStorage.setItem(storageKey, id); } catch { /* Storage can be unavailable. */ }
        }
        fingerprints.set(storageKey, id);
      }
      return {id, storageKey};
    }

    function discardIdentity({id,storageKey}) {
      if (fingerprints.get(storageKey) === id) fingerprints.delete(storageKey);
      try {
        if (sessionStorage.getItem(storageKey) === id) sessionStorage.removeItem(storageKey);
      } catch { /* Storage can be unavailable. */ }
    }

    async function submit(form, path, body, onSuccess, errorNode) {
      if (writeRequest && !writeRequest.signal.aborted) return;
      const current = writeRequest = new AbortController();
      formWrites.set(form,current);
      const {signal} = current;
      const button = form.querySelector('[type=submit]');
      const {loading, status, message} = form === replyForm ? replyLoading : createLoading;
      const previousFocus = document.activeElement;
      const hadFocus = form.contains(previousFocus);
      const height = form.getBoundingClientRect().height;
      if (height) loading.style.minBlockSize = height + 'px';
      button.disabled = true;
      form.setAttribute('aria-busy', 'true');
      errorNode.textContent = '';
      form.setAttribute('data-support-sending', '');
      loading.hidden = false;
      status.textContent = message;
      if (hadFocus) status.focus({preventScroll:true});
      let requestIdentity;
      let failureMessage;
      try {
        requestIdentity = await identity(path, body);
        if (signal.aborted) return;
        const data = await request(path, {method:'POST', body:{...body,requestId:requestIdentity.id}, signal});
        if (signal.aborted) return;
        discardIdentity(requestIdentity);
        onSuccess(data);
      } catch (error) {
        if (signal.aborted) return;
        if (requestIdentity && error.code === 'SUPPORT_REQUEST_ID_CONFLICT') {
          discardIdentity(requestIdentity);
          failureMessage = 'Bu mesaj önceki bir işlemle eşleşti. Göndermek için yeniden deneyin.';
        } else {
          failureMessage = error.message || 'Mesaj gönderilemedi.';
        }
      } finally {
        if(formWrites.get(form)===current){
          const restoreFocus = hadFocus && !signal.aborted && (document.activeElement === status || document.activeElement === document.body);
          status.textContent = '';
          loading.hidden = true;
          button.disabled = false;
          form.removeAttribute('data-support-sending');
          form.setAttribute('aria-busy', 'false');
          if (failureMessage) errorNode.textContent = failureMessage;
          if (restoreFocus && previousFocus.getClientRects().length) previousFocus.focus({preventScroll:true});
        }
        if (writeRequest === current) writeRequest = null;
      }
    }

    function resetForm(form, errorNode) {
      form.reset();
      errorNode.textContent = '';
    }

    byId('new').addEventListener('click', openComposer);
    byId('compose-close').addEventListener('click', () => {
      openList();
      resetForm(createForm, byId('create-error'));
      byId('new').focus();
    });
    byId('back').addEventListener('click', openList);
    filter.addEventListener('change', () => {
      ticketRows = [];
      listCursor = null;
      renderList();
      void loadList();
    });
    byId('refresh').addEventListener('click', () => {
      void loadList();
      if (activeTicket) void loadThread(activeTicket);
    });
    byId('more').addEventListener('click', () => {
      if (listCursor) void loadList(listCursor);
    });
    byId('older').addEventListener('click', () => {
      if (activeTicket && messageCursor) void loadThread(activeTicket, messageCursor);
    });
    createForm.addEventListener('submit', event => {
      event.preventDefault();
      const values = new FormData(createForm);
      const subject = values.get('subject').trim();
      const message = values.get('message').trim();
      const category = values.get('category');
      const error = byId('create-error');
      if (!subject || !message) {
        error.textContent = 'Konu ve mesaj alanlarını doldurun.';
        (subject ? createForm.elements.message : createForm.elements.subject).focus();
        return;
      }
      void submit(createForm, 'owner/support', {subject,category,message}, data => {
        resetForm(createForm, error);
        filter.value = 'all';
        void loadList();
        void openTicket(String(data.id), true);
        byId('notice').textContent = 'Destek talebi oluşturuldu.';
      }, error);
    });
    replyForm.addEventListener('submit', event => {
      event.preventDefault();
      if (!activeTicket) return;
      const id = activeTicket;
      const message = replyForm.elements.message.value.trim();
      const error = byId('reply-error');
      if (!message) {
        error.textContent = 'Yanıtınızı yazın.';
        replyForm.elements.message.focus();
        return;
      }
      void submit(replyForm, 'owner/support/' + encodeURIComponent(id) + '/replies', {message}, () => {
        resetForm(replyForm, error);
        byId('notice').textContent = 'Yanıt gönderildi.';
        void loadThread(id);
        void loadList();
      }, error);
    });

    function load() {
      const id = ticketFromUrl();
      if (active) return;
      active = true;
      const listReady = loadList();
      if (id) return Promise.all([listReady, openTicket(id)]);
      writeTicketUrl(null);
      return listReady;
    }

    function clear() {
      active = false;
      listRequest?.abort();
      detailRequest?.abort();
      writeRequest?.abort();
      activeTicket = null;
      listCursor = null;
      ticketRows = [];
      listState.replaceChildren();
      byId('notice').textContent = '';
      for (const node of countNodes) node.textContent = '—';
      filter.value = 'all';
      renderList();
      resetDetail();
      resetForm(createForm, byId('create-error'));
      setMode('list');
    }

    return {load, clear};
  }

  globalThis.halletOwnerSupport = {mount, ticketFromUrl, writeTicketUrl};
})();
