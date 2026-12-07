const DESKTOP = '(min-width: 1024px)';
const PEEK_VISIBLE = 132;

let column;
let grip;
let state = 'half';
let offset = 0;
let mapVisible = true;
let suppressClick = false;
const listeners = new Set();

const isMobile = () => !matchMedia(DESKTOP).matches;
const enabled = () => isMobile() && mapVisible;

function available() {
  const header = document.querySelector('.topbar')?.offsetHeight || 60;
  const tabbar = document.querySelector('.tabbar')?.offsetHeight || 64;
  return Math.max(200, innerHeight - header - tabbar);
}

function snaps() {
  const avail = available();
  return { full: 0, half: Math.round(avail * 0.5), peek: Math.max(0, avail - PEEK_VISIBLE) };
}

function nearestState(off) {
  const s = snaps();
  return Object.entries(s).sort((a, b) => Math.abs(a[1] - off) - Math.abs(b[1] - off))[0][0];
}

function apply(off, animate) {
  offset = off;
  column.classList.toggle('drawer-anim', animate);
  column.style.setProperty('--drawer-off', `${off}px`);
  // Map controls ride on top of the sheet instead of hiding underneath it.
  const root = document.documentElement;
  root.classList.toggle('drawer-anim', animate);
  root.style.setProperty('--drawer-cover', `${enabled() ? Math.max(0, available() - Math.max(0, off)) : 0}px`);
  column.dataset.drawer = enabled() ? nearestState(off) : 'full';
  grip?.setAttribute('aria-label', column.dataset.drawer === 'full' ? 'Paneli küçült, haritayı büyüt' : 'Paneli büyüt');
}

export function setDrawer(name, { animate = true } = {}) {
  if (!column) return;
  state = name;
  apply(enabled() ? snaps()[name] : 0, animate);
  listeners.forEach((fn) => fn(state));
}

export function drawerState() {
  return enabled() ? state : 'full';
}

export function drawerCover() {
  if (!column || !enabled()) return 0;
  return Math.max(0, available() - offset);
}

export function onDrawerChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setDrawerMapVisible(visible) {
  mapVisible = visible;
  if (!column) return;
  if (!visible) apply(0, false);
  else setDrawer(state === 'full' ? 'half' : state, { animate: false });
}

function pickSnap(off, velocity) {
  const s = snaps();
  const ordered = [s.full, s.half, s.peek];
  if (Math.abs(velocity) > 0.45) {
    const candidates = velocity > 0 ? ordered.filter((v) => v > off + 4) : ordered.filter((v) => v < off - 4).reverse();
    if (candidates.length) return nearestState(candidates[0]);
  }
  return nearestState(off);
}

function bindGestures() {
  let d = null;

  column.addEventListener('touchstart', (e) => {
    if (!enabled() || e.touches.length > 1) { d = null; return; }
    const t = e.touches[0];
    d = { x0: t.clientX, y0: t.clientY, off0: offset, active: false, grip: Boolean(e.target.closest('.drawer-grip')), samples: [] };
  }, { passive: true });

  column.addEventListener('touchmove', (e) => {
    if (!d) return;
    const t = e.touches[0];
    const dx = t.clientX - d.x0;
    const dy = t.clientY - d.y0;
    if (!d.active) {
      if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
      if (Math.abs(dx) > Math.abs(dy)) { d = null; return; }
      const max = snaps().peek;
      const up = dy < 0;
      const take = d.grip || (up && offset > 0) || (!up && column.scrollTop <= 0 && offset < max);
      if (!take) { d = null; return; }
      d.active = true;
      d.y0 = t.clientY;
      d.off0 = offset;
      column.classList.add('drawer-dragging');
    }
    e.preventDefault();
    const max = snaps().peek;
    const raw = d.off0 + (t.clientY - d.y0);
    const off = raw < 0 ? raw * 0.25 : raw > max ? max + (raw - max) * 0.25 : raw;
    apply(Math.max(-24, Math.min(max + 24, off)), false);
    d.samples.push({ y: t.clientY, t: e.timeStamp });
    if (d.samples.length > 6) d.samples.shift();
  }, { passive: false });

  const end = () => {
    if (!d?.active) { d = null; return; }
    column.classList.remove('drawer-dragging');
    const a = d.samples[0];
    const b = d.samples[d.samples.length - 1];
    const velocity = a && b && b.t > a.t ? (b.y - a.y) / (b.t - a.t) : 0;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 350);
    d = null;
    setDrawer(pickSnap(offset, velocity));
  };
  column.addEventListener('touchend', end);
  column.addEventListener('touchcancel', end);
}

export function initDrawer() {
  column = document.querySelector('.column');
  grip = document.querySelector('.drawer-grip');
  if (!column) return;
  grip?.addEventListener('click', () => {
    if (suppressClick || !enabled()) return;
    setDrawer(state === 'full' ? 'half' : state === 'half' ? 'full' : 'half');
  });
  bindGestures();
  addEventListener('resize', () => apply(enabled() ? snaps()[state] : 0, false));
  apply(enabled() ? snaps()[state] : 0, false);
}
