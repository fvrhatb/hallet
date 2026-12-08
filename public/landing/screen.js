'use strict';

(() => {
  const billing = document.getElementById('billing-switch');
  const billingStatus = document.getElementById('billing-status');
  const {formatMinor, formatLimits, load} = globalThis.halletPlans;
  const cards = Array.from(document.querySelectorAll('[data-plan]'));
  const pricingOffers = document.getElementById('pricing-offers');
  const pricingLoad = document.getElementById('pricing-load');
  const pricingError = document.getElementById('pricing-error');
  const pricingRetry = document.getElementById('pricing-retry');
  const configuredFeatures = document.getElementById('pricing-configured-features');
  let currentPlans = new Map();
  let loadingPricing = false;

  const availability = enabled => enabled ? 'Dahil' : 'Yok';

  function showBilling(period, announce = false) {
    const yearly = period === 'yearly';
    for (const card of cards) {
      const key = card.dataset.plan;
      const plan = currentPlans.get(key);
      const savings = plan.monthlyMinor * 12 - plan.yearlyMinor;
      const detail = card.querySelector('[data-price-detail]');
      const savingsLabel = savings > 0 ? formatMinor(savings) + ' tasarruf' : '';
      card.querySelector('[data-price]').textContent = formatMinor(yearly ? plan.yearlyMinor : plan.monthlyMinor);
      card.querySelector('[data-unit]').textContent = yearly ? '/ yıl' : '/ ay';
      detail.textContent = yearly ? ['12 ay toplamı', savingsLabel].filter(Boolean).join(' · ')
        : savingsLabel ? 'Yıllık pakette ' + savingsLabel : '';
      card.querySelector('[data-start]').href = '/isletme-kayit?' + new URLSearchParams({plan:key,period});
    }
    if (announce) billingStatus.textContent = yearly ? 'Yıllık fiyatlar gösteriliyor.' : 'Aylık fiyatlar gösteriliyor.';
  }

  function renderComparisonFeatures(features) {
    configuredFeatures.replaceChildren();
    for (const {key, label, description} of features) {
      const row = configuredFeatures.insertRow();
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = label;
      if (description) {
        const note = document.createElement('small');
        note.textContent = description;
        heading.append(note);
      }
      row.append(heading);
      for (const card of cards) {
        const plan = currentPlans.get(card.dataset.plan);
        row.insertCell().textContent = availability(plan.features[key] === true);
      }
    }
  }

  async function loadPricing() {
    if (loadingPricing) return;
    loadingPricing = true;
    pricingLoad.setAttribute('data-pricing-started', '');
    const retrying = document.activeElement === pricingRetry;
    pricingRetry.setAttribute('aria-disabled', 'true');
    pricingRetry.textContent = 'Yükleniyor…';
    pricingLoad.hidden = !pricingError.hidden;
    try {
      const catalog = await load();
      currentPlans = new Map(catalog.plans.map(plan => [plan.code, plan]));
      if (!cards.every(card => currentPlans.has(card.dataset.plan))) throw new Error('Paketler eksik.');
      for (const card of cards) {
        const code = card.dataset.plan;
        const plan = currentPlans.get(code);
        const benefits = catalog.benefits?.[code];
        const customDomain = benefits?.customDomain === true;
        const credits = benefits?.marketGiftCredits ?? 0;
        const creditLabel = credits > 0 ? credits + ' Market kredisi' : '';
        const setComparison = (field, value) => { document.querySelector(`[data-${field}="${code}"]`).textContent = value; };
        for (const name of document.querySelectorAll(`[data-plan-name="${code}"]`)) name.textContent = plan.name;
        card.querySelector('[data-capacity]').textContent = formatLimits(plan);
        card.querySelector('[data-start]').setAttribute('aria-label', plan.name + ' paketiyle başla');
        card.querySelector('[data-domain-benefit]').hidden = !customDomain;
        const marketGift = card.querySelector('[data-market-gift]');
        marketGift.textContent = creditLabel ? creditLabel + ' hediye' : '';
        marketGift.hidden = !creditLabel;
        card.querySelector('.plan-extras').hidden = !customDomain && !creditLabel;
        setComparison('branch-limit', plan.branchLimit);
        setComparison('staff-limit', plan.staffLimit ?? 'Sınırsız');
        setComparison('branch-view', availability(plan.branchLimit > 1));
        setComparison('compare-domain', availability(customDomain));
        setComparison('compare-admin', availability(benefits?.branchAdmins === true));
        setComparison('compare-gift', creditLabel || 'Yok');
      }
      renderComparisonFeatures(catalog.features);
      const selected = billing.querySelector(':checked');
      showBilling(selected.value);
      pricingOffers.hidden = billing.hidden = false;
      if (retrying && document.activeElement === pricingRetry) selected.focus();
      pricingError.hidden = true;
    } catch {
      pricingError.hidden = false;
    } finally {
      pricingLoad.hidden = true;
      pricingRetry.removeAttribute('aria-disabled');
      pricingRetry.textContent = 'Tekrar dene';
      loadingPricing = false;
    }
  }
  pricingRetry.addEventListener('click', loadPricing);
  billing.addEventListener('change', event => showBilling(event.target.value, true));
  void loadPricing();

  const tabList = document.getElementById('preview-tabs');
  const tabs = Array.from(tabList.querySelectorAll('button'));
  const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));

  function select(index, moveFocus = false) {
    tabs.forEach((tab, i) => {
      const active = i === index;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      panels[i].hidden = !active;
    });
    if (moveFocus) tabs[index].focus();
    globalThis.halletMotion?.enter(panels[index], 'view');
  }

  tabList.setAttribute('role', 'tablist');
  tabs.forEach((tab, index) => {
    tab.setAttribute('role', 'tab');
    panels[index].setAttribute('role', 'tabpanel');
    panels[index].setAttribute('aria-labelledby', tab.id);
    panels[index].tabIndex = 0;
    tab.addEventListener('click', () => select(index));
    tab.addEventListener('keydown', event => {
      const offsets = {ArrowLeft: -1, ArrowRight: 1};
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : event.key in offsets ? (index + offsets[event.key] + tabs.length) % tabs.length : null;
      if (target === null) return;
      event.preventDefault();
      select(target, true);
    });
  });

  select(0);
  tabList.hidden = false;
})();
