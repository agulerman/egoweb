import { fixMojibake, num, titleCase } from '../lib/text.js';
import { parseEgoDateTime, hmToMinutes } from '../lib/time.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const isDash = (v) => str(v) === '' || str(v) === '-';

export const rows = (data, key = 'table') => (data && Array.isArray(data[key]) ? data[key] : []);

export function normalizeStop(r) {
  const lat = num(r.lat);
  const lng = num(r.lng);
  const address = str(r.konum) && str(r.konum) !== '-' ? str(r.konum) : '';
  const lines = str(r.hatlar)
    ? str(r.hatlar).split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  return {
    code: str(r.kod),
    rawName: str(r.ad),
    name: titleCase(str(r.ad)),
    address,
    lat, lng,
    hasLocation: lat !== null && lng !== null && lat !== 0,
    distance: num(r.msf),
    order: num(r.sira),
    lines,
  };
}

const MODE = {
  'OTOBÜS': { mode: 'bus', label: 'Otobüs' },
  METRO: { mode: 'metro', label: 'Metro' },
  ANKARAY: { mode: 'ankaray', label: 'Ankaray' },
  'BANLİYO': { mode: 'rail', label: 'Banliyö' },
  'BANLİYÖ': { mode: 'rail', label: 'Banliyö' },
  'TELEFERİK': { mode: 'cable', label: 'Teleferik' },
};

const OPERATOR_LABEL = {
  EGO: 'EGO otobüsü',
  'ÖHO': 'Özel halk otobüsü',
  'ÖTA': 'Özel toplu taşıma aracı',
};

export function parseLineType(tur) {
  const [op = '', mode = ''] = str(tur).split(',').map((s) => s.trim());
  const m = MODE[mode] || MODE[op] || { mode: 'bus', label: 'Otobüs' };
  return {
    operator: op,
    mode: m.mode,
    label: m.mode === 'bus' ? (OPERATOR_LABEL[op] || 'Otobüs') : m.label,
  };
}

export function normalizeLine(r) {
  const type = parseLineType(r.tur);
  const note = str(r.aciklama);
  return {
    code: str(r.kod),
    rawName: str(r.ad),
    name: titleCase(str(r.ad)),
    ...type,
    durationMin: num(r.sure),
    lengthKm: num(r.mesafe),
    note: /girilmemiş/i.test(note) ? '' : note,
  };
}

export function parseRouteShape(yol) {
  const out = [];
  for (const triple of str(yol).split(/\s+/)) {
    const [lng, lat] = triple.split(',').map(Number);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0) out.push([lat, lng]);
  }
  return out;
}

export const DAY_TYPES = ['HAFTA İÇİ', 'CUMARTESİ', 'PAZAR'];
export const DAY_LABELS = { 'HAFTA İÇİ': 'Hafta içi', 'CUMARTESİ': 'Cumartesi', PAZAR: 'Pazar' };

export function normalizeTimetable(saatRows) {
  const byDay = {};
  for (const r of saatRows || []) {
    const day = str(r.tur).toLocaleUpperCase('tr-TR');
    const hh = str(r.saat).padStart(2, '0');
    const mm = str(r.dakika).padStart(2, '0');
    const minutes = hmToMinutes(`${hh}:${mm}`);
    if (minutes === null) continue;
    const note = isDash(r.detay) ? '' : str(r.detay);
    (byDay[day] ||= []).push({ hh, mm, minutes, note });
  }
  for (const list of Object.values(byDay)) list.sort((a, b) => a.minutes - b.minutes);
  return byDay;
}

export function nextDepartureIndex(list, minutesOfDay) {
  return (list || []).findIndex((d) => d.minutes >= minutesOfDay);
}

export function groupByHour(list) {
  const groups = [];
  for (const d of list || []) {
    const last = groups[groups.length - 1];
    if (last && last.hh === d.hh) last.items.push(d);
    else groups.push({ hh: d.hh, items: [d] });
  }
  return groups;
}

export function normalizeLineDetail(data) {
  const info = rows(data)[0];
  if (!info) return null;
  return {
    line: normalizeLine(info),
    stops: rows(data, 'table_durak').map(normalizeStop).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    shape: parseRouteShape(data.yol),
    timetable: normalizeTimetable(rows(data, 'table_saat')),
    today: str(data.gun).toLocaleUpperCase('tr-TR') || null,
  };
}

export function parseScheduleText(text) {
  const t = str(text).replace(/\s+/g, ' ');
  const time = /(\d{1,2}:\d{2})/.exec(t)?.[1] ?? null;
  const inMatch = /\/\s*(?:(\d+)\s*sa\s*)?(\d+)\s*dk/i.exec(t);
  const inMin = inMatch ? Number(inMatch[1] || 0) * 60 + Number(inMatch[2]) : null;
  if (/başka servisi yok|servis yok/i.test(t)) return { status: 'none', time: null, inMin: null, text: t };
  if (/son hareket/i.test(t)) return { status: 'last', time, inMin, text: t };
  if (/sonraki hareket/i.test(t) && time) return { status: 'next', time, inMin, text: t };
  return { status: 'other', time, inMin, text: t };
}

