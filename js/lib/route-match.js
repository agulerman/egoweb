// Snap live buses onto their line's road path.
//
// EGO gives every bus a raw GPS point plus the stop it most recently passed
// (durak_no / durak_sira_no). The line comes as a road path and an ordered stop
// list. We:
//   1. place every stop at its distance along the path (a best fit that keeps stop
//      order, so an out-and-back road gets its outbound and return stops on the
//      right leg),
//   2. look for the bus only on the stretch of path between its last stop and the
//      next one or two, and put it on the closest point of that stretch,
//   3. never let it slide backwards because of GPS jitter, and measure its real
//      speed along the road from successive reports.
// Plain math on [lat, lng] arrays, no map library, so it is unit tested alone.

const M_LAT = 110540; // metres per degree of latitude

// route: { path: [[lat, lng]], stops: [{ q: order, k: code, lat, lng }] }
export function geoBuild(path, stops) {
  const usable = stops.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng) && Math.abs(s.lat) > 1);
  const line = path && path.length > 1 ? path : usable.map((s) => [s.lat, s.lng]);
  if (line.length < 2) return null;
  const lat0 = (line[0][0] * Math.PI) / 180;
  const kx = 111320 * Math.cos(lat0);
  const ky = M_LAT;
  const xy = line.map((q) => [q[1] * kx, q[0] * ky]);
  const cum = new Float64Array(xy.length);
  for (let i = 1; i < xy.length; i++) cum[i] = cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
  const g = { kx, ky, xy, cum, len: cum[cum.length - 1], path: line, stops: usable, stopS: null, stopD: null, kodIdx: new Map() };
  usable.forEach((st, i) => {
    const k = String(st.k);
    if (!g.kodIdx.has(k)) g.kodIdx.set(k, []);
    g.kodIdx.get(k).push(i);
  });
  placeStops(g);
  return g;
}

// closest point of segment i to (px, py)
function segProj(g, i, px, py) {
  const ax = g.xy[i][0];
  const ay = g.xy[i][1];
  const dx = g.xy[i + 1][0] - ax;
  const dy = g.xy[i + 1][1] - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return { d: Math.hypot(px - (ax + t * dx), py - (ay + t * dy)), s: g.cum[i] + t * Math.sqrt(l2), i, brg: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 };
}

// every separate stretch of road passing within maxD metres of a point -> its closest point
export function candidates(g, lat, lng, maxD) {
  const px = lng * g.kx;
  const py = lat * g.ky;
  const out = [];
  let best = null;
  for (let i = 0; i < g.xy.length - 1; i++) {
    const p = segProj(g, i, px, py);
    if (p.d <= maxD) {
      if (!best || p.d < best.d) best = p;
    } else if (best) {
      out.push(best);
      best = null;
    }
  }
  if (best) out.push(best);
  return out;
}

// stop positions along the path: Viterbi over each stop's candidate stretches, keeping stop order
function placeStops(g) {
  const n = g.stops.length;
  const C = g.stops.map((st) => candidates(g, st.lat, st.lng, 150));
  const cost = [];
  const from = [];
  let lastI = -1;
  for (let i = 0; i < n; i++) {
    cost[i] = [];
    from[i] = [];
    if (!C[i].length) continue;
    for (let b = 0; b < C[i].length; b++) {
      const cb = C[i][b];
      if (lastI < 0) { cost[i][b] = cb.d; from[i][b] = -1; continue; }
      let bestC = Infinity;
      let bestA = -1;
      for (let a = 0; a < C[lastI].length; a++) {
        const ca = C[lastI][a];
        const jump = cb.s - ca.s;
        if (jump < -15 || !Number.isFinite(cost[lastI][a])) continue;
        // prefer the next stretch ahead, not one far down the route
        const c = cost[lastI][a] + cb.d + Math.max(0, jump - 1500) * 0.02;
        if (c < bestC) { bestC = c; bestA = a; }
      }
      cost[i][b] = bestC;
      from[i][b] = bestA;
    }
    if (cost[i].some(Number.isFinite)) lastI = i;
    else { cost[i] = []; C[i] = []; } // no order-respecting fit: treat as unplaced
  }
  const S = new Float64Array(n).fill(NaN);
  const D = new Float64Array(n).fill(NaN);
  let i = lastI;
  let b = lastI >= 0 ? cost[lastI].indexOf(Math.min(...cost[lastI].filter(Number.isFinite))) : -1;
  while (i >= 0 && b >= 0) {
    S[i] = C[i][b].s;
    D[i] = C[i][b].d;
    const a = from[i][b];
    let j = i - 1;
    while (j >= 0 && !C[j].length) j--;
    i = a >= 0 ? j : -1;
    b = a;
  }
  // stops that could not be placed: interpolate by order
  for (let k = 0; k < n; k++) {
    if (Number.isFinite(S[k])) continue;
    let p = k - 1;
    while (p >= 0 && !Number.isFinite(S[p])) p--;
    let q = k + 1;
    while (q < n && !Number.isFinite(S[q])) q++;
    const s0 = p >= 0 ? S[p] : 0;
    const s1 = q < n ? S[q] : g.len;
    const k0 = p >= 0 ? p : -1;
    const k1 = q < n ? q : n;
    S[k] = s0 + ((s1 - s0) * (k - k0)) / (k1 - k0);
  }
  g.stopS = S;
  g.stopD = D;
}

