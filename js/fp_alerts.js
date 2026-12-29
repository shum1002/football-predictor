/* ============================================================
 * fp_alerts.js  v205  比赛提醒 / 推送中心（含关注球队赛前伤停突发提醒）
 *  - 零后端即可用：浏览器前台提醒（页面开着时），轮询 ESPN 比分与 intel.json，
 *    对 ★关注 比赛的 开赛 / 进球 / 完赛 / 重大伤停突发 弹系统通知 + 站内 Toast。
 *  - 后台 Web Push（浏览器关闭也能收）需要 Cloudflare 免费中继：
 *    在 window.FP_PUSH_API 配置地址并部署 functions/api/push/* 后，
 *    面板会自动出现“开通后台推送”，调用 PushManager 订阅。
 * ============================================================ */
'use strict';

var FP_ALERT_LEAGUES = ['ENG.1', 'ESP.1', 'ITA.1', 'GER.1', 'FRA.1', 'UEFA.CHAMPIONS', 'UEFA.EUROPA', 'CHN.1', 'JPN.1'];
var FP_ALERT_CFG_KEY = 'fp3_alert_cfg';
var FP_ALERT_SEEN_KEY = 'fp3_alert_seen';
var FP_ALERT_FAV_KEY = 'fp3_favs';

var FPAlert = {
  cfg: { enabled: false, scope: 'fav', goals: true, kickoff: true, fulltime: true, injuries: true, bgPush: false, endpoint: '' },
  seen: {},
  timer: null,
  busy: false
};
var _fpLastIntelChk = 0;

