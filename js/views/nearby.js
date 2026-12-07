import { html, render, delegate, $ } from '../lib/html.js';
import { getNearbyStops } from '../api/ego.js';
import { messageFor } from '../api/transport.js';
import { currentPosition, formatDistance } from '../lib/geo.js';
import { navigate, setQuery } from '../router.js';
import { icon, skeleton, emptyState, errorState } from '../components/ui.js';
import * as map from '../components/map.js';
import { setDrawer } from '../components/drawer.js';

const RADII = [250, 500, 1000];

export default {
  title: () => 'Yakınımdaki duraklar',
  mount(root, r) {
    let radius = RADII.includes(Number(r.query.r)) ? Number(r.query.r) : 500;
    let origin = null;
    let stops = null;
    let error = null;
    let loading = false;

    if (r.query.lat && r.query.lng) {
      origin = { lat: Number(r.query.lat), lng: Number(r.query.lng), source: 'map' };
    }

    render(root, html`
      <div class="page-head">
        <h1>Yakınımdaki duraklar</h1>
        <p class="page-sub">Konumunu kullan ya da haritada bir nokta seç.</p>
      </div>
      <div class="nearby-actions">
        <button class="btn btn-primary" type="button" data-action="locate">${icon('locate')}<span>Konumumu kullan</span></button>
        <button class="btn" type="button" data-action="pick">${icon('pin')}<span>Haritadan seç</span></button>
      </div>
      <div class="nearby-radius">
        <span class="field-label" id="radius-label">Arama yarıçapı</span>
        <div class="segmented" role="group" aria-labelledby="radius-label" data-radius></div>
      </div>
      <div data-list></div>`);

    function drawRadius() {
      render($('[data-radius]', root), html`${RADII.map((m) => html`<button type="button" data-action="radius" data-r="${m}" aria-pressed="${m === radius ? 'true' : 'false'}">${formatDistance(m)}</button>`)}`);
    }

    function drawList() {
      const el = $('[data-list]', root);
      if (loading) { render(el, skeleton(5)); return; }
      if (error) { render(el, errorState(error)); return; }
      if (!origin) {
        render(el, emptyState({ title: 'Konum seçilmedi', body: 'Konum izni verirsen çevrendeki durakları ve geçen hatları mesafeye göre listeleriz. Konumun yalnızca EGO\'ya durak sorgusu için gönderilir, saklanmaz.' }));
        return;
      }
      if (!stops?.length) {
        render(el, emptyState({
          title: `${formatDistance(radius)} içinde durak yok`,
          body: 'Yarıçapı büyütmeyi ya da haritadan başka bir nokta seçmeyi dene.',
          action: radius < 1000 ? html`<button class="btn" type="button" data-action="radius" data-r="${RADII[RADII.indexOf(radius) + 1]}">${formatDistance(RADII[RADII.indexOf(radius) + 1])} içinde ara</button>` : '',
        }));
        return;
      }
      render(el, html`
        <div class="list-head">
          <p class="list-count muted" role="status">${stops.length} durak${origin.source === 'map' ? ', haritada seçilen noktaya göre' : ''}</p>
        </div>
        <ul class="list">${stops.map((s) => html`<li><a class="row" href="#/durak/${s.code}">
          <span class="stop-glyph">${icon('pin')}</span>
          <span class="row-text">
            <span class="row-title">${s.name}</span>
            <span class="row-sub">Durak ${s.code}${s.address ? `, ${s.address}` : ''}</span>
            ${s.lines.length ? html`<span class="line-tags">${s.lines.slice(0, 8).map((l) => html`<span class="line-tag">${l}</span>`)}${s.lines.length > 8 ? html`<span class="line-tag">+${s.lines.length - 8}</span>` : ''}</span>` : ''}
          </span>
          <span class="row-aside">${formatDistance(s.distance)}</span>
        </a></li>`)}</ul>`);
    }

    async function search() {
      if (!origin) return;
      loading = true;
      error = null;
      drawList();
      try {
        stops = await getNearbyStops(origin, radius);
      } catch (err) {
        error = messageFor(err);
      }
      loading = false;
      drawList();
      if (origin.source === 'gps') {
        map.showUser(origin);
        map.showPoints([]);
      } else {
        map.showPoints([{ lat: origin.lat, lng: origin.lng, kind: 'pick', label: '', title: 'Seçilen nokta' }]);
      }
      map.showStops(stops || [], { onClick: (s) => navigate(`#/durak/${s.code}`) });
      const pts = (stops || []).filter((s) => s.hasLocation).map((s) => [s.lat, s.lng]);
      map.fitTo([[origin.lat, origin.lng], ...pts], { maxZoom: 17 });
    }

    async function locate(btn) {
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      const label = btn.querySelector('span');
      label.textContent = 'Konum alınıyor…';
      try {
        const pos = map.userPosition(60 * 1000) || await currentPosition();
        origin = { ...pos, source: 'gps' };
        setQuery({ lat: null, lng: null });
        await search();
      } catch (err) {
        error = err.message;
        drawList();
      } finally {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
        label.textContent = 'Konumumu kullan';
      }
    }

    const off = delegate(root, {
      locate,
      pick: async () => {
        const p = await map.pickPoint({
          confirm: 'Burada ara',
          start: origin || map.userPosition(),
        });
        if (!p) return;
        setDrawer('half'); // show the results the pick produced
        origin = { ...p, source: 'map' };
        setQuery({ lat: p.lat.toFixed(5), lng: p.lng.toFixed(5) });
        search();
      },
      radius: (el) => {
        radius = Number(el.dataset.r);
        setQuery({ r: radius });
        drawRadius();
        search();
      },
      retry: search,
    });

    drawRadius();
    drawList();
    if (origin) search();
    else if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'geolocation' })
        .then((p) => { if (p.state === 'granted' && !origin) locate($('[data-action="locate"]', root)); })
        .catch(() => {});
    }

    return () => { off(); map.cancelPick(); };
  },
};
