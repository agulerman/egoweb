import { escapeHtml } from '../lib/text.js';
import { ANKARA } from '../lib/geo.js';
import { lineColor, signalAge, LINE_PALETTE } from './ui.js';
import { drawerCover, setDrawer, drawerState, onDrawerChange } from './drawer.js';
import { geoBuild, geoAt, geoMatch, trackS, newTrack, PRED_MAX } from '../lib/route-match.js';

const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};

const EMPTY = { type: 'FeatureCollection', features: [] };

let ml;
let map;
let styleTheme = null;
let ready = false;
const queue = [];
const data = { route: EMPTY, segments: EMPTY, stops: EMPTY, favRoutes: EMPTY };
let stopClick = null;
let focusMarker = null;
let focusCode = null;
let userMarker = null;
let userPos = null;
let userWatch = null;
let locateBtn = null;
const userListeners = new Set();
let pointMarkers = [];
let favStopMarkers = [];
let favStopList = [];
let favStopClick = null;
let vehicleMarkers = new Map();
let vehicleClick = null;
// Buses come from two places: the current page (a stop's arrivals, a line's
// fleet) and the favourite lines, which stay on the map on every page.
let mainFleet = { vehicles: [], routes: null };
let favFleet = { vehicles: [], routes: null };
let pickHandler = null;
let hoverPopup = null;

const hintEl = () => document.querySelector('.map-hint');
const wrapEl = () => document.querySelector('.mapwrap');

function effectiveTheme() {
  const t = document.documentElement.dataset.theme;
  if (t === 'dark' || t === 'light') return t;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function whenReady(fn) {
  if (ready) fn();
  else queue.push(fn);
}

const casingColor = () => (effectiveTheme() === 'dark' ? '#0D1012' : '#FFFFFF');

// A feature is coloured either by a line slot (resolved here, per theme) or by
// an explicit colour. Callers pass a slot number from lineSlot() or a hex string.
const colorProps = (c) => (typeof c === 'number' ? { slot: c } : { color: c || '#0F6F76' });
const lineColorExpr = () => [
  'match', ['get', 'slot'],
  ...LINE_PALETTE[effectiveTheme()].flatMap((hex, i) => [i, hex]),
  ['to-color', ['coalesce', ['get', 'color'], '#0F6F76']],
];

function addOverlays() {
  map.addSource('favRoutes', { type: 'geojson', data: data.favRoutes });
  map.addSource('route', { type: 'geojson', data: data.route });
  map.addSource('segments', { type: 'geojson', data: data.segments });
  map.addSource('stops', { type: 'geojson', data: data.stops });

  // Favourite lines sit underneath everything the current page draws.
  map.addLayer({
    id: 'fav-routes-casing', type: 'line', source: 'favRoutes',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': casingColor(), 'line-opacity': 0.8, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 8] },
  });
  map.addLayer({
    id: 'fav-routes', type: 'line', source: 'favRoutes',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': lineColorExpr(), 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 16, 6] },
  });
  // The line number along each favourite route, so it never relies on colour
  // alone. Needs the style's fonts; without them the routes still draw.
  if (map.getStyle().glyphs) map.addLayer({
    id: 'fav-routes-label', type: 'symbol', source: 'favRoutes', minzoom: 9.5,
    layout: {
      'symbol-placement': 'line', 'symbol-spacing': 280, 'text-field': ['get', 'code'],
      'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'text-letter-spacing': 0.02,
      'text-keep-upright': true, 'text-padding': 8,
    },
    paint: { 'text-color': '#FFFFFF', 'text-halo-color': lineColorExpr(), 'text-halo-width': 2.4 },
  });
  map.addLayer({
    id: 'route-casing', type: 'line', source: 'route',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': casingColor(), 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 5, 16, 10] },
  });
  map.addLayer({
    id: 'route-line', type: 'line', source: 'route',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': lineColorExpr(), 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 16, 6] },
  });
  map.addLayer({
    id: 'segments-line', type: 'line', source: 'segments', filter: ['!', ['get', 'dashed']],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': lineColorExpr(), 'line-width': 5 },
  });
  map.addLayer({
    id: 'segments-walk', type: 'line', source: 'segments', filter: ['get', 'dashed'],
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': lineColorExpr(), 'line-width': 3.5, 'line-dasharray': [0.2, 2] },
  });
  map.addLayer({
    id: 'stops-circle', type: 'circle', source: 'stops',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, ['case', ['get', 'small'], 2.5, 4], 16, ['case', ['get', 'small'], 5.5, 7.5]],
      'circle-color': effectiveTheme() === 'dark' ? '#1E2429' : '#FFFFFF',
      'circle-stroke-color': lineColorExpr(),
      'circle-stroke-width': ['case', ['get', 'small'], 2, 3],
    },
  });
}