// point and road direction at distance s along the path
export function geoAt(g, s) {
  if (s <= 0) s = 0;
  else if (s >= g.len) s = g.len;
  let lo = 0;
  let hi = g.cum.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (g.cum[m] <= s) lo = m;
    else hi = m;
  }
  const a = g.path[lo];
  const b = g.path[hi];
  const seg = (g.cum[hi] - g.cum[lo]) || 1;
  const t = Math.max(0, Math.min(1, (s - g.cum[lo]) / seg));
  return {
    lat: a[0] + (b[0] - a[0]) * t,
    lng: a[1] + (b[1] - a[1]) * t,
    brg: ((Math.atan2((b[1] - a[1]) * g.kx, (b[0] - a[0]) * g.ky) * 180) / Math.PI + 360) % 360,
  };
}

// best point of the path between distances s0 and s1 (heading only breaks near-ties)
export function projectRange(g, lat, lng, s0, s1, hd) {
  const px = lng * g.kx;
  const py = lat * g.ky;
  let best = null;
  for (let i = 0; i < g.xy.length - 1; i++) {
    if (g.cum[i + 1] < s0 || g.cum[i] > s1) continue;
    const p = segProj(g, i, px, py);
    if (p.s < s0 || p.s > s1) { // clip to the window
      const sc = p.s < s0 ? s0 : s1;
      const q = geoAt(g, sc);
      p.s = sc;
      p.d = Math.hypot(px - q.lng * g.kx, py - q.lat * g.ky);
    }
    let pen = 0;
    if (Number.isFinite(hd)) {
      let diff = Math.abs(p.brg - hd);
      if (diff > 180) diff = 360 - diff;
      pen = diff > 100 ? 25 : 0;
    }
    const score = p.d + pen;
    if (!best || score < best.score) best = { score, d: p.d, s: p.s };
  }
  return best;
}

function idxNear(g, kod, seqHint) {
  const list = g.kodIdx.get(String(kod));
  if (!list) return -1;
  if (list.length === 1 || !Number.isFinite(seqHint)) return list[0];
  return list.reduce((a, b) => (Math.abs(g.stops[b].q - seqHint) < Math.abs(g.stops[a].q - seqHint) ? b : a));
}

/* Match one bus report. `prev` is this bus's previous match on the same route (or null).
   bus: { lat, lng, heading, stopCode, stopSeq, speedKmh, t (GPS time, ms) }
   EGO's durak_no / durak_sira_no is the stop the bus most recently PASSED (sometimes one
   stop late), so the bus must be on the road between that stop and the next one or two.
   Returns { s, d, lat, lng, brg, base, prevIdx, nextIdx, frac, off, how, v, t, distNext } */
