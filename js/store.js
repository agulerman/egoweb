const KEY = 'egoweb:v1';

export const DEFAULT_SETTINGS = Object.freeze({
  proxyMode: 'jina',
  customProxy: '',
  refreshSec: 20,
  theme: 'system',
  sound: true,
});

function defaults() {
  return {
    version: 1,
    favorites: { stops: [], lines: [] },
    recents: [],
    settings: { ...DEFAULT_SETTINGS },
  };
}

function load() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!parsed || parsed.version !== 1) return defaults();
    const base = defaults();
    // Only keys this version knows survive a load: data saved by features that
    // no longer exist is dropped (and the cleaned state is written back below).
    return {
      version: 1,
      favorites: { ...base.favorites, ...parsed.favorites },
      recents: Array.isArray(parsed.recents) ? parsed.recents : base.recents,
      settings: { ...base.settings, ...parsed.settings },
    };
  } catch {
    return defaults();
  }
}

const SLOTS = 5;
// Give every favourite line a colour slot, the lowest one still free.
function withSlots(lines) {
  const used = new Set(lines.filter((l) => Number.isInteger(l.slot)).map((l) => l.slot));
  return lines.map((l) => {
    if (Number.isInteger(l.slot)) return l;
    let slot = 0;
    while (used.has(slot) && slot < SLOTS - 1) slot++;
    if (used.has(slot)) slot = used.size % SLOTS;
    used.add(slot);
    return { ...l, slot };
  });
}

let state = load();
state = { ...state, favorites: { ...state.favorites, lines: withSlots(state.favorites.lines) } };
const listeners = new Set();

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
  }
}

// Write back the cleaned state (dropped keys, new colour slots). Storage can be
// blocked entirely (some private modes): then there is nothing to clean.
try { if (localStorage.getItem(KEY)) persist(); } catch {}

function commit(next) {
  state = next;
  persist();
  for (const fn of listeners) fn(state);
}

export const store = {
  get: () => state,
  settings: () => state.settings,
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  updateSettings(patch) {
    commit({ ...state, settings: { ...state.settings, ...patch } });
  },

  isFavoriteStop: (code) => state.favorites.stops.some((s) => s.code === String(code)),
  toggleFavoriteStop(stop) {
    const code = String(stop.code);
    const stops = state.favorites.stops.some((s) => s.code === code)
      ? state.favorites.stops.filter((s) => s.code !== code)
      : [...state.favorites.stops, { code, name: stop.name, label: '' }];
    commit({ ...state, favorites: { ...state.favorites, stops } });
    return stops.some((s) => s.code === code);
  },
  renameFavoriteStop(code, label) {
    const stops = state.favorites.stops.map((s) => (s.code === code ? { ...s, label: label.trim().slice(0, 40) } : s));
    commit({ ...state, favorites: { ...state.favorites, stops } });
  },
  moveFavoriteStop(code, delta) {
    const stops = [...state.favorites.stops];
    const i = stops.findIndex((s) => s.code === code);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= stops.length) return;
    [stops[i], stops[j]] = [stops[j], stops[i]];
    commit({ ...state, favorites: { ...state.favorites, stops } });
  },
  reorderFavoriteStops(codes) {
    const byCode = new Map(state.favorites.stops.map((s) => [s.code, s]));
    const stops = codes.map((c) => byCode.get(c)).filter(Boolean);
    commit({ ...state, favorites: { ...state.favorites, stops } });
  },

  isFavoriteLine: (code) => state.favorites.lines.some((l) => l.code === String(code)),
  toggleFavoriteLine(line) {
    const code = String(line.code);
    const lines = state.favorites.lines.some((l) => l.code === code)
      ? state.favorites.lines.filter((l) => l.code !== code)
      : [...state.favorites.lines, { code, name: line.name }];
    commit({ ...state, favorites: { ...state.favorites, lines: withSlots(lines) } });
    return lines.some((l) => l.code === code);
  },

  addRecent(stop) {
    const code = String(stop.code);
    const recents = [{ code, name: stop.name }, ...state.recents.filter((r) => r.code !== code)].slice(0, 8);
    commit({ ...state, recents });
  },
  clearRecents() {
    commit({ ...state, recents: [] });
  },

  exportData() {
    const { favorites, settings } = state;
    return { app: 'egoweb', version: 1, exportedAt: new Date().toISOString(), favorites, settings };
  },
  importData(data) {
    if (!data || data.app !== 'egoweb' || !data.favorites) throw new Error('Bu dosya bir EGOWEB yedeği değil.');
    const clean = (arr, fields) => (Array.isArray(arr) ? arr : [])
      .filter((x) => x && x.code)
      .map((x) => Object.fromEntries(fields.map((f) => [f, String(x[f] ?? '')])));
    commit({
      ...state,
      favorites: {
        stops: clean(data.favorites.stops, ['code', 'name', 'label']),
        lines: withSlots(clean(data.favorites.lines, ['code', 'name'])),
      },
      settings: { ...state.settings, ...(data.settings || {}) },
    });
  },
  reset() {
    commit(defaults());
  },
};
