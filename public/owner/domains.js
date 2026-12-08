(() => {
  'use strict';

  const endpoint = 'owner/domains';
  const dateTime = new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul'
  });
  const overallStatus = {
    pending: 'Kurulum bekliyor', verified: 'Sahiplik doğrulandı', active: 'Yayında'
  };
  const dnsStatus = {pending: 'Doğrulama bekliyor', verified: 'Doğrulandı'};
  const routingStatus = {pending: 'Kontrol bekliyor', missing: 'Kayıt henüz bulunamadı', ready: 'Hazır'};
  const httpsStatus = {pending: 'Kontrol bekliyor', failed: 'Sertifika doğrulanamadı', ready: 'Hazır'};

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function action(text, onClick, className = 'secondary') {
    const button = element('button', text, 'button ' + className);
    button.type = 'button';
    button.addEventListener('click', onClick);
    return button;
  }

  function statusRow(label, value, labels) {
    const row = element('div');
    const tone = value === 'ready' || value === 'verified' ? 'confirmed' : value === 'failed' ? 'cancelled' : 'pending';
    row.append(element('dt', label), element('dd', labels[value] || 'Kontrol bekliyor', 'badge ' + tone));
    return row;
  }

  function checkedTime(value) {
    const date = new Date(value);
    if (!value || !Number.isFinite(date.getTime())) return null;
    const time = element('time', dateTime.format(date));
    time.dateTime = date.toISOString();
    const label = element('p', 'Son kontrol · ', 'muted');
    label.append(time);
    return label;
  }

  function publicLink(domain) {
    if (domain.status !== 'active' || !domain.url) return null;
    let address;
    try { address = new URL(domain.url); } catch { return null; }
    if (address.protocol !== 'https:' || address.hostname !== domain.hostname || address.username || address.password) return null;
    const link = element('a', 'Randevu sayfasını aç', 'button secondary');
    link.href = address.href;
    link.setAttribute('aria-label', domain.hostname + ' randevu sayfasını aç');
    return link;
  }

  function mount(root, {request, readBusiness}) {
    const find = id => root.querySelector('#domains-' + id);
    const title = find('title');
    const fallback = find('hallet-link');
    const availability = find('availability');
    const form = find('form');
    const hostname = find('hostname');
    const submit = form.querySelector('button');
    const status = find('status');
    const error = find('error');
    const list = find('list');
    const dialog = find('unlink');
    let currentRequest, selected, configured, entitled;
    const infrastructureNotice = availability.textContent.trim();
    const headings = new Map();

    function feedback(message = '', problem = '', announceOnly = false) {
      status.classList.toggle('sr-only', announceOnly);
      status.textContent = message;
      error.textContent = problem;
    }

    function setBusy(busy) {
      hostname.readOnly = busy;
      list.setAttribute('aria-busy', String(busy));
      for (const button of [submit, ...list.querySelectorAll('[data-domain-change]')]) {
        if (busy) button.setAttribute('aria-disabled', 'true');
        else button.removeAttribute('aria-disabled');
      }
    }

    async function copyRecord(code) {
      try {
        await navigator.clipboard.writeText(code.textContent);
        if (code.isConnected) feedback('DNS bilgisi kopyalandı.');
      } catch {
        if (!code.isConnected) return;
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(code);
        selection.removeAllRanges();
        selection.addRange(range);
        feedback('Metin seçildi. Cihazınızın kopyalama komutunu kullanın.');
      }
    }

    function recordField(label, value, copyLabel, type, domain) {
      const row = element('div');
      const code = element('code', value);
      const copy = action(copyLabel, () => void copyRecord(code));
      copy.setAttribute('aria-label', copyLabel + ' · ' + domain + ' ' + type + ' kaydı');
      const data = element('dd');
      data.append(code, copy);
      row.append(element('dt', label), data);
      return row;
    }

    function renderRecords(domain) {
      const content = element('div', undefined, 'owner-domains-dns');
      const records = element('ul', undefined, 'owner-domains-records');
      content.append(element('h4', 'DNS kayıtları'),
        element('p', 'Alan adınızın DNS paneline aşağıdaki kayıtları ekleyin. Bazı sağlayıcılar kayıt adına ana alan adını otomatik ekler.', 'muted'),
        records);
      for (const record of domain.records) {
        const row = element('li');
        const fields = element('dl');
        fields.append(recordField('Ad', record.name, 'Adı kopyala', record.type, domain.hostname),
          recordField('Değer', record.value, 'Değeri kopyala', record.type, domain.hostname));
        row.append(element('strong', record.type, 'badge'), fields);
        records.append(row);
      }
      content.append(element('p', configured?'DNS kayıtları yayıldıktan sonra durumu kontrol edin.':
        'TXT kaydı yayıldıktan sonra DNS sahipliğini kontrol edin. Yönlendirme kaydı yayın altyapısı hazır olduğunda burada görünecek.', 'muted'));
      return content;
    }

    function confirmUnlink(domain) {
      if (currentRequest || dialog.open) return;
      selected = domain;
      find('unlink-copy').textContent = domain.hostname + ' üzerinden randevu sayfanız artık açılmaz. Hallet randevu bağlantınız kullanılabilir.';
      dialog.showModal();
    }

    function renderDomain(domain) {
      const card = element('article', undefined, 'owner-domains-card');
      const header = element('header', undefined, 'owner-domains-heading');
      const heading = element('h3', domain.hostname);
      heading.tabIndex = -1;
      headings.set(String(domain.id), heading);
      const badge = element('span', entitled ? overallStatus[domain.status] || overallStatus.pending : 'Abonelik bekliyor',
        'badge ' + (entitled && domain.status === 'active' ? 'confirmed' : 'pending'));
      header.append(heading, badge);
      const stages = element('dl', undefined, 'owner-domains-stages');
      stages.append(statusRow('DNS sahipliği', domain.dnsStatus, dnsStatus),
        statusRow('Yönlendirme', domain.routingStatus, routingStatus),
        statusRow('HTTPS', domain.httpsStatus, httpsStatus));
      card.append(header, stages);
      const lastCheck = checkedTime(domain.checkedAt);
      if (lastCheck) card.append(lastCheck);
      if (entitled && domain.records?.length) card.append(renderRecords(domain));

      const actions = element('div', undefined, 'owner-domains-actions');
      const link = publicLink(domain);
      if (entitled && link) actions.append(link);
      const route = endpoint + '/' + encodeURIComponent(domain.id);
      const check = action(configured?'Durumu kontrol et':'DNS sahipliğini kontrol et', () =>
        void mutate(route + '/check', {method: 'POST', body: {}}, 'Alan adı durumu güncellendi.', String(domain.id)));
      const unlink = action('Bağlantıyı kaldır', () => confirmUnlink(domain));
      for (const button of [check, unlink]) button.dataset.domainChange = '';
      if (entitled) actions.append(check);
      actions.append(unlink);
      card.append(actions);
      return card;
    }

    function render(payload) {
      if (!Array.isArray(payload.domains) || typeof payload.configured !== 'boolean') {
        throw new Error('Alan adı bilgileri alınamadı.');
      }
      configured = payload.configured;
      entitled = payload.entitled !== false;
      form.hidden = !entitled;
      availability.hidden = entitled && configured;
      availability.textContent = entitled ? infrastructureNotice :
        'Özel alan adı aktif Çok Şubeli paketine dahildir. Hallet randevu bağlantınız kullanılabilir.';
      headings.clear();
      if (payload.domains.length) {
        list.replaceChildren(...payload.domains.map(renderDomain));
      } else if (entitled) {
        const empty = element('div', undefined, 'state');
        empty.append(element('h3', 'Henüz özel alan adı eklenmedi.'),
          element('p', 'İşletmenizin alan adını ekleyerek DNS kayıtlarını alın.'));
        list.replaceChildren(empty);
      } else {
        list.replaceChildren();
      }
    }

    async function load() {
      if (currentRequest) return;
      const slug = readBusiness();
      fallback.hidden = !slug;
      if (slug) fallback.href = '/s/' + encodeURIComponent(slug);
      const controller = currentRequest = new AbortController();
      feedback('Özel alan adları yükleniyor…');
      form.hidden = availability.hidden = true;
      const skeleton = element('div', undefined, 'skeleton owner-domains-skeleton');
      skeleton.setAttribute('aria-hidden', 'true');
      list.replaceChildren(skeleton);
      setBusy(true);
      try {
        const payload = await request(endpoint, {signal: controller.signal});
        if (currentRequest !== controller) return;
        render(payload);
        const message = payload.domains.length ? 'Alan adı bilgileri yüklendi.' : 'Henüz özel alan adı eklenmedi.';
        feedback(message, '', true);
      } catch (problem) {
        if (currentRequest !== controller) return;
        feedback('', problem.message);
        const retry = element('div', undefined, 'state');
        retry.append(action('Yeniden dene', load));
        list.replaceChildren(retry);
      } finally {
        if (currentRequest === controller) {
          currentRequest = undefined;
          setBusy(false);
        }
      }
    }

    async function mutate(path, options, message, domainId) {
      if (currentRequest) return;
      const controller = currentRequest = new AbortController();
      const adding = Boolean(options.body.hostname);
      const previousIds = new Set(headings.keys());
      feedback(adding ? 'Alan adı ekleniyor…' : options.method === 'DELETE' ? 'Bağlantı kaldırılıyor…' :
        configured ? 'DNS ve HTTPS durumu kontrol ediliyor…' : 'DNS sahipliği kontrol ediliyor…');
      setBusy(true);
      try {
        const payload = await request(path, {...options, signal: controller.signal});
        if (currentRequest !== controller) return;
        const moveFocus = root.contains(document.activeElement);
        render(payload);
        if (adding) {
          hostname.value = '';
          domainId = [...headings.keys()].find(id => !previousIds.has(id));
        }
        feedback(message);
        if (moveFocus) (headings.get(domainId) || title).focus();
      } catch (problem) {
        if (currentRequest === controller) feedback('', problem.message);
      } finally {
        if (currentRequest === controller) {
          currentRequest = undefined;
          setBusy(false);
        }
      }
    }

    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!entitled || currentRequest) return;
      const value = hostname.value.trim();
      if (!value) {
        feedback('', 'Bir alan adı girin.');
        hostname.focus();
        return;
      }
      void mutate(endpoint, {method: 'POST', body: {hostname: value}}, 'Alan adı eklendi. DNS kayıtlarını alan adı sağlayıcınızın paneline ekleyin.');
    });

    dialog.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      const domain = selected;
      selected = undefined;
      dialog.close();
      if (event.submitter?.value === 'unlink' && domain) {
        void mutate(endpoint + '/' + encodeURIComponent(domain.id), {method: 'DELETE', body: {}}, 'Alan adı bağlantısı kaldırıldı.');
      }
    });
    dialog.addEventListener('cancel', () => { selected = undefined; });

    function clear() {
      currentRequest?.abort();
      currentRequest = selected = configured = entitled = undefined;
      if (dialog.open) dialog.close();
      find('unlink-copy').textContent = '';
      form.reset();
      form.hidden = availability.hidden = fallback.hidden = true;
      fallback.removeAttribute('href');
      headings.clear();
      list.replaceChildren();
      feedback();
      setBusy(false);
    }

    return {load, clear};
  }

  globalThis.halletOwnerDomains = {mount};
})();
