import { html, render, delegate, $ } from '../lib/html.js';
import { getAllLines } from '../api/ego.js';
import { messageFor } from '../api/transport.js';
import { fold } from '../lib/text.js';
import { setQuery } from '../router.js';
import { icon, plate, skeleton, errorState, emptyState } from '../components/ui.js';

const TYPES = [
  { key: '', label: 'Tümü', test: () => true },
  { key: 'ego', label: 'EGO otobüsü', test: (l) => l.mode === 'bus' && l.operator === 'EGO' },
  { key: 'oho', label: 'Özel halk otobüsü', test: (l) => l.mode === 'bus' && l.operator === 'ÖHO' },
  { key: 'ota', label: 'ÖTA', test: (l) => l.mode === 'bus' && l.operator === 'ÖTA' },
  { key: 'rail', label: 'Raylı sistem', test: (l) => l.mode !== 'bus' },
];

const PAGE = 120;

export default {
  title: () => 'Hatlar',
  mount(root, r) {
    let lines = null;
    let error = null;
    let query = r.query.q || '';
    let type = TYPES.some((t) => t.key === r.query.tur) ? r.query.tur : '';
    let limit = PAGE;

    render(root, html`
      <div class="page-head"><h1>Hatlar</h1><p class="page-sub">Otobüs, metro, Ankaray ve banliyö hatları.</p></div>
      <div class="list-tools">
        <div class="field">
          <label class="sr-only" for="line-filter">Hat ara</label>
          <input class="input" id="line-filter" type="search" placeholder="Hat numarası ya da güzergâh (ör. 413, Kızılay)" value="${query}" autocomplete="off">
        </div>
        <div class="chips" role="group" aria-label="Hat türü" data-types></div>
      </div>
      <div data-list>${skeleton(8)}</div>`);

    function drawTypes() {
      render($('[data-types]', root), html`${TYPES.map((t) => html`<button class="chip" type="button" data-action="type" data-type="${t.key}" aria-pressed="${t.key === type ? 'true' : 'false'}">${t.label}</button>`)}`);
    }

    function filtered() {
      const q = fold(query);
      const t = TYPES.find((x) => x.key === type);
      return lines.filter((l) => t.test(l) && (!q || fold(l.code).startsWith(q) || fold(l.rawName).includes(q)));
    }

    function drawList() {
      const el = $('[data-list]', root);
      if (error) { render(el, errorState(error)); return; }
      if (!lines) return;
      const list = filtered();
      if (!list.length) {
        render(el, emptyState({ title: 'Eşleşen hat yok', body: 'Hat numarasını ya da güzergâhtaki bir yerin adını yazmayı dene.' }));
        return;
      }
      render(el, html`<p class="list-count muted" role="status">${list.length} hat</p>
        <ul class="list">${list.slice(0, limit).map((l) => html`<li><a class="row" href="#/hat/${encodeURIComponent(l.code)}">
          ${plate(l.code, { mode: l.mode })}
          <span class="row-text"><span class="row-title">${l.name}</span><span class="row-sub">${l.label}${l.durationMin ? `, ${l.durationMin} dk` : ''}</span></span>
          ${icon('chevron')}
        </a></li>`)}</ul>
        ${list.length > limit ? html`<button class="btn more-btn" type="button" data-action="more">${list.length - limit} hat daha göster</button>` : ''}`);
    }

    async function load() {
      try {
        lines = (await getAllLines()).sort((a, b) => a.code.localeCompare(b.code, 'tr', { numeric: true }));
        error = null;
      } catch (err) {
        error = messageFor(err);
      }
      drawList();
    }

    const input = $('#line-filter', root);
    let debounce;
    input.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        query = input.value;
        limit = PAGE;
        setQuery({ q: query });
        drawList();
      }, 120);
    });

    const off = delegate(root, {
      type: (el) => { type = el.dataset.type; limit = PAGE; setQuery({ tur: type }); drawTypes(); drawList(); },
      more: () => { limit += PAGE; drawList(); },
      retry: load,
    });

    drawTypes();
    load();
    return () => { off(); clearTimeout(debounce); };
  },
};
