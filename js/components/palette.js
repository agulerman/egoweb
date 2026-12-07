import { html, render } from '../lib/html.js';
import { fold } from '../lib/text.js';
import { getAllLines, searchStops } from '../api/ego.js';
import { store } from '../store.js';
import { navigate } from '../router.js';
import { icon, plate } from './ui.js';
import { messageFor } from '../api/transport.js';

const dialog = () => document.getElementById('palette');
const input = () => document.getElementById('palette-input');
const results = () => document.getElementById('palette-results');

let lines = null;
let stopResults = [];
let stopState = 'idle';
let stopError = '';
let debounce;
let seq = 0;
let selected = 0;
let items = [];

function highlight(text, query) {
  const q = fold(query);
  if (!q) return html`${text}`;
  const map = [];
  let folded = '';
  [...text].forEach((ch, i) => {
    const f = ch.toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').normalize('NFD')
      .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, ' ');
    for (const c of f) { folded += c; map.push(i); }
  });
  const at = folded.indexOf(q);
  if (at < 0) return html`${text}`;
  const chars = [...text];
  const start = map[at];
  const end = map[at + q.length - 1] + 1;
  return html`${chars.slice(0, start).join('')}<mark>${chars.slice(start, end).join('')}</mark>${chars.slice(end).join('')}`;
}

function matchLines(query) {
  if (!lines) return [];
  const q = fold(query);
  if (!q) return [];
  const scored = [];
  for (const l of lines) {
    const code = fold(l.code);
    const name = fold(l.rawName);
    let score = -1;
    if (code === q) score = 0;
    else if (code.startsWith(q)) score = 1;
    else if (name.startsWith(q)) score = 2;
    else if (name.includes(` ${q}`)) score = 3;
    else if (q.length >= 3 && name.includes(q)) score = 4;
    if (score >= 0) scored.push({ l, score });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.l.code.localeCompare(b.l.code, 'tr', { numeric: true }))
    .slice(0, 8)
    .map((x) => x.l);
}

function buildItems(query) {
  const q = query.trim();
  const out = [];
  if (!q) {
    const { favorites, recents } = store.get();
    favorites.stops.forEach((s) => out.push({ group: 'Favori duraklar', href: `#/durak/${s.code}`, kind: 'stop', title: s.label || s.name, sub: `Durak ${s.code}` }));
    favorites.lines.forEach((l) => out.push({ group: 'Favori hatlar', href: `#/hat/${encodeURIComponent(l.code)}`, kind: 'line', code: l.code, title: l.name }));
    recents.filter((r) => !favorites.stops.some((f) => f.code === r.code))
      .forEach((r) => out.push({ group: 'Son bakılan duraklar', href: `#/durak/${r.code}`, kind: 'stop', title: r.name, sub: `Durak ${r.code}` }));
    return out;
  }
  if (/^\d{3,6}$/.test(q)) {
    out.push({ group: 'Durak kodu', href: `#/durak/${q}`, kind: 'code', title: `${q} numaralı durağa git`, sub: 'Durak tabelasındaki kod' });
  }
  matchLines(q).forEach((l) => out.push({ group: 'Hatlar', href: `#/hat/${encodeURIComponent(l.code)}`, kind: 'line', code: l.code, mode: l.mode, title: l.name, sub: l.label, query: q }));
  stopResults.slice(0, 12).forEach((s) => out.push({ group: 'Duraklar', href: `#/durak/${s.code}`, kind: 'stop', title: s.name, sub: s.address ? `${s.code}, ${s.address}` : s.code, query: q }));
  return out;
}

function draw() {
  const q = input().value;
  items = buildItems(q);
  if (selected >= items.length) selected = Math.max(0, items.length - 1);
  let lastGroup = '';
  const body = items.map((it, i) => {
    const head = it.group !== lastGroup ? html`<div class="palette-group" role="presentation">${it.group}</div>` : '';
    lastGroup = it.group;
    const lead = it.kind === 'line'
      ? plate(it.code, { mode: it.mode })
      : html`<span class="stop-glyph">${icon(it.kind === 'code' ? 'search' : 'pin')}</span>`;
    return html`${head}<a class="palette-item" id="pal-${i}" role="option" href="${it.href}" aria-selected="${i === selected ? 'true' : 'false'}" data-index="${i}">
      ${lead}
      <span class="row-text"><span class="row-title">${it.query ? highlight(it.title, it.query) : it.title}</span>${it.sub ? html`<span class="row-sub">${it.sub}</span>` : ''}</span>
      ${icon('chevron')}
    </a>`;
  });
  const trimmed = q.trim();
  let footer = '';
  if (trimmed.length >= 3 && stopState === 'loading') footer = html`<div class="palette-empty">Duraklar aranıyor…</div>`;
  else if (stopState === 'error') footer = html`<div class="palette-empty">${stopError}</div>`;
  else if (!items.length && trimmed.length >= 3 && stopState === 'done') footer = html`<div class="palette-empty">“${trimmed}” için durak ya da hat bulunamadı. Durak adının bir kısmını ya da durak tabelasındaki kodu yazmayı dene.</div>`;
  else if (!items.length && !trimmed) footer = html`<div class="palette-empty">Durak adı (Kızılay), durak kodu (51008) ya da hat numarası (413) yaz.</div>`;
  else if (!items.length && trimmed.length < 3) footer = html`<div class="palette-empty">Durak aramak için en az 3 harf yaz.</div>`;
  render(results(), html`${body}${footer}`);
  input().setAttribute('aria-activedescendant', items.length ? `pal-${selected}` : '');
}

function onInput() {
  const q = input().value.trim();
  selected = 0;
  stopResults = [];
  stopState = 'idle';
  clearTimeout(debounce);
  if (q.length >= 3 && !/^\d+$/.test(q)) {
    stopState = 'loading';
    const mine = ++seq;
    debounce = setTimeout(async () => {
      try {
        const found = await searchStops(q);
        if (mine !== seq) return;
        stopResults = found;
        stopState = 'done';
      } catch (err) {
        if (mine !== seq) return;
        stopState = 'error';
        stopError = messageFor(err);
      }
      draw();
    }, 350);
  }
  draw();
}

function move(delta) {
  if (!items.length) return;
  selected = (selected + delta + items.length) % items.length;
  draw();
  document.getElementById(`pal-${selected}`)?.scrollIntoView({ block: 'nearest' });
}

function onKey(e) {
  if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const it = items[selected];
    if (it) { closePalette(); navigate(it.href); }
  }
}

export function openPalette(initial = '') {
  const d = dialog();
  if (d.open) return;
  input().value = initial;
  selected = 0;
  stopResults = [];
  stopState = 'idle';
  d.showModal();
  input().focus();
  draw();
  if (!lines) {
    getAllLines().then((l) => { lines = l; if (d.open) draw(); }).catch(() => {});
  }
  if (initial) onInput();
}

export function closePalette() {
  const d = dialog();
  if (d.open) d.close();
}

export function initPalette() {
  input().addEventListener('input', onInput);
  input().addEventListener('keydown', onKey);
  results().addEventListener('click', (e) => {
    if (e.target.closest('.palette-item')) closePalette();
  });
  results().addEventListener('mousemove', (e) => {
    const el = e.target.closest('.palette-item');
    if (el && Number(el.dataset.index) !== selected) {
      selected = Number(el.dataset.index);
      results().querySelectorAll('.palette-item').forEach((n, i) => n.setAttribute('aria-selected', i === selected ? 'true' : 'false'));
    }
  });
  dialog().addEventListener('click', (e) => { if (e.target === dialog()) closePalette(); });
}
