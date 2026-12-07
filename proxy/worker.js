const UPSTREAM_ORIGIN = 'https://egocptsrvand.ego.gov.tr';
const ALLOWED_PATHS = [
  /^\/hibrit\/(act|action|srv|duyuru)\.asp$/i,
  /^\/api\/arrivals$/,
  /^\/v1\/route\/compute$/,
];
const MAX_BODY = 4096;

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-No-Cache',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function reply(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
}

export default {
  async fetch(request, env = {}) {
    const requestOrigin = request.headers.get('Origin') || '';
    const allowed = String(env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean);
    const allowOrigin = allowed.includes('*') ? '*' : allowed.includes(requestOrigin) ? requestOrigin : null;
    const cors = corsHeaders(allowOrigin || 'null');

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!allowOrigin) return reply({ error: 'Bu site için izin yok.' }, 403, cors);
    if (request.method !== 'GET' && request.method !== 'POST') return reply({ error: 'Yalnızca GET ve POST.' }, 405, cors);

    let target;
    try {
      target = new URL(new URL(request.url).searchParams.get('url') || '');
    } catch {
      return reply({ error: 'url parametresi gerekli.' }, 400, cors);
    }
    if (target.origin !== UPSTREAM_ORIGIN || !ALLOWED_PATHS.some((re) => re.test(target.pathname))) {
      return reply({ error: 'Bu adrese izin verilmiyor.' }, 403, cors);
    }

    const init = {
      method: request.method,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EGOWEB/1.0)', Accept: 'application/json, text/html;q=0.9' },
      redirect: 'follow',
    };
    if (request.method === 'POST') {
      const body = await request.text();
      if (body.length > MAX_BODY) return reply({ error: 'İstek çok büyük.' }, 413, cors);
      init.body = body;
      init.headers['Content-Type'] = 'application/json';
    }

    let upstream;
    try {
      upstream = await fetch(target.toString(), init);
    } catch {
      return reply({ error: 'EGO sunucusuna ulaşılamadı.' }, 502, cors);
    }
    const headers = new Headers(cors);
    headers.set('Content-Type', upstream.headers.get('Content-Type') || 'application/json; charset=utf-8');
    headers.set('Cache-Control', 'no-store');
    return new Response(upstream.body, { status: upstream.status, headers });
  },
};