function fpAlertLoad() {
  try { Object.assign(FPAlert.cfg, JSON.parse(localStorage.getItem(FP_ALERT_CFG_KEY) || '{}')); } catch (e) {}
  try { FPAlert.seen = JSON.parse(localStorage.getItem(FP_ALERT_SEEN_KEY) || '{}') || {}; } catch (e) { FPAlert.seen = {}; }
}
function fpAlertSaveCfg() { try { localStorage.setItem(FP_ALERT_CFG_KEY, JSON.stringify(FPAlert.cfg)); } catch (e) {} }
function fpAlertSaveSeen() {
  try {
    const keys = Object.keys(FPAlert.seen);
    if (keys.length > 400) { keys.slice(0, keys.length - 400).forEach(k => delete FPAlert.seen[k]); }
    localStorage.setItem(FP_ALERT_SEEN_KEY, JSON.stringify(FPAlert.seen));
  } catch (e) {}
}
function fpAlertNorm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, ''); }
function fpAlertBeijingDay(iso) {
  try { return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' }); } catch (e) { return ''; }
}

/* 从收藏集解析：pair 中文队对 + 直接的 espn 事件 id */
function fpAlertFavMatchers() {
  const pairs = [], espnIds = {};
  let raw = [];
  try { raw = JSON.parse(localStorage.getItem(FP_ALERT_FAV_KEY) || '[]'); } catch (e) { raw = []; }
  if (!Array.isArray(raw)) raw = [];
  raw.forEach(function (entry) {
    const s = String(entry || '');
    const m = s.match(/espn:(\d+)/i);
    if (m) espnIds[m[1]] = true;
    if (s.indexOf('pair:') === 0) {
      const parts = s.slice(5).split('|');
      if (parts.length >= 2 && parts[0] && parts[1]) {
        pairs.push({ a: parts[0], b: parts[1], day: parts[2] || '' });
      }
    }
  });
  return { pairs: pairs, espnIds: espnIds };
}

function fpAlertTeamCandidates(name) {
  const set = [];
  const push = v => { const n = fpAlertNorm(v); if (n && set.indexOf(n) < 0) set.push(n); };
  push(name);
  try { if (typeof tcn === 'function') push(tcn(name)); } catch (e) {}
  try { if (typeof tnm === 'function') push(tnm(name)); } catch (e) {}
  return set;
}

function fpAlertIsFollowed(ev, comp) {
  const mt = fpAlertFavMatchers();
  if (ev && ev.id && mt.espnIds[String(ev.id)]) return true;
  const cs = (comp && comp.competitors) || [];
  const h = cs.find(c => c.homeAway === 'home') || cs[0] || {};
  const a = cs.find(c => c.homeAway === 'away') || cs[1] || {};
  const hc = fpAlertTeamCandidates(h.team && h.team.displayName);
  const ac = fpAlertTeamCandidates(a.team && a.team.displayName);
  const day = fpAlertBeijingDay(comp && comp.date);
  for (const p of mt.pairs) {
    if (p.day && day && p.day !== day) continue;
    const hm = hc.some(x => x === p.a || x === p.b);
    const am = ac.some(x => x === p.a || x === p.b);
    if (hm && am) return true;
  }
  return false;
}

function paToast(msg) {
  let t = document.getElementById('paToast');
  if (!t) { t = document.createElement('div'); t.id = 'paToast'; t.className = 'pa-toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._tm);
  t._tm = setTimeout(function () { t.classList.remove('show'); }, 3600);
}

function fpNotify(title, body, tag) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      const n = new Notification(title, { body: body, tag: tag || ('fp' + Date.now()), icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' });
      setTimeout(function () { try { n.close(); } catch (e) {} }, 12000);
    }
  } catch (e) {}
  paToast(title + (body ? ' · ' + body : ''));
}

/* 轮询一个联赛比分板并做状态/比分跃迁检测 */
async function fpAlertPollLeague(code) {
  const url = 'https://site.api.espn.com/apis/site/v2/sports/soccer/' + code + '/scoreboard?t=' + Date.now();
  let j;
  try {
    const r = await fetch(url);
    if (!r.ok) return;
    j = await r.json();
  } catch (e) { return; }
  const evs = j.events || [];
  for (const ev of evs) {
    const comp = (ev.competitions && ev.competitions[0]) || {};
    const st = (comp.status && comp.status.type) || ev.status && ev.status.type || {};
    const state = st.state || '';
    const cs = comp.competitors || [];
    const h = cs.find(c => c.homeAway === 'home') || cs[0] || {};
    const a = cs.find(c => c.homeAway === 'away') || cs[1] || {};
    const hs = Number(h.score != null ? h.score : 0), as = Number(a.score != null ? a.score : 0);
    const followed = FPAlert.cfg.scope === 'all' ? true : fpAlertIsFollowed(ev, comp);
    if (!followed) continue;
    const id = String(ev.id);
    const prev = FPAlert.seen[id];
    const hn = (h.team && (typeof tnm === 'function' ? tnm(h.team.displayName) : h.team.displayName)) || '主队';
    const an = (a.team && (typeof tnm === 'function' ? tnm(a.team.displayName) : a.team.displayName)) || '客队';
    const label = hn + ' vs ' + an;
    if (!prev) { FPAlert.seen[id] = { hs: hs, as: as, state: state }; continue; }
    if (FPAlert.cfg.kickoff && prev.state !== 'in' && state === 'in') {
      fpNotify('⚽ 比赛开始', label, 'ko-' + id);
    }
    if (FPAlert.cfg.goals && (hs > prev.hs || as > prev.as)) {
      fpNotify('🥅 进球！' + hs + ' : ' + as, label, 'goal-' + id + '-' + hs + '-' + as);
    }
    if (FPAlert.cfg.fulltime && state === 'post' && prev.state !== 'post') {
      fpNotify('🏁 比赛结束 ' + hs + ' : ' + as, label, 'ft-' + id);
    }
    FPAlert.seen[id] = { hs: hs, as: as, state: state };
  }
}

/* v205：每 10 分钟检查一次 intel.json，对关注球队新增的高可信伤停或换帅突发推送提醒 */
async function fpAlertCheckInjuries() {
  if (!FPAlert.cfg.injuries || !window.FootballIntel) return;
  if (Date.now() - _fpLastIntelChk < 10 * 60 * 1000) return;
  _fpLastIntelChk = Date.now();
  await window.FootballIntel.load(true);
  const mt = fpAlertFavMatchers();
  const favNorms = new Set();
  mt.pairs.forEach(function (p) {
    if (p.a) favNorms.add(p.a);
    if (p.b) favNorms.add(p.b);
  });
  const teams = (window.FootballIntel.state && window.FootballIntel.state.teams) || {};
  Object.entries(teams).forEach(function (entry) {
    const teamZh = entry[0], info = entry[1];
    const matched = FPAlert.cfg.scope === 'all' || favNorms.has(fpAlertNorm(teamZh));
    if (!matched) return;
    const alerts = (info.breakingNews || []).filter(function (n) {
      return (n.confidence || '').indexOf('高可信') >= 0 || n.category === '换帅/更衣室突发';
    });
    alerts.slice(0, 2).forEach(function (n) {
      const key = 'intel:' + teamZh + '|' + String(n.title || '').slice(0, 28);
      if (FPAlert.seen[key]) return;
      FPAlert.seen[key] = { t: Date.now() };
      fpNotify('🏥 ' + teamZh + ' · ' + n.category, n.title, key);
    });
  });
}

async function fpAlertTick() {
  if (!FPAlert.cfg.enabled || FPAlert.busy) return;
  FPAlert.busy = true;
  try {
    for (const code of FP_ALERT_LEAGUES) { await fpAlertPollLeague(code); }
    await fpAlertCheckInjuries();
    fpAlertSaveSeen();
  } catch (e) {} finally { FPAlert.busy = false; }
}

function _fpAlertOnVis() { if (!document.hidden && FPAlert.cfg.enabled) fpAlertTick(); }
function fpAlertStart() {
  if (FPAlert.timer) clearInterval(FPAlert.timer);
  document.removeEventListener('visibilitychange', _fpAlertOnVis);
  fpAlertTick();
  FPAlert.timer = setInterval(fpAlertTick, 45000);
  document.addEventListener('visibilitychange', _fpAlertOnVis);
}
function fpAlertStop() {
  if (FPAlert.timer) { clearInterval(FPAlert.timer); FPAlert.timer = null; }
  document.removeEventListener('visibilitychange', _fpAlertOnVis);
}

/* ---------------- 面板 UI ---------------- */
function fpLsGet(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
function fpApiOverride() {
  // 部署 Cloudflare 中继后，可在控制台执行 localStorage.setItem('fp3_api_base','https://xxx.pages.dev') 免改代码接入
  return (fpLsGet('fp3_push_api') || fpLsGet('fp3_api_base') || '').replace(/\/$/, '');
}
function fpPushApiBase() {
  if (FPAlert.cfg.endpoint) return FPAlert.cfg.endpoint.replace(/\/$/, '');
  if (typeof window !== 'undefined' && window.FP_PUSH_API) return String(window.FP_PUSH_API).replace(/\/$/, '');
  const ov = fpApiOverride();
  if (ov) return ov;
  if (location.protocol === 'https:' && /\.pages\.dev$/.test(location.hostname)) return '';
  return '';
}

function fpCollectFavs() {
  try {
    const raw = localStorage.getItem('fp3_favs');
    if (!raw) return [];
    const p = JSON.parse(raw);
    if (Array.isArray(p)) return p.filter(Boolean);
    if (p && typeof p === 'object') return Object.keys(p);
  } catch (e) {}
  return [];
}

function fpRenderPanel() {
  const dot = document.getElementById('pushBellDot');
  if (dot) dot.classList.toggle('show', !!(FPAlert.cfg.enabled || FPAlert.cfg.bgPush));
  const status = document.getElementById('paStatus');
  const statusTxt = document.getElementById('paStatusTxt');
  const enableBtn = document.getElementById('paEnableBtn');
  const bgBox = document.getElementById('paBgBox');
  if (status && statusTxt) {
    if (FPAlert.cfg.enabled) { status.className = 'pa-status ok'; statusTxt.textContent = '前台提醒已开启（页面打开时接收进球/开赛/完赛/伤停突发）'; }
    else if ('Notification' in window && Notification.permission === 'denied') { status.className = 'pa-status warn'; statusTxt.textContent = '浏览器通知被拦截，请在站点设置里允许通知'; }
    else { status.className = 'pa-status'; statusTxt.textContent = '尚未开启提醒'; }
  }
  if (enableBtn) {
    enableBtn.textContent = FPAlert.cfg.enabled ? '关闭前台提醒' : ('Notification' in window && Notification.permission === 'granted' ? '开启前台提醒' : '授权并开启提醒');
    enableBtn.className = FPAlert.cfg.enabled ? 'pa-btn ghost' : 'pa-btn';
  }
  ['goals', 'kickoff', 'fulltime', 'injuries'].forEach(function (k) {
    const cb = document.getElementById('pa-' + k);
    if (cb) cb.checked = !!FPAlert.cfg[k];
  });
  const scope = document.getElementById('pa-scope');
  if (scope) scope.value = FPAlert.cfg.scope || 'fav';
  if (bgBox) {
    const base = fpPushApiBase();
    if (FPAlert.cfg.bgPush) { bgBox.style.display = ''; bgBox.innerHTML = '<div class="pa-status ok"><span class="dot"></span><span>后台推送已订阅，关闭页面也可接收（取决于浏览器推送服务）。</span></div>'; }
    else if (base) { bgBox.style.display = ''; bgBox.innerHTML = '<button class="pa-btn" onclick="fpBgSubscribe()">🔔 开通后台推送（Web Push）</button><div class="pa-note" style="margin-top:8px">将向 ' + xgEsc(base) + ' 订阅，密钥由中继保管。</div>'; }
    else { bgBox.style.display = ''; bgBox.innerHTML = '<div class="pa-note">🌙 <b>后台推送（关闭浏览器也能收）</b>需要自行部署 Cloudflare 推送中继并配置 <code>window.FP_PUSH_API</code> 与 VAPID 公钥，配置完成后这里会自动出现开通按钮。当前可先用上方“前台提醒”。<br><br>注：标准 Web Push 在部分国产浏览器/无代理环境可能不可用，Safari 与带代理的 Chrome/Edge 支持较好；国内离线触达后续可加 Telegram / 邮件 / 微信通道。</div>'; }
  }
}

function openPushPanel() {
  fpAlertLoad();
  fpRenderPanel();
  const m = document.getElementById('paMask');
  if (m) m.classList.add('show');
}
function closePushPanel() { const m = document.getElementById('paMask'); if (m) m.classList.remove('show'); }

async function fpEnableAlerts() {
  try {
    if (!('Notification' in window)) { paToast('当前浏览器不支持系统通知，将仅使用站内提示'); FPAlert.cfg.enabled = true; fpAlertSaveCfg(); fpAlertStart(); fpRenderPanel(); return; }
    let perm = Notification.permission;
    if (perm === 'default') perm = await Notification.requestPermission();
    if (perm === 'denied') { paToast('通知权限被拒绝，请在浏览器站点设置中开启'); fpRenderPanel(); return; }
    if (perm !== 'granted') { paToast('尚未授权通知，提醒未开启'); fpRenderPanel(); return; }
    FPAlert.cfg.enabled = true;
    fpAlertSaveCfg();
    fpAlertStart();
    fpRenderPanel();
    paToast('已开启：★关注比赛的进球/开赛/完赛与伤停突发将提醒你');
  } catch (e) { paToast('开启失败：' + (e && e.message)); }
}
function fpDisableAlerts() {
  FPAlert.cfg.enabled = false;
  fpAlertSaveCfg();
  fpAlertStop();
  fpRenderPanel();
  paToast('已关闭前台提醒');
}
function fpEnableToggle() { if (FPAlert.cfg.enabled) fpDisableAlerts(); else fpEnableAlerts(); }
function fpToggleCfg(key, el) {
  if (key === 'scope') FPAlert.cfg.scope = el.value;
  else FPAlert.cfg[key] = !!(el && el.checked);
  fpAlertSaveCfg();
}
function fpTestNotify() {
  if (!('Notification' in window)) { paToast('当前浏览器不支持系统通知'); return; }
  if (Notification.permission !== 'granted') { Notification.requestPermission().then(p => { if (p === 'granted') fpNotify('✅ 提醒测试', '如果你看到这条，说明提醒正常', 'test'); }); return; }
  fpNotify('✅ 提醒测试', '如果你看到这条，说明提醒正常', 'test');
}

function fpUrlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const b64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
  return out;
}

async function fpBgSubscribe() {
  try {
    const base = fpPushApiBase();
    if (!base && location.hostname.indexOf('pages.dev') < 0) { paToast('后台中继尚未配置'); return; }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) { paToast('当前浏览器不支持后台推送'); return; }
    let vapid = window.FP_VAPID_PUBLIC_KEY || '';
    if (!vapid) {
      const vr = await fetch(base + '/api/push/vapid');
      if (vr.ok) { const vj = await vr.json(); vapid = vj.publicKey || ''; }
    }
    if (!vapid) { paToast('中继缺少 VAPID 公钥配置'); return; }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fpUrlBase64ToUint8Array(vapid) });
    const subJson = sub.toJSON ? sub.toJSON() : sub;
    const favList = fpCollectFavs();
    const espnIds = Array.from(new Set(favList.map(function (f) {
      const m = String(f).match(/espn:(\d+)/i);
      return m ? m[1] : null;
    }).filter(Boolean)));
    const payload = {
      subscription: subJson,
      cfg: { goals: !!FPAlert.cfg.goals, kickoff: !!FPAlert.cfg.kickoff, fulltime: !!FPAlert.cfg.fulltime, scope: FPAlert.cfg.scope || 'fav' },
      favs: favList,
      espnIds: espnIds,
      ua: navigator.userAgent.slice(0, 160),
      t: Date.now()
    };
    const r = await fetch(base + '/api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    if (!r.ok) throw new Error('订阅上报失败 ' + r.status);
    FPAlert.cfg.bgPush = true;
    fpAlertSaveCfg();
    fpRenderPanel();
    paToast('后台推送已开通');
  } catch (e) { paToast('后台订阅失败：' + (e && e.message)); }
}

/* 初始化：绑定遮罩点击；恢复已开启状态（默认关闭，不在冒烟/首访时发请求） */
(function fpAlertInit() {
  try {
    fpAlertLoad();
    var done = false;
    function boot() {
      if (done) return;
      done = true;
      var m = document.getElementById('paMask');
      if (m) m.addEventListener('click', function (e) { if (e.target === m) closePushPanel(); });
      fpRenderPanel();
      if (FPAlert.cfg.enabled) fpAlertStart();
    }
    if (document.readyState !== 'loading') boot();
    else document.addEventListener('DOMContentLoaded', boot);
  } catch (e) {}
})();