function bindLayerEvents() {
  map.on('mouseenter', 'stops-circle', (e) => {
    if (pickHandler) return;
    map.getCanvas().style.cursor = 'pointer';
    const f = e.features[0];
    if (tipPinned) return;
    closeTip();
    hoverPopup = new ml.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: 'map-tip' })
      .setLngLat(f.geometry.coordinates)
      .setHTML(`<strong>${escapeHtml(f.properties.name)}</strong>`)
      .addTo(map);
  });
  map.on('mouseleave', 'stops-circle', () => {
    if (!pickHandler) map.getCanvas().style.cursor = '';
    if (!tipVehicle) closeTip();
  });
  map.on('click', 'stops-circle', (e) => {
    if (pickHandler || !stopClick) return;
    stopClick(JSON.parse(e.features[0].properties.stop));
  });
  map.on('click', (e) => {
    if (pickHandler) pickHandler({ lat: e.lngLat.lat, lng: e.lngLat.lng });
  });
}

function applyStyle() {
  const theme = effectiveTheme();
  if (!map || theme === styleTheme) return;
  styleTheme = theme;
  ready = false;
  map.setStyle(STYLES[theme], { diff: false });
}

export function initMap(el) {
  ml = window.maplibregl;
  if (!ml) {
    el.innerHTML = '<p class="note" style="margin:16px">Harita yüklenemedi. İnternet bağlantını kontrol et.</p>';
    return;
  }
  styleTheme = effectiveTheme();
  map = new ml.Map({
    container: el,
    style: STYLES[styleTheme],
    center: [ANKARA.lng, ANKARA.lat],
    zoom: 11.5,
    minZoom: 8,
    maxZoom: 19,
    maxBounds: [[30.5, 38.6], [35.2, 41.2]],
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    attributionControl: { compact: true },
    fadeDuration: 120,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new ml.NavigationControl({ showCompass: false }), 'bottom-right');
  map.addControl(locateControl(), 'bottom-right');
  map.once('load', () => {
    el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  });
  map.on('style.load', () => {
    addOverlays();
    ready = true;
    queue.splice(0).forEach((fn) => fn());
  });
  bindLayerEvents();
  trackUser();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyStyle);
  new MutationObserver(applyStyle).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

function setData(name, value) {
  data[name] = value;
  whenReady(() => map.getSource(name)?.setData(value));
}

// Clears what the current page drew. Your location and your favourites stay.
export function clearMap() {
  if (!map) return;
  setData('route', EMPTY);
  setData('segments', EMPTY);
  setData('stops', EMPTY);
  stopClick = null;
  focusMarker?.remove();
  focusMarker = null;
  focusCode = null;
  pointMarkers.forEach((m) => m.remove());
  pointMarkers = [];
  vehicleClick = null;
  mainFleet = { vehicles: [], routes: null };
  closeTip();
  syncVehicles();
  drawFavStops();
  cancelPick();
}

export function invalidateSize() {
  if (map) requestAnimationFrame(() => map.resize());
}

// The map is hidden on some pages (Hatlar, Duyurular on phones). Coming back,
// a page can ask to frame something before the next frame's resize: the map
// would still think it has no size and not move at all. Adopt the real size
// first, every time the camera is about to move.
function syncSize() {
  const el = map.getContainer();
  const canvas = map.getCanvas();
  if (el.clientWidth && (el.clientWidth !== canvas.clientWidth || el.clientHeight !== canvas.clientHeight)) map.resize();
}

export function setMapVisible(visible) {
  document.body.dataset.map = visible ? 'on' : 'off';
  if (map && visible) syncSize();
  invalidateSize();
}

export function revealMap() {
  if (drawerState() !== 'peek' && drawerCover() > 0) setDrawer('peek');
}

// Centre a point in the part of the map the sheet leaves visible. An offset,
// not padding: MapLibre remembers padding and adds it to the next fitBounds,
// which then no longer fits and silently does nothing.
function frameOffset() {
  const h = wrapEl()?.clientHeight || 600;
  return [0, -Math.min(drawerCover(), h * 0.62) / 2];
}

function framePadding(base) {
  const h = wrapEl()?.clientHeight || 600;
  const cover = Math.min(drawerCover(), h * 0.62);
  return { top: base, left: base, right: base, bottom: base + cover };
}

const toLngLat = ([lat, lng]) => [lng, lat];

export function fitTo(points, { maxZoom = 16, padding = 48 } = {}) {
  if (!map) return;
  syncSize();
  const valid = points.filter((p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (!valid.length) return;
  if (valid.length === 1) {
    map.easeTo({ center: toLngLat(valid[0]), zoom: Math.min(maxZoom, 15.5), duration: 500, offset: frameOffset() });
    return;
  }
  const bounds = new ml.LngLatBounds(toLngLat(valid[0]), toLngLat(valid[0]));
  valid.forEach((p) => bounds.extend(toLngLat(p)));
  map.fitBounds(bounds, { padding: framePadding(padding), maxZoom, duration: 600 });
}

export function focusOn(lat, lng, zoom = 16) {
  if (!map || !Number.isFinite(lat)) return;
  syncSize();
  map.easeTo({ center: [lng, lat], zoom, duration: 500, offset: frameOffset() });
}

function htmlMarker(html, lngLat) {
  const el = document.createElement('div');
  el.innerHTML = html;
  return new ml.Marker({ element: el, anchor: 'center' }).setLngLat(lngLat).addTo(map);
}

export function showFocusStop(stop) {
  if (!map || !stop?.hasLocation) return;
  focusMarker?.remove();
  focusMarker = htmlMarker('<div class="stop-marker is-primary"></div>', [stop.lng, stop.lat]);
  focusMarker.getElement().title = stop.name;
  if (focusCode !== String(stop.code)) {
    focusCode = String(stop.code);
    drawFavStops();
  }
}

// ---- favourites -------------------------------------------------------------

const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/></svg>';

function drawFavStops() {
  if (!map) return;
  favStopMarkers.forEach((m) => m.remove());
  favStopMarkers = favStopList.filter((s) => s.hasLocation && String(s.code) !== focusCode).map((s) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'fav-stop-marker';
    el.innerHTML = STAR;
    el.title = s.label || s.name;
    el.setAttribute('aria-label', `Favori durak: ${s.label || s.name}`);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!pickHandler) favStopClick?.(s);
    });
    return new ml.Marker({ element: el, anchor: 'center' }).setLngLat([s.lng, s.lat]).addTo(map);
  });
}

