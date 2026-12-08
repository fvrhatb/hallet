'use strict';

function createOwnerOnboarding({root, byId, el, action, api, deferKey, onStep, onComplete}) {
  const steps = [
    {key:'hours', title:'Şube saatleri', open:'Saatleri ayarla',
      hint:'Şubenin açık olduğu günlere çalışma aralıkları ekleyip kaydedin.'},
    {key:'staff', title:'Personel', open:'Ekibi ayarla',
      hint:'Randevu alacak kişiyi aktif olarak ekleyin veya Ekip bölümünden bu şubeye atayın. Tek başınıza çalışıyorsanız kendinizi ekleyin.'},
    {key:'shift', title:'Haftalık vardiya', open:'Vardiyayı ayarla',
      hint:'Personelin haftalık çalışma saatlerine, şubenin açık olduğu bir zaman aralığı ekleyip kaydedin.'},
    {key:'service', title:'Hizmet', open:'Hizmeti ayarla',
      hint:'Hizmeti bu şubede etkinleştirin ve haftalık vardiyası olan bir personel seçin. Hizmet süresi, ortak çalışma aralığına sığmalı.'}
  ];
  const title = byId('owner-onboarding-title');
  const branch = byId('owner-onboarding-branch');
  const count = byId('owner-onboarding-count');
  const fill = byId('owner-onboarding-fill');
  const list = byId('owner-onboarding-steps');
  const details = byId('owner-onboarding-details');
  const hint = byId('owner-onboarding-hint');
  const later = byId('owner-onboarding-later');
  const resume = byId('owner-onboarding-resume');
  const complete = byId('owner-onboarding-complete');
  const error = byId('owner-onboarding-error');
  const retry = byId('owner-onboarding-retry');
  const share = byId('owner-booking-share');
  const shareLoading = byId('owner-booking-share-loading');
  const completionStatus = byId('owner-onboarding-completion-status');
  const address = byId('owner-booking-share-url');
  const preview = byId('owner-booking-preview');
  const copyStatus = byId('owner-booking-copy-status');
  const localAddress = byId('owner-booking-share-local');
  localAddress.hidden = !['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  let progress, deferred = false, completing = false, revision = 0;

  try { deferred = sessionStorage.getItem(deferKey) === '1'; } catch {}

  for (const step of steps) {
    const item = el('li', undefined, 'owner-onboarding-step');
    const state = el('p', undefined, 'owner-onboarding-state');
    const button = action(step.open, () => {
      if (progress && !completing) onStep(step.key, progress);
    });
    button.id = 'owner-onboarding-' + step.key;
    button.dataset.onboardingAction = step.key;
    const info = el('div');
    info.append(el('h3', step.title), state);
    item.append(info, button);
    list.append(item);
    Object.assign(step, {item, state, button});
  }

  function render() {
    root.hidden = !progress || completing;
    shareLoading.hidden = !completing;
    completionStatus.textContent = completing ? 'Randevu bağlantısı ve önizleme hazırlanıyor.' : '';
    if (!progress) return;
    const next = steps.find(step => !progress[step.key]);
    const done = steps.filter(step => progress[step.key]).length;
    const message = done + ' / ' + steps.length + ' adım tamamlandı';
    branch.textContent = progress.branchName;
    if (count.textContent !== message) count.textContent = message;
    fill.dataset.completed = done;
    details.hidden = deferred;
    resume.hidden = !deferred;
    complete.hidden = Boolean(next);
    complete.disabled = completing;
    hint.textContent = next?.hint || '';
    hint.hidden = !next;

    for (const step of steps) {
      const done = progress[step.key];
      const current = step === next;
      step.item.classList.toggle('is-done', done);
      step.state.textContent = done ? 'Tamamlandı' : current ? 'Sıradaki' : 'Bekliyor';
      step.button.disabled = step.key === 'shift' && !progress.staff;
      step.button.classList.toggle('primary', current);
      step.button.classList.toggle('secondary', !current);
      if (current) {
        step.item.setAttribute('aria-current', 'step');
        step.button.setAttribute('aria-describedby', hint.id);
      } else {
        step.item.removeAttribute('aria-current');
        step.button.removeAttribute('aria-describedby');
      }
    }
  }

  function setDeferred(value) {
    deferred = value;
    try {
      if (value) sessionStorage.setItem(deferKey, '1');
      else sessionStorage.removeItem(deferKey);
    } catch {}
    render();
  }

  later.onclick = () => { setDeferred(true); resume.focus(); };
  resume.onclick = () => { setDeferred(false); title.focus(); };

  function update(data) {
    revision++;
    const path = data?.completed ? data.bookingPath : null;
    if (path) preview.href = path;
    else preview.removeAttribute('href');
    address.value = path ? preview.href : '';
    share.hidden = !path;
    copyStatus.textContent = '';
    progress = data?.completed ? null : data;
    completing = false;
    error.textContent = '';
    retry.hidden = true;
    render();
  }

  async function refresh(conflict) {
    if (!progress || (completing && !conflict)) return;
    const version = ++revision;
    try {
      const data = await api('owner/overview');
      if (version !== revision) return;
      const restoreFocus = document.activeElement === retry || (conflict && document.activeElement === document.body);
      update(data.onboarding);
      if (conflict && data.onboarding?.completed) { onComplete(); return; }
      if (conflict && progress) error.textContent = conflict.message;
      if (restoreFocus) {
        if (progress) (conflict && !complete.hidden ? complete : title).focus();
        else byId(share.hidden ? 'workspace-title' : 'owner-booking-share-title').focus();
      }
    } catch {
      if (version !== revision) return;
      completing = false;
      render();
      error.textContent = 'Kurulum ilerlemesi güncellenemedi. Kaydettiğiniz ayarlar panelde duruyor.';
      retry.hidden = false;
      if (conflict && document.activeElement === document.body) retry.focus();
    }
  }

  retry.onclick = () => refresh();
  complete.onclick = async () => {
    if (!progress || completing || steps.some(step => !progress[step.key])) return;
    const version = ++revision;
    completing = true;
    error.textContent = '';
    render();
    shareLoading.scrollIntoView({block:'nearest'});
    try {
      const result = await api('owner/onboarding', {method:'PUT', body:{}});
      if (version !== revision) return;
      update(result);
      onComplete();
    } catch (failure) {
      if (version !== revision) return;
      if (failure.status === 409) { await refresh(failure); return; }
      completing = false;
      render();
      error.textContent = failure.message;
      if (!deferred && document.activeElement === document.body) complete.focus();
    }
  };

  byId('owner-booking-copy').onclick = async () => {
    const url = address.value;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      if (address.value === url) copyStatus.textContent = 'Randevu bağlantısı kopyalandı.';
    } catch {
      if (address.value !== url) return;
      address.focus();
      address.select();
      copyStatus.textContent = 'Bağlantı seçildi. Tarayıcınızın kopyalama komutunu kullanın.';
    }
  };

  return {update, refresh, clear() { update(null); setDeferred(false); }};
}
