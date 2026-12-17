// SkySense Service Worker
// Estrategia: cache-first con background update (stale-while-revalidate)
// para todo el shell + Leaflet CDN + tiles de OSM.
//
// IMPORTANTE: cuando actualices el HTML, cambiá CACHE_NAME (v1 → v2)
// para que el SW nuevo descarte el cache viejo en el activate.
// Sin eso, el HTML viejo sigue sirviéndose hasta que el SW lo reemplace
// en background (que igual pasa, pero un reload puede ver contenido stale).

const CACHE_NAME = 'skysense-v1';

// Recursos que se precachean en la instalación del SW.
// Son los que garantizan que la app arranque offline.
const PRECACHE_URLS = [
  './',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  // Leaflet desde CDN: sin esto el mapa no carga offline
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];

// =====================================
// INSTALL: precachear
// =====================================
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        // Promise.all individual para que un fallo (ej. CDN caído)
        // no rompa todo el precache.
        return Promise.all(
          PRECACHE_URLS.map(url =>
            cache.add(url).catch(err => {
              console.warn('[SW] Precache falló:', url, err);
            })
          )
        );
      })
      .then(() => self.skipWaiting())
  );
});

// =====================================
// ACTIVATE: limpiar caches viejos
// =====================================
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => {
          console.log('[SW] Borrando cache viejo:', k);
          return caches.delete(k);
        })
      ))
      .then(() => self.clients.claim())
  );
});

// =====================================
// FETCH: cache-first + background update
// =====================================
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Solo manejamos: mismo origen, Leaflet CDN, tiles de OSM.
  // Todo lo demás (analytics, etc.) pasa directo a la red.
  const isTile = url.hostname === 'tile.openstreetmap.org';
  const isLeafletCDN = url.hostname === 'unpkg.com' && url.pathname.includes('/leaflet');
  const isSameOrigin = url.origin === self.location.origin;

  if (!isTile && !isLeafletCDN && !isSameOrigin) {
    return; // dejar pasar
  }

  event.respondWith(
    caches.match(request).then(cached => {
      // Cache hit → devolvemos el cacheado y actualizamos en background
      if (cached) {
        fetch(request).then(response => {
          if (response && response.ok) {
            caches.open(CACHE_NAME).then(cache => cache.put(request, response));
          }
        }).catch(() => {}); // silencioso si offline
        return cached;
      }

      // Cache miss → fetch y guardar si OK
      return fetch(request).then(response => {
        if (response && response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
        }
        return response;
      }).catch(() => {
        // Offline y no estaba en cache
        if (request.mode === 'navigate') {
          return caches.match('./').then(c =>
            c || new Response('SkySense offline: sin cache disponible. Conectate una vez y recargá.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            })
          );
        }
        return new Response('Offline', { status: 503 });
      });
    })
  );
});