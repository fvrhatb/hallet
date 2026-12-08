(() => {
  'use strict';

  const dateFormat = new Intl.DateTimeFormat('tr-TR', {
    day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit',
    timeZone:'Europe/Istanbul'
  });
  const numberFormat = new Intl.NumberFormat('tr-TR', {maximumFractionDigits:1});
  const refreshAfter = 30_000;
  const queueLabels = new Map([['whatsapp','WhatsApp'], ['support_email','Destek e-postası']]);
  const taskLabels = new Map([
    ['notification_worker','Bildirim işleyicisi'], ['whatsapp','WhatsApp gönderimi'], ['support_email','Destek e-postası gönderimi']
  ]);
  const taskStates = new Map([
    ['not_seen',['Çalışma kaydı yok','neutral']], ['running',['Çalışıyor','info']],
    ['succeeded',['Başarılı','good']], ['failed',['Başarısız','danger']], ['skipped',['Atlandı','neutral']]
  ]);

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = value;
    return node;
  }

  function icon(name) {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    const use = document.createElementNS(namespace, 'use');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('viewBox', '0 0 24 24');
    use.setAttribute('href', '#' + name);
    svg.append(use);
    return svg;
  }

  function badge(label, state) {
    const node = element('span','system-status-badge',label);
    node.dataset.state = state;
    return node;
  }

  function numeric(value) {
    return Number.isFinite(value) && value >= 0;
  }

  function displayNumber(value) {
    return numeric(value) ? numberFormat.format(value) : '—';
  }

  function duration(seconds) {
    if (!numeric(seconds)) return '—';
    if (seconds < 60) return displayNumber(seconds) + ' sn';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return minutes + ' dk ' + Math.floor(seconds % 60) + ' sn';
    const hours = Math.floor(minutes / 60);
    return hours < 24 ? hours + ' sa ' + minutes % 60 + ' dk' :
      Math.floor(hours / 24) + ' gün ' + hours % 24 + ' sa';
  }

  function asDate(value) {
    const result = new Date(value);
    return value && Number.isFinite(result.getTime()) ? result : null;
  }

  async function withDeadline(controller, milliseconds, work) {
    const timeout = setTimeout(() => controller.abort(),milliseconds);
    try { return await work(controller.signal); }
    finally { clearTimeout(timeout); }
  }

  function time(value) {
    const date = asDate(value);
    if (!date) return document.createTextNode('—');
    const node = element('time','',dateFormat.format(date));
    node.dateTime = date.toISOString();
    return node;
  }

  function pair(title, value, className) {
    const node = element('div',className);
    const description = element('dd');
    description.append(value);
    node.append(element('dt','',title),description);
    return node;
  }

  function cardHeader(title, iconName, badgeElement) {
    const node = element('div','system-status-card-header');
    const mark = element('span','system-status-card-icon');
    mark.append(icon(iconName));
    node.append(mark,element('h3','',title),badgeElement);
    return node;
  }

  function serviceCard(title, iconName, state, hint) {
    const node = element('article','system-status-card system-status-service');
    node.append(cardHeader(title, iconName, badge(...state)),element('p','system-status-service-hint',hint));
    return node;
  }

  function queueCard(queue) {
    const {key,status,configured,enabled,pending,due,processing,failed,unknown,oldestDueAt} = queue;
    const available = status === 'available';
    const state = !available ? ['Kuyruk okunamadı','danger'] :
      configured === false ? ['Yapılandırılmamış','neutral'] : enabled === true ? ['Gönderim açık','good'] :
        enabled === false ? ['Gönderim kapalı','neutral'] : ['Gönderim durumu belirsiz','warning'];
    const title = queueLabels.get(key);
    const card = element('article','system-status-card system-status-queue');
    card.append(cardHeader(title,key === 'whatsapp' ? 'icon-message' : 'icon-mail',badge(...state)));
    if (!available) {
      card.append(element('p','system-status-service-hint','Bu kuyruğun sayaçlarına ulaşılamadı.'));
      return card;
    }
    const values = element('dl','system-status-queue-values');
    const scheduled = numeric(pending) && numeric(due) && pending >= due ? pending - due : null;
    values.append(
      pair('Bekleyen toplam',displayNumber(pending),'is-total'),
      pair('Gönderime hazır',displayNumber(due),due > 0 ? 'is-attention' : ''),
      pair('İleri saate planlı',displayNumber(scheduled)),
      pair('İşleniyor',displayNumber(processing)),
      pair('Hata alan',displayNumber(failed),failed > 0 ? 'is-failure' : ''),
      pair('Sonucu belirsiz',displayNumber(unknown),unknown > 0 ? 'is-attention' : '')
    );
    card.append(values);
    if (asDate(oldestDueAt)) {
      const label = element('p','system-status-queue-note');
      label.append('En eski hazır iş ',time(oldestDueAt));
      card.append(label);
    }
    return card;
  }

  function cronTask(task, delay) {
    const node = element('article','system-status-card system-status-task');
    const header = element('div','system-status-task-head');
    const state = task.stale && task.status === 'running' ? ['Sonuç alınamadı','neutral'] :
      taskStates.get(task.status) || ['Durum bilinmiyor','neutral'];
    header.append(element('h3','',taskLabels.get(task.key)), badge(state[0], task.stale ? 'neutral' : state[1]));
    if (task.stale && numeric(delay) && delay > 0) {
      const wait = delay % 60 === 0 ? displayNumber(delay / 60) + ' dakikadan' : displayNumber(delay) + ' saniyeden';
      header.append(badge('Son kayıt ' + wait + ' eski','warning'));
    }
    const times = element('dl','system-status-task-times');
    times.append(
      pair('Son başlangıç',time(task.lastStartedAt)),
      pair('Son bitiş',time(task.lastFinishedAt)),
      pair('Son başarılı çalışma',time(task.lastSuccessfulAt)),
      pair('Çalışma süresi',duration(numeric(task.durationMs) ? task.durationMs / 1000 : null))
    );
    node.append(header,times);
    if (task.errorCode && /^[a-z0-9_]{1,64}$/.test(task.errorCode)) {
      const reason = element('p','system-status-task-error','Son hata ');
      reason.append(element('code','',task.errorCode));
      node.append(reason);
    }
    return node;
  }

  function create({request,onExpired}) {
    const id = suffix => document.getElementById('system-status-' + suffix);
    const refresh = id('refresh');
    const result = id('results');
    let active = false;
    let timer;
    let controller;

    function showServices(server, database) {
      const serverState = server?.status === 'up';
      const databaseState = database?.status;
      id('services').replaceChildren(
        serviceCard('Uygulama sunucusu','icon-pulse',
          serverState ? ['Yanıt veriyor','good'] : ['Yanıt doğrulanamadı','warning'],
          numeric(server?.uptimeSeconds) ? 'Çalışma süresi ' + duration(server.uptimeSeconds) :
            serverState ? 'HTTP yanıtı alındı.' : 'Sunucu sağlık kontrolünden yanıt alınamadı.'),
        serviceCard('Veritabanı','icon-box',
          databaseState === 'up' ? ['Bağlı','good'] :
            databaseState === 'down' ? ['Bağlantı hatası','danger'] : ['Doğrulanamadı','warning'],
          numeric(database?.latencyMs) ? 'Sorgu yanıtı ' + displayNumber(database.latencyMs) + ' ms' :
            databaseState === 'up' ? 'Veritabanı sorgusu yanıt verdi.' : 'Veritabanı sağlığına ilişkin ölçüm alınamadı.')
      );
      id('infrastructure').hidden = false;
    }

    function render(data) {
      const checked = asDate(data.checkedAt);
      const checkedTime = id('checked-at');
      checkedTime.textContent = checked ? dateFormat.format(checked) : '';
      checkedTime.dateTime = checked?.toISOString() || '';
      id('checked').hidden = !checked;

      const scope = typeof data.environmentScope === 'string' ? data.environmentScope : '';
      id('scope').textContent = scope === 'local' ? 'Yerel ortam' : scope === 'production' ? 'Yayın ortamı' : scope;
      id('scope').hidden = !scope;
      showServices(data.server,data.database);

      const queues = Array.isArray(data.queues) ? data.queues.filter(queue => queueLabels.has(queue?.key)) : [];
      id('queues').replaceChildren(...queues.map(queueCard));
      id('queues-empty').hidden = queues.length > 0;
      id('queue-section').hidden = false;

      const cronAvailable = data.cron?.status === 'available';
      const tasks = cronAvailable && Array.isArray(data.cron.tasks) ? data.cron.tasks.filter(task => taskLabels.has(task?.key)) : [];
      id('cron').replaceChildren(...tasks.map(task => cronTask(task,data.cron.staleAfterSeconds)));
      id('cron-empty').hidden = !cronAvailable || tasks.length > 0;
      id('cron-unavailable').hidden = cronAvailable;
      id('cron-section').hidden = false;
    }

    async function respondToFailure(signal) {
      try {
        const probe = await fetch('/healthz', {
          signal, cache:'no-store', credentials:'omit', redirect:'error', headers:{Accept:'application/json'}
        });
        return probe.ok && (await probe.json()).status === 'up';
      } catch { return false; }
    }

    function schedule() {
      clearTimeout(timer);
      if (active && !document.hidden) timer = setTimeout(() => void refreshStatus(false),refreshAfter);
    }

    async function refreshStatus(manual = true) {
      if (!active || controller || document.hidden) return;
      let current = controller = new AbortController();
      clearTimeout(timer);
      result.setAttribute('aria-busy','true');
      refresh.setAttribute('aria-disabled','true');
      const showLoading = id('infrastructure').hidden || !id('error').hidden;
      id('loading').hidden = !showLoading;
      if (showLoading) id('infrastructure').hidden = true;
      id('error').hidden = true;
      if (manual || showLoading) id('announcer').textContent = manual ? 'Sistem durumu yenileniyor.' : 'Sistem durumu yükleniyor.';

      try {
        const response = await withDeadline(current,12_000,signal => request('/system-status',{signal}));
        if (controller !== current) return;
        if (!response?.server || !response.database) throw new Error('Invalid system status');
        render(response);
        if (manual || showLoading) id('announcer').textContent = 'Sistem durumu güncellendi.';
      } catch (error) {
        if (controller !== current || onExpired(error)) return;
        id('announcer').textContent = '';
        id('checked').hidden = true;
        id('scope').hidden = true;
        id('queue-section').hidden = true;
        id('cron-section').hidden = true;
        current = controller = new AbortController();
        const serverUp = await withDeadline(current,5000,respondToFailure);
        if (controller !== current) return;
        showServices(serverUp ? {status:'up'} : null,null);
        id('error').textContent = serverUp ?
          'Sunucu yanıt veriyor. Veritabanı, kuyruk ve cron durumu doğrulanamadı.' :
          'Sistem durumu yüklenemedi. Bağlantıyı yeniden denetlemek için Yenile’ye tıkla.';
        id('error').hidden = false;
      } finally {
        if (controller === current) {
          controller = null;
          refresh.removeAttribute('aria-disabled');
          id('loading').hidden = true;
          result.setAttribute('aria-busy','false');
          schedule();
        }
      }
    }

    refresh.addEventListener('click',() => void refreshStatus());
    document.addEventListener('visibilitychange',() => {
      if (document.hidden) clearTimeout(timer);
      else if (active) void refreshStatus(false);
    });

    return {
      open() {
        if (active) return;
        active = true;
        void refreshStatus(false);
      },
      clear() {
        active = false;
        clearTimeout(timer);
        controller?.abort();
        controller = null;
        refresh.removeAttribute('aria-disabled');
        result.setAttribute('aria-busy','false');
        for (const key of ['services','queues','cron']) id(key).replaceChildren();
        for (const key of ['infrastructure','queue-section','cron-section','checked','scope','error','loading']) id(key).hidden = true;
        id('announcer').textContent = '';
      }
    };
  }

  globalThis.halletPlatformSystemStatus = {create};
})();