export function showFavoriteStops(stops, { onClick } = {}) {
  if (!map) return;
  favStopList = stops;
  favStopClick = onClick || null;
  drawFavStops();
}

export function showFavoriteRoutes(routes) {
  if (!map) return;
  setData('favRoutes', {
    type: 'FeatureCollection',
    features: routes.filter((r) => r.shape?.length > 1).map((r) => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: r.shape.map(toLngLat) },
      properties: { slot: r.slot, code: r.code },
    })),
  });
}

export function showFavoriteVehicles(vehicles, { routes } = {}) {
  if (!map) return;
  favFleet = { vehicles, routes: routes || null };
  syncVehicles();
}

export function showStops(stops, { onClick, color } = {}) {
  if (!map) return;
  stopClick = onClick || null;
  setData('stops', {
    type: 'FeatureCollection',
    features: stops.filter((s) => s.hasLocation).map((s) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
      properties: { name: s.name, ...colorProps(color), small: color !== undefined, stop: JSON.stringify(s) },
    })),
  });
}

export function showRoute(shape, color) {
  if (!map) return;
  setData('route', shape?.length > 1 ? {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: shape.map(toLngLat) }, properties: colorProps(color) }],
  } : EMPTY);
}

export function showSegments(segments) {
  if (!map) return;
  setData('segments', {
    type: 'FeatureCollection',
    features: segments.filter((s) => s.points.length > 1).map((s) => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: s.points.map(toLngLat) },
      properties: { ...colorProps(s.color), dashed: Boolean(s.dashed) },
    })),
  });
}

