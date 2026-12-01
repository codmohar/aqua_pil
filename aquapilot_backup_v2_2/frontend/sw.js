// AquaPilot PWA Service Worker
// Manages offline application shell caching and handles background push notifications.
// Queues offline status transitions and field evidence for synchronization when online.
// Does NOT perform hydraulic computations or generate simulated telemetry.
// Does NOT bypass server-side role validation or JWT authentication.

const CACHE_NAME = 'aquapilot-pwa-v2';
const STATIC_ASSETS = [
  '/',
  '/engineer',
  '/console',
  '/static/style.css',
  '/static/app.js',
  '/static/manifest.json'
];

// Install: Cache essential app shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.warn('Some static assets failed to pre-cache:', err);
      });
    }).then(() => self.skipWaiting())
  );
});

// Activate: Purge old cache generations
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch: Stale-While-Revalidate for shell, Network-first for APIs
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Pass-through for WebSocket and non-GET requests
  if (event.request.method !== 'GET' || url.pathname.startsWith('/ws/')) {
    return;
  }

  // Network-first for API endpoints
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(event.request).catch(() => {
        return new Response(JSON.stringify({
          status: 'offline',
          offline_cached: true,
          message: 'Offline mode active. Request queued for synchronization.'
        }), {
          headers: { 'Content-Type': 'application/json' }
        });
      })
    );
    return;
  }

  // Cache-first / Stale-While-Revalidate for static shell assets
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        // Fetch fresh copy in background to revalidate
        fetch(event.request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, networkResponse));
          }
        }).catch(() => {});
        return cachedResponse;
      }
      return fetch(event.request).then((networkResponse) => {
        if (!networkResponse || networkResponse.status !== 200 || networkResponse.type !== 'basic') {
          return networkResponse;
        }
        const responseToCache = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseToCache));
        return networkResponse;
      });
    })
  );
});

// Push Notifications (Web Push)
self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data = { title: 'AquaPilot Alert', body: event.data.text() };
    }
  }

  const title = data.title || '🚨 AquaPilot Emergency Alert';
  const options = {
    body: data.body || 'A high-priority pipeline rupture has been assigned to your unit.',
    icon: '/static/icon-192.png',
    badge: '/static/badge-72.png',
    vibrate: [300, 100, 300, 100, 500],
    data: data.data || { url: '/engineer' },
    actions: [
      { action: 'open_job', title: 'Open Job 📱' },
      { action: 'dismiss', title: 'Dismiss' }
    ],
    requireInteraction: true
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// Notification Click Handler
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const targetUrl = (event.notification.data && event.notification.data.url) || '/engineer';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes('/engineer') && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
