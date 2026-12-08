'use strict';

(() => {
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  const active = new Map();
  const presets = {
    view: {duration: .32, offset: '0 9px'},
    forward: {duration: .31, offset: '12px 0'},
    back: {duration: .31, offset: '-12px 0'},
    fade: {duration: .28},
    menu: {duration: .24, offset: '0 -4px'},
    panel: {duration: .38, reducedDuration: .36, opacityFrom: .22, ease: [.25, .1, .22, 1]}
  };
  const defaultEase = [.2, .7, .25, 1];

  function loadingPreference() {
    const key = 'hallet.booking.loading-motion';
    const root = document.documentElement;
    const attribute = 'data-booking-loading-motion';
    function setEnabled(enabled) {
      root.toggleAttribute(attribute, enabled);
      try {
        if (enabled) localStorage.setItem(key, 'on');
        else localStorage.removeItem(key);
      } catch { /* The preference still applies on this page. */ }
    }
    const url = new URL(location.href);
    if (url.searchParams.get('yukleme-animasyonu') === 'acik') {
      setEnabled(true);
      url.searchParams.delete('yukleme-animasyonu');
      history.replaceState(history.state, '', url);
    } else {
      try { root.toggleAttribute(attribute, localStorage.getItem(key) === 'on'); } catch {}
    }
    const isEnabled = () => root.hasAttribute(attribute);
    return {isEnabled, setEnabled, plays: () => !preference.matches || isEnabled()};
  }

  function enter(node, preset = 'view') {
    active.get(node)?.cancel();
    const animate = globalThis.HalletMotionEngine?.animate;
    if (!node?.isConnected || !node.animate || !node.getClientRects().length) return;

    const settings = presets[preset] || presets.view;
    const {offset, opacityFrom = .38, ease = defaultEase} = settings;
    const duration = preference.matches ? (settings.reducedDuration ?? .24) : settings.duration;
    const style = getComputedStyle(node);
    const opacity = Number(style.opacity);
    const frames = {opacity: [opacity * opacityFrom, opacity]};
    if (!preference.matches && offset && style.translate === 'none') frames.translate = [offset, 'none'];
    const properties = Object.keys(frames);
    const original = properties.map(name => ({
      name, value: node.style.getPropertyValue(name), priority: node.style.getPropertyPriority(name)
    }));
    const animation = animate ? animate(node, frames, {duration, ease}) :
      node.animate(frames, {duration: duration * 1000, easing: `cubic-bezier(${ease.join(',')})`});
    const handle = {cancel() { animation.cancel(); restore(); }};
    active.set(node, handle);

    function restore() {
      if (active.get(node) !== handle) return;
      active.delete(node);
      for (const {name, value, priority} of original) {
        if (node.style.getPropertyValue(name) === String(frames[name].at(-1))) {
          if (value) node.style.setProperty(name, value, priority);
          else node.style.removeProperty(name);
        }
      }
    }

    animation.finished.then(restore, restore);
  }

  preference.addEventListener?.('change', () => {
    if (preference.matches) for (const animation of active.values()) animation.cancel();
  });

  requestAnimationFrame(() => {
    document.querySelectorAll('[data-motion-page]').forEach(node => enter(node, 'fade'));
  });

  globalThis.halletMotion = {enter, loadingPreference};
})();
