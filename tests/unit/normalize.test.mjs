import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  rows, normalizeStop, normalizeLine, normalizeLineDetail, parseRouteShape, normalizeTimetable,
  nextDepartureIndex, groupByHour, parseScheduleText, parseFeatures, mergeStopBoard, normalizeArrival,
  normalizeAnnouncement, mentionedLines, normalizePlan, parseLineType,
} from '../../js/api/normalize.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'));

test('normalizeStop parses a stop with location', () => {
  const s = normalizeStop(rows(fixture('durak'))[0]);
  assert.equal(s.code, '51008');
  assert.equal(s.name, 'Kemal Sonunur Parkı');
  assert.equal(s.lat, 39.998367);
  assert.equal(s.lng, 32.621544);
  assert.ok(s.hasLocation);
  assert.match(s.address, /Etimesgut/);
});

test('nearby stops carry distance and line list', () => {
  const list = rows(fixture('yakin')).map(normalizeStop);
  assert.ok(list.length > 10);
  const kizilay = list.find((s) => s.code === '12224');
  assert.equal(kizilay.distance, 102);
  assert.deepEqual(kizilay.lines.slice(0, 2), ['220-7', '297-7']);
});

test('line types map operators and modes', () => {
  assert.deepEqual(parseLineType('EGO, OTOBÜS'), { operator: 'EGO', mode: 'bus', label: 'EGO otobüsü' });
  assert.equal(parseLineType('ÖHO, OTOBÜS').label, 'Özel halk otobüsü');
  assert.equal(parseLineType('METRO, METRO').mode, 'metro');
  assert.equal(parseLineType('ANKARAY, ANKARAY').mode, 'ankaray');
  assert.equal(parseLineType('BANLİYO, BANLİYO').mode, 'rail');
  const lines = rows(fixture('hatlar')).map(normalizeLine);
  assert.ok(lines.some((l) => l.mode === 'metro'));
  assert.equal(lines[0].code, '101');
  assert.equal(lines[0].durationMin, 73);
});

test('line detail: stops ordered, route shape parsed, timetable by day', () => {
  const d = normalizeLineDetail(fixture('hatbilgi'));
  assert.equal(d.line.code, '413');
  assert.equal(d.line.note, '', 'placeholder note is dropped');
  assert.equal(d.stops.length, 75);
  assert.equal(d.stops[0].order, 1);
  assert.ok(d.shape.length > 100);
  const [lat, lng] = d.shape[0];
  assert.ok(lat > 39 && lat < 41 && lng > 32 && lng < 34, 'shape is [lat, lng] in Ankara');
  assert.deepEqual(Object.keys(d.timetable).sort(), ['CUMARTESİ', 'HAFTA İÇİ', 'PAZAR']);
  assert.equal(d.timetable['HAFTA İÇİ'][0].hh, '06');
  assert.equal(d.today, 'PAZAR');
});

test('parseRouteShape skips junk', () => {
  assert.deepEqual(parseRouteShape('32.8,39.9,0 bad 0,0,0 32.9,40.0,0'), [[39.9, 32.8], [40.0, 32.9]]);
  assert.deepEqual(parseRouteShape(undefined), []);
});

test('timetable helpers', () => {
  const t = normalizeTimetable([
    { tur: 'PAZAR', saat: '8', dakika: '5', detay: '-' },
    { tur: 'PAZAR', saat: '07', dakika: '41', detay: '' },
    { tur: 'PAZAR', saat: '07', dakika: '11', detay: 'Körüklü' },
  ]);
  assert.deepEqual(t.PAZAR.map((d) => `${d.hh}:${d.mm}`), ['07:11', '07:41', '08:05']);
  assert.equal(t.PAZAR[0].note, 'Körüklü');
  assert.equal(nextDepartureIndex(t.PAZAR, 7 * 60 + 30), 1);
  assert.equal(nextDepartureIndex(t.PAZAR, 23 * 60), -1);
  assert.deepEqual(groupByHour(t.PAZAR).map((g) => [g.hh, g.items.length]), [['07', 2], ['08', 1]]);
  assert.ok(fixture('gecis2').table.length > 5);
});

