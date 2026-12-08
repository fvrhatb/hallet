(() => {
  'use strict';

  const dateFormat = new Intl.DateTimeFormat('tr-TR', {
    day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'Europe/Istanbul'
  });
  const lifecycle = new Map([
    ['pending',['Doğrulama bekliyor','pending']],
    ['verified',['DNS doğrulandı','pending']],
    ['active',['Yayında','ready']]
  ]);
  const checkStates = [
    ['DNS', 'dnsStatus', new Map([['verified',['Doğrulandı','ready']], ['pending',['Bekliyor','pending']]])],
    ['Yönlendirme', 'routingStatus', new Map([['ready',['Hazır','ready']], ['pending',['Bekliyor','pending']], ['missing',['Bulunamadı','failed']]])],
    ['HTTPS', 'httpsStatus', new Map([['ready',['Hazır','ready']], ['pending',['Bekliyor','pending']], ['failed',['Başarısız','failed']]])]
  ];

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = value;
    return node;
  }

  function state(labels, value) {
    const [label, tone] = labels.get(value) ?? ['Bilinmiyor','neutral'];
    const badge = element('span','domains-badge',label);
    badge.dataset.tone = tone;
    return badge;
  }

  function fact(label, value) {
    const fact = element('div');
    const detail = element('dd');
    detail.append(value);
    fact.append(element('dt','',label),detail);
    return fact;
  }

  function time(value, fallback) {
    const date = new Date(value);
    if (!value || !Number.isFinite(date.getTime())) return fallback;
    const node = element('time','',dateFormat.format(date));
    node.dateTime = date.toISOString();
    return node;
  }

  function publishedUrl(domain) {
    if (domain.status !== 'active' || domain.httpsStatus !== 'ready') return null;
    try {
      const url = new URL(domain.url);
      return url.protocol === 'https:' && url.hostname === domain.hostname && !url.port && !url.username && !url.password
        ? url.href : null;
    } catch { return null; }
  }

  function create({request, canCheck, onExpired}) {
    const id = key => document.getElementById('domains-' + key);
    const results = id('results');
    const rows = id('rows');
    const search = id('search');
    const more = id('more');
    const refresh = id('refresh');
    const announcer = id('announcer');
    const records = new Map();
    const checks = new Map();
    let active = false;
    let configured = false;
    let listRequest;
    let query = '';
    let displayedQuery = '';
    let nextCursor = null;
    let retryCursor = null;

    function updateControl(record) {
      record.check.hidden = !canCheck();
      const pending = checks.has(record.key);
      record.check.textContent = pending ? 'Kontrol ediliyor…' : configured ? 'Kontrol et' : 'DNS’i kontrol et';
      if (pending) record.check.setAttribute('aria-disabled','true');
      else record.check.removeAttribute('aria-disabled');
    }

    function updateRecord(record, domain) {
      record.domain = domain;
      const url = publishedUrl(domain);
      const currentLink = record.heading.querySelector('a');
      if (url) {
        const link = currentLink ?? element('a','domains-host-link');
        link.textContent = domain.hostname;
        link.href = url;
        if (!currentLink) record.heading.replaceChildren(link);
      } else {
        const restoreFocus = currentLink && document.activeElement === currentLink;
        record.heading.textContent = domain.hostname;
        if (restoreFocus) record.heading.focus();
      }
      record.business.textContent = domain.businessName || domain.businessSlug || 'İşletme bilgisi yok';
      record.stage.replaceChildren(state(lifecycle,domain.status));
      record.states.replaceChildren(...checkStates.map(([label,key,states]) => fact(label,state(states,domain[key]))));
      record.times.replaceChildren(
        fact('Son kontrol',time(domain.checkedAt,'Henüz kontrol edilmedi')),
        fact('DNS doğrulaması',time(domain.verifiedAt,'Henüz doğrulanmadı'))
      );
      record.check.setAttribute('aria-label',`${domain.hostname} alan adını kontrol et`);
      updateControl(record);
    }

    function addRecord(domain) {
      const node = element('li','domains-record');
      const header = element('div','domains-record-heading');
      const identity = element('div','domains-identity');
      const heading = element('h2','domains-host');
      heading.tabIndex = -1;
      const business = element('p','domains-business muted');
      const stage = element('div','domains-stage');
      const states = element('dl','domains-states');
      const footer = element('div','domains-record-footer');
      const times = element('dl','domains-times');
      const check = element('button','button domains-check');
      const error = element('p','domains-check-error error-text');
      error.setAttribute('role','alert');
      check.type = 'button';
      check.addEventListener('click',() => void checkDomain(record));
      identity.append(heading,business);
      header.append(identity,stage);
      footer.append(times,check);
      node.append(header,states,footer,error);
      const record = {key:String(domain.id), node, heading, business, stage, states, times, check, error};
      records.set(record.key,record);
      updateRecord(record,domain);
      rows.append(node);
      return record;
    }

    async function checkDomain(record) {
      const {key, domain} = record;
      if (!active || !canCheck() || checks.has(key)) return;
      const controller = new AbortController();
      checks.set(key,controller);
      updateControl(record);
      record.error.textContent = '';
      announcer.textContent = `${domain.hostname} kontrol ediliyor.`;
      try {
        const response = await request(`/domains/${encodeURIComponent(key)}/check`,{body:{},signal:controller.signal});
        if (checks.get(key) !== controller) return;
        if (!response?.domain || String(response.domain.id) !== key) throw new Error('Invalid custom domain');
        // Keep check results returned while the list request is in flight.
        listRequest?.newerChecks.set(key,response.domain);
        const visible = records.get(key);
        if (visible) {
          updateRecord(visible,response.domain);
          announcer.textContent = `${domain.hostname} kontrol edildi. ${visible.stage.textContent}.`;
        }
      } catch (error) {
        if (checks.get(key) !== controller || onExpired(error)) return;
        const visible = records.get(key);
        if (visible) visible.error.textContent = 'Alan adı kontrolü tamamlanamadı. Tekrar deneyin.';
      } finally {
        if (checks.get(key) === controller) {
          checks.delete(key);
          const visible = records.get(key);
          if (visible) updateControl(visible);
        }
      }
    }

    function setLoading(loading) {
      results.setAttribute('aria-busy',String(loading));
      refresh.setAttribute('aria-disabled',String(loading));
      more.setAttribute('aria-disabled',String(loading));
      id('loading').hidden = !loading || records.size > 0;
    }

    function clearRecords() {
      records.clear();
      rows.replaceChildren();
      id('empty').hidden = true;
      id('footer').hidden = true;
    }

    async function load(before = null) {
      if (!active) return;
      listRequest?.controller.abort();
      const load = listRequest = {controller:new AbortController(),newerChecks:new Map()};
      const requestedQuery = query;
      const params = new URLSearchParams();
      if (requestedQuery) params.set('q',requestedQuery);
      if (before != null) params.set('before',before);
      if (requestedQuery !== displayedQuery) clearRecords();
      if (document.activeElement === id('retry')) refresh.focus();
      id('error').hidden = true;
      id('empty').hidden = true;
      setLoading(true);
      announcer.textContent = 'Alan adları yükleniyor.';

      try {
        const response = await request('/domains' + (params.size ? '?' + params : ''),{signal:load.controller.signal});
        if (listRequest !== load) return;
        if (!Array.isArray(response?.domains)) throw new Error('Invalid custom domain list');
        configured = response.configured === true;
        id('configuration').hidden = configured;
        const focusedRecord = [...records.values()].find(record => record.node.contains(document.activeElement));
        const focusedCheck = focusedRecord?.check === document.activeElement;
        const focusMore = document.activeElement === more;
        if (before == null) clearRecords();
        const added = response.domains.map(domain => addRecord(load.newerChecks.get(String(domain.id)) ?? domain));
        for (const record of records.values()) updateControl(record);
        displayedQuery = requestedQuery;
        retryCursor = null;
        nextCursor = response.nextCursor ?? null;
        id('footer').hidden = nextCursor == null;
        id('empty').hidden = records.size > 0;
        id('clear-search').hidden = !requestedQuery;
        id('empty-text').textContent = requestedQuery ? 'Aramanızla eşleşen alan adı bulunamadı.' :
          'Henüz özel alan adı eklenmedi. İşletmeler alan adlarını kendi yönetim panellerinden ekleyebilir.';
        if (focusedRecord && !focusedRecord.node.isConnected) {
          const record = records.get(focusedRecord.key);
          (focusedCheck && record && !record.check.hidden ? record.check :
            record?.heading.querySelector('a') ?? record?.heading ?? refresh).focus();
        }
        if (focusMore) (added[0]?.heading ?? refresh).focus();
        announcer.textContent = records.size > 0 ? `${records.size} alan adı gösteriliyor.` : id('empty-text').textContent;
      } catch (error) {
        if (listRequest !== load || onExpired(error)) return;
        retryCursor = before;
        id('error-text').textContent = before != null ? 'Daha fazla alan adı yüklenemedi.' : 'Alan adları yüklenemedi.';
        id('error').hidden = false;
        announcer.textContent = '';
      } finally {
        if (listRequest === load) {
          listRequest = null;
          setLoading(false);
        }
      }
    }

    id('search-form').addEventListener('submit', event => {
      event.preventDefault();
      query = search.value.trim();
      void load();
    });
    id('clear-search').addEventListener('click',() => {
      search.value = query = '';
      search.focus();
      void load();
    });
    refresh.addEventListener('click',() => { if (!listRequest) void load(); });
    more.addEventListener('click',() => { if (!listRequest && nextCursor != null) void load(nextCursor); });
    id('retry').addEventListener('click',() => { if (!listRequest) void load(retryCursor); });

    return {
      open() {
        if (active) {
          for (const record of records.values()) updateControl(record);
          return;
        }
        active = true;
        void load();
      },
      clear() {
        active = configured = false;
        listRequest?.controller.abort();
        listRequest = null;
        for (const controller of checks.values()) controller.abort();
        checks.clear();
        nextCursor = retryCursor = null;
        search.value = query = displayedQuery = '';
        clearRecords();
        setLoading(false);
        id('error').hidden = true;
        id('configuration').hidden = true;
        announcer.textContent = '';
      }
    };
  }

  globalThis.halletPlatformDomains = {create};
})();
