import { route, parse } from './router.js';
import { setTitle } from './title.js';
import { store } from './store.js';
import './lib/install.js';
import { initMap, clearMap, setMapVisible, invalidateSize, cancelPick } from './components/map.js';
import { initDrawer, setDrawerMapVisible } from './components/drawer.js';
import { initFavoritesMap, setFavoritesMapActive } from './components/favorites-map.js';
import { initPalette, openPalette } from './components/palette.js';
import { closeSheet, toast } from './components/overlays.js';
import { alarmManager } from './alarms.js';
import { transport, getAllLines } from './api/ego.js';

import home from './views/home.js';
import stop from './views/stop.js';
import line from './views/line.js';
import lines from './views/lines.js';
import nearby from './views/nearby.js';
import { list as newsList, detail as newsDetail } from './views/announcements.js';
import planner from './views/planner.js';
import settings from './views/settings.js';
import notFound from './views/notfound.js';

route('/', 'home');
route('/durak/:code', 'stop');
route('/hat/:code', 'line');
route('/hat/:code/:tab', 'line');
route('/hatlar', 'lines');
route('/yakin', 'nearby');
route('/duyurular', 'news');
route('/duyuru/:id', 'newsItem');
route('/planla', 'plan');
route('/ayarlar', 'settings');

const VIEWS = { home, stop, line, lines, nearby, news: newsList, newsItem: newsDetail, plan: planner, settings, notfound: notFound };
const NO_MAP = new Set(['lines', 'news', 'newsItem', 'settings', 'notfound']);
const NAV = { home: 'home', stop: 'home', nearby: 'yakin', lines: 'hatlar', line: 'hatlar', plan: 'planla', news: 'duyurular', newsItem: 'duyurular', settings: 'ayarlar' };

const main = document.getElementById('main');
const column = document.querySelector('.column');
let current = null;
let firstLoad = true;

function markNav(name) {
  const key = NAV[name];
  document.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === key) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function mount() {
  const r = parse();
  const key = `${r.name}:${JSON.stringify(r.params.code ?? r.params.id ?? '')}`;
  if (current && current.key === key && current.update) {
    current.update(r);
    return;
  }
  if (current?.cleanup) current.cleanup();
  closeSheet();
  clearMap();
  const view = VIEWS[r.name] || notFound;
  setMapVisible(!NO_MAP.has(r.name));
  setDrawerMapVisible(!NO_MAP.has(r.name));
  setFavoritesMapActive(!NO_MAP.has(r.name));
  markNav(r.name);
  setTitle(view.title?.(r) ?? '');
  main.innerHTML = '';
  const result = view.mount(main, r) || {};
  current = {
    key,
    cleanup: typeof result === 'function' ? result : result.cleanup,
    update: typeof result === 'object' ? result.update : null,
  };
  if (!firstLoad) {
    column.scrollTop = 0;
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  }
  firstLoad = false;
}

function applyTheme() {
  document.documentElement.dataset.theme = store.settings().theme;
}

function globalKeys(e) {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openPalette();
  } else if (e.key === '/' && !typing && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    openPalette();
  } else if (e.key === 'Escape' && document.body.classList.contains('map-picking') && !document.querySelector('dialog[open]')) {
    cancelPick();
  }
}

function globalClicks(e) {
  const el = e.target.closest('[data-global]');
  if (!el) return;
  const action = el.dataset.global;
  if (action === 'open-search') openPalette();
}

function offlineState() {
  const banner = document.querySelector('.offline-banner');
  const update = () => { banner.hidden = navigator.onLine; };
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          toast('Yeni sürüm hazır.', {
            action: 'Yenile',
            duration: 15000,
            onAction: () => {
              navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
              worker.postMessage('skip-waiting');
            },
          });
        }
      });
    });
  }).catch(() => {});
}

function boot() {
  applyTheme();
  store.subscribe(applyTheme);
  initMap(document.getElementById('map'));
  initFavoritesMap();
  initDrawer();
  initPalette();
  offlineState();
  document.addEventListener('keydown', globalKeys);
  document.addEventListener('click', globalClicks);
  window.addEventListener('hashchange', mount);
  window.addEventListener('resize', invalidateSize);
  transport.onEvent((ev) => {
    if (ev.type === 'throttled' && ev.waitMs > 4000) {
      toast(`Ortak bağlantının dakikalık sınırı doldu. İstek ${Math.ceil(ev.waitMs / 1000)} sn içinde gönderilecek.`);
    }
  });
  if (!location.hash) history.replaceState(null, '', '#/');
  mount();
  alarmManager.start();
  registerServiceWorker();
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 2500));
  idle(() => getAllLines().catch(() => {}), { timeout: 5000 });
}

boot();
