import { html, render } from '../lib/html.js';
import { icon } from './ui.js';

export function toast(message, { type = 'info', action, onAction, duration = 4500 } = {}) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.dataset.type = type;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  render(el, html`<span>${message}</span>${action ? html`<button type="button">${action}</button>` : ''}`);
  const close = () => el.remove();
  if (action) {
    el.querySelector('button').addEventListener('click', () => { onAction?.(); close(); });
  }
  host.append(el);
  while (host.children.length > 3) host.firstElementChild.remove();
  setTimeout(close, duration);
}

let sheetCleanup = null;

export function openSheet({ title, content, onMount }) {
  const dialog = document.getElementById('sheet');
  closeSheet();
  render(dialog, html`
    <div class="sheet-head">
      <h2 id="sheet-title">${title}</h2>
      <button class="icon-btn" type="button" data-sheet-close aria-label="Kapat">${icon('close')}</button>
    </div>
    <div class="sheet-body">${content}</div>`);
  dialog.setAttribute('aria-labelledby', 'sheet-title');
  const close = () => closeSheet();
  dialog.querySelector('[data-sheet-close]').addEventListener('click', close);
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); }, { once: true });
  dialog.showModal();
  const cleanup = onMount?.(dialog.querySelector('.sheet-body'), close);
  sheetCleanup = typeof cleanup === 'function' ? cleanup : null;
  return close;
}

export function closeSheet() {
  const dialog = document.getElementById('sheet');
  if (sheetCleanup) { sheetCleanup(); sheetCleanup = null; }
  if (dialog?.open) dialog.close();
}

let lastAnnounce = 0;
export function announce(text, { force = false } = {}) {
  const now = Date.now();
  if (!force && now - lastAnnounce < 20000) return;
  lastAnnounce = now;
  const el = document.getElementById('sr-live');
  if (el) { el.textContent = ''; requestAnimationFrame(() => { el.textContent = text; }); }
}
