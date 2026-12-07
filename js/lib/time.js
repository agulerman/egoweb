export const TZ = 'Europe/Istanbul';
const OFFSET = '+03:00';

export function parseEgoDateTime(value) {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const [, d, mo, y, h, mi, s = '00'] = m;
  const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${h.padStart(2, '0')}:${mi}:${s}${OFFSET}`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function istanbulParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hour12: false, weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  const hour = Number(get('hour')) % 24;
  return {
    year: Number(get('year')), month: Number(get('month')), day: Number(get('day')),
    hour, minute: Number(get('minute')), second: Number(get('second')),
    weekday: get('weekday'),
    minutesOfDay: hour * 60 + Number(get('minute')),
  };
}

export function dayTypeFor(date = new Date()) {
  const wd = istanbulParts(date).weekday;
  if (wd === 'Sat') return 'CUMARTESİ';
  if (wd === 'Sun') return 'PAZAR';
  return 'HAFTA İÇİ';
}

export function clock(date) {
  if (!date) return '';
  return new Intl.DateTimeFormat('tr-TR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

export function countdown(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '';
  if (seconds < 45) return 'Geliyor';
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 60) return `${totalMin} dk`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m ? `${h} sa ${m} dk` : `${h} sa`;
}

export function countdownParts(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return { value: '–', unit: '' };
  if (seconds < 45) return { value: 'Geliyor', unit: '' };
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 100) return { value: String(totalMin), unit: 'dk' };
  return { value: countdown(seconds), unit: '' };
}

export function ago(date, now = Date.now()) {
  if (!date) return '';
  const s = Math.max(0, Math.round((now - date.getTime()) / 1000));
  if (s < 5) return 'şimdi';
  if (s < 60) return `${s} sn önce`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} dk önce`;
  return `${Math.round(m / 60)} sa önce`;
}

export function hmToMinutes(hm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm ?? '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
