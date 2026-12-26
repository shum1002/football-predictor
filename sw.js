/* 足球预测 PWA service worker v213：
   - HTML 外壳与拆分后的 CSS/JS（含 intel_module.js）、crests.json、zh_dict.json 走 stale-while-revalidate：缓存秒开、后台静默更新
   - matches.json / live_now.json / intel.json / version.json 网络优先保新鲜并回写缓存兜底离线
   - 其余同源静态资源网络优先、失败回退缓存 */
const CACHE = 'football-predictor-v213';
const CORE = [
  './',
  './index.html',
  './css/app.css?v=20261226-213',
  './js/zh_translator.js?v=20261226-213',
  './js/cn_dict.js?v=20261226-213',
  './js/intel_module.js?v=20261226-213',
  './js/aether_adapter.js?v=20261226-213',
  './js/app_core.js?v=20261226-213',
  './js/data_leagues.js?v=20261226-213',
  './js/predict_engine.js?v=20261226-213',
  './js/views_detail.js?v=20261226-213',
  './js/views_news.js?v=20261226-213',
  './js/views_xg.js?v=20261226-213',
  './js/fp_alerts.js?v=20261226-213',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(CORE);
    // Pages 可能把 .html 重定向至无扩展名地址，计算器失败不影响主站安装。
    await cache.add('./calculator.html').catch(() => {});
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => /^football-predictor-v\d+$/.test(k) && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope)) return;
  const url = new URL(req.url);
  if (url.pathname.includes('/api/')) return;
  const isCalc = /\/calculator(?:\.html)?\/?$/.test(url.pathname);
  const isDoc = req.mode === 'navigate' || /(?:\.html|\/)$/.test(url.pathname);
  const isShell = /(?:\.css|\.js|crests\.json|zh_dict\.json)$/.test(url.pathname);
  // 只移除防缓存时间戳；不同查询及不同版本的 JS 不共用响应。
  if (url.pathname.endsWith('.json')) {
    url.searchParams.delete('t');
    url.searchParams.delete('_');
  }
  if (isDoc) url.search = '';
  const key = isCalc ? new URL('./calculator.html', self.registration.scope).href : url.href;
  const store = caches.open(CACHE);
  const reload = req.cache === 'reload' || req.cache === 'no-cache';
  const net = fetch(req, isDoc || isShell ? { cache: 'no-cache' } : {}).catch(() => null);
  // 单独保活写缓存的任务，不让客户端读取等待磁盘写入。
  event.waitUntil(net.then(async res => {
    if (!res || !res.ok || res.status === 206 || (res.redirected && !isCalc)) return;
    const copy = res.clone();
    await (await store).put(key, copy);
  }).catch(() => {}));
  event.respondWith((async () => {
    const cache = await store;
    const fromCache = () => cache.match(key);
    let res;
    if (!reload && !isCalc && (isDoc || isShell)) res = await fromCache();
    if (!res) {
      res = await net;
      if (!res || res.status >= 500) res = await fromCache() || res;
    }
    if (!res) return Response.error();
    if (res.redirected && req.redirect !== 'follow') {
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
    }
    return res;
  })());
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
