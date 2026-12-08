'use strict';

(() => {
  const maxMinor = 4294967295;
  const priceFormat = new Intl.NumberFormat('tr-TR', {minimumFractionDigits:2, maximumFractionDigits:2, useGrouping:false});
  const dateFormat = new Intl.DateTimeFormat('tr-TR', {dateStyle:'medium', timeStyle:'short', timeZone:'Europe/Istanbul'});
  const displayPrice = minor => priceFormat.format(minor / 100);
  const canEdit = () => globalThis.halletPlatformCan?.('paketler', 'write') !== false;

  function priceMinor(value) {
    const match = /^(\d+)(?:[,.](\d{1,2}))?$/.exec(value.trim());
    if (!match) return NaN;
    const minor = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
    return minor > 0 && minor <= maxMinor ? minor : NaN;
  }

  function create({request, onExpired}) {
    const view = document.getElementById('plans-view');
    const template = document.getElementById('plan-template');
    const list = document.getElementById('plans-list');
    const loading = document.getElementById('plans-loading');
    const empty = document.getElementById('plans-empty');
    const errorState = document.getElementById('plans-error');
    const errorMessage = document.getElementById('plans-error-message');
    const status = document.getElementById('plans-status');
    const retry = document.getElementById('plans-retry');
    const cards = [];
    let loadingRequest;
    let loaded = false;

    function createCard(initialPlan, features) {
      const form = template.content.firstElementChild.cloneNode(true);
      const heading = form.querySelector('h2');
      const updated = form.querySelector('.plan-updated');
      const time = updated.querySelector('time');
      const edit = form.querySelector('.plan-edit');
      const [monthly, yearly, branch, staff, unlimited] = edit.querySelectorAll('input');
      const prices = [monthly, yearly];
      const notice = form.querySelector('.plan-status');
      const save = form.querySelector('.plan-save');
      const conflict = form.querySelector('.plan-conflict');
      const review = form.querySelector('.plan-review');
      const latestPanel = form.querySelector('.plan-latest');
      const latestHeading = latestPanel.querySelector('h3');
      const latestValues = latestPanel.querySelector('dl');
      const featureList = form.querySelector('.plan-features');
      const priceHint = form.querySelector('.plan-field-hint');
      const featureInputs = new Map();
      let plan = initialPlan;
      let latest;
      let pending;
      let phase = 'ready';
      let feedback = '';

      heading.id = `plan-${plan.code}-title`;
      form.setAttribute('aria-labelledby', heading.id);
      save.setAttribute('aria-describedby', heading.id);
      priceHint.id = `plan-${plan.code}-price-hint`;
      for (const input of prices) input.setAttribute('aria-describedby', priceHint.id);
      for (const feature of features) {
        const label = document.createElement('label');
        label.className = 'plan-switch-row';
        const copy = document.createElement('span');
        copy.textContent = feature.label;
        const description = document.createElement('small');
        description.textContent = feature.description;
        description.id = `plan-${plan.code}-${feature.key}-description`;
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.setAttribute('role', 'switch');
        input.setAttribute('aria-describedby', description.id);
        // The switch's short label names it; the longer text is its description.
        copy.id = `plan-${plan.code}-${feature.key}-label`;
        input.setAttribute('aria-labelledby', copy.id);
        const text = document.createElement('span');
        text.append(copy, description);
        label.append(text, input);
        featureList.append(label);
        featureInputs.set(feature.key, input);
      }

      function readDraft() {
        return {
          monthlyMinor:priceMinor(monthly.value),
          yearlyMinor:priceMinor(yearly.value),
          branchLimit:branch.valueAsNumber,
          staffLimit:unlimited.checked ? null : staff.valueAsNumber,
          features:Object.fromEntries([...featureInputs].map(([key, input]) => [key, input.checked]))
        };
      }

      function clearValidity(input) {
        input.setCustomValidity('');
        input.removeAttribute('aria-invalid');
      }

      function showPlan(next) {
        plan = next;
        heading.textContent = next.name;
        updated.hidden = !next.updatedAt;
        if (next.updatedAt) {
          time.dateTime = next.updatedAt;
          time.textContent = dateFormat.format(new Date(next.updatedAt));
        }
        monthly.value = displayPrice(next.monthlyMinor);
        yearly.value = displayPrice(next.yearlyMinor);
        branch.value = next.branchLimit;
        staff.value = next.staffLimit ?? '';
        unlimited.checked = next.staffLimit === null;
        for (const [key, input] of featureInputs) input.checked = next.features[key];
        for (const input of [...prices, branch, staff]) clearValidity(input);
      }

      function changed(draft) {
        return draft.monthlyMinor !== plan.monthlyMinor || draft.yearlyMinor !== plan.yearlyMinor
          || draft.branchLimit !== plan.branchLimit || draft.staffLimit !== plan.staffLimit
          || features.some(({key}) => draft.features[key] !== plan.features[key]);
      }

      function update() {
        const dirty = changed(readDraft());
        const writable = canEdit();
        edit.disabled = !writable || Boolean(pending);
        staff.disabled = unlimited.checked;
        staff.placeholder = unlimited.checked ? 'Sınırsız' : '';
        save.hidden = !writable;
        save.setAttribute('aria-disabled', String(Boolean(pending) || !dirty || phase === 'conflict'));
        save.textContent = phase === 'saving' ? 'Kaydediliyor…' : phase === 'error' ? 'Tekrar kaydet' : 'Kaydet';
        conflict.hidden = phase !== 'conflict';
        review.hidden = Boolean(latest);
        review.setAttribute('aria-disabled', String(Boolean(pending)));
        latestPanel.hidden = !latest;
        const messages = {
          ready:!writable ? 'Yalnızca görüntüleme' : dirty ? 'Kaydedilmemiş değişiklikler var.' : 'Değerler güncel.',
          saving:'Paket kaydediliyor…',
          saved:'Değişiklikler kaydedildi.',
          invalid:feedback,
          error:feedback,
          conflict:feedback,
          rebased:'Taslak güncel sürümle birleştirildi. Kaydetmeden önce değerleri kontrol edin.'
        };
        const message = messages[phase];
        if (notice.textContent !== message) notice.textContent = message;
        notice.dataset.phase = phase;
      }

      function validate(draft) {
        const priceMessage = '0,01 ile 42.949.672,95 TL arasında, en fazla iki ondalık basamaklı bir tutar girin.';
        monthly.setCustomValidity(Number.isNaN(draft.monthlyMinor) ? priceMessage : '');
        yearly.setCustomValidity(Number.isNaN(draft.yearlyMinor) ? priceMessage : '');
        branch.setCustomValidity(Number.isInteger(draft.branchLimit) && draft.branchLimit >= 1 && draft.branchLimit <= 100
          ? '' : '1 ile 100 arasında bir tam sayı girin.');
        staff.setCustomValidity(draft.staffLimit === null || Number.isInteger(draft.staffLimit) && draft.staffLimit >= 1 && draft.staffLimit <= 10000
          ? '' : '1 ile 10.000 arasında bir tam sayı girin veya personel sınırını kaldırın.');
        for (const input of [...prices, branch, staff]) {
          if (input.willValidate && !input.validity.valid) input.setAttribute('aria-invalid', 'true');
          else input.removeAttribute('aria-invalid');
        }
        if (form.reportValidity()) return true;
        phase = 'invalid';
        feedback = form.querySelector('[aria-invalid="true"]').validationMessage;
        update();
        return false;
      }

      async function savePlan(event) {
        event.preventDefault();
        if (!canEdit() || pending || phase === 'conflict') return;
        const draft = readDraft();
        if (!changed(draft) || !validate(draft)) return;
        const controller = pending = new AbortController();
        phase = 'saving';
        update();
        try {
          const result = await request(`/plans/${encodeURIComponent(plan.code)}`, {
            method:'PUT', body:{...draft,revision:plan.revision}, signal:controller.signal
          });
          if (controller.signal.aborted) return;
          showPlan(result);
          phase = 'saved';
        } catch (error) {
          if (controller.signal.aborted || onExpired?.(error)) return;
          if (error.status === 409) {
            phase = 'conflict';
            feedback = 'Paket bu sırada güncellendi. Taslağınız korundu. Kaydetmeden önce güncel değerleri inceleyin.';
          } else {
            phase = 'error';
            feedback = ['Paket kaydedilemedi. Taslağınız korundu.', error.publicMessage].filter(Boolean).join(' ');
          }
        } finally {
          if (!controller.signal.aborted) {
            const focus = phase === 'conflict' && document.activeElement === save;
            pending = undefined;
            update();
            if (focus && !view.hidden) review.focus();
          }
        }
      }

      function showLatest(snapshot) {
        latest = snapshot;
        const values = [
          ['Aylık fiyat', `${displayPrice(snapshot.monthlyMinor)} TL`],
          ['Yıllık fiyat', `${displayPrice(snapshot.yearlyMinor)} TL`],
          ['Şube limiti', snapshot.branchLimit],
          ['Personel limiti', snapshot.staffLimit ?? 'Sınırsız'],
          ...features.map(({key,label}) => [label, snapshot.features[key] ? 'Dahil' : 'Kapalı'])
        ];
        latestValues.replaceChildren(...values.map(([label,value]) => {
          const row = document.createElement('div');
          const title = document.createElement('dt');
          title.textContent = label;
          const detail = document.createElement('dd');
          detail.textContent = value;
          row.append(title, detail);
          return row;
        }));
      }

      async function reviewLatest() {
        if (pending) return;
        const controller = pending = new AbortController();
        feedback = 'Güncel değerler yükleniyor…';
        update();
        try {
          const {plans} = await request('/plans', {signal:controller.signal});
          if (controller.signal.aborted) return;
          const snapshot = plans.find(item => item.code === plan.code);
          if (!snapshot) throw new Error('Plan missing from catalog.');
          showLatest(snapshot);
          feedback = 'Güncel değerler hazır. Taslağınızı birleştirebilir veya güncel değerleri alabilirsiniz.';
        } catch (error) {
          if (controller.signal.aborted || onExpired?.(error)) return;
          feedback = 'Güncel değerler yüklenemedi. Taslağınız korundu. Tekrar deneyin.';
        } finally {
          if (!controller.signal.aborted) {
            const focus = document.activeElement === review;
            pending = undefined;
            update();
            if (latest && focus && !view.hidden) latestHeading.focus();
          }
        }
      }

      function acceptLatest(merge) {
        if (!latest) return;
        const draft = readDraft();
        const previous = plan;
        const rawValues = [monthly.value, yearly.value, branch.value, staff.value];
        showPlan(latest);
        latest = undefined;
        if (merge) {
          const keys = ['monthlyMinor', 'yearlyMinor', 'branchLimit'];
          [monthly, yearly, branch].forEach((input, index) => {
            const key = keys[index];
            if (draft[key] !== previous[key]) input.value = rawValues[index];
          });
          if (draft.staffLimit !== previous.staffLimit) {
            unlimited.checked = draft.staffLimit === null;
            staff.value = rawValues[3];
          }
          for (const [key, input] of featureInputs) {
            if (draft.features[key] !== previous.features[key]) input.checked = draft.features[key];
          }
        }
        phase = merge && changed(readDraft()) ? 'rebased' : 'ready';
        update();
        heading.focus();
      }

      form.addEventListener('input', event => {
        clearValidity(event.target);
        if (event.target === unlimited) clearValidity(staff);
        if (phase !== 'conflict') phase = 'ready';
        update();
      });
      form.addEventListener('submit', savePlan);
      review.addEventListener('click', reviewLatest);
      form.querySelector('.plan-merge').addEventListener('click', () => acceptLatest(true));
      form.querySelector('.plan-replace').addEventListener('click', () => acceptLatest(false));
      showPlan(plan);
      update();
      return {form, abort:() => pending?.abort()};
    }

    async function open({focus = false} = {}) {
      if (loaded || loadingRequest) return;
      const controller = loadingRequest = new AbortController();
      loading.hidden = false;
      errorState.hidden = true;
      status.textContent = 'Paketler yükleniyor…';
      list.setAttribute('aria-busy', 'true');
      try {
        const result = await request('/plans', {signal:controller.signal});
        if (controller.signal.aborted) return;
        const nextCards = result.plans.map(plan => createCard(plan, result.features));
        cards.push(...nextCards);
        list.replaceChildren(...cards.map(({form}) => form));
        empty.hidden = cards.length !== 0;
        status.textContent = cards.length ? `${cards.length} paket yüklendi.` : 'Gösterilecek paket yok.';
        loaded = true;
        if (focus && !view.hidden) (list.querySelector('h2') ?? document.getElementById('plans-title')).focus();
      } catch (error) {
        if (controller.signal.aborted || onExpired?.(error)) return;
        status.textContent = '';
        errorMessage.textContent = 'Paketler yüklenemedi. Tekrar deneyin.';
        errorState.hidden = false;
        if (focus && !view.hidden) retry.focus();
      } finally {
        if (!controller.signal.aborted) {
          loadingRequest = undefined;
          loading.hidden = true;
          list.setAttribute('aria-busy', 'false');
        }
      }
    }

    function clear() {
      loadingRequest?.abort();
      loadingRequest = undefined;
      for (const card of cards) card.abort();
      cards.length = 0;
      loaded = false;
      list.replaceChildren();
      list.setAttribute('aria-busy', 'false');
      loading.hidden = empty.hidden = errorState.hidden = true;
      status.textContent = '';
      errorMessage.textContent = '';
    }

    retry.addEventListener('click', () => open({focus:document.activeElement === retry}));
    return {open, clear};
  }

  globalThis.halletPlatformPlans = {create};
})();
