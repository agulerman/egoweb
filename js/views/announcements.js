import { html, render, delegate, $ } from '../lib/html.js';
import { getAnnouncements, getAnnouncementText } from '../api/ego.js';
import { messageFor } from '../api/transport.js';
import { mentionedLines } from '../api/normalize.js';
import { store } from '../store.js';
import { icon, skeleton, errorState, emptyState, plate } from '../components/ui.js';
import { setTitle } from '../title.js';

const cache = new Map();

export const list = {
  title: () => 'Duyurular',
  mount(root) {
    let items = null;
    let error = null;
    let onlyMine = false;

    render(root, html`
      <div class="page-head"><h1>Duyurular</h1><p class="page-sub">EGO'nun güzergâh değişiklikleri ve haberleri.</p></div>
      <div data-tools></div>
      <div data-list>${skeleton(6)}</div>`);

    const favCodes = () => new Set(store.get().favorites.lines.map((l) => l.code));

    function draw() {
      const favs = favCodes();
      render($('[data-tools]', root), favs.size ? html`<div class="chips" role="group" aria-label="Süz">
        <button class="chip" type="button" data-action="mine" data-v="0" aria-pressed="${onlyMine ? 'false' : 'true'}">Tümü</button>
        <button class="chip" type="button" data-action="mine" data-v="1" aria-pressed="${onlyMine ? 'true' : 'false'}">Favori hatlarım</button>
      </div>` : '');
      const el = $('[data-list]', root);
      if (error) { render(el, errorState(error)); return; }
      if (!items) return;
      const enriched = items.map((it) => ({ ...it, mine: mentionedLines(it.title).filter((c) => favs.has(c)) }));
      const shown = onlyMine ? enriched.filter((it) => it.mine.length) : enriched;
      if (!shown.length) {
        render(el, emptyState({ title: onlyMine ? 'Favori hatlarınla ilgili duyuru yok' : 'Duyuru yok', body: onlyMine ? 'Favori hatlarını etkileyen bir değişiklik olursa burada görünür.' : '' }));
        return;
      }
      render(el, html`<ul class="list news-list">${shown.map((it) => html`<li><a class="row ${it.mine.length ? 'is-mine' : ''}" href="#/duyuru/${encodeURIComponent(it.id)}">
        <span class="news-date tabular">${it.date}</span>
        <span class="row-text"><span class="row-title news-title">${it.title}</span>
          ${it.mine.length ? html`<span class="line-tags">${it.mine.map((c) => plate(c))}<span class="status status-warn">Favori hattın</span></span>` : ''}
        </span>
        ${icon('chevron')}
      </a></li>`)}</ul>`);
    }

    async function load() {
      try {
        items = await getAnnouncements();
        items.forEach((it) => cache.set(it.id, it));
        error = null;
      } catch (err) {
        error = messageFor(err);
      }
      draw();
    }

    const off = delegate(root, {
      mine: (el) => { onlyMine = el.dataset.v === '1'; draw(); },
      retry: load,
    });
    load();
    return off;
  },
};

function renderText(md) {
  const clean = md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  return clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => {
    const parts = p.split(/(\*\*[^*]+\*\*|_[^_]+_)/g).map((seg) => {
      if (/^\*\*[^*]+\*\*$/.test(seg)) return html`<strong>${seg.slice(2, -2)}</strong>`;
      if (/^_[^_]+_$/.test(seg)) return html`<em>${seg.slice(1, -1)}</em>`;
      return html`${seg}`;
    });
    return html`<p>${parts}</p>`;
  });
}

function htmlToText(source) {
  const doc = new DOMParser().parseFromString(source, 'text/html');
  const body = doc.querySelector('.icerik') || doc.body;
  const blocks = [...body.querySelectorAll('p, li, h1, h2, h3, h4, td')]
    .filter((el) => !el.querySelector('p, li'))
    .map((el) => el.textContent.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return (blocks.length ? blocks : [body.textContent.replace(/\s+/g, ' ').trim()]).join('\n\n');
}

export const detail = {
  title: () => 'Duyuru',
  mount(root, r) {
    const id = r.params.id;
    const meta = cache.get(id);
    render(root, html`<div class="page-head">
        <a class="back-link" href="#/duyurular">${icon('back')}Duyurular</a>
        ${meta ? html`<h1 class="news-h1">${meta.title}</h1><p class="page-sub">${meta.kind} ${meta.date}</p>` : ''}
      </div>
      <article class="prose" data-body>${skeleton(3)}</article>`);
    if (meta) setTitle(meta.title);

    async function load() {
      const el = $('[data-body]', root);
      try {
        let text = await getAnnouncementText(id);
        if (/<(html|body|div|p)[\s>]/i.test(text)) text = htmlToText(text);
        if (meta) {
          const lines = text.split('\n');
          while (lines.length && (lines[0].trim() === '' || lines[0].trim() === meta.rawTitle || /^_?(HABER|DUYURU)/i.test(lines[0].trim()))) lines.shift();
          text = lines.join('\n');
        }
        render(el, text.trim() ? renderText(text) : html`<p class="muted">Bu duyurunun metni yok.</p>`);
      } catch (err) {
        render(el, errorState(messageFor(err)));
      }
    }
    const off = delegate(root, { retry: load });
    load();
    return off;
  },
};
