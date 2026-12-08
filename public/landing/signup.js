'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const {plans, formatMinor, formatLimits, load} = globalThis.halletPlans;
  const params = new URLSearchParams(location.search);
  const plan = params.get('plan') ?? 'starter', period = params.get('period') ?? 'monthly';
  const form = $('signup-form'), workspace = $('signup-workspace'), unavailable = $('signup-unavailable');
  const signupLoading = halletLoginLoading.mount(form);
  const steps = Array.from(form.querySelectorAll('[data-signup-step]'));
  const progressList = $('signup-progress');
  const progress = Array.from(progressList.children);
  const loadingStatus = $('signup-loading-status');
  const {name, slug, email, code, password} = form.elements;
  const status = $('signup-status'), error = $('signup-error'), submit = $('signup-submit'), back = $('signup-back');
  const submitLabel = submit.querySelector('.signup-submit-text');
  const planError = $('signup-plan-error'), retryPlan = $('signup-plan-retry');
  const branchList = $('extra-branch-list'), addBranch = $('add-branch'), branchLimit = $('signup-branch-limit');
  const resend = $('resend-code'), resendTime = $('signup-resend-time'), passwordToggle = $('signup-password-toggle');
  const emailValue = () => email.value.trim().toLowerCase();
  let selected, loadingPlan = false, step = 0, pendingAction = '', editedSlug = false;
  let sentEmail = '', expiresAt = 0, resendAt = 0, resendTimer;

  function setPlanLoading(loading) {
    workspace.setAttribute('data-signup-started', '');
    $('signup-plan-loading').hidden = !loading;
    $('signup-plan-content').hidden = loading;
    $('signup-progress-loading').hidden = !loading;
    progressList.hidden = loading;
    $('signup-form-loading').hidden = !loading || Boolean(pendingAction);
    if (loading) workspace.setAttribute('aria-busy', 'true');
    else workspace.removeAttribute('aria-busy');
    loadingStatus.textContent = loading ? 'Paket ve kayıt formu yükleniyor.' : selected ? 'Paket ve kayıt formu hazır.' : '';
  }

  if (!Object.hasOwn(plans, plan) || !['monthly','yearly'].includes(period)) {
    $('signup-plan-name').textContent = 'Kayıt için paket seç';
    unavailable.textContent = 'Fiyatlar sayfasından bir paket ve dönem seçerek kayıt olabilirsin.';
    unavailable.hidden = false;
    setPlanLoading(false);
    return;
  }

  function updateProgress(active) {
    progress.forEach((entry, index) => {
      entry.classList.toggle('signup-step-done', index < active);
      entry.querySelector('.signup-step-number').textContent = index < active ? '✓' : String(index + 1);
      if (index === active) entry.setAttribute('aria-current', 'step');
      else entry.removeAttribute('aria-current');
    });
  }

  function maskPassword(masked = true) {
    password.type = masked ? 'password' : 'text';
    passwordToggle.textContent = masked ? 'Göster' : 'Gizle';
    passwordToggle.setAttribute('aria-label', masked ? 'Parolayı göster' : 'Parolayı gizle');
  }

  function updateResend() {
    clearTimeout(resendTimer);
    const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
    resend.disabled = !!pendingAction || seconds > 0;
    resendTime.textContent = seconds > 0 ? seconds + ' sn' : '';
    if (seconds > 0) resendTimer = setTimeout(updateResend, 1000);
  }

  function hasCode() {
    return sentEmail === emailValue() && expiresAt > Date.now();
  }

  function updateButtons() {
    submitLabel.textContent = pendingAction === 'verify' ? 'Hesap oluşturuluyor…'
      : pendingAction === 'send' ? 'Kod gönderiliyor…'
        : step === 0 ? 'Devam et' : step === 2 ? 'Hesabımı oluştur'
          : hasCode() ? 'Doğrulamaya geç' : 'E-posta kodu gönder';
    submit.disabled = !selected || loadingPlan || !!pendingAction;
    back.disabled = !!pendingAction;
    updateResend();
  }

  function showStep(next, focus = true) {
    step = next;
    steps.forEach((section, index) => { section.hidden = index !== next; });
    if (next !== 1) maskPassword();
    back.hidden = next === 0;
    updateProgress(next);
    updateButtons();
    if (focus) {
      const heading = steps[next].querySelector('h2');
      heading.focus({preventScroll:true});
      scrollStepHeading(heading);
    }
  }

  function scrollStepHeading(heading) {
    const top = heading.getBoundingClientRect().top;
    if (top < 110 || top > window.innerHeight - 180) heading.scrollIntoView({block:'start',behavior:'instant'});
  }

  function showFeatures(definitions, included, benefits) {
    const labels = definitions.filter(({key}) => included[key] === true).map(({label}) => label);
    if (benefits?.customDomain) labels.push('Özel alan adı');
    if (benefits?.branchAdmins) labels.push('Şubeye özel yönetici yetkileri');
    if (benefits?.marketGiftCredits) labels.push(benefits.marketGiftCredits + ' Market kredisi hoş geldin hediyesi');
    $('signup-plan-feature-list').replaceChildren(...labels.map(label => {
      const item = document.createElement('li');
      item.textContent = label;
      return item;
    }));
    $('signup-plan-features').hidden = !labels.length;
  }

  function showBranchLimits() {
    const count = branchList.children.length + 1;
    const limit = selected?.branchLimit ?? 1;
    $('extra-branches').hidden = limit < 2 && count === 1;
    addBranch.disabled = !selected || count >= limit;
    branchLimit.hidden = limit < 2 || count < limit;
    branchLimit.textContent = 'Bu pakete ' + limit + ' şube dahil.';
  }

  async function loadPlan() {
    if (loadingPlan) return false;
    const retrying = document.activeElement === retryPlan;
    loadingPlan = true;
    unavailable.hidden = planError.hidden = true;
    setPlanLoading(true);
    retryPlan.disabled = true;
    updateButtons();
    try {
      const catalog = await load();
      const offer = catalog.plans.find(entry => entry.code === plan);
      if (!offer) throw new Error('Paket bilgileri alınamadı.');
      selected = offer;
      $('signup-plan-name').textContent = offer.name;
      $('signup-plan-price').textContent = formatMinor(period === 'yearly' ? offer.yearlyMinor : offer.monthlyMinor) +
        (period === 'yearly' ? ' / yıl' : ' / ay');
      $('signup-plan-limits').textContent = formatLimits(offer);
      showFeatures(catalog.features, offer.features, catalog.benefits?.[plan]);
      retryPlan.hidden = planError.hidden = unavailable.hidden = true;
      form.hidden = false;
      showBranchLimits();
      return true;
    } catch {
      selected = null;
      $('signup-plan-name').textContent = plans[plan].name;
      $('signup-plan-price').textContent = $('signup-plan-limits').textContent = '';
      $('signup-plan-features').hidden = true;
      retryPlan.hidden = planError.hidden = false;
      unavailable.textContent = 'Paket bilgileri yüklendiğinde kayda devam edebilirsin.';
      unavailable.hidden = false;
      showBranchLimits();
      return false;
    } finally {
      loadingPlan = false;
      setPlanLoading(false);
      retryPlan.disabled = false;
      updateButtons();
      if (retrying && [document.body, retryPlan].includes(document.activeElement)) {
        (selected ? steps[step].querySelector('h2') : retryPlan).focus();
      }
    }
  }

  function suggestSlug(value) {
    return value.toLowerCase().replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 100).replace(/-+$/, '');
  }

  function checkStep(index) {
    if (index === 0) {
      if (!editedSlug && !slug.value) slug.value = suggestSlug(name.value);
      if (branchList.children.length + 1 > selected.branchLimit) {
        if (step !== 0) showStep(0);
        error.textContent = 'Bu paket en fazla ' + selected.branchLimit + ' şube içeriyor. Devam etmek için fazla şubeleri kaldır.';
        return false;
      }
    }
    for (const input of steps[index].querySelectorAll('input')) {
      if (input !== password && input !== slug && input !== code) input.value = input.value.trim();
      if (input === password) {
        input.setCustomValidity(input.value && input.value.length < input.minLength ? 'Parolan en az 12 karakter olmalı.' : '');
      }
      if (input.validity.valid) continue;
      if (step !== index) showStep(index, false);
      return input.reportValidity();
    }
    return true;
  }

  async function post(path, input) {
    const response = await fetch('/api/v1/business/signup' + path, {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify(input)
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error || 'Kayıt tamamlanamadı.'), {code:data.code});
    return data;
  }

  async function requestCode(renewing) {
    const address = emailValue();
    const data = await post('/code', {email:address});
    if (emailValue() !== address) return;
    sentEmail = address;
    expiresAt = Date.now() + (data.expiresInSeconds ?? 600) * 1000;
    resendAt = Date.now() + data.resendAfterSeconds * 1000;
    code.value = '';
    $('signup-email-target').textContent = address;
    status.textContent = renewing ? 'Yeni bir doğrulama kodu gönderdik.' : '';
    showStep(2, false);
    return renewing ? code : $('signup-code-title');
  }

  async function createAccount() {
    const additionalBranches = Array.from(branchList.children, branch => ({
      name:branch.querySelector('[data-branch-name]').value,
      address:branch.querySelector('[data-branch-address]').value
    }));
    const input = {...Object.fromEntries(new FormData(form)), plan, period, planRevision:selected.revision, additionalBranches};
    await globalThis.halletPanelShortcuts.prepareBrowser();
    const {slug:createdSlug} = await post('', input);
    const panelPath = '/isletme/' + encodeURIComponent(createdSlug) + '?kurulum=1';
    form.reset();
    form.hidden = true;
    expiresAt = resendAt = 0;
    updateProgress(steps.length);
    $('signup-login').href = panelPath;
    $('signup-success').hidden = false;
    $('signup-success-title').focus();
    globalThis.halletPanelShortcuts.notifyLogin();
    location.replace(panelPath);
  }

  async function run(action, task) {
    if (pendingAction || !selected) return;
    pendingAction = action;
    error.textContent = status.textContent = '';
    updateButtons();
    form.setAttribute('aria-busy', 'true');
    const message = action === 'send' ? 'Kod gönderiliyor…' : action === 'resend' ? 'Kod yeniden gönderiliyor…' : 'İşletme hesabı oluşturuluyor…';
    signupLoading.show(message, {fieldCount: action === 'send' ? 3 : 1});
    let focus = action === 'resend' ? resend : submit;
    try {
      focus = await task() || focus;
    } catch (failure) {
      if (failure.code === 'PLAN_CHANGED') await loadPlan();
      error.textContent = failure instanceof TypeError || failure instanceof SyntaxError
        ? 'Bağlantı kurulamadı. Biraz sonra tekrar dene.' : failure.message;
    } finally {
      pendingAction = '';
      updateButtons();
      form.removeAttribute('aria-busy');
      signupLoading.hide(focus);
      if (focus === $('signup-code-title') && document.activeElement === focus) scrollStepHeading(focus);
    }
  }

  addBranch.addEventListener('click', () => {
    if (addBranch.disabled) return;
    const branch = $('branch-fields').content.firstElementChild.cloneNode(true);
    branch.querySelector('[data-remove-branch]').addEventListener('click', () => {
      branch.remove();
      showBranchLimits();
      addBranch.focus();
    });
    branchList.append(branch);
    showBranchLimits();
    branch.querySelector('[data-branch-name]').focus();
  });

  name.addEventListener('input', () => { if (!editedSlug) slug.value = suggestSlug(name.value); });
  slug.addEventListener('input', () => { editedSlug = true; });
  password.addEventListener('input', () => password.setCustomValidity(''));
  passwordToggle.addEventListener('click', () => maskPassword(password.type === 'text'));
  email.addEventListener('input', () => {
    if (sentEmail === emailValue()) return;
    sentEmail = code.value = '';
    expiresAt = resendAt = 0;
    updateButtons();
  });
  code.addEventListener('input', () => { code.value = code.value.replace(/[^0-9]/g, ''); });
  back.addEventListener('click', () => {
    error.textContent = status.textContent = '';
    showStep(step - 1);
  });
  resend.addEventListener('click', () => {
    if (step === 2 && !resend.disabled) void run('resend', () => requestCode(true));
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!selected || pendingAction) return;
    error.textContent = '';
    if (!checkStep(step)) return;
    if (step === 0) return showStep(1);
    if (step === 1) {
      if (hasCode()) return showStep(2);
      return void run('send', () => requestCode(false));
    }
    if (!checkStep(0) || !checkStep(1)) return;
    if (sentEmail !== emailValue()) {
      showStep(1);
      error.textContent = 'E-posta adresi değişti. Devam etmek için yeni bir kod iste.';
      return;
    }
    void run('verify', createAccount);
  });
  retryPlan.addEventListener('click', () => { void loadPlan(); });
  void loadPlan();
})();
