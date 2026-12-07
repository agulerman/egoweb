export function createPoller(task, { intervalMs, immediate = true } = {}) {
  let timer = null;
  let running = false;
  let stopped = true;
  let lastRun = 0;
  let again = false;

  const schedule = () => {
    clearTimeout(timer);
    if (stopped || document.hidden) return;
    timer = setTimeout(run, intervalMs());
  };

  async function run() {
    if (stopped) return;
    // A refresh requested mid-request runs right after it instead of being dropped.
    if (running) { again = true; return; }
    if (!navigator.onLine) { schedule(); return; }
    running = true;
    lastRun = Date.now();
    try {
      await task();
    } catch {
    } finally {
      running = false;
      if (again && !stopped) { again = false; run(); } else schedule();
    }
  }

  const onVisibility = () => {
    if (document.hidden) { clearTimeout(timer); return; }
    if (Date.now() - lastRun >= intervalMs()) run();
    else schedule();
  };
  const onOnline = () => run();

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('online', onOnline);
      if (immediate) run(); else schedule();
    },
    stop() {
      stopped = true;
      again = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    },
    now: () => { clearTimeout(timer); return run(); },
    get running() { return running; },
  };
}

export function tick(fn, ms = 1000) {
  const id = setInterval(() => { if (!document.hidden) fn(); }, ms);
  return () => clearInterval(id);
}
