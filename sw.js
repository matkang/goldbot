// 앱 파일만 캐시(오프라인에서도 열림). 바이비트 요청은 캐시하지 않는다.
// 캐시 이름 앞글자 gd- — 같은 사이트의 바이트데스크(bd-) 저장본은 건드리지 않음. 예전 Gold Bot 저장본(goldbot-…)은 지움
const VERSION = 'gd-1.3.9';
const ASSETS = [
  './', './index.html', './app.css', './manifest.webmanifest',
  './js/app.js', './js/state.js', './js/store.js', './js/bybit.js', './js/engine.js', './js/actions.js',
  './js/strategy.js', './js/ind.js', './js/chart.js', './js/office.js', './js/officeview.js', './js/analysis.js', './js/paper.js', './js/sync.js', './js/backtest.js', './js/closewatch.js', './js/cloud.js', './js/sfx.js', './js/keyvault.js', './js/guide.js', './privacy.html',
  './fonts/Galmuri11.woff2', './fonts/Galmuri11-Bold.woff2',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-512-maskable.png', './icons/apple-touch-icon-180.png', './icons/favicon-32.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => (k.startsWith('gd-') && k !== VERSION) || k.startsWith('goldbot-')).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('message', (e) => { if (e.data === 'skip') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || e.request.method !== 'GET') return;
  // 앱 파일: 항상 서버에 최신인지 물어봄(브라우저 10분 캐시 무시), 인터넷이 없으면 저장본
  const req = e.request.mode === 'navigate'
    ? new Request(url.href, { cache: 'no-cache', credentials: 'same-origin' })
    : new Request(e.request, { cache: 'no-cache' });
  e.respondWith(
    fetch(req).then((r) => {
      // 주소 뒤 ?…(Google 로그인에서 돌아올 때 code 등)는 저장 안 함 — 매번 새 저장본이 쌓이지 않게
      if (r.ok && !url.search) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((m) => m || caches.match('./index.html'))),
  );
});

// 알림을 누르면 앱으로
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => (cs[0] ? cs[0].focus() : self.clients.openWindow('./'))));
});
