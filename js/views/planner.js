import { html, render, delegate, $ } from '../lib/html.js';
import { planTrip, searchStops, transport } from '../api/ego.js';
import { messageFor } from '../api/transport.js';
import { PLAN_GROUPS } from '../api/normalize.js';
import { currentPosition, formatDistance } from '../lib/geo.js';
import { clock, countdown } from '../lib/time.js';
import { setQuery } from '../router.js';
import { icon, plate, skeleton, emptyState, errorState, lineColor, lineSlot } from '../components/ui.js';
import * as map from '../components/map.js';
import { setDrawer } from '../components/drawer.js';
import { store } from '../store.js';

function encodePlace(p) {
  return p ? `${p.lat.toFixed(5)},${p.lng.toFixed(5)},${p.name}` : null;
}
function decodePlace(s) {
  if (!s) return null;
  const [lat, lng, ...rest] = s.split(',');
  const p = { lat: Number(lat), lng: Number(lng), name: rest.join(',') || 'Seçilen nokta' };
  return Number.isFinite(p.lat) && Number.isFinite(p.lng) ? p : null;
}

const duration = (sec) => countdown(sec);

function legIcon(leg) {
  if (leg.type === 'walk') return html`<span class="leg-walk" aria-label="Yürü">${icon('walk')}</span>`;
  return plate(leg.lineCode, { mode: leg.mode });
}