test('schedule texts of rows without a live bus', () => {
  assert.deepEqual(parseScheduleText('Sonraki Hareket Saati İlk Duraktan\n16:10 / 41 dk Sonra'),
    { status: 'next', time: '16:10', inMin: 41, text: 'Sonraki Hareket Saati İlk Duraktan 16:10 / 41 dk Sonra' });
  assert.equal(parseScheduleText('Sonraki Hareket Saati İlk Duraktan\n23:35 / 7 sa 56 dk Sonra').inMin, 7 * 60 + 56);
  assert.equal(parseScheduleText('Bugün İçin Son Hareket Saati\n15:35').status, 'last');
  assert.equal(parseScheduleText('Bugün İçin Son Hareket Saati\n15:35').time, '15:35');
  assert.equal(parseScheduleText('Hattın Bugün İçin Başka Servisi Yok').status, 'none');
});

test('vehicle features', () => {
  assert.deepEqual(parseFeatures('Körüklü‚ Engelli'), { articulated: true, accessible: true, airConditioned: false, bike: false });
  assert.equal(parseFeatures('').accessible, false);
});

test('mergeStopBoard joins live buses with predictions', () => {
  const board = mergeStopBoard(fixture('otobusler'), fixture('arrivals'));
  assert.ok(board.live.length >= 3);
  for (let i = 1; i < board.live.length; i++) assert.ok(board.live[i - 1].etaSec <= board.live[i].etaSec, 'sorted by ETA');
  const first = board.live[0];
  assert.ok(first.plate.startsWith('06 '));
  assert.ok(first.lastSignal instanceof Date);
  assert.ok(Number.isFinite(first.stopsAway));
  const withPrediction = board.live.filter((v) => v.prediction);
  assert.ok(withPrediction.length >= 3);
  assert.ok(withPrediction.every((v) => v.prediction.vehicleId === v.vehicleId));
  const codes = board.scheduled.map((s) => s.lineCode);
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(board.lines.length >= 4);
});

test('mergeStopBoard works without predictions', () => {
  const board = mergeStopBoard(fixture('otobusler'), null);
  assert.ok(board.live.length > 0);
  assert.ok(board.live.every((v) => v.prediction === null));
  assert.deepEqual(mergeStopBoard(null, null), { live: [], scheduled: [], lines: [], predictionSource: null });
});

test('normalizeArrival repairs mojibake and maps confidence', () => {
  const a = normalizeArrival({ routeId: '580', busId: '09-662', remainingMinutes: 8, delayMinutes: 9.2, delayText: '15+', reason: 'Operasyonel yoÄŸunluk', confidence: 'düşük', estimatedArrival: '2026-12-06T12:38:15.1Z' });
  assert.equal(a.reason, 'Operasyonel yoğunluk');
  assert.equal(a.confidence, 'low');
  assert.equal(a.delayCapped, true);
  assert.ok(a.estimated instanceof Date);
});

test('announcements and mentioned lines', () => {
  const list = rows(fixture('duyurular')).map(normalizeAnnouncement);
  assert.ok(list.length > 3);
  assert.match(list[0].date, /^\d{2}\.\d{2}\.\d{4}$/);
  assert.equal(list[0].kind, 'Haber');
  assert.deepEqual(mentionedLines('351 VE 358 NUMARALI OTOBÜS HATLARI'), ['351', '358']);
  assert.deepEqual(mentionedLines('542-1 HATTI'), ['542-1']);
});

test('normalizePlan builds itineraries with transit legs', () => {
  const plan = normalizePlan(fixture('plan'));
  assert.equal(plan.ok, true);
  assert.equal(plan.walkOnly, false);
  assert.ok(plan.itineraries.length >= 2);
  const it = plan.main;
  const transit = it.legs.filter((l) => l.type === 'transit');
  assert.equal(transit[0].lineCode, '641');
  assert.equal(transit[0].mode, 'bus');
  assert.equal(transit[0].board.name, 'Eryaman 4.Etap Parkı');
  assert.equal(transit[1].mode, 'metro');
  assert.equal(transit[2].sameStationTransfer, true);
  assert.ok(it.legs[0].from && it.legs[0].from.lng > 32);
  assert.ok(Object.keys(plan.groups).includes('fastest'));
  assert.equal(new Set(plan.itineraries.map((i) => i.signature)).size, plan.itineraries.length);
});

test('normalizePlan reports failures', () => {
  const plan = normalizePlan({ success: false, message: 'No feasible transit itinerary found.', legs: [] });
  assert.equal(plan.ok, false);
  assert.match(plan.message, /No feasible/);
});
