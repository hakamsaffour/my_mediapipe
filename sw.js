// Offline support. App files: network first (so updates arrive), cache as fallback.
// MediaPipe runtime and models (versioned CDN and model bucket URLs): cache first.
const APP = 'vs-app-v10', ASSETS = 'vs-assets-v1';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'icons/icon-192.png',
  'js/app.js', 'js/config.js', 'js/painter.js', 'js/hands.js', 'js/body.js', 'js/face.js', 'js/game.js', 'js/scene.js', 'js/trainer.js', 'js/cursor.js',
  'js/games/bubble.js', 'js/games/slice.js', 'js/games/piano.js', 'js/games/racer.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== APP && k !== ASSETS).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const heavy = /cdn\.jsdelivr\.net|storage\.googleapis\.com|fonts\.(googleapis|gstatic)\.com/.test(url.host) || /\/(lib|models)\//.test(url.pathname);
  if (heavy) {
    e.respondWith(caches.open(ASSETS).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok || res.type === 'opaque') c.put(e.request, res.clone());
      return res;
    }));
  } else if (url.origin === location.origin) {
    e.respondWith(fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(APP).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request)));
  }
});
