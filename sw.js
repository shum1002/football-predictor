/* 足球预测 PWA service worker v58（v56 速度优化 + v57 F10 修复 + v58 ESPN 免Key 预测通道）：
   - HTML 外壳 stale-while-revalidate：先出缓存秒开、后台拉新，新版下次打开生效，不再当场强制刷新（根治开屏动画双播的一半成因）
   - matches.json / version.json 网络优先保新鲜
   - 其余同源静态资源网络优先、失败回退缓存 */
const CACHE = 'football-predictor-v58';
const CORE = ['./', './index.html', './calculator.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
    /* v56：不再 navigate 已打开页面强制刷新——新版外壳已在缓存中，下次打开自动生效 */
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const isDoc = event.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
  if (isDoc) {
    /* stale-while-revalidate：有缓存先秒出，后台更新缓存供下次打开 */
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(event.request, { ignoreSearch: true }) || await cache.match('./index.html', { ignoreSearch: true });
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
  if (url.pathname.endsWith('matches.json') || url.pathname.endsWith('version.json')) {
    /* 数据新鲜度优先：网络直达，失败才回退缓存 */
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
