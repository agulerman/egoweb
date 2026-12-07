import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, titleCase, fixMojibake, escapeHtml, num } from '../../js/lib/text.js';
import { parseEgoDateTime, countdown, countdownParts, dayTypeFor, clock, ago, hmToMinutes, istanbulParts } from '../../js/lib/time.js';
import { html, raw } from '../../js/lib/html.js';
import { distance, formatDistance } from '../../js/lib/geo.js';

test('fold makes Turkish search accent- and case-insensitive', () => {
  assert.equal(fold('KIZILAY'), 'kizilay');
  assert.equal(fold('Kızılay'), 'kizilay');
  assert.equal(fold('İŞÇİ BLOKLARI'), 'isci bloklari');
  assert.equal(fold('Göksu-Mh.'), 'goksu mh');
  assert.equal(fold(null), '');
});

test('titleCase handles Turkish letters, codes and abbreviations', () => {
  assert.equal(titleCase('KEMAL SONUNUR PARKI'), 'Kemal Sonunur Parkı');
  assert.equal(titleCase('(ÖHO) ALTINPARK-ÇANKAYA'), '(ÖHO) Altınpark-Çankaya');
  assert.equal(titleCase('İSTASYON VE AŞTİ'), 'İstasyon ve AŞTİ');
  assert.equal(titleCase('M1 BATIKENT'), 'M1 Batıkent');
  assert.equal(titleCase('Already Mixed'), 'Already Mixed');
});

test('fixMojibake repairs cp1252-decoded UTF-8 and leaves good text alone', () => {
  assert.equal(fixMojibake('Operasyonel yoÄŸunluk'), 'Operasyonel yoğunluk');
  assert.equal(fixMojibake('dÃ¼ÅŸÃ¼k'), 'düşük');
  assert.equal(fixMojibake('düÅŸÃ¼k'), 'düÅŸÃ¼k', 'mixed text that cannot be re-decoded is left as is');
  assert.equal(fixMojibake('Yoğun'), 'Yoğun');
  assert.equal(fixMojibake(''), '');
  assert.equal(fixMojibake(undefined), undefined);
});

test('escapeHtml and the html template escape interpolations', () => {
  assert.equal(escapeHtml('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  const name = '<img onerror=alert(1)>';
  assert.equal(String(html`<p>${name}</p>`), '<p>&lt;img onerror=alert(1)&gt;</p>');
  assert.equal(String(html`<ul>${['a', 'b'].map((x) => html`<li>${x}</li>`)}</ul>`), '<ul><li>a</li><li>b</li></ul>');
  assert.equal(String(html`${null}${false}${undefined}${raw('<b>ok</b>')}`), '<b>ok</b>');
});

test('num tolerates strings and dashes', () => {
  assert.equal(num('39.92'), 39.92);
  assert.equal(num('12,5'), 12.5);
  assert.equal(num('-'), null);
  assert.equal(num(''), null);
  assert.equal(num('abc'), null);
});

test('EGO dates are Istanbul time (UTC+3)', () => {
  const d = parseEgoDateTime('06.12.2026 15:28:43');
  assert.equal(d.toISOString(), '2026-12-06T12:28:43.000Z');
  assert.equal(parseEgoDateTime('garbage'), null);
  assert.equal(clock(d), '15:28');
});

test('countdown formats', () => {
  assert.equal(countdown(20), 'Geliyor');
  assert.equal(countdown(60), '1 dk');
  assert.equal(countdown(3442), '57 dk');
  assert.equal(countdown(4320), '1 sa 12 dk');
  assert.equal(countdown(7200), '2 sa');
  assert.deepEqual(countdownParts(480), { value: '8', unit: 'dk' });
  assert.deepEqual(countdownParts(null), { value: '–', unit: '' });
});

test('day type uses Ankara calendar', () => {
  assert.equal(dayTypeFor(new Date('2026-12-06T12:00:00Z')), 'PAZAR');
  assert.equal(dayTypeFor(new Date('2026-12-05T12:00:00Z')), 'CUMARTESİ');
  assert.equal(dayTypeFor(new Date('2026-12-07T12:00:00Z')), 'HAFTA İÇİ');
  assert.equal(dayTypeFor(new Date('2026-12-05T22:30:00Z')), 'PAZAR');
  assert.equal(istanbulParts(new Date('2026-12-05T22:30:00Z')).minutesOfDay, 90);
});

test('misc time helpers', () => {
  assert.equal(hmToMinutes('07:41'), 461);
  assert.equal(hmToMinutes('x'), null);
  const now = Date.parse('2026-12-06T12:00:00Z');
  assert.equal(ago(new Date(now - 2000), now), 'şimdi');
  assert.equal(ago(new Date(now - 30000), now), '30 sn önce');
  assert.equal(ago(new Date(now - 180000), now), '3 dk önce');
});

test('distance helpers', () => {
  const kizilay = { lat: 39.9208, lng: 32.8541 };
  const ulus = { lat: 39.9420, lng: 32.8547 };
  const m = distance(kizilay, ulus);
  assert.ok(m > 2300 && m < 2400, `got ${m}`);
  assert.equal(formatDistance(102), '100 m');
  assert.equal(formatDistance(2357), '2,4 km');
});
