'use strict';

globalThis.halletPhone = (() => {
  const fields = new WeakMap();
  let nextId = 0;
  const complete = /^[1-9]\d{9}$/;

  function localPart(value) {
    let digits = value.replace(/[\s().-]/g, '');
    let removed = 0;
    if (digits.startsWith('+90')) {
      digits = digits.slice(3);
      removed = 2;
    } else if (digits.startsWith('0090')) {
      digits = digits.slice(4);
      removed = 4;
    } else if (/^90\d{10}$/.test(digits)) {
      digits = digits.slice(2);
      removed = 2;
    }
    if (!/^\d*$/.test(digits) || (!removed && digits.startsWith('00'))) return null;
    if (digits.startsWith('0')) {
      digits = digits.slice(1);
      removed++;
    }
    return {digits, removed};
  }

  function format(digits) {
    return [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 8),
      digits.slice(8, 10), digits.slice(10)].filter(Boolean).join(' ');
  }

  function validation(input) {
    const part = localPart(input);
    if (!part) return 'Türkiye telefon numarasını rakamlarla girin.';
    if (part.digits.length > 10) return 'Telefon numarası en fazla 10 haneli olabilir.';
    if (input && !complete.test(part.digits)) return 'Telefon numarası 10 haneli olmalı. Örnek: 5xx xxx xx xx.';
    return '';
  }

  function positionAfterDigits(value, count) {
    if (count <= 0) return 0;
    for (let i = 0; i < value.length; i++) {
      if (/\d/.test(value[i]) && --count === 0) return i + 1;
    }
    return value.length;
  }

  function mount(input) {
    if (fields.has(input)) return fields.get(input);
    const id = 'tr-phone-' + ++nextId;
    const originalRequired = input.required;
    const initial = input.value;
    const caption = input.closest('label')?.firstElementChild;
    if (caption?.tagName === 'SPAN') {
      caption.id ||= id + '-label';
      input.setAttribute('aria-labelledby', caption.id);
    }
    const field = document.createElement('span');
    field.className = 'tr-phone';
    field.innerHTML = `<span class="tr-phone-control">
      <span class="tr-phone-prefix" aria-hidden="true">
        <svg viewBox="0 0 30 20" width="23" height="15"><path fill="#e30a17" d="M0 0h30v20H0z"/><circle cx="11.6" cy="10" r="5.2" fill="#fff"/><circle cx="13" cy="10" r="4.2" fill="#e30a17"/><path fill="#fff" d="m21.4 10-2-0.7v-2.1l-1.3 1.7-2-.6 1.2 1.7-1.2 1.7 2-.6 1.3 1.7v-2.1z"/></svg>
        +90
      </span>
    </span>
    <span id="${id}-country" class="tr-phone-sr">Türkiye ülke kodu +90.</span>
    <span id="${id}-message" class="tr-phone-message" aria-live="polite"></span>`;
    const control = field.querySelector('.tr-phone-control');
    const message = field.querySelector('.tr-phone-message');
    input.replaceWith(field);
    control.append(input);
    input.classList.add('tr-phone-number');
    input.inputMode = 'numeric';
    if (input.autocomplete !== 'off') input.autocomplete = 'tel-national';
    input.placeholder = '5xx xxx xx xx';
    input.maxLength = 40;
    const described = input.getAttribute('aria-describedby');
    input.setAttribute('aria-describedby', [described, id + '-country', message.id].filter(Boolean).join(' '));
    let storedNumber = '', touched = false;

    function status() {
      const error = storedNumber ? '' : validation(input.value);
      const missing = originalRequired && !input.value && !storedNumber;
      const showError = touched && (error || missing);
      input.setCustomValidity(error);
      if (showError) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
      const feedback = storedNumber ? 'Kayıtlı telefon: ' + storedNumber : showError ? error || 'Telefon numaranızı girin.' : '';
      if (message.textContent !== feedback) message.textContent = feedback;
    }

    function updateValue(keepCursor = false) {
      const raw = input.value, part = localPart(raw);
      if (!part) return;
      const value = format(part.digits);
      if (value === raw) return;
      const cursor = input.selectionStart ?? raw.length;
      const digitsBefore = raw.slice(0, cursor).replace(/\D/g, '').length;
      input.value = value;
      if (keepCursor && document.activeElement === input) {
        const position = positionAfterDigits(value, digitsBefore - part.removed);
        input.setSelectionRange(position, position);
      }
    }

    function set(value, {stored = false} = {}) {
      const raw = typeof value === 'string' ? value.trim() : '';
      storedNumber = stored && raw && !complete.test(localPart(raw)?.digits ?? '') ? raw : '';
      touched = false;
      input.required = originalRequired && !storedNumber;
      input.value = storedNumber ? '' : raw;
      updateValue();
      status();
    }

    function edit() {
      storedNumber = '';
      input.required = originalRequired;
      updateValue(true);
      status();
    }
    input.addEventListener('input', edit);
    input.addEventListener('change', edit);
    input.addEventListener('blur', () => {
      if (input.value) touched = true;
      status();
    });
    input.addEventListener('invalid', () => {
      touched = true;
      status();
    });
    input.addEventListener('beforeinput', event => {
      const at = input.selectionStart;
      if (!event.cancelable || at !== input.selectionEnd) return;
      const backward = event.inputType === 'deleteContentBackward' && input.value[at - 1] === ' ';
      const forward = event.inputType === 'deleteContentForward' && input.value[at] === ' ';
      if (!backward && !forward) return;
      event.preventDefault();
      input.setRangeText('', backward ? at - 2 : at, backward ? at : at + 2, 'start');
      input.dispatchEvent(new Event('input', {bubbles: true}));
    });

    const controller = {
      set,
      draftValue: () => storedNumber || input.value,
      value() {
        if (storedNumber) return storedNumber;
        const digits = localPart(input.value)?.digits;
        return complete.test(digits ?? '') ? '+90' + digits : input.value ? null : '';
      }
    };
    fields.set(input, controller);
    set(initial);
    return controller;
  }

  return {mount};
})();