export function geoMatch(g, bus, prev) {
  const n = g.stops.length;
  const { lat, lng } = bus;
  const hd = Number.isFinite(bus.heading) ? bus.heading : NaN;
  const t = bus.t || 0;
  const seq = Number.isFinite(bus.stopSeq) ? bus.stopSeq : NaN;
  const seqIdx = Number.isFinite(seq) ? g.stops.findIndex((st) => st.q === seq) : -1;
  let base = bus.stopCode ? idxNear(g, bus.stopCode, seq) : -1;
  if (base < 0) base = seqIdx;
  else if (seqIdx >= 0 && Math.abs(seqIdx - base) <= 3) base = Math.min(base, seqIdx);
  let m = null;
  let how = 'stops';
  if (base >= 0) {
    const ahead = Math.min(n - 1, Math.max(base, seqIdx) + 2);
    const s0 = g.stopS[base] - 80;
    const s1 = ahead > base ? g.stopS[ahead] + 60 : g.len;
    m = projectRange(g, lat, lng, s0, s1, hd);
    if (m && m.d > 150) m = null;
  }
  if (!m && prev && !prev.off) {
    m = projectRange(g, lat, lng, prev.s - 80, prev.s + 3000, hd);
    how = 'track';
    if (m && m.d > 120) m = null;
  }
  if (!m) { m = projectRange(g, lat, lng, 0, g.len, hd); how = 'nearest'; }
  const off = !m || m.d > 120;
  let s = m ? m.s : NaN;
  // same trip and slightly behind the last match = GPS jitter (buses don't reverse)
  const sameTrip = prev && !prev.off && Number.isFinite(prev.s) && !off && (base < 0 || prev.base < 0 || base >= prev.base - 1);
  if (sameTrip && s < prev.s && prev.s - s < 150) s = prev.s;
  // speed along the road from successive reports (m/s), smoothed
  let v = (bus.speedKmh || 0) / 3.6;
  if (sameTrip && t && prev.t && t > prev.t) {
    const vm = (s - prev.s) / ((t - prev.t) / 1000);
    if (vm >= 0 && vm < 30) v = prev.v != null ? 0.5 * vm + 0.5 * prev.v : vm;
  } else if (sameTrip && prev.v != null && t === prev.t) v = prev.v;
  let prevIdx = -1;
  let nextIdx = -1;
  let frac = NaN;
  let distNext = NaN;
  if (!off) {
    let k = Math.max(0, base >= 0 ? base - 1 : 0);
    if (g.stopS[k] > s + 5) k = 0;
    while (k < n && g.stopS[k] <= s + 5) k++;
    nextIdx = k < n ? k : -1;
    prevIdx = nextIdx > 0 ? nextIdx - 1 : nextIdx < 0 ? n - 1 : -1;
    if (nextIdx >= 0) {
      distNext = g.stopS[nextIdx] - s;
      if (prevIdx >= 0) {
        const a = g.stopS[prevIdx];
        const c = g.stopS[nextIdx];
        frac = c > a ? Math.max(0, Math.min(1, (s - a) / (c - a))) : NaN;
      }
    }
  }
  const pt = off ? { lat, lng, brg: hd } : geoAt(g, s);
  return { s, d: m ? m.d : NaN, lat: pt.lat, lng: pt.lng, brg: pt.brg, base, prevIdx, nextIdx, frac, off, how, v, t, distNext };
}

// Convert a normalized line detail ({ shape, stops }) into the form geoBuild expects.
export function routeFromDetail(detail) {
  if (!detail?.stops?.length) return null;
  const stops = detail.stops
    .filter((s) => s.hasLocation)
    .map((s, i) => ({ q: Number.isFinite(s.order) ? s.order : i + 1, k: String(s.code), n: s.name, lat: s.lat, lng: s.lng }));
  if (stops.length < 2) return null;
  return { path: detail.shape || [], stops };
}

// Dead reckoning between EGO's position batches: the bus keeps moving along the road at
// its measured speed (for at most PRED_MAX seconds and never past its next stop), and a
// new fix is blended in by decaying the difference instead of jumping.
export const PRED_MAX = 16;

export function trackS(tr, now) {
  const dt = Math.max(0, (now - tr.t0) / 1000);
  const truth = Math.min(tr.s + tr.v * Math.min(dt, PRED_MAX), Math.max(tr.s, tr.cap));
  if (tr.hold != null) {
    if (truth >= tr.hold) tr.hold = null;
    else return tr.hold; // we were a bit ahead: wait for the bus instead of reversing
  }
  return truth + tr.off0 * Math.exp(-dt / 0.6);
}

// New track after a matched fix. `cur` is where the marker is drawn right now (s along
// the same route) or null.
export function newTrack(mt, speedKmh, cur, now, { smooth = true } = {}) {
  let v = Math.max(0, Math.min(25, Number.isFinite(mt.v) ? mt.v : (speedKmh || 0) / 3.6)) * 0.9;
  if ((speedKmh || 0) < 2 && v < 1) v = 0;
  const cap = mt.nextIdx >= 0 ? mt.g.stopS[mt.nextIdx] + 25 : mt.g.len;
  const tr = { g: mt.g, s: mt.s, v, cap, t0: now, off0: 0, hold: null };
  if (cur != null && smooth) {
    const diff = cur - mt.s;
    if (diff > 0 && diff < 80 && v > 0) tr.hold = cur;
    else if (Math.abs(diff) < 2500) tr.off0 = diff;
  }
  return tr;
}