export function parseFeatures(detay) {
  const t = str(detay).toLocaleLowerCase('tr-TR');
  return {
    articulated: t.includes('körüklü'),
    accessible: t.includes('engelli'),
    airConditioned: t.includes('klima'),
    bike: t.includes('bisiklet'),
  };
}

const CONFIDENCE = { 'yüksek': 'high', orta: 'medium', 'düşük': 'low' };

function occupancyOf(doluluk) {
  if (!doluluk || typeof doluluk !== 'object') return null;
  if (doluluk.message === 'no data') return null;
  const level = str(doluluk.densityLevel || doluluk.level || doluluk.seviye);
  const percent = num(doluluk.percent ?? doluluk.oran ?? doluluk.yuzde);
  return level || percent !== null ? { level, percent } : null;
}

export function normalizeVehicleRow(r) {
  if (isDash(r.arac_no)) {
    return {
      kind: 'schedule',
      lineCode: str(r.hat_kod || r.hat_no),
      lineName: titleCase(str(r.hat_ad)),
      ...parseScheduleText(r.sure),
    };
  }
  const index = num(r.durak_sira_no);
  const target = num(r.secili_durak_sira_no);
  return {
    kind: 'live',
    lineCode: str(r.hat_kod || r.hat_no),
    lineName: titleCase(str(r.hat_ad)),
    vehicleId: str(r.arac_no),
    plate: str(r.plaka_no),
    lat: num(r.lat),
    lng: num(r.lng),
    speed: num(r.hiz),
    heading: num(r.aci),
    stopIndex: index,
    targetIndex: target,
    stopsAway: index !== null && target !== null ? Math.max(0, target - index) : null,
    currentStop: str(r.durak_no),
    etaSec: num(r.saniye),
    etaText: str(r.sure),
    lastSignal: parseEgoDateTime(r.konum_tarihi),
    features: parseFeatures(r.detay),
    featuresText: str(r.detay).replace(/‚/g, ',').trim(),
    occupancy: occupancyOf(r.doluluk),
  };
}

export function normalizeArrival(a) {
  const date = (v) => {
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  };
  const delay = num(a.delayMinutes);
  return {
    lineCode: str(a.routeId),
    vehicleId: str(a.busId),
    remainingMin: num(a.remainingMinutes),
    scheduled: date(a.scheduledArrival),
    estimated: date(a.estimatedArrival),
    delayMin: delay,
    delayCapped: str(a.delayText).endsWith('+'),
    label: fixMojibake(str(a.label)),
    reason: fixMojibake(str(a.reason)),
    confidence: CONFIDENCE[str(a.confidence).toLocaleLowerCase('tr-TR')] || null,
    signalAgeSec: num(a.signalAgeSeconds),
  };
}

export function mergeStopBoard(otobuslerData, arrivalsData) {
  const vehicles = rows(otobuslerData).map(normalizeVehicleRow);
  const predictions = (arrivalsData && Array.isArray(arrivalsData.arrivals) ? arrivalsData.arrivals : [])
    .map(normalizeArrival);
  const byVehicle = new Map(predictions.map((p) => [p.vehicleId, p]));

  const live = vehicles
    .filter((v) => v.kind === 'live')
    .map((v) => ({ ...v, prediction: byVehicle.get(v.vehicleId) || null }))
    .sort((a, b) => (a.etaSec ?? Infinity) - (b.etaSec ?? Infinity));

  const liveLines = new Set(live.map((v) => v.lineCode));
  const rank = { next: 0, last: 1, other: 2, none: 3 };
  const scheduleByLine = new Map();
  for (const s of vehicles.filter((v) => v.kind === 'schedule')) {
    const prev = scheduleByLine.get(s.lineCode);
    if (!prev || rank[s.status] < rank[prev.status]) scheduleByLine.set(s.lineCode, s);
  }
  const scheduled = [...scheduleByLine.values()]
    .map((s) => ({ ...s, hasLiveBus: liveLines.has(s.lineCode) }))
    .sort((a, b) => rank[a.status] - rank[b.status] || (a.inMin ?? 1e9) - (b.inMin ?? 1e9) || a.lineCode.localeCompare(b.lineCode, 'tr'));

  const lineNames = new Map();
  for (const v of vehicles) if (!lineNames.has(v.lineCode)) lineNames.set(v.lineCode, v.lineName);
  const lines = [...lineNames].map(([code, name]) => ({ code, name }))
    .sort((a, b) => a.code.localeCompare(b.code, 'tr', { numeric: true }));

  return { live, scheduled, lines, predictionSource: arrivalsData?.source || null };
}

