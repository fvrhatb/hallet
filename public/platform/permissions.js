(() => {
  'use strict';

  const number = new Intl.NumberFormat('tr-TR');
  const dates = new Intl.DateTimeFormat('tr-TR', {
    dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'
  });
  const actions = {
    created:'Yönetici eklendi', updated:'Yetkiler güncellendi',
    revoked:'Erişim geri alındı', restored:'Erişim yeniden açıldı'
  };
  const moduleIcons = {
    'genel-bakis':'grid',isletmeler:'business',abonelikler:'card',paketler:'box',
    'randevu-trafigi':'calendar',kullanicilar:'users',faturalandirma:'receipt',
    bildirimler:'bell',duyurular:'announce',destek:'support',entegrasyonlar:'plug',
    'sistem-durumu':'pulse',rozetler:'medal'
  };

  function node(tag,text,className) {
    const result = document.createElement(tag);
    if (text) result.textContent = text;
    if (className) result.className = className;
    return result;
  }

  function icon(kind) {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace,'svg');
    const use = document.createElementNS(namespace,'use');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('viewBox','0 0 24 24');
    use.setAttribute('href','#icon-' + kind);
    svg.append(use);
    return svg;
  }

  function time(value) {
    const date = value ? new Date(value) : null;
    if (!date || !Number.isFinite(+date)) return node('span','—');
    const result = node('time',dates.format(date));
    result.dateTime = date.toISOString();
    return result;
  }

  function status(account) {
    const [name,tone] = !account.active ? ['Erişim kapalı','off'] :
      account.linked ? ['Aktif','on'] : ['İlk giriş bekleniyor','pending'];
    const result = node('span',name,'permissions-badge');
    result.dataset.tone = tone;
    return result;
  }

  function create({request,onExpired,readOperator}) {
    const el = suffix => document.getElementById('permissions-' + suffix);
    const layout = document.querySelector('#permissions-view .permissions-layout');
    const form = el('form');
    const dialog = el('dialog');
    let active = false;
    let modules = [];
    let operators = new Map();
    let account = null;
    let selected = null;
    let cursor = null;
    let failedCursor = null;
    let adding = false;
    let confirmedActive = null;
    let returnFocus = null;
    let listRequest;
    let detailRequest;
    let saveRequest;

    function showMessage(target,text = '') {
      target.textContent = text;
      target.hidden = !text;
    }

    function setLayout(open) {
      layout.classList.toggle('has-selection',open);
      el('back').hidden = !open;
    }

    function focusDetail() {
      el('detail-title').focus({preventScroll:true});
      if (matchMedia('(max-width: 690px)').matches) el('detail-title').scrollIntoView({block:'start'});
    }

    function renderDirectory() {
      const current = readOperator?.();
      const rows = [...operators.values()].map(operator => {
        const row = node('li',undefined,'permissions-row');
        const button = node('button',undefined,'permissions-person');
        button.type = 'button';
        button.dataset.operator = operator.id;
        button.setAttribute('aria-controls','permissions-detail-content');
        button.setAttribute('aria-pressed',String(operator.id === selected));
        const avatar = node('span',undefined,'permissions-avatar');
        avatar.setAttribute('aria-hidden','true');
        avatar.append(halletProfileAvatar.create(operator.email===current?.email ? current?.avatar : undefined));
        const identity = node('span',undefined,'permissions-identity');
        identity.append(node('strong',operator.name || operator.email),node('small',operator.email,'muted'),status(operator));
        button.append(avatar,identity);
        button.addEventListener('click',() => {
          if (!saveRequest) void loadDetail(operator.id,true);
        });
        row.append(button);
        return row;
      });
      el('operators').replaceChildren(...rows);
      el('operators').hidden = rows.length === 0;
      el('list-empty').hidden = rows.length !== 0;
    }

    async function loadList(before = null,{moveFocus = false} = {}) {
      listRequest?.abort();
      const controller = listRequest = new AbortController();
      el('directory-content').setAttribute('aria-busy','true');
      el('list-error').hidden = true;
      el('list-loading').hidden = Boolean(before);
      el('list-empty').hidden = true;
      el('more').disabled = true;
      try {
        const query = before ? '?' + new URLSearchParams({before}) : '';
        const result = await request('/operators' + query,{signal:controller.signal});
        if (controller.signal.aborted) return;
        modules = result.modules;
        if (!before) operators = new Map();
        const size = operators.size;
        for (const operator of result.operators) operators.set(operator.id,operator);
        cursor = result.nextCursor;
        el('primary-email').textContent = result.primary?.email ?? '—';
        el('primary').hidden = false;
        renderDirectory();
        el('add').disabled = false;
        el('more-footer').hidden = !cursor;
        el('list-status').textContent = number.format(operators.size) + ' ek yönetici gösteriliyor.';
        if (moveFocus) {
          const next = el('operators').querySelectorAll('button')[size] || el('directory-title');
          next.focus();
        }
      } catch (error) {
        if (controller.signal.aborted || onExpired(error)) return;
        failedCursor = before;
        el('list-error').hidden = false;
        if (moveFocus) el('list-retry').focus();
      } finally {
        if (listRequest === controller) {
          listRequest = null;
          el('list-loading').hidden = true;
          el('directory-content').setAttribute('aria-busy','false');
          el('more').disabled = false;
        }
      }
    }

    function renderMatrix(values) {
      const fields = modules.map(module => {
        const row = node('div',undefined,'permissions-matrix-row');
        const label = node('label',undefined,'permissions-module');
        const id = 'permissions-mode-' + module.key;
        label.htmlFor = id;
        label.append(icon(moduleIcons[module.key] || 'box'),node('span',module.label));
        const control = node('select');
        control.id = id;
        control.name = module.key;
        const choices = [['','Erişim yok'],['read','Görüntüleme']];
        if (module.writable) choices.push(['write','Düzenleme']);
        for (const [value,name] of choices) control.add(new Option(name,value));
        control.value = values[module.key] || '';
        if (!['read','write'].includes(control.value)) control.value = '';
        row.append(label,control);
        return row;
      });
      el('matrix-items').replaceChildren(...fields);
    }

    function renderHistory(history) {
      el('history-items').replaceChildren(...history.map(entry => {
        const line = node('li',undefined,'permissions-event');
        const mark = node('span',undefined,'permissions-event-icon');
        mark.append(icon('history'));
        const info = node('div');
        info.append(node('strong',actions[entry.action] || 'Yetki işlemi'));
        const meta = node('small',undefined,'muted');
        meta.append(time(entry.createdAt));
        if (entry.actorEmail) meta.append(' · ',entry.actorEmail);
        info.append(meta);
        line.append(mark,info);
        return line;
      }));
      el('history-empty').hidden = history.length > 0;
      el('history').hidden = false;
    }

    function resetEditor() {
      account = null;
      selected = null;
      adding = false;
      detailRequest?.abort();
      detailRequest = null;
      form.reset();
      form.hidden = true;
      el('matrix-items').replaceChildren();
      el('history').hidden = true;
      el('history-items').replaceChildren();
      el('detail-content').setAttribute('aria-busy','false');
      el('detail-title').textContent = 'Erişim yönetimi';
      for (const key of ['detail-caption','note','form-error']) showMessage(el(key));
      el('detail-error').hidden = true;
      el('detail-loading').hidden = true;
      el('detail-empty').hidden = false;
      setLayout(false);
    }

    function renderEditor(result) {
      account = result?.operator || null;
      adding = !account;
      el('detail-title').textContent = account ? (account.name || account.email) : 'Yeni yönetici';
      showMessage(el('detail-caption'), account?.email);
      el('name').value = account?.name || '';
      el('email').value = '';
      el('email').required = adding;
      el('email').disabled = !adding;
      el('email-field').hidden = !adding;
      el('google').textContent = adding
        ? 'Erişimi tanımladıktan sonra yönetici, bu Gmail adresiyle Hallet Yönetim’de Google üzerinden giriş yapabilir.'
        : account.linked
          ? 'Google hesabı bağlandı. Son giriş ' + (account.lastLoginAt ? dates.format(new Date(account.lastLoginAt)) : 'henüz kaydedilmedi') + '.'
          : 'Google hesabı ilk girişte bağlanır.';
      el('save').textContent = adding ? 'Yönetici ekle' : 'Yetkileri kaydet';
      el('access').hidden = adding;
      el('access').textContent = account?.active ? 'Yetkiyi geri al' : 'Erişimi yeniden aç';
      el('access').dataset.action = account?.active ? 'revoke' : 'restore';
      renderMatrix(account?.permissions || {});
      if (account) renderHistory(result.history || []);
      el('detail-empty').hidden = true;
      form.hidden = false;
    }

    async function loadDetail(id,focus = false) {
      resetEditor();
      selected = id;
      renderDirectory();
      setLayout(true);
      el('detail-title').textContent = operators.get(id)?.name || 'Yönetici bilgileri';
      el('detail-empty').hidden = true;
      el('detail-loading').hidden = false;
      el('detail-content').setAttribute('aria-busy','true');
      if (focus) focusDetail();
      const controller = detailRequest = new AbortController();
      try {
        const result = await request('/operators/' + encodeURIComponent(id),{signal:controller.signal});
        if (controller.signal.aborted) return;
        renderEditor(result);
      } catch (error) {
        if (controller.signal.aborted || onExpired(error)) return;
        el('detail-error').hidden = false;
      } finally {
        if (detailRequest === controller) {
          detailRequest = null;
          el('detail-loading').hidden = true;
          el('detail-content').setAttribute('aria-busy','false');
        }
      }
    }

    function formValues() {
      const permissions = {};
      for (const select of el('matrix-items').querySelectorAll('select')) {
        if (select.value) permissions[select.name] = select.value;
      }
      return {name:el('name').value.trim(),permissions};
    }

    function setSaving(busy) {
      for (const key of ['name','add','save','access','back']) el(key).disabled = busy;
      el('email').disabled = busy || !adding;
      form.querySelector('fieldset').disabled = busy;
      el('confirm').disabled = busy;
      el('cancel').disabled = busy;
      form.setAttribute('aria-busy',String(busy));
    }

    function closeDialog() {
      if (!dialog.open) return;
      dialog.close();
      confirmedActive = null;
      returnFocus?.focus();
      returnFocus = null;
    }

    async function save(nextActive = null) {
      if (!active || saveRequest || (!adding && !account)) return;
      showMessage(el('form-error'));
      showMessage(el('dialog-error'));
      showMessage(el('note'));
      const values = nextActive === null ? formValues() : {name:account.name,permissions:account.permissions};
      if (!values.name) {
        showMessage(el('form-error'),'Ad soyad gerekli.');
        el('name').focus();
        return;
      }
      if ((adding || nextActive === true || (nextActive === null && account.active)) && !Object.keys(values.permissions).length) {
        showMessage(nextActive === null ? el('form-error') : el('dialog-error'),'Aktif yönetici için en az bir menü izni seç.');
        if (nextActive === null) el('matrix-items').querySelector('select')?.focus();
        return;
      }
      const createNew = adding;
      const path = createNew ? '/operators' : '/operators/' + encodeURIComponent(account.id);
      const body = createNew ? {...values,email:el('email').value.trim()} :
        {...values,revision:account.revision,active:nextActive ?? account.active};
      const controller = saveRequest = new AbortController();
      setSaving(true);
      try {
        const result = await request(path,{method:createNew ? 'POST' : 'PUT',body,signal:controller.signal});
        if (controller.signal.aborted) return;
        closeDialog();
        selected = result.operator.id;
        if (createNew) operators = new Map([[selected,result.operator],...operators]);
        else operators.set(selected,result.operator);
        renderDirectory();
        renderEditor(result);
        showMessage(el('note'),createNew ? 'Yönetici eklendi.' :
          nextActive === false ? 'Erişim geri alındı. Açık oturumları kapatıldı.' :
          nextActive === true ? 'Erişim yeniden açıldı.' : 'Yetkiler kaydedildi.');
        focusDetail();
      } catch (error) {
        if (controller.signal.aborted || onExpired(error)) return;
        const info = error.publicMessage || 'İşlem tamamlanamadı. Tekrar dene.';
        if (error.status === 409 && !createNew) {
          closeDialog();
          await loadDetail(selected,true);
          if (!controller.signal.aborted) showMessage(el('form-error'),info);
        } else {
          showMessage(dialog.open ? el('dialog-error') : el('form-error'),info);
        }
      } finally {
        if (saveRequest === controller) {
          saveRequest = null;
          setSaving(false);
        }
      }
    }

    el('add').addEventListener('click',() => {
      if (saveRequest || !active) return;
      resetEditor();
      renderDirectory();
      setLayout(true);
      renderEditor(null);
      focusDetail();
      el('name').focus({preventScroll:true});
    });
    el('back').addEventListener('click',() => {
      if (saveRequest) return;
      const previous = selected;
      resetEditor();
      renderDirectory();
      ([...el('operators').querySelectorAll('button')].find(button => button.dataset.operator === previous) || el('add')).focus();
    });
    el('list-retry').addEventListener('click',() => void loadList(failedCursor,{moveFocus:true}));
    el('more').addEventListener('click',() => { if (cursor && !listRequest) void loadList(cursor,{moveFocus:true}); });
    el('detail-retry').addEventListener('click',() => { if (selected) void loadDetail(selected,true); });
    form.addEventListener('submit',event => {
      event.preventDefault();
      void save();
    });
    el('access').addEventListener('click',() => {
      if (!account || saveRequest) return;
      confirmedActive = !account.active;
      returnFocus = el('access');
      el('dialog-title').textContent = confirmedActive ? 'Erişimi yeniden aç' : 'Yetkiyi geri al';
      el('dialog-text').textContent = confirmedActive
        ? account.email + ' kayıtlı menü izinleriyle tekrar giriş yapabilecek.'
        : account.email + ' için Hallet Yönetim erişimi kapanacak ve açık yönetim oturumları sonlandırılacak.';
      el('confirm').textContent = confirmedActive ? 'Erişimi aç' : 'Yetkiyi geri al';
      showMessage(el('dialog-error'));
      dialog.showModal();
    });
    el('cancel').addEventListener('click',closeDialog);
    el('confirm').addEventListener('click',() => void save(confirmedActive));
    dialog.addEventListener('cancel',event => {
      event.preventDefault();
      if (!saveRequest) closeDialog();
    });

    function clear() {
      active = false;
      listRequest?.abort();
      saveRequest?.abort();
      listRequest = saveRequest = null;
      closeDialog();
      resetEditor();
      operators.clear();
      modules = [];
      cursor = failedCursor = null;
      el('operators').replaceChildren();
      el('primary-email').textContent = '';
      el('list-status').textContent = '';
      el('directory-content').setAttribute('aria-busy','false');
      for (const key of ['list-error','list-empty','list-loading','primary','operators','more-footer']) el(key).hidden = true;
      setSaving(false);
      el('add').disabled = true;
    }

    return {
      open() {
        if (active) return;
        active = true;
        void loadList();
      },
      clear
    };
  }

  globalThis.halletPlatformPermissions = {create};
})();
