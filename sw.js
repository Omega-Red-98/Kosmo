/**
 * sw.js — Versioned Service Worker for Kosmo Living Dashboard.
 *
 * Bump APP_VERSION whenever you push CSS, JS, HTML, or icon updates to GitHub.
 * Chrome on Windows and Android will install the new worker and trigger the
 * in-app "New update available — Tap to refresh" banner cleanly.
 */

const APP_VERSION = 'v1.3.0';
const CACHE_NAME = `kosmo-living-dashboard-${APP_VERSION}`;
const FONT_CACHE_NAME = 'kosmo-fonts-v1';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './config.js',
  './storage.js',
  './app.js',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_ASSETS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                (key.startsWith('kosmo-living-dashboard-') && key !== CACHE_NAME) ||
                (key.startsWith('kosmo-fonts-') && key !== FONT_CACHE_NAME)
            )
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

/**
 * Caching strategies:
 * 1. fonts.googleapis.com: Stale-While-Revalidate in FONT_CACHE_NAME
 * 2. fonts.gstatic.com: Cache-First in FONT_CACHE_NAME (immutable font binaries)
 * 3. Same-origin app shell (HTML/CSS/JS/JSON/icons): Network-First with cache fallback
 * 4. Other cross-origin requests (e.g. YouTube embeds, external images): pass through
 */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Editorial Google Font stylesheets: Stale-While-Revalidate
  if (url.origin === 'https://fonts.googleapis.com') {
    event.respondWith(
      caches.open(FONT_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && (response.ok || response.type === 'opaque')) {
              cache.put(request, response.clone()).catch(() => {});
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        const fresh = await networkPromise;
        return fresh || new Response('', { status: 504 });
      })
    );
    return;
  }

  // Editorial Google Font binaries (.woff2): Cache-First
  if (url.origin === 'https://fonts.gstatic.com') {
    event.respondWith(
      caches.open(FONT_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response && (response.ok || response.type === 'opaque')) {
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        } catch {
          return new Response('', { status: 504 });
        }
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  const isNavigation = request.mode === 'navigate';
  const isShellAsset =
    isNavigation ||
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.json') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('/');

  if (!isShellAsset) return;

  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
          const responseClone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(request, responseClone).catch(() => {});
          });
        }
        return networkResponse;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (isNavigation) {
          const fallbackIndex = await caches.match('./index.html');
          if (fallbackIndex) return fallbackIndex;
        }
        return new Response('Offline — cached shell unavailable.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
  );
});
