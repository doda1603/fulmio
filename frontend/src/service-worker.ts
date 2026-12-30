/// <reference lib="WebWorker" />
/// <reference path="./env.d.ts" />
declare const self: ServiceWorkerGlobalScope;

import { clientsClaim } from 'workbox-core';
import { PrecacheController, PrecacheRoute } from 'workbox-precaching';
import { registerRoute, NavigationRoute, setCatchHandler } from 'workbox-routing';
import { CacheFirst, NetworkFirst, NetworkOnly, StaleWhileRevalidate } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { API_ORIGIN } from './lib/addresses';
import { expiredPrecacheKeys, fillPrecache } from './lib/pwa/precache';
import { ACCOUNT_CACHES } from './lib/pwa/accountData';
import { neverCached } from './lib/pwa/apiRoutes';
import { isDone, showBadge } from './lib/pwa/notices';
import { notificationOf, ownPath, pickPage, type WorkerMessage } from './lib/pwa/pushWorker';

// Global catch handler for failed requests (network errors, timeouts, etc.)
setCatchHandler(async ({ request }) => {
  // For API requests that fail completely, return a graceful error response
  if (request.url.includes('/api/')) {
    return new Response(
      JSON.stringify({ 
        error: 'offline', 
        message: 'Keine Internetverbindung',
        offline: true 
      }),
      { 
        status: 503,
        headers: { 'Content-Type': 'application/json' }
      }
    );
  }
  
  // For other requests, return a generic offline response
  return Response.error();
});

// Immediately take control. An open page keeps running on its old files (see below) and decides
// itself when to reload, see lib/pwa/appUpdate.ts.
self.skipWaiting();
clientsClaim();

// The page asks which build is in charge to notice that it is outdated itself.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'VERSION') event.ports[0]?.postMessage(__BUILD__);
});

// Injected at build time
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
let manifest = self.__WB_MANIFEST;
if (!manifest || !Array.isArray(manifest)) {
  manifest = [];
}
const precache = new PrecacheController();
precache.addToCacheList(manifest);
const precacheName = precache.strategy.cacheName;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(precacheName);
      await fillPrecache(precache.getURLsToCacheKeys(), cache, (url, init) => fetch(url, init));
      await precache.install(event);
    })()
  );
});

// Workbox would delete everything that is not part of the new version. Open pages still need the
// version before, so its cache keys are written down here and its files go one update later.
const GENERATION_CACHE = 'precache-generation';
const GENERATION_KEY = '/__precache-generation';

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const notes = await caches.open(GENERATION_CACHE);
      const note = await notes.match(GENERATION_KEY);
      const previous = note ? new Set<string>(await note.json()) : null;
      const current = new Set(precache.getURLsToCacheKeys().values());

      const cache = await caches.open(precacheName);
      const cached = (await cache.keys()).map((request) => request.url);
      await Promise.all(expiredPrecacheKeys(cached, current, previous).map((key) => cache.delete(key)));
      await notes.put(GENERATION_KEY, new Response(JSON.stringify([...current])));
    })()
  );
});

registerRoute(new PrecacheRoute(precache));

// Files of the version before, for pages that were open during the update
registerRoute(
  ({ url }) => url.origin === self.location.origin && url.pathname.startsWith('/_app/immutable/'),
  async ({ request }) => (await caches.match(request.url, { cacheName: precacheName })) ?? fetch(request)
);

// Navigation handling: serve app shell for all routes (full offline support)
// In dev mode, index.html may not be precached, so we handle this gracefully
let appShellHandler: ReturnType<PrecacheController['createHandlerBoundToURL']> | null = null;
try {
  appShellHandler = precache.createHandlerBoundToURL('/index.html');
} catch {
  // In dev mode, precaching may not be available
}

