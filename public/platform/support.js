'use strict';

(() => {
  const canEdit = () => globalThis.halletPlatformCan?.('destek', 'write') !== false;
  const labels = {open: 'Yanıt bekliyor', answered: 'Yanıtlandı', resolved: 'Çözüldü'};
  const categories = {booking: 'Randevular', billing: 'Faturalandırma', technical: 'Teknik sorun', account: 'Hesap ve erişim', other: 'Diğer'};
  const mailLabels = {
    pending: 'E-posta kuyrukta',
    processing: 'E-posta gönderiliyor',
    sent: 'E-posta sağlayıcıya iletildi',
    failed: 'E-posta gönderilemedi',
    unknown: 'E-posta sonucu doğrulanamadı'
  };
  const date = new Intl.DateTimeFormat('tr-TR', {day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Istanbul'});
  const shortDate = new Intl.DateTimeFormat('tr-TR', {day:'numeric',month:'short',timeZone:'Europe/Istanbul'});
  const number = new Intl.NumberFormat('tr-TR');
  const mobile = matchMedia('(max-width: 700px)');
  const byName = (dictionary, key, fallback = '') => Object.hasOwn(dictionary, key) ? dictionary[key] : fallback;

  function node(tag, className, contents) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (contents) element.textContent = contents;
    return element;
  }

  function formatted(value, formatter = date) {
    const instant = new Date(value);
    if (!value || !Number.isFinite(instant.getTime())) return '';
    return formatter.format(instant);
  }

  function time(value, formatter) {
    const element = node('time', '', formatted(value, formatter));
    if (element.textContent) element.dateTime = new Date(value).toISOString();
    return element;
  }

  function badge(element, status) {
    element.className = 'support-status ' + (Object.hasOwn(labels, status) ? 'support-' + status : '');
    element.textContent = byName(labels, status);
    return element;
  }

  async function replyIdentity(ticketId, message) {
    const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([ticketId, message])));
    const digest = Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
    const key = 'hallet-support-reply:' + digest;
    let requestId = crypto.randomUUID();
    try {
      const stored = sessionStorage.getItem(key);
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(stored || '')) requestId = stored;
      else sessionStorage.setItem(key, requestId);
    } catch { /* Storage can be unavailable. */ }
    return {key, requestId};
  }

  function create({request, onExpired}) {
    const el = name => document.getElementById('support-' + name);
    const inbox = el('inbox'), rows = el('rows'), messageList = el('messages');
    const queryInput = el('query'), filter = el('filter'), reply = el('reply'), dialog = el('dialog');
    const sendButton = el('send'), resolveButton = el('resolve');
    const replyForm = el('reply-form'), replyLoading = el('reply-loading'), replyProgress = el('reply-progress');
    const resolveLoading = el('resolve-loading'), resolveProgress = el('resolve-progress');
    let listRequest, detailRequest, writeRequest, ticket, selection;
    let tickets = [], messages = [];
    let nextList, nextMessages;
    let threadExpanded = false;
    let query = '';
    let activeFilter = 'all';
    let attemptedReply = null;

    function textState(name, value = '') {
      const field = el(name);
      field.textContent = value;
      field.hidden = !value;
    }

    function announce(message) { el('status').textContent = message; }

    function rowButton(id) { return Array.from(rows.querySelectorAll('.support-row')).find(row => row.dataset.ticket === id); }

    function setControlsBusy(operation) {
      const busy = Boolean(operation);
      const replying = operation === 'reply';
      const resolving = operation === 'resolve';
      if (replying) replyLoading.style.minBlockSize = replyForm.getBoundingClientRect().height + 'px';
      reply.disabled = sendButton.disabled = resolveButton.disabled = el('confirm').disabled = el('cancel').disabled = busy;
      replyForm.toggleAttribute('data-support-sending', replying);
      replyForm.setAttribute('aria-busy', String(replying));
      replyLoading.hidden = !replying;
      resolveLoading.hidden = !resolving;
      el('resolve-actions').hidden = resolving;
      replyProgress.textContent = replying ? 'Yanıt gönderiliyor…' : '';
      resolveProgress.textContent = resolving ? 'Talep çözüldü olarak işaretleniyor…' : '';
      if (busy) (replying ? replyProgress : resolveProgress).focus({preventScroll:true});
    }

    function renderTickets() {
      rows.replaceChildren(...tickets.map(item => {
        const row = node('li');
        const control = node('button', 'support-row');
        const id = String(item.id);
        control.type = 'button';
        control.dataset.ticket = id;
        control.setAttribute('aria-pressed', String(selection === id));
        const top = node('span', 'support-row-top');
        top.append(node('span', '', '#' + id + ' · ' + byName(categories, item.category, 'Destek')), time(item.updatedAt, shortDate));
        const bottom = node('span', 'support-row-bottom');
        bottom.append(node('span', 'support-row-business', item.businessName), badge(node('span'), item.status));
        control.append(top, node('strong', 'support-row-subject', item.subject), bottom);
        control.addEventListener('click', () => selectTicket(id));
        row.append(control);
        return row;
      }));
      rows.hidden = !tickets.length;
    }

    async function loadList({before, keep = false, focusNew = false} = {}) {
      listRequest?.abort();
      const controller = listRequest = new AbortController();
      const hasRows = tickets.length > 0;
      el('list').setAttribute('aria-busy', 'true');
      el('load-more').disabled = true;
      el('list-error').hidden = true;
      el('list-empty').hidden = true;
      const showSkeleton = !before && !(keep && hasRows);
      el('list-loading').hidden = !showSkeleton;
      if (showSkeleton) {
        rows.hidden = true;
        el('list-footer').hidden = true;
      }
      const params = new URLSearchParams({status: activeFilter});
      if (query) params.set('q', query);
      if (before) params.set('before', before);
      try {
        const result = await request('/support?' + params, {signal: controller.signal});
        if (controller.signal.aborted) return;
        const seen = new Set(before ? tickets.map(row => String(row.id)) : []);
        const incoming = result.tickets.filter(row => !seen.has(String(row.id)));
        tickets = before ? [...tickets, ...incoming] : incoming;
        nextList = result.nextCursor;
        renderTickets();
        for (const status of Object.keys(labels)) {
          const count = Number(result.counts?.[status]);
          el('count-' + status).textContent = Number.isFinite(count) ? number.format(count) : '—';
        }
        el('list-empty').hidden = tickets.length > 0;
        el('empty-text').textContent = activeFilter === 'all' && !query ? 'Henüz gelen destek talebi yok.' : 'Bu filtrelere uyan destek talebi bulunamadı.';
        el('list-footer').hidden = !nextList;
        announce(tickets.length ? number.format(tickets.length) + ' talep listelendi.' : '');
        if (focusNew && incoming.length) rowButton(String(incoming[0].id))?.focus();
        else if (focusNew) el('list-title').focus();
      } catch (error) {
        if (controller.signal.aborted || onExpired(error)) return;
        el('list-error-text').textContent = error.publicMessage || 'Talepler yüklenemedi.';
        el('list-error').hidden = false;
      } finally {
        if (listRequest === controller) {
          listRequest = null;
          el('list-loading').hidden = true;
          el('list').setAttribute('aria-busy', 'false');
          el('load-more').disabled = false;
        }
      }
    }

    function renderThread() {
      el('thread-ref').textContent = 'Talep #' + ticket.id + ' · ' + byName(categories, ticket.category, 'Destek');
      el('thread-title').textContent = ticket.subject;
      el('thread-business').textContent = ticket.businessName || '';
      badge(el('thread-status'), ticket.status);
      const resolved = ticket.status === 'resolved';
      replyForm.hidden = resolveButton.hidden = resolved || !canEdit();
      const closedAt = formatted(ticket.resolvedAt);
      textState('closed', resolved ? (closedAt ? 'Çözüldü · ' + closedAt : 'Bu talep çözüldü.') : '');
      messageList.replaceChildren(...messages.map(item => {
        const operator = item.authorRole === 'support';
        const message = node('li', 'support-message' + (operator ? ' support-message-operator' : ''));
        message.dataset.message = String(item.id);
        message.tabIndex = -1;
        const heading = node('div', 'support-message-heading');
        heading.append(node('strong', '', item.authorLabel || (operator ? 'Hallet Destek' : ticket.businessName || 'İşletme')), time(item.createdAt));
        message.append(heading, node('p', 'support-message-text', item.body));
        const mail = operator && byName(mailLabels, item.emailStatus);
        if (mail) {
          const state = node('p', 'support-message-mail', mail);
          state.dataset.state = item.emailStatus;
          message.append(state);
        }
        return message;
      }));
      el('message-footer').hidden = !nextMessages;
      el('detail-content').hidden = false;
    }

    async function loadDetail({before, keep = false, focus = false} = {}) {
      const id = selection;
      if (!id) return;
      detailRequest?.abort();
      const controller = detailRequest = new AbortController();
      el('detail').setAttribute('aria-busy', 'true');
      el('load-messages').disabled = true;
      el('detail-error').hidden = true;
      textState('message-error');
      const showSkeleton = !before && !(keep && ticket);
      el('detail-loading').hidden = !showSkeleton;
      if (showSkeleton) el('detail-content').hidden = true;
      const suffix = before ? '?' + new URLSearchParams({messageBefore: before}) : '';
      try {
        const result = await request('/support/' + encodeURIComponent(id) + suffix, {signal: controller.signal});
        if (controller.signal.aborted || selection !== id) return;
        ticket = result.ticket;
        const seen = new Set(before ? messages.map(message => String(message.id)) : []);
        const incoming = result.messages.filter(message => !seen.has(String(message.id)));
        if (before) {
          messages = [...incoming, ...messages];
          nextMessages = result.nextMessageCursor;
          threadExpanded = true;
        } else if (keep && threadExpanded && incoming.length) {
          const firstId = BigInt(incoming[0].id);
          messages = [...messages.filter(item => BigInt(item.id) < firstId), ...incoming];
        } else {
          messages = incoming;
          nextMessages = result.nextMessageCursor;
        }
        renderThread();
        if (before && incoming.length) {
          Array.from(messageList.children).find(child => child.dataset.message === String(incoming.at(-1).id))?.focus();
          announce('Önceki mesajlar yüklendi.');
        } else if (focus || before) el('thread-title').focus({preventScroll: true});
      } catch (error) {
        if (controller.signal.aborted || selection !== id || onExpired(error)) return;
        if (before) textState('message-error', error.publicMessage || 'Önceki mesajlar yüklenemedi. Tekrar deneyebilirsin.');
        else {
          el('detail-error-text').textContent = error.publicMessage || 'Talep yüklenemedi.';
          el('detail-error').hidden = false;
          if (focus) el('retry-detail').focus();
        }
      } finally {
        if (detailRequest === controller) {
          detailRequest = null;
          el('detail-loading').hidden = true;
          el('detail').setAttribute('aria-busy', 'false');
          el('load-messages').disabled = false;
        }
      }
    }

    function resetDetail() {
      detailRequest?.abort();
      writeRequest?.abort();
      detailRequest = writeRequest = null;
      if (dialog.open) dialog.close();
      selection = ticket = attemptedReply = null;
      messages = [];
      nextMessages = null;
      threadExpanded = false;
      reply.value = '';
      messageList.replaceChildren();
      el('detail-content').hidden = true;
      el('detail').setAttribute('aria-busy', 'false');
      for (const field of ['message-error','action-error','notice','dialog-error','closed']) textState(field);
      for (const field of ['thread-ref','thread-title','thread-business','thread-status','dialog-copy']) el(field).textContent = '';
      setControlsBusy();
    }

    function selectTicket(id) {
      if (selection === id && ticket) {
        el('thread-title').focus({preventScroll: true});
        return;
      }
      resetDetail();
      selection = id;
      for (const row of rows.querySelectorAll('.support-row')) row.setAttribute('aria-pressed', String(row.dataset.ticket === id));
      inbox.dataset.hasTicket = '';
      el('detail').hidden = false;
      el('prompt').hidden = true;
      if (mobile.matches) el('back').focus();
      void loadDetail({focus:true});
    }

    function closeTicket() {
      const id = selection;
      resetDetail();
      delete inbox.dataset.hasTicket;
      el('prompt').hidden = false;
      el('detail').hidden = true;
      for (const row of rows.querySelectorAll('.support-row')) row.setAttribute('aria-pressed', 'false');
      (rowButton(id) || el('list-title')).focus();
    }

    async function submitReply(event) {
      event.preventDefault();
      if (!canEdit() || !ticket || ticket.status === 'resolved' || writeRequest) return;
      const message = reply.value.trim();
      if (!message) {
        textState('action-error','Bir yanıt yaz.');
        reply.focus();
        return;
      }
      const id = selection;
      const controller = writeRequest = new AbortController();
      textState('action-error');
      textState('notice');
      setControlsBusy('reply');
      try {
        const identity = attemptedReply?.message === message ? attemptedReply : {message, ...await replyIdentity(id, message)};
        if (controller.signal.aborted) return;
        attemptedReply = identity;
        const result = await request('/support/' + encodeURIComponent(id) + '/replies', {
          body: {message, requestId:attemptedReply.requestId}, signal:controller.signal
        });
        if (controller.signal.aborted) return;
        try { sessionStorage.removeItem(attemptedReply.key); } catch { /* Storage can be unavailable. */ }
        attemptedReply = null;
        reply.value = '';
        const mail = byName(mailLabels, result.emailStatus);
        textState('notice', 'Yanıt kaydedildi.' + (mail ? ' ' + mail + '.' : ''));
        void loadList({keep:true});
        void loadDetail({keep:true});
      } catch (error) {
        if (controller.signal.aborted || onExpired(error)) return;
        if (error.code === 'SUPPORT_REQUEST_ID_CONFLICT' && attemptedReply) {
          try { sessionStorage.removeItem(attemptedReply.key); } catch { /* Storage can be unavailable. */ }
          attemptedReply = null;
        }
        textState('action-error', error.publicMessage || 'Yanıt kaydedilemedi. Aynı yanıtı yeniden deneyebilirsin.');
        if (error.status === 409) void loadDetail({keep:true});
      } finally {
        if (writeRequest === controller) {
          writeRequest = null;
          setControlsBusy();
          if (!replyForm.hidden) reply.focus({preventScroll:true});
        }
      }
    }

    function askResolve() {
      if (!canEdit() || !ticket || ticket.status === 'resolved' || writeRequest) return;
      el('dialog-copy').textContent = '“' + ticket.subject + '” talebi kapatılacak ve konuşmaya yeni yanıt eklenemeyecek.';
      textState('dialog-error');
      dialog.showModal();
    }

    async function resolve() {
      if (!canEdit() || !ticket || ticket.status === 'resolved' || writeRequest) return;
      const id = selection;
      const controller = writeRequest = new AbortController();
      setControlsBusy('resolve');
      textState('dialog-error');
      textState('notice');
      try {
        await request('/support/' + encodeURIComponent(id) + '/resolve', {body:{},signal:controller.signal});
        if (controller.signal.aborted) return;
        dialog.close();
        ticket.status = 'resolved';
        renderThread();
        el('thread-title').focus({preventScroll:true});
        textState('notice','Talep çözüldü olarak işaretlendi.');
        void loadList({keep:true});
        void loadDetail({keep:true});
      } catch (error) {
        if (controller.signal.aborted || onExpired(error)) return;
        textState('dialog-error', error.publicMessage || 'Durum kaydedilemedi.');
      } finally {
        if (writeRequest === controller) {
          writeRequest = null;
          setControlsBusy();
          if (dialog.open) el('confirm').focus();
        }
      }
    }

    el('filters').addEventListener('submit', event => {
      event.preventDefault();
      query = queryInput.value.trim();
      activeFilter = filter.value;
      void loadList();
    });
    filter.addEventListener('change', () => el('filters').requestSubmit());
    el('refresh').addEventListener('click', () => {
      void loadList({keep:true});
      if (selection) void loadDetail({keep:true});
    });
    el('retry-list').addEventListener('click', () => void loadList({keep:true}));
    el('load-more').addEventListener('click', () => {
      if (nextList) void loadList({before:nextList,focusNew:true});
    });
    el('retry-detail').addEventListener('click', () => void loadDetail({focus:true}));
    el('refresh-thread').addEventListener('click', () => void loadDetail({keep:true}));
    el('load-messages').addEventListener('click', () => {
      if (nextMessages) void loadDetail({before:nextMessages});
    });
    el('back').addEventListener('click', closeTicket);
    replyForm.addEventListener('submit', submitReply);
    resolveButton.addEventListener('click', askResolve);
    el('cancel').addEventListener('click', () => dialog.close());
    el('confirm').addEventListener('click', resolve);
    dialog.addEventListener('cancel', event => { if (writeRequest) event.preventDefault(); });

    return {
      open() { void loadList({keep:true}); },
      clear() {
        listRequest?.abort();
        listRequest = null;
        resetDetail();
        delete inbox.dataset.hasTicket;
        el('prompt').hidden = false;
        el('detail').hidden = true;
        el('list').setAttribute('aria-busy','false');
        for (const field of ['list-loading','list-empty','list-error','list-footer']) el(field).hidden = true;
        tickets = [];
        nextList = null;
        query = queryInput.value = '';
        activeFilter = filter.value = 'all';
        for (const status of Object.keys(labels)) el('count-' + status).textContent = '—';
        announce('');
        renderTickets();
      }
    };
  }

  globalThis.halletPlatformSupport = {create};
})();
