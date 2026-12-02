// 앱 파일만 캐시(오프라인에서도 열림). 바이비트 요청은 캐시하지 않는다.
const VERSION = 'bd-1.4.1';
const ASSETS = [
  './', './index.html', './app.css', './manifest.webmanifest',
  './js/app.js', './js/state.js', './js/store.js', './js/bybit.js', './js/engine.js', './js/actions.js',
  './js/strategy.js', './js/ind.js', './js/chart.js', './js/office.js', './js/officeview.js', './js/analysis.js', './js/paper.js',
  './fonts/Galmuri11.woff2', './fonts/Galmuri11-Bold.woff2',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-512-maskable.png', './icons/apple-touch-icon-180.png', './icons/favicon-32.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('bd-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('message', (e) => { if (e.data === 'skip') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || e.request.method !== 'GET') return;
  // 앱 파일: 네트워크 먼저(최신), 안 되면 캐시
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request).then((m) => m || caches.match('./index.html'))),
  );
});
