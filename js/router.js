const routes = [];

export function route(pattern, name) {
  const keys = [];
  const re = new RegExp(`^${pattern.replace(/\/:([a-z]+)/gi, (_, k) => { keys.push(k); return '/([^/]+)'; })}/?$`, 'i');
  routes.push({ re, keys, name });
}

export function parse(hash = location.hash) {
  const raw = hash.replace(/^#/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs));
  for (const r of routes) {
    const m = r.re.exec(path);
    if (m) {
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      return { name: r.name, params, query, path };
    }
  }
  return { name: 'notfound', params: {}, query, path };
}

export function navigate(hash, { replace = false } = {}) {
  const target = hash.startsWith('#') ? hash : `#${hash}`;
  if (replace) {
    history.replaceState(null, '', target);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else if (location.hash === target) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    location.hash = target;
  }
}

export function setQuery(patch) {
  const current = parse();
  const query = { ...current.query, ...patch };
  for (const k of Object.keys(query)) if (query[k] === null || query[k] === undefined || query[k] === '') delete query[k];
  const qs = new URLSearchParams(query).toString();
  history.replaceState(null, '', `#${current.path}${qs ? `?${qs}` : ''}`);
}
