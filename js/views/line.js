import { html, render, delegate, $ } from '../lib/html.js';
import { getLineDetail, getLineVehicles, transport } from '../api/ego.js';
import { messageFor } from '../api/transport.js';
import { store } from '../store.js';
import { navigate } from '../router.js';
import { createPoller } from '../lib/poller.js';
import { clock } from '../lib/time.js';
import { icon, plate, skeleton, errorState, lineColor, lineSlot, signalAge } from '../components/ui.js';
import { mountTimetable } from '../components/timetable.js';
import { toast } from '../components/overlays.js';
import * as map from '../components/map.js';
import { setTitle } from '../title.js';
import { routeFromDetail } from '../lib/route-match.js';

const TABS = { duraklar: 'Duraklar', tarife: 'Tarife' };

export default {
  title: (r) => `Hat ${r.params.code}`,
  mount(root, r) {
    const code = r.params.code;
    let tab = TABS[r.params.tab] ? r.params.tab : 'duraklar';
    let detail = null;
    let vehicles = [];
    let vehiclesAt = null;
    let error = null;
    let alive = true;
    let routes = new Map();

    render(root, html`<div data-head></div><div data-body>${skeleton(6)}</div>`);

    function drawHead() {
      const l = detail?.line;
      const fav = store.isFavoriteLine(code);
      render($('[data-head]', root), html`<div class="page-head">
        <a class="back-link" href="#/hatlar">${icon('back')}Hatlar</a>
        <div class="page-head-top line-title">
          ${plate(code, { size: 'm', mode: l?.mode })}
          <h1>${l ? l.name : `Hat ${code}`}</h1>
          <button class="icon-btn" type="button" data-action="favorite" aria-pressed="${fav ? 'true' : 'false'}" aria-label="${fav ? 'Favorilerden çıkar' : 'Favorilere ekle'}" title="${fav ? 'Favorilerden çıkar' : 'Favorilere ekle'}">
            <svg class="i ${fav ? 'i-fill' : ''}" aria-hidden="true"><use href="#i-star"/></svg>
          </button>
        </div>
        ${l ? html`<p class="page-sub">${l.label}${l.durationMin ? html`<br>Sefer süresi ${l.durationMin} dk` : ''}${l.lengthKm ? `, ${l.lengthKm} km` : ''}${detail.stops.length ? `, ${detail.stops.length} durak` : ''}</p>` : ''}
        ${l?.note ? html`<p class="note">${icon('info')}<span>${l.note}</span></p>` : ''}
        ${detail ? liveSummary() : ''}
        <div class="segmented tabs" role="tablist" aria-label="Hat bilgisi">
          ${Object.entries(TABS).map(([k, label]) => html`<button type="button" role="tab" data-action="tab" data-tab="${k}" aria-selected="${k === tab ? 'true' : 'false'}" aria-controls="line-panel">${label}</button>`)}
        </div>
      </div>`);
    }

    function liveSummary() {
      if (!vehiclesAt) return html`<p class="line-live muted" data-live-summary>Yoldaki otobüsler yükleniyor…</p>`;
      if (!vehicles.length) return html`<p class="line-live muted" data-live-summary>Şu an bu hatta yolda otobüs görünmüyor.</p>`;
      return html`<p class="line-live" data-live-summary><span class="live-dot" aria-hidden="true"></span> Şu an yolda ${vehicles.length} otobüs <span class="muted">(${clock(vehiclesAt)})</span></p>`;
    }

    function stopsPanel() {
      const busesAt = new Map();
      for (const v of vehicles) {
        if (v.stopIndex === null) continue;
        (busesAt.get(v.stopIndex) || busesAt.set(v.stopIndex, []).get(v.stopIndex)).push(v);
      }
      return html`<ol class="route-stops" style="--c:${lineColor(code)}">
        ${detail.stops.map((s, i) => {
          const here = busesAt.get(s.order ?? i + 1) || [];
          return html`<li class="route-stop ${here.length ? 'has-bus' : ''}">
            <a href="#/durak/${s.code}?hat=${encodeURIComponent(code)}">
              <span class="route-dot" aria-hidden="true"></span>
              <span class="row-text"><span class="row-title">${s.name}</span><span class="row-sub">${s.code}${s.address ? `, ${s.address}` : ''}</span></span>
            </a>
            ${here.map((v) => {
              const sig = signalAge(v.lastSignal);
              return html`<button class="route-bus" type="button" data-action="show-bus" data-id="${v.vehicleId}" title="Haritada göster">${icon('bus')}<span>${v.plate || v.vehicleId}${v.speed !== null ? `, ${Math.round(v.speed)} km/sa` : ''}${sig?.stale ? `, ${sig.text.toLocaleLowerCase('tr-TR')}` : ''}</span>${icon('map', { cls: 'route-bus-go' })}</button>`;
            })}
          </li>`;
        })}
      </ol>`;
    }

    function drawBody() {
      const body = $('[data-body]', root);
      if (error && !detail) { render(body, errorState(error)); return; }
      if (!detail) return;
      if (tab === 'tarife') {
        render(body, html`<div id="line-panel" role="tabpanel">
          <p class="field-hint tt-hint">İlk duraktan (${detail.stops[0]?.name || 'başlangıç'}) kalkış saatleri. Bir duraktan geçiş saatleri için durak sayfasında otobüse dokun.</p>
          <div data-tt></div></div>`);
        mountTimetable($('[data-tt]', body), detail.timetable);
      } else {
        render(body, html`<div id="line-panel" role="tabpanel">${detail.stops.length ? stopsPanel() : html`<p class="muted">Bu hattın durak listesi yok.</p>`}</div>`);
      }
    }

    function drawMap(fit) {
      if (!detail) return;
      map.showRoute(detail.shape, lineSlot(code));
      map.showStops(detail.stops, { color: lineSlot(code), onClick: (s) => navigate(`#/durak/${s.code}?hat=${encodeURIComponent(code)}`) });
      map.showVehicles(vehicles, { routes });
      if (fit) map.fitTo(detail.shape.length ? detail.shape : detail.stops.filter((s) => s.hasLocation).map((s) => [s.lat, s.lng]), { maxZoom: 15, padding: 30 });
    }

    async function loadVehicles() {
      const last = detail?.stops[detail.stops.length - 1];
      if (!last) return;
      try {
        const next = await getLineVehicles(code, last.code);
        if (!alive) return;
        vehicles = next;
        vehiclesAt = new Date();
      } catch {
        if (!alive) return;
      }
      const summary = root.querySelector('[data-live-summary]');
      if (summary) summary.outerHTML = String(liveSummary());
      if (tab === 'duraklar') drawBody();
      map.showVehicles(vehicles, { routes });
    }

    const poller = createPoller(loadVehicles, {
      intervalMs: () => Math.max(store.settings().refreshSec, transport.mode() === 'jina' ? 15 : 10) * 1000,
    });

    async function load() {
      try {
        const next = await getLineDetail(code);
        if (!alive) return;
        detail = next;
        const route = routeFromDetail(detail);
        routes = route ? new Map([[code, route]]) : new Map();
        error = null;
        setTitle(`${code} ${detail.line.name}`);
        drawHead();
        drawBody();
        drawMap(true);
        poller.start();
      } catch (err) {
        if (!alive) return;
        error = messageFor(err);
        drawBody();
      }
    }

    const offClicks = delegate(root, {
      favorite: () => {
        const on = store.toggleFavoriteLine({ code, name: detail?.line.name || `Hat ${code}` });
        drawHead();
        // starring gives the line its own colour: repaint the route and stop list
        drawBody();
        drawMap(false);
        toast(on ? 'Hat favorilere eklendi.' : 'Hat favorilerden çıkarıldı.');
      },
      'show-bus': (el) => {
        map.revealMap();
        if (!map.highlightVehicle(el.dataset.id)) toast('Bu otobüsün konumu henüz yok.');
      },
      tab: (el) => navigate(`#/hat/${encodeURIComponent(code)}/${el.dataset.tab}`, { replace: true }),
      retry: load,
    });

    drawHead();
    load();

    return {
      cleanup() { alive = false; poller.stop(); offClicks(); },
      update(next) {
        tab = TABS[next.params.tab] ? next.params.tab : 'duraklar';
        drawHead();
        drawBody();
        root.querySelector(`[data-tab="${tab}"]`)?.focus();
      },
    };
  },
};