registerRoute(
  new NavigationRoute(async ({ request, url, event }) => {
    // Exclude API from navigation handling
    if (url.pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ error: 'not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }

    // Try precached app shell first (production)
    if (appShellHandler) {
      try {
        // Without the event Workbox throws, and every page but the start page needed the network.
        return await appShellHandler({ request, url, event });
      } catch {
        // Fall through to network/cache fallbacks
      }
    }

    // Fallback: try network first (dev mode or precache miss)
    try {
      const networkResponse = await fetch(request);
      return networkResponse;
    } catch {
      // Network failed, try cache
      const cache = await caches.open('workbox-precache-v2');
      const cachedResponse = await cache.match('/index.html');
      if (cachedResponse) {
        return cachedResponse;
      }
      // Ultimate fallback: minimal offline page. Nothing here knows the language of the app, only that of the browser
      const german = self.navigator.language.startsWith('de');
      return new Response(
        `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Fulmio Offline</title></head><body style="font-family:system-ui;display:flex;justify-content:center;align-items:center;height:100vh;margin:0;background:#1e293b;color:white"><div style="text-align:center"><h1>Fulmio</h1><p>${german ? 'Offline - Bitte prüfe deine Internetverbindung' : 'Offline - Please check your internet connection'}</p><button onclick="location.reload()" style="margin-top:20px;padding:10px 20px;background:#3b82f6;color:white;border:none;border-radius:8px;cursor:pointer">${german ? 'Erneut versuchen' : 'Try again'}</button></div></body></html>`,
        { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }
  }, {
    // The licenses are files of their own, opened in a tab (/lizenzen)
    denylist: [/\.txt$/]
  })
);

// RUNTIME CACHING - Full offline support for all API endpoints
// Caches with answers for the signed-in account take their name from ACCOUNT_CACHES:
// logout and a change of account clear exactly those (lib/pwa/accountData.ts).

// What must always be fresh, see lib/pwa/apiRoutes.ts. Must precede every route with a cache.
registerRoute(({ url }) => neverCached(url.pathname), new NetworkOnly());

// Changes to the shopping list are not handled here: the page queues and sends them itself
// (lib/shoppingQueue.ts). Safari has no background sync, and a second queue would send twice.

// Points and statistics of the shopping list may be a little old
registerRoute(
  ({ url, request }) => url.pathname === '/api/shopping-list/stats' && request.method === 'GET',
  new NetworkFirst({
    cacheName: ACCOUNT_CACHES.shoppingList,
    networkTimeoutSeconds: 5,
    plugins: [
      new ExpirationPlugin({ maxEntries: 5, maxAgeSeconds: 60 * 60 * 24 }) // 24 hours
    ]
  })
);

// Courses - cache for offline viewing
registerRoute(
  ({ url, request }) => url.pathname.startsWith('/api/courses') && request.method === 'GET',
  new NetworkFirst({
    cacheName: ACCOUNT_CACHES.courses,
    networkTimeoutSeconds: 3,
    plugins: [
      new ExpirationPlugin({ maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 }) // 24 hours
    ]
  })
);

// Favorites - cache for offline viewing
registerRoute(
  ({ url, request }) => url.pathname.startsWith('/api/favorites') && request.method === 'GET',
  new NetworkFirst({
    cacheName: ACCOUNT_CACHES.favorites,
    networkTimeoutSeconds: 3,
    plugins: [
      new ExpirationPlugin({ maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 }) // 24 hours
    ]
  })
);

// Weather API endpoint - short cache for fresh data
registerRoute(
  ({ url, request }) => 
    url.pathname === '/api/weather' && 
    request.method === 'GET',
  new NetworkFirst({
    cacheName: 'backend-weather-cache',
    networkTimeoutSeconds: 5,
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 15 * 60 }) // 15 minutes
    ]
  })
);

// Fallback for other API GET requests - try network first, then cache
registerRoute(
  ({ url, request }) => 
    url.origin === self.location.origin && 
    url.pathname.startsWith('/api/') && 
    request.method === 'GET',
  new NetworkFirst({
    cacheName: ACCOUNT_CACHES.apiFallback,
    networkTimeoutSeconds: 5,
    plugins: [
      new ExpirationPlugin({ maxEntries: 50, maxAgeSeconds: 60 * 60 }) // 1 hour
    ]
  })
);