export function normalizeAnnouncement(r) {
  const [kind = '', date = ''] = str(r.tarih).split(/\s+/);
  return {
    id: str(r.id),
    rawTitle: str(r.baslik),
    title: titleCase(str(r.baslik)),
    kind: titleCase(kind),
    date,
  };
}

export function mentionedLines(title) {
  return [...str(title).matchAll(/\b(\d{3}(?:-\d{1,2})?)\b/g)].map((m) => m[1]);
}

function modeFromRoute(routeId, routeName) {
  const id = str(routeId).toUpperCase();
  const name = str(routeName).toUpperCase();
  if (/^A\d/.test(id) || name.includes('ANKARAY')) return 'ankaray';
  if (/^M\d/.test(id) || /^M\d/.test(name)) return 'metro';
  if (name.includes('BANLİYÖ') || name.includes('BAŞKENTRAY')) return 'rail';
  if (name.includes('TELEFERİK')) return 'cable';
  return 'bus';
}

function coord(c) {
  const lat = num(c?.lat);
  const lng = num(c?.lon ?? c?.lng);
  return lat !== null && lng !== null && lng !== 0 ? { lat, lng } : null;
}

export function normalizeLeg(l) {
  const date = (v) => (v ? new Date(v) : null);
  if (str(l.type).toUpperCase() === 'WALK') {
    return { type: 'walk', seconds: num(l.seconds) || 0, meters: num(l.meters) || 0, from: coord(l.fromCoord), to: coord(l.toCoord) };
  }
  const routeName = str(l.routeName);
  const codeMatch = /^(\S+)\s+(.*)$/.exec(routeName);
  return {
    type: 'transit',
    mode: modeFromRoute(l.routeId, routeName),
    seconds: num(l.seconds) || 0,
    lineCode: codeMatch ? codeMatch[1] : str(l.routeId),
    lineName: titleCase(codeMatch ? codeMatch[2] : routeName),
    direction: titleCase(str(l.direction)),
    board: l.boardStop ? { code: str(l.boardStop.stopId), name: titleCase(str(l.boardStop.name)) } : null,
    alight: l.alightStop ? { code: str(l.alightStop.stopId), name: titleCase(str(l.alightStop.name)) } : null,
    stopCount: num(l.stopCount),
    boardTime: date(l.boardTimeLocal),
    alightTime: date(l.alightTimeLocal),
    delayRiskText: str(l.delayRiskText),
    liveUnreliable: Boolean(l.liveTimingUnreliable),
    timingSource: str(l.timingSource),
  };
}

export function normalizeItinerary(it) {
  const legs = (it.legs || []).map(normalizeLeg);
  legs.forEach((leg, i) => {
    const prev = legs[i - 1];
    leg.sameStationTransfer = Boolean(prev && leg.type === 'transit' && prev.type === 'transit'
      && prev.alight && leg.board && prev.alight.code === leg.board.code);
  });
  const arrival = it.arrivalTime ? new Date(it.arrivalTime) : null;
  const firstBoard = it.firstBoardTimeLocal ? new Date(it.firstBoardTimeLocal) : null;
  return {
    durationSec: num(it.durationSeconds) || 0,
    transfers: num(it.transfers) || 0,
    walkMeters: num(it.walkMeters) || 0,
    waitSec: num(it.waitTimeSeconds) || 0,
    arrival,
    firstBoard,
    legs,
    notice: str(it.liveNotice),
    signature: legs.map((l) => (l.type === 'walk' ? 'W' : `${l.lineCode}@${l.board?.code}`)).join('|'),
  };
}

export const PLAN_GROUPS = {
  fastest: 'En hızlı',
  leastTransfers: 'En az aktarma',
  balanced: 'Dengeli',
  metroWeighted: 'Raylı sistem öncelikli',
  walkWeighted: 'Yürüyüş ağırlıklı',
  ecoFriendly: 'Çevreci',
};

export function normalizePlan(data) {
  if (!data || data.success === false || !Array.isArray(data.legs) || !data.legs.length) {
    return { ok: false, message: str(data?.message) || str(data?.title), itineraries: [], groups: {} };
  }
  const seen = new Map();
  const add = (raw) => {
    const it = normalizeItinerary(raw);
    if (!seen.has(it.signature)) seen.set(it.signature, it);
    return seen.get(it.signature);
  };
  const main = add(data);
  (data.alternatives || []).forEach(add);
  const groups = {};
  for (const [tag, list] of Object.entries(data.alternativeGroups || {})) {
    if (!PLAN_GROUPS[tag] || !Array.isArray(list)) continue;
    groups[tag] = list.map(add);
  }
  const itineraries = [...seen.values()].sort((a, b) => a.durationSec - b.durationSec);
  const walkOnly = main.legs.every((l) => l.type === 'walk');
  return { ok: true, walkOnly, message: str(data.message), itineraries, groups, main };
}
