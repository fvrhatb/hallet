(() => {
  'use strict';

  const {panels, businessSlug, loginReturn} = globalThis.halletResetLinks;
  const byId = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const panel = Object.hasOwn(panels, params.get('panel')) ? params.get('panel') : 'customer';
  const panelInfo = panels[panel];
  const steps = ['request', 'confirm', 'success'];
  const requestForm = byId('request-form');
  const confirmForm = byId('confirm-form');
  const forms = {request:requestForm, confirm:confirmForm};
  const requestButton = byId('request-button');
  const confirmButton = byId('confirm-button');
  const resendButton = byId('resend-button');
  const editButton = byId('edit-button');
  const email = byId('email');
  const slug = byId('slug');
  const code = byId('code');
  const password = byId('password');
  const passwordRepeat = byId('password-repeat');
  const status = byId('status');
  const loading = byId('reset-loading');
  const loadingStatus = byId('reset-loading-status');
  const errors = {request:byId('request-error'), confirm:byId('confirm-error')};
  const invalidFields = {request:[email, slug], confirm:[code, password, passwordRepeat]};
  const originallyLinked = loginReturn(panel, params.get('return'));

  let stage = 'request';
  let busy = '';
  let credential = null;
  let sentTo = null;
  let requestRetryAt = 0;
  let resendAt = 0;
  let expiresAt = 0;
  let codeLocked = false;
  let clock;

  function showStep(next, focus = true) {
    stage = next;
    loading.hidden = true;
    requestForm.hidden = confirmForm.hidden = false;
    [...byId('steps').children].forEach((item, index) => {
      const step = steps[index];
      byId(step + '-step').hidden = step !== next;
      if (step === next) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    });
    if (focus) byId(next + '-title').focus();
  }

  function showPending(action, message) {
    busy = action;
    const form = forms[stage];
    loading.style.minBlockSize = form.getBoundingClientRect().height + 'px';
    loading.dataset.stage = stage;
    loadingStatus.textContent = message;
    form.before(loading);
    form.hidden = true;
    loading.hidden = false;
    updateControls();
    loadingStatus.focus({preventScroll: true});
  }

  function clearFieldError(input) {
    if (!input.hasAttribute('aria-invalid')) return;
    input.removeAttribute('aria-invalid');
    const descriptions = input.getAttribute('aria-describedby').split(' ')
      .filter(id => id !== 'request-error' && id !== 'confirm-error');
    if (descriptions.length) input.setAttribute('aria-describedby', descriptions.join(' '));
    else input.removeAttribute('aria-describedby');
  }

  function clearError(step) {
    errors[step].textContent = '';
    invalidFields[step].forEach(clearFieldError);
  }

  function showError(step, message, input) {
    errors[step].textContent = message;
    if (!input) return;
    input.setAttribute('aria-invalid', 'true');
    const describedBy = input.getAttribute('aria-describedby');
    input.setAttribute('aria-describedby', [describedBy, errors[step].id].filter(Boolean).join(' '));
    input.focus();
  }

  function secondsRemaining(until) {
    return Math.max(0, Math.ceil((until - Date.now()) / 1000));
  }

  function updateControls() {
    const retryIn = secondsRemaining(requestRetryAt);
    const resendIn = secondsRemaining(resendAt);
    const expired = credential && secondsRemaining(expiresAt) === 0;
    if (stage === 'confirm' && expired && !codeLocked) {
      codeLocked = true;
      status.textContent = 'Kodun süresi doldu. Devam etmek için yeni bir kod iste.';
    }
    requestButton.disabled = Boolean(busy) || retryIn > 0;
    requestButton.textContent = busy === 'request' ? 'Gönderiliyor…' : retryIn ? `Kod gönder (${retryIn} sn)` : 'Kod gönder';
    confirmButton.disabled = Boolean(busy) || codeLocked;
    confirmButton.textContent = busy === 'confirm' ? 'Kaydediliyor…' : 'Yeni şifreyi kaydet';
    resendButton.disabled = Boolean(busy) || resendIn > 0;
    resendButton.textContent = busy === 'resend' ? 'Gönderiliyor…' : resendIn ? `Kodu yeniden gönder (${resendIn} sn)` : 'Kodu yeniden gönder';
    editButton.disabled = Boolean(busy);
    requestForm.setAttribute('aria-busy', String(busy === 'request'));
    confirmForm.setAttribute('aria-busy', String(busy === 'confirm' || busy === 'resend'));
    Object.values(invalidFields).flat().forEach(input => { input.readOnly = Boolean(busy); });
    if (stage === 'success' || !(retryIn || resendIn || (stage === 'confirm' && !codeLocked))) {
      clearInterval(clock);
      clock = undefined;
    } else if (!clock) {
      clock = setInterval(updateControls, 1000);
    }
  }

  async function post(action, payload) {
    const response = await fetch('/api/v1/password-reset/' + action, {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      credentials:'same-origin',
      signal:AbortSignal.timeout(15000),
      body:JSON.stringify(payload)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw data;
    return data;
  }

  function resetPasswordVisibility() {
    document.querySelectorAll('.reset-toggle').forEach(button => {
      const input = byId(button.getAttribute('aria-controls'));
      input.type = 'password';
      button.textContent = 'Göster';
      button.setAttribute('aria-label', button.dataset.show);
    });
  }

  async function requestCode(payload, isResend = false) {
    const step = isResend ? 'confirm' : 'request';
    clearError(step);
    status.textContent = '';
    showPending(isResend ? 'resend' : 'request', isResend ? 'Kod yeniden gönderiliyor…' : 'Kod gönderiliyor…');
    try {
      const data = await post('request', payload);
      if (typeof data?.requestId !== 'string' || !data.requestId) throw new Error('Missing request ID');
      credential = data.requestId;
      sentTo = payload;
      expiresAt = Date.now() + (Number(data.expiresIn) || 600) * 1000;
      resendAt = Date.now() + (Number(data.resendAfter) || 60) * 1000;
      codeLocked = false;
      code.value = '';
      byId('reset-username').value = payload.email;
      if (isResend) {
        status.textContent = 'Hesap varsa kod yeniden gönderildi.';
      } else {
        showStep('confirm');
      }
    } catch (error) {
      if (error?.code === 'PASSWORD_RESET_THROTTLED') {
        const until = Date.now() + (Number(error.details?.retryAfterSeconds) || 60) * 1000;
        if (isResend) resendAt = until;
        else requestRetryAt = until;
        showError(step, 'Çok fazla kod isteği yapıldı. Sayaç bitince tekrar dene.');
      } else {
        showError(step, 'Kod isteği tamamlanamadı. Biraz sonra tekrar dene.');
      }
    } finally {
      busy = '';
      showStep(stage, false);
      updateControls();
      if (isResend) code.focus();
      else if (stage === 'request') email.focus();
    }
  }

  requestForm.addEventListener('submit', event => {
    event.preventDefault();
    if (busy || requestButton.disabled) return;
    clearError('request');
    if (!/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/u.test(email.value.trim())) {
      showError('request', 'Geçerli bir e-posta adresi gir.', email);
      return;
    }
    const payload = {panel, email:email.value.trim()};
    const value = slug.value.trim();
    if (panelInfo.business && value) {
      if (!businessSlug(value)) {
        showError('request', 'İşletme adresini küçük harf, rakam ve kısa çizgiyle yaz.', slug);
        return;
      }
      payload.slug = value;
    }
    void requestCode(payload);
  });

  confirmForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!credential || busy || codeLocked) return;
    updateControls();
    if (codeLocked) return;
    clearError('confirm');
    if (!/^\d{6}$/.test(code.value)) {
      showError('confirm', 'E-postadaki 6 haneli kodu gir.', code);
      return;
    }
    if (password.value.length < 12 || password.value.length > 256) {
      showError('confirm', 'Şifren 12 ila 256 karakter olmalı.', password);
      return;
    }
    if (password.value !== passwordRepeat.value) {
      showError('confirm', 'Şifreler eşleşmiyor.', passwordRepeat);
      return;
    }

    status.textContent = '';
    showPending('confirm', 'Yeni şifre kaydediliyor…');
    let focusAfter = confirmButton;
    try {
      const result = await post('confirm', {requestId:credential, code:code.value, password:password.value});
      if (result?.ok !== true) throw new Error('Missing confirmation');
      const fallback = panelInfo.home + (sentTo.slug ? '/' + sentTo.slug : '');
      byId('login-link').href = originallyLinked || fallback;
      confirmForm.reset();
      resetPasswordVisibility();
      credential = null;
      sentTo = null;
      showStep('success');
    } catch (error) {
      if (error?.code === 'PASSWORD_RESET_ATTEMPTS') {
        codeLocked = true;
        showError('confirm', 'Çok fazla kod denemesi yapıldı. Devam etmek için yeni bir kod iste.');
        focusAfter = resendButton;
      } else if (error?.code === 'PASSWORD_RESET_INVALID_CODE') {
        showError('confirm', 'Kod geçersiz veya süresi dolmuş. Son gönderilen kodu kontrol et veya yeni bir kod iste.', code);
        focusAfter = code;
      } else {
        showError('confirm', 'Şifre güncellenemedi. Biraz sonra tekrar dene.');
      }
    } finally {
      busy = '';
      showStep(stage, false);
      updateControls();
      if (stage === 'confirm') (focusAfter.disabled ? editButton : focusAfter).focus();
    }
  });

  resendButton.addEventListener('click', () => {
    if (!busy && sentTo && !resendButton.disabled) void requestCode(sentTo, true);
  });
  editButton.addEventListener('click', () => {
    if (busy) return;
    confirmForm.reset();
    resetPasswordVisibility();
    clearError('confirm');
    status.textContent = '';
    credential = null;
    sentTo = null;
    codeLocked = false;
    resendAt = 0;
    expiresAt = 0;
    showStep('request');
    updateControls();
  });
  document.querySelectorAll('.reset-toggle').forEach(button => {
    button.addEventListener('click', () => {
      const input = byId(button.getAttribute('aria-controls'));
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.textContent = show ? 'Gizle' : 'Göster';
      button.setAttribute('aria-label', show ? button.dataset.hide : button.dataset.show);
    });
  });
  for (const [step, inputs] of Object.entries(invalidFields)) {
    inputs.forEach(input => input.addEventListener('input', () => {
      if (input.hasAttribute('aria-invalid')) clearError(step);
    }));
  }
  code.addEventListener('input', () => { code.value = code.value.replace(/\D/g, '').slice(0, 6); });

  byId('panel-name').textContent = panelInfo.label;
  byId('steps').hidden = false;
  loading.toggleAttribute('data-business', Boolean(panelInfo.business));
  if (panelInfo.business) {
    byId('request-description').textContent = 'Giriş e-postanı veya hesabına bağladığın doğrulanmış Gmail adresini gir.';
    slug.value = businessSlug(params.get('slug') || '');
    byId('slug-field').hidden = false;
  }
  showStep('request', false);
  document.querySelector('.reset-shell').removeAttribute('data-reset-opening');
})();
