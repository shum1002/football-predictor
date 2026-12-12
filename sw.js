/* 足球预测 PWA service worker v159（极速拆分版）：
   - HTML 外壳与拆分后的 CSS/JS、crests.json、zh_dict.json 走 stale-while-revalidate：缓存秒开、后台静默更新
   - matches.json / version.json 网络优先保新鲜
   - 其余同源静态资源网络优先、失败回退缓存 */
const CACHE = 'football-predictor-v159';
const CORE = [
  './',
  './index.html',
  './calculator.html',
  './css/app.css?v=20261212-159',
  './js/zh_translator.js?v=20261212-159',
  './js/cn_dict.js?v=20261212-159',
  './js/app_core.js?v=20261212-159',
  './js/data_leagues.js?v=20261212-159',
  './js/predict_engine.js?v=20261212-159',
  './js/views_detail.js?v=20261212-159',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const isDoc = event.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
  const isStaticShell = url.pathname.endsWith('.css') || url.pathname.endsWith('.js') || url.pathname.endsWith('crests.json') || url.pathname.endsWith('zh_dict.json');
  if (isDoc || isStaticShell) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(event.request, { ignoreSearch: isDoc }) || (isDoc ? await cache.match('./index.html', { ignoreSearch: true }) : null);
      const net = fetch(event.request).then(res => {
        if (res && res.ok) cache.put(event.request, res.clone()).catch(() => {});
        return res;
      }).catch(() => null);
      if (hit) { event.waitUntil(net); return hit; }
      const res = await net;
      return res || Response.error();
    })());
    return;
  }
  if (url.pathname.endsWith('matches.json') || url.pathname.endsWith('live_now.json') || url.pathname.endsWith('version.json')) {
    event.respondWith(fetch(event.request).catch(() => caches.match(event.request, { ignoreSearch: true })));
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(event.request, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
