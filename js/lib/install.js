const DISMISS_KEY = 'egoweb:install-dismissed';
const listeners = new Set();
let deferred = null;

const emit = () => listeners.forEach((fn) => fn());

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e;
  emit();
});

window.addEventListener('appinstalled', () => {
  deferred = null;
  emit();
});

export function isInstalled() {
  return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

export function isDismissed() {
  try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
}

export function dismiss() {
  try { localStorage.setItem(DISMISS_KEY, '1'); } catch {}
  emit();
}

export const canPrompt = () => Boolean(deferred);

export async function prompt() {
  if (!deferred) return 'unavailable';
  const event = deferred;
  deferred = null;
  event.prompt();
  const { outcome } = await event.userChoice;
  emit();
  return outcome;
}

export function platform() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const safari = /Safari/.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR/.test(ua);
  const firefox = /Firefox|FxiOS/.test(ua);
  if (ios) return 'ios';
  if (safari) return 'mac-safari';
  if (firefox) return 'firefox';
  return 'chromium';
}

export function onInstallChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
