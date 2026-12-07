import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeLineDetail } from '../../js/api/normalize.js';
import { geoBuild, geoAt, geoMatch, routeFromDetail, trackS, newTrack, PRED_MAX } from '../../js/lib/route-match.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'));
const route = routeFromDetail(normalizeLineDetail(fixture('hatbilgi')));
const g = geoBuild(route.path, route.stops);

// move a point `m` metres sideways from the road at distance s
function offRoad(s, m) {
  const a = geoAt(g, s);
  const rad = ((a.brg + 90) * Math.PI) / 180;
  return { lat: a.lat + (Math.cos(rad) * m) / 110540, lng: a.lng + (Math.sin(rad) * m) / (111320 * Math.cos((a.lat * Math.PI) / 180)) };
}
const busAt = (s, extra = {}) => {
  const i = [...g.stopS].findIndex((x) => x > s) - 1;
  const st = g.stops[Math.max(0, i)];
  return { ...offRoad(s, 0), stopCode: st.k, stopSeq: st.q, speedKmh: 30, heading: NaN, t: 1000, ...extra };
};

test('routeFromDetail keeps located stops in order', () => {
  assert.ok(route.path.length > 10);
  assert.equal(route.stops.length, 75);
  for (let i = 1; i < route.stops.length; i++) assert.ok(route.stops[i].q > route.stops[i - 1].q);
});

test('stops are placed along the path in route order', () => {
  assert.ok(g.len > 1000);
  let backwards = 0;
  for (let i = 1; i < g.stopS.length; i++) if (g.stopS[i] < g.stopS[i - 1] - 1) backwards++;
  assert.equal(backwards, 0);
  assert.ok(g.stopS.every(Number.isFinite));
});

test('a GPS fix beside the road is snapped onto it', () => {
  const s = (g.stopS[10] + g.stopS[11]) / 2;
  const mt = geoMatch(g, busAt(s, offRoad(s, 30)), null);
  assert.equal(mt.off, false);
  assert.ok(Math.abs(mt.s - s) < 40, `s ${mt.s} vs ${s}`);
  assert.ok(Math.abs(mt.d - 30) < 5, `d ${mt.d}`);
  assert.equal(mt.nextIdx, 11);
  assert.ok(mt.distNext > 0);
});

test('small backwards GPS jitter does not move the bus back', () => {
  const s = (g.stopS[20] + g.stopS[21]) / 2;
  const first = geoMatch(g, busAt(s, { t: 1000 }), null);
  const second = geoMatch(g, busAt(s - 60, { t: 16000, stopCode: first.base >= 0 ? g.stops[first.base].k : undefined }), first);
  assert.ok(second.s >= first.s, `${second.s} < ${first.s}`);
});

test('speed along the road comes from successive fixes', () => {
  const s = (g.stopS[30] + g.stopS[31]) / 2 - 100;
  const a = geoMatch(g, busAt(s, { t: 1000, speedKmh: 0 }), null);
  const b = geoMatch(g, busAt(s + 150, { t: 16000, stopCode: g.stops[a.base].k, stopSeq: g.stops[a.base].q, speedKmh: 0 }), a);
  assert.ok(b.v > 3 && b.v < 15, `v ${b.v}`); // ~10 m/s
});

test('a bus far from its route is marked off-route', () => {
  const mt = geoMatch(g, { lat: 39.80, lng: 32.60, speedKmh: 20, heading: NaN, t: 1 }, null);
  assert.equal(mt.off, true);
});

test('dead reckoning moves forward, stops at the next stop, and caps prediction time', () => {
  const s = g.stopS[40] - 300;
  const mt = { ...geoMatch(g, busAt(s), null), g };
  mt.v = 10;
  const tr = newTrack(mt, 36, null, 0);
  assert.ok(trackS(tr, 5000) > tr.s + 30);
  assert.ok(trackS(tr, 60000) <= g.stopS[mt.nextIdx] + 25 + 1e-6);
  const free = { ...tr, cap: Infinity };
  assert.equal(trackS(free, (PRED_MAX + 30) * 1000), trackS(free, PRED_MAX * 1000));
});

test('a new fix slightly behind the drawn bus waits instead of reversing', () => {
  const s = g.stopS[50] - 200;
  const mt = { ...geoMatch(g, busAt(s), null), g, v: 8 };
  const tr = newTrack(mt, 30, s + 40, 0);
  assert.equal(tr.hold, s + 40);
  assert.equal(trackS(tr, 1000), s + 40); // holds
  assert.ok(trackS(tr, 10000) > s + 40); // then carries on once the truth catches up
});

test('a fix far from the drawn bus blends in instead of jumping', () => {
  const s = g.stopS[50] - 200;
  const mt = { ...geoMatch(g, busAt(s), null), g, v: 0 };
  const tr = newTrack(mt, 0, s - 500, 0);
  assert.equal(trackS(tr, 0), s - 500);
  assert.ok(Math.abs(trackS(tr, 5000) - s) < 1);
});
