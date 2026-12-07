import { html, render, delegate, $ } from '../lib/html.js';
import { getStopLive, getStop, getLineDetail } from '../api/ego.js';
import { transport } from '../api/ego.js';
import { messageFor } from '../api/transport.js';
import { store } from '../store.js';
import { createPoller, tick } from '../lib/poller.js';
import { countdown } from '../lib/time.js';
import { icon, plate, emptyState, lineColor } from '../components/ui.js';
import { liveEta } from '../components/arrivals.js';
import { openSheet, toast } from '../components/overlays.js';
import * as map from '../components/map.js';
import { alarmManager } from '../alarms.js';
import * as install from '../lib/install.js';
import { openInstall } from '../components/install.js';

const MAX_LIVE_FAVORITES = 4;

export default {
  title: () => '',
  mount(root) {
    const data = new Map();
    let editing = false;

    render(root, html`
      <section class="section" data-alarms hidden></section>
      <section class="section" data-favs></section>
      <section class="section" data-lines></section>
      <section class="section" data-recents></section>
      <section class="section" data-install></section>`);

    function favRows(stopCode) {
      const entry = data.get(stopCode);
      if (!entry) return html`<p class="fav-loading muted">Yükleniyor…</p>`;
      if (entry.error && !entry.board) return html`<p class="muted">${entry.error}</p>`;
      const live = entry.board.live.slice(0, 3);
      if (!live.length) {
        const next = entry.board.scheduled.find((s) => s.status === 'next');
        return html`<p class="muted">Yolda otobüs yok${next ? `. ${next.lineCode} ilk duraktan ${next.time}'da kalkacak.` : '.'}</p>`;
      }
      return html`<ul class="mini-arrivals">${live.map((v) => {
        const eta = liveEta(v, entry.board.fetchedAt);
        return html`<li>${plate(v.lineCode)}<span class="mini-dest">${v.lineName}</span><span class="mini-eta tabular" data-mini-eta="${stopCode}|${v.vehicleId}">${countdown(eta)}</span></li>`;
      })}</ul>`;
    }

    function drawFavorites() {
      const { stops } = store.get().favorites;
      const el = $('[data-favs]', root);
      if (!stops.length) {
        render(el, html`<div class="section-head"><h2>Favori duraklar</h2></div>
          ${emptyState({
            title: 'Henüz favori durağın yok',
            body: 'Bir durağın sayfasında yıldıza dokunarak ekleyebilirsin. Favoriler burada yaklaşan otobüsleriyle görünür.',
            action: html`<div class="actions">
              <button class="btn btn-primary" type="button" data-global="open-search">${icon('search')} Durak ara</button>
              <a class="btn" href="#/yakin">${icon('near')} Yakındaki duraklar</a>
            </div>`,
          })}`);
        return;
      }
      render(el, html`
        <div class="section-head"><h2>Favori duraklar</h2>
          <button class="btn btn-quiet" type="button" data-action="toggle-edit" aria-pressed="${editing ? 'true' : 'false'}">${editing ? 'Bitti' : 'Düzenle'}</button>
        </div>
        <ul class="fav-list">
          ${stops.map((s, i) => html`<li class="fav" data-code="${s.code}">
            ${editing ? html`<div class="fav-edit">
                <span class="row-text"><span class="row-title">${s.label || s.name}</span><span class="row-sub">${s.label ? `${s.name}, ` : ''}Durak ${s.code}</span></span>
                <button class="icon-btn" type="button" data-action="rename" data-code="${s.code}" aria-label="${s.name} adını değiştir">${icon('edit')}</button>
                <button class="icon-btn" type="button" data-action="up" data-code="${s.code}" aria-label="Yukarı taşı" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
                <button class="icon-btn" type="button" data-action="down" data-code="${s.code}" aria-label="Aşağı taşı" ${i === stops.length - 1 ? 'disabled' : ''}>${icon('down')}</button>
                <button class="icon-btn" type="button" data-action="remove" data-code="${s.code}" aria-label="${s.name} favorilerden çıkar">${icon('trash')}</button>
              </div>`
            : html`<a class="fav-link" href="#/durak/${s.code}">
                <span class="fav-title"><span class="row-title">${s.label || s.name}</span><span class="row-sub">${s.label ? `${s.name}, ` : ''}Durak ${s.code}</span></span>
                ${icon('chevron')}
              </a>
              ${i < MAX_LIVE_FAVORITES ? favRows(s.code) : ''}`}
          </li>`)}
        </ul>`);
    }

    function drawLines() {
      const { lines } = store.get().favorites;
      const el = $('[data-lines]', root);
      if (!lines.length) { render(el, ''); return; }
      render(el, html`<div class="section-head"><h2>Favori hatlar</h2></div>
        <ul class="list">${lines.map((l) => html`<li><a class="row fav-line" href="#/hat/${encodeURIComponent(l.code)}" style="--c:${lineColor(l.code)}"><span class="line-swatch" aria-hidden="true"></span>${plate(l.code)}<span class="row-text"><span class="row-title">${l.name}</span><span class="sr-only">, haritada bu renkte</span></span>${icon('chevron')}</a></li>`)}</ul>`);
    }

    function drawRecents() {
      const { recents, favorites } = store.get();
      const list = recents.filter((r) => !favorites.stops.some((f) => f.code === r.code)).slice(0, 5);
      const el = $('[data-recents]', root);
      if (!list.length) { render(el, ''); return; }
      render(el, html`<div class="section-head"><h2>Son bakılan duraklar</h2><button class="btn btn-quiet" type="button" data-action="clear-recents">Temizle</button></div>
        <ul class="list">${list.map((r) => html`<li><a class="row" href="#/durak/${r.code}"><span class="stop-glyph">${icon('pin')}</span><span class="row-text"><span class="row-title">${r.name}</span><span class="row-sub">Durak ${r.code}</span></span>${icon('chevron')}</a></li>`)}</ul>`);
    }

    function drawAlarms() {
      const list = alarmManager.list();
      const el = $('[data-alarms]', root);
      el.hidden = !list.length;
      if (!list.length) return;
      render(el, html`<div class="section-head"><h2>Kurulu alarmlar</h2></div>
        <ul class="list">${list.map((a) => html`<li class="row">
          ${plate(a.lineCode)}
          <span class="row-text"><span class="row-title">${a.thresholdMin} dk kala haber ver</span><span class="row-sub">${a.stopName || `Durak ${a.stopCode}`}${a.lastEta != null ? `, şu an ${countdown(a.lastEta)} uzakta` : ''}</span></span>
          <button class="btn btn-sm" type="button" data-action="cancel-alarm" data-id="${a.id}">İptal</button>
        </li>`)}</ul>`);
    }

    function drawInstall() {
      const el = $('[data-install]', root);
      if (install.isInstalled() || install.isDismissed()) { render(el, ''); return; }
      render(el, html`<div class="install-card">
        <img class="install-icon" src="assets/icons/icon.svg" width="44" height="44" alt="">
        <div class="install-text">
          <h2>EGOWEB'i uygulama olarak yükle</h2>
          <p>Dock'tan ya da ana ekrandan tek dokunuşla açılır, tarayıcı sekmesi aramazsın. Kurulum gerekmez, yer kaplamaz.</p>
          <div class="actions">
            <button class="btn btn-primary" type="button" data-action="install">${icon('plus')} Uygulama olarak yükle</button>
            <button class="btn btn-quiet" type="button" data-action="install-dismiss">Şimdi değil</button>
          </div>
        </div>
      </div>`);
    }

    function drawAll() {
      drawAlarms();
      drawFavorites();
      drawLines();
      drawRecents();
      drawInstall();
    }

    // Frame everything you saved (the favourites layer draws them) plus where you are.
    let framed = false;
    async function drawMap({ force = false } = {}) {
      const { favorites } = store.get();
      const stops = (await Promise.all(favorites.stops.map((s) => getStop(s.code).catch(() => null)))).filter((s) => s?.hasLocation);
      const pts = stops.map((s) => [s.lat, s.lng]);
      if (!pts.length) {
        for (const l of favorites.lines.slice(0, 4)) {
          const d = await getLineDetail(l.code).catch(() => null);
          if (d?.shape?.length) pts.push(...d.shape);
        }
      }
      const me = map.userPosition();
      if (me) pts.push([me.lat, me.lng]);
      if (!alive || (framed && !force)) return;
      if (pts.length) { framed = true; map.fitTo(pts, { maxZoom: 15 }); }
    }

    async function load() {
      const { favorites } = store.get();
      await Promise.all(favorites.stops.slice(0, MAX_LIVE_FAVORITES).map((s) => getStopLive(s.code)
        .then((board) => data.set(s.code, { board }))
        .catch((err) => data.set(s.code, { ...data.get(s.code), error: messageFor(err) }))));
      drawAlarms();
      if (!editing) drawFavorites();
    }

    function tickAll() {
      for (const el of root.querySelectorAll('[data-mini-eta]')) {
        const [code, id] = el.dataset.miniEta.split('|');
        const board = data.get(code)?.board;
        const v = board?.live.find((x) => x.vehicleId === id);
        if (v) el.textContent = countdown(liveEta(v, board.fetchedAt));
      }
    }

    function rename(code) {
      const s = store.get().favorites.stops.find((x) => x.code === code);
      if (!s) return;
      openSheet({
        title: 'Durağa ad ver',
        content: html`<form data-form class="form-grid">
          <div class="field"><label for="fav-label">${s.name} için kısa ad</label>
            <input class="input" id="fav-label" name="label" maxlength="40" value="${s.label}" placeholder="Ör. Ev, İş, Okul" autocomplete="off"></div>
          <div class="actions"><button class="btn btn-primary" type="submit">Kaydet</button></div>
        </form>`,
        onMount(body, close) {
          const input = $('#fav-label', body);
          input.focus();
          input.select();
          $('[data-form]', body).addEventListener('submit', (e) => {
            e.preventDefault();
            store.renameFavoriteStop(code, input.value);
            close();
          });
        },
      });
    }

    const offClicks = delegate(root, {
      'toggle-edit': () => { editing = !editing; drawFavorites(); },
      rename: (el) => rename(el.dataset.code),
      up: (el) => store.moveFavoriteStop(el.dataset.code, -1),
      down: (el) => store.moveFavoriteStop(el.dataset.code, 1),
      remove: (el) => {
        const s = store.get().favorites.stops.find((x) => x.code === el.dataset.code);
        store.toggleFavoriteStop(s);
        toast(`${s.label || s.name} favorilerden çıkarıldı.`, { action: 'Geri al', onAction: () => { store.toggleFavoriteStop(s); } });
      },
      'clear-recents': () => store.clearRecents(),
      install: async () => { await openInstall(); drawInstall(); },
      'install-dismiss': () => { install.dismiss(); toast('Bu öneriyi istersen Ayarlar sayfasından yükleyebilirsin.'); },
      'cancel-alarm': (el) => { alarmManager.remove(el.dataset.id); toast('Alarm iptal edildi.'); },
      refresh: () => poller.now(),
    });

    let alive = true;
    let lastShape = JSON.stringify(store.get().favorites);
    const offStore = store.subscribe(() => {
      drawAll();
      const shape = JSON.stringify(store.get().favorites);
      if (shape !== lastShape) { lastShape = shape; poller.now(); }
    });
    // The first fix usually lands after the favourites: bring it into view once.
    let userFramed = Boolean(map.userPosition());
    const offUser = map.onUserPosition(() => {
      if (userFramed) return;
      userFramed = true;
      drawMap({ force: true });
    });
    const offAlarms = alarmManager.subscribe(drawAlarms);
    const offInstall = install.onInstallChange(drawInstall);

    const poller = createPoller(load, {
      intervalMs: () => Math.max(store.settings().refreshSec, transport.mode() === 'jina' ? 30 : 15) * 1000,
    });
    const stopTick = tick(tickAll);

    drawAll();
    drawMap();
    if (store.get().favorites.stops.length) poller.start();

    return () => {
      alive = false;
      offUser();
      poller.stop();
      stopTick();
      offClicks();
      offStore();
      offAlarms();
      offInstall();
    };
  },
};