// GET requests to the API on a host of its own, the one lib/config.ts uses
const apiHost = new URL(import.meta.env.VITE_API_URL || API_ORIGIN, self.location.origin).origin;
registerRoute(
  ({ url, request }) => 
    url.origin === apiHost &&
    url.pathname.startsWith('/api/') &&
    request.method === 'GET',
  new NetworkFirst({
    cacheName: ACCOUNT_CACHES.prodApi,
    networkTimeoutSeconds: 5,
    plugins: [
      new ExpirationPlugin({ maxEntries: 100, maxAgeSeconds: 60 * 60 }) // 1 hour
    ]
  })
);

// Non-GET API requests that aren't already handled - NetworkOnly
registerRoute(
  ({ url, request }) => 
    url.origin === self.location.origin && 
    url.pathname.startsWith('/api/') &&
    request.method !== 'GET',
  new NetworkOnly()
);

// Elevation tiles for the mountains of the weather page (lib/weather/world/elevationTiles.ts).
// They never change, and places close to each other share them.
registerRoute(
  ({ url }) => url.hostname === 's3.amazonaws.com' && url.pathname.startsWith('/elevation-tiles-prod/'),
  new CacheFirst({
    cacheName: 'terrain-tiles',
    // CacheFirst only keeps status 200, so no error page ends up in the cache.
    plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 14 * 24 * 60 * 60, purgeOnQuotaError: true })]
  })
);

// Weather API: NetworkFirst with short TTL to ensure fresh data
// StaleWhileRevalidate caused stale data issues in PWA mode
registerRoute(
  /^https:\/\/api\.open-meteo\.com\//,
  new NetworkFirst({
    cacheName: 'weather-api-cache',
    networkTimeoutSeconds: 5,
    plugins: [new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 15 * 60 })] // 15 minutes
  })
);

// Air Quality API: same treatment as weather
registerRoute(
  /^https:\/\/air-quality-api\.open-meteo\.com\//,
  new NetworkFirst({
    cacheName: 'air-quality-cache',
    networkTimeoutSeconds: 5,
    plugins: [new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 15 * 60 })] // 15 minutes
  })
);

// Marine API (tides, waves)
registerRoute(
  /^https:\/\/marine-api\.open-meteo\.com\//,
  new NetworkFirst({
    cacheName: 'marine-api-cache',
    networkTimeoutSeconds: 5,
    plugins: [new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 20 * 60 })] // 20 minutes
  })
);

// Push messages, see lib/pwa/pushWorker.ts
const openPages = () => self.clients.matchAll({ includeUncontrolled: true, type: 'window' });

self.addEventListener('push', (event) => {
  const { title, options, count, waiting } = notificationOf(event.data?.text());
  const { test } = options.data;
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      if (count !== null) await showBadge(self.navigator, count);
      // The one moment a device in a pocket can tidy up what has been read elsewhere
      for (const notice of waiting ? await self.registration.getNotifications() : []) {
        if (notice.tag !== options.tag && isDone(notice.tag, waiting!, false)) notice.close();
      }
      if (!test) return;
      for (const page of await openPages()) page.postMessage({ type: 'PUSH_TEST', mark: test } satisfies WorkerMessage);
    })()
  );
});

/** The browser has replaced the subscription. Only a page is signed in: an open one does it now, otherwise the next start. */
self.addEventListener('pushsubscriptionchange', (event) => {
  (event as ExtendableEvent).waitUntil(
    openPages().then((pages) => {
      for (const page of pages) page.postMessage({ type: 'PUSH_CHANGED' } satisfies WorkerMessage);
    })
  );
});

/** Asks an open page to show the address itself, a reload would end a running call. False if it does not answer. */
function openInPage(page: Client, url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => resolve(true);
    setTimeout(() => resolve(false), 2000);
    page.postMessage({ type: 'OPEN', url } satisfies WorkerMessage, [port2]);
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = ownPath(event.notification.data?.url);
  event.waitUntil(
    (async () => {
      const page = pickPage(await openPages(), url);
      if (!page) return void (await self.clients.openWindow(url));
      try {
        // First of all: the permission to do so ends shortly after the tap
        await page.focus();
        if (!(await openInPage(page, url))) await page.navigate(url);
      } catch {
        await self.clients.openWindow(url);
      }
    })()
  );
});
