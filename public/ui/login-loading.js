'use strict';

globalThis.halletLoginLoading = {
  isGoogleReturn() {
    const result = new URLSearchParams(location.search).get('google');
    return result === 'ready' || result === 'linked-ready';
  },
  mount(container) {
    const skeleton = document.createElement('div');
    skeleton.className = 'login-loading loading-sheen';
    skeleton.hidden = true;
    const field = '<div class="login-loading-field"><span class="booking-sheen"></span><span class="booking-sheen"></span></div>';
    skeleton.innerHTML = '<p class="login-loading-status" role="status" tabindex="-1">Giriş yapılıyor…</p>' +
      '<div class="login-loading-fields" aria-hidden="true">' +
      field.repeat(3) +
      '<span class="booking-sheen login-loading-action"></span></div>';
    container.append(skeleton);
    const status = skeleton.querySelector('.login-loading-status');
    const fields = skeleton.querySelectorAll('.login-loading-field');
    let redirectTimer;
    let redirectTrigger;

    function show(message = 'Giriş yapılıyor…', {fieldCount = container.querySelector('#slug-field:not([hidden])') ? 3 : 2} = {}) {
      status.textContent = message;
      fields.forEach((field, index) => { field.hidden = index >= fieldCount; });
      container.setAttribute('data-login-pending', '');
      skeleton.hidden = false;
      status.focus({preventScroll: true});
    }

    function hide(focus) {
      const restoreFocus = document.activeElement === status || document.activeElement === document.body;
      clearTimeout(redirectTimer);
      redirectTimer = undefined;
      redirectTrigger = undefined;
      skeleton.hidden = true;
      container.removeAttribute('data-login-pending');
      if (restoreFocus && focus?.getClientRects().length) focus.focus({preventScroll: true});
    }

    window.addEventListener('pageshow', event => {
      if (event.persisted && redirectTimer !== undefined) hide(redirectTrigger);
    });

    return {
      show,
      hide,
      get pending() { return !skeleton.hidden; },
      showGoogleSession() { show('Google oturumu açılıyor…'); },
      waitForGoogle(trigger) {
        show('Google’a yönlendiriliyor…');
        redirectTrigger = trigger;
        const timer = redirectTimer = setTimeout(() => hide(trigger), 15000);
        return () => redirectTimer === timer;
      }
    };
  }
};
