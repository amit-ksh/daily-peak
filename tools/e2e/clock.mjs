// Installed before the page's own scripts. Until take(), time is real; after it, timers,
// performance.now, Date.now and CSS animations move only through advance(ms).
export const CLOCK = `(() => {
  const realSetTimeout = setTimeout, realClearTimeout = clearTimeout, realSetInterval = setInterval, realClearInterval = clearInterval;
  const realPerf = performance.now.bind(performance), realDate = Date.now;
  let taken = false, now = 0, dateBase = 0, seq = 1;
  const timers = new Map();
  performance.now = () => (taken ? now : realPerf());
  Date.now = () => (taken ? dateBase + now : realDate());
  const add = (fn, ms, args, every) => {
    const id = 'f' + seq++;
    timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn, args, every });
    return id;
  };
  window.setTimeout = (fn, ms, ...args) => (taken ? add(fn, ms, args, 0) : realSetTimeout(fn, ms, ...args));
  window.setInterval = (fn, ms, ...args) => (taken ? add(fn, ms, args, Math.max(1, Number(ms) || 1)) : realSetInterval(fn, ms, ...args));
  window.clearTimeout = (id) => (typeof id === 'string' ? timers.delete(id) : realClearTimeout(id));
  window.clearInterval = (id) => (typeof id === 'string' ? timers.delete(id) : realClearInterval(id));
  window.__clock = {
    take() {
      now = realPerf();
      dateBase = realDate() - now;
      taken = true;
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
        if (!next) break;
        const [id, t] = next;
        now = Math.max(now, t.at);
        if (t.every) t.at += t.every;
        else timers.delete(id);
        try { typeof t.fn === 'function' ? t.fn(...t.args) : 0; } catch (e) { console.error(e); }
      }
      now = end;
      for (const a of document.getAnimations()) {
        if (a.playState === 'finished') continue;
        a.pause();
        a.currentTime = (a.currentTime ?? 0) + ms;
      }
    },
  };
})();`;
