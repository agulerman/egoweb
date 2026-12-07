const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

export function distance(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function formatDistance(m) {
  if (m === null || m === undefined || !Number.isFinite(m)) return '';
  if (m < 950) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km`;
}

export class LocationError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function currentPosition({ timeout = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new LocationError('unsupported', 'Tarayıcın konum özelliğini desteklemiyor.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      (err) => {
        const messages = {
          1: 'Konum izni verilmedi. Tarayıcı ayarlarından bu siteye konum izni verebilir ya da haritadan bir nokta seçebilirsin.',
          2: 'Konumun bulunamadı. Wi‑Fi açıksa tekrar dene ya da haritadan bir nokta seç.',
          3: 'Konum çok geç geldi. Tekrar dene.',
        };
        reject(new LocationError(err.code === 1 ? 'denied' : 'unavailable', messages[err.code] || messages[2]));
      },
      { enableHighAccuracy: true, timeout, maximumAge: 30000 },
    );
  });
}

export const ANKARA = { lat: 39.9208, lng: 32.8541 };
