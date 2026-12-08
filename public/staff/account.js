'use strict';

(() => {
  const apiBase = '/api/v1/staff/';
  const sourceTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
  const iconPaths = {
    user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    logout: 'M10 17l5-5-5-5m5 5H3m9-8h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6',
    close: 'm6 6 12 12M6 18 18 6',
    customerReturn: 'M8 3v4m8-4v4M4 10h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm6 8-3 3 3 3m-3-3h6',
    eye: 'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Zm13 0a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
    eyeOff: 'm3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M6.7 6.7C3.7 8.5 2 12 2 12s3.6 6 10 6c2.1 0 3.9-.6 5.3-1.3M10 6.2c.6-.1 1.3-.2 2-.2 6.4 0 10 6 10 6s-.8 1.3-2.2 2.7'
  };

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, className, type = 'button') {
    const node = element('button', className, text);
    node.type = type;
    return node;
  }

  function icon(name) {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('icon');
    const path = document.createElementNS(namespace, 'path');
    path.setAttribute('d', iconPaths[name]);
    svg.append(path);
    return svg;
  }

  function field(label, input) {
    const node = element('label', 'field');
    node.append(element('span', '', label), input);
    return node;
  }

  function notice(role) {
    const node = element('p', 'notice');
    node.setAttribute('role', role);
    return node;
  }

  function showAvatar(node, value) {
    if (node.firstElementChild) halletProfileAvatar.set(node.firstElementChild, value);
    else node.append(halletProfileAvatar.create(value));
  }

  async function avatarPng(file) {
    if (!sourceTypes.has(file.type) || file.size > 6 * 1024 * 1024) {
      throw new Error('En fazla 6 MB boyutunda JPG, PNG veya WebP seçin.');
    }
    const source = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = source;
      await image.decode();
      const {naturalWidth: width, naturalHeight: height} = image;
      if (width < 128 || height < 128 || width > 4096 || height > 4096 || width * height > 12_000_000) {
        throw new Error('Görselin kenarları 128–4096 piksel, toplamı en fazla 12 megapiksel olmalı.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      const context = canvas.getContext('2d');
      const side = Math.min(width, height);
      context.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, 256, 256);
      return canvas.toDataURL('image/png');
    } catch (error) {
      if (error?.name === 'EncodingError') throw new Error('Görsel okunamadı. Başka bir dosya seçin.');
      throw error;
    } finally {
      URL.revokeObjectURL(source);
    }
  }

  async function request(path, {method = 'GET', body, token, signal} = {}) {
    const headers = {Accept:'application/json'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(apiBase + path, {
      method, headers, signal, body: body ? JSON.stringify(body) : undefined,
      cache:'no-store', redirect:'error'
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) {
      throw Object.assign(new Error(result?.error || 'İşlem tamamlanamadı. Yeniden deneyin.'), {status:response.status});
    }
    return result;
  }

  function googleMark() {
    const wrapper = element('span', 'account-google-mark');
    wrapper.setAttribute('aria-hidden', 'true');
    wrapper.innerHTML = '<svg width="18" height="18" viewBox="0 0 48 48" focusable="false"><path fill="#4285F4" d="M43.61 24.46c0-1.36-.12-2.66-.35-3.92H24v7.42h11c-.47 2.53-1.89 4.67-4.04 6.12v5.1h6.55c3.83-3.53 6.1-8.73 6.1-14.72Z"/><path fill="#34A853" d="M24 44c5.51 0 10.13-1.83 13.51-4.82l-6.55-5.1c-1.83 1.22-4.17 1.95-6.96 1.95-5.32 0-9.84-3.59-11.45-8.42H5.8v5.26A20 20 0 0 0 24 44Z"/><path fill="#FBBC05" d="M12.55 27.61a12.04 12.04 0 0 1 0-7.22v-5.26H5.8a20 20 0 0 0 0 17.74l6.75-5.26Z"/><path fill="#EA4335" d="M24 11.97c3 0 5.69 1.03 7.81 3.04l5.86-5.86C34.12 5.82 29.51 4 24 4A20 20 0 0 0 5.8 15.13l6.75 5.26C14.16 15.56 18.68 11.97 24 11.97Z"/></svg>';
    return wrapper;
  }

  function mountLoginControls(panel, readSlug) {
    const password = document.getElementById('password');
    const toggle = document.getElementById('password-toggle');
    function setVisible(visible) {
      if (!toggle) return;
      password.type = visible ? 'text' : 'password';
      toggle.setAttribute('aria-label', visible ? 'Parolayı gizle' : 'Parolayı göster');
      toggle.replaceChildren(icon(visible ? 'eyeOff' : 'eye'));
    }
    if (toggle) {
      setVisible(false);
      toggle.hidden = false;
      toggle.addEventListener('click', () => setVisible(password.type === 'password'));
    }

    const booking = document.querySelector('[data-login-route="booking"]');
    const counterpart = document.querySelector('[data-login-route="counterpart"]');
    const otherPanel = panel === 'staff' ? '/isletme' : '/panel';
    function updateLinks() {
      const value = readSlug();
      const slug = value.length <= 100 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ? value : '';
      if (booking) booking.href = slug ? '/s/' + slug : '/';
      if (counterpart) counterpart.href = slug ? otherPanel + '/' + slug : otherPanel;
    }
    updateLinks();
    document.getElementById('slug')?.addEventListener('input', updateLinks);
    return () => setVisible(false);
  }

  function googleEntry(panel, readSlug, onLogin, loginLoading) {
    const mount = document.getElementById('google-entry');
    const announce = document.getElementById('login-message');
    const passwordSubmit = document.getElementById('login-submit');
    const google = button('Google ile giriş yap', 'button account-google');
    google.prepend(googleMark());
    mount.append(google);
    google.addEventListener('click', async () => {
      if (loginLoading.pending || passwordSubmit.disabled) return;
      const slug = readSlug();
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 100) {
        announce.textContent = 'Google ile giriş için işletme adresini girin.';
        document.getElementById('slug').focus();
        return;
      }
      announce.textContent = '';
      const pending = loginLoading.waitForGoogle(google);
      try {
        const {enabled} = await request('google/status');
        if (!pending()) return;
        if (!enabled) {
          announce.textContent = 'Google girişi henüz kullanıma açılmadı. Parolanızla giriş yapabilirsiniz.';
          loginLoading.hide(google);
          return;
        }
        await globalThis.halletPanelShortcuts.prepareBrowser();
        if (pending()) location.assign(apiBase + 'google/start?' + new URLSearchParams({slug,panel}));
      } catch {
        if (!pending()) return;
        announce.textContent = 'Google girişi başlatılamadı. Yeniden deneyin.';
        loginLoading.hide(google);
      }
    });

    async function resume() {
      const url = new URL(location.href);
      const state = url.searchParams.get('google');
      const linked = state === 'linked-ready' || state === 'linked-error';
      if (state !== 'ready' && state !== 'error' && !linked) return false;
      url.searchParams.delete('google');
      history.replaceState(history.state, '', url);
      if (state === 'linked-error') {
        announce.textContent = 'Bağlı Google oturumu kullanılamadı. Google ile giriş yap düğmesinden devam edebilirsiniz.';
        return true;
      }
      if (state === 'error') {
        announce.textContent = 'Google girişi tamamlanamadı. Hesabınıza bağlı Gmail adresiyle tekrar deneyin.';
        return true;
      }
      const slug = readSlug();
      google.disabled = passwordSubmit.disabled = true;
      announce.textContent = '';
      try {
        const result = await request('google/finish', {method:'POST',body:{slug,panel,...(linked?{linked:true}:{})}});
        await onLogin(result, slug);
        return true;
      } catch (error) {
        announce.textContent = error.status >= 400 && error.status < 500
          ? error.message : 'Google girişi tamamlanamadı. Yeniden deneyin.';
        return true;
      } finally {
        google.disabled = passwordSubmit.disabled = false;
      }
    }

    return {resume};
  }

  function profileDialog({token, requestAccount, setIdentity, trigger}) {
    const dialog = element('dialog', 'account-dialog');
    dialog.setAttribute('data-motion-dialog', '');
    dialog.setAttribute('aria-labelledby', 'account-title');
    const header = element('header', 'account-dialog-head');
    const heading = element('h2', '', 'Hesabım');
    heading.id = 'account-title';
    const close = button('', 'button secondary icon-button');
    close.setAttribute('aria-label', 'Hesap penceresini kapat');
    close.append(icon('close'));
    header.append(heading, close);
    const content = element('div', 'account-dialog-body');
    dialog.append(header, content);
    document.body.append(dialog);
    const controller = new AbortController();
    const active = () => dialog.open && !controller.signal.aborted;
    let working = false;
    close.addEventListener('click', () => { if (!working) dialog.close(); });
    dialog.addEventListener('cancel', event => { if (working) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      controller.abort();
      dialog.remove();
      if (trigger.isConnected && !trigger.closest('[hidden]')) trigger.focus({preventScroll:true});
    }, {once:true});

    async function run(form, status, error, submit, operation) {
      if (working || !active()) return;
      status.textContent = '';
      error.textContent = '';
      working = true;
      form.setAttribute('aria-busy', 'true');
      submit.disabled = close.disabled = true;
      try {
        await operation();
      } catch (failure) {
        if (active()) error.textContent = failure.status || failure.name !== 'TypeError'
          ? failure.message : 'Bağlantı kurulamadı. Yeniden deneyin.';
      } finally {
        working = false;
        form.removeAttribute('aria-busy');
        submit.disabled = close.disabled = false;
      }
    }

    function render(account) {
      const profile = element('form', 'account-form');
      const primary = element('div', 'account-primary');
      primary.append(element('span', 'account-caption', 'Giriş e-postası'),
        element('strong', '', account.primaryEmail));

      const photo = element('div', 'account-photo');
      const preview = element('span', 'account-avatar account-avatar-preview');
      preview.setAttribute('aria-hidden', 'true');
      const file = element('input');
      file.type = 'file';
      file.accept = [...sourceTypes].join(',');
      file.className = 'sr-only';
      const pick = element('label', 'button secondary account-upload', 'Fotoğraf seç');
      pick.append(file);
      const remove = button('Fotoğrafı kaldır', 'button account-photo-remove');
      const photoControls = element('div', 'account-photo-controls');
      photoControls.append(pick, remove);
      photo.append(preview, photoControls);
      let avatar, pendingFile = false;
      const name = element('input');
      name.name = 'displayName';
      name.value = account.displayName || '';
      name.required = true;
      name.maxLength = 160;
      name.autocomplete = 'name';
      name.placeholder = 'Ad ve soyad';
      const profileStatus = notice('status');
      const profileError = notice('alert');
      profileError.classList.add('error');
      const save = button('Profili kaydet', 'button primary', 'submit');
      const refreshPhoto = () => {
        const current = avatar === undefined ? account.avatar : avatar;
        showAvatar(preview, current);
        remove.hidden = !current;
      };
      refreshPhoto();
      name.addEventListener('input', () => {
        name.setCustomValidity(name.value && !name.value.trim() ? 'Görünen adı girin.' : '');
        refreshPhoto();
      });
      remove.addEventListener('click', () => {
        avatar = null;
        refreshPhoto();
        file.focus();
      });
      file.addEventListener('change', async () => {
        const chosen = file.files[0];
        file.value = '';
        if (!chosen || pendingFile || working) return;
        pendingFile = true;
        file.disabled = remove.disabled = save.disabled = true;
        profileStatus.textContent = '';
        profileError.textContent = '';
        try {
          const png = await avatarPng(chosen);
          if (active()) {
            avatar = png;
            refreshPhoto();
          }
        } catch (error) {
          if (active()) profileError.textContent = error.message;
        } finally {
          pendingFile = file.disabled = remove.disabled = save.disabled = false;
        }
      });
      profile.addEventListener('submit', event => {
        event.preventDefault();
        if (pendingFile) return;
        void run(profile, profileStatus, profileError, save, async () => {
          name.readOnly = file.disabled = remove.disabled = true;
          try {
            const data = await requestAccount('account', {
              token, method:'PUT', body:{displayName:name.value.trim(), ...(avatar !== undefined ? {avatar} : {})},
              signal:controller.signal
            });
            if (!active()) return;
            Object.assign(account, data);
            avatar = undefined;
            name.value = account.displayName || '';
            refreshPhoto();
            setIdentity(account);
            profileStatus.textContent = 'Profil güncellendi.';
          } finally {
            name.readOnly = file.disabled = remove.disabled = false;
          }
        });
      });
      profile.append(primary, photo, field('Görünen ad', name), save, profileStatus, profileError);

      const google = element('section', 'account-connection');
      const title = element('h3', '', 'Google ile giriş');
      google.setAttribute('aria-labelledby', 'account-google-title');
      title.id = 'account-google-title';
      const connection = element('p', 'account-connected');
      const connectionText = element('strong');
      connection.append(element('span', 'account-caption', 'Bağlı Gmail hesabı'), connectionText);
      function updateConnection() {
        connection.hidden = !account.googleEmail;
        connectionText.textContent = account.googleEmail || '';
      }
      updateConnection();
      const hint = element('p', 'muted', 'Gmail adresinizi doğrulayarak hesabınıza Google ile de giriş yapabilirsiniz.');
      const sendForm = element('form', 'account-form account-code-form');
      const email = element('input');
      email.type = 'email';
      email.name = 'googleEmail';
      email.required = true;
      email.maxLength = 254;
      email.autocomplete = 'off';
      email.placeholder = 'adiniz@gmail.com';
      const send = button('Kod gönder', 'button secondary', 'submit');
      const sendStatus = notice('status');
      const sendError = notice('alert');
      sendError.classList.add('error');
      sendForm.append(field('Gmail adresi', email), send, sendStatus, sendError);

      const verify = element('form', 'account-form account-code-form');
      verify.hidden = true;
      const code = element('input');
      code.name = 'code';
      code.required = true;
      code.maxLength = 6;
      code.pattern = '[0-9]{6}';
      code.inputMode = 'numeric';
      code.autocomplete = 'one-time-code';
      code.placeholder = '6 haneli kod';
      const verifyButton = button('Doğrula', 'button primary', 'submit');
      const recipient = element('p', 'account-code-recipient muted');
      const verifyStatus = notice('status');
      const verifyError = notice('alert');
      verifyError.classList.add('error');
      verify.append(recipient, field('Doğrulama kodu', code), verifyButton, verifyStatus, verifyError);
      let targetEmail;
      sendForm.addEventListener('submit', event => {
        event.preventDefault();
        void run(sendForm, sendStatus, sendError, send, async () => {
          email.readOnly = true;
          try {
            const data = await requestAccount('google-email', {
              token, method:'POST', body:{email:email.value.trim()}, signal:controller.signal
            });
            if (!active()) return;
            targetEmail = data.email;
            const showingCode = verify.hidden;
            verify.hidden = false;
            code.value = '';
            verifyError.textContent = '';
            const minutes = Math.ceil(Number(data.expiresInSeconds) / 60);
            recipient.textContent = 'Kod ' + targetEmail + ' adresine gönderildi.' +
              (minutes > 0 ? ' ' + minutes + ' dakika geçerli.' : '');
            sendStatus.textContent = 'Doğrulama kodu gönderildi.';
            code.focus();
            if (showingCode) globalThis.halletMotion?.enter(verify, 'fade');
          } finally {
            email.readOnly = false;
          }
        });
      });
      verify.addEventListener('submit', event => {
        event.preventDefault();
        if (!targetEmail) return;
        void run(verify, verifyStatus, verifyError, verifyButton, async () => {
          code.readOnly = true;
          try {
            const data = await requestAccount('google-email/verify', {
              token, method:'POST', body:{email:targetEmail, code:code.value}, signal:controller.signal
            });
            if (!active()) return;
            account.googleEmail = data.googleEmail;
            setIdentity(data);
            updateConnection();
            email.value = code.value = '';
            targetEmail = undefined;
            verify.hidden = true;
            sendStatus.textContent = 'Gmail adresi doğrulandı.';
            email.focus();
          } finally {
            code.readOnly = false;
          }
        });
      });
      google.append(title, connection, hint, sendForm, verify);
      content.replaceChildren(profile, google);
    }

    async function load() {
      const pending = notice('status');
      pending.textContent = 'Profil yükleniyor…';
      content.replaceChildren(pending);
      try {
        const account = await requestAccount('account', {token,signal:controller.signal});
        if (active()) {
          setIdentity(account);
          render(account);
        }
      } catch (error) {
        if (!active()) return;
        const errorNode = notice('alert');
        errorNode.classList.add('error');
        errorNode.textContent = error.status ? error.message : 'Profil yüklenemedi.';
        const retry = button('Yeniden dene', 'button secondary');
        retry.addEventListener('click', load);
        content.replaceChildren(errorNode, retry);
      }
    }

    dialog.showModal();
    close.focus();
    void load();
    return dialog;
  }

  globalThis.mountHalletAccount = function mountHalletAccount({panel,readSlug,readToken,onLogin,onLogout,loginLoading}) {
    const navigation = document.getElementById('account-navigation');
    const trigger = button('', 'account-trigger');
    trigger.setAttribute('aria-label', 'Hesap menüsü');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', 'account-dropdown');
    const avatar = element('span', 'account-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    trigger.append(avatar);
    const dropdown = element('div', 'account-dropdown');
    dropdown.id = 'account-dropdown';
    dropdown.hidden = true;
    const identity = element('div', 'account-identity');
    const display = element('strong');
    const email = element('span');
    identity.append(display,email);
    const edit = button('Profilimi düzenle', 'account-option');
    const customer = element('a','account-option account-customer-return','Müşteri hesabıma dön');
    customer.href='/hesabim#randevularim';
    customer.prepend(icon('customerReturn'));
    const exit = button('Çıkış yap', 'account-option account-exit');
    edit.prepend(icon('user'));
    exit.prepend(icon('logout'));
    const shortcuts = globalThis.halletPanelShortcuts.createSection({getSession:()=>({token:readToken(),slug:readSlug()})});
    const logoutError=element('p','account-logout-error');
    logoutError.setAttribute('role','alert');
    dropdown.append(identity,edit,shortcuts.section,customer,exit,logoutError);
    navigation.append(trigger,dropdown);
    const concealPassword = mountLoginControls(panel, readSlug);
    const google = googleEntry(panel,readSlug,onLogin,loginLoading);
    let openDialog, current, fallback = '', loadController;

    function setIdentity(value) {
      const name = value?.displayName || fallback || 'Hesabım';
      current = value;
      display.textContent = name;
      email.textContent = value?.primaryEmail || '';
      email.hidden = !value?.primaryEmail;
      showAvatar(avatar, value?.avatar);
    }

    function menu(open, focus = false) {
      const showing = open && dropdown.hidden;
      dropdown.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
      if (focus) (open ? edit : trigger).focus({preventScroll:true});
      if (showing) {
        globalThis.halletMotion?.enter(dropdown, 'menu');
        void shortcuts.refresh({restart:true});
      }
    }

    async function requestAccount(path, options) {
      try {
        return await request(path, options);
      } catch (error) {
        if (error.status === 401 && options.token === readToken()) {
          onLogout('Oturumunuz sona erdi. Yeniden giriş yapın.');
        }
        throw error;
      }
    }

    trigger.addEventListener('click', () => menu(dropdown.hidden, true));
    navigation.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !dropdown.hidden) {
        event.stopPropagation();
        menu(false, true);
      }
    });
    navigation.addEventListener('focusout', event => {
      if (event.relatedTarget && !navigation.contains(event.relatedTarget)) menu(false);
    });
    document.addEventListener('pointerdown', event => {
      if (!dropdown.hidden && !navigation.contains(event.target)) menu(false);
    });
    edit.addEventListener('click', () => {
      const token = readToken();
      if (!token || openDialog?.open) return;
      loadController?.abort();
      menu(false,true);
      openDialog = profileDialog({token,requestAccount,setIdentity,trigger});
    });
    customer.addEventListener('click',async event=>{
      const token=readToken();
      if(!token || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)return;
      event.preventDefault();
      if(customer.getAttribute('aria-busy')==='true')return;
      customer.setAttribute('aria-busy','true');
      try{
        const {destination}=await request('customer-return',{method:'POST',body:{},token});
        const target=new URL(destination,location.origin);
        if(token!==readToken())return;
        if(target.origin==='https://accounts.google.com' && target.pathname==='/o/oauth2/v2/auth')location.assign(target.href);
        else location.assign(customer.href);
      }catch{
        if(token===readToken())location.assign(customer.href);
      }finally{customer.removeAttribute('aria-busy');}
    });
    window.addEventListener('pageshow', event => {
      const token = readToken();
      if (!event.persisted || !token) return;
      if (!globalThis.halletPanelShortcuts.hasPanelToken(token,panel)) location.reload();
      else void shortcuts.refresh();
    });
    exit.addEventListener('click',async()=>{
      if(exit.getAttribute('aria-disabled')==='true')return;
      exit.setAttribute('aria-disabled','true');
      logoutError.textContent='';
      try{
        await globalThis.halletPanelShortcuts.logout();
        onLogout();
      }catch{logoutError.textContent='Çıkış yapılamadı. Yeniden deneyin.';}
      finally{exit.removeAttribute('aria-disabled');}
    });
    setIdentity(null);

    return {
      resumeGoogle:google.resume,
      async show() {
        concealPassword();
        navigation.hidden = false;
        const token = readToken();
        void shortcuts.refresh();
        loadController?.abort();
        const controller = loadController = new AbortController();
        try {
          const identity = await requestAccount('account',{token,signal:controller.signal});
          if (!controller.signal.aborted && token === readToken()) {
            setIdentity(identity);
            return identity;
          }
        } catch { /* The profile menu still allows retry on demand. */ }
      },
      hide() {
        shortcuts.clear();
        loadController?.abort();
        openDialog?.open && openDialog.close();
        menu(false);
        navigation.hidden = true;
        fallback = '';
        setIdentity(null);
      },
      setFallback(name) {
        fallback = name || '';
        if (!current?.displayName) setIdentity(current);
      }
    };
  };
})();
