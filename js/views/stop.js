import { html, render, delegate, $ } from '../lib/html.js';
import { getStop, getStopBoard, getLineDetail, getStopTimetable, getLinesAtStop } from '../api/ego.js';
import { messageFor } from '../api/transport.js';
import { store } from '../store.js';
import { setQuery } from '../router.js';
import { createPoller, tick } from '../lib/poller.js';
import { countdownParts, countdown, clock } from '../lib/time.js';
import { icon, skeleton, emptyState, errorState, updatedBar, lineSlot } from '../components/ui.js';
import { liveRow, scheduleRow, liveEta } from '../components/arrivals.js';
import { mountTimetable } from '../components/timetable.js';
import { openSheet, toast, announce } from '../components/overlays.js';
import * as map from '../components/map.js';
import { alarmManager } from '../alarms.js';
import { ensurePermission, canNotify } from '../lib/notify.js';
import { setTitle } from '../title.js';
import { setDrawer, drawerState } from '../components/drawer.js';
import { routeFromDetail } from '../lib/route-match.js';
import { distance } from '../lib/geo.js';

export default {
  title: (r) => `Durak ${r.params.code}`,
  mount(root, r) {
    const code = r.params.code.replace(/\D/g, '') || r.params.code;
    const state = {
      stop: null,
      board: null,
      error: null,
      loading: true,
      expanded: null,
      filter: r.query.hat || null,
      details: new Map(), // line code -> normalized line detail
      routes: new Map(), // line code -> route for snapping buses onto the road
      routeFailedAt: new Map(),
      fitted: false,
      knownLines: [],
    };
    let alive = true;
    let mapRun = 0;

    render(root, html`
      <div class="page-head" data-head></div>
      <div class="board-tools" data-tools></div>
      <section class="section" aria-labelledby="live-h">
        <div class="section-head"><h2 id="live-h">Yaklaşan otobüsler</h2><div data-updated-slot></div></div>
        <div data-live>${skeleton(4)}</div>
      </section>
      <section class="section" data-pending-section hidden aria-labelledby="pending-h">
        <div class="section-head"><h2 id="pending-h">Henüz yola çıkmayanlar</h2></div>
        <div data-pending></div>
      </section>`);

    function drawHead() {
      const s = state.stop;
      const fav = store.isFavoriteStop(code);
      render($('[data-head]', root), html`
        <div class="page-head-top">
          <h1>${s ? s.name : `Durak ${code}`}</h1>
          <button class="icon-btn" type="button" data-action="favorite" aria-pressed="${fav ? 'true' : 'false'}"
                  aria-label="${fav ? 'Favorilerden çıkar' : 'Favorilere ekle'}" title="${fav ? 'Favorilerden çıkar' : 'Favorilere ekle'}">
            <svg class="i ${fav ? 'i-fill' : ''}" aria-hidden="true"><use href="#i-star"/></svg>
          </button>
        </div>
        <p class="page-sub">Durak ${code}${s?.address ? html`<br>${s.address}` : ''}</p>
        <div class="actions">
          <button class="btn btn-sm" type="button" data-action="share">${icon('share')} Paylaş</button>
        </div>`);
    }

    function allLines() {
      const fromBoard = state.board?.lines || [];
      const codes = new Set(fromBoard.map((l) => l.code));
      return [...fromBoard, ...state.knownLines.filter((l) => !codes.has(l.code))]
        .sort((a, b) => a.code.localeCompare(b.code, 'tr', { numeric: true }));
    }

    function drawTools() {
      const lines = allLines();
      render($('[data-tools]', root), html`
        ${lines.length > 1 ? html`<div class="chips" role="group" aria-label="Hatta göre süz">
          <button class="chip" type="button" data-action="filter" data-line="" aria-pressed="${state.filter ? 'false' : 'true'}">Tümü</button>
          ${lines.map((l) => html`<button class="chip" type="button" data-action="filter" data-line="${l.code}" aria-pressed="${state.filter === l.code ? 'true' : 'false'}">${l.code}</button>`)}
        </div>` : ''}`);
      render($('[data-updated-slot]', root), updatedBar(state.board?.fetchedAt, { loading: state.loading, intervalSec: store.settings().refreshSec }));
    }

    const filtered = (list) => (state.filter ? list.filter((v) => v.lineCode === state.filter) : list);

    function drawBoard() {
      const liveEl = $('[data-live]', root);
      const pendingSection = $('[data-pending-section]', root);
      if (state.error && !state.board) {
        render(liveEl, errorState(state.error));
        pendingSection.hidden = true;
        return;
      }
      if (!state.board) return;
      const now = Date.now();
      const live = filtered(state.board.live);
      const pending = filtered(state.board.scheduled).filter((s) => !s.hasLiveBus || s.status !== 'next');
      const staleNote = state.error
        ? html`<p class="note note-warn" role="status">${icon('warn')}<span>${state.error} Son alınan bilgiler gösteriliyor.</span></p>`
        : '';
      if (!live.length) {
        const none = !state.board.live.length && !state.board.scheduled.length;
        render(liveEl, html`${staleNote}${emptyState(none
          ? { title: state.stop ? 'Bu duraktan şu an otobüs görünmüyor' : `${code} numaralı durak bulunamadı`, body: state.stop ? 'Gece saatlerinde ya da hat seferleri bittiğinde liste boş kalır. Hat tarifelerine bakabilirsin.' : 'Durak kodunu kontrol et ya da durağı adıyla ara.', action: state.stop ? '' : html`<button class="btn" type="button" data-global="open-search">${icon('search')} Durak ara</button>` }
          : { title: state.filter ? `${state.filter} hattında yaklaşan otobüs yok` : 'Yolda otobüs yok', body: 'Aşağıda ilk duraktan sonraki kalkış saatleri var.' })}`);
      } else {
        render(liveEl, html`${staleNote}<ul class="arrivals">${live.map((v) => liveRow(v, { fetchedAt: state.board.fetchedAt, now, expanded: state.expanded === v.vehicleId, stopCode: code }))}</ul>`);
      }
      pendingSection.hidden = !pending.length;
      render($('[data-pending]', root), html`${pending.map(scheduleRow)}`);
    }

    function tickEtas() {
      if (!state.board) return;
      const now = Date.now();
      for (const li of root.querySelectorAll('[data-vehicle]')) {
        const v = state.board.live.find((x) => x.vehicleId === li.dataset.vehicle);
        if (!v) continue;
        const eta = liveEta(v, state.board.fetchedAt, now);
        const p = countdownParts(eta);
        const el = li.querySelector('[data-eta]');
        if (!el) continue;
        el.classList.toggle('eta-now', eta !== null && eta < 45);
        const value = el.querySelector('.eta-value');
        if (value && value.textContent !== p.value) value.textContent = p.value;
        const unit = el.querySelector('.eta-unit');
        if (unit) unit.hidden = !p.unit;
      }
      const t = root.querySelector('[data-updated-text]');
      if (t && state.board.fetchedAt) t.textContent = `Güncellendi ${clock(state.board.fetchedAt)}`;
    }

    async function lineDetail(lineCode) {
      if (state.details.has(lineCode)) return state.details.get(lineCode);
      const detail = await getLineDetail(lineCode);
      state.details.set(lineCode, detail);
      const route = routeFromDetail(detail);
      if (route) state.routes.set(lineCode, route);
      return detail;
    }

    // Fetch the route of every line that has a live bus here, one at a time in the
    // background, so its buses can be snapped onto the road. Cached for 12 h.
    let routesBusy = false;
    async function ensureRoutes() {
      if (routesBusy || !state.board) return;
      routesBusy = true;
      try {
        const wanted = [...new Set(state.board.live.map((v) => v.lineCode))]
          .filter((c) => c && !state.details.has(c) && Date.now() - (state.routeFailedAt.get(c) || 0) > 5 * 60000);
        for (const c of wanted) {
          if (!alive) return;
          try {
            await lineDetail(c);
          } catch {
            state.routeFailedAt.set(c, Date.now());
            continue;
          }
          if (alive) drawVehicles();
        }
      } finally {
        routesBusy = false;
      }
    }

    function drawVehicles() {
      const live = filtered(state.board?.live || []);
      map.showVehicles(live, { routes: state.routes, onClick: (id) => expand(id, { scroll: true, open: true }) });
      return live;
    }

    async function drawMap({ fit = false } = {}) {
      if (!alive) return;
      const run = ++mapRun;
      if (state.stop) map.showFocusStop(state.stop);
      const live = drawVehicles();
      ensureRoutes();
      const filter = state.filter;
      if (filter) {
        let shape = null;
        try { shape = (await lineDetail(filter)).shape; } catch {}
        // A newer drawMap (filter change, next poll, navigation) owns the map now.
        if (!alive || run !== mapRun) return;
        drawVehicles();
        map.showRoute(shape || [], lineSlot(filter));
        if (fit && shape?.length) map.fitTo(shape, { maxZoom: 15 });
      } else {
        map.showRoute([]);
      }
      if (!state.fitted && state.stop?.hasLocation && state.board) {
        state.fitted = true;
        // Keep the stop in the middle: mirror the nearest buses around it so the
        // frame grows evenly instead of shoving the stop into a corner.
        const { lat, lng } = state.stop;
        const near = live.filter((v) => Number.isFinite(v.lat) && distance({ lat, lng }, v) < 2500)
          .slice(0, 3).map((v) => [v.lat, v.lng]);
        const mirrored = near.map(([a, b]) => [2 * lat - a, 2 * lng - b]);
        map.fitTo([[lat, lng], ...near, ...mirrored], { maxZoom: 15 });
      }
    }

    async function load() {
      state.loading = true;
      drawTools();
      try {
        const board = await getStopBoard(code);
        if (!alive) return;
        state.board = board;
        state.error = null;
        alarmManager.feed(code, board);
        const first = filtered(board.live)[0];
        if (first) announce(`${first.lineCode} hattı ${countdown(liveEta(first, board.fetchedAt))} sonra durakta.`);
      } catch (err) {
        if (!alive) return;
        state.error = messageFor(err);
      } finally {
        if (alive) {
          state.loading = false;
          drawTools();
          drawBoard();
          drawMap();
        }
      }
    }

    async function loadStop() {
      try {
        const found = await getStop(code);
        if (!alive) return;
        state.stop = found;
        if (state.stop) {
          store.addRecent(state.stop);
          setTitle(state.stop.name);
        }
      } catch {}
      if (!alive) return;
      drawHead();
      drawBoard();
      drawMap();
      try {
        const known = await getLinesAtStop(code);
        if (!alive) return;
        state.knownLines = known.map((l) => ({ code: l.code, name: l.name }));
        drawTools();
      } catch {}
    }

    function expand(id, { scroll = false, open = false } = {}) {
      state.expanded = open || state.expanded !== id ? id : null;
      drawBoard();
      // Opening a bus brings it into view on the map, so you don't have to hunt for it.
      if (state.expanded === id && !scroll) {
        if (!map.highlightVehicle(id) && state.stop?.hasLocation) map.focusOn(state.stop.lat, state.stop.lng, 15.5);
      }
      const li = root.querySelector(`[data-vehicle="${CSS.escape(id)}"]`);
      if (scroll && li) {
        if (drawerState() === 'peek') setDrawer('half');
        setTimeout(() => li.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 320);
      }
      li?.querySelector('.arrival-main')?.focus({ preventScroll: true });
    }

    function openAlarm(lineCode, vehicleId) {
      const v = state.board?.live.find((x) => x.vehicleId === vehicleId);
      const eta = v ? liveEta(v, state.board.fetchedAt) : null;
      const options = [2, 5, 10, 15].filter((m) => eta === null || m * 60 < eta);
      openSheet({
        title: `${lineCode} için varış alarmı`,
        content: html`
          <p>Otobüs ${state.stop?.name || `${code} numaralı durağa`} yaklaşınca bildirim ve ses ile haber verilir.${eta !== null ? ` Şu an ${countdown(eta)} uzakta.` : ''}</p>
          ${options.length ? html`<div class="field"><span class="field-label">Ne zaman haber verilsin?</span>
            <div class="actions" role="group">${options.map((m) => html`<button class="btn" type="button" data-min="${m}">${m} dk kala</button>`)}</div></div>`
          : html`<p class="note">Otobüs çok yakın, alarm kurmaya gerek yok.</p>`}
          <p class="field-hint">Alarm bu sayfa açıkken çalışır. Bilgisayarın uykuya geçerse ya da sekmeyi kapatırsan çalışmaz.${canNotify() ? '' : ' Tarayıcın bildirimleri desteklemiyor; sesli uyarı ve ekran mesajı kullanılacak.'}</p>`,
        onMount(body, close) {
          body.addEventListener('click', async (e) => {
            const b = e.target.closest('[data-min]');
            if (!b) return;
            await ensurePermission();
            alarmManager.add({ stopCode: code, stopName: state.stop?.name, lineCode, vehicleId, thresholdMin: Number(b.dataset.min) });
            close();
            toast(`Alarm kuruldu: ${lineCode}, ${b.dataset.min} dk kala.`);
          });
        },
      });
    }

    function openStopTimes(lineCode) {
      openSheet({
        title: `${lineCode} hattının bu duraktan geçiş saatleri`,
        content: html`<div data-tt>${skeleton(3)}</div>`,
        onMount(body) {
          const el = $('[data-tt]', body);
          getStopTimetable(lineCode, code)
            .then((tt) => mountTimetable(el, tt))
            .catch((err) => render(el, html`<p class="note note-warn">${messageFor(err)}</p>`));
        },
      });
    }

    async function share() {
      const url = location.href;
      const title = state.stop ? `${state.stop.name} (${code})` : `Durak ${code}`;
      if (navigator.share) {
        try { await navigator.share({ title, url }); return; } catch {}
      }
      try {
        await navigator.clipboard.writeText(url);
        toast('Bağlantı kopyalandı.');
      } catch {
        toast(url, { duration: 8000 });
      }
    }

    const offClicks = delegate(root, {
      favorite: () => {
        const on = store.toggleFavoriteStop({ code, name: state.stop?.name || `Durak ${code}` });
        drawHead();
        toast(on ? 'Favorilere eklendi.' : 'Favorilerden çıkarıldı.');
      },
      share,
      refresh: () => poller.now(),
      retry: () => poller.now(),
      filter: (el) => {
        state.filter = el.dataset.line || null;
        state.expanded = null;
        setQuery({ hat: state.filter });
        drawTools();
        drawBoard();
        drawMap({ fit: true });
      },
      'toggle-vehicle': (el) => expand(el.dataset.id),
      'show-vehicle': (el) => {
        map.revealMap();
        if (!map.highlightVehicle(el.dataset.id)) toast('Bu otobüsün konumu henüz yok.');
      },
      alarm: (el) => openAlarm(el.dataset.line, el.dataset.id),
      'stop-times': (el) => openStopTimes(el.dataset.line),
    });

    const poller = createPoller(load, { intervalMs: () => store.settings().refreshSec * 1000 });
    const stopTick = tick(tickEtas);

    drawHead();
    drawTools();
    loadStop();
    poller.start();

    return () => {
      alive = false;
      poller.stop();
      stopTick();
      offClicks();
    };
  },
};
