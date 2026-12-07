// Keeps your favourites on the map on every page: favourite stops as star pins,
// favourite lines as faint route lines, and the live buses of those lines.
import { store } from '../store.js';
import { getStop, getLineDetail, getLineVehicles, transport } from '../api/ego.js';
import { routeFromDetail } from '../lib/route-match.js';
import { createPoller } from '../lib/poller.js';
import { navigate, parse } from '../router.js';
import { lineSlot } from './ui.js';
import * as map from './map.js';

// Live positions are fetched for at most this many favourite lines, to stay
// inside the shared connection's per-minute budget.
const MAX_LIVE_LINES = 4;

const details = new Map(); // line code -> normalized line detail
const routes = new Map(); // line code -> route used to snap buses onto the road
const failedAt = new Map();
let fleet = new Map(); // line code -> live vehicles
let run = 0;
let active = false;
let stopsShape = '';
let linesShape = '';
let loadedSkip = null;

const skippedLine = () => {
  const r = parse();
  return r.name === 'line' ? r.params.code : null;
};

const favorites = () => store.get().favorites;

async function lineDetail(code) {
  if (details.has(code)) return details.get(code);
  if (Date.now() - (failedAt.get(code) || 0) < 5 * 60 * 1000) return null;
  try {
    const detail = await getLineDetail(code);
    details.set(code, detail);
    const route = routeFromDetail(detail);
    if (route) routes.set(code, route);
    return detail;
  } catch {
    failedAt.set(code, Date.now());
    return null;
  }
}

async function drawStops() {
  const id = ++run;
  const list = favorites().stops;
  const found = await Promise.all(list.map(async (f) => {
    const s = await getStop(f.code).catch(() => null);
    return s ? { ...s, label: f.label } : null;
  }));
  if (id !== run) return;
  map.showFavoriteStops(found.filter(Boolean), { onClick: (s) => navigate(`#/durak/${s.code}`) });
}

async function drawRoutes() {
  const codes = favorites().lines.map((l) => l.code);
  for (const code of codes) await lineDetail(code);
  const now = favorites().lines.map((l) => l.code);
  map.showFavoriteRoutes(now.filter((c) => details.get(c)?.shape?.length).map((c) => ({
    code: c, slot: lineSlot(c), shape: details.get(c).shape,
  })));
}

function drawVehicles() {
  const codes = new Set(favorites().lines.map((l) => l.code));
  const list = [...fleet.entries()].filter(([c]) => codes.has(c)).flatMap(([, v]) => v);
  map.showFavoriteVehicles(list, { routes });
}

async function loadVehicles() {
  // The line page already polls its own line; don't fetch it twice.
  const skip = skippedLine();
  loadedSkip = skip;
  const codes = favorites().lines.map((l) => l.code).slice(0, MAX_LIVE_LINES);
  const next = new Map();
  for (const code of codes) {
    if (code === skip) continue;
    const detail = await lineDetail(code);
    const last = detail?.stops[detail.stops.length - 1];
    if (!last) continue;
    try {
      next.set(code, await getLineVehicles(code, last.code));
    } catch {
      if (fleet.has(code)) next.set(code, fleet.get(code));
    }
  }
  fleet = next;
  if (active) drawVehicles();
}

const poller = createPoller(loadVehicles, {
  intervalMs: () => Math.max(store.settings().refreshSec, transport.mode() === 'jina' ? 45 : 15) * 1000,
});

function sync() {
  const { stops, lines } = favorites();
  const s = JSON.stringify(stops);
  const l = JSON.stringify(lines.map((x) => x.code));
  if (s !== stopsShape) { stopsShape = s; drawStops(); }
  if (l !== linesShape) {
    linesShape = l;
    drawRoutes();
    drawVehicles();
    if (active && lines.length) poller.now();
  }
  if (active && lines.length) poller.start();
  else poller.stop();
}

export function initFavoritesMap() {
  store.subscribe(sync);
}

// Called on every navigation: the poller only runs while a map is on screen.
export function setFavoritesMapActive(visible) {
  active = visible;
  sync();
  if (!visible) { poller.stop(); return; }
  // Leaving (or opening) a favourite line's page: its buses change hands.
  const skip = skippedLine();
  const codes = favorites().lines.map((l) => l.code);
  if (skip !== loadedSkip && (codes.includes(skip) || codes.includes(loadedSkip))) poller.now();
}
