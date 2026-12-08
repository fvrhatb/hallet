'use strict';

(() => {
  function actionExpiration(booking, action) {
    const deadline = Date.parse(booking.appointmentDeadlines?.[action + 'At']);
    if (!Number.isFinite(deadline)) return null;
    const startsAt = Date.parse(booking.startsAt);
    // The cutoff is inclusive, but an appointment at its start can no longer be changed.
    return Number.isFinite(startsAt) ? Math.min(deadline + 1, startsAt) : deadline + 1;
  }

  function watchActionDeadlines(expirations, onExpire, {now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout} = {}) {
    const pending = new Map(Object.entries(expirations).filter(([,expiresAt]) => Number.isFinite(expiresAt)));
    let timer;
    let stopped = false;

    function refresh() {
      if (stopped) return;
      clearTimer(timer);
      timer = undefined;
      const currentTime = now();
      let next = Infinity;
      for (const [action, expiresAt] of pending) {
        if (expiresAt <= currentTime) {
          pending.delete(action);
          onExpire(action);
        } else {
          next = Math.min(next, expiresAt);
        }
      }
      if (!stopped && Number.isFinite(next)) timer = setTimer(refresh, Math.min(Math.ceil(next - currentTime), 2_147_483_647));
    }

    refresh();
    return {refresh, stop() { stopped = true; clearTimer(timer); pending.clear(); }};
  }

  const deadlines = {actionExpiration, watchActionDeadlines};
  if (typeof module === 'object' && module.exports) module.exports = deadlines;
  else globalThis.halletActionDeadlines = deadlines;
})();
