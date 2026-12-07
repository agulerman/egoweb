import { createTransport, TransportError } from './transport.js';
import { store } from '../store.js';
import {
  rows, normalizeStop, normalizeLine, normalizeLineDetail, mergeStopBoard, normalizeVehicleRow,
  normalizeTimetable, normalizeAnnouncement, normalizePlan,
} from './normalize.js';

export const HOST = 'https://egocptsrvand.ego.gov.tr';
const HIBRIT = `${HOST}/hibrit`;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

export const transport = createTransport({ getSettings: () => store.settings() });

export function hibritUrl(file, params) {
  const query = Object.entries({ ...params, VER: '3.1.0', LAN: 'tr' })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  return `${HIBRIT}/${file}?${query}`;
}

const liveUrl = (params) => `${HIBRIT}/srv.asp?LAN=tr&${Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;

const code = (value) => String(value ?? '').trim();

export async function getStopBoard(stopCode) {
  const [live, arrivals] = await Promise.allSettled([
    transport.request(liveUrl({ FNC: 'Otobusler', DURAK: code(stopCode) }), { fresh: true }),
    transport.request(`${HOST}/api/arrivals?stopId=${encodeURIComponent(code(stopCode))}`, { fresh: true, retries: 0 }),
  ]);
  if (live.status === 'rejected') throw live.reason;
  const board = mergeStopBoard(live.value, arrivals.status === 'fulfilled' ? arrivals.value : null);
  return { ...board, fetchedAt: new Date() };
}

export async function getStopLive(stopCode, lineCode) {
  const params = { FNC: lineCode ? 'Otobus' : 'Otobusler', DURAK: code(stopCode) };
  if (lineCode) params.HAT = code(lineCode);
  const data = await transport.request(liveUrl(params), { fresh: true });
  return { ...mergeStopBoard(data, null), fetchedAt: new Date() };
}

export async function getLineVehicles(lineCode, lastStopCode) {
  const data = await transport.request(liveUrl({ FNC: 'Otobus', DURAK: code(lastStopCode), HAT: code(lineCode) }), { fresh: true });
  return rows(data).map(normalizeVehicleRow).filter((v) => v.kind === 'live' && v.lineCode === code(lineCode));
}

export async function getStop(stopCode) {
  const data = await transport.request(hibritUrl('action.asp', { FNC: 'Durak', KOD: code(stopCode) }), { ttlMs: 7 * 24 * HOUR, persist: true });
  const r = rows(data)[0];
  return r ? normalizeStop(r) : null;
}

export async function searchStops(query) {
  const q = String(query ?? '').trim();
  if (q.length < 2) return [];
  const data = await transport.request(hibritUrl('action.asp', { FNC: 'Duraklar', QUERY: q }), { ttlMs: 10 * MIN });
  return rows(data).map(normalizeStop);
}

export async function getNearbyStops({ lat, lng }, radius = 500) {
  const data = await transport.request(hibritUrl('action.asp', {
    FNC: 'YakinDuraklar', MSF: Math.round(radius), LAT: lat.toFixed(6), LNG: lng.toFixed(6),
  }), { ttlMs: 2 * MIN });
  return rows(data).map(normalizeStop).sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));
}

export async function getLinesAtStop(stopCode) {
  const data = await transport.request(hibritUrl('action.asp', { FNC: 'DuraktanGecenHatlar', KOD: code(stopCode) }), { ttlMs: 24 * HOUR, persist: true });
  return rows(data).map(normalizeLine);
}

export async function getAllLines() {
  const data = await transport.request(hibritUrl('act.asp', { FNC: 'Hatlar' }), { ttlMs: 24 * HOUR, persist: true });
  return rows(data).map(normalizeLine);
}

export async function getLineDetail(lineCode) {
  const data = await transport.request(hibritUrl('act.asp', { FNC: 'HatBilgileri', YOL: 'TRUE', KOD: code(lineCode) }), { ttlMs: 12 * HOUR, persist: true });
  const detail = normalizeLineDetail(data);
  if (!detail) throw new TransportError('upstream', `${code(lineCode)} numaralı hat bulunamadı.`);
  return detail;
}

export async function getStopTimetable(lineCode, stopCode) {
  const data = await transport.request(hibritUrl('action.asp', {
    FNC: 'DuraktanGecisSaatleri', HAT: code(lineCode), DURAK: code(stopCode),
  }), { ttlMs: 12 * HOUR, persist: true });
  return normalizeTimetable(rows(data));
}

export async function getAnnouncements() {
  const data = await transport.request(hibritUrl('action.asp', { FNC: 'Duyurular' }), { ttlMs: 10 * MIN });
  return rows(data).map(normalizeAnnouncement);
}

export async function getAnnouncementText(id) {
  return transport.request(`${HIBRIT}/duyuru.asp?FNC=Duyuru&ID=${encodeURIComponent(code(id))}`, { ttlMs: HOUR, as: 'text' });
}

export async function planTrip(origin, destination, departure) {
  const body = {
    origin: { lat: origin.lat, lon: origin.lng },
    destination: { lat: destination.lat, lon: destination.lng },
  };
  if (departure) body.departureTime = departure;
  const data = await transport.request(`${HOST}/v1/route/compute`, { method: 'POST', body, retries: 0 });
  return normalizePlan(data);
}