export default {
  title: () => 'Rota planla',
  mount(root, r) {
    const places = { from: decodePlace(r.query.from), to: decodePlace(r.query.to) };
    const search = { from: { q: '', results: [], state: 'idle' }, to: { q: '', results: [], state: 'idle' } };
    let plan = null;
    let error = null;
    let loading = false;
    let group = 'fastest';
    let open = 0;
    const timers = {};

    const supported = () => transport.supportsPost();

    render(root, html`
      <div class="page-head"><h1>Rota planla</h1><p class="page-sub">Otobüs, metro ve yürüyüşle nereye nasıl gidileceğini bul.</p></div>
      <div data-setup></div>
      <form class="planner-form" data-form autocomplete="off">
        <div class="place-field" data-field="from"></div>
        <button class="icon-btn swap-btn" type="button" data-action="swap" aria-label="Nereden ve nereye yer değiştir">${icon('swap')}</button>
        <div class="place-field" data-field="to"></div>
        <button class="btn btn-primary plan-btn" type="submit">${icon('route')} Rota bul</button>
      </form>
      <div data-results></div>`);

    function drawSetup() {
      render($('[data-setup]', root), supported() ? '' : html`<div class="note note-warn setup-note">
        ${icon('info')}
        <div>
          <p><strong>Rota planlama için kendi bağlantı sunucun gerekiyor.</strong></p>
          <p>EGO'nun rota servisi, ortak bağlantının (r.jina.ai) iletemediği bir istek türü kullanıyor. Ücretsiz bir Cloudflare Worker ile 5 dakikada kurabilirsin; adımlar Ayarlar sayfasında.</p>
          <p><a href="#/ayarlar">Ayarlar sayfasına git</a></p>
        </div>
      </div>`);
    }

    function drawField(key) {
      const el = $(`[data-field="${key}"]`, root);
      const label = key === 'from' ? 'Nereden' : 'Nereye';
      const p = places[key];
      const s = search[key];
      if (p) {
        render(el, html`<span class="field-label">${label}</span>
          <div class="place-chosen">
            <span class="point-badge" data-kind="${key}">${key === 'from' ? 'A' : 'B'}</span>
            <span class="place-name">${p.name}</span>
            <button class="icon-btn" type="button" data-action="clear" data-key="${key}" aria-label="${label} seçimini temizle">${icon('close')}</button>
          </div>`);
        return;
      }
      render(el, html`<label class="field-label" for="place-${key}">${label}</label>
        <div class="place-input">
          <input class="input" id="place-${key}" data-key="${key}" type="search" placeholder="Durak adı yaz" value="${s.q}"
                 role="combobox" aria-expanded="${s.results.length ? 'true' : 'false'}" aria-controls="place-${key}-list" aria-autocomplete="list">
          <div class="place-buttons">
            ${key === 'from' ? html`<button class="btn btn-sm" type="button" data-action="here" data-key="${key}">${icon('locate')} Konumum</button>` : ''}
            <button class="btn btn-sm" type="button" data-action="pick" data-key="${key}">${icon('map')} Haritadan</button>
          </div>
          ${s.state === 'loading' ? html`<p class="field-hint">Aranıyor…</p>` : ''}
          ${s.state === 'error' ? html`<p class="field-hint">${s.error}</p>` : ''}
          ${s.state === 'done' && !s.results.length ? html`<p class="field-hint">Durak bulunamadı.</p>` : ''}
          ${s.results.length ? html`<ul class="place-results" id="place-${key}-list" role="listbox">${s.results.slice(0, 6).map((st, i) => html`<li role="option" aria-selected="false">
            <button type="button" class="row" data-action="choose" data-key="${key}" data-i="${i}">
              <span class="stop-glyph">${icon('pin')}</span><span class="row-text"><span class="row-title">${st.name}</span><span class="row-sub">${st.code}${st.address ? `, ${st.address}` : ''}</span></span>
            </button></li>`)}</ul>` : ''}
        </div>`);
    }

    function drawMapPlan() {
      const pts = ['from', 'to'].filter((k) => places[k]).map((k) => ({ ...places[k], kind: k, label: k === 'from' ? 'A' : 'B', title: places[k].name }));
      map.showPoints(pts);
      const it = plan?.ok ? currentList()[open] : null;
      if (!it) {
        map.showSegments([]);
        if (pts.length) map.fitTo(pts.map((p) => [p.lat, p.lng]), { maxZoom: 15 });
        return;
      }
      const segments = [];
      const ll = (c) => (c ? [c.lat, c.lng] : null);
      let cursor = ll(places.from);
      let i = 0;
      while (i < it.legs.length) {
        const leg = it.legs[i];
        if (leg.type === 'walk') {
          const a = ll(leg.from) || cursor;
          const b = ll(leg.to);
          if (a && b) segments.push({ points: [a, b], color: '#5B676D', dashed: true });
          if (b) cursor = b;
          i++;
          continue;
        }
        let j = i;
        while (j < it.legs.length && it.legs[j].type === 'transit') j++;
        const end = j < it.legs.length ? ll(it.legs[j].from) : ll(places.to);
        if (cursor && end) segments.push({ points: [cursor, end], color: lineSlot(leg.lineCode) });
        if (end) cursor = end;
        i = j;
      }
      map.showSegments(segments);
      map.fitTo([...pts.map((p) => [p.lat, p.lng]), ...segments.flatMap((s) => s.points)], { maxZoom: 15 });
    }

    function currentList() {
      if (!plan?.ok) return [];
      return plan.groups[group]?.length ? plan.groups[group] : plan.itineraries;
    }

    function legDetail(leg) {
      if (leg.type === 'walk') {
        return html`<li class="leg leg-is-walk">${legIcon(leg)}<div class="leg-body"><span class="row-title">${formatDistance(leg.meters)} yürü</span><span class="row-sub">${duration(leg.seconds)}</span></div></li>`;
      }
      return html`<li class="leg" style="--c:${lineColor(leg.lineCode)}">${legIcon(leg)}<div class="leg-body">
        <span class="row-title">${leg.lineName}</span>
        ${leg.sameStationTransfer ? html`<span class="row-sub">Aynı istasyonda aktarma</span>` : ''}
        <span class="leg-stop">${leg.boardTime ? html`<span class="tabular">${clock(leg.boardTime)}</span>` : ''}
          <span>${leg.board ? html`<a href="#/durak/${leg.board.code}">${leg.board.name}</a>` : ''} durağından bin</span></span>
        <span class="leg-stop">${leg.alightTime ? html`<span class="tabular">${clock(leg.alightTime)}</span>` : ''}
          <span>${leg.alight ? leg.alight.name : ''} durağında in${leg.stopCount ? html` <span class="muted">(${leg.stopCount} durak)</span>` : ''}</span></span>
        ${leg.liveUnreliable ? html`<span class="row-sub">Saatler tarifeye göre tahmin.</span>` : ''}
      </div></li>`;
    }

    function drawResults() {
      const el = $('[data-results]', root);
      if (loading) { render(el, html`<div class="section">${skeleton(3)}</div>`); return; }
      if (error) { render(el, html`<div class="section">${errorState(error, { retryAction: 'plan' })}</div>`); return; }
      if (!plan) { render(el, ''); return; }
      if (!plan.ok) {
        render(el, html`<div class="section">${emptyState({ title: 'Uygun bir rota bulunamadı', body: 'Bu saatte bu iki nokta arasında sefer olmayabilir. Başka bir durak seçmeyi ya da daha sonra tekrar denemeyi dene.' })}</div>`);
        return;
      }
      if (plan.walkOnly) {
        const w = plan.main.legs[0];
        render(el, html`<div class="section">${emptyState({ title: 'Yürümek en iyisi', body: `İki nokta arası ${formatDistance(plan.main.walkMeters || w?.meters)}, yaklaşık ${duration(plan.main.durationSec)} yürüyüş.` })}</div>`);
        return;
      }
      const tags = Object.keys(PLAN_GROUPS).filter((t) => plan.groups[t]?.length);
      const list = currentList();
      render(el, html`<section class="section" aria-label="Rota seçenekleri">
        ${tags.length > 1 ? html`<div class="chips" role="group" aria-label="Sırala">${tags.map((t) => html`<button class="chip" type="button" data-action="group" data-g="${t}" aria-pressed="${t === group ? 'true' : 'false'}">${PLAN_GROUPS[t]}</button>`)}</div>` : ''}
        ${plan.main.notice ? html`<p class="field-hint plan-notice">${plan.main.notice}</p>` : ''}
        <ol class="itineraries">${list.map((it, i) => html`<li class="itinerary ${i === open ? 'is-open' : ''}">
          <button class="itinerary-head" type="button" data-action="open" data-i="${i}" aria-expanded="${i === open ? 'true' : 'false'}">
            <span class="it-duration">${duration(it.durationSec)}</span>
            <span class="it-legs">${it.legs.filter((l) => l.type === 'transit' || l.seconds > 120).map((l, j, arr) => html`${legIcon(l)}${j < arr.length - 1 ? html`<span class="it-sep" aria-hidden="true">›</span>` : ''}`)}</span>
            <span class="it-meta">${it.arrival ? `${clock(it.arrival)} varış` : ''}${it.transfers ? `, ${it.transfers} aktarma` : ', aktarmasız'}${it.walkMeters ? `, ${formatDistance(it.walkMeters)} yürüyüş` : ''}</span>
          </button>
          ${i === open ? html`<ol class="legs">${it.legs.map(legDetail)}</ol>` : ''}
        </li>`)}</ol>
      </section>`);
    }

    async function runPlan() {
      if (!places.from || !places.to) {
        error = null;
        plan = null;
        drawResults();
        const missing = !places.from ? 'from' : 'to';
        $(`#place-${missing}`, root)?.focus();
        return;
      }
      if (!supported()) { drawSetup(); $('[data-setup]', root).scrollIntoView({ block: 'nearest' }); return; }
      loading = true;
      error = null;
      plan = null;
      open = 0;
      drawResults();
      try {
        plan = await planTrip(places.from, places.to);
        group = plan.groups?.fastest?.length ? 'fastest' : Object.keys(plan.groups || {})[0] || 'fastest';
      } catch (err) {
        error = messageFor(err);
      }
      loading = false;
      drawResults();
      drawMapPlan();
    }

    function setPlace(key, p) {
      places[key] = p;
      search[key] = { q: '', results: [], state: 'idle' };
      setQuery({ from: encodePlace(places.from), to: encodePlace(places.to) });
      plan = null;
      drawField(key);
      drawResults();
      drawMapPlan();
      if (places.from && places.to) runPlan();
      else $(`#place-${key === 'from' ? 'to' : 'from'}`, root)?.focus();
    }

    root.addEventListener('input', (e) => {
      const key = e.target.dataset.key;
      if (!key || !e.target.matches('input[type="search"]')) return;
      const q = e.target.value;
      search[key].q = q;
      clearTimeout(timers[key]);
      if (q.trim().length < 3) { search[key].results = []; search[key].state = 'idle'; return; }
      timers[key] = setTimeout(async () => {
        search[key].state = 'loading';
        try {
          search[key].results = (await searchStops(q)).filter((s) => s.hasLocation);
          search[key].state = 'done';
        } catch (err) {
          search[key].state = 'error';
          search[key].error = messageFor(err);
        }
        drawField(key);
        const input = $(`#place-${key}`, root);
        input?.focus();
        input?.setSelectionRange(q.length, q.length);
      }, 400);
    });

    $('[data-form]', root).addEventListener('submit', (e) => { e.preventDefault(); runPlan(); });

    const off = delegate(root, {
      swap: () => {
        [places.from, places.to] = [places.to, places.from];
        setQuery({ from: encodePlace(places.from), to: encodePlace(places.to) });
        drawField('from');
        drawField('to');
        drawMapPlan();
        if (places.from && places.to) runPlan();
      },
      clear: (el) => { places[el.dataset.key] = null; plan = null; setQuery({ [el.dataset.key]: null }); drawField(el.dataset.key); drawResults(); drawMapPlan(); $(`#place-${el.dataset.key}`, root)?.focus(); },
      choose: (el) => {
        const st = search[el.dataset.key].results[Number(el.dataset.i)];
        setPlace(el.dataset.key, { lat: st.lat, lng: st.lng, name: st.name });
      },
      here: async (el) => {
        el.disabled = true;
        try {
          const pos = await currentPosition();
          map.showUser(pos);
          setPlace(el.dataset.key, { lat: pos.lat, lng: pos.lng, name: 'Konumum' });
        } catch (err) {
          search[el.dataset.key].state = 'error';
          search[el.dataset.key].error = err.message;
          drawField(el.dataset.key);
        }
      },
      pick: async (el) => {
        const key = el.dataset.key;
        const p = await map.pickPoint({
          confirm: key === 'from' ? 'Başlangıç burası' : 'Varış burası',
          start: places[key] || (key === 'from' ? map.userPosition() : places.from) || map.userPosition(),
        });
        if (!p) return;
        setDrawer('half');
        setPlace(key, { ...p, name: 'Haritada seçilen nokta' });
      },
      group: (el) => { group = el.dataset.g; open = 0; drawResults(); drawMapPlan(); },
      open: (el) => { open = Number(el.dataset.i); drawResults(); drawMapPlan(); },
      plan: runPlan,
    });

    const offStore = store.subscribe(drawSetup);
    drawSetup();
    drawField('from');
    drawField('to');
    drawMapPlan();
    if (places.from && places.to && supported()) runPlan();

    return () => { off(); offStore(); map.cancelPick(); Object.values(timers).forEach(clearTimeout); };
  },
};
