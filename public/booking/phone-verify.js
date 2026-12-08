'use strict';

globalThis.halletPhoneVerification = (() => {
  let statusRequest;

  function settings() {
    return statusRequest ||= bookingApi.phoneStatus().catch(() => {
      statusRequest = null;
      return {};
    });
  }

  function requiresVerification(error) {
    return ['PHONE_VERIFICATION_REQUIRED', 'PHONE_VERIFICATION_EXPIRED'].includes(error.code);
  }

  function create(purpose, {onBookingPause} = {}) {
    const booking = purpose === 'booking';
    const element = document.createElement('section');
    element.className = 'phone-verification';
    element.setAttribute('aria-label', 'Telefon doğrulama');
    element.innerHTML = '<p class="phone-verification-status" id="phone-verification-status" tabindex="-1" role="status"></p>' +
      '<div class="phone-verification-entry" hidden>' +
      '<label>Doğrulama kodu' +
      '<input class="phone-verification-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-describedby="phone-verification-status phone-verification-error"></label>' +
      '<button type="button" class="phone-verification-button">Kodu doğrula</button></div>' +
      '<div class="phone-verification-entry phone-verification-loading loading-sheen" aria-hidden="true" hidden>' +
      '<div><span class="booking-sheen"></span><span class="booking-sheen"></span></div><span class="booking-sheen"></span></div>' +
      '<p class="phone-verification-error" id="phone-verification-error" role="alert"></p>' +
      '<div class="phone-verification-actions"><button type="button" class="phone-verification-resend">Kod gönder</button></div>' +
      (booking ? '<p class="phone-verification-note">Saatin randevu oluşturulduğunda ayrılır.</p>' : '');

    const status = element.querySelector('.phone-verification-status');
    const entry = element.querySelector('.phone-verification-entry');
    const loading = element.querySelector('.phone-verification-loading');
    const code = element.querySelector('.phone-verification-code');
    const error = element.querySelector('.phone-verification-error');
    const verify = entry.querySelector('button');
    const resend = element.querySelector('.phone-verification-resend');
    let context, challenge, result, deadline, resendAt, checkAt, waiting, wake, revision = 0;

    function update() {
      clearTimeout(wake);
      const now = Date.now();
      const expired = Boolean(challenge && now >= deadline);
      if (expired && !waiting) {
        result = null;
        const message = 'Kodun süresi doldu. Yeni bir kod iste.';
        if (status.textContent !== message) status.textContent = message;
      }
      loading.hidden = !waiting;
      entry.hidden = Boolean(!challenge || result || expired || waiting);
      verify.disabled = waiting || now < checkAt;
      code.readOnly = waiting;
      resend.hidden = Boolean(result || waiting);
      resend.disabled = waiting || now < resendAt;
      const delay = Math.ceil((resendAt - now) / 1000);
      const label = (challenge ? 'Kodu yeniden gönder' : 'Kod gönder') + (delay > 0 ? ' (' + delay + ' sn)' : '');
      if (resend.textContent !== label) resend.textContent = label;
      const next = Math.min(
        !expired && challenge ? deadline : Infinity,
        !resend.hidden && delay > 0 ? resendAt - (delay - 1) * 1000 : Infinity,
        now < checkAt ? checkAt : Infinity
      );
      if (Number.isFinite(next)) wake = setTimeout(update, next - now);
    }

    function reset() {
      revision++;
      clearTimeout(wake);
      context = challenge = result = null;
      deadline = resendAt = checkAt = 0;
      waiting = false;
      status.textContent = error.textContent = code.value = '';
      code.removeAttribute('aria-invalid');
      element.hidden = true;
      update();
    }

    function focusAction() {
      if (!element.isConnected || element.hidden) return;
      if (!entry.hidden) code.focus();
      else if (!resend.hidden && !resend.disabled) resend.focus();
      else status.focus();
    }

    function beginRequest(label) {
      const keepFocus = element.contains(document.activeElement);
      waiting = true;
      status.textContent = label;
      error.textContent = '';
      update();
      if (keepFocus) status.focus({preventScroll: true});
    }

    async function send() {
      if (waiting || Date.now() < resendAt || !context) return;
      const attempt = revision;
      const hadChallenge = Boolean(challenge);
      element.hidden = false;
      beginRequest('Kod gönderiliyor…');
      try {
        const data = await bookingApi.phoneStart(context);
        if (attempt !== revision) return;
        if (data.required === false) {
          challenge = null;
          result = {};
          element.hidden = true;
          return;
        }
        if (!data.challenge) throw new Error('Doğrulama başlatılamadı. Tekrar dene.');
        challenge = data.challenge;
        deadline = Date.now() + data.expiresInSeconds * 1000;
        resendAt = Date.now() + data.resendAfterSeconds * 1000;
        code.value = '';
        code.removeAttribute('aria-invalid');
        status.textContent = context.phone + ' numarasına gönderilen 6 haneli SMS kodunu gir.';
      } catch (failure) {
        if (attempt !== revision || onBookingPause?.(failure)) return;
        if (failure.retryAfterSeconds > 0) resendAt = Date.now() + failure.retryAfterSeconds * 1000;
        status.textContent = hadChallenge ? 'Daha önce gönderilen kodu kullanabilirsin.' : 'Doğrulama kodu gönderilemedi.';
        error.textContent = failure.message;
      } finally {
        if (attempt === revision) {
          waiting = false;
          update();
          focusAction();
        }
      }
    }

    async function check() {
      if (waiting || !challenge || result || Date.now() >= deadline || Date.now() < checkAt) return;
      const value = code.value;
      if (!/^\d{6}$/.test(value)) {
        error.textContent = '6 haneli doğrulama kodunu gir.';
        code.setAttribute('aria-invalid', 'true');
        code.focus();
        return;
      }
      const attempt = revision;
      const previousStatus = status.textContent;
      beginRequest('Kod doğrulanıyor…');
      try {
        const data = await bookingApi.phoneCheck({...context, challenge, code:value});
        if (attempt !== revision) return;
        if (data.approved !== true || !data.challenge) throw new Error('Kod doğrulanamadı. Tekrar dene.');
        result = {phoneChallenge:data.challenge};
        status.textContent = 'Telefon doğrulandı.';
      } catch (failure) {
        if (attempt !== revision || onBookingPause?.(failure)) return;
        status.textContent = previousStatus;
        if (failure.code === 'PHONE_VERIFICATION_EXPIRED' || failure.status === 410) deadline = 0;
        else if (failure.status === 400 || failure.status === 422) code.setAttribute('aria-invalid', 'true');
        if (failure.retryAfterSeconds > 0) {
          checkAt = Date.now() + failure.retryAfterSeconds * 1000;
          resendAt = Math.max(resendAt, checkAt);
        }
        error.textContent = failure.message;
      } finally {
        if (attempt === revision) {
          waiting = false;
          update();
          focusAction();
          if (!entry.hidden && code.hasAttribute('aria-invalid')) code.select();
        }
      }
    }

    async function ensure(next) {
      if (!context || context.phone !== next.phone || context.slug !== next.slug || context.bookingKey !== next.bookingKey) {
        reset();
        context = {purpose, ...next};
        await send();
      } else {
        update();
        if (!result) focusAction();
      }
      return result;
    }

    code.addEventListener('input', () => {
      code.value = code.value.replace(/\D/g, '');
      error.textContent = '';
      code.removeAttribute('aria-invalid');
    });
    code.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      void check();
    });
    verify.addEventListener('click', () => void check());
    resend.addEventListener('click', () => void send());
    reset();
    return {element, ensure, reset};
  }

  return {create, settings, requiresVerification};
})();
