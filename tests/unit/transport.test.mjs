import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTransport, createRateLimiter, parseJsonBody, stripJinaEnvelope, TransportError } from '../../js/api/transport.js';

function fakeResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => body };
}

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

test('parseJsonBody handles raw JSON and jina envelopes', () => {
  assert.deepEqual(parseJsonBody('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonBody('Title: \n\nURL Source: x\n\nMarkdown Content:\n{"table":[]}'), { table: [] });
  assert.throws(() => parseJsonBody('<html>nope</html>'), (e) => e instanceof TransportError && e.kind === 'parse');
});

test('stripJinaEnvelope keeps only the content', () => {
  assert.equal(stripJinaEnvelope('Title: \n\nURL Source: u\n\nMarkdown Content:\nHello\n\nWorld'), 'Hello\n\nWorld');
  assert.equal(stripJinaEnvelope('plain'), 'plain');
});

test('rate limiter spaces out bursts', () => {
  let t = 0;
  const lim = createRateLimiter({ capacity: 3, windowMs: 60000, now: () => t });
  assert.equal(lim.reserve(), 0);
  assert.equal(lim.reserve(), 0);
  assert.equal(lim.reserve(), 0);
  assert.equal(lim.reserve(), 20000, 'fourth request waits one refill period');
  assert.equal(lim.reserve(), 40000);
  t = 60000;
  assert.equal(lim.available, 1);
});

test('jina mode prefixes the URL and asks for fresh data on live calls', async () => {
  const calls = [];
  const tr = createTransport({
    fetchImpl: async (url, init) => { calls.push({ url, init }); return fakeResponse('{"ok":1}'); },
    getSettings: () => ({ proxyMode: 'jina' }),
    storage: null,
  });
  await tr.request('https://egocptsrvand.ego.gov.tr/x?a=1', { fresh: true });
  assert.equal(calls[0].url, 'https://r.jina.ai/https://egocptsrvand.ego.gov.tr/x?a=1');
  assert.equal(calls[0].init.headers['X-No-Cache'], 'true');
  assert.equal(tr.supportsPost(), false);
  await assert.rejects(tr.request('https://e/x', { method: 'POST', body: {} }), (e) => e.kind === 'unsupported');
});

test('custom proxy mode encodes the target and supports POST', async () => {
  const calls = [];
  const tr = createTransport({
    fetchImpl: async (url, init) => { calls.push({ url, init }); return fakeResponse('{"ok":1}'); },
    getSettings: () => ({ proxyMode: 'custom', customProxy: 'https://p.example.workers.dev/' }),
    storage: null,
  });
  await tr.request('https://e/v1/route/compute', { method: 'POST', body: { a: 1 } });
  assert.equal(calls[0].url, 'https://p.example.workers.dev/?url=https%3A%2F%2Fe%2Fv1%2Froute%2Fcompute');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.body, '{"a":1}');
  assert.equal(calls[0].init.headers['X-No-Cache'], undefined);
});

test('TTL cache, persistence and in-flight de-duplication', async () => {
  let n = 0;
  let t = 0;
  const storage = memoryStorage();
  const tr = createTransport({
    fetchImpl: async () => { n++; return fakeResponse(`{"n":${n}}`); },
    getSettings: () => ({ proxyMode: 'direct' }),
    storage,
    now: () => t,
  });
  const [a, b] = await Promise.all([tr.request('u', { ttlMs: 1000, persist: true }), tr.request('u', { ttlMs: 1000, persist: true })]);
  assert.equal(n, 1, 'identical concurrent requests share one fetch');
  assert.deepEqual(a, b);
  await tr.request('u', { ttlMs: 1000 });
  assert.equal(n, 1, 'served from cache');
  assert.ok(storage.getItem('egoweb:cache:u'));
  t = 2000;
  await tr.request('u', { ttlMs: 1000 });
  assert.equal(n, 2, 'expired entry refetched');
  tr.clearCache();
  assert.equal(storage.getItem('egoweb:cache:u'), null);
});

test('errors are typed: 429 is rate, 5xx retried then upstream', async () => {
  const tr429 = createTransport({ fetchImpl: async () => fakeResponse('busy', 429), getSettings: () => ({ proxyMode: 'direct' }), storage: null });
  await assert.rejects(tr429.request('u'), (e) => e.kind === 'rate');

  let n = 0;
  const tr500 = createTransport({ fetchImpl: async () => { n++; return fakeResponse('err', 503); }, getSettings: () => ({ proxyMode: 'direct' }), storage: null });
  await assert.rejects(tr500.request('u', { retries: 1 }), (e) => e.kind === 'upstream' && e.status === 503);
  assert.equal(n, 2, 'retried once');

  const trNet = createTransport({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); }, getSettings: () => ({ proxyMode: 'direct' }), storage: null });
  await assert.rejects(trNet.request('u', { retries: 0 }), (e) => e.kind === 'network');
});

test('4xx JSON bodies are returned for the planner to explain', async () => {
  const tr = createTransport({
    fetchImpl: async () => fakeResponse('{"title":"validation","status":400}', 400),
    getSettings: () => ({ proxyMode: 'direct' }),
    storage: null,
  });
  assert.deepEqual(await tr.request('u', { method: 'POST', body: {} }), { title: 'validation', status: 400 });
});