export function showPoints(points) {
  if (!map) return;
  pointMarkers.forEach((m) => m.remove());
  pointMarkers = points.map((p) => {
    const m = htmlMarker(`<div class="point-marker" data-kind="${p.kind}">${escapeHtml(p.label || '')}</div>`, [p.lng, p.lat]);
    m.getElement().title = p.title || '';
    return m;
  });
}

// ---- live buses -------------------------------------------------------------
// Ported from the standalone "Ankara Live Buses" page: every bus is snapped onto its
// line's road path (using the stop EGO says it last passed), keeps moving along the
// road at its measured speed between EGO's position batches, never slides backwards
// on GPS jitter, and only re-animates when EGO actually reports a new fix.

const ARROW = '<svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true"><path d="M20 3.5 32.5 34 20 27 7.5 34Z"/><path class="core" d="M20 12 26 27.5 20 24 14 27.5Z"/></svg>';
const GLIDE_MS = 1000;
const MAX_GLIDE_M = 3000;
const STALE_SEC = 180;
let motionRaf = 0;
let motionTimer = 0;
let tipVehicle = null;
let tipPinned = false;
const geoCache = new Map(); // signature -> geo

// EGO sometimes reports 0,0 or garbage for buses without a GPS fix.
const inService = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && lat > 38.6 && lat < 41.2 && lng > 30.5 && lng < 35.2;

function metersBetween([lng1, lat1], [lng2, lat2]) {
  const k = Math.PI / 180;
  const x = (lng2 - lng1) * k * Math.cos(((lat1 + lat2) / 2) * k);
  const y = (lat2 - lat1) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
}

function bearing([lng1, lat1], [lng2, lat2]) {
  const k = Math.cos((lat1 * Math.PI) / 180);
  return ((Math.atan2((lng2 - lng1) * k, lat2 - lat1) * 180) / Math.PI + 360) % 360;
}

function geoFor(route) {
  if (!route) return null;
  const { path, stops } = route;
  const sig = `${stops.map((x) => x.k).join(',')}|${path.length}|${(path[0] || []).join(',')}|${(path[path.length - 1] || []).join(',')}`;
  if (!geoCache.has(sig)) {
    if (geoCache.size > 40) geoCache.delete(geoCache.keys().next().value);
    geoCache.set(sig, geoBuild(path, stops));
  }
  return geoCache.get(sig);
}

