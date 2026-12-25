/* 足球预测 PWA service worker v207：
   - HTML 外壳与拆分后的 CSS/JS（含 intel_module.js）、crests.json、zh_dict.json 走 stale-while-revalidate：缓存秒开、后台静默更新
   - matches.json / live_now.json / intel.json / version.json 网络优先保新鲜并回写缓存兜底离线
   - 其余同源静态资源网络优先、失败回退缓存 */
const CACHE = 'football-predictor-v207';
const CORE = [
  './',
  './index.html',
  './css/app.css?v=20261225-207',
  './js/zh_translator.js?v=20261225-207',
  './js/cn_dict.js?v=20261225-207',
  './js/intel_module.js?v=20261225-207',
  './js/app_core.js?v=20261225-207',
  './js/views_detail.js?v=20261225-207',
  './js/views_news.js?v=20261225-207',
  './js/views_xg.js?v=20261225-207',
  './js/fp_alerts.js?v=20261225-207',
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
  if (url.pathname.endsWith('calculator.html') || url.pathname.endsWith('/calculator')) return;
  const isDoc = event.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
  const isStaticShell = url.pathname.endsWith('.css') || url.pathname.endsWith('.js') || url.pathname.endsWith('crests.json') || url.pathname.endsWith('zh_dict.json');
  if (isDoc || isStaticShell) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(event.request, { ignoreSearch: isDoc }) || (isDoc ? await cache.match('./index.html', { ignoreSearch: true }) : null);
      const net = fetch(event.request).then(res => {
        if (res && res.ok && !res.redirected) cache.put(event.request, res.clone()).catch(() => {});
        return res;
      }).catch(() => null);
      if (hit) { event.waitUntil(net); return hit; }
      const res = await net;
      if (!res) return Response.error();
      if (res.redirected) {
        return new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
      }
      return res;
    })());
    return;
  }
  if (
    url.pathname.endsWith('matches.json') ||
    url.pathname.endsWith('live_now.json') ||
    url.pathname.endsWith('intel.json') ||
    url.pathname.endsWith('version.json')
  ) {
    event.respondWith(
      fetch(event.request)
        .then(res => {
          if (res && res.ok && !res.redirected) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(event.request, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(event.request, { ignoreSearch: true }))
    );
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then(res => {
        if (res && res.ok && !res.redirected) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(event.request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});

/* ---------- v200 后台 Web Push（由 Cloudflare 中继 functions/api/push 下发） ---------- */
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; }
  catch (e) { try { data = { title: '足球预测', body: event.data ? event.data.text() : '' }; } catch (e2) { data = {}; } }
  const title = data.title || '⚽ 足球预测提醒';
  const opts = {
    body: data.body || '',
    tag: data.tag || 'fp-push',
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    data: { url: data.url || './#/live' },
    requireInteraction: false
  };
  event.waitUntil(self.registration.showNotification(title, opts));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || './#/live';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { try { await c.navigate(target); return c.focus(); } catch (e) {} } }
    if (self.clients.openWindow) return self.clients.openWindow(target);
  })());
});
self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil((async () => { try { await self.registration.pushManager.subscribe({ userVisibleOnly: true }); } catch (e) {} })());
});
