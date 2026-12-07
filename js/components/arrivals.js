import { html } from '../lib/html.js';
import { clock, countdownParts, countdown } from '../lib/time.js';
import { icon, plate, signalAge } from './ui.js';

export function liveEta(vehicle, fetchedAt, now = Date.now()) {
  if (vehicle.etaSec === null || vehicle.etaSec === undefined) return null;
  const elapsed = fetchedAt ? (now - fetchedAt.getTime()) / 1000 : 0;
  return Math.max(0, vehicle.etaSec - elapsed);
}

export function delayStatus(prediction) {
  if (!prediction || prediction.delayMin === null) return null;
  const d = prediction.delayMin;
  if (d >= 2) {
    const n = prediction.delayCapped ? `${Math.round(d)}+` : String(Math.round(d));
    return { cls: 'status-late', text: `${n} dk gecikmeli` };
  }
  if (d <= -2) return { cls: 'status-early', text: `${Math.round(-d)} dk erken` };
  return { cls: 'status-ontime', text: 'Zamanında' };
}

const CONFIDENCE_TEXT = { high: 'Tahmin güveni yüksek', medium: 'Tahmin güveni orta', low: 'Tahmin güveni düşük' };

export function confidenceMeter(level) {
  if (!level) return '';
  return html`<span class="confidence" data-level="${level}" role="img" aria-label="${CONFIDENCE_TEXT[level]}" title="${CONFIDENCE_TEXT[level]}"><i></i><i></i><i></i></span>`;
}

export function featureIcons(features) {
  if (!features) return '';
  return html`<span class="feature-icons">
    ${features.accessible ? icon('wheelchair', { label: 'Engelli erişimine uygun' }) : ''}
    ${features.articulated ? icon('bendy', { label: 'Körüklü otobüs' }) : ''}
  </span>`;
}

export function etaBlock(seconds) {
  const p = countdownParts(seconds);
  const now = seconds !== null && seconds < 45;
  return html`<span class="arrival-eta ${now ? 'eta-now' : ''}" data-eta>
    <span class="eta-value">${p.value}</span>${p.unit ? html`<span class="eta-unit">${p.unit}</span>` : ''}
  </span>`;
}

function stopsAwayText(n) {
  if (n === null || n === undefined) return '';
  if (n === 0) return 'Durağa geldi';
  if (n === 1) return '1 durak önce';
  return `${n} durak önce`;
}

export function liveRow(v, { fetchedAt, now = Date.now(), expanded = false, stopCode } = {}) {
  const eta = liveEta(v, fetchedAt, now);
  const delay = delayStatus(v.prediction);
  const sig = signalAge(v.lastSignal, now);
  const etaText = countdown(eta);
  const label = `${v.lineCode} ${v.lineName}, ${etaText}${delay ? `, ${delay.text}` : ''}`;
  return html`<li class="arrival" data-vehicle="${v.vehicleId}">
    <button class="arrival-main" type="button" data-action="toggle-vehicle" data-id="${v.vehicleId}"
            aria-expanded="${expanded ? 'true' : 'false'}" aria-label="${label}">
      ${plate(v.lineCode)}
      <span class="arrival-body">
        <span class="arrival-dest">${v.lineName}</span>
        <span class="arrival-meta">
          ${delay ? html`<span class="status ${delay.cls}">${delay.text}</span>` : ''}
          ${v.stopsAway !== null ? html`<span class="status status-quiet">${stopsAwayText(v.stopsAway)}</span>` : ''}
          ${sig && sig.stale ? html`<span class="status status-warn">${icon('signal')}${sig.text}</span>` : ''}
          ${featureIcons(v.features)}
        </span>
      </span>
      ${etaBlock(eta)}
    </button>
    ${expanded ? vehicleDetail(v, { now, stopCode, eta }) : ''}
  </li>`;
}

export function vehicleDetail(v, { now = Date.now(), stopCode, eta } = {}) {
  const sig = signalAge(v.lastSignal, now);
  const p = v.prediction;
  const arrivalAt = eta !== null && eta !== undefined ? new Date(now + eta * 1000) : null;
  return html`<div class="arrival-detail">
    <dl class="facts">
      ${arrivalAt ? html`<div><dt>Tahmini varış</dt><dd>${clock(arrivalAt)}</dd></div>` : ''}
      ${p && p.scheduled ? html`<div><dt>Planlanan</dt><dd>${clock(p.scheduled)}</dd></div>` : ''}
      <div><dt>Plaka</dt><dd>${v.plate || '–'}</dd></div>
      <div><dt>Araç no</dt><dd>${v.vehicleId}</dd></div>
      ${v.speed !== null ? html`<div><dt>Hız</dt><dd>${Math.round(v.speed)} km/sa</dd></div>` : ''}
      ${sig ? html`<div><dt>Son konum</dt><dd>${clock(v.lastSignal)} <span class="muted">(${sig.text.replace('Konum ', '')})</span></dd></div>` : ''}
      ${p && p.confidence ? html`<div><dt>Tahmin</dt><dd>${confidenceMeter(p.confidence)} ${{ high: 'Güvenilir', medium: 'Orta', low: 'Belirsiz' }[p.confidence]}</dd></div>` : ''}
      ${p && p.reason ? html`<div><dt>Durum</dt><dd>${p.reason}</dd></div>` : ''}
      ${v.featuresText ? html`<div><dt>Araç</dt><dd>${v.featuresText}</dd></div>` : ''}
    </dl>
    <div class="actions">
      <button class="btn btn-sm" type="button" data-action="show-vehicle" data-id="${v.vehicleId}">${icon('map')} Haritada göster</button>
      <button class="btn btn-sm" type="button" data-action="alarm" data-line="${v.lineCode}" data-id="${v.vehicleId}">${icon('bell')} Alarm kur</button>
      <a class="btn btn-sm" href="#/hat/${encodeURIComponent(v.lineCode)}">Hat bilgisi</a>
      ${stopCode ? html`<button class="btn btn-sm" type="button" data-action="stop-times" data-line="${v.lineCode}">${icon('clock')} Bu duraktaki saatler</button>` : ''}
    </div>
  </div>`;
}

export function scheduleText(s) {
  if (s.status === 'next') return `İlk duraktan ${s.time}`;
  if (s.status === 'last') return s.time ? `Son sefer ${s.time}` : 'Son sefer geçti';
  if (s.status === 'none') return 'Bugün sefer yok';
  return s.text;
}

export function scheduleRow(s) {
  const sub = s.status === 'next' && s.inMin !== null ? `${countdown(s.inMin * 60)} sonra` : '';
  return html`<a class="pending-row" href="#/hat/${encodeURIComponent(s.lineCode)}">
    ${plate(s.lineCode)}
    <span class="pending-name">${s.lineName}</span>
    <span class="pending-text"><span>${scheduleText(s)}</span>${sub ? html`<span class="eta-sub">${sub}</span>` : ''}</span>
  </a>`;
}
