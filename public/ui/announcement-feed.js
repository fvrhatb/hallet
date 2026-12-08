(function () {
  'use strict';

  const dateFormat = new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Istanbul'
  });
  const memory = new Map();

  function node(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function card(announcement) {
    const article = node('article', 'announcement-card');
    const published = new Date(announcement.publishedAt);
    if (announcement.publishedAt && Number.isFinite(published.getTime())) {
      const time = node('time', 'announcement-date', dateFormat.format(published));
      time.dateTime = published.toISOString();
      article.append(time);
    }
    article.append(node('h3', 'announcement-card-title', announcement.title),
      node('p', 'announcement-body', announcement.body));
    return article;
  }

  async function storageKey(scope) {
    const hash = await globalThis.crypto?.subtle?.digest('SHA-256', new TextEncoder().encode(scope));
    if (!hash) return;
    const hex = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    return 'hallet.announcements.seen.' + hex;
  }

  function readSeen(scope, key) {
    const seen = new Set(memory.get(scope));
    try {
      const saved = key && JSON.parse(localStorage.getItem(key));
      if (Array.isArray(saved)) for (const id of saved) seen.add(id);
    } catch { /* The in-memory set also works when storage is unavailable. */ }
    return seen;
  }

  function mount({audience, fetchPage, onError}) {
    const dialog = node('dialog', 'announcement-dialog');
    dialog.setAttribute('aria-labelledby', 'hallet-announcement-title');
    dialog.setAttribute('data-motion-dialog', '');
    const sheet = node('div', 'announcement-sheet');
    const header = node('header', 'announcement-heading');
    const mark = node('span', 'announcement-mark');
    mark.setAttribute('aria-hidden', 'true');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', 'M4 10v4h4l5 3V7l-5 3H4Zm3 4 1.5 5m8-9h3m-3 4h3');
    svg.append(path);
    mark.append(svg);
    const heading = node('h2', 'announcement-title', 'Duyurular');
    heading.id = 'hallet-announcement-title';
    heading.tabIndex = -1;
    heading.setAttribute('autofocus', '');
    header.append(mark, heading);
    const feed = node('div', 'announcement-cards');
    feed.tabIndex = 0;
    feed.setAttribute('role', 'region');
    feed.setAttribute('aria-label', 'Duyuru içeriği');
    const footer = node('footer', 'announcement-actions');
    const dismiss = node('button', 'announcement-dismiss', 'Kapat');
    dismiss.type = 'button';
    footer.append(dismiss);
    sheet.append(header, feed, footer);
    dialog.append(sheet);
    document.body.append(dialog);

    let active;
    let pending;
    let shown;

    function openIfReady() {
      if (!pending || document.hidden || document.querySelector('dialog[open]')) return;
      const {scope, key, rows} = pending;
      pending = undefined;
      const seen = readSeen(scope, key);
      const unread = rows.filter(row => !seen.has(String(row.id)));
      if (!unread.length) return;
      shown = {scope, key, unread};
      feed.replaceChildren(...unread.map(card));
      feed.scrollTop = 0;
      dialog.showModal();
      heading.focus({preventScroll: true});
    }

    function clear() {
      active?.controller.abort();
      active = pending = shown = undefined;
      if (dialog.open) dialog.close();
      feed.replaceChildren();
    }

    async function load(identity) {
      if (!identity) return;
      const scope = JSON.stringify([audience, identity]);
      if (active?.scope === scope) return;
      clear();
      const controller = new AbortController();
      const request = active = {scope, controller};
      try {
        const key = await storageKey(scope);
        const rows = new Map();
        const cursors = new Set();
        let before;
        do {
          if (controller.signal.aborted) return;
          const query = before ? '?' + new URLSearchParams({before}) : '';
          const {announcements, nextCursor} = await fetchPage(query, controller.signal);
          for (const row of announcements) rows.set(String(row.id), row);
          before = nextCursor && !cursors.has(nextCursor) ? nextCursor : undefined;
          cursors.add(before);
        } while (before);
        if (active !== request) return;
        pending = {scope, key, rows: [...rows.values()]};
        openIfReady();
      } catch (error) {
        if (active !== request) return;
        active = undefined;
        onError?.(error);
      }
    }

    dismiss.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      if (!shown || dialog.open) return;
      const {scope, key, unread} = shown;
      shown = undefined;
      const seen = readSeen(scope, key);
      for (const row of unread) seen.add(String(row.id));
      memory.set(scope, seen);
      try {
        if (key) localStorage.setItem(key, JSON.stringify([...seen]));
      } catch { /* Viewing the announcements does not require storage. */ }
      feed.replaceChildren();
    });
    document.addEventListener('close', openIfReady, true);
    document.addEventListener('visibilitychange', openIfReady);
    window.addEventListener('hallet.auth.logout', clear);
    return {load, clear};
  }

  globalThis.halletAnnouncementFeed = {mount};
}());
