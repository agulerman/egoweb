import { html, raw } from '../lib/html.js';
import { clock, ago } from '../lib/time.js';
import { store } from '../store.js';

export function icon(name, { label, cls = '' } = {}) {
  if (label) {
    return html`<svg class="i ${cls}" role="img" aria-label="${label}"><title>${label}</title><use href="#i-${name}"/></svg>`;
  }
  return html`<svg class="i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

export function plate(code, { size = 's', mode = 'bus', label } = {}) {
  const aria = label ?? `Hat ${code}`;
  return html`<span class="plate" data-size="${size}" data-mode="${mode}" role="img" aria-label="${aria}">${code}</span>`;
}

export function skeleton(rows = 4) {
  return html`<div class="skeleton" aria-busy="true" aria-label="Yükleniyor">
    ${Array.from({ length: rows }, () => html`<div class="skeleton-row">
      <div class="skeleton-block tall"></div>
      <div style="display:grid;gap:6px"><div class="skeleton-block" style="width:80%"></div><div class="skeleton-block" style="width:45%"></div></div>
      <div class="skeleton-block tall"></div>
    </div>`)}
  </div>`;
}

export function emptyState({ title, body, action }) {
  return html`<div class="empty">
    <h3>${title}</h3>
    ${body ? html`<p>${body}</p>` : ''}
    ${action || ''}
  </div>`;
}

export function errorState(message, { retryAction = 'retry' } = {}) {
  return html`<div class="empty error-box" role="alert">
    <h3>Bilgiler alınamadı</h3>
    <p>${message}</p>
    <button class="btn" type="button" data-action="${retryAction}">${icon('refresh')} Tekrar dene</button>
  </div>`;
}

export function backLink(href = '#/', label = 'Geri') {
  return html`<a class="back-link" href="${href}" data-action="back">${icon('back')}${label}</a>`;
}

export function updatedBar(fetchedAt, { loading = false, intervalSec } = {}) {
  const text = fetchedAt ? `Güncellendi ${clock(fetchedAt)}` : 'Yükleniyor';
  return html`<div class="updated" data-updated>
    <span class="live-dot" aria-hidden="true"></span>
    <span><span data-updated-text>${text}</span>${intervalSec ? html`<span class="sr-only">, her ${intervalSec} saniyede yenilenir</span>` : ''}</span>
    <button class="icon-btn ${loading ? 'spin' : ''}" type="button" data-action="refresh" aria-label="Şimdi yenile">${icon('refresh')}</button>
  </div>`;
}

export function signalAge(date, now = Date.now()) {
  if (!date) return null;
  const ageSec = (now - date.getTime()) / 1000;
  return { text: `Konum ${ago(date, now)}`, stale: ageSec > 120, veryStale: ageSec > 300, ageSec };
}

// Line colours, by theme. Same values as --line-0..4 in tokens.css (the map's
// WebGL layers can't read CSS variables). Keep the two in step.
export const LINE_PALETTE = {
  light: ['#D9621C', '#00909E', '#1F5FD6', '#C2407E', '#5A8C0A'],
  dark: ['#E8781E', '#00A9B5', '#3B82F0', '#D94F9A', '#5DAA14'],
};

// A favourite line keeps the slot it was given when it was starred, so two
// favourites never share a colour and removing one never repaints the others.
// Other lines get a slot from their number.
export function lineSlot(code) {
  const fav = store.get().favorites.lines.find((l) => l.code === String(code));
  if (fav && Number.isInteger(fav.slot)) return fav.slot % LINE_PALETTE.light.length;
  let h = 0;
  for (const ch of String(code)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % LINE_PALETTE.light.length;
}

// For page styles (follows the theme by itself).
export function lineColor(code) {
  return `var(--line-${lineSlot(code)})`;
}

export { raw };
