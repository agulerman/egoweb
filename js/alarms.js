import { getStopLive } from './api/ego.js';
import { store } from './store.js';
import { liveEta } from './components/arrivals.js';
import { notify, chime } from './lib/notify.js';
import { toast } from './components/overlays.js';
import { countdown } from './lib/time.js';

const KEY = 'egoweb:alarms';
const listeners = new Set();
const feeds = new Map();
let alarms = load();
let timer = null;
let baseTitle = document.title;

function load() {
  try { return JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch { return []; }
}
function save() {
  try { sessionStorage.setItem(KEY, JSON.stringify(alarms)); } catch {}
  for (const fn of listeners) fn(alarms);
  updateTitle();
  schedule();
}

const interval = () => store.settings().refreshSec * 1000;

function pickVehicle(alarm, board) {
  const live = board.live.filter((v) => v.lineCode === alarm.lineCode);
  if (alarm.vehicleId) {
    const exact = live.find((v) => v.vehicleId === alarm.vehicleId);
    if (exact) return exact;
  }
  return live[0] || null;
}

function updateTitle() {
  const soonest = alarms
    .filter((a) => a.lastEta !== undefined && a.lastEta !== null)
    .sort((a, b) => a.lastEta - b.lastEta)[0];
  document.title = soonest ? `${soonest.lineCode}: ${countdown(soonest.lastEta)} | ${baseTitle}` : baseTitle;
}

function fire(alarm, eta) {
  const when = eta < 45 ? 'durağa geliyor' : `${countdown(eta)} sonra durakta`;
  const title = `${alarm.lineCode} ${when}`;
  const body = `${alarm.stopName || alarm.stopCode} durağı`;
  notify(title, body);
  if (store.settings().sound) chime();
  toast(`${title}. ${body}.`, { duration: 10000 });
}

let checking = false;
async function check() {
  if (!alarms.length || checking) return;
  checking = true;
  try {
    await checkAll();
  } finally {
    checking = false;
  }
}

async function checkAll() {
  const byStop = new Map();
  for (const a of alarms) (byStop.get(a.stopCode) || byStop.set(a.stopCode, []).get(a.stopCode)).push(a);
  const now = Date.now();
  const fired = new Set();
  for (const [stopCode, list] of byStop) {
    let entry = feeds.get(stopCode);
    if (!entry || now - entry.at > interval() * 1.5) {
      try {
        const lineCode = list.length === 1 ? list[0].lineCode : undefined;
        const board = await getStopLive(stopCode, lineCode);
        entry = { board, at: Date.now() };
      } catch {
        continue;
      }
    }
    for (const a of list) {
      const v = pickVehicle(a, entry.board);
      const eta = v ? liveEta(v, entry.board.fetchedAt) : null;
      a.lastEta = eta;
      if (v && a.vehicleId && v.vehicleId !== a.vehicleId) a.vehicleId = v.vehicleId;
      if (eta !== null && eta <= a.thresholdMin * 60) {
        fire(a, eta);
        fired.add(a.id);
      }
    }
  }
  alarms = alarms.filter((a) => !fired.has(a.id));
  save();
}

function schedule() {
  clearTimeout(timer);
  if (!alarms.length) return;
  timer = setTimeout(async () => { await check(); }, interval());
}

export const alarmManager = {
  list: () => alarms,
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  has: (stopCode, lineCode) => alarms.some((a) => a.stopCode === stopCode && a.lineCode === lineCode),
  add({ stopCode, stopName, lineCode, vehicleId, thresholdMin }) {
    alarms = [
      ...alarms.filter((a) => !(a.stopCode === stopCode && a.lineCode === lineCode)),
      { id: `${stopCode}-${lineCode}-${Date.now()}`, stopCode, stopName, lineCode, vehicleId: vehicleId || null, thresholdMin, createdAt: Date.now() },
    ];
    save();
    check();
  },
  remove(id) {
    alarms = alarms.filter((a) => a.id !== id);
    save();
  },
  feed(stopCode, board) {
    feeds.set(stopCode, { board, at: Date.now() });
    if (alarms.some((a) => a.stopCode === stopCode)) check();
  },
  setBaseTitle(title) {
    baseTitle = title;
    updateTitle();
  },
  start() {
    if (alarms.length) check();
  },
};
