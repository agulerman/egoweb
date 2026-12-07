export class TransportError extends Error {
  constructor(kind, message, { status, cause } = {}) {
    super(message);
    this.name = 'TransportError';
    this.kind = kind;
    this.status = status;
    if (cause) this.cause = cause;
  }
}

export const MESSAGES = {
  network: 'Sunucuya ulaşılamadı. İnternet bağlantını kontrol edip tekrar dene.',
  timeout: 'Sunucu zamanında yanıt vermedi. Biraz sonra tekrar dene.',
  rate: 'Çok sık istek gönderildi. Ortak bağlantının dakikalık sınırı doldu, birkaç saniye içinde yeniden denenecek.',
  upstream: 'EGO sunucusu şu an hata veriyor. Biraz sonra tekrar dene.',
  parse: 'EGO\'dan beklenmeyen bir yanıt geldi.',
  unsupported: 'Bu özellik kendi bağlantı sunucunu gerektiriyor. Ayarlar sayfasından kurabilirsin.',
};

export function messageFor(error) {
  if (error instanceof TransportError) return error.message || MESSAGES[error.kind];
  return MESSAGES.network;
}

export function createRateLimiter({ capacity, windowMs, now = () => Date.now() }) {
  let tokens = capacity;
  let last = now();
  const refill = () => {
    const t = now();
    tokens = Math.min(capacity, tokens + ((t - last) / windowMs) * capacity);
    last = t;
  };
  return {
    reserve() {
      refill();
      tokens -= 1;
      return tokens >= 0 ? 0 : Math.ceil((-tokens / capacity) * windowMs);
    },
    release() {
      tokens = Math.min(capacity, tokens + 1);
    },
    get available() { refill(); return Math.max(0, Math.floor(tokens)); },
  };
}

const JINA = 'https://r.jina.ai/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseJsonBody(text) {
  const body = String(text ?? '').replace(/^﻿/, '').trim();
  const attempt = (s) => {
    try { return { ok: true, value: JSON.parse(s) }; } catch { return { ok: false }; }
  };
  if (body.startsWith('{') || body.startsWith('[')) {
    const r = attempt(body);
    if (r.ok) return r.value;
  }
  const marker = body.indexOf('Markdown Content:');
  if (marker >= 0) {
    const rest = body.slice(marker + 'Markdown Content:'.length).trim();
    const r = attempt(rest);
    if (r.ok) return r.value;
  }
  const first = body.search(/[{[]/);
  if (first >= 0) {
    const r = attempt(body.slice(first));
    if (r.ok) return r.value;
  }
  throw new TransportError('parse', MESSAGES.parse);
}

export function stripJinaEnvelope(text) {
  const body = String(text ?? '');
  const marker = body.indexOf('Markdown Content:');
  return (marker >= 0 ? body.slice(marker + 'Markdown Content:'.length) : body).trim();
}

export function createTransport({
  fetchImpl = (...args) => fetch(...args),
  getSettings,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  now = () => Date.now(),
  timeoutMs = 15000,
} = {}) {
  const memory = new Map();
  const inflight = new Map();
  const jinaLimiter = createRateLimiter({ capacity: 18, windowMs: 60000, now });
  const listeners = new Set();

  const settings = () => (getSettings ? getSettings() : { proxyMode: 'jina', customProxy: '' });

  function proxied(url) {
    const { proxyMode, customProxy } = settings();
    if (proxyMode === 'custom' && customProxy) {
      return { url: `${customProxy.replace(/\/+$/, '')}/?url=${encodeURIComponent(url)}`, mode: 'custom' };
    }
    if (proxyMode === 'direct') return { url, mode: 'direct' };
    return { url: JINA + url, mode: 'jina' };
  }

  function cacheGet(key, ttlMs) {
    if (!ttlMs) return undefined;
    const hit = memory.get(key);
    if (hit && now() - hit.t < ttlMs) return hit.data;
    if (storage) {
      try {
        const stored = JSON.parse(storage.getItem(`egoweb:cache:${key}`) || 'null');
        if (stored && now() - stored.t < ttlMs) {
          memory.set(key, stored);
          return stored.data;
        }
      } catch {}
    }
    return undefined;
  }

  function cacheSet(key, data, persist) {
    const entry = { t: now(), data };
    memory.set(key, entry);
    if (persist && storage) {
      try { storage.setItem(`egoweb:cache:${key}`, JSON.stringify(entry)); } catch {}
    }
  }

  function emit(event) {
    for (const fn of listeners) fn(event);
  }

  async function rawRequest(url, { method = 'GET', body, fresh, as }) {
    const target = proxied(url);
    if (method !== 'GET' && target.mode === 'jina') {
      throw new TransportError('unsupported', MESSAGES.unsupported);
    }
    if (target.mode === 'jina') {
      const waitMs = jinaLimiter.reserve();
      if (waitMs > 30000) {
        jinaLimiter.release();
        throw new TransportError('rate', MESSAGES.rate);
      }
      if (waitMs > 0) {
        emit({ type: 'throttled', waitMs });
        await sleep(waitMs);
      }
    }
    const headers = {};
    if (target.mode === 'jina' && fresh) headers['X-No-Cache'] = 'true';
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(target.url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
    } catch (cause) {
      const kind = cause?.name === 'AbortError' ? 'timeout' : 'network';
      throw new TransportError(kind, MESSAGES[kind], { cause });
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 429) throw new TransportError('rate', MESSAGES.rate, { status: 429 });
    const text = await res.text();
    if (!res.ok) {
      if (as === 'json' && res.status >= 400 && res.status < 500) {
        try { return parseJsonBody(text); } catch {}
      }
      throw new TransportError('upstream', MESSAGES.upstream, { status: res.status });
    }
    return as === 'text' ? stripJinaEnvelope(text) : parseJsonBody(text);
  }

  async function withRetry(fn, retries) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (err) {
        const retryable = err instanceof TransportError && (err.kind === 'network' || err.kind === 'timeout' || (err.kind === 'upstream' && err.status >= 500));
        if (!retryable || attempt >= retries) throw err;
        await sleep(600 * 2 ** attempt);
      }
    }
  }

  function request(url, opts = {}) {
    const { ttlMs = 0, persist = false, method = 'GET', body, as = 'json', retries = 1 } = opts;
    const fresh = opts.fresh ?? !ttlMs;
    const key = method === 'GET' ? url : `${method} ${url} ${JSON.stringify(body)}`;
    const cached = method === 'GET' ? cacheGet(key, ttlMs) : undefined;
    if (cached !== undefined) return Promise.resolve(cached);
    if (inflight.has(key)) return inflight.get(key);

    const promise = withRetry(() => rawRequest(url, { method, body, fresh, as }), retries)
      .then((data) => {
        if (ttlMs && method === 'GET') cacheSet(key, data, persist);
        emit({ type: 'ok' });
        return data;
      })
      .catch((err) => {
        emit({ type: 'error', error: err });
        throw err;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, promise);
    return promise;
  }

  return {
    request,
    supportsPost: () => proxied('x').mode !== 'jina',
    mode: () => proxied('x').mode,
    budget: () => (proxied('x').mode === 'jina' ? jinaLimiter.available : Infinity),
    onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    clearCache() {
      memory.clear();
      if (!storage) return;
      const keys = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith('egoweb:cache:')) keys.push(k);
      }
      keys.forEach((k) => storage.removeItem(k));
    },
  };
}