const fmtDist = (m) => (!Number.isFinite(m) ? '' : m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km`);

function vehicleTip(entry) {
  const v = entry.v;
  const parts = [`<strong>${escapeHtml(v.lineCode)}</strong> ${escapeHtml(v.plate || '')}`];
  if (Number.isFinite(v.speed)) parts.push(`${Math.round(v.speed)} km/sa`);
  const mt = entry.mt;
  if (mt && !mt.off && mt.nextIdx >= 0) {
    const next = mt.g.stops[mt.nextIdx];
    parts.push(`Sonraki durak: ${escapeHtml(next.n || next.k)}${Number.isFinite(mt.distNext) ? `, ${fmtDist(mt.distNext)}` : ''}`);
  } else if (mt?.off) {
    parts.push('Güzergâhın dışında (sapma olabilir)');
  }
  const sig = signalAge(v.lastSignal);
  if (sig?.stale) parts.push(escapeHtml(sig.text));
  return parts.join('<br>');
}

function closeTip() {
  tipVehicle = null;
  tipPinned = false;
  hoverPopup?.remove();
  hoverPopup = null;
}

function openTip(id, pinned) {
  const entry = vehicleMarkers.get(id);
  if (!entry || !map) return;
  hoverPopup?.remove();
  tipVehicle = id;
  tipPinned = pinned;
  hoverPopup = new ml.Popup({ closeButton: false, closeOnClick: pinned, offset: 18, className: 'map-tip' })
    .setLngLat(entry.marker.getLngLat())
    .setHTML(vehicleTip(entry))
    .addTo(map);
  const popup = hoverPopup;
  popup.on('close', () => { if (hoverPopup === popup) { hoverPopup = null; tipVehicle = null; tipPinned = false; } });
}

function vehicleElement(id) {
  // NB: MapLibre positions this element absolutely; never give it its own `position`.
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'bus-marker is-clickable';
  el.dataset.id = id;
  el.innerHTML = `<span class="bm"><span class="rot">${ARROW}</span><b class="tag"></b></span>`;
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    if (pickHandler) return;
    const entry = vehicleMarkers.get(id);
    if (vehicleClick && entry && !entry.fav) {
      vehicleClick(id);
      highlightVehicle(id);
    } else if (tipVehicle === id && tipPinned) {
      closeTip();
    } else {
      openTip(id, true);
      highlightVehicle(id);
    }
  });
  // Hover tips only for real mice: emulated mouse events after a tap would leave a tip stuck.
  el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && !tipPinned) openTip(id, false); });
  el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && tipVehicle === id && !tipPinned) closeTip(); });
  return el;
}

// rotate the arrow the short way round (350° -> 10° turns 20°, not 340°)
function setRot(entry, deg, minDiff = 0) {
  if (!Number.isFinite(deg)) return;
  const cur = entry.rotDeg == null ? deg : entry.rotDeg;
  let d = (((deg - cur) % 360) + 360) % 360;
  if (d > 180) d -= 360;
  if (entry.rotDeg != null && minDiff && Math.abs(d) < minDiff) return;
  entry.rotDeg = cur + d;
  entry.rot.style.transform = `rotate(${entry.rotDeg.toFixed(1)}deg)`;
}

function placeMarker(entry, lngLat) {
  const c = entry.marker.getLngLat();
  if (Math.abs(c.lat - lngLat[1]) > 1e-7 || Math.abs(c.lng - lngLat[0]) > 1e-7) {
    entry.marker.setLngLat(lngLat);
    if (tipVehicle === entry.id) hoverPopup?.setLngLat(lngLat);
  }
}

function kickMotion() {
  if (motionRaf) return;
  clearTimeout(motionTimer);
  motionTimer = 0;
  motionRaf = requestAnimationFrame(motionFrame);
}

function stopMotion() {
  if (motionRaf) cancelAnimationFrame(motionRaf);
  clearTimeout(motionTimer);
  motionRaf = 0;
  motionTimer = 0;
}

function motionFrame() {
  motionRaf = 0;
  motionTimer = 0;
  const now = performance.now();
  let fast = false;
  let slow = false;
  for (const entry of vehicleMarkers.values()) {
    if (entry.track) {
      const tr = entry.track;
      const dt = (now - tr.t0) / 1000;
      const q = geoAt(tr.g, trackS(tr, now));
      placeMarker(entry, [q.lng, q.lat]);
      setRot(entry, q.brg, 4);
      if (Math.abs(tr.off0) * Math.exp(-dt / 0.6) > 0.5) fast = true;
      else if ((tr.v > 0 && dt < PRED_MAX + 0.5) || tr.hold != null) slow = true;
    } else if (entry.glide) {
      const k = (now - entry.glide.t0) / GLIDE_MS;
      const { from, to } = entry.glide;
      if (k < 1) {
        const e = k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2;
        placeMarker(entry, [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e]);
        fast = true;
      } else {
        placeMarker(entry, to);
        entry.glide = null;
      }
    }
  }
  // Smooth frames while something is gliding; ~10 fps is plenty for slow dead reckoning.
  if (fast) motionRaf = requestAnimationFrame(motionFrame);
  else if (slow && !document.hidden) motionTimer = setTimeout(() => { motionTimer = 0; motionRaf = requestAnimationFrame(motionFrame); }, 100);
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && vehicleMarkers.size) kickMotion(); });

// A new report for one bus. Returns false when EGO just repeated the last fix.
function onFix(entry, v, route, first) {
  const g = geoFor(route);
  const t = v.lastSignal ? v.lastSignal.getTime() : 0;
  const key = `${t}|${v.lat}|${v.lng}|${g ? 'g' : ''}`;
  if (entry.fixKey === key && entry.g === g) return false;
  entry.fixKey = key;
  const raw = [v.lng, v.lat];
  const now = performance.now();
  let mt = null;
  if (g && g.stops.length >= 2) {
    mt = geoMatch(g, {
      lat: v.lat, lng: v.lng, heading: v.heading, stopCode: v.currentStop, stopSeq: v.stopIndex, speedKmh: v.speed, t,
    }, entry.mt && entry.mt.g === g ? entry.mt : null);
    mt.g = g;
  }
  entry.mt = mt;
  entry.g = g;
  if (mt && !mt.off) {
    const prevTr = entry.track && entry.track.g === g ? entry.track : null;
    const cur = prevTr && !first && !document.hidden ? trackS(prevTr, now) : null;
    entry.track = newTrack(mt, v.speed, cur, now);
    entry.glide = null;
    const q = geoAt(g, trackS(entry.track, now));
    placeMarker(entry, [q.lng, q.lat]);
    setRot(entry, q.brg);
  } else {
    entry.track = null;
    let hd = Number.isFinite(v.heading) ? v.heading : NaN;
    if (!Number.isFinite(hd) && entry.fix && metersBetween(entry.fix, raw) > 10) hd = bearing(entry.fix, raw);
    if (Number.isFinite(hd)) entry.hd = hd;
    const c = entry.marker.getLngLat();
    const from = [c.lng, c.lat];
    const glide = !first && !document.hidden && metersBetween(from, raw) <= MAX_GLIDE_M;
    entry.glide = glide ? { from, to: raw, t0: now } : null;
    if (!glide) placeMarker(entry, raw);
    if (Number.isFinite(entry.hd)) setRot(entry, entry.hd);
  }
  entry.fix = raw;
  return true;
}

function removeVehicle(id) {
  const entry = vehicleMarkers.get(id);
  if (!entry) return;
  clearTimeout(entry.highlightTimer);
  entry.marker.remove();
  vehicleMarkers.delete(id);
  if (tipVehicle === id) closeTip();
}

// vehicles: normalized live rows. routes: Map(lineCode -> { path, stops }) from
// routeFromDetail(); buses whose line has no route are drawn at their raw GPS position.
export function showVehicles(vehicles, { onClick, routes } = {}) {
  if (!map) return;
  vehicleClick = onClick || null;
  mainFleet = { vehicles, routes: routes || null };
  syncVehicles();
}

function syncVehicles() {
  const seen = new Set();
  const nowMs = Date.now();
  let moved = false;
  const all = [
    ...mainFleet.vehicles.map((v) => [v, false]),
    ...favFleet.vehicles.map((v) => [v, true]),
  ];
  const routeFor = (code) => mainFleet.routes?.get(code) || favFleet.routes?.get(code) || null;
  for (const [v, fav] of all) {
    const id = v.vehicleId;
    if (!id || seen.has(id) || !inService(v.lat, v.lng)) continue;
    seen.add(id);
    let entry = vehicleMarkers.get(id);
    const first = !entry;
    if (first) {
      const el = vehicleElement(id);
      entry = {
        id, el, rot: el.querySelector('.rot'), bm: el.querySelector('.bm'), tag: el.querySelector('.tag'),
        rotDeg: null, lineCode: null, mt: null, g: null, track: null, glide: null, fix: null, fixKey: null,
      };
      entry.marker = new ml.Marker({ element: el, anchor: 'center' }).setLngLat([v.lng, v.lat]).addTo(map);
      vehicleMarkers.set(id, entry);
    }
    entry.v = v;
    entry.fav = fav;
    entry.el.classList.toggle('is-fav', fav);
    // set every time: a line's colour changes when it becomes a favourite
    entry.bm.style.setProperty('--c', lineColor(v.lineCode));
    if (entry.lineCode !== v.lineCode) {
      entry.lineCode = v.lineCode;
      entry.tag.textContent = v.lineCode;
      entry.bm.classList.toggle('l5', v.lineCode.length >= 5);
    }
    if (onFix(entry, v, routeFor(v.lineCode), first)) moved = true;
    const sig = signalAge(v.lastSignal, nowMs);
    entry.bm.classList.toggle('stale', Boolean(sig && sig.ageSec > STALE_SEC));
    entry.bm.classList.toggle('still', !(v.speed > 0));
    entry.el.setAttribute('aria-label', `${v.lineCode} otobüsü${v.plate ? `, ${v.plate}` : ''}${sig?.stale ? `, ${sig.text.toLocaleLowerCase('tr-TR')}` : ''}`);
    if (tipVehicle === id) hoverPopup?.setHTML(vehicleTip(entry));
  }
  for (const id of [...vehicleMarkers.keys()]) if (!seen.has(id)) removeVehicle(id);
  if (moved) kickMotion();
  if (!vehicleMarkers.size) stopMotion();
}

export function hasVehicle(id) {
  return vehicleMarkers.has(id);
}

export function highlightVehicle(id) {
  const entry = vehicleMarkers.get(id);
  if (!entry || !map) return false;
  syncSize();
  map.easeTo({ center: entry.marker.getLngLat(), zoom: Math.max(map.getZoom(), 15.5), duration: 600, offset: frameOffset() });
  const el = entry.el;
  el.classList.remove('is-highlight');
  void el.offsetWidth;
  el.classList.add('is-highlight');
  clearTimeout(entry.highlightTimer);
  entry.highlightTimer = setTimeout(() => el.classList.remove('is-highlight'), 2600);
  return true;
}

// ---- your location ----------------------------------------------------------
// Shown on every map page. The browser asks for permission once; after that the
// blue dot follows you while the page is open.

function setUserPosition(pos) {
  userPos = pos;
  if (map) {
    if (!userMarker) {
      userMarker = htmlMarker('<div class="user-marker" title="Konumun"></div>', [pos.lng, pos.lat]);
      userMarker.getElement().style.zIndex = '1';
    } else {
      userMarker.setLngLat([pos.lng, pos.lat]);
    }
  }
  locateBtn?.classList.add('has-fix');
  userListeners.forEach((fn) => fn(pos));
}

// userWatch: null = not watching, -1 = permission denied, otherwise the watch id.
function startWatch() {
  if (userWatch !== null || document.hidden || !('geolocation' in navigator)) return;
  const id = navigator.geolocation.watchPosition(
    (p) => setUserPosition({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() }),
    (err) => {
      if (err.code !== 1) return;
      navigator.geolocation.clearWatch(id);
      userWatch = -1;
    },
    { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 },
  );
  userWatch = id;
}

function trackUser() {
  startWatch();
  document.addEventListener('visibilitychange', () => {
    if (userWatch === -1) return;
    if (document.hidden && userWatch !== null) { navigator.geolocation.clearWatch(userWatch); userWatch = null; }
    else startWatch();
  });
}

export function userPosition(maxAgeMs = 5 * 60 * 1000) {
  return userPos && Date.now() - userPos.at <= maxAgeMs ? userPos : null;
}

export function onUserPosition(fn) {
  userListeners.add(fn);
  return () => userListeners.delete(fn);
}

// Called by pages that just asked for a fresh fix themselves.
export function showUser(pos) {
  if (!map || !pos) return;
  setUserPosition({ ...pos, at: Date.now() });
}

function locateControl() {
  return {
    onAdd() {
      const group = document.createElement('div');
      group.className = 'maplibregl-ctrl maplibregl-ctrl-group';
      locateBtn = document.createElement('button');
      locateBtn.type = 'button';
      locateBtn.className = 'map-locate';
      locateBtn.title = 'Konumuma git';
      locateBtn.setAttribute('aria-label', 'Konumuma git');
      locateBtn.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-locate"/></svg>';
      locateBtn.addEventListener('click', locateMe);
      group.append(locateBtn);
      return group;
    },
    onRemove() {},
  };
}

function locateMe() {
  const go = (pos) => syncSize() || map.easeTo({ center: [pos.lng, pos.lat], zoom: Math.max(map.getZoom(), 15.5), duration: 600, offset: frameOffset() });
  const known = userPosition(60 * 1000);
  if (known) { go(known); return; }
  if (!('geolocation' in navigator)) return;
  locateBtn.classList.add('is-busy');
  navigator.geolocation.getCurrentPosition(
    (p) => {
      locateBtn.classList.remove('is-busy');
      const pos = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() };
      setUserPosition(pos);
      go(pos);
      if (userWatch === -1) userWatch = null;
      startWatch();
    },
    (err) => {
      locateBtn.classList.remove('is-busy');
      const el = hintEl();
      if (!el || pickHandler) return;
      el.textContent = err.code === 1 ? 'Konum izni verilmedi. Tarayıcı ayarlarından izin verebilirsin.' : 'Konumun bulunamadı.';
      el.hidden = false;
      setTimeout(() => { if (!pickHandler) el.hidden = true; }, 3500);
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
  );
}

// ---- choosing a point on the map ---------------------------------------------
// Like Google Maps: a pin stays in the middle of the visible map, you move the
// map under it and confirm. Clicking the map (handy with a mouse) brings that
// spot under the pin.

const PIN = '<svg viewBox="0 0 36 48" aria-hidden="true"><path d="M18 46C14 38.5 3 30 3 18a15 15 0 0 1 30 0c0 12-11 20.5-15 28Z"/><circle cx="18" cy="18" r="6"/></svg>';
let pickUi = null;
let pickOff = [];

// The pixel the pin points at: centre of the map area the sheet leaves visible.
function pinPoint() {
  const c = map.getCanvas();
  const h = c.clientHeight;
  return { x: c.clientWidth / 2, y: (h - Math.min(drawerCover(), h * 0.62)) / 2 };
}

export function pickPoint({ hint = 'Haritayı kaydırarak iğneyi yerleştir.', confirm = 'Bu noktayı seç', start = null } = {}) {
  cancelPick();
  if (!map) return Promise.resolve(null);
  revealMap();
  syncSize();
  document.body.classList.add('map-picking');

  pickUi = document.createElement('div');
  pickUi.className = 'pick';
  pickUi.innerHTML = `<div class="pick-pin">${PIN}<span class="pick-shadow"></span></div>
    <div class="pick-bar" role="group" aria-label="Haritadan nokta seç">
      <p class="pick-hint">${escapeHtml(hint)}</p>
      <div class="pick-actions">
        <button type="button" class="btn" data-pick="cancel">Vazgeç</button>
        <button type="button" class="btn btn-primary" data-pick="ok">${escapeHtml(confirm)}</button>
      </div>
    </div>`;
  wrapEl().append(pickUi);
  const pin = pickUi.querySelector('.pick-pin');
  const place = () => {
    if (!pickUi) return;
    const { x, y } = pinPoint();
    pickUi.style.setProperty('--pin-x', `${x}px`);
    pickUi.style.setProperty('--pin-y', `${y}px`);
  };
  const lift = () => pin.classList.add('is-moving');
  const drop = () => pin.classList.remove('is-moving');
  map.on('movestart', lift);
  map.on('moveend', drop);
  addEventListener('resize', place);
  const offDrawer = onDrawerChange(() => requestAnimationFrame(place));
  pickOff = [() => map.off('movestart', lift), () => map.off('moveend', drop), () => removeEventListener('resize', place), offDrawer];
  place();

  if (start && Number.isFinite(start.lat)) {
    map.easeTo({ center: [start.lng, start.lat], zoom: Math.max(map.getZoom(), 15), duration: 400, offset: frameOffset() });
  }

  return new Promise((resolve) => {
    const finish = (value) => { resolve(value); cancelPick(); };
    pickHandler = (p) => map.easeTo({ center: [p.lng, p.lat], duration: 300, offset: frameOffset() });
    pickHandler.cancel = () => resolve(null);
    pickUi.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pick]');
      if (!b) return;
      if (b.dataset.pick === 'cancel') { finish(null); return; }
      const { x, y } = pinPoint();
      const ll = map.unproject([x, y]);
      finish({ lat: ll.lat, lng: ll.lng });
    });
    pickUi.querySelector('[data-pick="ok"]').focus({ preventScroll: true });
  });
}

export function cancelPick() {
  const handler = pickHandler;
  pickHandler = null;
  document.body.classList.remove('map-picking');
  pickOff.forEach((fn) => fn());
  pickOff = [];
  pickUi?.remove();
  pickUi = null;
  if (handler?.cancel) handler.cancel();
}
