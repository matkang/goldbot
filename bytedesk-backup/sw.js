// 이전 버전 정리용 서비스워커 — 예전 앱 저장본을 지우고 스스로 해제한 뒤 화면을 새로 불러 '이전 버전' 안내를 보여줌
// 새 앱(/bytedesk/, bd-2.9.8 이상)의 저장본은 같은 사이트라도 건드리지 않음
const OLD = (k) => { const m = /^bd-(\d+)\.(\d+)\.(\d+)$/.exec(k); if (!m) return false; const v = [+m[1], +m[2], +m[3]]; return v[0] < 2 || (v[0] === 2 && (v[1] < 9 || (v[1] === 9 && v[2] < 8))); };
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const ks = await caches.keys();
    await Promise.all(ks.filter(OLD).map((k) => caches.delete(k)));
    await self.registration.unregister();
    const cs = await self.clients.matchAll({ type: 'window' });
    cs.forEach((c) => c.navigate(c.url).catch(() => {}));
  })());
});
