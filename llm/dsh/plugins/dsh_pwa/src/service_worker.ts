export const serviceWorkerSource: string = `
const ASSET_CACHE = 'dsh-pwa-assets-v2';
const META_CACHE = 'dsh-pwa-meta-v2';
const STATE_KEY = '/__dsh_pwa_state__';
let reportedState = null;

const readReportedState = async () => {
  if (reportedState) return reportedState;
  try {
    const cache = await caches.open(META_CACHE);
    const response = await cache.match(STATE_KEY);
    if (response) return await response.json();
  } catch (error) {}
  return null;
};

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name !== ASSET_CACHE && name !== META_CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'dsh-pwa:state') return;
  reportedState = { sessionId: data.sessionId ?? null };
  const state = reportedState;
  event.waitUntil((async () => {
    const cache = await caches.open(META_CACHE);
    await cache.put(STATE_KEY, new Response(JSON.stringify(state), {
      headers: { 'content-type': 'application/json' },
    }));
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try {
    url = new URL(request.url);
  } catch (error) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.split('/').includes('assets')) return;
  event.respondWith((async () => {
    const cache = await caches.open(ASSET_CACHE);
    const cached = await cache.match(request);
    if (cached) {
      event.waitUntil(fetch(request).then((response) => {
        if (response.ok) return cache.put(request, response.clone());
        return undefined;
      }).catch(() => undefined));
      return cached;
    }
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  })());
});

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    const payload = {
      title: 'DSH',
      body: 'DSH からお知らせがあります。',
      tag: 'dsh',
      sessionId: null,
      kind: 'info',
      url: './',
    };
    try {
      const data = event.data ? event.data.json() : null;
      if (data && typeof data === 'object') Object.assign(payload, data);
    } catch (error) {}
    const state = await readReportedState();
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const visibleFocused = clients.some((client) =>
      client.focused && (client.visibilityState === undefined || client.visibilityState === 'visible'));
    const suppress = visibleFocused
      && state !== null
      && state.sessionId !== null
      && state.sessionId !== undefined
      && payload.sessionId !== null
      && payload.sessionId !== undefined
      && state.sessionId === payload.sessionId;
    if (suppress) return;
    const icon = new URL('./icon-192.png', self.registration.scope).href;
    await self.registration.showNotification(payload.title || 'DSH', {
      body: payload.body,
      tag: payload.tag,
      icon,
      badge: icon,
      data: { url: payload.url || './', sessionId: payload.sessionId ?? null },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(
    event.notification.data && event.notification.data.url ? event.notification.data.url : './',
    self.registration.scope,
  );
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = clients.find((client) => {
      try {
        return new URL(client.url).origin === target.origin;
      } catch (error) {
        return false;
      }
    });
    if (existing) {
      await existing.focus();
      if (existing.url !== target.href && typeof existing.navigate === 'function') {
        await existing.navigate(target.href);
      }
      const sessionId = event.notification.data ? event.notification.data.sessionId : undefined;
      if (typeof sessionId === 'string' && sessionId !== '' && typeof existing.postMessage === 'function') {
        existing.postMessage({ type: 'dsh-pwa:open-session', sessionId });
      }
      return;
    }
    await self.clients.openWindow(target.href);
  })());
});

self.addEventListener('pushsubscriptionchange', (event) => {
  const subscription = event.newSubscription;
  const oldEndpoint = event.oldSubscription ? event.oldSubscription.endpoint : undefined;
  event.waitUntil((async () => {
    const url = new URL('./api/pwa/subscriptions', self.registration.scope).href;
    if (oldEndpoint) {
      await fetch(url, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint: oldEndpoint }),
      }).catch(() => undefined);
    }
    if (!subscription) return;
    const json = subscription.toJSON();
    await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
    });
  })());
});
`;
