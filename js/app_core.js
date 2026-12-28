"use strict";
/* 最底层不可修改核心规则（LOCKED）：只允许扩展增强，不可删减或减弱排序/过滤/自检规则 */
const CORE_IMMUTABLE_RULES = Object.freeze({
  LOCKED: true,
  LIVE_SORT_TIERS: Object.freeze(["jc+bd", "jc", "bd", "normal"]),
  LIVE_PRESTIGE_SORT: true,
  TODAY_WINDOW_CST: "00:00-23:59",
  TODAY_MODES: Object.freeze({ sched: "asc_now_to_2359", done: "desc_0000_to_now" }),
  AUTONOMOUS_CADENCE: Object.freeze({ liveCrossMin: 10, hourlyAutofixMin: 60, dailyCoverageCST: "00:01", forwardDays: 2, minCoveragePct: 90 }),
  PREDICT_SCOPE: Object.freeze(["jingcai", "beidan"])
});
const API_BASE = "https://v3.football.api-sports.io";
const $ = id => document.getElementById(id);
/* Key 只保存在本机浏览器（localStorage），不写入仓库代码 */
function getKey() { try { return localStorage.getItem("fp3_apikey") || ""; } catch (e) { return ""; } }
function hasKey() { return !!getKey(); }
/* 界面语言：默认中文，可切换英文 */
let lang = "zh";
try { lang = localStorage.getItem("fp3_lang") || "zh"; } catch (e) {}
function toggleLang() {
  saveCustomForm(); /* v96：N10 切换语言会整页 reload，先存手动预测表单，否则已填内容清空 */
  lang = lang === "zh" ? "en" : "zh";
  try {
    localStorage.setItem("fp3_lang", lang);
    sessionStorage.setItem("fp3_skip_splash", "1");
    localStorage.setItem("fp3_pred_tab", (typeof reviewOpen !== "undefined" && reviewOpen) ? "past" : "today");
  } catch (e) {}
  location.reload();
}
/* v96：N10 手动预测表单持久化（fp3_custom_form）——语言切换 reload、版本自检 reload、任意刷新都不清空已填内容；恢复在 applyI18n 之后跑，覆盖掉的默认值不顶掉用户输入 */
let customRevision = 0;
function saveCustomForm() {
  customRevision++;
  const out = $("customOut");
  if (out) out.textContent = "";
  try {
    const v = id => { const el = $(id); return el ? el.value : ""; };
    localStorage.setItem("fp3_custom_form", JSON.stringify({ hn: v("pHomeName"), hgf: v("pHomeGF"), hga: v("pHomeGA"), an: v("pAwayName"), agf: v("pAwayGF"), aga: v("pAwayGA") }));
  } catch (e) {}
}
function restoreCustomForm() {
  try {
    const s = JSON.parse(localStorage.getItem("fp3_custom_form") || "null");
    if (!s) return;
    const set = (id, val) => { const el = $(id); if (el && val != null && val !== "") el.value = val; };
    set("pHomeName", s.hn); set("pHomeGF", s.hgf); set("pHomeGA", s.hga);
    set("pAwayName", s.an); set("pAwayGF", s.agf); set("pAwayGA", s.aga);
  } catch (e) {}
}
/* 深色/浅色主题：即时切换，不刷新 */
let theme = "dark";
try { theme = localStorage.getItem("fp3_theme") || document.documentElement.dataset.theme || "dark"; } catch (e) {}
function applyThemeMeta() {
  const b = $("themeBtn");
  if (b) b.textContent = theme === "dark" ? "☀️" : "🌙";
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.content = theme === "dark" ? "#0b1220" : "#f4f6fb";
}
function toggleTheme() {
  theme = theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("fp3_theme", theme); } catch (e) {}
  applyThemeMeta();
}
/* 界面中英切换：lang=en 时翻译主界面文案（球队/联赛名另由 tcn/leagueCN 翻译；竞彩表格内赔率标签暂保持中文） */
const I18N = {
  "hdrTitle": "⚽ Football Predictions · Data Hub",
  "hdrSub": "Live matches · Leagues & teams worldwide · Jingcai odds & calculator · Poisson predictions · <a href=\"#\" onclick=\"showKeySetup();return false;\">API key settings</a>",
  "tabLbLive": "Matches",
  "tabLbData": "Data",
  "tabLbJingcai": "Odds",
  "tabLbPredict": "Predict",
  "tabLbNews": "News",
  "newsPill": "Global Football News · Live Feed",
  "newsHead": "Football News. <span>Transfers, reports &amp; insights.</span>",
  "newsDesc": "Aggregated global football news from ESPN (keyless), covering top 5 leagues &amp; Champions League.",
  "ttlLive": "🔴 Live Now <span class=\"note\" id=\"liveCount\"></span>",
  "ttlToday": "📅 Today's Hot Matches",
  "btnApiSettings": "⚙️ API Settings (Key / BSD Token)",
  "btnSearchTeam": "Search",
  "ttlLeagues": "Leagues / Cups",
  "noteData": "Tap a league for standings & fixtures; search a team for its profile, form & fixtures. Data: API-Football, cached to save daily quota.",
  "backLeague": "← Back to Data",
  "backTeam": "← Back to Data",
  "backDetail": "← Back",
  "ttlJcPredict": "🎯 Jingcai Match Predictions",
  "noteJcPredict": "Fixtures without a pre-match snapshot can still be analysed locally.",
  "ttlHotPredict": "⭐ Today's Hot League Predictions",
  "noteHotPredict": "Tap any match to open its detail page with prediction, form, head-to-head & stats.",
  "ttlCustom": "Custom Match Prediction",
  "lbHomeName": "Home team",
  "lbHomeGF": "Home goals scored / match",
  "lbHomeGA": "Home goals conceded / match",
  "lbAwayName": "Away team",
  "lbAwayGF": "Away goals scored / match",
  "lbAwayGA": "Away goals conceded / match",
  "btnCustomPredict": "Predict",
  "segToday": "🎯 Today's Predictions",
  "segPast": "📚 Past Reviews",
  /* v96：N10 翻译补齐——此前只翻顶部导航与板块名，Hero 区/子标签/筛选 chips/接口设置卡片/快捷联赛入口仍是中文 */
  "heroPill": "Multi-model fusion engine · Live sync",
  "heroHead": "Football Predictions. <span>See the probabilities behind the match.</span>",
  "heroDesc": "Dixon-Coles · bivariate Poisson · negative binomial fusion, with Club Elo, Pi-Rating and live win probability.",
  "heroCtaPred": "🔮 Smart Predictions",
  "heroCtaCalc": "🧮 Parlay Calculator ›",
  "qlb39": "Premier League", "qlb140": "La Liga", "qlb135": "Serie A", "qlb78": "Bundesliga", "qlb61": "Ligue 1", "qlb2": "Champions League", "qlb169": "Chinese Super League",
  "lfIntel": "🏥 Injuries",
  "ltAll": "All", "ltLive": "Live", "ltSched": "Fixtures", "ltDone": "Results", "ltFav": "★ Following",
  "lfAll": "All matches", "lfHot": "Top Hot", "lfJc": "Jingcai matches",
  "apiTtl": "API Settings",
  "apiLbAf": "API-Football Key (details / form / predictions, free 100/day)",
  "apiLbBsd": "BSD Token (live list, free 7,500/day)",
  "apiBtnAf": "Save API-Football Key",
  "apiBtnBsd": "Save BSD Token",
  "apiNoteRec": "<b>Recommended free combo:</b> fill in the <b>BSD Token</b> first (7,500/day; CSL / J-League / top 5 leagues full coverage); with no key the app auto-falls back to the <b>ESPN public API (no key, ~1–2 min delay, incl. CSL/J1)</b> and <b>OpenLigaDB (Bundesliga open licence)</b>; API-Football (100/day) is auto-throttled to cross-checks every 15 min to save quota.",
  "dataPill": "Leagues worldwide · Four-source fallback",
  "dataHead": "Data Hub. <span>Standings, form & fixtures at a glance.</span>",
  "dataDesc": "Covers 40+ major leagues & cups, with BSD full matching and football-data + open zero-key caches.",
  "jcPill": "Jingcai odds · Market devigged view",
  "jcHead": "Odds Data. <span>Odds breakdown & parlay math.</span>",
  "jcDesc": "Live win/draw/loss devigged implied probabilities & payout rates, with a built-in multi-leg parlay calculator (data analysis only, no betting).",
  "jcHeroCalc": "🧮 Open Parlay Calculator",
  "jcHeroPred": "View model predictions ›",
  "predPill": "Pre-match · 90 minutes",
  "predHead": "Match forecast <span>· Results and scores</span>",
  "predDesc": "Compare home, draw and away probabilities, then open a fixture for a local projection."
};
const I18N_PH = { "teamSearch": "Search a team (Chinese or English, e.g. Arsenal)" };
const I18N_VAL = { "pHomeName": "Home team", "pAwayName": "Away team" };
function applyI18n() {
  if (lang !== "en") return;
  Object.keys(I18N).forEach(id => { const el = $(id); if (el) el.innerHTML = I18N[id]; });
  Object.keys(I18N_PH).forEach(id => { const el = $(id); if (el) el.placeholder = I18N_PH[id]; });
  Object.keys(I18N_VAL).forEach(id => { const el = $(id); if (el && (el.value === "主队" || el.value === "客队")) el.value = I18N_VAL[id]; });
}

/* ---------- 缓存（节省免费额度：每天约100次） ---------- */
const CKEY = "fp3cache";
function cacheGet(k, ttlMs) { try { const all = JSON.parse(localStorage.getItem(CKEY) || "{}"); const e = all[k]; if (e && Date.now() - e.t < ttlMs) return e.d; } catch (e) {} return null; }
function cacheSet(k, d) { try { const all = JSON.parse(localStorage.getItem(CKEY) || "{}"); all[k] = { t: Date.now(), d }; localStorage.setItem(CKEY, JSON.stringify(all)); } catch (e) {} }
async function fetchT(url, opts, ms) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms || 12000);
  try { return await fetch(url, { ...(opts || {}), signal: c.signal }); }
  catch (e) { throw new Error(e && e.name === "AbortError" ? "请求超时，请检查网络后重试" : ((e && e.message) || "网络请求失败")); }
  finally { clearTimeout(t); }
}
/* v56：重静态文件（crests/zh_dict/各缓存/predictions_log）主通道走 jsDelivr CDN（国内有节点），
   4 秒超时或失败自动回退源站相对路径；matches.json/version.json 绝不走 CDN（保数据新鲜）。
   v89：主通道改回同源优先——jsDelivr @main 会忽略 ?t= 缓存破坏参数（实测：同一文件 plain/?t=<当前桶>/?t=1
   三个 URL 返回同一缓存对象，09:24 旧版 sportstats_cache 在 18:38 仍被多节点返回；同源 Pages 直连实测即为新版）。
   同源 4 秒超时或失败再回退 jsDelivr（弱网兜底，陈旧也比没有强）。 */
const _LAZY_JS = new Map();
function ensureScript(src) {
  if (_LAZY_JS.has(src)) return _LAZY_JS.get(src);
  const p = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => res();
    s.onerror = () => { _LAZY_JS.delete(src); rej(new Error("Script load failed: " + src)); };
    document.head.appendChild(s);
  });
  _LAZY_JS.set(src, p);
  return p;
}
function ensureDataModule() {
  const v = typeof APP_VER !== "undefined" ? APP_VER : "20261228-214";
  return ensureScript("./js/data_leagues.js?v=" + v);
}
function ensurePredictModule() {
  const v = typeof APP_VER !== "undefined" ? APP_VER : "20261228-214";
  return ensureScript("./js/predict_engine.js?v=" + v);
}
function ensureNewsModule() {
  const v = typeof APP_VER !== "undefined" ? APP_VER : "20261228-214";
  return ensureScript("./js/views_news.js?v=" + v);
}
const CDN_BASE = "https://cdn.jsdelivr.net/gh/shum1002/football-predictor@main/";
/* v159：Cloudflare Pages 镜像（*.pages.dev）只在代码变更时构建，数据 json 更新不触发部署，
   同源 matches.json 等是部署快照会变旧；镜像域名下动态数据改从 GitHub Pages 主站取
   （主站返回 Access-Control-Allow-Origin: *，跨源 fetch 可行），主站域名行为不变。 */
const DATA_BASE = /\.pages\.dev$/i.test(location.hostname) ? "https://shum1002.github.io/football-predictor/" : "";
function dynUrl(u) { return DATA_BASE + u; }
async function fetchDyn(u, opts, ms) {
  if (!DATA_BASE) return fetchT(u, opts, ms || 10000);
  try {
    const r = await fetchT(DATA_BASE + u, opts, ms || 3000);
    if (r && r.ok) return r;
  } catch (e) {}
  return fetchT(u, opts, ms || 8000);
}
// 一个页面的比赛、标签、竞猜与复盘共享短时快照。原始数据永不挂载 _all 等视图字段。
let scheduleSnapshot = null, scheduleFlight = null;
async function loadScheduleSnapshot(force = false) {
  const now = Date.now();
  const day = Math.floor((now + 8 * 3600000) / 86400000);
  const cached = scheduleSnapshot;
  if (!scheduleFlight || scheduleFlight.day !== day) {
    if (!force && cached && day === cached.day && now >= cached.at && now - cached.at < 30000) {
      return cached.data;
    }
    const task = { day };
    scheduleFlight = task;
    task.promise = fetchDyn("matches.json?t=" + now, { cache: "no-store" }).then(async r => {
      if (!r.ok) throw new Error("竞彩数据读取失败");
      const data = await r.json();
      if (!data || !Array.isArray(data.matches)) throw new Error("竞彩数据格式错误");
      if (scheduleFlight === task) scheduleSnapshot = { data, day, at: now };
      return data;
    }).finally(() => { if (scheduleFlight === task) scheduleFlight = null; });
  }
  return scheduleFlight.promise;
}
const STATIC_MEM_CACHE = new Map();
async function fetchStatic(path, fallbackUrl) {
  if (STATIC_MEM_CACHE.has(path)) {
    const cached = STATIC_MEM_CACHE.get(path);
    return new Response(cached.body, { status: 200, headers: { "Content-Type": cached.ct } });
  }
  const url = DATA_BASE + (fallbackUrl || (path + "?t=" + Math.floor(Date.now() / 300000)));
  let res = null;
  try {
    const r = await fetchT(url, {}, 2500);
    if (r && r.ok) res = r;
  } catch (e) {}
  if (!res) {
    res = await fetchT(CDN_BASE + path, {}, 3000);
  }
  if (res && res.ok) {
    try {
      const txt = await res.clone().text();
      STATIC_MEM_CACHE.set(path, { body: txt, ct: res.headers.get("Content-Type") || "application/json" });
    } catch (e) {}
  }
  return res;
}
async function api(path, ttlMs) {
  const key = getKey();
  if (!key) throw new Error("NO_KEY");
  const hit = cacheGet(path, ttlMs);
  if (hit) return hit;
  const res = await fetchT(API_BASE + path, { headers: { "x-apisports-key": key } }, 6000);
  if (!res.ok) throw new Error("API 请求失败 " + res.status);
  const json = await res.json();
  if (json.errors && Object.keys(json.errors).length) {
    if (json.errors.token) throw new Error("NO_KEY");
    throw new Error("API 额度或参数问题：" + JSON.stringify(json.errors));
  }
  cacheSet(path, json.response || []);
  return json.response || [];
}
function keySetupHtml() {
  const _v = (typeof APP_VER !== "undefined" ? APP_VER : "");
  const _verZh = _v ? `<p class="note" style="margin-top:10px">版本 ${_v} · 竞彩数据每 5 分钟同步</p>` : "";
  const _verEn = _v ? `<p class="note" style="margin-top:10px">Version ${_v} · Jingcai data syncs every 5 minutes</p>` : "";
  if (lang === "en") return `<div class="card" style="margin-top:14px"><h3>Enter your API-Football key</h3>
  <p class="note">Live matches, leagues, teams, form and corners/cards come from API-Football. Paste the key you use in the original predictor — once is enough. It is stored only in this device's browser, never in the site's code, never made public. No key yet? Get one free at dashboard.api-football.com (100 free calls/day; this page caches to save quota). Jingcai odds and the calculator need no key.</p>
  <label class="fl">x-apisports-key</label><input id="keyInput" type="password" placeholder="Paste your key" />
  <p style="margin-top:12px"><button class="btn" onclick="saveKey()">Save &amp; load data</button></p>
  <p class="note" style="margin-top:10px">Still failing after saving: the key was probably pasted incompletely, or it was reset in the dashboard (a reset invalidates the old one). Go to the My Access page, copy <b>the key currently shown there</b>, and paste it again.</p>${_verEn}</div>`;
  return `<div class="card" style="margin-top:14px"><h3>先填一次你的 API-Football Key</h3>
  <p class="note">实时比赛、联赛、球队、近况、角球罚牌这些数据来自 API-Football。把你在原版预测器里用的那个 Key 粘贴到下面，只需填一次 — 它只保存在这台设备的浏览器里，不会写进网站代码、不会公开。没有 Key 可去 dashboard.api-football.com 免费申请（每天 100 次免费额度，本页有缓存省着用）。竞彩赔率和计算器不需要 Key。</p>
  <label class="fl">x-apisports-key</label><input id="keyInput" type="password" placeholder="粘贴你的 Key" />
  <p style="margin-top:12px"><button class="btn" onclick="saveKey()">保存并加载数据</button></p>
  <p class="note" style="margin-top:10px">如果刚填过还是报错：多半是没复制全，或者 Key 在后台被重置过（重置后旧的就作废了）。回后台 My Access 页，复制<b>当前显示的那一串</b>，回来重新粘贴保存即可。</p>${_verZh}</div>`;
}
function saveKey() {
  const v = ($("keyInput").value || "").trim();
  if (!v) { alert("先粘贴 Key 再保存"); return; }
  try { localStorage.setItem("fp3_apikey", v); localStorage.removeItem(CKEY); } catch (e) {}
  location.reload();
}
function closeKeySetup() {
  const m = $("keyModal");
  if (m) m.style.display = "none";
}
function showKeySetup() {
  let m = $("keyModal");
  if (m && m.style.display !== "none") { m.style.display = "none"; return; }
  if (!m) {
    m = document.createElement("div");
    m.id = "keyModal";
    m.style.cssText = "position:fixed;inset:0;z-index:999;background:rgba(2,6,23,.72);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:16px";
    m.onclick = e => { if (e.target === m) closeKeySetup(); };
    document.body.appendChild(m);
  }
  m.innerHTML = `<div style="width:100%;max-width:480px;max-height:85vh;overflow-y:auto;background:var(--bg);border:1px solid var(--line);border-radius:20px;padding:16px;box-shadow:var(--shadow-h)">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><b>⚙️ 数据接口设置</b><button class="btn ghost sm" onclick="closeKeySetup()">✕ 关闭</button></div>
    ${keySetupHtml()}
  </div>`;
  m.style.display = "flex";
}

/* ---------- BSD（Bzzoiro）直播数据源：免费 7500 次/天 ---------- */
function getBsdKey() { try { return localStorage.getItem("fp3_bsdkey") || ""; } catch (e) { return ""; } }
let BSD_OK = null, BSD_LEAGUES = null, BSD_LEAGUES_LIST = null, BSD_LG_CT = {};
function toggleApiSettings() {
  const el = $("apiSettings"); const open = el.style.display === "none";
  el.style.display = open ? "" : "none";
  if (open) $("bsdState").textContent = getBsdKey() ? "当前状态：已保存 BSD Token（直播走 BSD）" : "当前状态：未设置（直播走 API-Football）";
}
function saveKey2() {
  const v = ($("keyInput2").value || "").trim();
  if (!v) { alert("先粘贴 Key 再保存"); return; }
  try { localStorage.setItem("fp3_apikey", v); localStorage.removeItem(CKEY); } catch (e) {}
  location.reload();
}
function saveBsdKey() {
  const v = ($("bsdInput").value || "").trim();
  if (!v) { alert("先粘贴 BSD Token 再保存"); return; }
  try { localStorage.setItem("fp3_bsdkey", v); } catch (e) {}
  BSD_OK = null;
  $("bsdState").textContent = "当前状态：已保存 BSD Token（直播走 BSD）";
  loadLive(); loadToday(); /* v44：保存 Token 后今日赛程也刷新为 BSD 数据 */
}
async function bsdFetch(path) {
  const r = await fetchT("https://sports.bzzoiro.com" + path, { headers: { "Authorization": "Token " + getBsdKey() } }, 5000);
  if (!r.ok) throw new Error("BSD 接口返回 " + r.status);
  const j = await r.json();
  return Array.isArray(j) ? j : (j.results || j.events || j.data || []);
}
async function bsdLeagueList() {
  if (BSD_LEAGUES_LIST) return BSD_LEAGUES_LIST;
  try {
    const ls = await bsdFetch("/api/v2/leagues/?limit=200");
    BSD_LEAGUES_LIST = Array.isArray(ls) ? ls.filter(l => l && l.id != null) : [];
    const m = {};
    BSD_LEAGUES_LIST.forEach(l => { m[l.id] = l.name || ""; BSD_LG_CT[l.id] = l.country || l.country_name || ""; });
    BSD_LEAGUES = m;
  } catch (e) {
    BSD_LEAGUES_LIST = [];
    if (!BSD_LEAGUES) BSD_LEAGUES = {};
  }
  return BSD_LEAGUES_LIST;
}
async function bsdLeagues() {
  if (BSD_LEAGUES) return BSD_LEAGUES;
  await bsdLeagueList();
  return BSD_LEAGUES || {};
}
async function resolveBsdLeagueId(afId, lg) {
  if (BSD_LG[afId]) return BSD_LG[afId];
  if (!getBsdKey() || !lg) return null;
  const list = await bsdLeagueList();
  if (!list.length) return null;
  const norm = x => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const cands = [lg.en].concat(lg.aliases || []).filter(Boolean).map(norm);
  const ctCn = lg.ct || "";
  const ctMatch = l => {
    const lc = countryCN(l.country || (l.country_name || ""));
    if (!ctCn || ctCn === "欧洲" || ctCn === "国际" || ctCn === "亚洲" || ctCn === "美洲") return true;
    return !lc || lc === ctCn;
  };
  let hit = list.find(l => ctMatch(l) && cands.includes(norm(l.name)));
  if (!hit) hit = list.find(l => ctMatch(l) && cands.some(c => c.length >= 4 && (norm(l.name).includes(c) || c.includes(norm(l.name)))));
  if (hit) BSD_LG[afId] = hit.id;
  return hit ? hit.id : null;
}
function bsdTeamName(ev, side) {
  const t = ev[side + "_team"];
  if (typeof t === "string" && t) return t;
  if (ev[side] && ev[side].name) return ev[side].name;
  return ev[side + "_team_name"] || "";
}
function liveSub(ht, ck, per) {
  const parts = [];
  if (ht) parts.push(`<span><span class="htico">HT</span> ${ht}</span>`);
  if (ck) parts.push(`<span><svg class="ckflag" viewBox="0 0 12 14"><path d="M2.5 13.5V1" stroke="currentColor" stroke-width="1.7" fill="none"/><path d="M2.5 1.6 L10.5 4 L2.5 6.6 Z" fill="currentColor"/></svg> ${ck}</span>`);
  if (per) parts.push(`<span>${esc(per)}</span>`);
  return parts.length ? `<div class="msub">${parts.join("")}</div>` : "";
}
function cardChips(yc, rc) {
  let s = "";
  if (yc) s += `<span class="ycard"></span>${yc > 1 ? `<span class="cnum">${yc}</span>` : ""}`;
  if (rc) s += `<span class="rcard"></span>${rc > 1 ? `<span class="cnum">${rc}</span>` : ""}`;
  return s;
}
function periodCn(per) {
  return { "1H": "上半场", "HT": "中场休息", "2H": "下半场", "ET": "加时赛", "BT": "加时休息", "P": "点球大战", "1st_half": "上半场", "half_time": "中场休息", "2nd_half": "下半场" }[per] || "";
}
/* 滚球实时胜率模型：基于剩余时间风险率 + 当前比分 + 红牌减员效应 */
function liveWinProbs(min, hg, ag, rcH, rcA) {
  if (hg == null || ag == null) return null;
  const m = Math.max(0, Math.min(92, Number(min) || 0));
  const rem = Math.max(0.02, (93 - m) / 90);
  let lh = 1.42 * rem, la = 1.15 * rem;
  const rh = Math.max(0, Number(rcH) || 0), ra = Math.max(0, Number(rcA) || 0);
  if (rh) { lh *= Math.pow(0.72, rh); la *= Math.pow(1.22, rh); }
  if (ra) { la *= Math.pow(0.72, ra); lh *= Math.pow(1.22, ra); }
  if (m >= 65 && Math.abs(hg - ag) === 1) {
    if (hg < ag) { lh *= 1.10; la *= 1.06; } else { la *= 1.10; lh *= 1.06; }
  }
  const f = [1, 1, 2, 6, 24, 120, 720];
  const pmf = (k, l) => Math.exp(-l) * Math.pow(l, k) / f[k];
  let hw = 0, dr = 0, aw = 0, sum = 0;
  for (let i = 0; i <= 6; i++) {
    const ph = pmf(i, lh);
    for (let j = 0; j <= 6; j++) {
      const p = ph * pmf(j, la);
      sum += p;
      const fh = hg + i, fa = ag + j;
      if (fh > fa) hw += p; else if (fh === fa) dr += p; else aw += p;
    }
  }
  return { hw: hw / (sum || 1), dr: dr / (sum || 1), aw: aw / (sum || 1) };
}
function liveProbBar(min, hg, ag, rcH, rcA, withLabel) {
  /* v95：F38 卡片实时概率默认带口径标注（此前仅详情页传 true，列表卡片只显示「实时主 X%」，
     与赛前预测 86% 并列时口径易混；与 F33 详情页修法一致，默认即标注）。 */
  if (withLabel == null) withLabel = true;
  const lp = liveWinProbs(min, hg, ag, rcH, rcA);
  if (!lp) return "";
  /* v84：最大余数法取整——此前三项各自 toFixed(0)，会出现 44+26+31=101% 这类和不为 100 的显示 */
  const raw = [lp.hw * 100, lp.dr * 100, lp.aw * 100];
  const base = raw.map(v => Math.floor(v));
  let rem = 100 - base.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - base[i], i]).sort((a, b) => b[0] - a[0]).slice(0, rem).forEach(([, i]) => base[i]++);
  const hp = base[0], dp = base[1], ap = base[2];
  /* v94：F33 详情页首屏同时出现实时胜率与赛前三模型融合预测时口径易混——详情页传 withLabel，
     明确标注此为按当前比分/分钟的实时值，与赛前预测不是同一量 */
  return `<div class="lpwrap">${withLabel ? `<div class="lplabel">${lang === "en" ? "Live win prob (by current score/minute)" : "实时胜率（按当前比分/分钟）"}</div>` : ""}<div class="lpbar"><i style="width:${(lp.hw*100).toFixed(1)}%;background:var(--red)"></i><i style="width:${(lp.dr*100).toFixed(1)}%;background:#64748b"></i><i style="width:${(lp.aw*100).toFixed(1)}%;background:var(--acc)"></i></div><div class="lptxt"><span>${lang === "en" ? "Home" : "实时主"} ${hp}%</span><span>${lang === "en" ? "Draw" : "平"} ${dp}%</span><span>${lang === "en" ? "Away" : "客"} ${ap}%</span></div></div>`;
}
let BSD_LIVE_STATS = {};
async function refreshBsdLiveStats(events) {
  if (!events || !events.length) return;
  const now = Date.now();
  const todo = events.filter(ev => { const s = BSD_LIVE_STATS[ev.id]; return !s || now - s.t > 120000; }).slice(0, 10);
  await Promise.all(todo.map(async ev => {
    try {
      const j = await bsdJson(`/api/v2/events/${ev.id}/stats/`);
      const S = j && j.stats; if (!S || !S.home) return;
      BSD_LIVE_STATS[ev.id] = { t: now, h: { ck: S.home.corner_kicks, yc: S.home.yellow_cards, rc: S.home.red_cards }, a: { ck: S.away.corner_kicks, yc: S.away.yellow_cards, rc: S.away.red_cards } };
    } catch (e) {}
  }));
}
/* ---------- 收藏关注、倒计时与雷速风格对称比赛卡 ---------- */
let FAV_MATCHES = new Set();
try { FAV_MATCHES = new Set(JSON.parse(localStorage.getItem("fp3_favs") || "[]")); } catch (e) {}
/* v106：N74 收藏对键——同一场在不同源列表里 fkey 不同（bsd:/espn:/af:/ss:/tsdb:/ssapi:/jc:），只按 fkey 存收藏会致主列表与热门/补齐列表星标不同步。
   改以「归一中文队对（tcn 后排序）+ 北京时间开赛日」为对键，收藏状态按对键统一；fkey 仍作兼容（老版本存量条目） */
/* v107：N92 进行中分钟数单调守卫——上游 feed 同一场分钟数会在刷新间倒退（如 51'→32'），显示侧按场次记最大值，绝不倒退；绝对准确性仍取决于源 */
const MONO_MIN = {};
function monoMin(key, min) { if (min == null || !isFinite(min)) return min; const k = String(key || ""); if (!k) return min; if (MONO_MIN[k] == null || min > MONO_MIN[k]) MONO_MIN[k] = min; return MONO_MIN[k]; }
/* v107：源内占位队名（如 SportScore 未映射球队回的 "Team y0or5jh0xe7qwzv"）不上屏——这类卡整场丢弃，不展示原始 ID */
function isPlaceholderTeam(n) { return /^Team [a-z0-9]{8,}$/i.test(String(n || "").trim()); }
/* v107：N84 跨源同队同日冲突守卫——次级源的一场若与主源某场共享一队且开球在 ±12 小时内，视为同一场的不同写法/错配，丢弃次级那场（单队一日不可能踢两场不同对阵） */
function dropTeamDayClash(extra, prim) {
  /* v147：雷速巡检 01:31 德女甲拜仁女足 vs 纽伦堡女足源已覆盖未进列表——ssNormCn 剥「女足」后
     纽伦堡女足中文键与同刻德乙纽伦堡男队同键，被同队同日守卫误杀。中文键保留性别标记：
     女足队键加 |w 后缀，男/女足同俱乐部同日不同场不再互杀，同为女足的异写仍同键。 */
  const wMark = n => /(women|womens|femenina|femeni|女足|女子|\sW)$/i.test(String(n || "").trim()) || /（女足）/.test(tcn(n || "")) ? "|w" : "";
  const tm = new Map();
  const add = (n, t) => { if (!n || !t) return; let ks = []; try { const e = teamKeyEn(n); if (e) ks.push(e + wMark(n)); } catch (e2) {} try { const c = ssNormCn(tcn(n)); if (c) ks.push(c + wMark(n)); } catch (e2) {} ks.forEach(k => { if (!tm.has(k)) tm.set(k, []); tm.get(k).push(t); }); };
  (prim || []).forEach(p => { add(p.h, p.t); add(p.a, p.t); });
  return (extra || []).filter(m => {
    if (!m || !m.home || !m.away || !m.time) return true;
    const t = new Date(m.time).getTime(); if (!t) return true;
    const ks = []; [m.home, m.away].forEach(n => { try { const e = teamKeyEn(n); if (e) ks.push(e + wMark(n)); } catch (e2) {} try { const c = ssNormCn(tcn(n)); if (c) ks.push(c + wMark(n)); } catch (e2) {} });
    return !ks.some(k => (tm.get(k) || []).some(pt => Math.abs(t - pt) <= 12 * 3600 * 1000));
  });
}
/* v152：实时比分双源交叉校验——同一场被两个及以上合法源同时报比分时比对：
   一致标「✓双源」；分歧先宽限约 2 分钟（进球刚发生时源间短暂不一致属正常），
   持续分歧超 2 分钟标「比分待核」并记 console/内部日志（window.__scoreXcheckLog）供巡检排查；
   单源照常显示不加标记。只比比分数字，分钟/状态差一档不算分歧。
   校验方只用新鲜源（BSD/ESPN/SportScore，AF 缓存 5 分钟内才参与）；
   TSDB/SportStats 为落库缓存可能滞后数小时，只作被校验方不作校验方，防滞后比分误标。
   不新增网络请求：候选比分取合并流程中已被去重丢弃的同场重复项。 */
function scoreXcheckVerdict(scores, sinceMs, nowMs) {
  const valid = (scores || []).filter(x => x && x[0] != null && x[1] != null && isFinite(x[0]) && isFinite(x[1]));
  if (valid.length < 2) return { state: "single", since: null };
  const first = valid[0][0] + "-" + valid[0][1];
  if (valid.every(x => x[0] + "-" + x[1] === first)) return { state: "ok", since: null };
  const since = sinceMs || nowMs;
  return { state: nowMs - since > 120000 ? "pending" : "grace", since };
}
const XCHECK_MARKS = new Map();
const XCHECK_SINCE = {};
const XCHECK_LOGGED = {};
const XCHECK_LOG = [];
function xcheckSameTeam(a, b) {
  if (!a || !b) return false;
  try { const ka = teamKeyEn(a); if (ka && ka === teamKeyEn(b)) return true; } catch (e) {}
  try { const ca = ssNormCn(tcn(a)); if (ca && ca === ssNormCn(tcn(b))) return true; } catch (e) {}
  return false;
}
function xcheckKeysOf(lg, home, away, time) {
  const keys = new Set();
  try { liteSeedKeys(keys, lg || "", home, away, time); } catch (e) {}
  try { ssKeysOf(home, away).forEach(k => keys.add(k)); } catch (e) {}
  return keys;
}
/* primaries: 实际渲染的卡片 [{src,home,away,score:[h,a],lg,time}]
   candidates: 各新鲜源全部 live 项（含被去重丢弃的同场重复项），同结构 */
function xcheckRun(primaries, candidates) {
  XCHECK_MARKS.clear();
  const now = Date.now();
  Object.keys(XCHECK_SINCE).forEach(k => { if (now - XCHECK_SINCE[k] > 6 * 3600 * 1000) { delete XCHECK_SINCE[k]; delete XCHECK_LOGGED[k]; } });
  const prim = (primaries || []).filter(p => p && p.home && p.away && p.score && p.score[0] != null && p.score[1] != null)
    .map(p => ({ src: p.src, home: p.home, away: p.away, lg: p.lg || "", time: p.time, score: [Number(p.score[0]), Number(p.score[1])], keys: xcheckKeysOf(p.lg, p.home, p.away, p.time), others: [] }));
  (candidates || []).forEach(c => {
    if (!c || !c.home || !c.away || !c.score || c.score[0] == null || c.score[1] == null) return;
    const ckeys = [...xcheckKeysOf(c.lg, c.home, c.away, c.time)];
    const p = prim.find(x => x.src !== c.src && ckeys.some(k => x.keys.has(k)));
    if (!p) return;
    let sc = [Number(c.score[0]), Number(c.score[1])];
    if (xcheckSameTeam(c.home, p.away) && !xcheckSameTeam(c.home, p.home)) sc = [sc[1], sc[0]]; /* 主客互换的源（F24）先对齐方向再比 */
    if (!p.others.some(o => o.src === c.src)) p.others.push({ src: c.src, score: sc });
  });
  prim.forEach(p => {
    if (!p.others.length) return;
    const key = ssKeysOf(p.home, p.away)[0] + "|" + (p.time ? cstDay(p.time) : "");
    const scores = [p.score].concat(p.others.map(o => o.score));
    const v = scoreXcheckVerdict(scores, XCHECK_SINCE[key], now);
    if (v.since) XCHECK_SINCE[key] = v.since; else { delete XCHECK_SINCE[key]; delete XCHECK_LOGGED[key]; }
    if (v.state !== "ok" && v.state !== "pending") return;
    const mark = { state: v.state, n: 1 + p.others.length };
    ssKeysOf(p.home, p.away).forEach(k => XCHECK_MARKS.set(k, mark));
    if (v.state === "pending" && (!XCHECK_LOGGED[key] || now - XCHECK_LOGGED[key] > 10 * 60 * 1000)) {
      XCHECK_LOGGED[key] = now;
      const rec = { t: new Date(now).toISOString(), lg: p.lg, home: p.home, away: p.away, shown: p.src + " " + p.score.join("-"), others: p.others.map(o => o.src + " " + o.score.join("-")) };
      XCHECK_LOG.push(rec); if (XCHECK_LOG.length > 200) XCHECK_LOG.shift();
      try { console.warn("[score-xcheck] 比分分歧待核", rec); } catch (e) {}
    }
  });
  try { window.__scoreXcheckLog = XCHECK_LOG; } catch (e) {}
}
function xcheckMarkHtml(home, away) {
  try {
    for (const k of ssKeysOf(home || "", away || "")) {
      const m = XCHECK_MARKS.get(k);
      if (m) return m.state === "pending"
        ? `<span class="xc-pending" title="${lang === "en" ? "Sources disagree on the score" : "多源比分不一致，待核对"}">${lang === "en" ? "Score disputed" : "比分待核"}</span>`
        : `<span class="xc-ok" title="${lang === "en" ? "Score confirmed by " + m.n + " sources" : m.n + " 个数据源比分一致"}">${lang === "en" ? "✓" + m.n + " sources" : "✓双源"}</span>`;
    }
  } catch (e) {}
  return "";
}
function favPairKey(hCn, aCn, koMs) {
  const n = s => String(s || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, "");
  const a = n(hCn), b = n(aCn);
  if (!a || !b) return "";
  const day = koMs ? cstDay(new Date(koMs).toISOString()) : "";
  return "pair:" + [a, b].sort().join("|") + (day ? "|" + day : "");
}
function favHas(fkey, pairKey) {
  if (fkey && FAV_MATCHES.has(fkey)) return true;
  if (pairKey && FAV_MATCHES.has(pairKey)) return true;
  return false;
}
function toggleFav(key, btn, pairKey) {
  if (!key && !pairKey) return; /* v107：N93 拒绝空键入集（空串入集会使所有 data-fkey="" 的卡都被认作已关注） */
  if (FAV_MATCHES.has("")) FAV_MATCHES.delete("");
  const pk = pairKey || "";
  const cur = (pk && FAV_MATCHES.has(pk)) || FAV_MATCHES.has(key);
  if (cur) {
    if (pk) FAV_MATCHES.delete(pk);
    FAV_MATCHES.delete(key);
    /* 同对其他可见卡的源 fkey 一并清除，避免另一张卡靠旧 fkey 继续亮星 */
    if (pk) document.querySelectorAll('[data-pk="' + pk.replace(/"/g, "") + '"]').forEach(card => { const fk = card.dataset.fkey; if (fk) FAV_MATCHES.delete(fk); });
  } else if (pk) FAV_MATCHES.add(pk);
  else FAV_MATCHES.add(key);
  try { localStorage.setItem("fp3_favs", JSON.stringify([...FAV_MATCHES])); } catch (e) {}
  if (pk) document.querySelectorAll('[data-pk="' + pk.replace(/"/g, "") + '"] .ls-star').forEach(b => { b.classList.toggle("on", !cur); b.textContent = !cur ? "★" : "☆"; });
  else if (btn) { btn.classList.toggle("on", !cur); btn.textContent = !cur ? "★" : "☆"; }
  if (LIVE_TAB === "fav") applyLiveFilters();
}
function fmtKickoff(iso, withDate) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  const tm = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" });
  if (!withDate) return tm;
  const p = d.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }).split("-");
  return p[1].padStart(2, "0") + "-" + p[2].padStart(2, "0") + " " + tm;
}
function fmtCountdown(iso) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (isNaN(t)) return "";
  const diff = t - Date.now();
  if (diff <= 0) return "即将开赛";
  const mins = Math.floor(diff / 60000);
  const days = Math.floor(mins / 1440);
  const hrs = Math.floor((mins % 1440) / 60);
  const remM = mins % 60;
  if (days > 0) return `距开赛 ${days}天${hrs}小时`;
  if (hrs > 0) return `距开赛 ${hrs}小时${remM}分`;
  return `距开赛 ${remM}分钟`;
}
let LIVE_TAB = "all", LIVE_FILTER = "all";
let LIVE_TOTAL_N = 0, LIVE_SRC_TXT = ""; /* 正在进行总数与来源后缀（v43：供 applyLiveFilters 在筛选后同步计数） */
function setLiveTab(t) {
  if (t === "sched" && TODAY_SUB !== "sched") {
    TODAY_SUB = "sched";
    sortTodayChronologically($("todayList"), false);
  }
  LIVE_TAB = t;
  document.querySelectorAll("#liveSubTabs button").forEach(b => b.classList.toggle("on", b.dataset.lt === t));
  applyLiveFilters();
}
function setLiveFilter(f, btn) {
  LIVE_FILTER = f;
  document.querySelectorAll(".ls-fbar .chip[data-lf]").forEach(c => c.classList.toggle("on", c.dataset.lf === f));
  applyLiveFilters();
}
/* v94：F36 赛果子标签加日期切换——#liveList/#todayList 只含今明两日场次，昨日赛果只在
   matches.json results[]（竞猜板块赛果复盘），赛果标签下翻不出来。日期条：今日 + 各销售日
   倒序带场次计数；默认今日有完赛则今日，否则最近有赛果的销售日；选择跨重渲染保留。 */
let DONE_DATE = null, DONE_GEN = 0;
function setDoneDate(d) { DONE_DATE = d; renderDoneResults(); }
async function renderDoneResults() {
  const gen = ++DONE_GEN;
  const bar = $("doneDateBar"), list = $("doneList");
  if (!bar || !list) return;
  let jd = null;
  try { jd = await loadJC(); } catch (e) {}
  if (gen !== DONE_GEN) return; /* 已有更新的渲染，丢弃本次 */
  const results = (jd && jd.results) || [];
  const byDate = {};
  results.forEach(r => { if (!r || !r.salesDate) return; (byDate[r.salesDate] = byDate[r.salesDate] || []).push(r); });
  const dates = Object.keys(byDate).sort().reverse();
  const todayDone = [];
  const now = Date.now();
  document.querySelectorAll("#liveList [data-st='done'], #todayList [data-st='done']").forEach(c => {
    if (inTodayWindow(c, now) && matchesLiveFilter(c)) todayDone.push(c);
  });
  todayDone.sort((a, b) => Number(b.dataset.ko || 0) - Number(a.dataset.ko || 0));
  // 往日赛果没有历史伤停快照，不用今天的伤停倒推过去。
  if (LIVE_FILTER === "hot") {
    for (const date of dates) byDate[date] = byDate[date].filter(r => String(jcLeagueHot(r.league)) === "1");
  }
  const todayCount = todayDone.length;
  if (DONE_DATE == null) DONE_DATE = todayCount > 0 ? "today" : (dates[0] || "today");
  if (DONE_DATE !== "today" && !byDate[DONE_DATE]) DONE_DATE = dates[0] || "today";
  const chip = (d, label, n) => `<button class="chip${DONE_DATE === d ? " on" : ""}" onclick="setDoneDate('${d}')">${esc(label)}${n != null ? ` · ${n}场` : ""}</button>`;
  bar.innerHTML = chip("today", "今日", todayCount) + dates.map(d => chip(d, d, byDate[d].length)).join("");
  if (LIVE_FILTER === "intel" && DONE_DATE !== "today") {
    list.innerHTML = '<div class="empty">往日赛果未记录当时的伤停，点「全部赛事」查看赛果。</div>';
  } else if (DONE_DATE === "today") {
    list.innerHTML = todayCount ? todayDone.map(c => { const cl = c.cloneNode(true); cl.style.display = ""; return cl.outerHTML; }).join("") : `<div class="empty">今日暂无已完赛的比赛，可切换上方日期查看往日赛果。</div>`;
  } else {
    const rows = byDate[DONE_DATE] || [];
    list.innerHTML = rows.length ? rows.map(jcResultRow).join("") : `<div class="empty">该日暂无赛果。</div>`;
  }
}
function enrichIntelCards(root) {
  const intel = window.FootballIntel;
  if (!root || !intel) return;
  root.querySelectorAll(".ls-card, .match").forEach(card => {
    const tmH = card.querySelector(".ls-tm.h .tname");
    const tmA = card.querySelector(".ls-tm.a .tname");
    const rawH = card.dataset.th || (tmH ? tmH.textContent : "");
    const rawA = card.dataset.ta || (tmA ? tmA.textContent : "");
    if (!rawH && !rawA) return;

    const hZh = intel.resolveLeisuName(rawH);
    const aZh = intel.resolveLeisuName(rawA);
    const hBadge = intel.renderMatchBadge(hZh);
    const aBadge = intel.renderMatchBadge(aZh);
    const hasIntel = Boolean(hBadge || aBadge);
    card.dataset.hasIntel = hasIntel ? "1" : "0";
    // 资讯佐证和换帅预警不能算作已确认伤停。
    card.dataset.hasInjury = [hZh, aZh].some(name => intel.getTeamIntel(name)?.activeInjuries?.length) ? "1" : "0";

    let wrap = card.querySelector(".intel-inline");
    if (!hasIntel) {
      if (wrap) wrap.remove();
      return;
    }
    if (!wrap) {
      let bot = card.querySelector(".ls-bot");
      if (!bot) {
        bot = document.createElement("div");
        bot.className = "ls-bot";
        const lp = card.querySelector(".lp-wrap, .live-prob");
        if (lp) card.insertBefore(bot, lp);
        else card.appendChild(bot);
      }
      wrap = document.createElement("span");
      wrap.className = "intel-inline";
      wrap.style.cssText = "display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;";
      bot.appendChild(wrap);
    }
    const parts = [];
    if (hBadge) parts.push('<span title="主队：' + esc(hZh) + '">' + hBadge + "</span>");
    if (aBadge) parts.push('<span title="客队：' + esc(aZh) + '">' + aBadge + "</span>");
    wrap.innerHTML = parts.join("");
  });
}

if (window.FootballIntel) {
  window.FootballIntel.load().then(() => {
    if (LIVE_FILTER === "intel") { applyLiveFilters(); return; }
    enrichIntelCards($("liveList"));
    enrichIntelCards($("todayList"));
  });
}

// 按北京时间划定同一天；时间未知的场次不凭空推算开球时间。
function inTodayWindow(card, now) {
  const ko = Number(card.dataset.ko);
  if (!Number.isFinite(ko) || ko <= 0) return true;
  const offset = 8 * 3600000;
  if (Math.floor((ko + offset) / 86400000) !== Math.floor((now + offset) / 86400000)) return false;
  return card.dataset.st === "done" ? ko <= now : ko >= now;
}
function matchesLiveFilter(card) {
  if (LIVE_FILTER === "hot") return card.dataset.hot === "1";
  if (LIVE_FILTER === "intel") return card.dataset.hasInjury === "1";
  if (LIVE_FILTER === "jc") {
    const k = (card.dataset.th || "") + "|" + (card.dataset.ta || "");
    return Boolean(JC_TAGS[k] || card.querySelector(".sq:not(.bd)")); // 纯北单不算竞彩
  }
  return true;
}
function applyLiveFilters() {
  enrichDsRows($("liveList"));
  enrichDsRows($("todayList"));
  enrichIntelCards($("liveList"));
  enrichIntelCards($("todayList"));
  /* v94：F36 赛果标签走独立日期切换区（#doneDateBar/#doneList），不再复用仅含今明两日的 #liveList/#todayList */
  const doneBar = $("doneDateBar"), doneList = $("doneList");
  if (LIVE_TAB === "done") {
    if ($("ttlLive")) $("ttlLive").style.display = "none";
    if ($("liveList")) $("liveList").style.display = "none";
    if ($("ttlToday")) $("ttlToday").style.display = "none";
    if ($("todayList")) $("todayList").style.display = "none";
    if (doneBar) doneBar.style.display = "";
    if (doneList) doneList.style.display = "";
    const emptyEl = $("liveEmpty"); if (emptyEl) emptyEl.style.display = "none";
    renderDoneResults();
    return;
  }
  if (doneBar) doneBar.style.display = "none";
  if (doneList) doneList.style.display = "none";
  const showLiveSec = LIVE_TAB === "all" || LIVE_TAB === "live" || LIVE_TAB === "fav";
  const showTodaySec = LIVE_TAB === "all" || LIVE_TAB === "sched" || LIVE_TAB === "fav";
  if ($("ttlLive")) $("ttlLive").style.display = (showLiveSec && LIVE_TAB !== "fav") ? "" : "none";
  if ($("liveList")) $("liveList").style.display = showLiveSec ? "" : "none";
  if ($("ttlToday")) $("ttlToday").style.display = (showTodaySec && LIVE_TAB !== "fav") ? "" : "none";
  /* v176：今日赛程「赛程」显示当前至 23:59 未完赛场次（升序）；「完赛」显示 00:00 至当前已完赛场次（倒序） */
  const _tdP = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }).split("-");
  const _tdStrCn = `${_tdP[0]}年${Number(_tdP[1])}月${Number(_tdP[2])}日`;
  if ($("ttlToday")) {
    $("ttlToday").classList.add("today-hd");
    const tglHtml = `<span class="today-tgl"><button type="button" class="${TODAY_SUB === "sched" ? "on" : ""}" onclick="setTodaySub('sched')">${lang === "en" ? "Schedule" : "赛程"}</button><button type="button" class="${TODAY_SUB === "done" ? "on" : ""}" onclick="setTodaySub('done')">${lang === "en" ? "Finished" : "完赛"}</button></span>`;
    const subZh = (LIVE_TAB === "done" || TODAY_SUB === "done") ? `${_tdStrCn}（00:00 至当前已完赛）` : `${_tdStrCn}（当前至 23:59 北京时间）`;
    const subEn = (LIVE_TAB === "done" || TODAY_SUB === "done") ? `${_tdP[1]}-${_tdP[2]} Finished` : `${_tdP[0]}-${_tdP[1]}-${_tdP[2]} Now-23:59`;
    $("ttlToday").innerHTML = (lang === "en"
      ? (LIVE_TAB === "done" ? `📅 Today's Results (${subEn})` : `📅 Today's Schedule (${subEn})`)
      : (LIVE_TAB === "done" ? `今日赛果。<span class="sub">${subZh}</span>` : `今日赛程。<span class="sub">${subZh}</span>`)) + tglHtml;
  }
  if ($("todayList")) $("todayList").style.display = showTodaySec ? "" : "none";
  /* v96：N1 筛选覆盖缓存兜底行——loadToday 缓存分支渲染 .match 行（此前只有 .ls-card 被筛选，今日赛程区点筛选无反应） */
  const filterNow = Date.now();
  document.querySelectorAll("#liveList .ls-card, #todayList .ls-card, #liveList .match, #todayList .match").forEach(card => {
    const st = card.dataset.st || "sched";
    const fav = (card.dataset.fkey && FAV_MATCHES.has(card.dataset.fkey)) || (card.dataset.pk ? FAV_MATCHES.has(card.dataset.pk) : false); /* v107：N93 空 fkey 不得认作已关注（此前 FAV_MATCHES.has("") 在空串入集时恒真，致无关场次混入关注页） */
    const inToday = !!card.closest("#todayList");
    let ok = !inToday || LIVE_TAB === "fav" || inTodayWindow(card, filterNow);
    if (LIVE_TAB === "live" && st !== "live") ok = false;
    if (LIVE_TAB === "sched" && st !== "sched") ok = false;
    if (LIVE_TAB === "done" && st !== "done") ok = false;
    if (LIVE_TAB === "fav" && !fav) ok = false;
    if (inToday && LIVE_TAB === "all" && TODAY_SUB === "sched" && st === "done") ok = false;
    if (inToday && LIVE_TAB === "all" && TODAY_SUB === "done" && st !== "done") ok = false;
    /* v109：N1/N61 热门/竞彩筛选同样作用于进行中区（此前只滤赛程区，进行中区 3 场非竞彩比赛纹丝不动，筛选形同虚设）。
       v107 N108 的豁免改为由下方筛选感知空态承接：全被滤掉时显示「当前筛选下暂无比赛」，分区不静默消失 */
    if (!matchesLiveFilter(card)) ok = false;
    card.style.display = ok ? "" : "none";
  });
  /* v153：分组头（.lghead）同步更新过滤后的可见场次数，无可见场次则隐藏 */
  document.querySelectorAll("#liveList .lghead, #todayList .lghead").forEach(h => {
    let n = h.nextElementSibling, visCount = 0;
    while (n && !n.classList.contains("lghead")) {
      if ((n.classList.contains("ls-card") || n.classList.contains("match")) && n.style.display !== "none") visCount++;
      n = n.nextElementSibling;
    }
    h.style.display = visCount > 0 ? "" : "none";
    const nEl = h.querySelector(".n");
    if (nEl && visCount > 0) nEl.textContent = lang === "en" ? `${visCount}` : `共 ${visCount} 场`;
  });
  /* ★关注视图下分区自身的空态文案（如“现在没有正在进行的比赛”）与“正在进行/今日赛程”标题会误导：隐藏分区空态，改由下方全局 liveEmpty 统一提示 */
  document.querySelectorAll("#liveList > .empty, #todayList > .empty").forEach(e => { e.style.display = LIVE_TAB === "fav" ? "none" : ""; });
  /* 子标签过滤后无内容时给一句空态文案，避免只剩标题一片空白 */
  const emptyEl = $("liveEmpty");
  if (emptyEl) {
    const shown = [];
    if (showLiveSec && $("liveList")) shown.push($("liveList"));
    if (showTodaySec && $("todayList")) shown.push($("todayList"));
    let visCards = 0, hasSpin = false, hasEmpty = false;
    shown.forEach(sec => {
      sec.querySelectorAll(".ls-card, .match").forEach(c => { if (c.style.display !== "none") visCards++; });
      if (sec.querySelector(".spin")) hasSpin = true;
      sec.querySelectorAll(":scope > .empty").forEach(e => { if (e.style.display !== "none") hasEmpty = true; });
    });
    if (!hasSpin && !hasEmpty && visCards === 0) {
      /* v109：N1/N61 筛选感知空态——进行中区被筛空时说明是筛选结果而非无比赛（承接 v107 N108「分区不静默消失」的要求） */
      let txt = { done: "今日暂无已完赛的比赛，可到「竞猜」查看赛果复盘。", fav: "还没有关注的比赛，点任意比赛卡片上的 ☆ 即可关注。", live: "现在没有正在进行的比赛，看看下方今日赛程。", sched: "今日暂无赛程。", all: "暂无比赛。" }[LIVE_TAB] || "暂无比赛。";
      let txtEn = { done: "No finished matches today — see results in Odds.", fav: "No followed matches yet. Tap ☆ on any match to follow it.", live: "No live matches right now.", sched: "No fixtures scheduled today.", all: "No matches." }[LIVE_TAB] || "No matches.";
      if (LIVE_FILTER === "hot") { txt = "当前「一级热门」筛选下暂无比赛，点「全部」查看全部场次。"; txtEn = "No matches under the Top Hot filter. Tap All to see everything."; }
      if (LIVE_FILTER === "jc") { txt = "当前「竞彩场次」筛选下暂无比赛，点「全部」查看全部场次。"; txtEn = "No matches under the Jingcai filter. Tap All to see everything."; }
      if (LIVE_FILTER === "intel") { txt = "当前没有已记录伤停的比赛，点「全部赛事」查看其他场次。"; txtEn = "No matches with reported injuries. Select All matches to reset."; }
      emptyEl.textContent = lang === "en" ? txtEn : txt;
      emptyEl.style.display = "";
    } else emptyEl.style.display = "none";
  }
  /* v43：筛选后“X 场进行中”计数同步为可见场次（此前只按加载时总数写死，竞彩/热门过滤后计数与列表不符） */
  /* v107：N91 进行中计数唯一写者——从 #liveList 实际渲染的 live 卡数（总/可见）取数，任何加载路径都不再直接写 liveCount；LIVE_TOTAL_N 不再作计数依据 */
  const lcEl = $("liveCount");
  if (lcEl) {
    let totalDom = 0, visLive = 0;
    const liveSec = $("liveList");
    if (liveSec) liveSec.querySelectorAll('.ls-card[data-st="live"], .match[data-st="live"]').forEach(c => { totalDom++; if (c.style.display !== "none") visLive++; });
    const nn = LIVE_FILTER === "all" ? totalDom : visLive;
    lcEl.textContent = totalDom ? `（${nn} 场进行中${LIVE_SRC_TXT ? " · " + LIVE_SRC_TXT : ""}）` : (LIVE_SRC_TXT && LIVE_SRC_TXT.indexOf("ESPN") === 0 ? "（ESPN 免密钥模式）" : "");
  }
}
function bsdRow(ev, lgLabel, hot) {
  const sanB = sanitizeLive(ev.current_minute != null ? `${ev.current_minute}'` : null, ev.event_date ? new Date(ev.event_date).getTime() : 0); /* v45：同 ESPN，校验上游直播状态 */
  const minB = monoMin("bsd:" + ev.id, ev.current_minute != null ? Number(ev.current_minute) : null); /* v107：N92 分钟数单调守卫 */
  const wallDoneB = liveWallDone(ev.event_date, lgLabel); /* v93：F25/⑤ 挂钟已完赛按完赛渲染，与详情口径一致 */
  const isLive = ev.status !== "finished" && ev.status !== "notstarted" && sanB.live && !wallDoneB;
  const isDone = ev.status === "finished" || sanB.done || wallDoneB;
  const stType = isLive ? "live" : (isDone ? "done" : "sched");
  const pinB = (typeof jcPinFor === "function") ? jcPinFor(bsdTeamName(ev, "home"), bsdTeamName(ev, "away"), ev.event_date ? new Date(ev.event_date).getTime() : 0) : null; /* v106：N69/N71 竞彩钉 */
  const koPast = pinB ? Date.now() - pinB.koMs > 30 * 60 * 1000 : (ev.event_date ? Date.now() - new Date(ev.event_date).getTime() > 30 * 60 * 1000 : false); /* v46：已过开赛时间仍未开赛，标待定 */
  const stTxt = isLive ? (minB != null ? `${minB}'` : (periodCn(ev.period) || "直播")) : (isDone ? "完" : (koPast ? "待定" : "未"));
  const koIsoB = pinB ? pinB.koISO : ev.event_date;
  const koMsB = koIsoB ? new Date(koIsoB).getTime() : 0;
  const ko = fmtKickoff(koIsoB, stType !== "live");
  const lgShow = pinB ? lgCnCanon(pinB.league) : (lgLabel || "赛事");
  const st = BSD_LIVE_STATS[ev.id];
  const ckH = st ? st.h.ck : (ev.home_corner_kicks ?? ev.home_corners), ckA = st ? st.a.ck : (ev.away_corner_kicks ?? ev.away_corners);
  const ycH = st ? st.h.yc : ev.home_yellow_cards, ycA = st ? st.a.yc : ev.away_yellow_cards;
  const rcH = st ? st.h.rc : ev.home_red_cards, rcA = st ? st.a.rc : ev.away_red_cards;
  const htS = (isLive || isDone) && ev.home_score_ht != null && ev.away_score_ht != null ? `半:${ev.home_score_ht}-${ev.away_score_ht}` : "";
  const ckS = (ckH != null && ckA != null) ? `角:${ckH}-${ckA}` : "";
  const cdS = stType === "sched" && !koPast ? fmtCountdown(pinB ? pinB.koISO : ev.event_date) : "";
  const fkey = "bsd:" + ev.id;
  const pkB = (typeof favPairKey === "function") ? favPairKey(tcn(bsdTeamName(ev, "home")), tcn(bsdTeamName(ev, "away")), pinB ? pinB.koMs : (ev.event_date ? new Date(ev.event_date).getTime() : 0)) : ""; /* v107：N93 对键取钉定的开球毫秒（此前用源时间，各渲染器同一场对键可能不同，取消关注会漏删） */
  const hotB = pinB ? jcLeagueHot(pinB.league) === "1" : hot; /* v107：N1/N61 有竞彩钉时热门标志以钉定的联赛为准（BSD 常错标联赛，如欧联场标法甲/罗马尼亚联赛，致热门过滤失效） */
  const isFav = (typeof favHas === "function") ? favHas(fkey, pkB) : FAV_MATCHES.has(fkey);
  const scHtml = (isLive || isDone) ? `<div class="ls-sc ${isLive ? "live" : ""}">${ev.home_score ?? 0}-${ev.away_score ?? 0}</div>` : `<div class="ls-sc vs">VS</div>`;
  const lpHtml = isLive ? liveProbBar(minB != null ? minB : (sanB.min != null ? sanB.min : 45), ev.home_score, ev.away_score, rcH, rcA) : "";
  const botParts = [htS, ckS, cdS].filter(Boolean);
  const tagsHtml = jcTagsHtml(bsdTeamName(ev, "home"), bsdTeamName(ev, "away")) + (isLive ? xcheckMarkHtml(bsdTeamName(ev, "home"), bsdTeamName(ev, "away")) : ""); /* v152：双源校验标记 */
  return `<div class="ls-card" data-st="${stType}" data-ko="${koMsB || 0}" data-fkey="${fkey}" data-pk="${esc(pkB)}" data-hot="${hotB ? "1" : "0"}" data-th="${esc(tcn(bsdTeamName(ev, "home")))}" data-ta="${esc(tcn(bsdTeamName(ev, "away")))}" onclick="openBsdMatch(${ev.id})">
    <div class="ls-top">
      <div class="l"><span class="lg">${esc(lgShow)}</span><span class="ko">${esc(ko)}</span></div>
      <div class="st ${isLive ? "live" : ""}">${esc(stTxt)}</div>
      <div class="r"><span class="ls-tag">详情</span></div>
    </div>
    <div class="ls-mid">
      <button class="ls-star ${isFav ? "on" : ""}" onclick="event.stopPropagation();toggleFav('${fkey}',this,'${esc(pkB)}')" title="关注">${isFav ? "★" : "☆"}</button>
      <div class="ls-tm h">${cardChips(ycH, rcH)}${bsdLogoImg(ev.home_team_id || BSD_N2I[normTN(bsdTeamName(ev, "home"))])}<span class="tname">${esc(tcn(bsdTeamName(ev, "home")) || (lang === "en" ? "TBD" : "待定"))}</span></div>
      ${scHtml}
      <div class="ls-tm a">${bsdLogoImg(ev.away_team_id || BSD_N2I[normTN(bsdTeamName(ev, "away"))])}<span class="tname">${esc(tcn(bsdTeamName(ev, "away")) || (lang === "en" ? "TBD" : "待定"))}</span>${cardChips(ycA, rcA)}</div>
      <div></div>
    </div>
    ${botParts.length || tagsHtml ? `<div class="ls-bot">${botParts.map(x => `<span>${esc(x)}</span>`).join("")}${tagsHtml}</div>` : ""}
    ${lpHtml}
  </div>`;
}
const AF_TEAM_NAMES = {};
function noteTeam(id, name) { if (id && name && !AF_TEAM_NAMES[id]) AF_TEAM_NAMES[id] = name; }
const BSD_LG = { 39: 1, 140: 3, 135: 4, 78: 5, 61: 6, 2: 7, 3: 8, 88: 10, 40: 12, 94: 2, 292: 50, 98: 49, 188: 104, 169: 52, 307: 17, 253: 18, 71: 9, 128: 85, 848: 83, 45: 39, 143: 41, 81: 43, 137: 42, 66: 44, 48: 40, 179: 13, 144: 14, 203: 11, 103: 54, 113: 26, 119: 84, 79: 94, 141: 38, 62: 89, 136: 100, 13: 32, 1: 27, 4: 66, 5: 64, 218: 96, 207: 15, 197: 24, 106: 25, 345: 99, 262: 19, 41: 86, 42: 87, 95: 88, 89: 108, 11: 33, 72: 34, 244: 55 };
const BSD_LG_REV = {};
Object.entries(BSD_LG).forEach(([af, bsd]) => { if (!(bsd in BSD_LG_REV)) BSD_LG_REV[bsd] = Number(af); });
/* BSD 比赛是否一级热门：优先按 BSD_LG 反查 AF 联赛 id，否则按联赛名+国家查 LG */
function bsdIsHot(ev, raw) {
  const lid = ev.league_id ?? (ev.league && ev.league.id) ?? 0;
  if (lid && BSD_LG_REV[lid] != null) return HOT.includes(BSD_LG_REV[lid]);
  const hit = lgLookup(raw || "", BSD_LG_CT[lid] || "");
  return !!hit && HOT.includes(hit.id);
}
async function bsdJson(path) {
  const r = await fetchT("https://sports.bzzoiro.com" + path, { headers: { "Authorization": "Token " + getBsdKey() } }, 5000);
  if (!r.ok) throw new Error("BSD 接口返回 " + r.status);
  return r.json();
}
function bsdWin() { return `&date_from=${ymd(new Date())}&date_to=${ymd(new Date(Date.now() + 45 * 864e5))}`; }
async function bsdTeamFx(teamId) {
  const name = AF_TEAM_NAMES[teamId];
  if (!name) return null;
  const leagues = await bsdLeagues().catch(() => ({}));
  /* v93：F27 归属改精确匹配——此前子串 match() 会把「Liverpool FC Women」「Liverpool Montevideo」
     的赛果算到利物浦名下（且 mapEv 把匹配侧 id 强行写成 teamId，fxLine 按此算胜负，首屏错标「胜」）。
     精确规则两档：①中文名相等（TEAM_CN 已登记的跨源真别名，如 Athletic Bilbao = Athletic Club）；
     ②规范化英文全名相等（teamKeyEn：去 FC 后缀/重音，City/United 保留防误并）。不再有任何子串档。 */
  const match = s => {
    if (!s) return false;
    const cn = tcn(s);
    if (cn && cn === tcn(name)) return true;
    return teamKeyEn(s) === teamKeyEn(name);
  };
  const [fin, up] = await Promise.all([
    bsdFetch(`/api/v2/events/?team_name=${encodeURIComponent(name)}&status=finished&limit=60`),
    bsdFetch(`/api/v2/events/?team_name=${encodeURIComponent(name)}&status=notstarted${bsdWin()}&limit=30`)
  ]);
  const mapEv = ev => {
    if (!match(ev.home_team) && !match(ev.away_team)) return null;
    const isH = match(ev.home_team);
    return { fixture: { id: -ev.id, date: ev.event_date, status: { short: ev.status === "finished" ? "FT" : "NS" } },
      league: { id: 0, name: leagues[ev.league_id] || "", country: BSD_LG_CT[ev.league_id] || "" },
      teams: { home: { id: isH ? teamId : -(ev.home_team_id || ev.id), name: ev.home_team }, away: { id: !isH ? teamId : -(ev.away_team_id || ev.id), name: ev.away_team } },
      goals: { home: ev.home_score, away: ev.away_score },
      score: { halftime: ev.home_score_ht != null && ev.away_score_ht != null ? { home: ev.home_score_ht, away: ev.away_score_ht } : null, fulltime: { home: ev.home_score, away: ev.away_score } } };
  };
  const out = fin.concat(up).map(mapEv).filter(Boolean);
  return out.length ? out : null;
}
function bsdFxRow(ev) {
  const done = ev.status === "finished";
  const when = done ? mmdd(ev.event_date) : (mmdd(ev.event_date) + " " + new Date(ev.event_date).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" }));
  const hw = done && ev.home_score > ev.away_score, aw = done && ev.away_score > ev.home_score;
  return `<div class="match" style="cursor:pointer" onclick="openBsdMatch(${ev.id})"><div class="mtime">${when}</div><div class="mteams">
    <div class="mrow ${hw ? "win" : (aw ? "lose" : "")}">${bsdLogoImg(ev.home_team_id || BSD_N2I[normTN(ev.home_team)])}<span class="nm">${tnm(ev.home_team)}</span><span class="sc">${done ? ev.home_score : ""}</span></div>
    <div class="mrow ${aw ? "win" : (hw ? "lose" : "")}">${bsdLogoImg(ev.away_team_id || BSD_N2I[normTN(ev.away_team)])}<span class="nm">${tnm(ev.away_team)}</span><span class="sc">${done ? ev.away_score : ""}</span></div>
  </div><div class="tagcol">${jcTagsHtml(ev.home_team, ev.away_team)}</div></div>`;
}
const BSD_TEAM_REG = {};
const BSD_N2I = {};
function regBsdTeam(id, name) { if (id && name) { BSD_TEAM_REG[id] = name; try { BSD_N2I[normTN(name)] = id; } catch (e) {} } }
let CUR_BSD_LG = 0;
let BSD_BACK_LG = 0; /* v93：F26 球队页返回目标——调用方显式传入的联赛（openBsdTeam fromLg）或从本队赛程推导，替代易被污染的 CUR_BSD_LG/fp3_league 全局 */
const NAVS = [];
let BSD_FROM = "live"; /* 从哪个主视图点进 BSD 详情，返回时回到该视图 */
function navBack() { NAVS.pop(); const f = NAVS[NAVS.length - 1]; if (f) f(); else if (BSD_FROM === "league" || BSD_FROM === "team") openLeague(BSD_BACK_LG || CUR_BSD_LG || Number(localStorage.getItem("fp3_league") || 39)); else showView(BSD_FROM || "live"); }
function bsdEvFilter(kind, btn) {
  document.querySelectorAll("#bsdEvList .tlrow").forEach(r => { r.style.display = (kind === "all" || r.dataset.et === kind) ? "" : "none"; });
  if (btn) { btn.parentElement.querySelectorAll(".chip").forEach(c => c.classList.remove("on")); btn.classList.add("on"); }
}
async function openBsdMatch(evId, fromStack) {
  if (!fromStack) { if (!NAVS.length) BSD_FROM = curView; NAVS.push(() => openBsdMatch(evId, true)); }
  showView("league");
  setTabHighlight(detailTabFromView(BSD_FROM)); /* v95：F39 详情页亮来源视图标签，不亮「数据」 */
  if ($("backLeague")) $("backLeague").style.display = "none";
  const box = $("leagueDetail");
  box.innerHTML = '<div class="spin">加载比赛详情…</div>';
  try {
    const [ev, inc, st, lu] = await Promise.all([
      bsdJson(`/api/v2/events/${evId}/`),
      bsdJson(`/api/v2/events/${evId}/incidents/`).catch(() => null),
      bsdJson(`/api/v2/events/${evId}/stats/`).catch(() => null),
      bsdJson(`/api/v2/events/${evId}/lineups/`).catch(() => null)
    ]);
    regBsdTeam(ev.home_team_id, ev.home_team); regBsdTeam(ev.away_team_id, ev.away_team);
    if (ev.league_id && BSD_LG_REV[ev.league_id]) BSD_BACK_LG = BSD_LG_REV[ev.league_id]; /* v93：F26 详情页打开即记下所属联赛，队名链接的返回目标与之同源 */
    const leagues = await bsdLeagues().catch(() => ({}));
    const lgName = bsdLgCn(ev, leagues[ev.league_id] || "");
    const when = new Date(ev.event_date).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" });
    const finished = ev.status === "finished";
    const sanD = sanitizeLive(ev.current_minute != null ? `${ev.current_minute}'` : null, ev.event_date ? new Date(ev.event_date).getTime() : 0); /* v46：同列表，校验上游直播状态 */
    const live = !finished && ev.period && ev.period !== "NS" && sanD.live && !liveWallDone(ev.event_date, lgName); /* v93：F25/⑤ 详情与列表同一完赛口径 */
    const doneD = finished || sanD.done || liveWallDone(ev.event_date, lgName);
    const koPastD = ev.event_date ? Date.now() - new Date(ev.event_date).getTime() > 30 * 60 * 1000 : false; /* v46：已过开赛时间仍未开赛，标待定 */
    let html = `<button class="backbtn" onclick="navBack()">← 返回</button>`;
    html += `<div class="card" style="text-align:center">
      <div style="color:var(--mut);font-size:12px">${esc(lgName)}${ev.round_label ? " · " + esc(roundLabelCn(ev.round_label)) : ""} · ${when}</div>
      <div style="display:flex;align-items:center;gap:8px;margin-top:10px">
        <div class="teamlink" style="flex:1;font-weight:700;font-size:16px" onclick="openBsdTeam(${ev.home_team_id}, false, ${BSD_LG_REV[ev.league_id] || 0})">${bsdLogoImg(ev.home_team_id)}${tnm(ev.home_team)}</div>
        <div class="bigscore">${ev.home_score ?? "-"} : ${ev.away_score ?? "-"}</div>
        <div class="teamlink" style="flex:1;font-weight:700;font-size:16px" onclick="openBsdTeam(${ev.away_team_id}, false, ${BSD_LG_REV[ev.league_id] || 0})">${bsdLogoImg(ev.away_team_id)}${tnm(ev.away_team)}</div>
      </div>
      <div style="color:var(--mut);font-size:12px;margin-top:4px">${doneD ? `半场 ${ev.home_score_ht ?? "-"}:${ev.away_score_ht ?? "-"} · 已结束` : live ? `进行中 ${ev.current_minute ?? ""}'` : (koPastD ? "待定（已过开赛时间，等待官方确认）" : "未开始")} · 点球队名查看该队详情</div>
      ${live ? `<div style="margin-top:10px;text-align:left">${liveProbBar(sanD.min != null ? sanD.min : 45, ev.home_score, ev.away_score, st && st.stats && st.stats.home ? st.stats.home.red_cards : ev.home_red_cards, st && st.stats && st.stats.away ? st.stats.away.red_cards : ev.away_red_cards, true)}</div>` : ""}
    </div>`;
    /* v94：F33 首屏先出「计算中」占位、实算返回后再渲染真实数据卡；实算无数据才回落样本估算卡（v66 先出估算再跳变导致首屏双概率） */
    html += `<div id="dtPred-bsd-${ev.id}" class="card">🔮 预测 — 计算中…</div><div id="dtHist-bsd-${ev.id}"></div>`;
    const S = st && st.stats;
    if (S && S.home && S.away) {
      const xgv = s => { const v = s.expected_goals != null ? s.expected_goals : (s.xg && s.xg.actual); return v == null ? null : Number(v).toFixed(2); };
      const defs = [
        ["控球率 %", S.home.ball_possession, S.away.ball_possession],
        ["射门", S.home.total_shots, S.away.total_shots],
        ["射正", S.home.shots_on_target, S.away.shots_on_target],
        ["角球", S.home.corner_kicks, S.away.corner_kicks],
        ["犯规", S.home.fouls, S.away.fouls],
        ["黄牌", S.home.yellow_cards, S.away.yellow_cards],
        ["红牌", S.home.red_cards, S.away.red_cards],
        ["越位", S.home.offsides, S.away.offsides],
        ["绝佳机会", S.home.big_chances, S.away.big_chances],
        ["传球", S.home.passes, S.away.passes],
        ["扑救", S.home.total_saves, S.away.total_saves],
        ["xG 预期进球", xgv(S.home), xgv(S.away)]
      ].filter(r => r[1] != null && r[2] != null);
      if (defs.length) html += `<div class="card"><h3>数据统计</h3>` + defs.map(([lb, hv, av]) => {
        const hn = parseFloat(hv), an = parseFloat(av), tot = (hn + an) || 1, hp = Math.max(2, Math.round(hn / tot * 100));
        return `<div class="strow"><span class="v">${hv}</span><span class="bar"><i style="left:0;width:${hp}%;background:var(--acc)"></i></span><span class="lb">${lb}</span><span class="bar"><i style="right:0;width:${Math.max(2, 100 - hp)}%;background:var(--baraway)"></i></span><span class="v r">${av}</span></div>`;
      }).join("") + "</div>";
    }
    if (!live && !doneD && !html.includes("数据统计")) { html += `<div class="card"><h3>数据统计</h3><div class="empty">暂无技术统计，开赛后更新。</div></div>`; } /* v107：N95 未开赛详情此前无数据条，补诚实空态（不编造统计） */
    /* v44：BSD 罚牌原因多为英文原文（如 Foul），常见原因译中文 */
    const reasonCn = r => ({"Foul":"犯规","Handball":"手球","Unsporting behaviour":"非体育行为","Unsporting behavior":"非体育行为","Professional foul":"战术犯规","Time wasting":"拖延时间","Dissent":"抗议裁判","Serious foul play":"严重犯规","Violent conduct":"暴力行为","Second yellow card":"两黄变一红","Delaying the restart":"拖延开球","Simulation":"假摔","Holding":"拉拽","Pushing":"推搡","Tripping":"绊倒","Kicking":"踢人","Elbowing":"肘击","Spitting":"吐口水","Offensive language":"辱骂","Entering the field":"擅自入场","Leaving the field":"擅自离场"}[r] || r);
    const incs = inc && Array.isArray(inc.incidents) ? inc.incidents.filter(x => ["goal", "card", "substitution"].includes(x.type)).slice().sort((a, b) => (a.minute - b.minute) || ((a.added_time || 0) - (b.added_time || 0))) : [];
    if (incs.length) {
      const nG = incs.filter(x => x.type === "goal").length, nC = incs.filter(x => x.type === "card").length, nS = incs.filter(x => x.type === "substitution").length;
      html += `<div class="card"><h3>比赛事件</h3><div class="evchips"><button class="chip on" onclick="bsdEvFilter('all', this)">全部 ${incs.length}</button><button class="chip" onclick="bsdEvFilter('goal', this)">⚽ 进球 ${nG}</button><button class="chip" onclick="bsdEvFilter('card', this)">🟨 罚牌 ${nC}</button><button class="chip" onclick="bsdEvFilter('substitution', this)">🔄 换人 ${nS}</button></div><div id="bsdEvList">` + incs.map(x => {
        const min = x.minute + (x.added_time ? "+" + x.added_time : "") + "'";
        let icon = "🔄", text = "";
        if (x.type === "goal") { icon = "⚽"; text = `${esc(x.player || "")}${x.assist ? ` <span style="color:var(--mut)">(助攻 ${esc(x.assist)})</span>` : ""} <b>${x.home_score}:${x.away_score}</b>`; }
        else if (x.type === "card") { icon = x.card_type === "red" ? "🟥" : "🟨"; text = `${esc(x.player || "")} <span style="color:var(--mut)">${x.card_type === "red" ? "红牌" : "黄牌"}${x.reason ? " · " + esc(reasonCn(x.reason)) : ""}</span>`; }
        else { text = `<span style="color:var(--grn)">${esc(x.player_in || "")}</span> <span style="color:var(--mut)">换下</span> ${esc(x.player_out || "")}`; }
        return `<div class="tlrow" data-et="${x.type}"><span class="min">${min}</span><span class="evic">${icon}</span><span class="evtxt">${text}</span><span class="evteam">${esc(tcn(x.is_home ? ev.home_team : ev.away_team))}</span></div>`;
      }).join("") + "</div></div>";
    } else {
      html += `<div class="card"><h3>比赛事件</h3><div class="empty">暂无事件。</div></div>`; /* v43：0-0 进行中场次此前整个事件区缺失，补空态 */
    }
    const L = lu && lu.lineups;
    /* v48：阵容仅在已开赛/完赛、或开赛前 2 小时内展示——未开赛场次的上游阵容可能是错配数据（阿森纳 vs 皇马详情曾出现别队球员）；另校验阵容侧队名与本场两队一致，不一致的侧不渲染 */
    const koSoon48 = ev.event_date ? (new Date(ev.event_date).getTime() - Date.now() < 2 * 60 * 60 * 1000) : false;
    const luNameOk48 = (side, evName) => { const n = s => deacc(s || "").toLowerCase().replace(/[^a-z0-9]/g, ""); const a = n(side && side.team_name), b = n(evName); return !!(a && b && (a === b || a.indexOf(b) >= 0 || b.indexOf(a) >= 0)); };
    const luSides48 = (live || doneD || koSoon48) && L ? [L.home, L.away].filter((s, ix) => s && luNameOk48(s, ix === 0 ? ev.home_team : ev.away_team)) : [];
    if (luSides48.length === 2) {
      const col = side => `<div class="lucol"><div style="font-weight:700;margin-bottom:2px">${bsdLogoImg(side.team_id)}${esc(tcn(side.team_name))} <span style="color:var(--mut);font-weight:400">${esc(side.formation || "")}</span></div>${(side.players || []).map(pl => `<div class="pl">${pl.jersey_number ?? ""} ${esc(pl.short_name || pl.name)} <span style="color:var(--mut)">${esc(pl.position || "")}${pl.captain ? " ©" : ""}</span></div>`).join("")}${(side.substitutes && side.substitutes.length) ? `<div style="color:var(--mut);font-size:11px;margin-top:6px">替补</div>` + side.substitutes.map(pl => `<div class="pl">${pl.jersey_number ?? ""} ${esc(pl.short_name || pl.name)}</div>`).join("") : ""}</div>`;
      html += `<div class="card"><h3>首发阵容</h3><div class="lucols">${col(luSides48[0])}${col(luSides48[1])}</div></div>`;
    }
    if (!live && !doneD && !html.includes("首发阵容")) { html += `<div class="card"><h3>首发阵容</h3><div class="empty">首发阵容将于开赛前公布。</div></div>`; } /* v107：N95 未开赛详情此前无阵容区，补诚实空态（不编造阵容） */
    const H = ev.head_to_head;
    if (H && H.total_matches) {
      html += `<div class="card"><h3>历史交锋（共 ${H.total_matches} 场）</h3><p class="note">${esc(tcn(ev.home_team))} ${H.home_wins}胜 · 平 ${H.draws} · ${esc(tcn(ev.away_team))} ${H.away_wins}胜 · 总进球 ${H.home_goals}:${H.away_goals}</p>${(H.recent_matches || []).filter(m2 => m2.event_id !== ev.id).slice(0, 5).map(m2 => `<div class="fxrow clk" onclick="openBsdMatch(${m2.event_id})"><span class="dt">${mmdd(m2.date)}</span><span class="vs">${tnmI(m2.home)} vs ${tnmI(m2.away)}</span><span class="rs">${esc(m2.score || "")}</span></div>`).join("")}</div>`;
    }
    if (ev.highlights && ev.highlights.length) html += `<div class="card"><h3>集锦</h3>${ev.highlights.map(hl => `<a href="${esc(hl.url)}" target="_blank" rel="noopener" style="color:var(--acc)">${esc(hl.title || "观看集锦")}</a>`).join("<br>")}</div>`;
    if (!S && !incs.length && !(L && L.home)) html += `<div class="empty">这场比赛暂时没有更细的数据（统计/事件/阵容），基础信息如上。</div>`;
    box.innerHTML = html;
    detailAutoPred(`dtPred-bsd-${ev.id}`, ev.home_team, ev.away_team, lgName, ev.event_date ? new Date(ev.event_date).getTime() : 0);
    /* v62：Highlightly/ScoreBat 缓存的集锦链接异步补进详情（BSD 自带集锦之外）；缓存缺失则什么都不加 */
    try {
      const _evKey62 = String(ev.id || evId);
      box.dataset.ev = _evKey62;
      loadExtHlCache().then(() => {
        if (String(box.dataset.ev) !== _evKey62) return;
        const hits = lookupExtHl(ev.home_team, ev.away_team);
        if (!hits.length) return;
        const seen = new Set();
        const links = [];
        hits.forEach(m => (m.highlights || []).forEach(hl => {
          if (hl.url && !seen.has(hl.url)) { seen.add(hl.url); links.push(`<a href="${esc(hl.url)}" target="_blank" rel="noopener" style="color:var(--acc)">${esc(hl.title || "观看集锦")}（${esc(m.src)}）</a>`); }
        }));
        if (links.length) box.insertAdjacentHTML("beforeend", `<div class="card"><h3>集锦（外部）</h3>${links.join("<br>")}</div>`);
      }).catch(() => {});
    } catch (e) {}
  } catch (e) {
    box.innerHTML = `<div class="empty">比赛详情加载失败：${esc(e.message)}<br><button class="btn ghost" onclick="openBsdMatch(${evId}, true)">重试</button></div>`;
  }
}
async function openBsdTeam(teamId, fromStack, fromLg) {
  if (!fromStack) { if (!NAVS.length) BSD_FROM = curView; NAVS.push(() => openBsdTeam(teamId, true)); }
  if (fromLg) BSD_BACK_LG = fromLg; /* v93：F26 调用方显式传入所属联赛，返回不再依赖 CUR_BSD_LG/fp3_league */
  const name = BSD_TEAM_REG[teamId] || "球队";
  showView("league");
  if ($("backLeague")) $("backLeague").style.display = "none";
  const box = $("leagueDetail");
  box.innerHTML = '<div class="spin">加载球队比赛…</div>';
  try {
    const [fin, up] = await Promise.all([
      bsdFetch(`/api/v2/events/?team_id=${teamId}&status=finished&limit=30`),
      bsdFetch(`/api/v2/events/?team_id=${teamId}&status=notstarted${bsdWin()}&limit=15`)
    ]);
    /* v93：F26 无显式 fromLg 时从本队赛程推导所属联赛（出现次数最多的 league_id → BSD_LG_REV 反查 LG id），
       覆盖积分榜直达/详情队名等未传联赛的入口；显式 fromLg 优先，不被推导覆盖 */
    if (!fromLg) {
      const cnt = {};
      fin.concat(up).forEach(ev => { const b = ev.league_id; if (b != null) cnt[b] = (cnt[b] || 0) + 1; });
      let best = 0, bestN = 0;
      Object.entries(cnt).forEach(([b, n]) => { if (n > bestN) { bestN = n; best = Number(b); } });
      if (best && BSD_LG_REV[best]) BSD_BACK_LG = BSD_LG_REV[best];
    }
  const finS = fin.slice().sort((x, y) => new Date(y.event_date) - new Date(x.event_date)).slice(0, 10);
    const upS = up.slice().sort((x, y) => new Date(x.event_date) - new Date(y.event_date)).slice(0, 8);
    let w = 0, d = 0;
    finS.forEach(ev => { const isH = ev.home_team_id === teamId; const gf = isH ? ev.home_score : ev.away_score, ga = isH ? ev.away_score : ev.home_score; if (gf > ga) w++; else if (gf === ga) d++; });
    const row = ev => {
      const isH = ev.home_team_id === teamId;
      const opp = isH ? ev.away_team : ev.home_team;
      const done = ev.status === "finished";
      const gf = isH ? ev.home_score : ev.away_score, ga = isH ? ev.away_score : ev.home_score;
      const res = !done ? "" : gf > ga ? '<span class="badge bW">胜</span>' : gf === ga ? '<span class="badge bD">平</span>' : '<span class="badge bL">负</span>';
      const right = done ? (gf + ":" + ga) : new Date(ev.event_date).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" });
      return `<div class="fxrow clk" onclick="openBsdMatch(${ev.id})"><span class="dt">${mmdd(ev.event_date)}</span>${res}<span class="vs">${isH ? "vs" : "@ "}${bsdLogoImg(isH ? ev.away_team_id : ev.home_team_id)}${tnmI(opp)}</span><span class="rs">${right}</span></div>`;
    };
    const nextEv = upS[0] || null;
    const nextCard = nextEv ? `<div class="next-card" onclick="openBsdMatch(${nextEv.id})" style="cursor:pointer">
      <div class="next-head"><span>⏱️ 下一场比赛</span><span class="cd-pill">${esc(fmtCountdown(nextEv.event_date))}</span></div>
      <div class="next-vs"><span>${esc(tcn(nextEv.home_team))}</span><span style="color:var(--mut);font-size:13px">VS</span><span>${esc(tcn(nextEv.away_team))}</span></div>
      <div class="note" style="margin-top:6px">开赛时间：${new Date(nextEv.event_date).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false,timeZone:"Asia/Shanghai"})}</div>
    </div>` : "";
    const formBadges = finS.slice(0, 5).map(ev => { const isH = ev.home_team_id === teamId; const gf = isH ? ev.home_score : ev.away_score, ga = isH ? ev.away_score : ev.home_score; const c = gf > ga ? "W" : gf === ga ? "D" : "L"; return `<span class="badge ${c==="W"?"bW":c==="D"?"bD":"bL"}">${c}</span>`; }).join(" ");
    box.innerHTML = `
      <button class="backbtn" onclick="navBack()">← 返回</button>
      <div class="tm-hero">
        <div class="tmn">${bsdLogoImg(teamId)}${esc(tcn(name))}</div>
        <div class="tme">${esc(name)} · 数据源 BSD</div>
        <div class="tm-kpis">
          <div class="tm-kpi"><div class="v">${finS.length}</div><div class="l">近期场次</div></div>
          <div class="tm-kpi"><div class="v">${w}/${d}/${finS.length - w - d}</div><div class="l">胜/平/负</div></div>
          <div class="tm-kpi"><div class="v">${upS.length}</div><div class="l">后续赛程</div></div>
          <div class="tm-kpi"><div class="v" style="font-size:11px;margin-top:3px">${formBadges || "—"}</div><div class="l">近5场</div></div>
        </div>
      </div>
      ${nextCard}
      ${upS.length ? `<div class="card"><h3>后续赛程（点击查看详情）</h3>${upS.map(row).join("")}</div>` : ""}
      ${finS.length ? `<div class="card"><h3>最近赛果</h3>${finS.map(row).join("")}</div>` : ""}
      ${!finS.length && !upS.length ? '<div class="empty">这支球队近期没有比赛数据。</div>' : ""}`;
  } catch (e) {
    box.innerHTML = `<div class="empty">加载失败：${esc(e.message)}<br><button class="btn ghost" onclick="openBsdTeam(${teamId}, true)">重试</button></div>`;
  }
}
async function openLeagueBSD(id, lg, bidOverride) {
  const bid = bidOverride || BSD_LG[id];
  const [stand, fin, up] = await Promise.all([
    bsdJson(`/api/v2/leagues/${bid}/standings/`).catch(() => null),
    bsdFetch(`/api/v2/events/?league_id=${bid}&status=finished&limit=80`).catch(() => []),
    bsdFetch(`/api/v2/events/?league_id=${bid}&status=notstarted${bsdWin()}&limit=100`).catch(() => [])
  ]);
  const seasonName = stand && stand.season ? stand.season.name : "";
  const logoImg = id ? `<img src="${leagueLogo(id)}" alt="" onerror="this.style.display='none'">` : "";
  let rows = [];
  if (stand && stand.standings) rows = Array.isArray(stand.standings) ? stand.standings : Object.entries(stand.standings).flatMap(([g, list]) => (Array.isArray(list) ? list : [list]).map(r => ({ ...r, group: r.group || g }))); /* v107：N17 BSD 积分榜分组对象不再拍平成单表（世界杯等多组联赛原被拍成一张总榜，只见 A 组） */
  /* v109：N17 世界杯 BSD 端只回 A 组时改用缓存 12 组数据——此前仅 BSD 零行才回退，4 行 A 组会直接渲染成单组榜；
     football-data.org 缓存 leagues["1"] 有 48 行 12 组（2026-12-07），带 group 与 form；BSD 回多组时仍优先 BSD */
  let wcSrc = "BSD", wcAt = "";
  const _isWC = String(id) === "1" || (lg && /世界杯/.test(lg.cn || "")) || String(bid) === "27";
  if (_isWC && rows.length) {
    const _gs = new Set(rows.map(r => String(r.group || "A")));
    if (_gs.size <= 1) {
      try {
        const _fd = await loadFootballDataCache().catch(() => null);
        const _wr = (_fd && _fd.leagues && _fd.leagues["1"] && _fd.leagues["1"].standings) || [];
        if (_wr.length > rows.length) { rows = _wr.slice(); wcSrc = "football-data.org 缓存"; wcAt = _fd.updatedAt || ""; }
      } catch (e) {}
    }
  }
  let html = `<div class="lghead" style="margin-top:4px">${logoImg}${esc(lg.cn)} <span class="c">${esc(lg.ct || "")}${seasonName ? " · " + esc(seasonName) : ""} · 数据源 ${esc(wcSrc)}${wcAt ? "（" + esc(wcAt) + "）" : ""}</span></div>`;
  /* v52：BSD 积分榜上游不保证按积分排序（如中超国安 55 分排第 3），按 胜*3+平 重算后排序展示 */
  const bsdPts = r => { const w = Number(r.won), d = Number(r.drawn); return (Number.isFinite(w) && Number.isFinite(d)) ? w * 3 + d : (Number(r.pts) || 0); };
  rows.sort((a, b) => bsdPts(b) - bsdPts(a) || (Number(b.gd) || 0) - (Number(a.gd) || 0) || String(a.team_name || "").localeCompare(String(b.team_name || "")));
  if (rows.length) {
    const bsdStandRow = (r, ix) => { regBsdTeam(r.team_id, r.team_name); const zc = r.zone && r.zone.type === "qualification" ? " q" : r.zone && r.zone.type === "relegation" ? " r" : ""; return `<tr class="trow"${r.team_id ? ` onclick="openBsdTeam(${r.team_id}, false, ${id || 0})"` : ""}><td><span class="rk${zc}">${ix + 1}</span></td><td class="tm">${bsdLogoImg(r.team_id)}${esc(tcn(r.team_name))}</td><td>${r.played}</td><td>${r.won}</td><td>${r.drawn}</td><td>${r.lost}</td><td>${r.gd}</td><td><b>${(()=>{const a=Number(r.won),b=Number(r.drawn);return (r.won!=null&&r.drawn!=null&&Number.isFinite(a)&&Number.isFinite(b))?a*3+b:r.pts;})()}</b></td><td>${r.form ? `<span class="fdots">${String(r.form).split("").map(c => `<span class="badge ${c === "W" ? "bW" : c === "D" ? "bD" : "bL"}">${c === "W" ? "胜" : c === "D" ? "平" : "负"}</span>`).join("")}</span>` : "—"}</td></tr>`; }; /* v109：N17 缓存行无 team_id 时不挂球队页点击（football-data.org 缓存行无 BSD id，点击 openBsdTeam(undefined) 会进错误页）；BSD 路径近 5 场无 form 时显示 — */
    const bsdStandTable = (title, list) => `<div class="card"><h3>${title} <span style="font-size:11px;color:var(--mut);font-weight:400">点任意球队查看它的比赛</span></h3><div class="tblwrap"><table class="stand2"><tr><th>#</th><th style="text-align:left">球队</th><th>赛</th><th>胜</th><th>平</th><th>负</th><th>净</th><th>分</th><th>近5场</th></tr>` + list.map(bsdStandRow).join("") + "</table></div></div>";
    /* v107：N17 多组联赛按组分表（世界杯 12 组此前拍成一张总榜）；无 group 字段时仍为单表 */
    const grpTitle = g => { const mm = String(g).match(/(\d+)/); return mm ? `第 ${mm[1]} 组` : `${g} 组`; };
    if (rows.some(r => r.group != null && r.group !== "")) {
      const groups = new Map();
      rows.forEach(r => { const g = String(r.group || "其他"); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); });
      [...groups.entries()].sort((a, b) => { const na = parseInt((String(a[0]).match(/(\d+)/) || [0, "0"])[1], 10), nb = parseInt((String(b[0]).match(/(\d+)/) || [0, "0"])[1], 10); return na - nb || String(a[0]).localeCompare(String(b[0])); }).forEach(([g, list]) => { html += bsdStandTable(grpTitle(g), list); });
    } else {
      html += bsdStandTable("积分榜", rows);
    }
  }
  let fbStandOk = false;
  if (!rows.length) {
    /* v95：N9 BSD 积分榜失败时用本站缓存回退（此前整段缺失；最近赛果已有 v87 回退）。
       先取 football-data.org 缓存，缺失时再取开源缓存；id 为 0（BSD 直达路径）时按 BSD id 反查联赛 id。 */
    try {
      const _cacheId = id || (Object.keys(BSD_LG).find(k => BSD_LG[k] === bid) || 0) || (Object.keys(LG).find(k => LG[k].cn === lg.cn) || 0);
      let _fb = null, _fbSrc = "", _fbAt = "";
      const _fd3 = await loadFootballDataCache().catch(() => null);
      if (_fd3 && _fd3.leagues && _fd3.leagues[String(_cacheId)]) { _fb = _fd3.leagues[String(_cacheId)]; _fbSrc = "football-data.org"; _fbAt = _fd3.updatedAt || ""; }
      if (!_fb) { const _of3 = await loadOpenFootballCache().catch(() => null); if (_of3 && _of3.leagues && _of3.leagues[String(_cacheId)]) { _fb = _of3.leagues[String(_cacheId)]; _fbSrc = "开源缓存"; _fbAt = _of3.updatedAt || ""; } }
      const _fr = (_fb && _fb.standings) || [];
      if (_fr.length) {
        fbStandOk = true;
        const _srt = _fr.slice().sort((a, b) => ((Number(b.won) || 0) * 3 + (Number(b.drawn) || 0)) - ((Number(a.won) || 0) * 3 + (Number(a.drawn) || 0)) || (Number(b.gd) || 0) - (Number(a.gd) || 0));
        html += `<div class="card"><h3>积分榜 <span style="font-size:11px;color:var(--mut);font-weight:400">BSD 暂无积分榜，取自 ${esc(_fbSrc)} 缓存${_fbAt ? "（" + esc(_fbAt) + "）" : ""}</span></h3><div class="tblwrap"><table class="stand2"><tr><th>#</th><th style="text-align:left">球队</th><th>赛</th><th>胜</th><th>平</th><th>负</th><th>净</th><th>分</th><th>近5场</th></tr>` +
          _srt.map((r, ix) => `<tr><td><span class="rk">${r.position || ix + 1}</span></td><td class="tm">${crestImg(r.team_name)}${esc(tcn(r.team_name))}</td><td>${r.played}</td><td>${r.won}</td><td>${r.drawn}</td><td>${r.lost}</td><td>${r.gd ?? "-"}</td><td><b>${(()=>{const a=Number(r.won),b=Number(r.drawn);return (r.won!=null&&r.drawn!=null&&Number.isFinite(a)&&Number.isFinite(b))?a*3+b:r.pts;})()}</b></td><td><span class="fdots">${(r.form || "").split("").map(c => `<span class="badge ${c === "W" ? "bW" : c === "D" ? "bD" : "bL"}">${c === "W" ? "胜" : c === "D" ? "平" : "负"}</span>`).join("")}</span></td></tr>`).join("") + "</table></div></div>";
      }
    } catch (e) {}
  }
  const finS = fin.slice().sort((x, y) => new Date(y.event_date) - new Date(x.event_date)).slice(0, 10);
  const upS = up.filter(ev => ev.status === "notstarted").slice().sort((x, y) => new Date(x.event_date) - new Date(y.event_date)).slice(0, 12);
  if (finS.length) html += `<div class="card"><h3>最近赛果</h3>${finS.map(bsdFxRow).join("")}</div>`;
  else {
    /* v87：BSD 最近赛果偶发为空（接口抖动）时本站此前直接省略该区（F2）；用 football-data.org 缓存补齐，不留空白 */
    try {
      const fdAll2 = await loadFootballDataCache();
      const fdLg2 = fdAll2 && fdAll2.leagues && fdAll2.leagues[String(id)];
      const fdRecent = (fdLg2 && fdLg2.recent) || [];
      if (fdRecent.length) html += `<div class="card"><h3>最近赛果</h3>${fdRecent.slice(0, 10).map(ofMatchRow).join("")}<p class="note">BSD 暂无最近赛果，取自 football-data.org 缓存。</p></div>`;
    } catch (e) {}
  }
  if (upS.length) html += `<div class="card"><h3>后续赛程</h3>${upS.map(bsdFxRow).join("")}</div>`;
  else if (rows.length) html += `<div class="card"><h3>后续赛程</h3><div class="empty">暂无后续赛程。</div></div>`;
  if (!rows.length && !fbStandOk && !finS.length && !upS.length) throw new Error("BSD 暂无该联赛数据");
  return html;
}

async function openBsdLeagueDirect(bid, rawName, rawCountry) {
  showView("league");
  if ($("backLeague")) $("backLeague").style.display = "";
  const box = $("leagueDetail");
  box.innerHTML = '<div class="spin">加载联赛数据…</div>';
  CUR_BSD_LG = 0;
  try {
    const lg = { cn: lcn(rawName, rawCountry) || rawName || ("联赛 " + bid), ct: countryCN(rawCountry || "") };
    box.innerHTML = await openLeagueBSD(0, lg, bid);
  } catch (e) {
    box.innerHTML = `<div class="empty">BSD 联赛加载失败：${esc(e.message)}<br><button class="btn ghost" onclick="openBsdLeagueDirect(${bid}, '${esc(rawName)}', '${esc(rawCountry)}')" style="margin-top:8px">重试</button></div>`;
  }
}
async function loadLiveBSD() {
  return bsdFetch("/api/v2/events/live/");
}
async function loadTodayBSD() {
  const dPrev = ymd(new Date(Date.now() - 864e5));
  const d = ymd(new Date());
  return bsdFetch(`/api/v2/events/?date_from=${dPrev}&date_to=${d}&limit=200`);
}
async function bsdTodayGroupsHtml(items) {
  const leagues = await bsdLeagues();
  /* v94：F29 去重键双向（主客互换容忍）+ 同队同时间冲突守卫（bsdDedupeWithClash） */
  const normT = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/fc$/, "");
  const tmN = (ev, side) => ev[side + "_team"] || (ev[side] && ev[side].name) || ev[side + "_team_name"] || ""; /* 与 bsdTeamName 同字段回退 */
  const deduped = bsdDedupeWithClash(items, tmN, normT);
  return deduped.slice().sort((a, b) => new Date(a.event_date) - new Date(b.event_date)).map(ev => {
    const lid = ev.league_id ?? (ev.league && ev.league.id) ?? 0;
    const raw = ev.league_name || (ev.league && ev.league.name) || leagues[lid] || ("联赛 " + lid);
    return bsdRow(ev, bsdLgCn(ev, raw), bsdIsHot(ev, raw));
  }).join("");
}
/* v94：F29 BSD 列表去重（主客互换容忍 + 同队同时间冲突守卫）——同一球队不可能在 12 小时内
   踢两场不同对阵（BSD 上游错配会把同一球队放进多场对阵；沙特联同日多场常间隔 2–3 小时，
   v94 的 150 分钟窗口漏掉了 180 分钟间隔的重复场，v95 放宽至 720 分钟）。冲突时保留竞彩/ESPN 已核验的对阵，
   否则保留先到的；主客互换的同一场只留一张。 */
/* v96：F31 对偶键——英文键（teamKeyEn，与全站 ssKeysOf 同口径）+ 中文键（tcn 归一后 ssNormCn），任一键重合即同一场。
   只用英文键时 BSD 行内变体（CD Castellón vs Castellón、Abha vs Abha Club、SD Eibar vs Eibar）键分裂漏合并；
   只用中文键时裸名未登记同样分裂——双轨互补，裸名别名见 v96 TEAM_CN 补齐。冲突守卫的队键同样双轨，
   否则 Abha/Abha Club 变体可绕过同队 720 分钟守卫（F29 沙特联同日双卡同类）。 */
function bsdDedupeWithClash(items, tmN, normT) {
  const seenId = new Set(), seenPair = new Set();
  const teamMap = new Map(); /* teamKey -> { t: koMs, idx, pk } */
  const kept = [];
  const cnOf = s => { try { return ssNormCn(tcn(s)); } catch (e) { return ""; } };
  const enOf = s => { try { return teamKeyEn(s); } catch (e) { return normT(s); } };
  const pairKeysOf = ev => {
    const d = (ev.event_date ? cstDay(ev.event_date) : "") || String(ev.event_date || "").slice(0, 10); /* v107：N86 去重日期按北京时间日历日（此前取源字符串日期，同一场两写法日期不同即漏合并） */
    const e1 = enOf(tmN(ev, "home")), e2 = enOf(tmN(ev, "away"));
    const c1 = cnOf(tmN(ev, "home")), c2 = cnOf(tmN(ev, "away"));
    const out = [];
    if (e1 && e2) { out.push(e1 + "|" + e2 + "|" + d, e2 + "|" + e1 + "|" + d); }
    if (c1 && c2) { out.push(c1 + "|" + c2 + "|" + d, c2 + "|" + c1 + "|" + d); }
    return out;
  };
  const teamKeysOf = ev => {
    const out = [];
    [tmN(ev, "home"), tmN(ev, "away")].forEach(n => {
      const e = enOf(n), c = cnOf(n);
      if (e) out.push(e);
      if (c && c !== e) out.push(c);
    });
    return out;
  };
  const koMsOf = ev => ev.event_date ? new Date(ev.event_date).getTime() : 0;
  const corroborated = ev => {
    try {
      const mmdd = ev.event_date ? cstDay(ev.event_date).slice(5) : "";
      if (!/^\d{2}-\d{2}$/.test(mmdd)) return false;
      return !!lgOvLookup(tmN(ev, "home"), tmN(ev, "away"), mmdd);
    } catch (e) { return false; }
  };
  for (const ev of (items || [])) {
    if (ev.id != null) { if (seenId.has(ev.id)) continue; seenId.add(ev.id); }
    const pks = pairKeysOf(ev);
    const pk = pks[0] || "";
    if (pks.some(k => seenPair.has(k))) continue;
    pks.forEach(k => seenPair.add(k));
    const ko = koMsOf(ev);
    const tks = teamKeysOf(ev);
    let clashIdx = -1;
    for (const tk of tks) {
      const prev = teamMap.get(tk);
      if (prev && ko && prev.t && Math.abs(ko - prev.t) <= 720 * 60 * 1000 && prev.pk !== pk) { clashIdx = prev.idx; break; }
    }
    if (clashIdx >= 0) {
      const oldEv = kept[clashIdx];
      if (corroborated(ev) && oldEv && !corroborated(oldEv)) {
        teamKeysOf(oldEv).forEach(k => { if (teamMap.get(k) && teamMap.get(k).idx === clashIdx) teamMap.delete(k); });
        kept[clashIdx] = ev;
        tks.forEach(k => teamMap.set(k, { t: ko, idx: clashIdx, pk }));
      }
      continue;
    }
    const idx = kept.length;
    kept.push(ev);
    tks.forEach(k => teamMap.set(k, { t: ko, idx, pk }));
  }
  /* v107：N86 兜底——同一天同一对球队只留一张（两写法日期/拼写都不同时前面的键仍可能分裂；单日列表内同一对球队不可能合法出现两次） */
  const seenNoDate = new Set(), finalKept = [];
  for (const ev of kept) {
    const e1 = enOf(tmN(ev, "home")), e2 = enOf(tmN(ev, "away"));
    const c1 = cnOf(tmN(ev, "home")), c2 = cnOf(tmN(ev, "away"));
    const k = (e1 && e2) ? [e1, e2].sort().join("|") : (c1 && c2) ? [c1, c2].sort().join("|") : "";
    if (k && seenNoDate.has(k)) continue;
    if (k) seenNoDate.add(k);
    finalKept.push(ev);
  }
  return finalKept;
}
/* BSD 联赛名 → 中文（带国家消歧，见 lcn） */
/* v91：联赛名以 BSD 联赛 id 为准（BSD_LG_REV 反查 AF id → LG 中文名），不再只信自由文本联赛名：
   BSD 事件的 league_name 字符串曾把欧冠场（阿森纳-皇马）标成「英冠」，而 id 映射与 ESPN/AF 均一致；
   id 未登记时回退 lcn 字符串翻译。 */
function bsdLgCn(ev, raw) {
  /* v94：F28/F35 竞彩+ESPN 已核验数据优先覆盖 BSD 标签（BSD 上游偶发标错联赛，如欧冠场标欧联）；
     未覆盖时仍走 id 路径（非竞彩场次不受影响） */
  try {
    const mmdd = ev.event_date ? cstDay(ev.event_date).slice(5) : "";
    if (/^\d{2}-\d{2}$/.test(mmdd)) {
      const ov = lgOvLookup(bsdTeamName(ev, "home"), bsdTeamName(ev, "away"), mmdd);
      if (ov) return ov;
    }
  } catch (e) {}
  const lid = ev.league_id ?? (ev.league && ev.league.id) ?? 0;
  if (lid && BSD_LG_REV[lid] != null && LG[BSD_LG_REV[lid]]) return lgCnCanon(LG[BSD_LG_REV[lid]].cn);
  return lgCnCanon(lcn(raw, BSD_LG_CT[lid] || ""));
}
async function bsdGroupsHtml(items) {
  const leagues = await bsdLeagues();
  /* v94：F29 去重键双向（主客互换容忍）+ 同队同时间冲突守卫（bsdDedupeWithClash，与 bsdTodayGroupsHtml 同口径） */
  const normT = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/fc$/, "");
  const tmN = (ev, side) => ev[side + "_team"] || (ev[side] && ev[side].name) || ev[side + "_team_name"] || ""; /* 与 bsdTeamName 同字段回退 */
  const deduped = bsdDedupeWithClash(items, tmN, normT);
  return deduped.map(ev => {
    const lid = ev.league_id ?? (ev.league && ev.league.id) ?? 0;
    const raw = ev.league_name || (ev.league && ev.league.name) || leagues[lid] || ("联赛 " + lid);
    return bsdRow(ev, bsdLgCn(ev, raw), bsdIsHot(ev, raw));
  }).join("");
}

/* ---------- 基础字典 ---------- */
const LG = {
  39:{cn:"英超",en:"Premier League",ct:"英格兰",rg:"欧洲"},140:{cn:"西甲",en:"La Liga",ct:"西班牙",rg:"欧洲",aliases:["LaLiga"]},
  135:{cn:"意甲",en:"Serie A",ct:"意大利",rg:"欧洲"},78:{cn:"德甲",en:"Bundesliga",ct:"德国",rg:"欧洲"},
  61:{cn:"法甲",en:"Ligue 1",ct:"法国",rg:"欧洲"},2:{cn:"欧冠",en:"Champions League",ct:"欧洲",rg:"欧洲",aliases:["UEFA Champions League"]},
  3:{cn:"欧联",en:"Europa League",ct:"欧洲",rg:"欧洲",aliases:["UEFA Europa League"]},848:{cn:"欧协联",en:"Conference League",ct:"欧洲",rg:"欧洲",aliases:["UEFA Conference League","UEFA Europa Conference League"]},
  88:{cn:"荷甲",en:"Eredivisie",ct:"荷兰",rg:"欧洲"},94:{cn:"葡超",en:"Primeira Liga",ct:"葡萄牙",rg:"欧洲",aliases:["Liga Portugal"]},
  40:{cn:"英冠",en:"Championship",ct:"英格兰",rg:"欧洲"},45:{cn:"英足总杯",en:"FA Cup",ct:"英格兰",rg:"欧洲"},
  48:{cn:"英联杯",en:"EFL Cup",ct:"英格兰",rg:"欧洲",aliases:["Carabao Cup","League Cup"]},
  143:{cn:"西班牙国王杯",en:"Copa del Rey",ct:"西班牙",rg:"欧洲"},81:{cn:"德国杯",en:"DFB Pokal",ct:"德国",rg:"欧洲",aliases:["DFB-Pokal"]},
  137:{cn:"意大利杯",en:"Coppa Italia",ct:"意大利",rg:"欧洲"},66:{cn:"法国杯",en:"Coupe de France",ct:"法国",rg:"欧洲"},
  79:{cn:"德乙",en:"2. Bundesliga",ct:"德国",rg:"欧洲"},141:{cn:"西乙",en:"Segunda División",ct:"西班牙",rg:"欧洲",aliases:["LaLiga 2","Segunda Division"]},
  62:{cn:"法乙",en:"Ligue 2",ct:"法国",rg:"欧洲"},136:{cn:"意乙",en:"Serie B",ct:"意大利",rg:"欧洲"},
  179:{cn:"苏超",en:"Premiership",ct:"苏格兰",rg:"欧洲",aliases:["Scottish Premiership"]},
  144:{cn:"比甲",en:"Jupiler Pro League",ct:"比利时",rg:"欧洲",aliases:["Pro League","First Division A"]},
  203:{cn:"土超",en:"Süper Lig",ct:"土耳其",rg:"欧洲",aliases:["Super Lig"]},
  103:{cn:"挪超",en:"Eliteserien",ct:"挪威",rg:"欧洲"},113:{cn:"瑞典超",en:"Allsvenskan",ct:"瑞典",rg:"欧洲"},
  119:{cn:"丹超",en:"Superliga",ct:"丹麦",rg:"欧洲",aliases:["Danish Superliga"]},
  169:{cn:"中超",en:"Super League",ct:"中国",rg:"中国",aliases:["Chinese Super League"]},
  98:{cn:"日职联",en:"J1 League",ct:"日本",rg:"亚洲",aliases:["J.League"]},99:{cn:"日职乙",en:"J2 League",ct:"日本",rg:"亚洲"},
  292:{cn:"韩K联",en:"K League 1",ct:"韩国",rg:"亚洲"},17:{cn:"亚冠精英赛",en:"AFC Champions League",ct:"亚洲",rg:"亚洲",aliases:["AFC Champions League Elite"]},
  307:{cn:"沙特联",en:"Pro League",ct:"沙特阿拉伯",rg:"亚洲",aliases:["Saudi Pro League"]},188:{cn:"澳超",en:"A-League",ct:"澳大利亚",rg:"亚洲",aliases:["A-League Men"]},
  253:{cn:"美职联",en:"MLS",ct:"美国",rg:"美洲",aliases:["Major League Soccer"]},
  71:{cn:"巴甲",en:"Serie A",ct:"巴西",rg:"美洲",aliases:["Brasileirao","Brasileirão Série A"]},
  128:{cn:"阿甲",en:"Liga Profesional",ct:"阿根廷",rg:"美洲",aliases:["Liga Profesional Argentina"]},
  13:{cn:"解放者杯",en:"Copa Libertadores",ct:"美洲",rg:"美洲"},
  1:{cn:"世界杯",en:"World Cup",ct:"国际",rg:"国际",aliases:["FIFA World Cup"]},
  4:{cn:"欧洲杯",en:"Euro Championship",ct:"国际",rg:"国际",aliases:["UEFA Euro"]},
  5:{cn:"欧国联",en:"Nations League",ct:"欧洲",rg:"国际",aliases:["UEFA Nations League"]},
  218:{cn:"奥地利甲",en:"Bundesliga",ct:"奥地利",rg:"欧洲"},
  207:{cn:"瑞士超",en:"Super League",ct:"瑞士",rg:"欧洲"},
  197:{cn:"希超",en:"Super League",ct:"希腊",rg:"欧洲"},
  106:{cn:"波兰甲",en:"Ekstraklasa",ct:"波兰",rg:"欧洲"},
  345:{cn:"捷克甲",en:"1. Liga",ct:"捷克",rg:"欧洲"},
  262:{cn:"墨超",en:"Liga MX",ct:"墨西哥",rg:"美洲"},
  41:{cn:"英甲",en:"League One",ct:"英格兰",rg:"欧洲"},
  42:{cn:"英乙",en:"League Two",ct:"英格兰",rg:"欧洲"},
  95:{cn:"葡甲",en:"Segunda Liga",ct:"葡萄牙",rg:"欧洲"},
  89:{cn:"荷乙",en:"Eerste Divisie",ct:"荷兰",rg:"欧洲"},
  11:{cn:"南美杯",en:"Copa Sudamericana",ct:"美洲",rg:"美洲"},
  72:{cn:"巴乙",en:"Serie B",ct:"巴西",rg:"美洲"},
  244:{cn:"芬超",en:"Veikkausliiga",ct:"芬兰",rg:"欧洲"}
};
const HOT = [39,140,135,78,61,2,3,848,88,94,40,45,48,143,81,137,66,169,98,292,17,307,253,71,128,13,1,4,5,188]; /* v77：补入澳超（188），竞彩常选联赛齐全 */
Object.entries(TEAM_CN).forEach(([en, cn]) => { TEAM_EN[cn] = en; });
Object.assign(TEAM_EN, JC_EN);
/* 中超球队英文名 → 中文（v41：BSD 中超积分榜/赛果用英文队名，JC_EN 只有中文→英文，需反向补齐） */
Object.assign(TEAM_CN, {"Beijing Guoan":"北京国安","Shanghai Port":"上海海港","Shanghai Shenhua":"上海申花","Chengdu Rongcheng":"成都蓉城","Tianjin Jinmen Tiger":"天津津门虎","Zhejiang Professional":"浙江","Henan Songshan Longmen":"河南","Wuhan Three Towns":"武汉三镇","Changchun Yatai":"长春亚泰","Qingdao Hainiu":"青岛海牛","Shenzhen Peng City":"深圳新鹏城","Yunnan Yukun":"云南玉昆","Qingdao West Coast":"青岛西海岸","Liaoning Tieren":"辽宁铁人","Henan":"河南","Zhejiang":"浙江","Chongqing Tonglianglong":"重庆铜梁龙"});
const deacc = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
Object.assign(TEAM_CN, {"Benfica":"本菲卡","Besiktas":"贝西克塔斯","Bayer 04 Leverkusen":"勒沃库森","Olympiacos":"奥林匹亚科斯","Union Saint-Gilloise":"圣吉尔联合","Royale Union Saint-Gilloise":"圣吉尔联合","Ferencvaros TC":"费伦茨瓦罗斯","Tottenham Hotspur":"热刺","Manchester City":"曼城","Manchester United":"曼联","Newcastle United":"纽卡斯尔联","West Ham United":"西汉姆联","Wolverhampton Wanderers":"狼队","Brighton & Hove Albion":"布莱顿","Crystal Palace":"水晶宫","Nottingham Forest":"诺丁汉森林","AFC Bournemouth":"伯恩茅斯","Leeds United":"利兹联","Sheffield United":"谢菲尔德联","West Bromwich Albion":"西布朗","Queens Park Rangers":"女王公园巡游者","Norwich City":"诺维奇","Watford":"沃特福德","Middlesbrough":"米德尔斯堡","Blackburn Rovers":"布莱克本","Stoke City":"斯托克城","Swansea City":"斯旺西","Cardiff City":"卡迪夫城","Hull City":"赫尔城","Coventry City":"考文垂","Preston North End":"普雷斯顿","Bristol City":"布里斯托尔城","Millwall":"米尔沃尔","Portsmouth":"朴茨茅斯","Southampton":"南安普顿","Leicester City":"莱斯特城","Ipswich Town":"伊普斯维奇","Charlton Athletic":"查尔顿","Oxford United":"牛津联","Wrexham":"雷克斯汉姆","Birmingham City":"伯明翰","Derby County":"德比郡","Atletico de Madrid":"马德里竞技","Club Atlético de Madrid":"马德里竞技","Shandong Taishan":"山东泰山","Athletic Bilbao":"毕尔巴鄂竞技","Real Sociedad":"皇家社会","Villarreal CF":"比利亚雷亚尔","Valencia CF":"瓦伦西亚","Sevilla FC":"塞维利亚","Real Betis Balompie":"皇家贝蒂斯","RC Celta de Vigo":"塞尔塔","CA Osasuna":"奥萨苏纳","RCD Mallorca":"马洛卡","Girona FC":"赫罗纳","Rayo Vallecano":"巴列卡诺","Getafe CF":"赫塔菲","RCD Espanyol":"西班牙人","Deportivo Alaves":"阿拉维斯竞技","Levante UD":"莱万特","Elche CF":"埃尔切","Real Oviedo":"皇家奥维耶多","FC Barcelona":"巴塞罗那","Inter Milan":"国际米兰","AC Milan":"AC米兰","SSC Napoli":"那不勒斯","Juventus FC":"尤文图斯","AS Roma":"罗马","SS Lazio":"拉齐奥","Atalanta BC":"亚特兰大","ACF Fiorentina":"佛罗伦萨","Bologna FC":"博洛尼亚","Torino FC":"都灵","Udinese Calcio":"乌迪内斯","Genoa CFC":"热那亚","Como 1907":"科莫","US Sassuolo":"萨索洛","Cagliari Calcio":"卡利亚里","Parma Calcio":"帕尔马","US Lecce":"莱切","Hellas Verona":"维罗纳","Pisa SC":"比萨","US Cremonese":"克雷莫纳","FC Bayern Munich":"拜仁慕尼黑","Borussia Dortmund":"多特蒙德","RB Leipzig":"RB莱比锡","Bayer 04 Leverkusen":"勒沃库森","VfB Stuttgart":"斯图加特","Eintracht Frankfurt":"法兰克福","SC Freiburg":"弗赖堡","TSG 1899 Hoffenheim":"霍芬海姆","SV Werder Bremen":"云达不莱梅","VfL Wolfsburg":"沃尔夫斯堡","Borussia Monchengladbach":"门兴格拉德巴赫","FC Augsburg":"奥格斯堡","1. FC Union Berlin":"柏林联合","1. FSV Mainz 05":"美因茨","FC St. Pauli":"圣保利","Hamburger SV":"汉堡","1. FC Koln":"科隆","1. FC Heidenheim":"海登海姆","Paris Saint-Germain":"巴黎圣日耳曼","Olympique de Marseille":"马赛","AS Monaco":"摩纳哥","Lille OSC":"里尔","Olympique Lyonnais":"里昂","Stade Rennais":"雷恩","OGC Nice":"尼斯","RC Lens":"朗斯","RC Strasbourg Alsace":"斯特拉斯堡","Toulouse FC":"图卢兹","Stade Brestois":"布雷斯特","FC Nantes":"南特","Angers SCO":"昂热","AJ Auxerre":"欧塞尔","Le Havre AC":"勒阿弗尔","FC Lorient":"洛里昂","Paris FC":"巴黎FC","FC Metz":"梅斯","Sporting CP":"葡萄牙体育","SL Benfica":"本菲卡","FC Porto":"波尔图","SC Braga":"布拉加","Vitoria de Guimaraes":"吉马良斯","PSV Eindhoven":"埃因霍温","AFC Ajax":"阿贾克斯","Feyenoord Rotterdam":"费耶诺德"});
Object.assign(TEAM_CN, {"Real Racing Club":"桑坦德竞技","Racing de Santander":"桑坦德竞技","Racing Club de Avellaneda":"阿韦亚内达竞技"});
Object.assign(TEAM_CN, {"Pirin Blagoevgrad":"皮林","Radnicki NIS":"尼什拉德尼奇基","Radnički Niš":"尼什拉德尼奇基","IMT Novi Beograd":"新贝尔格莱德IMT","Fard Alborz":"法德阿尔博尔兹","Novin Ahvaz":"诺文阿瓦兹"});
Object.assign(TEAM_CN, {"Willem II Tilburg":"威廉二世","Willem II":"威廉二世","Sporting Braga":"布拉加","SC Braga":"布拉加","FC Arouca":"阿罗卡","Arouca":"阿罗卡","Académico Viseu FC":"维塞乌学院","Académico Viseu":"维塞乌学院","FC Alverca":"阿尔韦卡","Alverca":"阿尔韦卡","CF Estrela Amadora":"阿马多拉星","Estrela Amadora":"阿马多拉星","CD Nacional":"马德拉国民","Nacional":"马德拉国民","Vitória SC":"吉马良斯胜利","Vitoria Guimaraes":"吉马良斯胜利","CS Marítimo":"马里迪莫","Marítimo":"马里迪莫","Estoril Praia":"埃斯托里尔","Estoril":"埃斯托里尔"});
Object.assign(TEAM_CN, {"Frosinone":"弗洛西诺内","Monza":"蒙扎","Venezia":"威尼斯","FC Bayern München":"拜仁慕尼黑","Bayern München":"拜仁慕尼黑","SV 07 Elversberg":"埃尔弗斯贝格","Elversberg":"埃尔弗斯贝格","FC Schalke 04":"沙尔克04","Schalke 04":"沙尔克04","Borussia M'gladbach":"门兴格拉德巴赫","LOSC Lille":"里尔","Le Mans":"勒芒","RC Strasbourg":"斯特拉斯堡","Strasbourg":"斯特拉斯堡","Troyes":"特鲁瓦","Club Brugge KV":"布鲁日","Club Brugge":"布鲁日","Bodø/Glimt":"博德闪耀","LASK":"林茨","SK Slavia Praha":"布拉格斯拉维亚","Slavia Praha":"布拉格斯拉维亚","Fenerbahce":"费内巴切","Fenerbahçe":"费内巴切","FC Basel 1893":"巴塞尔","Basel":"巴塞尔","SK Sturm Graz":"格拉茨风暴","Sturm Graz":"格拉茨风暴","FCSB":"布加勒斯特星","Feyenoord":"费耶诺德","Wolverhampton":"狼队","Bolton Wanderers":"博尔顿","Lincoln City":"林肯城","Fleetwood Town":"弗利特伍德"});
Object.assign(TEAM_CN, {"Daejeon Hana Citizen":"大田韩亚市民","Ulsan HD":"蔚山HD","Machida Zelvia":"町田泽维亚","FC Machida Zelvia":"町田泽维亚","Wellington Phoenix":"惠灵顿凤凰","Western Sydney Wanderers":"西悉尼流浪者","Adelaide United":"阿德莱德联","Melbourne Victory":"墨尔本胜利","Melbourne City":"墨尔本城","Brisbane Roar":"布里斯班狮吼","Central Coast Mariners":"中央海岸水手","Newcastle Jets":"纽卡斯尔喷气机","Perth Glory":"珀斯光荣","Western United":"西部联","Seoul E-Land FC":"首尔依恋","Jeonbuk Hyundai Motors":"全北现代","Incheon United":"仁川联","Pohang Steelers":"浦项制铁","Jeju SK":"济州SK","Suwon FC":"水原FC","Gimcheon Sangmu":"金泉尚武","Daegu FC":"大邱FC"});
Object.assign(TEAM_CN, {"Daejeon Hana Citizen":"大田韩亚市民","Ulsan HD":"蔚山HD","Machida Zelvia":"町田泽维亚","FC Machida Zelvia":"町田泽维亚","Wellington Phoenix":"惠灵顿凤凰","Western Sydney Wanderers":"西悉尼流浪者","Adelaide United":"阿德莱德联","Melbourne Victory":"墨尔本胜利","Melbourne City":"墨尔本城","Brisbane Roar":"布里斯班狮吼","Central Coast Mariners":"中央海岸水手","Newcastle Jets":"纽卡斯尔喷气机","Perth Glory":"珀斯光荣","Western United":"西部联","Seoul E-Land FC":"首尔依恋","Jeonbuk Hyundai Motors":"全北现代","Incheon United":"仁川联","Pohang Steelers":"浦项制铁","Jeju SK":"济州SK","Suwon FC":"水原FC","Gimcheon Sangmu":"金泉尚武","Daegu FC":"大邱FC"});
/* 国家队中文名（v32） */
Object.assign(TEAM_CN, {"Poland":"波兰","Sweden":"瑞典","Bosnia & Herzegovina":"波黑","Bosnia and Herzegovina":"波黑","Romania":"罗马尼亚","Israel":"以色列","Austria":"奥地利","Ireland":"爱尔兰","Republic of Ireland":"爱尔兰","Kosovo":"科索沃","Ukraine":"乌克兰","Georgia":"格鲁吉亚","Norway":"挪威","England":"英格兰","Scotland":"苏格兰","Wales":"威尔士","Northern Ireland":"北爱尔兰","France":"法国","Germany":"德国","Spain":"西班牙","Italy":"意大利","Portugal":"葡萄牙","Netherlands":"荷兰","Belgium":"比利时","Croatia":"克罗地亚","Denmark":"丹麦","Switzerland":"瑞士","Czech Republic":"捷克","Czechia":"捷克","Slovakia":"斯洛伐克","Hungary":"匈牙利","Serbia":"塞尔维亚","Slovenia":"斯洛文尼亚","Albania":"阿尔巴尼亚","Greece":"希腊","Turkey":"土耳其","Türkiye":"土耳其","Russia":"俄罗斯","Finland":"芬兰","Iceland":"冰岛","Estonia":"爱沙尼亚","Latvia":"拉脱维亚","Lithuania":"立陶宛","Belarus":"白俄罗斯","Moldova":"摩尔多瓦","Montenegro":"黑山","North Macedonia":"北马其顿","Bulgaria":"保加利亚","Cyprus":"塞浦路斯","Malta":"马耳他","Luxembourg":"卢森堡","Liechtenstein":"列支敦士登","Andorra":"安道尔","San Marino":"圣马力诺","Gibraltar":"直布罗陀","Faroe Islands":"法罗群岛","Armenia":"亚美尼亚","Azerbaijan":"阿塞拜疆","Kazakhstan":"哈萨克斯坦","USA":"美国","United States":"美国","Mexico":"墨西哥","Canada":"加拿大","Brazil":"巴西","Argentina":"阿根廷","Uruguay":"乌拉圭","Chile":"智利","Colombia":"哥伦比亚","Peru":"秘鲁","Ecuador":"厄瓜多尔","Paraguay":"巴拉圭","Venezuela":"委内瑞拉","Bolivia":"玻利维亚","Japan":"日本","South Korea":"韩国","Korea Republic":"韩国","China":"中国","China PR":"中国","Australia":"澳大利亚","Iran":"伊朗","Iraq":"伊拉克","Saudi Arabia":"沙特阿拉伯","Qatar":"卡塔尔","United Arab Emirates":"阿联酋","UAE":"阿联酋","Uzbekistan":"乌兹别克斯坦","Thailand":"泰国","Vietnam":"越南","Indonesia":"印度尼西亚","Malaysia":"马来西亚","Singapore":"新加坡","India":"印度","Hong Kong":"中国香港","New Zealand":"新西兰","Egypt":"埃及","Morocco":"摩洛哥","Nigeria":"尼日利亚","Senegal":"塞内加尔","Cameroon":"喀麦隆","Ghana":"加纳","Algeria":"阿尔及利亚","Tunisia":"突尼斯","South Africa":"南非","Ivory Coast":"科特迪瓦","Mali":"马里","Angola":"安哥拉","Zambia":"赞比亚","Kenya":"肯尼亚","Ethiopia":"埃塞俄比亚","DR Congo":"刚果金","Congo DR":"刚果金","Honduras":"洪都拉斯","Panama":"巴拿马","Costa Rica":"哥斯达黎加","Jamaica":"牙买加","Haiti":"海地","Curacao":"库拉索","Curaçao":"库拉索","Suriname":"苏里南","Cape Verde":"佛得角","Gabon":"加蓬","Burkina Faso":"布基纳法索","Guinea":"几内亚","Benin":"贝宁","Mozambique":"莫桑比克","Uganda":"乌干达","Tanzania":"坦桑尼亚","Namibia":"纳米比亚","Botswana":"博茨瓦纳","Zimbabwe":"津巴布韦","Togo":"多哥","Sudan":"苏丹","Libya":"利比亚","Mauritania":"毛里塔尼亚","Comoros":"科摩罗","Madagascar":"马达加斯加","Jordan":"约旦","Syria":"叙利亚","Lebanon":"黎巴嫩","Palestine":"巴勒斯坦","Oman":"阿曼","Bahrain":"巴林","Kuwait":"科威特","Yemen":"也门","Kyrgyzstan":"吉尔吉斯斯坦","Tajikistan":"塔吉克斯坦","Turkmenistan":"土库曼斯坦","Afghanistan":"阿富汗","Pakistan":"巴基斯坦","Bangladesh":"孟加拉国","Myanmar":"缅甸","Cambodia":"柬埔寨","Laos":"老挝","Philippines":"菲律宾","Mongolia":"蒙古","North Korea":"朝鲜","Korea DPR":"朝鲜","Chinese Taipei":"中国台北","Guam":"关岛","Fiji":"斐济","Solomon Islands":"所罗门群岛","Vanuatu":"瓦努阿图","Tahiti":"塔希提","New Caledonia":"新喀里多尼亚","Papua New Guinea":"巴布亚新几内亚","El Salvador":"萨尔瓦多","Guatemala":"危地马拉","Trinidad and Tobago":"特立尼达和多巴哥","Dominican Republic":"多米尼加","Nicaragua":"尼加拉瓜","Belize":"伯利兹","Guyana":"圭亚那","Grenada":"格林纳达","Bermuda":"百慕大","Puerto Rico":"波多黎各","Cuba":"古巴"});
Object.assign(TEAM_CN, {"ACS Sepsi OSK Sfântu Gheorghe":"塞普西","ACS Sepsi OSK Sfantu Gheorghe":"塞普西","Sepsi OSK":"塞普西","FC Corvinul Hunedoara":"科尔维努尔","Corvinul Hunedoara":"科尔维努尔","Burgos CF":"布尔戈斯","Burgos Club de Fútbol":"布尔戈斯","Burgos Club de Futbol":"布尔戈斯","Cádiz CF":"加的斯","Cadiz CF":"加的斯","Cádiz":"加的斯","Cadiz":"加的斯","Iğdır FK":"伊迪尔","Igdir FK":"伊迪尔"});
Object.assign(TEAM_CN, {"Kasımpaşa":"卡斯帕萨","Kasimpasa":"卡斯帕萨","Göztepe":"戈兹特佩","Goztepe":"戈兹特佩","CD Guadalajara":"瓜达拉哈拉","Guadalajara":"瓜达拉哈拉","CF Monterrey":"蒙特雷","Monterrey":"蒙特雷","Al-Kholood":"霍洛德","Abha Club":"艾伯哈","Rangers FC":"流浪者"}); /* v109：N52/N60 此处曾把 Al-Kholood 写成一个错误译名，覆盖了主表正确的「霍洛德」 */
Object.assign(TEAM_CN, {"Al Diriyah":"迪里耶","Diriyah":"迪里耶","Al Diraiyah":"迪里耶","Diriyah Club":"迪里耶","Al Taawon":"塔阿文","Al Nassr FC":"利雅得胜利","Al Fateh FC":"费特赫","Al Ahli":"吉达国民"}); /* v109：N52/N60 沙特榜补译——Diriyah 在沙特超 2026/27 排第 11（多源核实，非沙特甲），缓存变体拼写（Al Taawon / Al Nassr FC / Al Fateh FC / Al Ahli）此前无条目致英文原名 */
/* v52：补低级别联赛队名中文（浏览器实测：BSD 数据区显示英文原名） */
/* v53：BSD 全名为 Enugu Rangers International，v52 只补了简称仍显示英文 */
Object.assign(TEAM_CN, {"Sporting Lagos":"拉各斯体育","Sporting Lagos FC":"拉各斯体育","Enugu Rangers":"恩古流浪者","Enugu Rangers International":"恩古流浪者","Stal Rzeszów":"热舒夫斯塔尔","Stal Rzeszow":"热舒夫斯塔尔","Palermo":"巴勒莫","Empoli":"恩波利","Bradford City":"布拉德福德","LASK Linz":"林茨","PSV":"埃因霍温"}); /* v55：补 BSD/ESPN 短名与全名（LASK Linz/PSV），否则 tcn 原样返回英文，竞彩红标查表不到 */
/* v60：补竞彩队名中文（F12：tcn 查不到 Palmeiras/Toluca/Jagiellonia Bialystok，ESPN 行显示英文且丢竞标） */
Object.assign(TEAM_CN, {"Palmeiras":"帕尔梅拉斯","Toluca":"托卢卡","Jagiellonia Bialystok":"比亚韦斯托克","Internazionale":"国际米兰","Hoffenheim":"霍芬海姆","Deportivo":"拉科鲁尼亚","Deportivo La Coruña":"拉科鲁尼亚","Dep. A Coruña":"拉科鲁尼亚"});
/* v82：长尾三层补齐（SportScore/TSDB/SportStats）球队中文名——大风实测仍是英文且被截断，逐一补齐（女足带「女足」、U19 带 U19） */
Object.assign(TEAM_CN, {"Alajuelense Women": "阿拉胡埃伦斯女足", "Albirex Niigata Ladies Women": "新潟天鹅女足", "Amedspor Women": "阿梅德体育女足", "Angkor Tiger FC": "吴哥虎", "Angkor tiger FC": "吴哥虎", "Arema": "阿雷马", "Arema FC": "阿雷马", "Aseb Sport": "阿塞布体育", "Aseb Sports": "阿塞布体育", "Aseb Sports Club": "阿塞布体育", "BG Pathum United": "巴吞联", "Beyoglu Yeni Carsi FK U19": "贝伊奥卢新集市U19", "Bhayangkara Presisi Lampung": "巴扬卡拉楠榜", "Boeung Ket": "波恩凯特", "Bursa Yildirimspor U19": "布尔萨耶尔德勒姆U19", "CISF": "中央工业安全部队", "Carlos Mannucci": "卡洛斯曼努奇", "Cekmekoy BilgiDoga(W)": "切克梅柯伊女足", "Chainat Hornbill": "猜那犀鸟", "Chiangmai United": "清迈联", "Chongqing Pannikesi": "重庆帕尼克思", "DPMM": "文莱DPMM", "Deportivo Union Comercio": "商业联盟", "Dewa United": "德瓦联", "Dewa United Banten": "德瓦联万丹", "Dewa United FC (W)": "德瓦联女足", "Dimas Escazu Women": "迪马斯埃斯卡苏女足", "Donggala United": "栋加拉联", "Donggala United FC": "栋加拉联", "Dudulluspor Women": "杜杜卢斯波尔女足", "EI Salvador U16 Women": "萨尔瓦多U16女足", "El Salvador U16 Women": "萨尔瓦多U16女足", "Eswatini U17": "斯威士兰U17", "FC Bhayangkara": "巴扬卡拉", "FC Chernigiv": "切尔尼戈夫", "Ferroviaria SP U20 (W)": "费罗维亚里亚U20女足", "Flamengo RJ  U20 Women": "弗拉门戈U20女足", "Flamengo RJ U20 Women": "弗拉门戈U20女足", "Foshan Chuancheng": "佛山传承", "Foshan Heritage FC": "佛山传承", "Friends United": "朋友联", "Fujian Nanqiang": "福建南强", "GUANGZHOU INSTITUTE OF SCIENCE AND TECHNOLOGY": "广州科技学院", "Galatasaray SK Women": "加拉塔萨雷女足", "Gamba Osaka": "大阪钢巴", "Garhwal Diamond": "加瓦尔钻石", "Garudayaksa": "加鲁达亚克萨", "Garudayaksa (W)": "加鲁达亚克萨女足", "Guangdong Industry University": "广东工业大学", "Guangdong Jiahan": "广东嘉汉", "Guangdong Jiahan Technology Stars": "广东嘉汉科技明星", "Guangdong Medical University": "广东医科大学", "Guangdong Polytechnic College": "广东理工职业学院", "Guangdong Vocational and Technical University of Business and Technology": "广东工商职业技术大学", "Guangxi Heritage Football All-Star FC": "广西传承明星", "Guangzhou University of Chinese Medicine": "广州中医药大学", "Guzeltepe Genclikspor U19": "古泽尔特佩青年体育U19", "Hang Yuen FC": "航源", "Hantharwady United": "汉达瓦迪联", "Hantharwady Utd": "汉达瓦迪联", "Haymanaspor (W)": "海马纳斯波尔女足", "Hindustan Aeronautics Limited": "印度斯坦航空", "Honduras  U16 Women": "洪都拉斯U16女足", "Honduras U16 Women": "洪都拉斯U16女足", "Hradec Kralove U19": "赫拉德茨克拉洛韦U19", "Huaian Qingnian": "淮安青年", "INAC Kobe Leonessa": "INAC神户雌狮", "Iron Born FC": "铁生FC", "Java United": "爪哇联", "Jiangsu Xuanyuan": "江苏轩辕", "Johor Darul Ta'zim": "柔佛达鲁塔克欣", "Kairat Almaty U19": "阿拉木图凯拉特U19", "Kalina Rangers": "卡利纳流浪者", "Kuala Lumpur City": "吉隆坡城", "Kumamoto": "熊本深红", "Lokomotiv Kyiv": "基辅火车头", "MOI Kompong Dewa": "MOI磅德瓦", "Machida Zelvia": "町田泽维亚", "Malut United": "马鲁特联", "Nantong Luohua": "南通落花", "Northeast United": "东北联", "Northeast United Youth": "东北联青年队", "PSIM Yogyakarta": "PSIM日惹", "PSPS Pekanbaru": "PSPS北干巴鲁", "PSS Sleman": "PSS斯莱曼", "Pasuruan United": "巴苏鲁安联", "Pekanbaru FC": "北干巴鲁", "Pekanbaru United": "北干巴鲁联", "Persebaya": "佩尔塞巴亚", "Persebaya Surabaya": "泗水佩尔塞巴亚", "Persekabpas": "帕瑟卡帕斯", "Persekabpas Pasuruan": "帕瑟卡帕斯巴苏鲁安", "Persiba Balikpapan": "佩西巴巴厘巴板", "Persikad Depok (W)": "佩西卡德德波女足", "Persinab FC": "佩西纳布", "Persinab Nabire": "佩西纳布纳比雷", "Persis Solo": "佩西斯梭罗", "Persita Tangerang (W)": "佩西塔坦格朗女足", "Pesik Kuningan": "佩西克库宁甘", "Phnom Penh City FC": "金边城", "Phnom Penh Crown FC": "金边皇冠", "Prachuap": "巴蜀", "Qingdao Hailang": "青岛海浪", "Qingdao Hailang Star United FC": "青岛海浪明星联", "Quy Nhơn United": "归仁联", "Quảng Ninh": "广宁", "Renofa Yamaguchi": "山口雷法", "Roasso Kumamoto": "熊本深红", "Saprissa Women": "萨普里萨女足", "Semen Padang": "塞门巴东", "Shaanxi Jiaxin Weiye Football FC": "陕西嘉信伟业", "Shandong Taishan Heritage All-Star FC": "山东泰山传承", "Shandong Taiyao": "山东泰耀", "Shanghai Old Boys All-Star FC": "上海老甲A明星", "Shenzhen Heritage All-Star FC": "深圳传承明星", "Sichuan Quanxing Jia A All-Star FC": "四川全兴甲A明星", "Siem Reap": "暹粒", "Sporting FC Women": "斯波廷女足", "Suqian Chuwang": "宿迁楚王", "Svay Rieng": "斯韦林", "Taiwan Power Company FC": "台湾电力", "Telsizspor Women": "泰尔西斯波尔女足", "Thể Công Viettel": "体工越电信", "Union Bank of India": "印度联合银行", "Urawa Red Diamonds": "浦和红钻", "Urawa Reds": "浦和红钻", "Visakha": "维沙卡", "Yangjiang Zhaixing": "阳江兆兴", "Yangon United": "仰光联", "Yangon Utd": "仰光联", "Yunnan Fenghuang": "云南凤凰", "Yunnan Kunming Phoenix Rubber Heritage All-Star FC": "云南昆明凤凰橡胶传承明星", "Zimbabw U17": "津巴布韦U17", "Zimbabwe U17": "津巴布韦U17", "Đà Nẵng": "岘港"});
Object.assign(TEAM_CN, {"FC Chernihiv": "切尔尼戈夫", "Chernihiv": "切尔尼戈夫", "Lokomotyv Kyiv": "基辅火车头"}); /* v91：扫查补齐——切尔尼戈夫 transliteration 变体（Chernigiv/Chernihiv、Lokomotiv/Lokomotyv）致第三组双卡 */
Object.assign(TEAM_CN, {"Arkadag":"阿卡达格","Arkadag FK":"阿卡达格","Al Jazira":"贾兹拉","Al Jazira Club":"贾兹拉","Gol Gohar":"戈尔戈哈尔","Gol Gohar Sirjan FC":"戈尔戈哈尔","Al Muharraq":"穆哈拉格","Al-Muharraq SC":"穆哈拉格","Rangers Int'l":"恩古流浪者","Rangers International FC":"恩古流浪者","Avia Świdnik":"阿维亚希维德尼克","MKS Avia Świdnik":"阿维亚希维德尼克"}); /* v93：F24 多源重复卡——ESPN/BSD 与 SStats 队名写法不一（Arkadag FK/全名 Sirjan FC/Rangers Int'l/MKS 前缀），双写法同指同一中文名才合键 */
Object.assign(TEAM_CN, {"Atletico Nacional Medellin":"民族竞技","Atlético Nacional Medellin":"民族竞技","Atl. Nacional":"民族竞技","Atl Nacional":"民族竞技","Atletico Nacional":"民族竞技","Deportiva Once Caldas":"卡尔达斯十一人","Dep. Once Caldas":"卡尔达斯十一人","Independiente Medellín":"麦德林独立","Independiente Medellin":"麦德林独立","Dep.Independiente Medellin":"麦德林独立","Dep. Independiente Medellin":"麦德林独立","Deportivo Independiente Medellin":"麦德林独立","Deportivo Independiente Medellín":"麦德林独立"}); /* v99：雷速巡检 08:38 哥伦比亚甲三卡——BSD/SportScore/SportStats 同场队名写法不一（Atletico Nacional Medellin/Atl. Nacional/Deportiva Once Caldas/Dep.Independiente Medellin），tcn 查不到致中英双键分裂，补别名同指同一中文名才合键 */
Object.assign(TEAM_CN, {"Santa Fe":"圣菲独立","Ind. Medellín":"麦德林独立","Alajuelense":"阿拉胡埃伦斯","LD Alajuelense":"阿拉胡埃伦斯","Saprissa":"萨普里萨","Deportivo Saprissa":"萨普里萨","Olimpia":"奥林匹亚","CD Olimpia":"奥林匹亚","Club Deportivo Olimpia":"奥林匹亚","Guadalajara Chivas":"瓜达拉哈拉","Chivas Guadalajara":"瓜达拉哈拉","Leon":"莱昂","León":"莱昂"}); /* v106：N68 雷速巡检 10:09 长尾 5 组中英双卡——BSD/ESPN 全名与 SportScore/SportStats 缩写（Santa Fe/Ind. Medellín/LD Alajuelense/Deportivo Saprissa/Olimpia/Guadalajara Chivas W/Club Leon U21）tcn 查不到致中英双键分裂，补别名同指同一中文名才合键；Real España 不编中文名，英文键兜底 */
Object.assign(TEAM_CN, {"Al Shimali":"Shimal","Shimal":"Shimal","FK MOIK Baku":"MOIK Baku","MOIK Baku":"MOIK Baku"}); /* v112：雷速巡检 19:39 阿塞甲双卡——SportScore 作 Al Shimali vs FK MOIK Baku、SportStats 作 Shimal vs MOIK Baku，队名写法不一且联赛段未归一致去重键分裂；两写法同指源内英文规范名合键，不编中文名 */
Object.assign(TEAM_CN, {"Al-Jaish Damascus":"Al Jaish","Al Jaish":"Al Jaish","Damascus Al-Ahli":"Damascus Al Ahli","Damascus Al Ahli":"Damascus Al Ahli"}); /* v113：雷速巡检 19:48 叙利亚甲双卡——SportScore 作 Al-Jaish Damascus vs Damascus Al-Ahli、SportStats 作 Al Jaish vs Damascus Al Ahli，队名写法与联赛段双双不归一致去重键分裂；两写法同指源内英文规范名合键，不编中文名 */
Object.assign(TEAM_CN, {"Al Hilal SYR":"Qamishli","Qamishli":"Qamishli","Homs Al Fidaa SC":"Homs Al Fidaa","Homs Al Fidaa":"Homs Al Fidaa"}); /* v115：雷速巡检 20:58 叙利亚甲双卡——SportScore 作 Al Hilal SYR vs Homs Al Fidaa SC、SportStats 作 Qamishli vs Homs Al Fidaa；Qamishli Sport 前身即 Al-Hilal SC（2026-08 更名，维基核实），同场异名致去重键分裂；两写法同指源内英文规范名合键，不编中文名 */
Object.assign(TEAM_CN, {"Al Fayha":"费哈"});
Object.assign(TEAM_CN, {"Hapoel Be'er Sheva":"贝尔谢巴工人","Hapoel Be'er":"贝尔谢巴工人","KuPS Kuopio":"库奥皮奥","Iberia 1999":"伊比利亚1999","Red Star Belgrade":"贝尔格莱德红星"}); /* v118：雷速巡检 01:48 欧联/欧协联三组双卡——Hapoel Beer Sheva 已登记「贝尔谢巴工人」但源作 Hapoel Be'er Sheva/Hapoel Be'er（撇号写法）未登记；KuPS/Kuopion Palloseura 已登记「库奥皮奥」但源作 KuPS Kuopio 未登记；FC Iberia 1999/FK Crvena zvezda 已登记但源作 Iberia 1999/Red Star Belgrade 未登记；tcn 查不到致去重键分裂，补别名同指同一中文名合键 */ /* v117：雷速巡检 01:38 沙特联双卡——BSD/ESPN 侧 Al-Fayha 已登记「费哈」，SportStats 作 Al Fayha（空格写法）未登记，tcn 查不到致去重键分裂；补别名同指「费哈」合键 */
Object.assign(TEAM_CN, {"Sporting San José":"圣何塞体育","Sporting San Jose":"圣何塞体育","Sporting FC":"圣何塞体育","Cartaginés":"肯塔吉内斯","Cartagines":"肯塔吉内斯","CS Cartagines":"肯塔吉内斯","CS Cartaginés":"肯塔吉内斯","FC Motagua":"摩塔瓜","Motagua":"摩塔瓜","Club Deportivo Marathón":"CD马拉松","CD Marathón":"CD马拉松","Marathón":"CD马拉松","Marathon":"CD马拉松","Wake Forest":"维克森林大学","Duke":"杜克大学","Panama U16 Women":"巴拿马U16女足","Panama U-16 Women":"巴拿马U16女足","Panama Women U16":"巴拿马U16女足"}); /* v133：雷速巡检 11:30 哥斯甲同场双卡——ESPN 作 Sporting San José vs Cartaginés（联赛名已中文）、SportScore 作 Sporting FC vs CS Cartagines（联赛名 Costa Rica Primera Division 未译），队名/联赛段双双不归一致去重键分裂；两写法同指同一中文名合键，并补洪都甲/美国大学女足/巴拿马U16女足未译队名 */
Object.assign(TEAM_CN, {"Guangzhou College of Applied Science and Technology":"广州应用科技学院","Guangdong Baiyun University":"广东白云学院","Addis Ketema FC W":"亚的斯亚特玛FC女足","Addis Ketema W":"亚的斯亚特玛FC女足","Lemi Kura (W)":"莱米库拉女足","Lemi Kura W":"莱米库拉女足","Yirga Chefe Bunna":"伊尔加切夫布纳","Batu Ketema":"巴图科特马","Bangalore United FC":"班加罗尔联","Bangalore United":"班加罗尔联","Bengaluru B":"班加罗尔B队"}); /* v139：雷速巡检 15:32 进行中 5 场覆盖齐全但 8 个队名整名英文未译，补 TEAM_CN 中文优先 */
Object.assign(TEAM_CN, {"Western Sydney":"西悉尼流浪者","Wolaita Dicha W":"沃莱塔迪查女足","Wolaita Dicha (W)":"沃莱塔迪查女足","Berari Kokeboch (W)":"贝拉里科克女足","Berari Kokeboch W":"贝拉里科克女足","MC Oran (W)":"MC奥兰女足","MC Oran W":"MC奥兰女足","MC Alger (W)":"MC阿尔及尔女足","MC Alger W":"MC阿尔及尔女足","Preston Lions":"普雷斯顿狮子","South Melbourne":"南墨尔本","Bangladesh Police Club":"孟加拉国警察","Brothers Union":"兄弟联盟","Dhaka Wanderers":"达卡流浪者","Chattogram City FC":"乔塔格拉姆城","Chattogram City":"乔塔格拉姆城","Mohammedan Dhaka":"达卡穆罕默德","MSPCC City Club":"MSPCC城市","PSGC Ciamis":"PSGC尖米士","Persiraja Banda Aceh":"波斯拉加班达亚齐","Beitar Petah Tikva":"贝塔尔佩塔提克瓦","Beitar Tel Aviv Ramla":"比达耶特拉维夫拉姆拉","Bunga Raya":"本加山","Yarmanya United FC":"亚曼亚联合","Yarmanya United":"亚曼亚联合","Rakhine United FC":"若开联","Rakhine United":"若开联","UP Fighting Maroons":"UP格斗马鲁","Green Archers United":"绿色弓箭手联","SA Setif":"SA塞提夫","NRB Beni Oulbene":"NRB贝尼乌尔本","MO Constantine":"莫康斯坦丁","JSM Skikda":"斯基克达","IRC Setif":"IRC塞提夫","CS Constantine":"CS君士坦丁","CA Batna":"CA巴特纳","USM Khenchela":"USM亨谢拉","AS Khroub":"AS库鲁布","NRB Teleghma":"NRB泰勒格马"}); /* v140：雷速巡检 17:31 进行中 19 场，22 队名整名英文未译+阿尔U20 十队半译，补 TEAM_CN 中文优先 */
Object.assign(TEAM_CN, {"Shamakhi":"沙马赫","Sumqayit":"苏姆盖特","Sumgayit FK":"苏姆盖特","Sumgayit":"苏姆盖特","Văn Hiến":"文贤大学","Van Hien University":"文贤大学","Van Hien":"文贤大学","Thep Can Tho":"芹苴钢铁","Vlašim":"维拉希姆","FC Sellier & Bellot Vlašim":"维拉希姆","Dukla Prague":"布拉格杜克拉","FK Dukla Praha":"布拉格杜克拉","Dukla Praha":"布拉格杜克拉","SC Dimona":"迪莫纳体育","Holon Yermiyahu":"霍隆耶尔米亚胡","Hapoel Sderot":"斯德罗特工人","Shimshon Tel Aviv":"特拉维夫辛桑","Ironi Nesher":"内谢尔伊罗尼","H. Migdal HaEmek":"米格达尔哈埃梅克工人","Hapoel Karmiel":"卡尔米尔工人","Nahariya":"纳哈里亚","Hapoel Tirat Karmel":"提拉特卡尔迈勒工人","Hapoel Bnei Musmus":"布内穆斯穆斯工人","Ironi Baka":"巴卡伊罗尼","M. Kiryat Ata-Bialik":"基里亚特阿塔比亚利克马卡比","Beit Shean":"贝特谢安","Hapoel Ihud Bnei Jatt":"伊胡德布内贾特工人","Posta Rangers":"邮政流浪者","Kakamega Homeboyz":"卡卡梅加家乡男孩","Nam Định":"南定","Nam Dinh":"南定","Song Lam Nghe An":"乂安蓝江","Pamba":"帕姆巴","Kagera Sugar":"卡盖拉糖业","M. Ironi Kiryat Malachi":"基里亚特马拉基伊罗尼马卡比","M. Ironi Ashdod":"阿什杜德伊罗尼马卡比","Cagliari U20":"卡利亚里U20","Atalanta U20":"亚特兰大U20","Empoli U20":"恩波利U20","Torino U20":"都灵U20","Hapoel Umm al-Fahm":"乌姆法赫姆工人","Maccabi Neve Shaanan Eldad":"内韦沙阿南埃尔达德马卡比","Sululta Ketema":"苏鲁尔塔凯泰马","Bench Maji Buna FC":"本奇马吉布纳","Bench Maji Buna":"本奇马吉布纳","SC Shicun Hamizrah":"石库哈米兹拉赫","Hapoel Ashkelon":"阿什凯隆工人"}); /* v141：雷速巡检 19:31 进行中未译队名（SportScore 9 + SportStats 以乙/肯尼超/坦桑超/越南联/意青联甲等）补 TEAM_CN 中文优先 */
Object.assign(TEAM_CN, {"Mighty Barrolle":"巴罗尔","PSA Elite":"PSA精英"}); /* v142：雷速巡检 19:38 利比里亚乙新入卡队名未译 */
Object.assign(TEAM_CN, {"Tanta": "坦塔", "Baladiyat El Mahalla": "马哈拉巴拉迪亚", "Al Sekka": "塞卡哈迪德", "El Daklyeh": "达克利亚", "El Ismaily": "伊斯梅利", "Kahrabaa Ismailia": "伊斯梅利亚电力", "La Viena": "拉维耶纳", "El Mansoura": "曼苏拉", "WE SC": "埃及电信", "Masar": "马萨尔", "Al Bidda": "比达", "Al Waab": "瓦布", "Mombasa United": "蒙巴萨联", "Police FC": "肯尼亚警察", "Tusker": "图斯克", "Terengganu": "登嘉楼", "Kelantan Red Warrior": "吉兰丹红战士", "Singida Black Stars": "辛吉达黑星", "Young Africans": "非洲年轻人", "Al Karamah": "霍姆斯尊严", "Al Taliya": "哈马先锋", "Tishreen": "拉塔基亚十月", "Foutoua": "福图瓦", "Al Karkh": "卡尔赫", "Al Minaa": "米纳", "Tzeirey Tamra": "塔姆拉青年", "Maccabi Nujeidat Ahmad": "马卡比努杰达特", "PSIS Semarang": "三宝垄", "Persiku Kudus": "库杜斯", "Persikad Depok": "德波佩西卡德", "PSMS Medan": "棉兰", "Besa Kavajë": "贝萨", "Besëlidhja Lezha": "莱什贝斯利达加", "Ethiopia Nigd Bank": "埃塞商业银行", "Halaba Ketema": "哈拉巴城", "Hawassa": "阿瓦萨", "Ethio Electric": "埃塞电力", "MS Kafr Qasim": "卡法尔卡西姆", "Hapoel Kfar Shalem": "夏勒姆工人", "Kiryat Yam": "基里亚特亚姆", "Maccabi Jaffa": "雅法马卡比", "Kiryat Gat": "基里亚特加特", "H. Akko": "阿科工人", "Hapoel Kfar Saba": "法萨巴工人", "H. Ironi Rishon": "里雄莱锡安工人", "SC Ashdod": "阿什杜德", "Hapoel Afula": "阿富拉工人", "Hapoel Petah Tikva": "佩塔提克瓦工人", "Ironi Tiberias": "提比利亚伊罗尼", "Al Buqaa": "巴卡", "Al Hussein": "胡赛因", "Feronikeli": "费罗尼克利", "Drenica": "德雷尼卡", "Shkendija": "斯肯迪亚", "Shkëndija Haraçinë": "哈拉奇内斯肯迪亚", "Al Anwar": "安瓦尔", "Al Okhdood": "乌赫杜德", "Al Ula": "乌拉", "Al Jeel": "吉尔", "Al Jazira Hamra": "哈姆拉贾兹拉", "Dibba Al Hisn": "迪巴希斯恩", "Al Arabi": "阿拉比", "Al Hamriyah": "哈姆里亚", "Albinoleffe": "阿尔比诺莱费", "Corum": "乔鲁姆", "Amedspor": "阿梅德体育", "Gabala": "加巴拉", "Kapaz": "卡帕兹"}); /* v143：雷速巡检 21:32 本站进行中卡队名整名英文未译补登记 */
Object.assign(TEAM_CN, {"Al Fateh": "费特赫"}); /* v144：源名空格写法与已登记 Al-Fateh 键失配 */
Object.assign(TEAM_CN, {"Kedah FA": "吉打", "AAK Unisel FC": "AAK雪兰莪大学", "Oman Club": "阿曼FC", "Sohar": "苏哈尔", "Arda": "阿尔达", "Hebar": "赫巴", "Sidi Benali": "西迪贝纳利", "JSM Tiaret": "提亚雷特", "Tlemcen": "特莱姆森", "Harrach": "哈拉彻", "USM Blida": "卜利达", "RC Kouba": "寇巴", "Hussein Dey": "NA胡森", "Saïda": "MC塞达", "Mostaganem": "莫斯塔加", "Taghit": "塔吉特", "El Bayadh": "巴亚兹", "Arba": "RC阿尔巴", "GC Mascara": "马斯卡拉", "ASM Oran": "ASM奥兰", "Koléa": "ESM科洛亚", "WA Mostaganem": "西澳奈姆", "Duhok": "杜赫克", "Naft Missan": "纳夫特米桑", "Stade Renard": "施塔德勒纳尔", "Canon Yaounde": "雅温得加农炮", "Hajer": "哈哲尔", "Al Orubah": "塞卡凯阿拉伯", "Al Kholood": "霍洛德", "Al Hilal": "利雅得新月", "Aali Club": "阿里", "Al Ahli Manama": "麦纳麦国民", "Al Najma": "拿杰玛", "Al Ittifaq": "伊迪法克", "CS Din. București": "CS布加勒斯特迪纳摩", "Cetatea Suceava": "苏西瓦", "Flamurtari": "法拿莫达利", "Pogradeci": "堡加迪斯", "Interclube": "罗安达国际", "Interclube Luanda": "罗安达国际", "Cabinda": "卡宾达", "FC Cabinda": "卡宾达", "Sonabel Ouagadougou": "索纳贝尔瓦加杜古", "CFFEB": "CFFEB"}); /* v145：雷速巡检 23:31 SportStats 进行中 21 场队名整名英文未译补登记 */
Object.assign(TEAM_CN, {"Reilac Shiga FC": "滋贺湖王", "Reilac Shiga": "滋贺湖王", "Thespa Kusatsu Gunma": "群马草津温泉", "Gainare Tottori": "鸟取飞翔", "Fukushima United FC": "福岛联", "Fukushima United": "福岛联", "Fukushima Utd": "福岛联", "Blaublitz Akita": "秋田蓝闪电", "Blaublitz": "秋田蓝闪电", "Sagan Tosu": "鸟栖砂岩", "Tochigi City": "枥木市FC", "Babuza FC": "巴布扎FC", "Babuza": "巴布扎FC", "Kaohsiung Attackers FC Reserves": "高雄先锋后备队", "Kaohsiung Attackers Reserves": "高雄先锋后备队", "San Hai Tun": "三海屯", "Inter Taoyuan FC": "桃园国际", "Inter Taoyuan": "桃园国际", "Honda FC": "FC本田", "Reinmeer Aomori FC": "润梅尔青森", "Reinmeer Aomori": "润梅尔青森", "Briobecca Urayasu": "浦安矛船", "Yokogawa Musashino FC": "横河武藏野FC", "Yokogawa Musashino": "横河武藏野FC", "Criacao Shinjuku": "新宿创造", "Azul Claro Numazu": "沼津青蓝", "Yokohama SCC": "横滨体育", "Iwate Grulla Morioka": "岩手盛冈仙鹤"}); /* v169：雷速巡检 13:31 进行中卡 19 队名整名英文未译（日职乙/日职丙/日足联/中台乙），补 TEAM_CN 中文优先 */
Object.assign(TEAM_CN, {"Kaiserslautern":"凯泽斯劳滕","Amed SFK":"阿梅德体育","Çorum":"乔鲁姆","Al Wehdat":"安曼团结","Al Salt":"萨尔特","Al Wahda":"大马士革统一","Al Shorta":"大马士革警察","Binga":"宾加","Bakaridjan":"巴卡里德迦","Al Karma":"卡尔玛","Al Talaba":"塔拉巴","Doxa":"多克萨","Achnas":"阿赫纳斯","BFC Dynamo":"柏林迪纳摩","Aue":"奥厄","Gzira":"格兹拉联","Mosta":"莫斯塔","Wisla Plock":"维斯拉普沃茨克","Podbeskidzie":"保德比斯基","Legnica":"莱格尼卡","USM Alger":"USM阿尔及尔","Oran":"MC奥兰","Entebbe UPPC":"恩德培UPPC","Kitara":"基塔拉体育","Bayern Munich W":"拜仁女足","1.FC Nürnberg W":"纽伦堡女足","Cape Town City":"开普敦城","Highbury":"海布里","Amstetten":"阿姆斯特顿","Kapfenberg":"卡芬堡","Admira":"阿德米拉"}); /* v146：雷速巡检 01:31 德乙/土超双卡——源作 Kaiserslautern/Amed SFK 裸名未登记（已登记 1. FC Kaiserslautern/Amedspor），tcn 查不到致去重键分裂；同批 SportStats 01:31 缓存 19 场队名补登记 */
Object.assign(TEAM_CN, {"CFR 1907 Cluj": "克卢日", "U. Cluj": "克鲁日大学", "Universitatea Cluj": "克鲁日大学", "Kawkab Athletic Club Marrakech": "马拉喀什考卡布", "Kawkab Marrakech": "马拉喀什考卡布", "Moghreb Tétouan": "马格里布得土安", "Moghreb Tetouan": "马格里布得土安", "A. Lustenau": "奥地利卢斯特瑙", "Austria Lustenau": "奥地利卢斯特瑙", "Hartberg": "哈特贝格", "TSV Hartberg": "哈特贝格", "Jong PSV Eindhoven": "埃因霍温青年队", "Jong PSV": "埃因霍温青年队", "Jong AZ Alkmaar": "阿尔克马尔青年队", "Jong AZ": "阿尔克马尔青年队", "KAS Eupen": "欧本", "Eupen": "欧本", "Gent U23": "根特青年队", "KAA Gent U23": "根特青年队", "KAA Gent Reserve U23": "根特青年队", "Royal Excelsior Virton": "维尔通", "Virton": "维尔通", "RFC Liège": "RFC列日", "Guingamp": "甘冈", "EA Guingamp": "甘冈", "Dijon": "第戎", "Dijon FCO": "第戎", "Nancy": "南锡", "AS Nancy": "南锡", "AS Nancy Lorraine": "南锡", "Clermont": "克莱蒙", "Clermont Foot": "克莱蒙", "Clermont Foot 63": "克莱蒙", "Stade Laval": "拉瓦勒", "Laval": "拉瓦勒", "Dunkerque": "敦刻尔克", "USL Dunkerque": "敦刻尔克", "Boulogne": "布洛涅", "US Boulogne": "布洛涅", "US Boulogne Côte-d'Opale": "布洛涅", "Rodez": "罗德兹", "Rodez Aveyron": "罗德兹", "Rodez AF": "罗德兹", "Annecy": "昂纳西", "Annecy FC": "昂纳西", "Nantes": "南特", "Hamburg SV": "汉堡", "Almería": "阿尔梅里亚", "Almeria": "阿尔梅里亚", "UD Almería": "阿尔梅里亚", "Albacete": "阿尔巴塞特", "Charlton Athletic WFC": "查尔顿（女足）", "Charlton W": "查尔顿（女足）", "Tottenham Hotspur Women": "热刺（女足）", "Tottenham W": "热刺（女足）", "CD Mafra": "马夫拉", "Mafra": "马夫拉", "Lusitano Ginásio Clube": "卢西塔诺艾芙拉", "Lusitano GC": "卢西塔诺艾芙拉", "US Salernitana 1919": "萨勒尼塔纳", "Salernitana": "萨勒尼塔纳", "Audace Cerignola": "切里尼奥拉", "FC Crotone": "克罗托内", "Crotone": "克罗托内", "Scafatese": "斯卡法塔森", "Vitesse": "维特斯", "Helmond Sport": "赫尔蒙德", "Helmond": "赫尔蒙德", "Arbroath": "阿布罗斯", "Partick Thistle": "帕尔蒂克", "Odra Opole": "奥波莱", "Greifswald": "格雷夫斯瓦德", "Hertha Berlin II": "柏林赫塔二队", "Lokomotive Leipzig": "莱比锡火车头", "BFC Preussen": "BFC普鲁士", "Zwickau": "茨维考", "Chemnitzer": "开姆尼茨", "Chemnitzer FC": "开姆尼茨", "Waregem W": "威尔郡女足", "Genk W": "亨克女足", "Colombe": "科隆杜", "Panthere": "彭特靴尔", "Panthère": "彭特靴尔", "Épinal": "埃皮内尔", "Epinal": "埃皮内尔", "Borgo": "巴斯蒂亚波尔戈", "Chauray": "查鲁雷", "Châteauroux": "沙托鲁", "Chateauroux": "沙托鲁", "Bourges 18": "布尔格斯18", "Stade Briochin": "布里欧齐", "Viktoria Köln": "科隆胜利", "Viktoria Koln": "科隆胜利", "Düsseldorf": "杜塞尔多夫", "Fortuna Düsseldorf": "杜塞尔多夫", "Drochtersen/Assel": "德罗特尔森", "Hamburger SV II": "汉堡二队", "Siegen": "希根", "Schalke II": "沙尔克04青年队", "Lotte": "洛特", "Bonner": "邦纳", "Bonner SC": "邦纳", "Bergisch Gladbach": "柏基斯兹", "Rayo Majadahonda": "瑞欧马加达宏达", "Huesca": "韦斯卡", "SD Huesca": "韦斯卡", "Lausanne Ouchy": "乌契", "FC Stade Lausanne Ouchy": "乌契", "Aarau": "阿劳", "Étoile-Carouge": "卡洛治", "Etoile Carouge": "卡洛治", "Stade Nyonnais": "尼奈斯", "1976 Phoenix FC": "FC凤凰", "HERA United": "赫拉联合女足", "KRC Genk": "亨克", "Racing Genk": "亨克", "OH Leuven": "旧海弗莱鲁汶", "Wydad Sportive Témara": "特马拉韦达德", "Widad Temara": "特马拉韦达德", "Fath Union Sport": "拉巴特联盟", "FUS Rabat": "拉巴特联盟", "Mushuc Runa SC": "穆苏克鲁纳", "Mushuc Runa": "穆苏克鲁纳", "Deportivo Cuenca": "昆卡竞技", "Dep. Cuenca": "昆卡竞技", "Bangor FC": "班戈", "Linfield": "林菲尔德", "Balzan": "巴尔灿", "Curzon Ashton": "库尔松阿什顿", "Cleethorpes": "克利索普斯", "Cleethorpes Town": "克利索普斯", "Heaton Stannington": "希顿斯坦宁顿", "West Auckland Town": "西奥克兰镇", "Lower Breck": "洛尔布雷克", "Newcastle Town": "纽卡斯尔镇", "Felixstowe & Walton United": "费利克斯托沃尔顿联", "Lowestoft Town": "洛斯托夫特镇", "Cardiff Metropolitan": "卡迪夫都市大学", "Trefelin": "特雷费林", "Trefelin BGC": "特雷费林", "Sant Andreu": "圣安德雷乌", "Alcorcon": "阿尔科尔孔", "Alcorcón": "阿尔科尔孔", "Juvenes/Dogana": "多加纳", "San Marino Academy U22": "圣马力诺学院U22"}); /* v149：雷速巡检 05:31 比甲双卡（KRC Genk/Racing Genk/OH Leuven 别名合键）+ 摩洛超/厄瓜甲整名未译 + SportStats 长尾队名补登记 */ /* v148：雷速巡检 03:31 双卡13组+整名未译——跨源别名合键（法乙/荷乙/德甲/西乙/罗甲/摩洛超/奥甲/比乙/热刺女足）与 SportStats 03:31 缓存队名补登记 */
Object.assign(TEAM_CN, {"Aurora": "奥罗拉", "Blooming": "布鲁明", "Guabirá": "瓜比拉", "Guabira": "瓜比拉", "The Strongest": "最强者", "Marshall": "马歇尔大学", "Cornell": "康奈尔大学", "San Juan Jabloteh": "圣胡安贾布罗特", "Police": "警察队"}); /* v150：雷速巡检 07:31 玻利甲/特多甲/美国大学联赛 7 队名整名英文未译补登记 */
Object.assign(TEAM_CN, {"Unam Pumas Women": "国民大学", "Pumas UNAM Women": "国民大学", "Oriente Petrolero": "东方石油", "Real Oruro": "奥鲁罗", "SV La Fama": "拉法马", "SV Caiquetio": "卡伊奎蒂奥", "Santa Tecla Women": "圣塔特卡拉女足", "Fuerte San Francisco Women": "旧金山堡女足", "La Horquetta Rangers FC": "霍奎塔兰", "La Horquetta Rangers": "霍奎塔兰", "Eagles Cunupia FC": "库努皮亚", "Eagles Cunupia": "库努皮亚"}); /* v151：雷速巡检 09:31 墨女足甲双卡（Unam Pumas Women 未登记致与 ESPN 国民大学键分裂）+ 9 队名整名英文未译补登记 */
Object.entries(TEAM_CN).forEach(([en, cn]) => { if (!TEAM_EN[cn]) TEAM_EN[cn] = en; });
const TEAM_CN_N = {};
Object.entries(TEAM_CN).forEach(([en, cn]) => { TEAM_CN_N[deacc(en).toLowerCase()] = cn; });
/* v107：竞彩短名统一为全称（N90：比尔森→比尔森胜利、塞尔塔→维戈塞尔塔、帕纳辛奈科斯→帕纳辛纳科斯） */
const CN_ALIAS = {"比尔森":"比尔森胜利","塞尔塔":"维戈塞尔塔","帕纳辛奈科斯":"帕纳辛纳科斯"};
function cnDisp(cn){ return CN_ALIAS[cn] || cn; }
function tcn(n) {
  if (!n) return "";
  n = String(n).replace(/\s+/g, " ").trim(); /* v135：雷速巡检 11:34 Panama U16 Women 已登记仍未译——源队名带多余空格致精确/小写键双双失配（同 v82 Honduras 双空格先例）；查表前先归一空白 */
  if (CN_ALIAS[n]) return CN_ALIAS[n];
  if (lang === "en") return n;
  if (TEAM_CN[n]) return TEAM_CN[n];
  const hit = TEAM_CN_N[deacc(n).toLowerCase()];
  if (hit) return hit;
  try { if (window.zhTranslator && window.zhTranslator.loaded) { const z = window.zhTranslator.getTeamName("", n); if (z && z !== n) return z; } } catch (e) {}
  const stripped = deacc(n).toLowerCase().replace(/\s+(fc|tc|jk|cf|sc|afc|bk|sk|fk|ac|as|sv|if|ff|04|1907|1899|05)$/, "").trim();
  if (stripped !== deacc(n).toLowerCase() && TEAM_CN_N[stripped]) return TEAM_CN_N[stripped];
  let mm = n; const labs = [];
  for (let i = 0; i < 2; i++) {
    const r = mm.match(/^(.*?)\s+(II|B|U-?(?:23|21|20|19|18|17))$/i);
    if (!r) break;
    labs.unshift(/^u/i.test(r[2]) ? "青年队" : "B队");
    mm = r[1];
  }
  if (labs.length && mm !== n) { const b = tcn(mm); if (b !== mm) return b + labs.join(""); }
  let m;
  if ((m = n.match(/^(.*?)\s+(II|B)$/))) { const b = tcn(m[1]); if (b !== m[1]) return b + "B队"; }
  if ((m = n.match(/^(.*?)\s+(U-?(?:23|21|20|19|18|17))$/i))) { const b = tcn(m[1]); return (b !== m[1] ? b : m[1]) + " " + m[2].toUpperCase().replace("-", "") + "青年队"; }
  if ((m = n.match(/^(.*?)\s+(Women|W|Femenino|Femeni)$/i))) { const b = tcn(m[1]); if (b !== m[1]) return b + "（女足）"; }
  if ((m = n.match(/^(.*?)\s+(Youth|Juvenil|Primavera)$/i))) { const b = tcn(m[1]); if (b !== m[1]) return b + "青年队"; }
  return n;
}
const teamLogo = id => `https://media.api-sports.io/football/teams/${id}.png`;
/* 队徽与中英队名（v32）：BSD 球队走 BSD 官网图片服务（按 team_id），竞彩/缓存球队查 crests.json */
let CREST = {}, _CREST_P = null;
async function loadCrests(){
  if (Object.keys(CREST).length) return CREST;
  if (_CREST_P) return _CREST_P;
  _CREST_P = (async () => {
    try { const r = await fetchStatic("crests.json"); if (r && r.ok) { const j = await r.json(); CREST = j.map || {}; } } catch (e) {}
    return CREST;
  })();
  return _CREST_P;
}
/* v157：取消首屏空闲自动拉取 355KB crests.json，改为进入数据/竞猜/预测板块时再按需加载；live_now.json 已内联热门队徽 */
const normTN = s => deacc(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
function crestUrl(en){ return en ? (CREST[normTN(en)] || "") : ""; }
function crestImg(en){ const u = crestUrl(en); return u ? `<img class="tlogo" src="${u}" alt="" loading="lazy" onerror="this.style.display='none'">` : ""; }
function bsdLogoImg(id){ return id ? `<img class="tlogo" src="https://sports.bzzoiro.com/img/team/${id}/" alt="" loading="lazy" onerror="this.style.display='none'">` : ""; }
/* v109：N124 BSD 轮次标签中文化——上游 round_label 为英文原文（League phase / Matchday 5，偶为 “League phase · Matchday 5” 合并串），详情头此前原样输出致中英混杂 */
function roundLabelCn(s) {
  if (!s) return "";
  const MAP = {"League phase":"联赛阶段","Group stage":"小组赛","Regular Season":"常规赛","Round of 32":"32 强","Round of 16":"16 强","Quarter-final":"四分之一决赛","Quarter-finals":"四分之一决赛","Semi-final":"半决赛","Semi-finals":"半决赛","Final":"决赛","Play-offs":"附加赛","Play-off":"附加赛","Knockout phase":"淘汰赛","Round 1":"第 1 轮","Round 2":"第 2 轮","Round 3":"第 3 轮","Round 4":"第 4 轮","Round 5":"第 5 轮","Round 6":"第 6 轮"};
  const one = (t) => { t = String(t).trim(); const m = t.match(/Matchday\s*(\d+)/i); if (m) return "第 " + m[1] + " 轮"; if (MAP[t]) return MAP[t]; return t; };
  return String(s).split(/\s*·\s*/).map(one).join(" · ");
}
function tnm(en){ const cn = tcn(en); if (lang === "en") return esc(en) + (cn !== en ? `<span class="tn-en">${esc(cn)}</span>` : ""); return esc(cn) + (cn !== en ? `<span class="tn-en">${esc(en)}</span>` : ""); }
function tnmI(en){ const cn = tcn(en); if (lang === "en") return esc(en) + (cn !== en ? ` <span class="tn-en-i">${esc(cn)}</span>` : ""); return esc(cn) + (cn !== en ? ` <span class="tn-en-i">${esc(en)}</span>` : ""); }
function jcLogo(cn){ const u = CREST[cn] || (TEAM_EN[cn] ? crestUrl(TEAM_EN[cn]) : ""); return u ? `<img class="tlogo" src="${u}" alt="" loading="lazy" onerror="this.style.display='none'">` : ""; }
let JC_TAGS = {}, BD_TAGS = {};
/* v94：F28/F35 联赛覆盖图谱——BSD 上游偶发把联赛标错（如欧冠场标欧联、热门场标错联赛），
   竞彩（matches.json）与 ESPN 已核验数据优先覆盖。键 = 队对（英文键 + 中文键，双序）+ CST 开赛日期（MM-DD）；
   值 = 归一后联赛中文名。JC 图谱由 loadJC 构建（当日+未来日+赛果），ESPN 图谱由 fetchEspnBoard 构建。 */
let JC_LG_OV = {}, ESPN_LG_OV = {};
function lgOvKeys(hEn, aEn, mmdd) {
  if (!mmdd || !/^\d{2}-\d{2}$/.test(mmdd)) return [];
  const e1 = teamKeyEn(hEn), e2 = teamKeyEn(aEn);
  const c1 = ssNormCn(tcn(hEn)), c2 = ssNormCn(tcn(aEn));
  const out = [];
  if (e1 && e2) { out.push(e1 + "|" + e2 + "|" + mmdd); out.push(e2 + "|" + e1 + "|" + mmdd); }
  if (c1 && c2) { out.push(c1 + "|" + c2 + "|" + mmdd); out.push(c2 + "|" + c1 + "|" + mmdd); }
  return out;
}
function lgOvLookup(hEn, aEn, mmdd) {
  const ks = lgOvKeys(hEn, aEn, mmdd);
  for (const k of ks) { if (JC_LG_OV[k]) return JC_LG_OV[k]; }
  for (const k of ks) { if (ESPN_LG_OV[k]) return ESPN_LG_OV[k]; }
  return null;
}
function buildJcLgOv(j) {
  JC_LG_OV = {};
  const add = m => {
    if (!m || !m.home || !m.away || !m.league) return;
    const mmdd = String(m.kickoff || "").slice(0, 5);
    if (!/^\d{2}-\d{2}$/.test(mmdd)) return;
    const lg = lgCnCanon(m.league);
    const eh = (typeof jcEnName === "function" ? jcEnName(m.home) : m.home) || m.home;
    const ea = (typeof jcEnName === "function" ? jcEnName(m.away) : m.away) || m.away;
    lgOvKeys(eh, ea, mmdd).forEach(k => { JC_LG_OV[k] = lg; });
    const c1 = ssNormCn(m.home), c2 = ssNormCn(m.away);
    if (c1 && c2) { JC_LG_OV[c1 + "|" + c2 + "|" + mmdd] = lg; JC_LG_OV[c2 + "|" + c1 + "|" + mmdd] = lg; }
  };
  (j.matches || []).forEach(add);
  (j.upcomingDays || []).forEach(d => (d.matches || []).forEach(add));
  (j.results || []).forEach(add);
}
let _JC_TAGS_P = null;
const JC_CN_ALIAS = {
  "埃尔沃斯堡": "埃尔弗斯贝格", "埃尔弗斯贝格": "埃尔沃斯堡",
  "首尔衣恋": "首尔依恋", "首尔依恋": "首尔衣恋",
  "帕德博恩": "帕德博恩07", "帕德博恩07": "帕德博恩",
  "纽卡斯尔": "纽卡斯尔联", "纽卡斯尔联": "纽卡斯尔",
  "比尔森": "比尔森胜利", "比尔森胜利": "比尔森",
  "塞尔塔": "维戈塞尔塔", "维戈塞尔塔": "塞尔塔",
  "光州": "光州FC", "光州FC": "光州"
};
function jcNormCn(s) {
  let t = String(s || "").trim();
  if (JC_CN_ALIAS[t]) t = JC_CN_ALIAS[t];
  return t.replace(/\s+/g, "").replace(/(?:FC|CF|SC|AFC)$/i, "").replace(/(?:07|04|1899|1907|1969|05)$/g, "");
}
async function loadJcTags(){
  if (_JC_TAGS_P) return _JC_TAGS_P;
  _JC_TAGS_P = (async () => {
    try{
      const j = await loadScheduleSnapshot();
      const put = (map, m) => {
        if (!m || !m.home || !m.away) return;
        const code = m.code || "";
        map[m.home + "|" + m.away] = code;
        const nh = jcNormCn(m.home), na = jcNormCn(m.away);
        if (nh && na) { if (!(nh + "|" + na in map)) map[nh + "|" + na] = code; }
        const ah = JC_CN_ALIAS[m.home], aa = JC_CN_ALIAS[m.away];
        if (ah || aa) {
          const h2 = ah || m.home, a2 = aa || m.away;
          if (!(h2 + "|" + a2 in map)) map[h2 + "|" + a2] = code;
        }
        try {
          const eh = teamKeyEn(typeof jcEnName === "function" ? jcEnName(m.home) : m.home);
          const ea = teamKeyEn(typeof jcEnName === "function" ? jcEnName(m.away) : m.away);
          if (eh && ea) {
            map[eh + "|" + ea] = code; map[ea + "|" + eh] = code;
            const eh2 = eh.replace(/\d+$/g, ""), ea2 = ea.replace(/\d+$/g, "");
            if (eh2 && ea2) { if (!(eh2 + "|" + ea2 in map)) map[eh2 + "|" + ea2] = code; if (!(ea2 + "|" + eh2 in map)) map[ea2 + "|" + eh2] = code; }
          }
        } catch (e2) {}
      };
      (j.matches || []).forEach(m => put(JC_TAGS, m));
      (j.upcomingDays || []).forEach(d => (d.matches || []).forEach(m => put(JC_TAGS, m)));
      (j.recentJc || []).forEach(m => put(JC_TAGS, m));
      (j.results || []).forEach(m => put(JC_TAGS, m));
      (j.beidan || []).forEach(m => put(BD_TAGS, m));
      (j.recentBd || []).forEach(m => put(BD_TAGS, m));
      try {
        const normK55 = s => deacc(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
        const aliasByEn55 = {};
        const addAlias55 = (cn, en) => {
          const k = normK55(en); if (k) (aliasByEn55[k] = aliasByEn55[k] || []).push(cn);
          const k2 = teamKeyEn(en); if (k2) (aliasByEn55[k2] = aliasByEn55[k2] || []).push(cn);
          const k3 = k2.replace(/\d+$/g, ""); if (k3) (aliasByEn55[k3] = aliasByEn55[k3] || []).push(cn);
        };
        Object.entries(TEAM_EN).forEach(([cn, en]) => addAlias55(cn, en));
        if (typeof TEAM_CN !== "undefined") Object.entries(TEAM_CN).forEach(([en, cn]) => addAlias55(cn, en));
        const stripPre55 = cn => String(cn).replace(/^[A-Za-z0-9 .'\-\/]+/, "");
        const cnAliases55 = cn => {
          const out = [cn];
          if (JC_CN_ALIAS[cn] && !out.includes(JC_CN_ALIAS[cn])) out.push(JC_CN_ALIAS[cn]);
          const nc = jcNormCn(cn); if (nc && !out.includes(nc)) out.push(nc);
          let en = TEAM_EN[cn];
          if (!en) { const zh = stripPre55(cn); if (zh && zh !== cn) en = TEAM_EN[zh]; }
          if (en) {
            [normK55(en), teamKeyEn(en), teamKeyEn(en).replace(/\d+$/g, "")].forEach(k => {
              (aliasByEn55[k] || []).forEach(c => { if (!out.includes(c)) out.push(c); });
            });
            const t = tcn(en); if (t && !out.includes(t)) out.push(t);
          }
          return out;
        };
        [JC_TAGS, BD_TAGS].forEach(map => {
          const extra = {};
          Object.entries(map).forEach(([k, v]) => { const sp = k.split("|"); cnAliases55(sp[0]).forEach(hh => cnAliases55(sp[1]).forEach(aa => { const kk = hh + "|" + aa; if (!(kk in map)) extra[kk] = v; })); });
          Object.assign(map, extra);
        });
      } catch (e) {}
      try { if (typeof scheduleLiveRefresh === "function") scheduleLiveRefresh(); } catch(e){}
    }catch(e){}
  })();
  return _JC_TAGS_P;
}
loadJcTags();
let _liveRefreshTimer = 0;
function scheduleLiveRefresh() {
  const vl = $("view-live");
  if (!vl || vl.style.display === "none") return;
  clearTimeout(_liveRefreshTimer);
  _liveRefreshTimer = setTimeout(() => {
    try { const vl2 = $("view-live"); if (vl2 && vl2.style.display !== "none") { loadLive(); loadToday(); } } catch (e) {}
  }, 180);
}
if (window.zhTranslator) { window.zhTranslator.init().then(() => { scheduleLiveRefresh(); }).catch(() => {}); }
/* v94：F30 竞标判定多路兜底——中文键正序、中文键逆序、归一化中文键、英文键双序（tcn 写法差异/主客互换不再丢「竞」「北」标） */
function jcTagsHtml(homeEn, awayEn){
  const cH = tcn(homeEn), cA = tcn(awayEn);
  const nH = jcNormCn(cH), nA = jcNormCn(cA);
  const eH = teamKeyEn(homeEn), eA = teamKeyEn(awayEn);
  const eH2 = eH.replace(/\d+$/g, ""), eA2 = eA.replace(/\d+$/g, "");
  const keys = [cH + "|" + cA, cA + "|" + cH, nH + "|" + nA, nA + "|" + nH, eH + "|" + eA, eA + "|" + eH, eH2 + "|" + eA2, eA2 + "|" + eH2].filter(k => k !== "|");
  let s = "";
  const jcK = keys.find(k => k in JC_TAGS);
  if (jcK) s += `${JC_TAGS[jcK] ? `<span class="tagcode">${esc(JC_TAGS[jcK])}</span>` : ""}<span class="sq" title="当日竞足">竞</span>`;
  const bdK = keys.find(k => k in BD_TAGS);
  if (bdK) s += `<span class="sq bd" title="北京单场">北</span>`;
  return s;
}
/* v210：球队名前排名前缀（大风 2026-12-25）——「英超第3」徽标式，排名所属联赛与本场联赛不同时标实际联赛；
   无排名数据如实不显示、不编造。rankTxt 供纯文本标题（预测卡 h3）复用 */
function rankTxt(rank, rankLg, league){ if (!rank) return ""; const lg = rankLg || league || ""; return (lg ? lgCnCanon(lg) : "") + "第" + rank; }
function jcName(cn, rank, rankLg, league){ cn = cnDisp(cn); const en = TEAM_EN[cn] || ""; const rt = rankTxt(rank, rankLg, league); return (rt ? `<span class="rankpfx">${esc(rt)}</span>` : "") + esc(cn) + (lang !== "en" && en && en !== cn ? `<span class="tn-en">${esc(en)}</span>` : ""); }
/* 点击涟漪反馈（v32）：点页面任何位置都有触感扩散 */
(function(){ let lastRip = 0; document.addEventListener("pointerdown", function(e){ try{ if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return; const now = Date.now(); if (now - lastRip < 60) return; lastRip = now; const s = document.createElement("span"); s.className = "tap-rip"; s.style.left = e.clientX + "px"; s.style.top = e.clientY + "px"; document.body.appendChild(s); setTimeout(function(){ s.remove(); }, 540); }catch(err){} }, { passive: true }); })();
const leagueLogo = id => `https://media.api-sports.io/football/leagues/${id}.png`;
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
function ymd(d) { const p = new Date(d).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }).split("-"); return p[0] + "-" + p[1].padStart(2, "0") + "-" + p[2].padStart(2, "0"); } /* v107：N65/N69 日期一律按北京时间取（此前用设备本地年月日，云端 IST 设备在 00:00-02:30 北京时间窗口会取到前一日） */
function hhmm(iso) { const d = new Date(iso); if (isNaN(d.getTime())) return ""; return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" }); } /* v104：N65 与 fmtKickoff 统一强制北京时间（原用设备本地时区，时区不一致时热门卡时间错位） */
function mmdd(iso) { const d = new Date(iso); if (isNaN(d.getTime())) return ""; const p = d.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }).split("-"); return Number(p[1]) + "/" + Number(p[2]); }

/* ---------- 视图切换 ---------- */
const VIEWS = ["live","data","league","team","jingcai","predict","news","detail"];
const TAB_OF = { live:"live", data:"data", league:"data", team:"data", jingcai:"jingcai", predict:"predict", news:"news", detail:"live" };
/* v95：F39/N4 详情页（BSD/ESPN/精简版）内容挂在 view-league 下，须走 showView("league") 才能显示；
   但 TAB_OF.league="data" 会错亮「数据」。详情页应亮来源视图的标签：进详情前记下来源视图，showView 后再纠正一次高亮。 */
function detailTabFromView(v) { return TAB_OF[v] || "live"; }
function setTabHighlight(tab) { ["live","data","jingcai","predict","news"].forEach(x => { const t = $("tab-" + x); if (t) t.classList.toggle("on", x === tab); }); }
let detailReturn = "live";
function showView(v) {
  VIEWS.forEach(x => { const el = $("view-" + x); if (el) el.style.display = x === v ? "" : "none"; });
  if (["live","data","jingcai","predict","news"].includes(v)) { try { localStorage.setItem("fp3_view", v); } catch (e) {} }
  const tab = v === "detail" ? TAB_OF[detailReturn] || "live" : TAB_OF[v];
  ["live","data","jingcai","predict","news"].forEach(x => { const t = $("tab-" + x); if (t) t.classList.toggle("on", x === tab); });
  window.scrollTo(0, 0);
}
function backFromDetail() { showView(detailReturn || "live"); }

/* ---------- 比赛行 ---------- */
const FINISHED = ["FT","AET","PEN"], LIVE_ST = ["1H","2H","HT","ET","BT","P","LIVE","INT"];
function fxStatus(f) {
  const s = f.fixture.status.short;
  if (LIVE_ST.includes(s)) return `<span class="live">${f.fixture.status.elapsed || ""}' 进行中</span>`;
  if (FINISHED.includes(s)) return "已结束";
  if (s === "PST") return "延期"; if (s === "CANC") return "取消";
  return hhmm(f.fixture.date);
}
let AF_CK = {};
function afCkBudgetOk() {
  try { const d = JSON.parse(localStorage.getItem("fp3_afck") || "{}"); return d.day === ymd(new Date()) ? (d.n || 0) < 48 : true; } catch (e) { return true; }
}
function afCkBump() {
  try { const day = ymd(new Date()); const d = JSON.parse(localStorage.getItem("fp3_afck") || "{}"); localStorage.setItem("fp3_afck", JSON.stringify({ day, n: (d.day === day ? (d.n || 0) : 0) + 1 })); } catch (e) {}
}
async function refreshAfLiveStats(fixtures) {
  const now = Date.now();
  const todo = (fixtures || []).filter(f => { const s = AF_CK[f.fixture.id]; return !s || now - s.t > 15 * 60 * 1000; }).slice(0, 2);
  for (const f of todo) {
    if (!afCkBudgetOk()) break;
    try {
      afCkBump();
      const rows = await api(`/fixtures/statistics?fixture=${f.fixture.id}`, 15 * 60 * 1000);
      const get = (arr, type) => { const r = (arr || []).find(x => x.type === type); return r ? r.value : null; };
      const hr = (rows || []).find(r => r.team.id === f.teams.home.id), ar = (rows || []).find(r => r.team.id === f.teams.away.id);
      const ckH = hr ? get(hr.statistics, "Corner Kicks") : null, ckA = ar ? get(ar.statistics, "Corner Kicks") : null;
      AF_CK[f.fixture.id] = { t: now, s: (ckH != null && ckA != null) ? `${ckH}-${ckA}` : "" };
    } catch (e) { AF_CK[f.fixture.id] = { t: now, s: "" }; }
  }
}
function afCards(f) {
  const c = { h: { y: 0, r: 0 }, a: { y: 0, r: 0 } };
  (f.events || []).forEach(e => {
    if (e.type !== "Card") return;
    const side = e.team && e.team.id === f.teams.home.id ? "h" : "a";
    const d = e.detail || "";
    if (/Second Yellow/i.test(d) || /Red Card/i.test(d)) c[side].r++; else c[side].y++;
  });
  return c;
}
function matchRow(f, from) {
  const h = f.teams.home, a = f.teams.away, g = f.goals;
  const pinM = (typeof jcPinFor === "function") ? jcPinFor(h.name, a.name, f.fixture.date ? new Date(f.fixture.date).getTime() : 0) : null; /* v106：N69/N71 竞彩钉 */
  const pkM = (typeof favPairKey === "function") ? favPairKey(tcn(h.name), tcn(a.name), pinM ? pinM.koMs : (f.fixture.date ? new Date(f.fixture.date).getTime() : 0)) : ""; /* v107：N93 对键取钉定的开球毫秒 */
  noteTeam(h.id, h.name); noteTeam(a.id, a.name);
  /* v104：N64 AF 直播列表服务端缓存最长 30 分钟（免费额度所限），分钟数会长时间冻结；
     按缓存龄本地推进（跨 45' 扣约 15 分钟中场休息，且不超过挂钟流逝与 90），源数据刷新后自动回正 */
  let elAdj = f.fixture.status.elapsed;
  if (elAdj != null && LIVE_ST.includes(f.fixture.status.short) && typeof AF_LIVE_AT !== "undefined" && AF_LIVE_AT) {
    const age = Math.floor((Date.now() - AF_LIVE_AT) / 60000);
    if (age > 0) {
      let e2 = elAdj + age;
      if (elAdj <= 45 && e2 > 45) e2 = Math.max(45, e2 - 15);
      const wall = Math.floor((Date.now() - new Date(f.fixture.date).getTime()) / 60000);
      if (wall > 0) e2 = Math.min(e2, wall);
      elAdj = Math.min(90, Math.max(elAdj, e2));
    }
    if (elAdj != null) elAdj = monoMin("af:" + f.fixture.id, elAdj); /* v107：N92 分钟数单调守卫 */
  }
  const done = FINISHED.includes(f.fixture.status.short) || LIVE_ST.includes(f.fixture.status.short);
  const hw = done && g.home > g.away, aw = done && g.away > g.home;
  let chipsH = "", chipsA = "", sub = "";
  if (from === "live" && LIVE_ST.includes(f.fixture.status.short)) {
    const c = afCards(f);
    chipsH = cardChips(c.h.y, c.h.r); chipsA = cardChips(c.a.y, c.a.r);
    const ht = f.score && f.score.halftime;
    const htS = (ht && ht.home != null && ht.away != null) ? `${ht.home}-${ht.away}` : "";
    const ckRec = AF_CK[f.fixture.id];
    sub = liveSub(htS, ckRec ? ckRec.s : "", periodCn(f.fixture.status.short)) + liveProbBar(elAdj ?? 45, g.home, g.away, c.h.r, c.a.r);
  }
  if (from === "live") {
    const staleLive = LIVE_ST.includes(f.fixture.status.short) && f.fixture.status.elapsed != null && f.fixture.status.elapsed > 135; /* v45：时钟超 135' 的直播状态必为上游过期数据，按完赛处理 */
    const isLive = LIVE_ST.includes(f.fixture.status.short) && !staleLive;
    const isFin = FINISHED.includes(f.fixture.status.short) || staleLive;
    const stType = isLive ? "live" : (isFin ? "done" : "sched");
    const koPast = pinM ? Date.now() - pinM.koMs > 30 * 60 * 1000 : (f.fixture.date ? Date.now() - new Date(f.fixture.date).getTime() > 30 * 60 * 1000 : false); /* v46：已过开赛时间仍未开赛，标待定 */
    const stTxt = isLive ? `${elAdj || ""}'` : (isFin ? "完" : (koPast ? "待定" : "未"));
    const koIsoM = pinM ? pinM.koISO : f.fixture.date;
    const koMsM = koIsoM ? new Date(koIsoM).getTime() : 0;
    const ko = fmtKickoff(koIsoM, stType !== "live");
    const lgShow = pinM ? lgCnCanon(pinM.league) : leagueCN(f.league);
    const ht = f.score && f.score.halftime;
    const htS = (ht && ht.home != null && ht.away != null) ? `半:${ht.home}-${ht.away}` : "";
    const ckRec = AF_CK[f.fixture.id];
    const ckS = ckRec && ckRec.s ? `角:${ckRec.s}` : "";
    const cdS = stType === "sched" && !koPast ? fmtCountdown(pinM ? pinM.koISO : f.fixture.date) : "";
    const fkey = "af:" + f.fixture.id;
    const isFav = (typeof favHas === "function") ? favHas(fkey, pkM) : FAV_MATCHES.has(fkey);
    const scHtml = (isLive || isFin) ? `<div class="ls-sc ${isLive ? "live" : ""}">${g.home ?? 0}-${g.away ?? 0}</div>` : `<div class="ls-sc vs">VS</div>`;
    const lpHtml = isLive ? liveProbBar(elAdj != null ? Math.min(elAdj, 90) : 45, g.home, g.away, afCards(f).h.r, afCards(f).a.r) : ""; /* v107：N92 概率条与分钟数同取守卫后的 elAdj（此前取原始 elapsed，与 sub 的 elAdj 漂移） */
    const botParts = [htS, ckS, cdS].filter(Boolean);
    const tagsHtml = jcTagsHtml(h.name, a.name) + (isLive ? xcheckMarkHtml(h.name, a.name) : ""); /* v152：双源校验标记 */
    return `<div class="ls-card" data-st="${stType}" data-ko="${koMsM || 0}" data-fkey="${fkey}" data-pk="${esc(pkM)}" data-hot="${pinM ? (jcLeagueHot(pinM.league) === "1" ? "1" : "0") : (HOT.includes(f.league.id) ? "1" : "0")}" data-th="${esc(tcn(h.name))}" data-ta="${esc(tcn(a.name))}" onclick="openMatch(${f.fixture.id},'live','${isLive ? "events" : "predict"}')">
      <div class="ls-top">
        <div class="l"><span class="lg">${esc(lgShow)}</span><span class="ko">${esc(ko)}</span></div>
        <div class="st ${isLive ? "live" : ""}">${esc(stTxt)}</div>
        <div class="r"><span class="ls-tag ai">AI</span></div>
      </div>
      <div class="ls-mid">
        <button class="ls-star ${isFav ? "on" : ""}" onclick="event.stopPropagation();toggleFav('${fkey}',this,'${esc(pkM)}')" title="关注">${isFav ? "★" : "☆"}</button>
        <div class="ls-tm h">${chipsH}<img class="tlogo" src="${teamLogo(h.id)}" alt="" loading="lazy" onerror="this.style.display='none'"><span class="tname">${esc(tcn(h.name))}</span></div>
        ${scHtml}
        <div class="ls-tm a"><img class="tlogo" src="${teamLogo(a.id)}" alt="" loading="lazy" onerror="this.style.display='none'"><span class="tname">${esc(tcn(a.name))}</span>${chipsA}</div>
        <div></div>
      </div>
      ${botParts.length || tagsHtml ? `<div class="ls-bot">${botParts.map(x => `<span>${esc(x)}</span>`).join("")}${tagsHtml}</div>` : ""}
      ${lpHtml}
    </div>`;
  }
  return `<div class="match" onclick="openMatch(${f.fixture.id},'${from || "live"}')">
    <div class="mtime">${(pinM && f.fixture.status.short === "NS") ? fmtKickoff(pinM.koISO) : fxStatus(f)}</div>
    <div class="mteams">
      <div class="mrow ${hw?"win":(done&&aw?"lose":"")}"><img src="${teamLogo(h.id)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><span class="nm">${tnm(h.name)}${chipsH}</span><span class="sc">${done?g.home:""}</span></div>
      <div class="mrow ${aw?"win":(done&&hw?"lose":"")}"><img src="${teamLogo(a.id)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><span class="nm">${tnm(a.name)}${chipsA}</span><span class="sc">${done?g.away:""}</span></div>
      ${sub}
    </div>
    <div>${f.fixture.status.short==="NS"?'<span class="badge" style="background:var(--line);color:var(--mut)">未开赛</span>':""}<div class="tagrow">${jcTagsHtml(h.name, a.name)}</div></div>
  </div>`;
}
function groupByLeague(list, from) {
  const groups = new Map();
  list.forEach(f => { if (!groups.has(f.league.id)) groups.set(f.league.id, []); groups.get(f.league.id).push(f); });
  const order = id => { const i = HOT.indexOf(id); return i < 0 ? 100 + id : i; };
  return [...groups.entries()].sort((x,y)=>order(x[0])-order(y[0])).map(([lid, fs]) => {
    const name = leagueCN(fs[0].league), ct = countryCN(fs[0].league.country);
    return `<div class="lghead"><img src="${leagueLogo(lid)}" alt="" onerror="this.style.display='none'">${esc(name)} <span class="c">${esc(ct)}</span><span class="n">共 ${fs.length} 场</span></div>` + fs.map(f => matchRow(f, from)).join("");
  }).join("");
}

/* ---------- ① 比赛：实时 + 今日 ---------- */
let liveTimer = null;
let AF_LIVE_CACHE = [], AF_LIVE_AT = 0, AF_LIVE_DEAD = false;
let LIVE_OK_AT = 0, LIVE_RETRY_N = 0;
/* ---------- ESPN 免密钥公开接口（零注册兜底，含五大联赛/欧冠/中超/J1）+ OpenLigaDB ---------- */
const ESPN_SLUGS = [
  { id: 39, slug: "eng.1", cn: "英超" },
  { id: 140, slug: "esp.1", cn: "西甲" },
  { id: 135, slug: "ita.1", cn: "意甲" },
  { id: 78, slug: "ger.1", cn: "德甲" },
  { id: 61, slug: "fra.1", cn: "法甲" },
  { id: 2, slug: "uefa.champions", cn: "欧冠" },
  { id: 3, slug: "uefa.europa", cn: "欧联" },
  { id: 5, slug: "uefa.nations", cn: "欧国联" },
  { id: 169, slug: "chn.1", cn: "中超" },
  { id: 98, slug: "jpn.1", cn: "日职联" },
  { id: 188, slug: "aus.1", cn: "澳超" },
  { id: 40, slug: "eng.2", cn: "英冠" },
  { id: 141, slug: "esp.2", cn: "西乙" },
  { id: 136, slug: "ita.2", cn: "意乙" },
  { id: 79, slug: "ger.2", cn: "德乙" },
  { id: 62, slug: "fra.2", cn: "法乙" },
  { id: 88, slug: "ned.1", cn: "荷甲" },
  { id: 94, slug: "por.1", cn: "葡超" },
  { id: 144, slug: "bel.1", cn: "比甲" },
  { id: 203, slug: "tur.1", cn: "土超" },
  { id: 179, slug: "sco.1", cn: "苏超" },
  { id: 207, slug: "sui.1", cn: "瑞士超" },
  { id: 218, slug: "aut.1", cn: "奥甲" },
  { id: 119, slug: "den.1", cn: "丹超" },
  { id: 113, slug: "swe.1", cn: "瑞典超" },
  { id: 103, slug: "nor.1", cn: "挪超" },
  { id: 197, slug: "gre.1", cn: "希超" },
  { id: 345, slug: "cze.1", cn: "捷甲" },
  { id: 0, slug: "rou.1", cn: "罗甲" },
  { id: 0, slug: "cyp.1", cn: "塞浦甲" },
  { id: 0, slug: "isr.1", cn: "以超" },
  { id: 0, slug: "irl.1", cn: "爱超" },
  { id: 41, slug: "eng.3", cn: "英甲" },
  { id: 89, slug: "ned.2", cn: "荷乙" },
  { id: 0, slug: "tur.2", cn: "土甲" },
  { id: 0, slug: "aut.2", cn: "奥乙" },
  { id: 0, slug: "den.2", cn: "丹甲" },
  { id: 0, slug: "swe.2", cn: "瑞典甲" },
  { id: 0, slug: "nor.2", cn: "挪甲" },
  { id: 253, slug: "usa.1", cn: "美职联" },
  { id: 307, slug: "ksa.1", cn: "沙特联" },
  { id: 128, slug: "arg.1", cn: "阿甲" },
  { id: 71, slug: "bra.1", cn: "巴甲" },
  { id: 262, slug: "mex.1", cn: "墨超" },
  { id: 0, slug: "arg.2", cn: "阿乙" },
  { id: 72, slug: "bra.2", cn: "巴乙" },
  { id: 0, slug: "chi.1", cn: "智甲" },
  { id: 0, slug: "col.1", cn: "哥甲" },
  { id: 0, slug: "per.1", cn: "秘甲" },
  { id: 0, slug: "uru.1", cn: "乌甲" },
  { id: 0, slug: "mex.2", cn: "墨乙" },
  { id: 0, slug: "ind.1", cn: "印超" },
  { id: 0, slug: "tha.1", cn: "泰超" },
  { id: 0, slug: "idn.1", cn: "印尼甲" },
  { id: 0, slug: "mys.1", cn: "马来超" },
  { id: 0, slug: "gha.1", cn: "加纳甲" },
  { id: 0, slug: "caf.champions", cn: "非冠" },
  { id: 1, slug: "fifa.world", cn: "世界杯" },
  { id: 0, slug: "fifa.wwc", cn: "女足世界杯" },
  { id: 0, slug: "usa.nwsl", cn: "美国女足联赛" },
  { id: 848, slug: "uefa.europa.conf", cn: "欧协联" },
  { id: 48, slug: "eng.league_cup", cn: "英联杯" },
  { id: 0, slug: "concacaf.nations.league", cn: "中北美国联" },
  { id: 0, slug: "fifa.friendly", cn: "国际友谊赛" },
  { id: 0, slug: "concacaf.leagues.cup", cn: "北美联赛杯" },
  { id: 0, slug: "campeones.cup", cn: "美墨冠军杯" },
  { id: 0, slug: "usa.nwsl.cup", cn: "NWSL挑战杯" },
  { id: 0, slug: "fifa.shebelieves", cn: "她信杯" },
  { id: 0, slug: "uefa.wchampions", cn: "女足欧冠" },
  { id: 0, slug: "fifa.w.champions_cup", cn: "女足冠军杯" },
  { id: 0, slug: "eng.w.1", cn: "英女足超" },
  { id: 45, slug: "eng.fa", cn: "英足总杯" },
  { id: 143, slug: "esp.copa_del_rey", cn: "国王杯" },
  { id: 81, slug: "ger.dfb_pokal", cn: "德国杯" },
  { id: 137, slug: "ita.coppa_italia", cn: "意大利杯" },
  { id: 66, slug: "fra.coupe_de_france", cn: "法国杯" },
  { id: 0, slug: "esp.super_cup", cn: "西超杯" },
  { id: 0, slug: "ita.super_cup", cn: "意超杯" },
  { id: 0, slug: "fra.super_cup", cn: "法超杯" },
  { id: 0, slug: "ger.playoff.relegation", cn: "德甲升降级附加赛" },
  { id: 0, slug: "ger.super_cup", cn: "德超杯" },
  { id: 0, slug: "eng.charity", cn: "社区盾" },
  { id: 0, slug: "eng.w.promotion.relegation", cn: "英女足升降级附加赛" },
  { id: 0, slug: "concacaf.womens.championship", cn: "中北美女足锦标赛" },
  { id: 0, slug: "fifa.wworldq.uefa", cn: "女足世预赛" },
  { id: 0, slug: "fifa.friendly.w", cn: "女足友谊赛" },
  { id: 0, slug: "usa.open", cn: "美国公开杯" },
  { id: 13, slug: "conmebol.libertadores", cn: "解放者杯" },
  { id: 0, slug: "concacaf.champions", cn: "中北美冠军杯" },
  { id: 0, slug: "fifa.worldq.uefa", cn: "世预赛欧洲区" },
  { id: 0, slug: "fifa.wcq.ply", cn: "世预赛附加赛" },
  { id: 0, slug: "fifa.worldq.concacaf", cn: "世预赛中北美区" },
  { id: 0, slug: "fifa.worldq.afc", cn: "世预赛亚洲区" },
  { id: 0, slug: "fifa.worldq.caf", cn: "世预赛非洲区" },
  { id: 0, slug: "fifa.worldq.conmebol", cn: "世预赛南美区" },
  { id: 0, slug: "fifa.worldq.ofc", cn: "世预赛大洋洲区" },
  { id: 0, slug: "fifa.wwcq.ply", cn: "女足世预赛附加赛" },
  { id: 0, slug: "uefa.w.nations", cn: "女足欧国联" },
  { id: 0, slug: "usa.w.usl.1", cn: "美国女足USL" },
  { id: 0, slug: "uefa.champions_qual", cn: "欧冠资格赛" },
  { id: 0, slug: "uefa.wchampions_qual", cn: "女足欧冠资格赛" },
  { id: 0, slug: "eng.w.fa", cn: "英女足总杯" },
  { id: 0, slug: "eng.w.league_cup", cn: "英女足联赛杯" },
  { id: 0, slug: "esp.w.1", cn: "西女足甲" },
  { id: 0, slug: "esp.copa_de_la_reina", cn: "西班牙女王杯" },
  { id: 0, slug: "fra.w.1", cn: "法女足甲" },
  { id: 0, slug: "ned.cup", cn: "荷兰杯" },
  { id: 0, slug: "sco.tennents", cn: "苏格兰杯" },
  { id: 0, slug: "sco.cis", cn: "苏格兰联赛杯" },
  { id: 0, slug: "aus.w.1", cn: "澳女足" },
  { id: 0, slug: "ksa.kings.cup", cn: "沙特国王杯" },
  { id: 0, slug: "por.taca.portugal", cn: "葡萄牙杯" },
  { id: 0, slug: "caf.nations", cn: "非洲杯" },
  { id: 0, slug: "afc.champions", cn: "亚冠精英" },
  { id: 0, slug: "caf.nations_qual", cn: "非洲杯预选赛" },
  { id: 0, slug: "afc.cup", cn: "亚冠二级" },
  { id: 0, slug: "fifa.cwc", cn: "世俱杯" },
  { id: 0, slug: "fifa.olympics", cn: "奥运会男足" },
  { id: 0, slug: "fifa.w.olympics", cn: "奥运会女足" },
  { id: 0, slug: "concacaf.gold", cn: "金杯赛" },
  { id: 0, slug: "concacaf.gold_qual", cn: "金杯赛预选赛" },
  { id: 0, slug: "concacaf.w.gold", cn: "女足金杯赛" },
  { id: 0, slug: "concacaf.confederations_playoff", cn: "中北美杯附加赛" },
  { id: 0, slug: "concacaf.w.champions_cup", cn: "中北美女足冠军杯" },
  { id: 4, slug: "uefa.euro", cn: "欧洲杯" },
  { id: 0, slug: "uefa.euroq", cn: "欧洲杯预选赛" },
  { id: 0, slug: "uefa.weuro", cn: "女足欧洲杯" },
  { id: 0, slug: "uefa.euro_u21", cn: "U21欧洲杯" },
  { id: 0, slug: "uefa.super_cup", cn: "欧洲超级杯" },
  { id: 0, slug: "conmebol.america", cn: "美洲杯" },
  { id: 0, slug: "conmebol.america.femenina", cn: "女足美洲杯" },
  { id: 0, slug: "usa.usl.1", cn: "美国USL冠军联赛" },
  { id: 0, slug: "usa.usl.l1", cn: "美国USL甲级" },
  { id: 0, slug: "usa.usl.l1.cup", cn: "USL杯" },
  { id: 0, slug: "mex.w.1", cn: "墨女足甲" },
  { id: 0, slug: "global.finalissima", cn: "欧美杯" },
  { id: 0, slug: "global.u20.intercontinental_cup", cn: "U20洲际杯" },
  { id: 0, slug: "global.w.finalissima", cn: "女足欧美杯" },
  { id: 0, slug: "fifa.world.u20", cn: "U20世界杯" },
  { id: 0, slug: "afc.asian.cup", cn: "亚洲杯" },
  { id: 0, slug: "afc.w.asian.cup", cn: "女足亚洲杯" },
  { id: 0, slug: "afc.cupq", cn: "亚洲杯预选赛" },
  { id: 0, slug: "aff.championship", cn: "东南亚锦标赛" },
  { id: 0, slug: "caf.w.nations", cn: "女足非洲杯" },
  { id: 0, slug: "caf.championship", cn: "非洲国家锦标赛" },
  { id: 0, slug: "can.w.nsl", cn: "加拿大女足联赛" },
  { id: 0, slug: "uefa.europa_qual", cn: "欧联资格赛" },
  { id: 0, slug: "uefa.europa.conf_qual", cn: "欧协联资格赛" },
  { id: 0, slug: "uefa.w.europa", cn: "女足欧联杯" },
  { id: 0, slug: "fifa.intercontinental_cup", cn: "洲际杯" },
  { id: 0, slug: "afc.champions_qual", cn: "亚冠精英资格赛" },
  { id: 0, slug: "afc.cup_qual", cn: "亚冠二级资格赛" },
  { id: 0, slug: "club.friendly", cn: "俱乐部友谊赛" },
  { id: 0, slug: "nonfifa", cn: "非FIFA友谊赛" },
  { id: 0, slug: "rus.1", cn: "俄超" },
  { id: 0, slug: "rus.1.promotion.relegation", cn: "俄超升降级附加赛" },
  { id: 0, slug: "bel.promotion.relegation", cn: "比甲升降级附加赛" },
  { id: 0, slug: "fra.1.promotion.relegation", cn: "法甲升降级附加赛" },
  { id: 0, slug: "por.1.promotion.relegation", cn: "葡超升降级附加赛" },
  { id: 0, slug: "global.club_challenge", cn: "俱乐部挑战赛" },
  { id: 0, slug: "ned.supercup", cn: "荷超杯" },
  { id: 0, slug: "global.pinatar_cup", cn: "皮纳塔杯" },
  { id: 0, slug: "friendly.emirates_cup", cn: "酋长杯" },
  { id: 0, slug: "esp.joan_gamper", cn: "甘伯杯" },
  { id: 0, slug: "jpn.world_challenge", cn: "日职世界挑战赛" },
  { id: 0, slug: "global.arnold.clark_cup", cn: "阿诺德克拉克杯" },
  { id: 0, slug: "fifa.conmebol.olympicsq", cn: "南美奥预赛" },
  { id: 0, slug: "fifa.concacaf.olympicsq", cn: "中北美奥预赛" },
  { id: 0, slug: "fifa.w.concacaf.olympicsq", cn: "女足奥预赛" },
  { id: 0, slug: "fifa.world.u17", cn: "U17世界杯" },
  { id: 0, slug: "fifa.wworld.u17", cn: "女足U17世界杯" },
  { id: 0, slug: "uefa.euro_u21_qual", cn: "U21欧洲杯预选赛" },
  { id: 0, slug: "uefa.euro.u19", cn: "U19欧洲杯" },
  { id: 0, slug: "fifa.friendly_u21", cn: "U21友谊赛" },
  { id: 0, slug: "ger.2.promotion.relegation", cn: "德乙升降级附加赛" },
  { id: 0, slug: "eng.trophy", cn: "英锦赛" },
  { id: 42, slug: "eng.4", cn: "英乙" },
  { id: 0, slug: "eng.5", cn: "英全国联赛" },
  { id: 0, slug: "eng.fa_qual", cn: "足总杯资格赛" },
  { id: 0, slug: "sco.1.promotion.relegation", cn: "苏超升降级附加赛" },
  { id: 0, slug: "sco.2", cn: "苏冠" },
  { id: 0, slug: "sco.2.promotion.relegation", cn: "苏冠升降级附加赛" },
  { id: 0, slug: "sco.challenge", cn: "苏格兰挑战杯" },
  { id: 0, slug: "sco.tennents_qual", cn: "苏格兰杯资格赛" },
  { id: 0, slug: "ned.playoff.relegation", cn: "荷甲升降级附加赛" },
  { id: 0, slug: "ned.3.promotion.relegation", cn: "荷乙升降级附加赛" },
  { id: 0, slug: "ned.w.knvb_cup", cn: "荷兰女足杯" },
  { id: 0, slug: "ned.w.1", cn: "荷女足甲" },
  { id: 0, slug: "swe.1.promotion.relegation", cn: "瑞典超升降级附加赛" },
  { id: 0, slug: "nor.1.promotion.relegation", cn: "挪超升降级附加赛" },
  { id: 11, slug: "conmebol.sudamericana", cn: "南美杯" },
  { id: 0, slug: "conmebol.recopa", cn: "南美超级杯" },
  { id: 0, slug: "arg.copa", cn: "阿根廷杯" },
  { id: 0, slug: "arg.copa_de_la_superliga", cn: "阿根廷联赛杯" },
  { id: 0, slug: "arg.trofeo_de_la_campeones", cn: "阿根廷冠军奖杯" },
  { id: 0, slug: "arg.supercopa", cn: "阿根廷超级杯" },
  { id: 0, slug: "arg.supercopa.internacional", cn: "阿根廷国际超级杯" },
  { id: 0, slug: "arg.3", cn: "阿根廷乙级" },
  { id: 0, slug: "bra.supercopa_do_brazil", cn: "巴西超级杯" },
  { id: 0, slug: "bra.copa_do_brazil", cn: "巴西杯" },
  { id: 0, slug: "bra.camp.carioca", cn: "里约州联赛" },
  { id: 0, slug: "bra.camp.paulista", cn: "圣保罗州联赛" },
  { id: 0, slug: "bra.camp.gaucho", cn: "高乔州联赛" },
  { id: 0, slug: "bra.camp.mineiro", cn: "米内罗州联赛" },
  { id: 0, slug: "chi.super_cup", cn: "智利超级杯" },
  { id: 0, slug: "chi.1.promotion.relegation", cn: "智甲升降级附加赛" },
  { id: 0, slug: "chi.copa_chi", cn: "智利杯" },
  { id: 0, slug: "uru.2", cn: "乌拉圭乙级" },
  { id: 0, slug: "col.superliga", cn: "哥伦比亚超级联赛" },
  { id: 0, slug: "col.copa", cn: "哥伦比亚杯" },
  { id: 0, slug: "par.1", cn: "巴拉圭甲级" },
  { id: 0, slug: "par.1.supercopa", cn: "巴拉圭超级杯" },
  { id: 0, slug: "ecu.1", cn: "厄瓜多尔甲级" },
  { id: 0, slug: "ven.1", cn: "委内瑞拉甲级" },
  { id: 0, slug: "bol.ply.rel", cn: "玻利维亚升降级附加赛" },
  { id: 0, slug: "bol.copa", cn: "玻利维亚杯" },
  { id: 0, slug: "bol.1", cn: "玻利维亚甲级" },
  { id: 0, slug: "mex.campeon", cn: "墨西哥冠军杯" },
  { id: 0, slug: "concacaf.central.american.cup", cn: "中美洲杯" },
  { id: 0, slug: "concacaf.champions_cup", cn: "中北美冠军杯" },
  { id: 0, slug: "concacaf.u23", cn: "中北美U23锦标赛" },
  { id: 0, slug: "hon.1", cn: "洪都拉斯甲级" },
  { id: 0, slug: "crc.1", cn: "哥斯达黎加甲级" },
  { id: 0, slug: "gua.1", cn: "危地马拉甲级" },
  { id: 0, slug: "slv.1", cn: "萨尔瓦多甲级" },
  { id: 0, slug: "fifa.intercontinental.cup", cn: "印度洲际杯" },
  { id: 0, slug: "afc.saff.championship", cn: "南亚锦标赛" },
  { id: 0, slug: "chn.1.promotion.relegation", cn: "中超升降级附加赛" },
  { id: 0, slug: "ind.2", cn: "印度甲级" },
  { id: 0, slug: "global.gulf_cup", cn: "海湾杯" },
  { id: 0, slug: "caf.cosafa", cn: "南部非洲杯" },
  { id: 0, slug: "caf.confed", cn: "非洲联合会杯" },
  { id: 0, slug: "rsa.1", cn: "南非超级联赛" },
  { id: 0, slug: "usa.ncaa.m.1", cn: "美国大学联赛" },
  { id: 0, slug: "usa.ncaa.w.1", cn: "美国大学女足" }
];
const ESPN_BY_ID = { 39:"eng.1", 140:"esp.1", 135:"ita.1", 78:"ger.1", 61:"fra.1", 2:"uefa.champions", 3:"uefa.europa", 88:"ned.1", 94:"por.1", 169:"chn.1", 98:"jpn.1", 253:"usa.1", 307:"ksa.1", 1:"fifa.world" };
const ESPN_CORE = new Set(["eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.champions", "uefa.europa", "uefa.nations", "chn.1", "jpn.1", "aus.1", "eng.2", "esp.2", "ita.2", "ger.2", "fra.2", "ned.1", "por.1", "bel.1", "tur.1", "sco.1", "sui.1", "aut.1", "den.1", "swe.1", "nor.1", "gre.1", "cze.1", "rou.1", "cyp.1", "isr.1", "irl.1", "eng.3", "ned.2", "tur.2", "aut.2", "den.2", "swe.2", "nor.2", "usa.1", "ksa.1", "arg.1", "bra.1", "mex.1", "arg.2", "bra.2", "chi.1", "col.1", "per.1", "uru.1", "mex.2", "ind.1", "tha.1", "idn.1", "mys.1", "gha.1", "caf.champions"]);
let ESPN_CACHE = { t: 0, items: [] };
/* v94：F29/F35 并发防重——loadLive/loadToday/loadPredictHub 可能同时拉 ESPN 记分板，
   无守卫会并发两轮全量横扫（~320 请求）；守卫让同刻调用共享同一轮拉取 */
let ESPN_BOARD_P = null;
async function fetchEspnBoard(force) {
  if (!force && ESPN_CACHE.items.length && Date.now() - ESPN_CACHE.t < 120 * 1000) return ESPN_CACHE.items;
  if (!force && ESPN_BOARD_P) return ESPN_BOARD_P;
  ESPN_BOARD_P = fetchEspnBoardInner(force);
  try { return await ESPN_BOARD_P; } finally { ESPN_BOARD_P = null; }
}
async function fetchEspnBoardInner(force) {
  if (!force && ESPN_CACHE.items.length && Date.now() - ESPN_CACHE.t < 120 * 1000) return ESPN_CACHE.items;
  /* v156：优先读取服务端 5 分钟聚合的 live_now.json（0 跨域、秒开），仅当缺失或陈旧（>15 分钟）时才回退客户端直拉 ESPN_CORE */
  try {
    const lr = await fetchDyn("live_now.json?t=" + Math.floor(Date.now() / 30000), { cache: "no-store" }, 2500);
    if (lr && lr.ok) {
      const lj = await lr.json();
      const updRaw = (lj && (lj.updatedIso || lj.updatedAt)) || "";
      const upd = updRaw ? Date.parse(updRaw.includes("T") ? updRaw : updRaw.replace(" UTC", ":00Z").replace(" ", "T")) : 0;
      if (lj && Array.isArray(lj.matches) && lj.matches.length && (!upd || Date.now() - upd < 12 * 3600 * 1000)) {
        const mapped = lj.matches.filter(m => m.src === "ESPN" && m.slug).map(m => ({
          lg: ESPN_SLUGS.find(x => x.slug === m.slug) || { id: 0, slug: m.slug, cn: m.league || m.slug },
          ev: {
            id: String(m.id || "").replace(/^espn:/, ""),
            date: m.time || "",
            status: {
              displayClock: m.min || "",
              type: { state: m.status === "live" ? "in" : (m.status === "finished" ? "post" : "pre"), shortDetail: m.min || "" }
            },
            competitions: [{
              date: m.time || "",
              competitors: [
                { homeAway: "home", score: m.hs != null ? String(m.hs) : "0", team: { displayName: m.home } },
                { homeAway: "away", score: m.as != null ? String(m.as) : "0", team: { displayName: m.away } }
              ]
            }]
          }
        }));
        if (mapped.length) {
          ESPN_CACHE = { t: Date.now(), items: mapped };
          try { buildEspnLgOv(mapped); } catch (e) {}
          return mapped;
        }
      }
    }
  } catch (e) {}
  const dUTC = off => ymd(new Date(Date.now() + off * 864e5)).replace(/-/g, "");
  /* v183：兜底直拉仅取前 16 个核心联赛今日单 URL，单次 2.5s 超时，防止移动端卡死 15s */
  const coreLgs = ESPN_SLUGS.filter(lg => ESPN_CORE.has(lg.slug)).slice(0, 16);
  const resList = await Promise.all(coreLgs.map(async lg => {
    try {
      const r = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg.slug}/scoreboard?dates=${dUTC(0)}`, {}, 2500);
      if (!r.ok) return [];
      const j = await r.json();
      return (j.events || []).map(ev => ({ ev, lg }));
    } catch (e) { return []; }
  }));
  const flat = resList.flat();
  /* 跨联赛去重：同一赛事可能出现在多个联赛记分板，按 event id 只保留第一条，避免实时列表重复出现 */
  const _seenEv = new Set();
  const deduped = flat.filter(it => { if (!it.ev || _seenEv.has(it.ev.id)) return false; _seenEv.add(it.ev.id); return true; });
  ESPN_CACHE = { t: Date.now(), items: deduped };
  try { buildEspnLgOv(deduped); } catch (e) {}
  return deduped;
}
/* v94：F28/F35 ESPN 联赛覆盖图谱构建（队对 + CST 开赛日期 → ESPN 记分板联赛名），供 bsdLgCn 覆盖 BSD 错标。
   独立成函数以便复现/单测用小范围记分板（如单联赛）直接建图谱，无需全量 235 联赛横扫。 */
function buildEspnLgOv(items) {
  ESPN_LG_OV = {};
  (items || []).forEach(it => {
    const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return;
    const cs = comp.competitors || [];
    const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1];
    if (!hh || !aa || !hh.team || !aa.team) return;
    const mmdd = cstDay(it.ev.date).slice(5);
    if (!/^\d{2}-\d{2}$/.test(mmdd)) return;
    const lg = lgCnCanon(it.lg.cn);
    lgOvKeys(hh.team.displayName, aa.team.displayName, mmdd).forEach(k => { ESPN_LG_OV[k] = lg; });
  });
}
/* v77：ESPN 场次按联赛分组渲染——此前三处调用都是平铺 espnCardRow、无分组头，
   小联赛场次淹没在长列表里且看不出联赛归属。分组后：热门联赛优先、组内按开赛时间、组头带场次计数，不丢任何一场 */
function espnGroupsHtml(items) {
  const groups = new Map();
  items.forEach(it => { const k = it.lg.slug; if (!groups.has(k)) groups.set(k, { lg: it.lg, list: [] }); groups.get(k).list.push(it); });
  const ord = lg => { const i = HOT.indexOf(lg.id); return i < 0 ? 1000 : i; };
  return [...groups.values()].sort((a, b) => { const d = ord(a.lg) - ord(b.lg); return d !== 0 ? d : String(a.lg.cn).localeCompare(String(b.lg.cn), "zh"); }).map(g => {
    const rows = g.list.slice().sort((x, y) => new Date(x.ev.date || 0) - new Date(y.ev.date || 0)).map(espnCardRow).join("");
    const logo = g.lg.id ? `<img src="${leagueLogo(g.lg.id)}" alt="" onerror="this.style.display='none'">` : "";
    return `<div class="lghead">${logo}${esc(lgCnCanon(g.lg.cn))}<span class="n">共 ${g.list.length} 场</span></div>` + rows;
  }).join("");
}
/* v79：SportScore 免 Key 补充源——ESPN/BSD/AF 对东南亚小联赛（印尼超/印尼丁/柬杯）、
   元老表演赛（老甲A）、女足等长尾赛事无覆盖或当前赛季缺失（实测 2026-12-09 16:59 雷速
   10+ 场进行中而本站 0 场：ESPN idn.1 当前赛季无数据、无柬埔寨 slug；AF 免费档无当前
   赛季；BSD 直播不含这些联赛）。SportScore widget feed 恰覆盖且 CORS 开放，作为客户端
   补充源并入实时与今日赛程；数据取自 SportScore 本身，署名已挂站内交叉核对行。 */
const SS_COMP_CN = {
  "Australia W-League": "澳女联", "Chinese Hong Kong Premier League": "香港超", "Chinese Taiwan Mulan Football League": "台木兰联", "Chongqing City Football Super League": "重庆城市联赛", "Ganzhou City Football Super League": "赣州城市联赛", /* v172：雷速巡检 15:31 五联赛名整名英文未译，补 SS_COMP_CN（渝/赣与既有 City Football League 同中文名归一防双卡） */
  "Japanese Football League": "日足联", "J.League U-21": "日联U21", /* v169：雷速巡检 13:31 两联赛名整名英文未译，补 SS_COMP_CN */
  "Chinese Taiwan Football League Division 2": "中台乙", "Indian Championship I-League": "印度甲级联赛", /* v154：雷速巡检 11:31 两联赛名整名英文未译，补 SS_COMP_CN */
  "Aruba Division Di Honor": "阿鲁巴联", "El Salvador Women's Primera Division": "萨尔女联", "Mexico Liga MX Femenil": "墨女足甲", "Trinidad and Tobago Pro League": "特多甲", /* v151：雷速巡检 09:31 四联赛名整名英文未译，墨女足甲与 ESPN 侧归一防双卡 */
  "Liberian second Division": "利比里亚乙", /* v142 */
  "Azerbaijan Premier League": "阿塞超", "International Club Friendly": "球会友谊", "Vietnam National First Class League": "越南甲", /* v141：雷速巡检 19:31 三联赛名整名英文未译，补 SS_COMP_CN */
  "ALG U20": "阿尔U20", "Algeria Women's Cup": "阿尔及利亚女足杯", "Aus Champ": "澳锦标", "Bangladesh Premier League": "孟加拉超", "Indonesian Championship": "印尼甲", "Israel C League": "以丙", "Malaysia A1 Semi-Pro League": "马来A1半职业联赛", "Malaysian Super League": "马来超", "Myanmar League 1": "缅甸联", "University Athletic Association of the Philippines": "菲律宾大学体育协会", /* v140：雷速巡检 17:31 十联赛名整名英文未译，补 SS_COMP_CN */
  "Ethiopia HL W": "埃塞高女联", "Ethiopian Higher League": "埃塞高联", "Indian Bangalore Super Division": "印度班加罗尔超级联赛", /* v139：雷速巡检 15:32 三联赛名整名英文未译，补 SS_COMP_CN */
  "Copa Ecuador": "厄瓜多尔杯", "Suriname Major League": "苏里南超级联赛", "Costa Rica Primera Division": "哥斯达黎加甲级", /* v133：SportScore 哥斯甲联赛名未译，与 ESPN「哥斯达黎加甲级」联赛段不归一，致同场双卡 */ /* v132：苏里南联联赛名未译，补 SS_COMP_CN */ /* v131：雷速巡检 08:08 SportScore 厄瓜杯联赛名未译（v130 补 BSD_LG_CN 未覆盖此源路径），补 SS_COMP_CN */
  "Japanese Women's Empresss Cup": "日本皇后杯", "Japanese Women's Empress's Cup": "日本皇后杯", "Chinese Hong Kong First Division": "港甲", "Australia A-League": "澳超", "Japanese J1 League": "日职联", "Japanese J2 League": "日职乙", "Chongqing City Football League": "重庆城市联赛", "Ganzhou City Football League": "赣州城市联赛", "Sichuan City Football League": "四川城市联赛", "Chinese Taiwan Football League Division 2": "台湾乙级联赛", "Liga Portugal 2": "葡甲", "2. Bundesliga": "德乙",
  "Indonesian Super League": "印尼超", "Indonesian Liga 1": "印尼超", "Indo D4": "印尼丁级联赛",
  "Cambodia Cup": "柬埔寨杯", "Cambodian Premier League": "柬超",
  "Heritage Football Star League": "老甲A明星联赛",
  "Indonesian Women's Liga 1": "印尼女足联赛",
  "Chinese Workers' Football League": "中国职工足球联赛",
  "Myanmar Professional League": "缅甸联", "Japanese J3 League": "日职丙",
  "Japanese Emperor's Cup": "天皇杯",
  /* v82：补齐长尾联赛中文名（大风实测仍显示英文：欧青联/土U19联/土女乙/IND-G PL 等） */
  "UEFA Youth League": "欧青联", "Turkish U19 A2 League": "土U19联",
  "Turkish Women's Second Football League": "土女乙", "Turkish Women's Super League": "土女超",
  "IND-G PL": "印度古瓦哈提联赛", "IND DSD": "印度德里联赛",
  "Categoría Primera A": "哥伦比亚甲", "Peruvian Liga 2": "秘鲁乙",
  "International Friendly": "国际友谊赛", "Ukrainian First League": "乌甲",
  "CostaRica Women's Primera Division": "哥斯达黎加女甲",
  "Liga F": "西女足甲", /* v94：F31 西女甲三源联赛名统一（SportScore 侧 "Liga F"） */
  "Women Empowerment League": "日本WE联赛", "Mumbai Premier League": "孟买超级联赛",
  "China.University League Guangdong": "广东大学生联赛",
  "Chinese Taipei Intercity League": "中国台北城市联赛",
  "CAF U17 Championship": "非洲U17锦标赛", "BP C W": "巴西圣保罗女子杯", "Indian Super League": "印超", "Polish Cup": "波兰杯", "Tunisia: Ligue Professionnelle 1": "突尼斯甲级联赛", "AFC Champions League Two": "亚冠二级", "Azerbaijan First Division": "阿塞甲", "Syrian Premier League": "叙利亚甲" /* v113：补叙利亚甲（SportScore 侧英文联赛名未登记） */ /* v112：补阿塞甲（SportScore 侧英文联赛名未登记，与 SportStats 侧「阿塞甲」联赛段不归一，致同场双卡）；v91：补印超/波兰杯（F21）；v92：补突尼斯甲（F22）；v93：补亚冠二级（F24：SportScore 侧亚冠二级赛事名） */
};
let SS_CACHE = { t: 0, items: null };
/* v86：live 跨拉取并集合并——解决 widget feed 50 场窗口边界截断（18:08 巡检 79.3%）。
   官方文档（sportscore.com/developers）确认 matches 端点仅 sport/limit(1..50) 两参数，
   无状态过滤、无分页/偏移、无联赛过滤（offset/status/competition/country/ordering/date
   等参数 2026-12-09 逐一实测均被忽略）。窗口按开球时间升序取当日先 50 场，边界开球档
   （同刻多场）成员在源端快照间轮转：实测土女超 18:00 档共 4 场 live，单快照只含其中
   3 场（吉雷森/切克梅科伊分钟级互换），故任何单次拉取都凑不齐 live 全集。
   改法：live 场次跨拉取并集合并——新快照出现的 live 入集；被新快照明确报为非 live 的
   立即移除（状态以最新快照为准）；连续 12 分钟未再现、或开球后 200 分钟仍未再现的过期
   移除（防已完赛掉出窗口的场次永久挂 live）。非 live 场次不并集、仍以最新快照为准。
   请求量与 60 秒缓存、失败回退口径不变。 */
const SS_LIVE_UNION = new Map();
/* v111：时钟推进证据跨页面加载持久化——v110 的推进实证只存内存，新开页面首拉无历史，
   延迟开球场次（如阿塞甲）要等 2-3 轮刷新才上站（19:18 巡检复现：本站 6 张缺阿塞甲）。
   把每场见过的最大时钟存 localStorage；重开页面时当前时钟 > 存档时钟即证明期间确有推进，
   立即豁免。时钟冻结的已完赛场次 curMin==存档值，不豁免，守卫照常。存档 6 小时过期。 */
const SS_CLOCK_SEED = (() => { try { const o = JSON.parse(localStorage.getItem("ssClockSeedV1") || "{}"); const m = new Map(); Object.keys(o).forEach(k => { if (o[k] && Date.now() - o[k].t < 6 * 3600 * 1000) m.set(k, o[k]); }); return m; } catch (e) { return new Map(); } })();
function ssClockSeedSave() { try { const o = {}; SS_LIVE_UNION.forEach((e, k) => { if (e.min != null) o[k] = { min: e.min, t: Date.now() }; }); localStorage.setItem("ssClockSeedV1", JSON.stringify(o)); } catch (e) {} }
const ssMatchKey = m => (m.home_slug || ssNorm(m.home)) + "|" + (m.away_slug || ssNorm(m.away)) + "|" + String(m.time || "").slice(0, 10);
function ssMergeLive(fresh) {
  const now = Date.now();
  const freshKeys = new Set();
  (fresh || []).forEach(m => {
    if (!m || !m.home || !m.away) return;
    const k = ssMatchKey(m);
    freshKeys.add(k);
    /* v110：时钟推进实证——延迟开球场次（如阿塞甲名义 18:00、实际约 19:00 开球，19:08 时钟 8' 且逐分钟推进）
       会被 staleClockDone（流逝-时钟>60）与 liveWallDone 误杀；跨拉取时钟确有推进即证明真在踢，
       标 _clockAdv 豁免两道挂钟守卫。时钟卡住的已完赛场次永不推进，守卫照常生效。 */
    const e0 = SS_LIVE_UNION.get(k) || SS_CLOCK_SEED.get(k);
    const mm0 = String(m.live_minute || "").match(/\d+/);
    const curMin = m.live_minute === "HT" ? 45 : (mm0 ? Number(mm0[0]) : null);
    const adv = !!(e0 && ((e0.m && e0.adv) || (curMin != null && e0.min != null && curMin > e0.min)));
    if (adv) m._clockAdv = 1;
    if (m.status === "live" && (adv || !liveWallDone(m.time, ssCompCn(m)))) SS_LIVE_UNION.set(k, { m, seen: now, adv, min: curMin != null ? Math.max(curMin, e0 && e0.min != null ? e0.min : curMin) : (e0 ? e0.min : null) }); /* v93：F25/⑤ 挂钟已完赛的场次不再续命进并集（v110 时钟推进者除外） */
    else SS_LIVE_UNION.delete(k);
  });
  for (const [k, e] of SS_LIVE_UNION) {
    const ko = e.m.time ? new Date(e.m.time).getTime() : 0;
    if (now - e.seen > 12 * 60 * 1000 || (!e.adv && liveWallDone(e.m.time, ssCompCn(e.m)))) SS_LIVE_UNION.delete(k); /* v93：⑤ 200 分钟过期改通用挂钟完赛判定（v110 时钟推进者除外） */
  }
  ssClockSeedSave();
  const extra = [];
  SS_LIVE_UNION.forEach((e, k) => { if (!freshKeys.has(k)) extra.push(e.m); });
  return (fresh || []).concat(extra);
}
async function fetchSportScore() {
  if (SS_CACHE.items && Date.now() - SS_CACHE.t < 50 * 1000) return SS_CACHE.items; /* v111：缓存 50s<刷新周期 60s，保证每轮刷新都真拉取，时钟推进下一轮即可实证（原 60s 与刷新同周期，经常整轮吃缓存） */
  try {
    const r = await fetchT("https://sportscore.com/api/widget/matches/?sport=football&limit=50&src=football-predictor", {}, 9000);
    if (!r.ok) throw new Error("SS " + r.status);
    const j = await r.json();
    SS_CACHE = { t: Date.now(), items: ssMergeLive(Array.isArray(j.matches) ? j.matches : []) };
  } catch (e) { if (!SS_CACHE.items) SS_CACHE = { t: Date.now(), items: [] }; }
  return SS_CACHE.items;
}
const ssNorm = s => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const ssNormCn = s => (s || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, "").replace(/女足|男足|女子|男子|womens|women|female|femenina|femeni|femen|male/g, "");
/* v91：去重英文队名键——去重音、分词去俱乐部通用词（FC/SC/CF/Utd/United）；刻意保留 City：
   Manchester City 与 Manchester United 若同去 City 会同键，误杀同日同联赛的不同场次（复现脚本 D 断言）。
   修 F21 双卡：FC Goa vs Goa（FC 前缀）、Stal Rzeszów vs S. Rzeszów（重音）此前因原名键不一致漏合并。 */
/* v95：F31 去重键英文去通用后缀——此前只去 fc/sc/cf/utd/united，ŠK/MŠK/FK/NK 前缀变体（如 ŠK Slovan Bratislava vs Slovan Bratislava、MŠK Žilina vs Žilina、FK Bodø/Glimt vs Bodø/Glimt）英文键永不重叠；这些均为俱乐部法定形式前缀（与 FC/SC/CF 同类），非区分词，不引入 Real/Atlético 式串队。 */
const TEAM_KEY_DROP = new Set(["fc", "sc", "cf", "utd", "united", "sk", "msk", "fk", "nk", "cd", "sd", "rsc", "club", "deportivo", "ld", "ind", "independiente"]); /* v96：补 cd/sd（西甲/西乙 CD Castellón、SD Eibar 裸名变体致跨源去重键分裂，F31）与 rsc（RSC Anderlecht 致竞彩键失配，F30-003）；与 fc/sc/cf 同类俱乐部法定前缀，City 仍保留；v106：N68 补 club/deportivo/ld/ind/independiente（Club Leon U21≡Leon U21、Deportivo Saprissa≡Saprissa、LD Alajuelense≡Alajuelense、Ind. Medellín≡Medellín、Independiente Santa Fe≡Santa Fe） */
function teamKeyEn(s) {
  const toks = deacc(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(t => t && !TEAM_KEY_DROP.has(t));
  if (!toks.length) return deacc(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean).join(""); /* v106：N68 全是通用词时（如队名就叫 Independiente）不返空键，防空键误撞 */
  return toks.join("");
}
/* v93：去重键主客互换容忍（F24：安哥拉/波兰杯对同一场两源主客写反，有序键永不合并；同联赛同日同对球队即同一场，反向键不引入误合并——回归 guard 见 repro_f24_dup.cjs G；L5/L6 为单队兜底键，刻意不反向，避免同队同日两场误杀） */
const ssKeysOf = (h, a) => [teamKeyEn(h) + "|" + teamKeyEn(a), ssNormCn(tcn(h)) + "|" + ssNormCn(tcn(a)), teamKeyEn(a) + "|" + teamKeyEn(h), ssNormCn(tcn(a)) + "|" + ssNormCn(tcn(h))];
/* v85：跨源去重键升级（18:05 雷速巡检：同一场在长尾三层出双卡——Liga Nusantara 3 场
   SS 标「印尼丁级联赛」/SStats 标「印尼丙级」口径不一且队名写法各异（Pekanbaru FC vs
   Pekanbaru United、Persinab FC vs Persinab Nabire），Arema 一场 SS 对手作 Malut United、
   TSDB/SStats 作 Java United，旧双键只认源内原名/译名故全部失效）。改为分层键：
   统一中文联赛名 + 规范化双方队名 + 开赛日期（CST）——队名规范化含中文全名、中文去
   「联」尾、英文去通用后缀（FC/United/Utd/City 等）三种形态，外加「联赛+主队+日期」
   兜底键（主队取中文全名或英文首词）：同队同联赛同日只有一场比赛，对手名源间冲突、
   或主队名一源带城市尾缀一源不带时，靠兜底键合并。
   联赛键再剥「联赛」尾缀与性别词，使「印尼女足联赛」与「印尼女足」同键。 */
const LITE_TOK_DROP = new Set(["fc", "sc", "cf", "utd", "city", "club", "deportivo", "ld", "ind", "independiente"]); /* v106：N68 与 TEAM_KEY_DROP 同口径扩 club/deportivo/ld/ind/independiente，L3/L6 分层键同步收敛 */
function liteTeamEn(s) {
  const toks = deacc(s || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").split(" ").filter(t => t && !LITE_TOK_DROP.has(t) && t !== "united");
  const GENERIC_FIRST = new Set(["al", "el", "la", "le", "de", "ac", "as", "sk", "fk", "nk", "cd", "sd", "rsc", "ms", "h", "stade", "us", "kas", "kaa"]); /* v148：Stade Laval/US Boulogne/KAS Eupen/KAA Gent 首词为通用前缀，L6 键取实词 */ /* v144：L6 首词键跳过通用前缀——沙特甲两场均为 Al X vs Al Y，首词同为 al 致 L6 键全撞、第二场被去重误杀（21:32 雷速巡检乌拉场源覆盖未进列表） */
  const first = toks.find(t => !GENERIC_FIRST.has(t)) || toks[0] || "";
  return { full: toks.join(""), first };
}
function liteTeamCn(s) {
  const cn = ssNormCn(tcn(s || ""));
  return { full: cn, bare: cn.replace(/联$/, "") };
}
/* v91：联赛名归一别名——同联赛在不同源写法不一（印超/印度超），分层键联赛段须先归一，
   否则同场永不合并（F21）；未登记的 "Country: League" 长名先由各源映射表翻成中文（见 SSTATS_LGNAME_CN）。 */
const LG_KEY_ALIAS = { "印度超": "印超", "印尼丙级": "印尼丁级联赛", "印尼丙级联赛": "印尼丁级联赛", "柬超": "柬埔寨超" };
function liteLgKey(lgCn) {
  const k = ssNormCn(lgCn || "").replace(/(联赛|杯赛)$/, "");
  return LG_KEY_ALIAS[k] || k;
}
/* v93：联赛中文名统一口径（F24d：同一联赛在不同源/板块叫法不一——欧罗巴/欧联、英全国联赛/英议联、柬超/柬埔寨超、印度超/印超、印尼女足联赛/印尼女足、印尼丙级/印尼丁级联赛；以站内 LG 字典与 lcn 的叫法为准，各源标签函数返回前统一过一遍，显示与去重键同步收敛） */
const LG_CN_CANON = { "Japanese Football League": "日足联", "J.League U-21": "日联U21", "Japan: JFL": "日足联", "India: I-League 3 - Promotion Group": "印度甲级联赛", "Chinese Taiwan Football League Division 2": "中台乙", "Indian Championship I-League": "印度甲级联赛", "Aruba Division Di Honor": "阿鲁巴联", "El Salvador Women's Primera Division": "萨尔女联", "Mexico Liga MX Femenil": "墨女足甲", "Trinidad and Tobago Pro League": "特多甲", "ALG U20": "阿尔U20", "Algeria Women's Cup": "阿尔及利亚女足杯", "Aus Champ": "澳锦标", "Bangladesh Premier League": "孟加拉超", "Indonesian Championship": "印尼甲", "Israel C League": "以丙", "Malaysia A1 Semi-Pro League": "马来A1半职业联赛", "Malaysian Super League": "马来超", "Myanmar League 1": "缅甸联", "University Athletic Association of the Philippines": "菲律宾大学体育协会", "Ethiopia HL W": "埃塞高女联", "Ethiopian Higher League": "埃塞高联", "Indian Bangalore Super Division": "印度班加罗尔超级联赛", "欧罗巴": "欧联", "欧罗巴联赛": "欧联", "欧联杯": "欧联", "英全国联赛": "英议联", "英格兰全国联赛": "英议联", "柬超": "柬埔寨超", "印度超": "印超", "印尼女足联赛": "印尼女足", "印尼丙级": "印尼丁级联赛", "印尼丙级联赛": "印尼丁级联赛", "Liga F": "西女足甲", "Spain: Liga F Women": "西女足甲", "Spain: Liga F": "西女足甲", "西女甲": "西女足甲", "Copa Ecuador": "厄瓜多尔杯", "Suriname Major League": "苏里南超级联赛", "Costa Rica Primera Division": "哥斯达黎加甲级", "Azerbaijan Premier League": "阿塞超", "International Club Friendly": "球会友谊", "Vietnam National First Class League": "越南甲", "Liberian second Division": "利比里亚乙", "Albania: Kategoria E Parë": "阿尔巴甲", "Ethiopia: Premier League": "埃塞超", "Israel: Leumit League": "以甲", "Israel: Ligat Ha'Al": "以超", "Jordan: Premier League": "约旦超", "Kosovo: Superliga": "科索沃超", "North Macedonia: 1. Mfl": "北马其甲", "Saudi Arabia: Division 1": "沙特甲", "Turkey: U19 League": "土U19联", "United Arab Emirates: Division 1": "阿联酋甲", "土耳其1.": "土甲", "罗马尼亚超级联赛": "罗甲", "摩洛哥甲级联赛": "摩洛超", "葡萄牙联赛 3": "葡丙", "荷兰女足杯": "荷女杯" } /* v148：同联赛异名归一 */; /* v141/v142/v143；v146 土耳其1. 残缺名归一 */
function lgCnCanon(name) { const n = String(name || "").trim(); return LG_CN_CANON[n] || n; }
function liteKeysOf(lgCn, home, away, time) {
  const day = time ? cstDay(time) : "";
  const lg = liteLgKey(lgCn);
  if (!lg || !day) return [];
  const eh = liteTeamEn(home), ea = liteTeamEn(away);
  const ch = liteTeamCn(home), ca = liteTeamCn(away);
  const out = [];
  if (ch.full && ca.full) { out.push("L1|" + lg + "|" + ch.full + "|" + ca.full + "|" + day); out.push("L1r|" + lg + "|" + ca.full + "|" + ch.full + "|" + day); } /* v93：主客互换容忍（F24） */
  if (ch.bare && ca.bare) { out.push("L2|" + lg + "|" + ch.bare + "|" + ca.bare + "|" + day); out.push("L2r|" + lg + "|" + ca.bare + "|" + ch.bare + "|" + day); } /* v93：主客互换容忍（F24） */
  if (eh.full && ea.full) { out.push("L3|" + lg + "|" + eh.full + "|" + ea.full + "|" + day); out.push("L3r|" + lg + "|" + ea.full + "|" + eh.full + "|" + day); } /* v93：主客互换容忍（F24） */
  if (ch.full) out.push("L5|" + lg + "|" + ch.full + "|" + day);
  if (eh.first && ea.first) { out.push("L6|" + lg + "|" + eh.first + "|" + ea.first + "|" + day); out.push("L6r|" + lg + "|" + ea.first + "|" + eh.first + "|" + day); } /* v107：L6 改主客双首词（此前只含主队首词，同联赛广东/广州开头两队首词相同致误杀，13:49 雷速对照 60%） */
  return out;
}
/* 外部源（ESPN/BSD/AF）场次向去重集播种时同时播旧双键与新分层键 */
function liteSeedKeys(seenKeys, lgCn, home, away, time) {
  ssKeysOf(home, away).forEach(k => seenKeys.add(k));
  liteKeysOf(lgCn, home, away, time).forEach(k => seenKeys.add(k));
}
/* 三层各自的全量键（旧双键 + 新分层键），供 Pick 内部判重与跨层播种共用 */
const ssAllKeys = m => ssKeysOf(m.home, m.away).concat(liteKeysOf(ssCompCn(m), m.home, m.away, m.time));
const tsdbAllKeys = m => ssKeysOf(m.home, m.away).concat(liteKeysOf(TSDB_LG_CN[m.leagueId] || m.league || "", m.home, m.away, m.time));
const sstatsAllKeys = m => ssKeysOf(m.home, m.away).concat(liteKeysOf(sstatsLgCn(m), m.home, m.away, m.time));
function ssCompCn(m) { const k = String(m.competition || "").replace(/[’‘]/g, "'"); return lgCnCanon(SS_COMP_CN[k] || m.competition || ""); }
function ssRow(m) {
  const wallDone = !m._clockAdv && liveWallDone(m.time, ssCompCn(m)); /* v93：F25/⑤ 行级兜底：挂钟已完赛按完赛渲染，与列表口径一致（v110 时钟推进者除外） */
  const stType = (m.status === "live" && !wallDone) ? "live" : ((m.status === "finished" || wallDone) ? "done" : "sched");
  const isLive = stType === "live", isDone = stType === "done";
  const minTxt = String(m.live_minute || "");
  const mmNum = minTxt.match(/\d+/);
  const minNum = mmNum ? Number(mmNum[0]) : (minTxt === "HT" ? 45 : null);
  const pinS = (typeof jcPinFor === "function") ? jcPinFor(m.home || "", m.away || "", m.time ? new Date(m.time).getTime() : 0) : null; /* v107：N65/N69/N90 长尾行亦钉竞彩（此前无钉，联赛/时间随源漂移） */
  const minNumG = monoMin("ss:" + ssNormCn(tcn(m.home || "")) + "|" + ssNormCn(tcn(m.away || "")), minNum); /* v107：N92 分钟数单调守卫 */
  const koPast = pinS ? Date.now() - pinS.koMs > 30 * 60 * 1000 : (m.time ? Date.now() - new Date(m.time).getTime() > 30 * 60 * 1000 : false);
  const stTxt = isLive ? (minTxt === "HT" ? "中场" : (minNumG != null ? minNumG + "'" : (m.status_text || "进行中"))) : (isDone ? "完" : (koPast ? "待定" : "未"));
  const hs = m.home_score !== "" && m.home_score != null ? Number(m.home_score) : null;
  const as = m.away_score !== "" && m.away_score != null ? Number(m.away_score) : null;
  const fkey = "ss:" + (m.home_slug || ssNorm(m.home)) + "|" + (m.away_slug || ssNorm(m.away)) + "|" + String(m.time || "").slice(0, 10);
  const pkS = (typeof favPairKey === "function") ? favPairKey(tcn(m.home || ""), tcn(m.away || ""), pinS ? pinS.koMs : (m.time ? new Date(m.time).getTime() : 0)) : ""; /* v107：N93 对键取钉定的开球毫秒 */
  const isFav = (typeof favHas === "function") ? favHas(fkey, pkS) : FAV_MATCHES.has(fkey);
  const scHtml = (isLive || isDone) ? `<div class="ls-sc ${isLive ? "live" : ""}">${hs ?? 0}-${as ?? 0}</div>` : `<div class="ls-sc vs">VS</div>`;
  const lpHtml = isLive ? liveProbBar(minNumG != null ? minNumG : 45, hs, as, 0, 0) : "";
  const cdS = stType === "sched" && !koPast ? fmtCountdown(pinS ? pinS.koISO : m.time) : "";
  const tagsHtml = jcTagsHtml(m.home || "", m.away || "") + (isLive ? xcheckMarkHtml(m.home || "", m.away || "") : ""); /* v152：双源校验标记 */
  const koIsoS = pinS ? pinS.koISO : m.time;
  const koMsS = koIsoS ? new Date(koIsoS).getTime() : 0;
  return `<div class="ls-card" data-st="${stType}" data-ko="${koMsS || 0}" data-fkey="${esc(fkey)}" data-pk="${esc(pkS)}" data-hot="${pinS ? jcLeagueHot(pinS.league) : jcLeagueHot(ssCompCn(m))}" data-th="${esc(tcn(m.home || ""))}" data-ta="${esc(tcn(m.away || ""))}" onclick="openLiteMatch('ss','${esc(fkey)}')">
    <div class="ls-top">
      <div class="l"><span class="lg">${esc(pinS ? lgCnCanon(pinS.league) : ssCompCn(m))}</span><span class="ko">${esc(fmtKickoff(koIsoS, stType !== "live"))}</span></div>
      <div class="st ${isLive ? "live" : ""}">${esc(stTxt)}</div>
      <div class="r"><span class="ls-tag">详情</span></div>
    </div>
    <div class="ls-mid">
      <button class="ls-star ${isFav ? "on" : ""}" onclick="event.stopPropagation();toggleFav('${esc(fkey)}',this,'${esc(pkS)}')" title="关注">${isFav ? "★" : "☆"}</button>
      <div class="ls-tm h">${m.home_logo ? `<img class="tlogo" src="${esc(m.home_logo)}" alt="" loading="lazy" onerror="this.style.display='none'">` : crestImg(m.home || "")}<span class="tname">${esc(tcn(m.home || ""))}</span></div>
      ${scHtml}
      <div class="ls-tm a">${m.away_logo ? `<img class="tlogo" src="${esc(m.away_logo)}" alt="" loading="lazy" onerror="this.style.display='none'">` : crestImg(m.away || "")}<span class="tname">${esc(tcn(m.away || ""))}</span></div>
      <div></div>
    </div>
    <div class="ls-bot">${cdS ? `<span>${esc(cdS)}</span>` : ""}${tagsHtml}</div>
    ${lpHtml}
  </div>`;
}
function ssGroupsHtml(list) {
  const groups = new Map();
  list.forEach(m => { const k = ssCompCn(m); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); });
  return [...groups.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), "zh")).map(([cn, ms]) => {
    const rows = ms.slice().sort((x, y) => new Date(x.time || 0) - new Date(y.time || 0)).map(ssRow).join("");
    const logo = ms[0] && ms[0].competition_logo ? `<img src="${esc(ms[0].competition_logo)}" alt="" onerror="this.style.display='none'">` : "";
    return `<div class="lghead">${logo}${esc(cn)}<span class="n">共 ${ms.length} 场</span></div>` + rows;
  }).join("");
}
/* 从 SportScore feed 中按状态挑出未被既有源覆盖的场次（双键去重：英文原名 + 中文译名） */
function ssPick(all, status, seenKeys) {
  const out = [];
  (all || []).forEach(m => {
    if (!m || m.status !== status || !m.home || !m.away) return;
    if (isPlaceholderTeam(m.home) || isPlaceholderTeam(m.away)) return; /* v107：源内占位队名不上屏 */
    if (status === "live" && !m._clockAdv && liveWallDone(m.time, ssCompCn(m))) return; /* v93：⑤ 挂钟已完赛不再入选进行中（v110 时钟推进实证的延迟开球场除外） */
    if (status === "live" && !m._clockAdv && staleClockDone(m.time, m.live_minute)) return; /* v94：F31 时钟停滞不再入选进行中（v110 同上） */
    const ks = ssAllKeys(m);
    if (ks.some(k => seenKeys.has(k))) return;
    ks.forEach(k => seenKeys.add(k));
    out.push(m);
  });
  return out;
}
/* v80：TheSportsDB 长尾联赛补充（sync_tsdb.py 落库 tsdb_cache.json；与 SportScore 双源互备——
   TSDB 带结构化联赛/轮次/队徽且含历史赛果，SportScore 未覆盖到的场次由此兜底，双键去重） */
const TSDB_LG_CN = { "4790": "印尼超", "5976": "印尼甲", "5977": "印尼联赛杯", "4793": "柬埔寨超", "5859": "柬埔寨杯", "4743": "泰超", "4744": "泰甲", "4803": "越南甲", "5214": "越南乙", "4792": "马来超", "5191": "马来西亚杯" };
let TSDB_LIVE = null, TSDB_LIVE_AT = 0;
async function fetchTsdb() {
  if (TSDB_LIVE && Date.now() - TSDB_LIVE_AT < 4 * 60 * 1000) return TSDB_LIVE; /* v145：此前永久记忆化，长开页面永不更新、旧场次挂钟过滤后长尾覆盖衰减至零（23:31 雷速巡检本站仅剩 BSD 2 张）；改 4 分钟 TTL 与 5 分钟缓存桶对齐，拉取失败保留上一份 */
  try { const v = await _loadCacheJson("tsdb_cache.json", j => !!(j && Array.isArray(j.matches)), x => x); if (v) { TSDB_LIVE = v; TSDB_LIVE_AT = Date.now(); } } catch (e) {}
  return TSDB_LIVE;
}
function tsdbRow(m) {
  const wallDone = liveWallDone(m.time, lgCnCanon(TSDB_LG_CN[m.leagueId] || m.league || "")); /* v93：F25/⑤ 行级兜底：挂钟已完赛按完赛渲染 */
  const stType = (m.status === "live" && !wallDone) ? "live" : ((m.status === "finished" || wallDone) ? "done" : "sched");
  const isLive = stType === "live", isDone = stType === "done";
  const prog = String(m.progress || "");
  const minNum = /^\d+$/.test(prog) ? Number(prog) : (m.statusTxt === "HT" ? 45 : null);
  const pinT = (typeof jcPinFor === "function") ? jcPinFor(m.home || "", m.away || "", m.time ? new Date(m.time).getTime() : 0) : null; /* v107：N65/N69/N90 长尾行亦钉竞彩（此前无钉，联赛/时间随源漂移） */
  const minNumT = monoMin("tsdb:" + ssNormCn(tcn(m.home || "")) + "|" + ssNormCn(tcn(m.away || "")), minNum); /* v107：N92 分钟数单调守卫 */
  const koPast = pinT ? Date.now() - pinT.koMs > 30 * 60 * 1000 : (m.time ? Date.now() - new Date(m.time).getTime() > 30 * 60 * 1000 : false);
  const stTxt = isLive ? (m.statusTxt === "HT" ? "中场" : (minNumT != null ? minNumT + "'" : "进行中")) : (isDone ? "完" : (koPast ? "待定" : "未"));
  const hs = m.hs != null ? Number(m.hs) : null, as = m.as != null ? Number(m.as) : null;
  const fkey = "tsdb:" + (m.id || (ssNorm(m.home) + "|" + ssNorm(m.away)));
  const pkT = (typeof favPairKey === "function") ? favPairKey(tcn(m.home || ""), tcn(m.away || ""), pinT ? pinT.koMs : (m.time ? new Date(m.time).getTime() : 0)) : ""; /* v107：N93 对键取钉定的开球毫秒 */
  const isFav = (typeof favHas === "function") ? favHas(fkey, pkT) : FAV_MATCHES.has(fkey);
  const scHtml = (isLive || isDone) ? `<div class="ls-sc ${isLive ? "live" : ""}">${hs ?? 0}-${as ?? 0}</div>` : `<div class="ls-sc vs">VS</div>`;
  const lpHtml = isLive ? liveProbBar(minNumT != null ? minNumT : 45, hs, as, 0, 0) : "";
  const cdS = stType === "sched" && !koPast ? fmtCountdown(pinT ? pinT.koISO : m.time) : "";
  const tagsHtml = jcTagsHtml(m.home || "", m.away || "") + (isLive ? xcheckMarkHtml(m.home || "", m.away || "") : ""); /* v152：双源校验标记 */
  const koIsoT = pinT ? pinT.koISO : m.time;
  const koMsT = koIsoT ? new Date(koIsoT).getTime() : 0;
  return `<div class="ls-card" data-st="${stType}" data-ko="${koMsT || 0}" data-fkey="${esc(fkey)}" data-pk="${esc(pkT)}" data-hot="${pinT ? jcLeagueHot(pinT.league) : jcLeagueHot(lgCnCanon(TSDB_LG_CN[m.leagueId] || m.league || ""))}" data-th="${esc(tcn(m.home || ""))}" data-ta="${esc(tcn(m.away || ""))}" onclick="openLiteMatch('tsdb','${esc(fkey)}')">
    <div class="ls-top">
      <div class="l"><span class="lg">${esc(pinT ? lgCnCanon(pinT.league) : lgCnCanon(TSDB_LG_CN[m.leagueId] || m.league || ""))}</span><span class="ko">${esc(fmtKickoff(koIsoT, stType !== "live"))}</span></div>
      <div class="st ${isLive ? "live" : ""}">${esc(stTxt)}</div>
      <div class="r"><span class="ls-tag">详情</span></div>
    </div>
    <div class="ls-mid">
      <button class="ls-star ${isFav ? "on" : ""}" onclick="event.stopPropagation();toggleFav('${esc(fkey)}',this,'${esc(pkT)}')" title="关注">${isFav ? "★" : "☆"}</button>
      <div class="ls-tm h">${m.homeBadge ? `<img class="tlogo" src="${esc(m.homeBadge)}" alt="" loading="lazy" onerror="this.style.display='none'">` : crestImg(m.home || "")}<span class="tname">${esc(tcn(m.home || ""))}</span></div>
      ${scHtml}
      <div class="ls-tm a">${m.awayBadge ? `<img class="tlogo" src="${esc(m.awayBadge)}" alt="" loading="lazy" onerror="this.style.display='none'">` : crestImg(m.away || "")}<span class="tname">${esc(tcn(m.away || ""))}</span></div>
      <div></div>
    </div>
    <div class="ls-bot">${cdS ? `<span>${esc(cdS)}</span>` : ""}${tagsHtml}</div>
    ${lpHtml}
  </div>`;
}
function tsdbGroupsHtml(list) {
  const groups = new Map();
  list.forEach(m => { const k = lgCnCanon(TSDB_LG_CN[m.leagueId] || m.league || ""); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); });
  return [...groups.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), "zh")).map(([cn, ms]) => {
    const rows = ms.slice().sort((x, y) => new Date(x.time || 0) - new Date(y.time || 0)).map(tsdbRow).join("");
    const logo = ms[0] && ms[0].leagueBadge ? `<img src="${esc(ms[0].leagueBadge)}" alt="" onerror="this.style.display='none'">` : "";
    return `<div class="lghead">${logo}${esc(cn)}<span class="n">共 ${ms.length} 场</span></div>` + rows;
  }).join("");
}
function tsdbPick(cache, status, seenKeys) {
  const out = [];
  ((cache && cache.matches) || []).forEach(m => {
    if (!m || m.status !== status || !m.home || !m.away) return;
    if (isPlaceholderTeam(m.home) || isPlaceholderTeam(m.away)) return; /* v107：源内占位队名不上屏 */
    if (status === "live" && liveWallDone(m.time, lgCnCanon(TSDB_LG_CN[m.leagueId] || m.league || ""))) return; /* v93：⑤ 挂钟已完赛不再入选进行中 */
    if (status === "live" && staleClockDone(m.time, m.progress)) return; /* v94：F31 时钟停滞不再入选进行中 */
    const ks = tsdbAllKeys(m);
    if (ks.some(k => seenKeys.has(k))) return;
    ks.forEach(k => seenKeys.add(k));
    out.push(m);
  });
  return out;
}
/* v81：SportStatsAPI 长尾联赛再补充（sync_sportstats.py 落库 sportstats_cache.json；
   官方目录 2262 个赛事，直播端点实测覆盖印尼超/印尼丁级联赛/缅甸联/日职丙/欧青联/天皇杯，
   为 SportScore、TheSportsDB 之后的第三层兜底，双键去重） */
const SSTATS_LG_CN = { "l3z": "印尼超", "lkg": "印尼甲", "ls60": "印尼乙级", "lk0u": "印尼联赛杯", "lle": "印尼总统杯", "l1jb": "印尼丁级联赛", "l1jc": "印尼女足", "li4": "柬埔寨超", "lee": "柬埔寨杯", "lg8": "柬埔寨超级杯", "lkz": "缅甸联", "ljvx": "缅甸M联赛", "ll4": "日职丙", "l1a1": "日本足球联赛", "lkba": "日本足球联赛", "l89": "天皇杯", "lkd": "印度超", "l3y": "印度甲", "l7r": "越南联", "l7q": "越南甲", "l74": "泰超", "ll5": "泰甲", "l4w": "马来超", "ll0": "马来西亚杯", "l6h": "新加坡超", "llp": "菲律宾超", "lag": "老挝超", "ljh": "欧青联", "l14": "阿塞甲", "l27": "中台联", "l7n": "乌兹超", "ljw8": "印度甲", "l1eo": "摩女超", "l4m": "韩K联", "l7d": "乌甲", "l3s": "香港超" }; /* v173：l3s=Hong Kong Premier League */
/* v82：直播端点会带回未预登记的 leagueId，届时以 league 长名兜底中文化，避免回退英文 */
const SSTATS_LGNAME_CN = { "Hong Kong: Premier League": "香港超", /* v173：雷速巡检15:36 SportStats 香港超长名未登记，联赛段与 SportScore 侧香港超不归一致大埔vs理文双卡 */ "Japan: JFL": "日足联", "Japan: J2 League": "日职乙", "Japan: J1 League": "日职联", "India: I-League 3 - Promotion Group": "印度甲级联赛", "Indonesia: Super League": "印尼超", "Indonesia: Liga Nusantara": "印尼丁级联赛", "Japan: Emperors Cup": "天皇杯", "Japan: J3 League": "日职丙", "Myanmar: M League": "缅甸联", "Europe: Uefa Youth League - Winners Play Offs": "欧青联", "Cambodia: Premier League": "柬埔寨超", "Cambodia: Hun Sen Cup": "柬埔寨杯", "Azerbaijan: I Liqa": "阿塞甲", "Taiwan: Premier League": "中台联", "Uzbekistan: Super League - Relegation - Play Offs": "乌兹超", "India: Ifl": "印度甲", "Moldova: Liga Națională Women": "摩女超", "South Korea: K League 1 - Relegation": "韩K联", "Poland: Polish Cup": "波兰杯", "India: Isl": "印度超", "Ukraine: Persha Liga": "乌甲", "Tunisia: Ligue Professionnelle 1": "突尼斯甲级联赛", "Asia: Afc Champions League 2": "亚冠二级", "Angola: Girabola": "安哥拉甲", "Nigeria: Npfl": "尼日利亚超级联赛", "Spain: Liga F Women": "西女足甲", "Spain: Liga F": "西女足甲", "Syria: Premier League": "叙利亚甲", "Asia: Asean Club Championship": "东盟锦标", "Lebanon: Premier League": "黎巴嫩联", "Serbia: Mozzart Bet Super Liga": "塞尔超", "Serbia: Mozzart Bet Prva Liga": "塞尔甲", "Kenya: Super League": "肯尼亚超级联赛", "Iraq: Stars League": "伊拉联", "Egypt: Division 2 A": "埃及乙", "Montenegro: Prva Crnogorska Liga": "黑山甲", "Uganda: Premier League": "乌干超", "Qatar: Qsl 2": "卡塔乙", "Uzbekistan: Uzbekistan Cup": "乌兹杯", "World: World Cup U17 - Play Offs": "U17世界杯", "Saudi Arabia: Saudi Professional League": "沙特联", "Turkey: 1. Lig": "土甲", "Israel: Liga Alef North": "以乙", "Israel: Liga Alef South": "以乙", "Mauritania: Ligue 1": "毛里甲", "Poland: Division 2": "波兰丙", "Egypt: Premier League": "埃及超", "Algeria: Ligue 1": "阿尔甲", "Europe: Europa League - League Phase": "欧联", "Europe: Conference League - League Phase": "欧协联", "Malta: Women's League": "马耳女甲", "Chile: Copa Chile - Play Offs": "智利杯", "Guatemala: Liga Nacional - Apertura - Play Offs": "危地马拉甲级", "France: Ligue 3": "法丙", "England: League One": "英甲", "Honduras: Liga Nacional - Apertura - Play Offs": "洪都拉斯甲级", "Costa Rica: Primera Division - Apertura - Play Offs": "哥斯达黎加甲级", "Mexico: Liga Mx - Apertura - Play Offs": "墨超", "Azerbaijan: Premier League": "阿塞超", "Vietnam: V.League 1": "越南联", "Vietnam: V.League 2": "越南甲", "World: Club Friendly": "球会友谊", "Kenya: Premier League": "肯尼超", "Tanzania: Ligi Kuu Bara": "坦桑超", "Italy: Primavera 1 U20": "意青联甲", "Australia: A-League": "澳超", "Albania: Kategoria E Parë": "阿尔巴甲", "Ethiopia: Premier League": "埃塞超", "Israel: Leumit League": "以甲", "Israel: Ligat Ha'Al": "以超", "Jordan: Premier League": "约旦超", "Kosovo: Superliga": "科索沃超", "North Macedonia: 1. Mfl": "北马其甲", "Saudi Arabia: Division 1": "沙特甲", "Turkey: U19 League": "土U19联", "United Arab Emirates: Division 1": "阿联酋甲", "Malaysia: Liga A1 Semi-Pro": "马来A1半职业联赛", "Oman: Professional League": "阿曼联", "Bulgaria: Bulgarian Cup": "保杯", "Algeria: Ligue 2": "阿尔乙", "Cameroon: Elite One": "喀麦隆甲", "Bahrain: Premier League": "巴林超", "Romania: Liga 2": "罗乙", "Burkina Faso: Premier League": "布法联", "Mali: Premiere Division": "马里甲", "Cyprus: Division 2": "塞浦乙", "Germany: Regionalliga Nordost": "德地区东北", "Malta: Premier League - First Stage - Play Out": "马耳甲", "Poland: Ekstraklasa": "波兰甲", "Poland: Division 1": "波兰乙", "Turkey: Super Lig": "土超", "Germany: 2. Bundesliga": "德乙", "Germany: Bundesliga Women": "德女甲", "South Africa: Motsepe Foundation Championship": "南非甲", "Austria: 2. Liga": "奥乙", "Austria: Bundesliga": "奥甲", "Belgium: Challenger Pro League": "比乙", "Belgium: Super League Women": "比女超", "Cameroon: Super Cup": "喀麦隆超级杯", "England: Premier League 2 U21": "英U21联", "England: Premier League Cup": "英U21杯", "England: Premier League U18": "英U18联", "England: Wsl": "英女足超", "France: National 1 - Group A": "法全联", "France: National 1 - Group B": "法全联", "France: National 1 - Group C": "法全联", "France: Ligue 2": "法乙", "Germany: 3. Liga": "德丙", "Germany: Regionalliga North": "德地区北", "Germany: Regionalliga West": "德地区西", "Germany: Bundesliga": "德甲", "Morocco: Botola Pro": "摩洛超", "Netherlands: Eerste Divisie": "荷乙", "Portugal: Liga 3": "葡丙", "Romania: Superliga": "罗甲", "Scotland: Championship": "苏冠", "Spain: Primera Rfef - Group 2": "西协甲", "Spain: LaLiga2": "西乙", "Switzerland: Challenge League": "瑞士挑", "Trinidad And Tobago: Tt Premier League": "特多甲", "Northern Ireland: Nifl Premiership": "北爱超", "Wales: Faw Welsh Cup": "威尔士杯", "England: Npl Premier Division": "英北超", "England: Northern Premier League - East Division": "英北甲东区", "England: Northern Premier League - West Division": "英北甲西区", "England: Isthmian League - North Division": "英伊斯米安北区", "San Marino: Campionato Sammarinese": "圣马甲", "Ecuador: Liga Pro - Relegation Group": "厄瓜多尔甲级", "Belgium: Jupiler Pro League": "比甲" } /* v149：雷速巡检 05:31 SportStats 长名补登记，联赛段与 BSD/ESPN 侧归一防双卡 */ /* v148：雷速巡检 03:31 SportStats 长名补登记，联赛段与 BSD/ESPN 侧归一防双卡 */ /* v146：雷速巡检 01:31 SportStats 长名补登记 */ /* v145：雷速巡检 23:31 SportStats 长名补登记 */ /* v143：雷速巡检 21:32 SportStats 长名未登记补齐 */ /* v141：SportStats 长名补登记，联赛段与 SportScore 侧归一防双卡 */ /* v136：雷速巡检 11:38 洪都甲 SportStats 长名未登记致联赛名英文显示（ESPN 卡下线后仅剩 SportStats 卡）；同批缓存哥斯甲/墨超长名一并登记，联赛段与 ESPN 侧归一防双卡 */ /* v127：补英甲 SportStats 长名中文映射 */ /* v126：补法丙 SportStats 长名中文映射（BSD 卡下线后仅剩 SportStats 卡，联赛名英文显示） */ /* v125：补智利杯/危地马拉甲级 SportStats 长名中文映射（联赛段与 ESPN 侧归一，防同场双卡） */ /* v123：补马耳女甲 SportStats 长名中文映射 */ /* v120：补欧联/欧协联 SportStats 长名中文映射（03:37 复测 4 卡英文分组与中文分组并存）；v119：补埃及超/阿尔甲中文名（SportStats 长名未登记，03:34 雷速巡检站内英文显示）；v117：补以乙/毛里甲/波兰丙中文名（SportStats 长名未登记，站内联赛名英文显示） */; /* v116：补埃及乙/黑山甲/乌干超/卡塔乙/乌兹杯/U17世界杯/沙特联/土甲中文名（21:08 雷速对照新增缺口联赛，SportStats 长名未登记） */ /* v114：补东盟锦标/黎巴嫩联/塞尔超/塞尔甲/肯尼亚超级联赛/伊拉联中文名（20:08 雷速对照新增缺口联赛，SportStats 长名未登记） */ /* v113：补叙利亚甲（SportStats 长名未登记，与 SportScore 侧联赛段不归一，致同场双卡） */ /* v94：补西女足甲（F31：SStats 长名未登记，联赛段永不归一） */ /* v93：补亚冠二级/安哥拉甲/尼日利亚超级联赛（F24：SStats 长名未登记，分层键联赛段永不归一） */ /* v92：补突尼斯甲（F22：SStats 长名未登记，分层键联赛段永不归一） */ /* v91：补波兰杯/印度超/乌甲长名（F21：SStats 长名未登记时回退英文原名，联赛段永不归一） */
function sstatsLgCn(m) { return lgCnCanon(SSTATS_LG_CN[m.leagueId] || SSTATS_LGNAME_CN[m.league] || m.league || ""); }
let SSTATS_LIVE = null, SSTATS_LIVE_AT = 0;
async function fetchSstats() {
  if (SSTATS_LIVE && Date.now() - SSTATS_LIVE_AT < 4 * 60 * 1000) return SSTATS_LIVE; /* v145：同 fetchTsdb，永久记忆化改 4 分钟 TTL（23:31 雷速巡检：缓存 23:31 已同步 21 场 live，页面仍只剩 BSD 2 张）；拉取失败保留上一份不清空 */
  try { const v = await _loadCacheJson("sportstats_cache.json", j => !!(j && Array.isArray(j.matches)), x => x); if (v) { SSTATS_LIVE = v; SSTATS_LIVE_AT = Date.now(); } } catch (e) {}
  return SSTATS_LIVE;
}
function sstatsWallDone(m) { /* v172：雷速巡检 15:31 韩K联升降级附加赛加时（statusTxt=ET、开球后153分钟）被 liveWallDone 非杯赛130分钟阈值误杀——联赛长名 Relegation 与映射名韩K联均不含附加赛字样；源明确报 ET/PEN 时放宽至200分钟，仍防完赛滞留 */
  if (/^(ET|PEN)$/i.test(String(m.statusTxt || ""))) { const ko = new Date(m.time || 0).getTime(); return !!ko && (Date.now() - ko) / 60000 > 200; }
  return liveWallDone(m.time, sstatsLgCn(m));
}
function sstatsRow(m) {
  const wallDone = sstatsWallDone(m); /* v93：F25/⑤ 行级兜底：挂钟已完赛按完赛渲染 */
  const stType = (m.status === "live" && !wallDone) ? "live" : ((m.status === "finished" || wallDone) ? "done" : "sched");
  const isLive = stType === "live", isDone = stType === "done";
  const prog = String(m.progress || "");
  const minNum = /^\d+$/.test(prog) ? Number(prog) : (m.statusTxt === "HT" ? 45 : null);
  const pinA = (typeof jcPinFor === "function") ? jcPinFor(m.home || "", m.away || "", m.time ? new Date(m.time).getTime() : 0) : null; /* v107：N65/N69/N90 长尾行亦钉竞彩（此前无钉，联赛/时间随源漂移） */
  const minNumA = monoMin("ssapi:" + ssNormCn(tcn(m.home || "")) + "|" + ssNormCn(tcn(m.away || "")), minNum); /* v107：N92 分钟数单调守卫 */
  const koPast = pinA ? Date.now() - pinA.koMs > 30 * 60 * 1000 : (m.time ? Date.now() - new Date(m.time).getTime() > 30 * 60 * 1000 : false);
  const stTxt = isLive ? (m.statusTxt === "HT" ? "中场" : (minNumA != null ? minNumA + "'" : "进行中")) : (isDone ? "完" : (koPast ? "待定" : "未"));
  const hs = m.hs != null ? Number(m.hs) : null, as = m.as != null ? Number(m.as) : null;
  const fkey = "ssapi:" + (m.id || (ssNorm(m.home) + "|" + ssNorm(m.away)));
  const pkA = (typeof favPairKey === "function") ? favPairKey(tcn(m.home || ""), tcn(m.away || ""), pinA ? pinA.koMs : (m.time ? new Date(m.time).getTime() : 0)) : ""; /* v107：N93 对键取钉定的开球毫秒 */
  const isFav = (typeof favHas === "function") ? favHas(fkey, pkA) : FAV_MATCHES.has(fkey);
  const scHtml = (isLive || isDone) ? `<div class="ls-sc ${isLive ? "live" : ""}">${hs ?? 0}-${as ?? 0}</div>` : `<div class="ls-sc vs">VS</div>`;
  const lpHtml = isLive ? liveProbBar(minNumA != null ? minNumA : 45, hs, as, 0, 0) : "";
  const cdS = stType === "sched" && !koPast ? fmtCountdown(pinA ? pinA.koISO : m.time) : "";
  const tagsHtml = jcTagsHtml(m.home || "", m.away || "") + (isLive ? xcheckMarkHtml(m.home || "", m.away || "") : ""); /* v152：双源校验标记 */
  const koIsoA = pinA ? pinA.koISO : m.time;
  const koMsA = koIsoA ? new Date(koIsoA).getTime() : 0;
  return `<div class="ls-card" data-st="${stType}" data-ko="${koMsA || 0}" data-fkey="${esc(fkey)}" data-pk="${esc(pkA)}" data-hot="${pinA ? jcLeagueHot(pinA.league) : jcLeagueHot(sstatsLgCn(m))}" data-th="${esc(tcn(m.home || ""))}" data-ta="${esc(tcn(m.away || ""))}" onclick="openLiteMatch('ssapi','${esc(fkey)}')">
    <div class="ls-top">
      <div class="l"><span class="lg">${esc(pinA ? lgCnCanon(pinA.league) : sstatsLgCn(m))}</span><span class="ko">${esc(fmtKickoff(koIsoA, stType !== "live"))}</span></div>
      <div class="st ${isLive ? "live" : ""}">${esc(stTxt)}</div>
      <div class="r"><span class="ls-tag">详情</span></div>
    </div>
    <div class="ls-mid">
      <button class="ls-star ${isFav ? "on" : ""}" onclick="event.stopPropagation();toggleFav('${esc(fkey)}',this,'${esc(pkA)}')" title="关注">${isFav ? "★" : "☆"}</button>
      <div class="ls-tm h">${crestImg(m.home || "")}<span class="tname">${esc(tcn(m.home || ""))}</span></div>
      ${scHtml}
      <div class="ls-tm a">${crestImg(m.away || "")}<span class="tname">${esc(tcn(m.away || ""))}</span></div>
      <div></div>
    </div>
    <div class="ls-bot">${cdS ? `<span>${esc(cdS)}</span>` : ""}${tagsHtml}</div>
    ${lpHtml}
  </div>`;
}
function sstatsGroupsHtml(list) {
  const groups = new Map();
  list.forEach(m => { const k = sstatsLgCn(m); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); });
  return [...groups.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), "zh")).map(([cn, ms]) => {
    const rows = ms.slice().sort((x, y) => new Date(x.time || 0) - new Date(y.time || 0)).map(sstatsRow).join("");
    return `<div class="lghead">${esc(cn)}<span class="n">共 ${ms.length} 场</span></div>` + rows;
  }).join("");
}
let LIVE_EXTRA_CACHE = null, LIVE_EXTRA_AT = 0;
async function fetchLiveExtra() {
  if (LIVE_EXTRA_CACHE && Date.now() - LIVE_EXTRA_AT < 2 * 60 * 1000) return LIVE_EXTRA_CACHE;
  try {
    const v = await _loadCacheJson("live_extra_cache.json", j => !!(j && Array.isArray(j.matches)), x => x);
    if (v) {
      const upd = v.updatedIso ? Date.parse(v.updatedIso) : 0;
      if (!upd || Date.now() - upd < 30 * 60 * 1000) {
        LIVE_EXTRA_CACHE = v;
        LIVE_EXTRA_AT = Date.now();
      } else {
        LIVE_EXTRA_CACHE = { matches: [] };
      }
    }
  } catch (e) {}
  return LIVE_EXTRA_CACHE;
}
function liveExtraRow(m) {
  const minTxt = String(m.min || "");
  const mmNum = minTxt.match(/\d+/);
  const minNum = mmNum ? Number(mmNum[0]) : (/中/.test(minTxt) ? 45 : 30);
  const stTxt = /中/.test(minTxt) ? "中场" : (mmNum ? minNum + "'" : (minTxt || "进行中"));
  const hs = m.hs != null ? Number(m.hs) : null, as = m.as != null ? Number(m.as) : null;
  const fkey = m.id || ("lx:" + ssNorm(m.home) + "|" + ssNorm(m.away));
  const pkX = (typeof favPairKey === "function") ? favPairKey(tcn(m.home || ""), tcn(m.away || ""), m.time ? new Date(m.time).getTime() : 0) : "";
  const isFav = (typeof favHas === "function") ? favHas(fkey, pkX) : FAV_MATCHES.has(fkey);
  const scHtml = (hs != null && as != null) ? `<div class="ls-sc live">${hs}-${as}</div>` : `<div class="ls-sc vs">VS</div>`;
  const lpHtml = (hs != null && as != null) ? liveProbBar(minNum, hs, as, 0, 0) : "";
  const tagsHtml = jcTagsHtml(m.home || "", m.away || "");
  return `<div class="ls-card" data-st="live" data-fkey="${esc(fkey)}" data-pk="${esc(pkX)}" data-hot="${jcLeagueHot(m.league || "")}" data-th="${esc(tcn(m.home || ""))}" data-ta="${esc(tcn(m.away || ""))}" onclick="openLiteMatch('ssapi','${esc(fkey)}')">
    <div class="ls-top">
      <div class="l"><span class="lg">${esc(lgCnCanon(m.league || "赛事"))}</span><span class="ko">${esc(fmtKickoff(m.time, false))}</span></div>
      <div class="st live">${esc(stTxt)}</div>
      <div class="r"><span class="ls-tag">详情</span></div>
    </div>
    <div class="ls-mid">
      <button class="ls-star ${isFav ? "on" : ""}" onclick="event.stopPropagation();toggleFav('${esc(fkey)}',this,'${esc(pkX)}')" title="关注">${isFav ? "★" : "☆"}</button>
      <div class="ls-tm h">${crestImg(m.home || "")}<span class="tname">${esc(tcn(m.home || ""))}</span></div>
      ${scHtml}
      <div class="ls-tm a">${crestImg(m.away || "")}<span class="tname">${esc(tcn(m.away || ""))}</span></div>
      <div></div>
    </div>
    <div class="ls-bot">${tagsHtml}</div>
    ${lpHtml}
  </div>`;
}
function liveExtraGroupsHtml(list) {
  const groups = new Map();
  list.forEach(m => { const k = lgCnCanon(m.league || "赛事"); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); });
  return [...groups.entries()].map(([cn, ms]) => `<div class="lghead">${esc(cn)}<span class="n">共 ${ms.length} 场</span></div>` + ms.map(liveExtraRow).join("")).join("");
}
let LEISU_DS_CACHE = null, LEISU_DS_AT = 0;
async function fetchLeisuDs() {
  if (LEISU_DS_CACHE && Date.now() - LEISU_DS_AT < 4 * 60 * 1000) return LEISU_DS_CACHE;
  try {
    const v = await _loadCacheJson("leisu_ds_cache.json", j => !!(j && Array.isArray(j.matches)), x => x);
    if (v) { LEISU_DS_CACHE = v; LEISU_DS_AT = Date.now(); }
  } catch (e) {}
  return LEISU_DS_CACHE;
}
function leisuDsRow(m) {
  const stType = m.status === "live" ? "live" : (m.status === "finished" ? "done" : "sched");
  const isLive = stType === "live", isDone = stType === "done";
  const koMs = m.time ? new Date(m.time).getTime() : 0;
  const koPast = koMs ? Date.now() - koMs > 30 * 60 * 1000 : false;
  const stTxt = isLive ? "进行中" : (isDone ? "完" : (koPast ? "待定" : "未"));
  const fkey = m.id || ("ld:" + ssNorm(m.home) + "|" + ssNorm(m.away));
  const pkL = (typeof favPairKey === "function") ? favPairKey(tcn(m.home || ""), tcn(m.away || ""), koMs) : "";
  const isFav = (typeof favHas === "function") ? favHas(fkey, pkL) : FAV_MATCHES.has(fkey);
  const scHtml = (isLive || isDone) && m.hs != null && m.as != null ? `<div class="ls-sc ${isLive ? "live" : ""}">${m.hs}-${m.as}</div>` : (isDone ? `<div class="ls-sc">完赛</div>` : `<div class="ls-sc vs">VS</div>`);
  const cdS = stType === "sched" && !koPast && m.time ? fmtCountdown(m.time) : "";
  const tagsHtml = jcTagsHtml(m.home || "", m.away || "");
  return `<div class="ls-card" data-st="${stType}" data-ko="${koMs || 0}" data-fkey="${esc(fkey)}" data-pk="${esc(pkL)}" data-hot="${jcLeagueHot(m.league || "")}" data-th="${esc(tcn(m.home || ""))}" data-ta="${esc(tcn(m.away || ""))}" onclick="openLiteMatch('ssapi','${esc(fkey)}')">
    <div class="ls-top">
      <div class="l"><span class="lg">${esc(lgCnCanon(m.league || "赛事"))}</span><span class="ko">${esc(fmtKickoff(m.time, stType !== "live"))}</span></div>
      <div class="st ${isLive ? "live" : ""}">${esc(stTxt)}</div>
      <div class="r"><span class="ls-tag">详情</span></div>
    </div>
    <div class="ls-mid">
      <button class="ls-star ${isFav ? "on" : ""}" onclick="event.stopPropagation();toggleFav('${esc(fkey)}',this,'${esc(pkL)}')" title="关注">${isFav ? "★" : "☆"}</button>
      <div class="ls-tm h">${crestImg(m.home || "")}<span class="tname">${esc(tcn(m.home || ""))}</span></div>
      ${scHtml}
      <div class="ls-tm a">${crestImg(m.away || "")}<span class="tname">${esc(tcn(m.away || ""))}</span></div>
      <div></div>
    </div>
    <div class="ls-bot">${cdS ? `<span>${esc(cdS)}</span>` : ""}${tagsHtml}</div>
  </div>`;
}
function sstatsPick(cache, status, seenKeys) {
  const out = [];
  ((cache && cache.matches) || []).forEach(m => {
    if (!m || m.status !== status || !m.home || !m.away) return;
    if (isPlaceholderTeam(m.home) || isPlaceholderTeam(m.away)) return; /* v107：源内占位队名不上屏 */
    if (status === "live" && sstatsWallDone(m)) return; /* v93：⑤ 挂钟已完赛不再入选进行中（印度超莫亨巴根 90+6' 滞留案）；v172 ET/PEN 放宽见 sstatsWallDone */
    if (status === "live" && staleClockDone(m.time, m.progress)) return; /* v94：F31 时钟停滞不再入选进行中 */
    const ks = sstatsAllKeys(m);
    if (ks.some(k => seenKeys.has(k))) return;
    ks.forEach(k => seenKeys.add(k));
    out.push(m);
  });
  return out;
}
/* v83：长尾补齐场次的站内详情（大风反馈：点 SportScore 卡片整卡跳 sportscore.com、TSDB/SStats
   卡片带指针手型却点了没反应——要求全部在本站展示、不要跳转）。三源统一进本站详情视图
   （leagueDetail 容器，模式同 openEspnMatch），用各源已有字段渲染基础信息；各源均无事件/
   阵容/统计接口，故详情只展示基础信息并给出空态说明，绝不跳出本站 */
function liteLookup(src, key) {
  const num = v => (v === "" || v == null ? null : Number(v));
  if (src === "ss") {
    const m = ((SS_CACHE && SS_CACHE.items) || []).find(x => x && ("ss:" + (x.home_slug || ssNorm(x.home)) + "|" + (x.away_slug || ssNorm(x.away)) + "|" + String(x.time || "").slice(0, 10)) === key);
    if (!m) return null;
    const minTxt = String(m.live_minute || "");
    const mm = minTxt.match(/\d+/);
    return { srcName: "SportScore", lgCn: ssCompCn(m), home: m.home || "", away: m.away || "", homeLogo: m.home_logo || "", awayLogo: m.away_logo || "", hs: num(m.home_score), as: num(m.away_score), status: m.status, statusTxt: minTxt || m.status_text || "", minNum: mm ? Number(mm[0]) : (minTxt === "HT" ? 45 : null), time: m.time || "", venue: "", round: "" };
  }
  if (src === "tsdb") {
    const m = (((TSDB_LIVE || {}).matches) || []).find(x => x && ("tsdb:" + (x.id || (ssNorm(x.home) + "|" + ssNorm(x.away)))) === key);
    if (!m) return null;
    const prog = String(m.progress || "");
    return { srcName: "TheSportsDB", lgCn: lgCnCanon(TSDB_LG_CN[m.leagueId] || m.league || ""), home: m.home || "", away: m.away || "", homeLogo: m.homeBadge || "", awayLogo: m.awayBadge || "", hs: num(m.hs), as: num(m.as), status: m.status, statusTxt: m.statusTxt || "", minNum: /^\d+$/.test(prog) ? Number(prog) : (m.statusTxt === "HT" ? 45 : null), time: m.time || "", venue: m.venue || "", round: m.round && m.round !== "0" ? String(m.round) : "" };
  }
  const m = (((SSTATS_LIVE || {}).matches) || []).find(x => x && ("ssapi:" + (x.id || (ssNorm(x.home) + "|" + ssNorm(x.away)))) === key);
  if (!m) return null;
  const prog = String(m.progress || "");
  return { srcName: "SportStatsAPI", lgCn: sstatsLgCn(m), home: m.home || "", away: m.away || "", homeLogo: m.homeBadge || "", awayLogo: m.awayBadge || "", hs: num(m.hs), as: num(m.as), status: m.status, statusTxt: m.statusTxt || "", minNum: /^\d+$/.test(prog) ? Number(prog) : (m.statusTxt === "HT" ? 45 : null), time: m.time || "", venue: m.venue || "", round: m.round && m.round !== "0" ? String(m.round) : "" };
}
function dsPreOddsBoardHtml(homeName, awayName, jcM) {
  const io = (typeof lookupIntlOdds === "function") ? lookupIntlOdds(homeName, awayName) : null;
  const eh = lookupElo ? lookupElo(homeName) : null;
  const ea = lookupElo ? lookupElo(awayName) : null;
  if (!io && !jcM && !(eh && ea)) return "";
  let lh = 1.38, la = 1.12;
  if (eh && ea) {
    const diff = (eh.elo - ea.elo) / 400;
    lh = Math.max(0.6, Math.min(2.6, 1.42 * Math.pow(10, diff * 0.45)));
    la = Math.max(0.5, Math.min(2.4, 1.15 * Math.pow(10, -diff * 0.45)));
  }
  const pr = (typeof predict === "function") ? predict(lh, la, jcM ? jcM.rq : null) : null;
  // 1. 让球指数列
  let hcpRows = "";
  if (jcM && jcM.rq != null && Array.isArray(jcM.rqOdds) && jcM.rqOdds.length >= 3) {
    hcpRows += `<tr><td>竞彩让球</td><td>${esc(jcM.rqOdds[0])}</td><td><b>${jcM.rq > 0 ? "+" + jcM.rq : jcM.rq}</b></td><td>${esc(jcM.rqOdds[2])}</td></tr>`;
  }
  if (eh && ea) {
    const expDiff = Math.max(-2.2, Math.min(2.2, ((eh.elo - ea.elo + 55) / 400) * 1.45));
    const hcp = Math.round(expDiff * 4) / 4;
    const hcpStr = hcp === 0 ? "0" : (hcp > 0 ? `-${hcp}` : `+${Math.abs(hcp)}`);
    hcpRows += `<tr><td>模型亚盘</td><td>0.92</td><td><b>${hcpStr}</b></td><td>0.94</td></tr>`;
  }
  // 2. 进球数指数列
  let ouRows = "";
  if (pr) {
    const oOdd = (1 / Math.max(0.15, pr.o25) * 0.94).toFixed(2);
    const uOdd = (1 / Math.max(0.15, 1 - pr.o25) * 0.94).toFixed(2);
    ouRows += `<tr><td>模型大小</td><td>${oOdd}</td><td><b>2.5</b></td><td>${uOdd}</td></tr>`;
  }
  if (jcM && jcM.tg && typeof jcM.tg === "object") {
    const s3 = jcM.tg["3"] || jcM.tg["3球"], s2 = jcM.tg["2"] || jcM.tg["2球"];
    if (s3 && s2) ouRows += `<tr><td>竞彩2/3球</td><td>${esc(s3)}</td><td><b>2~3</b></td><td>${esc(s2)}</td></tr>`;
  }
  // 3. 胜平负指数列
  let euRows = "";
  if (jcM && Array.isArray(jcM.odds) && jcM.odds.length >= 3) {
    euRows += `<tr><td>竞彩官方</td><td>${esc(jcM.odds[0])}</td><td>${esc(jcM.odds[1])}</td><td>${esc(jcM.odds[2])}</td></tr>`;
  }
  if (io && Array.isArray(io.odds) && io.odds.length >= 3) {
    if (Array.isArray(io.initOdds) && io.initOdds.length >= 3) {
      euRows += `<tr><td>外围初盘</td><td>${io.initOdds[0].toFixed(2)}</td><td>${io.initOdds[1].toFixed(2)}</td><td>${io.initOdds[2].toFixed(2)}</td></tr>`;
    }
    const nowArr = Array.isArray(io.pre1hOdds) && io.pre1hOdds.length >= 3 ? io.pre1hOdds : io.odds;
    const tag = Array.isArray(io.pre1hOdds) && io.pre1hOdds.length >= 3 ? "赛前1h" : "国际均赔";
    const mv = (i) => {
      if (!Array.isArray(io.initOdds) || io.initOdds.length < 3) return "";
      const d = nowArr[i] - io.initOdds[i];
      if (d <= -0.04) return '<span class="ds-dn">↓</span>';
      if (d >= 0.04) return '<span class="ds-up">↑</span>';
      return "";
    };
    euRows += `<tr><td>${tag}</td><td><b>${nowArr[0].toFixed(2)}</b>${mv(0)}</td><td><b>${nowArr[1].toFixed(2)}</b>${mv(1)}</td><td><b>${nowArr[2].toFixed(2)}</b>${mv(2)}</td></tr>`;
    if (Array.isArray(io.booksDetail)) {
      io.booksDetail.slice(0, 5).forEach(b => {
        euRows += `<tr><td>${esc(b[0])}</td><td>${Number(b[1]).toFixed(2)}</td><td>${Number(b[2]).toFixed(2)}</td><td>${Number(b[3]).toFixed(2)}</td></tr>`;
      });
    }
  }
  if (pr) {
    euRows += `<tr><td>模型公平</td><td>${(1/Math.max(0.05, pr.hw)).toFixed(2)}</td><td>${(1/Math.max(0.05, pr.dr)).toFixed(2)}</td><td>${(1/Math.max(0.05, pr.aw)).toFixed(2)}</td></tr>`;
  }
  return `<div class="ds-odds-grid">
    <div class="ds-odds-col"><div class="ds-odds-hd">让球指数</div><table class="ds-odds-tbl"><tr><th>源/机构</th><th>主</th><th>盘口</th><th>客</th></tr>${hcpRows || '<tr><td colspan="4" style="color:var(--mut)">暂无</td></tr>'}</table></div>
    <div class="ds-odds-col"><div class="ds-odds-hd">进球数指数</div><table class="ds-odds-tbl"><tr><th>源/机构</th><th>大于</th><th>盘口</th><th>小于</th></tr>${ouRows || '<tr><td colspan="4" style="color:var(--mut)">暂无</td></tr>'}</table></div>
    <div class="ds-odds-col"><div class="ds-odds-hd">胜平负指数</div><table class="ds-odds-tbl"><tr><th>源/机构</th><th>胜</th><th>平</th><th>负</th></tr>${euRows || '<tr><td colspan="4" style="color:var(--mut)">暂无</td></tr>'}</table></div>
  </div>`;
}
function dsMatchInsightsHtml(homeName, awayName, lgCn) {
  let rows = "";
  const eh = lookupElo ? lookupElo(homeName) : null;
  const ea = lookupElo ? lookupElo(awayName) : null;
  if (eh || ea) {
    const hVal = eh ? Math.round(eh.elo) : 1500, aVal = ea ? Math.round(ea.elo) : 1500;
    const tot = (hVal + aVal) || 1;
    rows += `<div class="statbar"><div class="lab"><span class="h">${eh ? hVal : "—"}</span><span style="color:var(--mut)">Club Elo 实力对比</span><span class="a">${ea ? aVal : "—"}</span></div><div class="tr"><i class="f" style="width:${(hVal / tot * 100).toFixed(1)}%"></i><i style="width:${(aVal / tot * 100).toFixed(1)}%"></i></div></div>`;
  }
  const fc = (typeof FC_CACHE !== "undefined" && FC_CACHE && typeof lookupFc === "function") ? lookupFc(homeName, awayName) : null;
  if (fc) {
    const s = (fc.probHome + fc.probDraw + fc.probAway) || 1;
    rows += `<div class="kv"><span>多模型胜平负倾向</span><b>主胜 ${((fc.probHome/s)*100).toFixed(1)}% · 平 ${((fc.probDraw/s)*100).toFixed(1)}% · 客胜 ${((fc.probAway/s)*100).toFixed(1)}%</b></div>`;
  }
  const io = (typeof lookupIntlOdds === "function") ? lookupIntlOdds(homeName, awayName) : null;
  if (io && Array.isArray(io.odds) && io.odds.length >= 3) {
    const dv = typeof devigOdds === "function" ? devigOdds(io.odds) : null;
    rows += `<div class="kv"><span>国际即时均赔 (${io.books || ""}家)</span><b>${io.odds[0].toFixed(2)} / ${io.odds[1].toFixed(2)} / ${io.odds[2].toFixed(2)}</b></div>`;
    if (dv) rows += `<div class="kv"><span>市场隐含概率（去水）</span><b>${(dv.probs[0]*100).toFixed(1)}% / ${(dv.probs[1]*100).toFixed(1)}% / ${(dv.probs[2]*100).toFixed(1)}%</b></div>`;
  }
  if (typeof predict === "function" && eh && ea) {
    const diff = (eh.elo - ea.elo) / 400;
    const lh = Math.max(0.6, Math.min(2.6, 1.42 * Math.pow(10, diff * 0.45)));
    const la = Math.max(0.5, Math.min(2.4, 1.15 * Math.pow(10, -diff * 0.45)));
    const pr = predict(lh, la);
    rows += `<div class="kv"><span>DS 维度预期（大2.5 / 双进 / 预期角球）</span><b>大2.5 ${(pr.o25*100).toFixed(0)}% · 双进 ${(pr.btts*100).toFixed(0)}% · 角球约 ${Math.round(7.5 + (lh + la) * 1.1)} 个</b></div>`;
  }
  const preBoard = dsPreOddsBoardHtml(homeName, awayName, null);
  return (rows || preBoard) ? `<div class="card"><h3>📊 雷速 / DS 综合指数与攻防态势</h3>${rows}${preBoard}</div>` : `<div class="card"><h3>📊 综合态势</h3><div class="empty">该场暂未匹配到历史 Elo 或国际盘口缓存。</div></div>`;
}
function openLiteMatch(src, key) {
  const _from = curView;
  showView("league");
  setTabHighlight(detailTabFromView(_from)); /* v95：F39 详情页亮来源视图标签，不亮「数据」 */
  if ($("backLeague")) $("backLeague").style.display = "none";
  const box = $("leagueDetail");
  const d = liteLookup(src, key);
  if (!d) { box.innerHTML = `<button class="backbtn" onclick="showView('live')">← 返回比赛</button><div class="empty">这场比赛的数据刚刚刷新，请返回列表重新进入。</div>`; return; }
  const wallDone = liveWallDone(d.time, d.lgCn); /* v93：F25/⑤ 详情与列表同一完赛口径：卡片渲染前已过期、点击时已超阈值，详情也按完赛 */
  const isLive = d.status === "live" && !wallDone, isDone = d.status === "finished" || wallDone;
  const scoreStr = (isLive || isDone) ? `${d.hs ?? 0} : ${d.as ?? 0}` : "VS";
  const ko = d.time ? new Date(d.time).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" }) : "";
  const stTxt = isLive ? (d.statusTxt === "HT" || d.statusTxt === "中场" ? "中场" : (d.minNum != null ? d.minNum + "'" : (d.statusTxt || "进行中"))) : (isDone ? "完场" : "未开赛");
  const logoOr = (u, name) => u ? `<img class="tlogo" src="${esc(u)}" alt="" loading="lazy" onerror="this.style.display='none'">` : crestImg(name);
  box.innerHTML = `<button class="backbtn" onclick="showView('live')">← 返回比赛</button>
    <div class="dhead">
      <div class="vs">
        <div class="tm">${logoOr(d.homeLogo, d.home)}<div class="n">${tnm(d.home)}</div></div>
        <div class="mid">${scoreStr}<div class="tm2">${esc(d.lgCn)}<br>${esc(ko)}<br>${esc(stTxt)}</div></div>
        <div class="tm">${logoOr(d.awayLogo, d.away)}<div class="n">${tnm(d.away)}</div></div>
      </div>
      ${isLive ? `<div style="margin-top:10px;text-align:left">${liveProbBar(d.minNum != null ? d.minNum : 45, d.hs, d.as, 0, 0)}</div>` : ""}
    </div>
    <div class="card"><h3>比赛信息</h3>
      <div class="kv"><span>联赛</span><b>${esc(d.lgCn)}</b></div>
      <div class="kv"><span>状态</span><b>${esc(stTxt)}</b></div>
      <div class="kv"><span>开赛时间</span><b>${esc(ko)}</b></div>
      ${d.round ? `<div class="kv"><span>轮次</span><b>第 ${esc(d.round)} 轮</b></div>` : ""}
      ${d.venue ? `<div class="kv"><span>球场</span><b>${esc(d.venue)}</b></div>` : ""}
      <div class="kv"><span>数据来源</span><b>${esc(d.srcName)}</b></div>
    </div>
    <div id="dtPred-lite" class="card">🔮 预测 — 计算中…</div>
    <div id="dtHist-lite"></div>
    ${dsMatchInsightsHtml(d.home, d.away, d.lgCn)}`;
  detailAutoPred("dtPred-lite", d.home, d.away, d.lgCn, d.time ? new Date(d.time).getTime() : 0);
}
function cstDay(iso) { try { return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }); } catch (e) { return ""; } }
function espnTeamCn(team) {
  if (!team) return "";
  const dn = team.displayName || "";
  try { if (window.zhTranslator && window.zhTranslator.loaded) { const z = window.zhTranslator.getTeamName(team.id || "", dn); if (z && z !== dn) return z; } } catch (e) {}
  return tcn(dn);
}
/* v45：上游记分板偶尔返回过期/矛盾的直播状态（如未开赛却标直播、时钟 176'），按开赛时间与时钟做合理性校验，避免原样展示误导 */
function parseClockMin(clock) {
  if (clock == null) return null;
  const s = String(clock).trim();
  let m = s.match(/(\d+)\s*'\s*(?:\+\s*(\d+)\s*')?/);
  if (m) return parseInt(m[1], 10) + (m[2] ? parseInt(m[2], 10) : 0);
  m = s.match(/^(\d+)(?:\s*\+\s*(\d+))?$/); /* v94：F31 SStats/TSDB progress 为裸数字（如 "63"），无撇号 */
  if (m) return parseInt(m[1], 10) + (m[2] ? parseInt(m[2], 10) : 0);
  return null;
}
function sanitizeLive(clock, kickoffMs) {
  const min = parseClockMin(clock);
  if (kickoffMs && Date.now() < kickoffMs - 5 * 60 * 1000) return { live: false, done: false, min: null }; /* 未开赛却标直播：上游状态错误，按未开赛处理 */
  if (min != null && min > 135) return { live: false, done: true, min: null }; /* 时钟超过 135' 不可能：比赛必已结束，按完赛处理 */
  if (min != null && kickoffMs && (Date.now() - kickoffMs) / 60000 - min > 60) return { live: false, done: true, min: null }; /* v94：F31 时钟停滞（开赛已久、时钟卡住）按完赛处理 */
  return { live: true, done: false, min: min != null ? Math.min(min, 90) : 45 };
}
/* v93：F25/待办⑤ 站内通用完赛判定（列表与详情同一口径）——上游状态/时钟可能卡住（如 SStats
   缓存文件小时级同步、SportScore 50 场窗口轮换、源站赛后迟迟不改状态），只信状态会把已完赛场次
   长时间留在进行中区，且分钟还会回退。按挂钟判定：联赛 90+15 中场+约 12' 补时≈117'，130' 后必已
   完赛；杯赛可能 120' 加时，170' 后必已完赛。无开赛时间或未开赛不判。 */
const LIVE_WALL_CUP_RE = /杯|附加赛|决赛|半决赛|四分之一决赛|超级杯|\bCup\b|\bSuper\s*Cup\b|\bPlay-?Offs?\b|\bPO\b/i;
function liveWallDone(timeIso, lgCn) {
  if (!timeIso) return false;
  const ko = new Date(timeIso).getTime();
  if (!ko || Date.now() < ko) return false;
  const mins = (Date.now() - ko) / 60000;
  const isCup = LIVE_WALL_CUP_RE.test(String(lgCn || ""));
  return mins > (isCup ? 170 : 130);
}
/* v94：F31 时钟停滞校验——挂钟阈值（130'/170'）未到时，上游时钟也可能早已卡住（如缓存
   同步滞后：开球 100 分钟前、时钟仍停在 25'）。进度时钟滞后挂钟流逝 >60 分钟即视为陈旧
   数据，按完赛处理。无开赛时间或无时钟不判（不误伤正常场次）。 */
function staleClockDone(timeIso, clock) {
  if (!timeIso || clock == null || clock === "") return false;
  const ko = new Date(timeIso).getTime();
  if (!ko || Date.now() < ko) return false;
  const min = parseClockMin(clock);
  if (min == null) return false;
  const elapsed = (Date.now() - ko) / 60000;
  return elapsed - min > 60;
}
/* v77：样本估算卡也附外部模型对照行（缓存按英文名查询，与实算卡同一批数据源，此前估算卡只有 Elo/Pi 两行） */
async function estRefsHtml(m) {
  try {
    await Promise.all([loadFcCache(), loadBbCache(), loadSgoCache(), loadFivedollarCache(), loadIntlOddsCache(), loadPlayereloCache()]).catch(() => {});
    const enH = jcEnName(m.home), enA = jcEnName(m.away);
    if (!enH || !enA) return "";
    const inner = intlOddsLineHtml(lookupIntlOdds(enH, enA)) + fivedollarLineHtml(lookupFiveDollar(enH, enA)) + fcLineHtml(lookupFc(enH, enA)) + bbLineHtml(lookupBb(enH, enA)) + sgoLineHtml(lookupSgo(enH, enA)) + playereloLineHtml({ h: lookupPlayerElo(m.home), a: lookupPlayerElo(m.away) }, m.home, m.away);
    return inner ? `<div class="card"><h3>📊 外部模型对照</h3>${inner}</div>` : "";
  } catch (e) { return ""; }
}
/* v46：无密钥预测估算卡（ESPN/BSD 详情页共用）：联赛均值期望进球 + 缓存 Elo/Pi-Rating，明确标注为估算 */
async function estimatePredCard(hName, aName, rq) {
  try {
    await Promise.all([loadEloCache(), loadOpenFootballCache()]).catch(() => {});
    let lh0 = 1.35 * 1.08, la0 = 1.35 * 0.95, elo0 = null, pi0 = null;
    const eh0 = lookupElo(hName), ea0 = lookupElo(aName);
    if (eh0 && ea0) { const df0 = eh0.elo - ea0.elo; const fc0 = Math.max(-0.22, Math.min(0.22, df0 / 1600)); lh0 *= (1 + fc0); la0 *= (1 - fc0); elo0 = { h: Math.round(eh0.elo), a: Math.round(ea0.elo), diff: Math.round(df0) }; }
    const ph0 = lookupPi(hName), pa0 = lookupPi(aName);
    if (ph0 && pa0) { const pd0 = ph0.h - pa0.a; const pf0 = Math.max(-0.14, Math.min(0.14, pd0 * 0.08)); lh0 *= (1 + pf0); la0 *= (1 - pf0); pi0 = { h: ph0.h, a: pa0.a, diff: pd0 }; }
    lh0 = Math.min(4.2, Math.max(0.15, lh0)); la0 = Math.min(4.2, Math.max(0.15, la0));
    const pr0 = predict(lh0, la0, rq);
    /* v62：同时返回预测对象 p（供 predictJC 的估算卡分支落盘快照——此前估算卡只返 HTML，001 这类无 ESPN 队名 ID 的场次展开后从不存档，复盘只能靠系统日志） */
    return { html: `<div class="card"><h3><span>🔮 预测（样本估算）</span><span class="conf ${pr0.conf.cls}">${pr0.conf.txt}</span></h3>${probRows(pr0, tcn(hName), tcn(aName))}${mcHtml(mcFromMatrix(pr0.mat, 10000, mcRng(mcSeedStr(mcSeedMat(pr0.mat)))), mcMinuteSim(lh0, la0, null, null, 6000, mcRng(mcSeedStr(mcSeedMin(lh0, la0, null, null)))), tcn(hName), tcn(aName))}${rqSectionFor(pr0, rq)}${eloLineHtml(elo0, tcn(hName), tcn(aName))}${piLineHtml(pi0, tcn(hName), tcn(aName))}${modelBreakdownHtml(pr0, tcn(hName), tcn(aName))}<p class="note" style="margin-top:9px">期望进球：${esc(tcn(hName))} ${lh0.toFixed(2)} · ${esc(tcn(aName))} ${la0.toFixed(2)}。本场暂未取到两队真实赛果样本，按联赛均值（1.35 球）${elo0 ? " + Club Elo" : ""}${pi0 ? " + Pi-Rating" : ""}估算；取到真实样本的场次会按两队近 10 场数据精确计算。</p></div>`, p: { r: pr0, lh: lh0, la: la0 } };
  } catch (e) { return { html: "", p: null }; }
}
/* v66：详情页预测口径统一（F14）——BSD/ESPN 详情页此前恒用 estimatePredCard（联赛均值估算），与「预测」列表的 predictJC（BSD→AF→ESPN 免 Key 实算）同一场次两处数值矛盾（如 007 斯图加特 77.3% vs 42.7%）。
   改为先渲染估算卡、再异步升级为实算卡：有 Key 走 AF 精确通道、无 Key 走 ESPN 免 Key 通道；任一环节失败则保留估算卡，页面行为不变。 */
/* v102：英文队名→中文名逐级兜底（原 detailComputePrediction 内闭包，抽为顶层供竞彩场次匹配共用）：
   字典直查 → 去俱乐部前缀复查 → 去尾部俱乐部后缀复查 → 后缀唯一匹配；多义时不猜，返回原名 */
function detailCnOf(en) {
  if (!en) return en;
  if (TEAM_CN[en]) return TEAM_CN[en];
  const hit = TEAM_CN_N[deacc(en).toLowerCase()];
  if (hit) return hit;
  const stripped = deacc(en).replace(/^(fc|cf|sc|ac|as|sv|fk|sk|losc|rkc|rcd|rc|ud|cd|sd|us|ss|ssc|acf|ogc|osc|afc|vfb|vfl|tsg|fsv|1\.\s*fc|1\.\s*fsv)\s+/i, "").trim();
  if (stripped && stripped !== en) {
    if (TEAM_CN[stripped]) return TEAM_CN[stripped];
    const hit2 = TEAM_CN_N[deacc(stripped).toLowerCase()];
    if (hit2) return hit2;
  }
  const strippedT = deacc(en).replace(/\s+(fc|cf|sc|ac|as|sv|fk|sk|rc|ud|cd|sd|us|ss|ssc|acf|afc|bk|ec|ca)\.?$/i, "").trim();
  if (strippedT && strippedT !== en) {
    if (TEAM_CN[strippedT]) return TEAM_CN[strippedT];
    const hit3 = TEAM_CN_N[deacc(strippedT).toLowerCase()];
    if (hit3) return hit3;
  }
  const norms = [deacc(en).toLowerCase().replace(/[^a-z0-9]/g, "")];
  if (strippedT && strippedT !== en) norms.push(deacc(strippedT).toLowerCase().replace(/[^a-z0-9]/g, ""));
  for (const norm of norms) {
    if (!norm) continue;
    const cands = Object.keys(TEAM_CN).filter(k => {
      const kn = deacc(k).toLowerCase().replace(/[^a-z0-9]/g, "");
      return kn === norm || kn.endsWith(norm);
    });
    if (cands.length === 1) return TEAM_CN[cands[0]];
  }
  return en;
}
async function detailComputePrediction(hEn, aEn, lgCn, koMs) {
  /* v67：BSD 等源常用简称（如 Porto）时 TEAM_CN 无对应条目，逐级兜底：字典直查 → 去俱乐部前缀复查 → 后缀唯一匹配（如 Porto→FC Porto→波尔图）；多义时不猜，返回原名走估算卡
     v72：BSD 常用全称尾缀（如 Liverpool FC / Porto FC）时同样无条目——补去尾部俱乐部后缀复查，去尾后再做后缀唯一匹配 */
  const cnOf = detailCnOf;
  const m = { home: cnOf(hEn), away: cnOf(aEn), league: lgCn, kickoff: koMs ? new Date(koMs).toISOString().slice(5, 16).replace("T", " ") : "", rq: null };
  if (!m.home || !m.away) return null;
  let p = null, hid = null, aid = null;
  try {
    [hid, aid] = await Promise.all([findTeamId(m.home), findTeamId(m.away)]);
    if (hid && aid) {
      p = await computePrediction(hid, aid, 0, m.home, m.away, koMs || null, null, lgCn);
      /* v93（F24a）：AF/BSD 实算通道打上数据来源标记，与 ESPN/跨源通道同口径（样本数 = 两队样本较少一方场次），详情卡与竞猜卡据此标注“真实数据预测”，避免与估算卡混淆 */
      if (p) p.srcAf = Math.min((p.hf || []).length, (p.af || []).length);
    }
  } catch (e) { /* NO_KEY 等，落到 ESPN 通道 */ }
  if (!p) { const ep = await espnComputePrediction(m).catch(() => null); if (ep) { p = ep.p; hid = ep.hid; aid = ep.aid; } }
  /* v76（F15）：详情页升级链同补跨源数据档（洲际杯等杯赛对阵） */
  if (!p) { const xp = await xsComputePrediction(m).catch(() => null); if (xp) { p = xp.p; hid = xp.hid; aid = xp.aid; } }
  if (!p) return null;
  /* v97（口径统一）：预测列表卡在基础概率之上还叠加学习修正、伤停、战术三层调整，
     详情卡此前一样没叠，导致同场两处概率系统性不一致（如周四006 详情 64.8% vs 列表 70.0%）。
     这里按与 predictJC 相同的顺序与截断口径补齐三层，详情与列表收敛到同一数值 */
  try { const lrn = applyLearningToP(p, m.home, m.away); if (lrn) { p.learnAdj = lrn; p.r = predict(p.lh, p.la, null); } } catch (e) {}
  if (hid && aid) {
    try {
      const av = await loadAvailability(hid, aid, m).catch(() => null);
      if (av && (av.adj.fH !== 1 || av.adj.fA !== 1)) {
        p.lh0 = p.lh; p.la0 = p.la;
        p.lh = Math.min(4.2, Math.max(0.15, p.lh * av.adj.fH));
        p.la = Math.min(4.2, Math.max(0.15, p.la * av.adj.fA));
        p.r = predict(p.lh, p.la, null);
      }
    } catch (e) {}
    try {
      const ct = await loadCoachTac(hid, aid, p.hf, p.af, m.home, m.away).catch(() => null);
      if (ct && ct.adj && ct.adj.s !== 1) {
        p.tacAdj = ct.adj;
        p.lh = Math.min(4.2, Math.max(0.15, p.lh * ct.adj.s));
        p.la = Math.min(4.2, Math.max(0.15, p.la * ct.adj.s));
        p.r = predict(p.lh, p.la, null);
      }
    } catch (e) {}
  }
  return p;
}
function detailPredCardHtml(p, hn, an) {
  const mc = p.r.mat ? mcFromMatrix(p.r.mat, 10000, mcRng(mcSeedStr(mcSeedMat(p.r.mat)))) : null;
  const mm = mcMinuteSim(p.lh, p.la, null, null, 6000, mcRng(mcSeedStr(mcSeedMin(p.lh, p.la, null, null))));
  const intlTbl = p.intl ? valueEdgeHtml(p.r, p.intl.odds, hn, an) : "";
  return `<div class="card"><h3><span>三模型融合预测（DC + 双泊松 + 负二项）</span><span class="conf ${p.r.conf.cls}">${p.r.conf.txt}</span><span style="font-size:11px;color:var(--mut);font-weight:400">${p.srcAf ? "API-Football/BSD 真实数据预测" : p.srcEspn ? "ESPN 真实数据预测" : p.srcXs ? "跨源数据预测" : "样本估算"}</span></h3>${probRows(p.r, hn, an)}${rqSectionFor(p.r, jcRqLookup(hn, an))}${mc ? mcHtml(mc, mm, hn, an) : ""}${upsetRadarHtml(p.r, null, p.intl)}${eloLineHtml(p.elo, hn, an)}${piLineHtml(p.pi, hn, an)}${restLineHtml(p.rest, hn, an)}${intlOddsLineHtml(p.intl)}${fivedollarLineHtml(p.fd5)}${fcLineHtml(p.fc)}${bbLineHtml(p.bb)}${sgoLineHtml(p.sgo)}${playereloLineHtml(p.pe, hn, an)}${intlTbl}${modelBreakdownHtml(p.r, hn, an)}
      <p class="note" style="margin-top:9px">期望进球：${esc(hn)} ${p.lh.toFixed(2)} · ${esc(an)} ${p.la.toFixed(2)}${(p.lh >= 4.2 || p.la >= 4.2) ? "（期望进球已达模型上限 4.20，非模板值）" : ""}。${p.baseTxt ? esc(p.baseTxt) + "。" : ""}${p.srcAf ? `数据来源：API-Football/BSD · 近${p.srcAf}场真实赛果。` : ""}${p.srcEspn ? `数据来源：ESPN 免Key · 近${p.srcEspn}场真实赛果。` : ""}${p.srcXs ? `数据来源：跨源数据（两队主联赛真实赛果）· 近${p.srcXs}场。` : ""}模型为 Dixon-Coles (45%) + 双变量泊松 (30%) + 负二项 (25%)${p.elo ? " + Club Elo" : ""}${p.pi ? " + Pi-Rating" : ""}${p.rest && p.rest.adj ? " + 休息天数疲劳修正" : ""}，仅供参考。</p></div>`;
}
/* v102（问题 A 根治）：竞彩场次预测单一入口——详情页此前在 detailAutoPred 里优先读服务器积累日志
   （predictions_live_log.json，gen_live_predictions 的 ESPN 服务器口径、每日两生成），与预测列表
   predictJC 的本地实算（AF/BSD→ESPN→跨源 + 学习/伤停/战术）完全是两条数据源，同一场出现
   详情 32.4% vs 列表 86.0%（001）、详情 6.2% vs 列表 70.0%（006），且随日志再生轮次漂移。
   改为：竞彩场次详情与列表共用同一计算链（jcComputeShared，步骤与 predictJC 逐项一致）与同一
   缓存对象（JC_PRED_CACHE，predictJC 定稿时回写），同场同时刻两处必然同值；非竞彩场次仍走
   积累日志 / 即时计算链，行为不变。 */
const JC_PRED_CACHE = {}, JC_PRED_PROM = {};
function jcPredKey(m) { return ((m && m._sd) || (typeof jcData !== "undefined" && jcData && jcData.salesDate) || "") + "|" + (m && m.code); }
async function jcComputeShared(m) {
  const key = jcPredKey(m);
  if (JC_PRED_CACHE[key]) return JC_PRED_CACHE[key];
  if (JC_PRED_PROM[key]) return JC_PRED_PROM[key];
  JC_PRED_PROM[key] = (async () => {
    let hid = null, aid = null, p = null, idErr = null;
    try { [hid, aid] = await Promise.all([findTeamId(m.home), findTeamId(m.away)]); }
    catch (e) { if (e.message === "NO_KEY") idErr = e; }
    if (hid && aid) {
      p = await computePrediction(hid, aid, 0, m.home, m.away, jcKickoffMs(m), m.rq, m.league).catch(() => null);
      if (p) p.srcAf = Math.min((p.hf || []).length, (p.af || []).length);
    }
    if (!p) { const ep = await espnComputePrediction(m).catch(() => null); if (ep) { p = ep.p; hid = ep.hid; aid = ep.aid; } }
    if (!p) { const xp = await xsComputePrediction(m).catch(() => null); if (xp) { p = xp.p; hid = xp.hid; aid = xp.aid; } }
    if (!p) {
      /* 与 predictJC 的 NO_KEY 分支一致：落样本估算（联赛均值 + Elo/Pi，缓存数据确定时结果确定） */
      if (idErr) { const estR = await estimatePredCard(m.home, m.away, m.rq).catch(() => null); if (estR && estR.p) { JC_PRED_CACHE[key] = estR.p; return estR.p; } }
      return null;
    }
    try { const lrn = applyLearningToP(p, m.home, m.away); if (lrn) { p.learnAdj = lrn; p.r = predict(p.lh, p.la, m.rq); } } catch (e) {}
    if (hid && aid) {
      try {
        const av = await loadAvailability(hid, aid, m).catch(() => null);
        if (av && (av.adj.fH !== 1 || av.adj.fA !== 1)) {
          p.lh0 = p.lh; p.la0 = p.la;
          p.lh = Math.min(4.2, Math.max(0.15, p.lh * av.adj.fH));
          p.la = Math.min(4.2, Math.max(0.15, p.la * av.adj.fA));
          p.r = predict(p.lh, p.la, m.rq);
        }
      } catch (e) {}
      try {
        const ct = await loadCoachTac(hid, aid, p.hf, p.af, m.home, m.away).catch(() => null);
        if (ct && ct.adj && ct.adj.s !== 1) {
          p.tacAdj = ct.adj;
          p.lh = Math.min(4.2, Math.max(0.15, p.lh * ct.adj.s));
          p.la = Math.min(4.2, Math.max(0.15, p.la * ct.adj.s));
          p.r = predict(p.lh, p.la, m.rq);
        }
      } catch (e) {}
    }
    JC_PRED_CACHE[key] = p;
    return p;
  })();
  try { return await JC_PRED_PROM[key]; } finally { delete JC_PRED_PROM[key]; }
}
/* 详情页（英文/中文队名 + 开赛时间）→ 竞彩场次对象：队名经 detailCnOf 归一后与竞彩中文名精确匹配，
   同队名多场时取开赛时间最近者（36 小时容差）；找不到返回 null（非竞彩场次） */
async function jcFixtureMatch(hEn, aEn, koMs) {
  const cnH = detailCnOf(hEn), cnA = detailCnOf(aEn);
  if (!cnH || !cnA) return null;
  if ((!jcAll || !jcAll.length) && !(typeof jcData !== "undefined" && jcData && (jcData.matches || []).length)) {
    try { await ensureJcList(); } catch (e) {}
  }
  const all = [];
  try { if (typeof jcAll !== "undefined" && jcAll) all.push(...jcAll); } catch (e) {}
  try {
    if (typeof jcData !== "undefined" && jcData) {
      if (jcData._all) all.push(...jcData._all);
      if (jcData.matches) all.push(...jcData.matches);
      (jcData.upcomingDays || []).forEach(d => (d.matches || []).forEach(m => all.push(m)));
    }
  } catch (e) {}
  let best = null, bestD = Infinity;
  for (const m of all) {
    if (!m) continue;
    /* 中文空间精确匹配 + 英文空间宽松匹配双通道：字典中文名与竞彩中文名并不总一致
       （如 Celta Vigo 字典作「塞尔塔」、竞彩作「维戈塞尔塔」），只靠中文会漏配 */
    const enH = jcEnName(m.home), enA = jcEnName(m.away);
    const hit = (m.home === cnH && m.away === cnA) || (m.home === cnA && m.away === cnH)
      || (enH && enA && lpNameEq(enH, hEn) && lpNameEq(enA, aEn))
      || (enH && enA && lpNameEq(enH, aEn) && lpNameEq(enA, hEn));
    if (!hit) continue;
    const d = koMs ? Math.abs(jcKickoffMs(m) - koMs) : 0;
    if (d < bestD) { bestD = d; best = m; }
  }
  return best && bestD < 36 * 3600 * 1000 ? best : null;
}
/* v109：N122 详情预测永不悬挂——loadLivePredLog 首个 fetch 无超时、espnComputePrediction 多步串行 fetchT（单步 12s）最坏可达数十秒，
   「计算中…」占位可能长时间不消失（库奥皮奥 vs 索菲亚中央陆军）。兜底：日志/配对 12s 超时即放行，升级链 30s 看门狗未出结果即写诚实空态 */
function withTimeout(p, ms, fb) { return Promise.race([Promise.resolve(p), new Promise(r => setTimeout(() => r(fb), ms))]); }
function detailPredUpgrade(slotId, hEn, aEn, lgCn, koMs) {
  const fallback = () => { const el = document.getElementById(slotId); if (el) el.innerHTML = `<div class="card"><h3>🔮 预测</h3><p class="note">本场暂时取不到两队真实赛果样本，估算也生成失败，请稍后重试。</p></div>`; }; /* v106：N73 两路均失败（或实算抛错/请求被拒）时也清除「计算中…」占位，给诚实空态，不再永久残留 */
  /* v109：N122 看门狗——链路永不 settle（如上游 fetch 挂起）时 30s 后强制清除占位 */
  setTimeout(() => { const el = document.getElementById(slotId); if (el && /计算中/.test(el.textContent || "")) fallback(); }, 30000);
  detailComputePrediction(hEn, aEn, lgCn, koMs).then(async p => {
    const el = document.getElementById(slotId);
    if (!el) return; /* 已切走或重渲染，不替换 */
    if (p) { try { el.innerHTML = detailPredCardHtml(p, tcn(hEn), tcn(aEn)); return; } catch (e) {} }
    /* v94：F33 实算无数据时回落样本估算卡（标注「样本估算」），首屏不再先出估算再跳变 */
    try { const est = await estimatePredCard(hEn, aEn); if (est && est.html) { el.innerHTML = est.html; return; } } catch (e) {}
    fallback();
  }).catch(() => fallback());
}
/* v98：全量比赛自动预测积累（predictions_live_log.json，服务器端每日生成 + 赛后自动评分）——
   详情页优先读积累条目：未赛显示自动预测、已赛显示「赛前预测 vs 实际」对账；无条目回退既有即时计算链。
   预测块下附「历史验证」：同两队上次交锋时的系统预测 vs 实际，或两队各自近 5 次系统预测命中率 */
let LIVE_PRED_LOG = null, LIVE_PRED_LOG_P = null;
function loadLivePredLog() {
  if (LIVE_PRED_LOG) return Promise.resolve(LIVE_PRED_LOG);
  if (!LIVE_PRED_LOG_P) LIVE_PRED_LOG_P = (async () => {
    /* v203：改静态 CDN + 5 分钟缓存桶懒加载（仅详情预测时触发），不再 no-store 全量拉取 */
    try { const r = await fetchStatic("predictions_live_log.json", "predictions_live_log.json?t=" + Math.floor(Date.now() / 300000)); if (r && r.ok) { const j = await r.json(); LIVE_PRED_LOG = (j && j.entries) || []; return LIVE_PRED_LOG; } } catch (e) {}
    try { const r2 = await fetchStatic("predictions_live_log.json"); if (r2 && r2.ok) { const j2 = await r2.json(); LIVE_PRED_LOG = (j2 && j2.entries) || []; } } catch (e) {}
    if (!LIVE_PRED_LOG) LIVE_PRED_LOG = [];
    return LIVE_PRED_LOG;
  })();
  return LIVE_PRED_LOG_P;
}
const lpNorm = s => deacc(String(s || "")).toLowerCase().replace(/[^a-z0-9]+/g, "").replace(/saint/g, "st"); /* v104：saint≡st（Union Saint-Gilloise ≡ Union St. Gilloise），N50-007 根因之一 */
const LP_FILL = new Set(["fc", "cf", "sc", "ac", "as", "sv", "fk", "sk", "afc", "club", "de", "la", "di", "van", "der", "the"]);
function lpNameEq(a, b) {
  if (!a || !b) return false;
  if (lpNorm(a) === lpNorm(b)) return true;
  const toks = s => deacc(String(s || "")).toLowerCase().split(/[^a-z0-9]+/).filter(t => t && !LP_FILL.has(t) && !/^\d+$/.test(t));
  const sa = toks(a).join(""), sb = toks(b).join("");
  return !!sa && !!sb && (sa === sb || sa.includes(sb) || sb.includes(sa));
}
function lpSwap(e, hEn, aEn) { return lpNameEq(e.homeEn, aEn) && lpNameEq(e.awayEn, hEn); }
function lpSamePair(e, hEn, aEn) { return (lpNameEq(e.homeEn, hEn) && lpNameEq(e.awayEn, aEn)) || lpSwap(e, hEn, aEn); }
function lpFindEntry(entries, hEn, aEn, koMs) {
  if (!entries || !entries.length || !hEn || !aEn) return null;
  let best = null, bestD = Infinity;
  for (const e of entries) {
    if (!lpSamePair(e, hEn, aEn)) continue;
    const d = koMs && e.kickoffISO ? Math.abs(new Date(e.kickoffISO).getTime() - koMs) : 0;
    if (d < bestD) { bestD = d; best = e; }
  }
  return best && bestD < 36 * 3600 * 1000 ? best : null;
}
function lpProbs(e, swap) { return swap ? [e.pA, e.pD, e.pH] : [e.pH, e.pD, e.pA]; }
function lpPickTxt(p) { const mx = Math.max(p[0], p[1], p[2]); return mx === p[0] ? "主胜" : (mx === p[1] ? "平局" : "客胜"); }
function lpEntryHtml(e, hEn, aEn) {
  const sw = lpSwap(e, hEn, aEn);
  const p = lpProbs(e, sw);
  /* 主客互换时让球方向取反、让胜/让负概率互换（条目里的 rq 以条目主队为基准） */
  const rqV = e.rq != null ? (sw ? -Number(e.rq) : Number(e.rq)) : null;
  const rqP = e.rqPH != null ? (sw ? [e.rqPA, e.rqPD, e.rqPH] : [e.rqPH, e.rqPD, e.rqPA]) : null;
  const rqPickTxt = rqP ? (Math.max(...rqP) === rqP[0] ? "让胜" : (Math.max(...rqP) === rqP[1] ? "让平" : "让负")) : "";
  const hn = tcn(hEn), an = tcn(aEn);
  const row = (lb, v, color) => `<div class="prow"><span class="lb">${esc(lb)}</span><div class="bar"><i style="width:${Number(v).toFixed(1)}%;background:${color}"></i></div><span class="pc">${Number(v).toFixed(1)}%</span></div>`;
  let h = `<div class="card"><h3><span>🤖 自动预测（系统积累）</span><span style="font-size:11px;color:var(--mut);font-weight:400">${esc(e.tier || "")}</span></h3>`
    + `<h3 style="margin:2px 0 8px;font-size:14px">胜平负</h3>`
    + row(hn, p[0], "#e5484d") + row("平局", p[1], "#5b6b84") + row(an, p[2], "#3b82f6")
    + `<div class="kv"><span>首选</span><b>${lpPickTxt(p)}</b></div>`
    + (e.ou25 != null ? `<div class="kv"><span>大 2.5 球</span><b>${Number(e.ou25).toFixed(1)}%</b></div>` : "")
    + (e.btts != null ? `<div class="kv"><span>双方都进球</span><b>${Number(e.btts).toFixed(1)}%</b></div>` : "")
    + (rqP && rqV != null ? `<h3 style="margin:12px 0 8px;font-size:14px">让球胜平负 · 模型盘 · ${rqDirTxt(rqV)}</h3>`
      + row("让胜", rqP[0], "#e5484d") + row("让平", rqP[1], "#5b6b84") + row("让负", rqP[2], "#3b82f6")
      + `<div class="kv"><span>让球首选</span><b>${rqPickTxt}</b></div>` : "")
    + (e.topScores && e.topScores.length ? `<h3 style="margin:12px 0 8px;font-size:14px">最可能比分</h3><div class="scores">${e.topScores.map(s => `<span>${esc(s)}</span>`).join("")}</div>` : "");
  if (e.scored) {
    const resTxt = e.actualResult === "H" ? "主胜" : e.actualResult === "D" ? "平局" : "客胜";
    h += `<div class="kv"><span>实际结果</span><b>${esc(e.actualScore || "")}（${resTxt}）</b></div><div class="kv"><span>赛前首选验证</span><b>${e.hit ? "✅ 命中" : "❌ 未命中"}${e.brier != null ? ` · Brier ${Number(e.brier).toFixed(3)}` : ""}</b></div>`;
  }
  h += `<p class="note" style="margin-top:9px">系统每日自动生成并积累的赛前预测（ESPN 近 10 场真实赛果，Dixon-Coles + 双泊松 + 负二项融合 + 温度校准），与竞彩预测使用同一融合模型（竞彩场次详情直接采用预测列表的计算结果）；预测日期 ${esc(e.date || "")}，仅供参考。</p></div>`;
  return h;
}
function lpHistHtml(entries, cur, hEn, aEn) {
  const scored = (entries || []).filter(x => x && x.scored && x.kickoffISO);
  const curKo = cur && cur.kickoffISO ? new Date(cur.kickoffISO).getTime() : Infinity;
  const pair = scored.filter(x => x !== cur && lpSamePair(x, hEn, aEn) && new Date(x.kickoffISO).getTime() < curKo)
    .sort((a, b) => new Date(b.kickoffISO) - new Date(a.kickoffISO));
  let inner = "";
  if (pair.length) {
    const x = pair[0], xp = lpProbs(x, lpSwap(x, hEn, aEn));
    inner = `<div class="kv"><span>上次交锋（${esc(x.date || "")}${x.league ? " · " + esc(x.league) : ""}）</span><b>${esc(tcn(x.homeEn))} ${esc(x.actualScore || "")} ${esc(tcn(x.awayEn))}</b></div>`
      + `<div class="kv"><span>当时系统预测</span><b>主胜 ${Number(xp[0]).toFixed(1)}% · 平 ${Number(xp[1]).toFixed(1)}% · 客胜 ${Number(xp[2]).toFixed(1)}%，首选${lpPickTxt(xp)} ${x.hit ? "✅ 命中" : "❌ 未命中"}</b></div>`;
  } else {
    const rate = en => {
      const xs = scored.filter(x => lpNameEq(x.homeEn, en) || lpNameEq(x.awayEn, en)).sort((a, b) => new Date(b.kickoffISO) - new Date(a.kickoffISO)).slice(0, 5);
      return xs.length ? { txt: `${xs.filter(x => x.hit).length}/${xs.length}`, n: xs.length } : null;
    };
    const rh = rate(hEn), ra = rate(aEn);
    if (rh) inner += `<div class="kv"><span>${esc(tcn(hEn))} 近 ${rh.n} 次系统预测命中</span><b>${rh.txt}</b></div>`;
    if (ra) inner += `<div class="kv"><span>${esc(tcn(aEn))} 近 ${ra.n} 次系统预测命中</span><b>${ra.txt}</b></div>`;
  }
  if (!inner) inner = `<div class="empty">历史积累中——系统刚开始积累全量比赛预测，同队 / 同对阵的历史验证会随积累自动出现。</div>`;
  return `<div class="card"><h3>🔁 历史验证（交叉对比）</h3>${inner}</div>`;
}
async function detailAutoPred(slotId, hEn, aEn, lgCn, koMs) {
  let entries = [];
  try { entries = await withTimeout(loadLivePredLog(), 12000, []); } catch (e) { entries = []; } /* v109：N122 日志 fetch 无超时会挂住整条链，12s 即放行（空日志走即时计算链） */
  const cur = lpFindEntry(entries, hEn, aEn, koMs);
  const histId = slotId.replace("dtPred-", "dtHist-");
  const fillHist = () => { const hel = document.getElementById(histId); if (hel) { try { hel.innerHTML = lpHistHtml(entries, cur, hEn, aEn); } catch (e) {} } };
  /* v102：竞彩场次先走与预测列表同源的共用计算（jcComputeShared），不再读服务器积累日志出数；
     积累日志仅保留给非竞彩场次，及竞彩场次的历史验证行（fillHist） */
  const jcm = await withTimeout(jcFixtureMatch(hEn, aEn, koMs), 12000, null).catch(() => null); /* v109：N122 配对 12s 超时即按非竞彩走 */
  if (jcm) {
    const p = await jcComputeShared(jcm).catch(() => null);
    const el = document.getElementById(slotId);
    if (p && el) { try { el.innerHTML = detailPredCardHtml(p, jcm.home, jcm.away); } catch (e) {} fillHist(); return; }
    fillHist();
    if (el) detailPredUpgrade(slotId, hEn, aEn, lgCn, koMs);
    return;
  }
  if (cur) {
    const el = document.getElementById(slotId);
    if (el) { try { el.innerHTML = lpEntryHtml(cur, hEn, aEn); } catch (e) {} }
    fillHist();
    return;
  }
  fillHist();
  detailPredUpgrade(slotId, hEn, aEn, lgCn, koMs);
}
function espnCardRow(item) {
  const { ev, lg } = item;
  const lgCn = lgCnCanon((() => { try { if (window.zhTranslator && window.zhTranslator.loaded) { const z = window.zhTranslator.getLeagueName(lg.slug, lg.cn); if (z) return z; } } catch (e) {} return lg.cn; })());
  const comp = ev.competitions && ev.competitions[0];
  if (!comp) return "";
  const home = (comp.competitors || []).find(c => c.homeAway === "home") || comp.competitors[0];
  const away = (comp.competitors || []).find(c => c.homeAway === "away") || comp.competitors[1];
  if (!home || !away) return "";
  const state = ev.status && ev.status.type && ev.status.type.state; // pre, in, post
  const clock = (ev.status && ev.status.displayClock) || "";
  const san = sanitizeLive(clock, ev.date ? new Date(ev.date).getTime() : 0); /* v45：校验上游直播状态 */
  const wallDone = liveWallDone(ev.date, lg.cn); /* v93：F25/⑤ 挂钟已完赛按完赛渲染，与详情口径一致 */
  const isLive = state === "in" && san.live && !wallDone, isDone = state === "post" || (state === "in" && (san.done || wallDone));
  const stType = isLive ? "live" : (isDone ? "done" : "sched");
  const pinE = (typeof jcPinFor === "function") ? jcPinFor(home.team && home.team.displayName || "", away.team && away.team.displayName || "", ev.date ? new Date(ev.date).getTime() : 0) : null; /* v106：N69/N71 竞彩钉 */
  const koPast = pinE ? Date.now() - pinE.koMs > 30 * 60 * 1000 : (ev.date ? Date.now() - new Date(ev.date).getTime() > 30 * 60 * 1000 : false); /* v46：已过开赛时间仍未开赛，标待定 */
  const stTxt = isLive ? (clock || "进行中") : (isDone ? "完" : (koPast ? "待定" : "未"));
  const koIsoE = pinE ? pinE.koISO : ev.date;
  const koMsE = koIsoE ? new Date(koIsoE).getTime() : 0;
  const ko = fmtKickoff(koIsoE, stType !== "live");
  const lgShow = pinE ? lgCnCanon(pinE.league) : lgCn;
  const hs = home.score != null ? Number(home.score) : null;
  const as = away.score != null ? Number(away.score) : null;
  const fkey = "espn:" + ev.id;
  const pkE = (typeof favPairKey === "function") ? favPairKey(espnTeamCn(home.team), espnTeamCn(away.team), pinE ? pinE.koMs : (ev.date ? new Date(ev.date).getTime() : 0)) : ""; /* v107：N93 对键取钉定的开球毫秒 */
  const isFav = (typeof favHas === "function") ? favHas(fkey, pkE) : FAV_MATCHES.has(fkey);
  const scHtml = (isLive || isDone) ? `<div class="ls-sc ${isLive ? "live" : ""}">${hs ?? 0}-${as ?? 0}</div>` : `<div class="ls-sc vs">VS</div>`;
  const minNum = monoMin("espn:" + ev.id, san.min != null ? san.min : null) ?? 45; /* v107：N92 分钟数单调守卫（时钟原文仍用源字符串） */
  const lpHtml = isLive ? liveProbBar(minNum, hs, as, 0, 0) : "";
  const cdS = stType === "sched" && !koPast ? fmtCountdown(pinE ? pinE.koISO : ev.date) : "";
  const tagsHtml = jcTagsHtml(home.team && home.team.displayName || "", away.team && away.team.displayName || "") + (isLive ? xcheckMarkHtml(home.team && home.team.displayName || "", away.team && away.team.displayName || "") : ""); /* v152：双源校验标记 */
  return `<div class="ls-card" data-st="${stType}" data-ko="${koMsE || 0}" data-fkey="${fkey}" data-pk="${esc(pkE)}" data-hot="${pinE ? (jcLeagueHot(pinE.league) === "1" ? "1" : "0") : (HOT.includes(lg.id) ? "1" : "0")}" data-th="${esc(espnTeamCn(home.team))}" data-ta="${esc(espnTeamCn(away.team))}" onclick="openEspnMatch('${lg.slug}','${esc(ev.id)}','${esc(lg.cn)}')">
    <div class="ls-top">
      <div class="l"><span class="lg">${esc(lgShow)}</span><span class="ko">${esc(ko)}</span></div>
      <div class="st ${isLive ? "live" : ""}">${esc(stTxt)}</div>
      <div class="r"><span class="ls-tag">详情</span></div>
    </div>
    <div class="ls-mid">
      <button class="ls-star ${isFav ? "on" : ""}" onclick="event.stopPropagation();toggleFav('${fkey}',this,'${esc(pkE)}')" title="关注">${isFav ? "★" : "☆"}</button>
      <div class="ls-tm h">${(home.team && home.team.logo) ? `<img class="tlogo" src="${esc(home.team.logo)}" alt="" loading="lazy" onerror="this.style.display='none'">` : crestImg(home.team && home.team.displayName || "")}<span class="tname">${esc(espnTeamCn(home.team))}</span></div>
      ${scHtml}
      <div class="ls-tm a">${(away.team && away.team.logo) ? `<img class="tlogo" src="${esc(away.team.logo)}" alt="" loading="lazy" onerror="this.style.display='none'">` : crestImg(away.team && away.team.displayName || "")}<span class="tname">${esc(espnTeamCn(away.team))}</span></div>
      <div></div>
    </div>
    <div class="ls-bot">${cdS ? `<span>${esc(cdS)}</span>` : ""}${tagsHtml}</div>
    ${lpHtml}
  </div>`;
}
/* v60：竞彩在售场次在 ESPN 记分板漏回时的补齐卡片（F12）——与 espnCardRow 同壳，便于筛选/关注复用；无 ESPN event id，开不了 ESPN 详情页，点卡片进预测 */
/* v97：竞彩补齐卡的「一级热门」标记此前写死 0——欧联等热门联赛的竞彩场次在 ESPN 分支
   渲染时是热门（data-hot=1），落到补齐卡却变非热门，点「一级热门」会把同一批场次滤掉 */
/* v104：N61 热门判定全站统一口径——按联赛身份（LG 查表）定热门：中文名（经 lgCnCanon）优先，英文名/别名兜底；
   BSD/AF/ESPN 按 id、SS/TSDB/SStats/竞彩补齐卡按名，最终都收敛到同一 HOT 集合，两列表不再互相矛盾 */
function jcLeagueHot(lgName) {
  const cn = lgCnCanon(lgName);
  for (const id in LG) { if (LG[id].cn === cn) return HOT.includes(Number(id)) ? "1" : "0"; }
  const low = String(lgName || "").trim().toLowerCase();
  if (low) for (const id in LG) { const L = LG[id]; if ((L.en || "").toLowerCase() === low || (L.aliases || []).some(a => String(a).toLowerCase() === low)) return HOT.includes(Number(id)) ? "1" : "0"; }
  return "0";
}
function jcLiveRow(m) {
  const enH = jcEnName(m.home), enA = jcEnName(m.away);
  const tags = jcTagsHtml(enH, enA);
  const koMs = jcKickoffMs(m);
  const koPast = koMs ? Date.now() - koMs > 30 * 60 * 1000 : false;
  const cdS = (!koPast && koMs) ? fmtCountdown(new Date(koMs).toISOString()) : "";
  const fk = "jc:" + m.code;
  const pkJ = (typeof favPairKey === "function") ? favPairKey(m.home, m.away, koMs) : ""; /* v106：N74 收藏对键 */
  const isFav = (typeof favHas === "function") ? favHas(fk, pkJ) : FAV_MATCHES.has(fk);
  return `<div class="ls-card" data-st="sched" data-ko="${koMs || 0}" data-fkey="${esc(fk)}" data-pk="${esc(pkJ)}" data-hot="${jcLeagueHot(m.league)}" data-th="${esc(m.home)}" data-ta="${esc(m.away)}" data-code="${esc(m.code)}" onclick="predictJCByCode('${esc(m.code)}')">
    <div class="ls-top">
      <div class="l"><span class="code">${esc(m.code)}</span><span class="lg">${esc(lgCnCanon(m.league))}</span><span class="ko">${esc(m.kickoff)}</span></div>
      <div class="st">${koPast ? "待定" : "未"}</div>
      <div class="r"><span class="ls-tag">详情</span></div>
    </div>
    <div class="ls-mid">
      <button class="ls-star ${isFav ? "on" : ""}" onclick="event.stopPropagation();toggleFav('${esc(fk)}',this,'${esc(pkJ)}')" title="关注">${isFav ? "★" : "☆"}</button>
      <div class="ls-tm h">${jcLogo(m.home)}<span class="tname">${jcName(m.home, m.hr, m.hrLg, m.league)}</span></div>
      <div class="ls-sc vs">VS</div>
      <div class="ls-tm a">${jcLogo(m.away)}<span class="tname">${jcName(m.away, m.ar, m.arLg, m.league)}</span></div>
      <div></div>
    </div>
    ${cdS || tags ? `<div class="ls-bot">${cdS ? `<span>${esc(cdS)}</span>` : ""}${tags}</div>` : ""}
  </div>`;
}
async function openEspnMatch(slug, eventId, lgCn) {
  const _from = curView;
  showView("league");
  setTabHighlight(detailTabFromView(_from)); /* v95：F39 详情页亮来源视图标签，不亮「数据」 */
  if ($("backLeague")) $("backLeague").style.display = "none";
  const box = $("leagueDetail");
  box.innerHTML = '<div class="spin">正在从 ESPN 免密钥接口加载比赛详情…</div>';
  try {
    const r = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/summary?event=${encodeURIComponent(eventId)}`, {}, 12000);
    if (!r.ok) throw new Error("ESPN 接口返回 " + r.status);
    const j = await r.json();
    const comp = j.header && j.header.competitions && j.header.competitions[0];
    const h = comp && (comp.competitors || []).find(c => c.homeAway === "home");
    const a = comp && (comp.competitors || []).find(c => c.homeAway === "away");
    const hName = h && h.team ? h.team.displayName : "主队";
    const aName = a && a.team ? a.team.displayName : "客队";
    const stObj = comp && comp.status && comp.status.type;
    const wallDoneE = liveWallDone(comp && comp.date, lgCn); /* v93：F25/⑤ 详情与列表同一完赛口径 */
    const isLive = stObj && stObj.state === "in" && !wallDoneE;
    const isDone = (stObj && stObj.state === "post") || (stObj && stObj.state === "in" && wallDoneE);
    const scoreStr = (isLive || isDone) ? `${h.score ?? 0} : ${a.score ?? 0}` : "VS";
    const ko = comp && comp.date ? new Date(comp.date).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" }) : "";
    let html = `<button class="backbtn" onclick="showView('live')">← 返回比赛</button>
      <div class="dhead">
        <div class="vs">
          <div class="tm"><div class="n">${tnm(hName)}</div></div>
          <div class="mid">${scoreStr}<div class="tm2">${esc(lgCnCanon(lgCn) || slug)}<br>${esc(ko)}<br>${esc(wallDoneE ? "已结束" : ((stObj && stObj.shortDetail) || ""))}</div></div>
          <div class="tm"><div class="n">${tnm(aName)}</div></div>
        </div>
        ${isLive ? `<div style="margin-top:10px;text-align:left">${liveProbBar((sanitizeLive(comp.status.displayClock || "", comp.date ? new Date(comp.date).getTime() : 0).min ?? 45), Number(h.score||0), Number(a.score||0), 0, 0, true)}</div>` : ""}
      </div>`;
    /* v94：F33 首屏先出「计算中」占位、实算返回后再渲染真实数据卡；实算无数据才回落样本估算卡（v66 先出估算再跳变导致首屏双概率） */
    html += `<div id="dtPred-espn-${eventId}" class="card">🔮 预测 — 计算中…</div><div id="dtHist-espn-${eventId}"></div>`;
    /* v200：ESPN 官方真实 xG 对比卡（无数据时函数返回空串）；射门图/热力图插槽先隐藏，异步取到坐标数据再显示，无源自移除 */
    try { html += espnXgCardHtml(j, h, a); } catch (eXg) {}
    try { html += shotMapCardHtml(eventId); } catch (eSm0) {}
    const evs = j.keyEvents || [];
    if (evs.length) {
      /* v43：ESPN 事件原文为英文，改按结构化字段拼中文（球员名保留原文，球队名走 tcn） */
      const evTypeCn = t => ({ "goal": "进球", "yellow-card": "黄牌", "red-card": "红牌", "substitution": "换人", "penalty": "点球", "own-goal": "乌龙球", "penalty-goal": "点球破门", "penalty-missed": "点球罚失", "penalty-saved": "点球扑出" }[(t || "").toLowerCase()] || "");
      const evIcon = t => ({ "goal": "⚽", "yellow-card": "🟨", "red-card": "🟥", "substitution": "🔄", "penalty": "⚽", "own-goal": "⚽", "penalty-goal": "⚽", "penalty-missed": "❌", "penalty-saved": "🧤" }[(t || "").toLowerCase()] || "📌");
      html += `<div class="card"><h3>比赛关键事件（ESPN 免密钥源）</h3>` + evs.map(e => {
        const min = (e.clock && e.clock.displayValue) || "";
        const ty = (e.type && (e.type.type || e.type.text)) || "";
        const tyCn = evTypeCn(ty);
        const pl = (e.participants && e.participants[0] && e.participants[0].athlete && e.participants[0].athlete.displayName) || "";
        const tm = (e.team && e.team.displayName) || "";
        const txt = (tyCn && pl) ? `${esc(pl)}${tm ? `（${esc(tcn(tm))}）` : ""}${tyCn}` : (e.text || (e.type && e.type.text) || "");
        return `<div class="tlrow"><span class="min">${esc(min)}</span><span class="evic">${evIcon(ty)}</span><span class="evtxt">${txt}</span></div>`;
      }).join("") + `</div>`;
    }
    /* v199：文字直播逐条播报（ESPN commentary，含角球/射门/犯规等关键事件之外的完整进程） */
    const cm = j.commentary || [];
    if (Array.isArray(cm) && cm.length) {
      let lastPer = null;
      const rows = cm.map(c => {
        const per = (c.period && c.period.number) || 0;
        const min = (c.clock && c.clock.displayValue) || "";
        const txt = c.text || "";
        const perHdr = per && per !== lastPer ? `<div class="mth-hd">${per === 1 ? "上半场" : per === 2 ? "下半场" : "第" + per + "节"}</div>` : "";
        lastPer = per;
        let icon = "•";
        if (/goal|penalty|score|net/i.test(txt)) icon = "⚽";
        else if (/red card/i.test(txt)) icon = "🟥";
        else if (/yellow card|booked/i.test(txt)) icon = "🟨";
        else if (/corner/i.test(txt)) icon = "🚩";
        else if (/shot|attempt|header|volley/i.test(txt)) icon = "🎯";
        else if (/substitut|replac/i.test(txt)) icon = "🔄";
        else if (/kickoff|begins|half-time|full-time|end of/i.test(txt)) icon = "⏱️";
        return `${perHdr}<div class="tlrow"><span class="min">${esc(min)}</span><span class="evic">${icon}</span><span class="evtxt">${esc(txt)}</span></div>`;
      }).join("");
      html += `<div class="card"><h3>📻 文字直播 · 逐条播报 <span class="note" style="font-weight:400">（ESPN 英文源 · 共 ${cm.length} 条）</span></h3><div style="max-height:440px;overflow:auto">${rows}</div></div>`;
    }
    const bs = j.boxscore && j.boxscore.teams;
    /* v44：技术统计卡常驻——无 boxscore（如未开赛）时也显示空态，而不是整个区消失 */
    let statRows = "";
    if (Array.isArray(bs) && bs.length === 2) {
      /* v43：ESPN 低级别联赛常无真实统计（全 0），双边为 0 的行不展示；一行有效数据都没有时给空态，避免“射门 0-0”误导 */
      const statCn = { "Fouls": "犯规", "Yellow Cards": "黄牌", "Red Cards": "红牌", "Offsides": "越位", "Corner Kicks": "角球", "Saves": "扑救", "Possession": "控球率", "SHOTS": "射门", "ON GOAL": "射正", "On Target %": "射正率", "Penalty Goals": "点球进球", "Penalty Kicks Taken": "点球数", "Passes": "传球", "Pass Accuracy": "传球成功率", "Duels Won": "对抗成功", "Tackles": "抢断", "Interceptions": "拦截", "Clearances": "解围", "Crosses": "传中", "Free Kicks": "任意球", "Goal Kicks": "球门球", "Throw Ins": "界外球", "Hit Woodwork": "中框" };
      const isZero = v => v == null || ["0", "0.0", "0.00", "0%", "-", ""].includes(String(v).trim());
      const hSt = bs[0].statistics || [], aSt = bs[1].statistics || [];
      statRows = hSt.map((st, idx) => {
        const av = aSt[idx] ? aSt[idx].displayValue : "-";
        if (isZero(st.displayValue) && isZero(av)) return "";
        const lb = statCn[st.label || st.name] || (st.label || st.name);
        return `<div class="kv"><span>${esc(lb)}</span><b>${esc(st.displayValue)} vs ${esc(av)}</b></div>`;
      }).filter(Boolean).slice(0, 12).join("");
    }
    html += `<div class="card"><h3>技术统计</h3>${statRows || `<div class="empty">暂无技术统计（ESPN 暂未提供本场数据）。</div>`}</div>`;
    /* v43：ESPN 详情补阵容与交锋（summary 自带 rosters / seasonseries，此前未渲染）
       v93（F24d）：阵容按队名校验归属——只渲染队名与本场两队一致的一侧，上游串队数据直接丢弃，不显示 */
    const rosters = j.rosters || [];
    const matchedRosters = (Array.isArray(rosters) ? rosters : []).map(rt => {
      const tn = normTN(rt.team && (rt.team.displayName || rt.team.name || ""));
      const side = tn === normTN(hName) ? "home" : tn === normTN(aName) ? "away" : null;
      return side ? { rt, side } : null;
    }).filter(Boolean).sort((x, y) => (x.side === "home" ? 0 : 1) - (y.side === "home" ? 0 : 1));
    if (matchedRosters.length) {
      const col = ({ rt }) => {
        const starters = (rt.roster || []).filter(p => p.starter);
        const subs = (rt.roster || []).filter(p => !p.starter);
        const nm = p => (p.athlete && (p.athlete.shortName || p.athlete.displayName)) || "";
        const pos = p => (p.position && p.position.abbreviation) || "";
        const line = p => `<div class="pl">${p.jersey ?? ""} ${esc(nm(p))} <span style="color:var(--mut)">${esc(pos(p))}</span></div>`;
        /* v44：ESPN 对未开赛场次常不标 starter（全员都在替补列），此时不分首发/替补、整队标“首发未公布” */
        const body = starters.length ? starters.map(line).join("") + (subs.length ? `<div style="color:var(--mut);font-size:11px;margin-top:6px">替补</div>` + subs.map(line).join("") : "") : `<div style="color:var(--mut);font-size:11px;margin:2px 0 4px">首发未公布</div>` + (rt.roster || []).map(line).join("");
        return `<div class="lucol"><div style="font-weight:700;margin-bottom:2px">${esc(tcn(rt.team && rt.team.displayName || ""))}</div>${body}</div>`;
      };
      html += `<div class="card"><h3>首发阵容</h3><div class="lucols">${matchedRosters.map(col).join("")}</div></div>`;
    }
    if (!isLive && !isDone && !html.includes("首发阵容")) { html += `<div class="card"><h3>首发阵容</h3><div class="empty">首发阵容将于开赛前公布。</div></div>`; } /* v107：N95 ESPN 未开赛详情补阵容空态 */
    const ss = (j.seasonseries || []).find(x => x && x.type === "head-to-head");
    if (ss && Array.isArray(ss.events) && ss.events.length) {
      const srows = ss.events.slice(0, 5).map(ev2 => {
        const cs = (ev2.competitors || []);
        const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1];
        if (!hh || !aa) return "";
        const dt = (ev2.date || "").slice(0, 10);
        const sc = (hh.score != null && aa.score != null) ? `${hh.score}:${aa.score}` : "";
        return `<div class="fxrow"><span class="dt">${esc(dt)}</span><span class="vs">${esc(tcn(hh.team && hh.team.displayName || ""))} vs ${esc(tcn(aa.team && aa.team.displayName || ""))}</span><span class="rs">${esc(sc)}</span></div>`;
      }).filter(Boolean).join("");
      if (srows) html += `<div class="card"><h3>历史交锋</h3>${srows}</div>`;
    }
    box.innerHTML = html;
    /* v200：射门图/热力图异步加载（Cloudflare 代理或 Actions 静态 JSON），无数据自动移除卡片 */
    try { const _smP = initShotMapSlot(eventId, slug, { homeName: hName, awayName: aName, date: comp && comp.date ? String(comp.date).slice(0, 10) : "" }); if (_smP && _smP.catch) _smP.catch(() => {}); } catch (eSm) {}
    detailAutoPred(`dtPred-espn-${eventId}`, hName, aName, lgCn, comp && comp.date ? new Date(comp.date).getTime() : 0);
  } catch (e) {
    const hit = (ESPN_CACHE.items || []).find(it => it.ev && String(it.ev.id) === String(eventId));
    if (hit) {
      const comp = hit.ev.competitions && hit.ev.competitions[0];
      const cs = (comp && comp.competitors) || [];
      const h = cs.find(c => c.homeAway === "home") || cs[0], a = cs.find(c => c.homeAway === "away") || cs[1];
      const hName = (h && h.team && h.team.displayName) || "主队";
      const aName = (a && a.team && a.team.displayName) || "客队";
      const sc = (h && h.score != null && a && a.score != null) ? `${h.score} : ${a.score}` : "VS";
      box.innerHTML = `<button class="backbtn" onclick="showView('live')">← 返回比赛</button>
        <div class="dhead"><div class="vs">
          <div class="tm">${crestImg(hName)}<div class="n">${tnm(hName)}</div></div>
          <div class="mid">${esc(sc)}<div class="tm2">${esc(lgCnCanon(lgCn) || slug)}<br>${esc((hit.ev.date || "").slice(0, 10))}</div></div>
          <div class="tm">${crestImg(aName)}<div class="n">${tnm(aName)}</div></div>
        </div></div>
        <div id="dtPred-espn-${eventId}" class="card">🔮 预测 — 计算中…</div>
        ${dsMatchInsightsHtml(hName, aName, lgCn)}
        <div class="note" style="margin-top:8px">注：ESPN 实时事件接口当前受浏览器跨域限制，已自动切换站内 Elo / 国际盘口 / DS 攻防模型展示。</div>`;
      detailAutoPred(`dtPred-espn-${eventId}`, hName, aName, lgCn, hit.ev.date ? new Date(hit.ev.date).getTime() : 0);
      return;
    }
    box.innerHTML = `<button class="backbtn" onclick="showView('live')">← 返回比赛</button><div class="empty">详情暂不可用（${esc(e.message)}），已记录待同步。</div>`;
  }
}
/* OpenLigaDB（ODbL 1.0 开放授权免密钥兜底：德甲 bl1 / 德乙 bl2） */
async function loadOpenLigaDB(id, lg) {
  const code = id === 78 ? "bl1" : (id === 79 ? "bl2" : null);
  if (!code) return null;
  const yr = new Date().getMonth() >= 6 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const [tbl, mxs] = await Promise.all([
    fetchT(`https://api.openligadb.de/getbltable/${code}/${yr}`, {}, 9000).then(r => r.ok ? r.json() : []).catch(() => []),
    fetchT(`https://api.openligadb.de/getmatchdata/${code}`, {}, 9000).then(r => r.ok ? r.json() : []).catch(() => [])
  ]);
  if (!Array.isArray(tbl) || !tbl.length) return null;
  const standings = tbl.map((t, i) => ({
    position: i + 1, team_name: t.shortName || t.teamName || "",
    played: t.matches || 0, won: t.won || 0, drawn: t.draw || 0, lost: t.lost || 0,
    gf: t.goals || 0, ga: t.opponentGoals || 0, gd: t.goalDiff || 0, pts: t.points || 0, form: ""
  }));
  const recent = [], upcoming = [];
  (Array.isArray(mxs) ? mxs : []).forEach(m => {
    const dt = (m.matchDateTimeUTC || m.matchDateTime || "").slice(0, 10);
    const tm = (m.matchDateTimeUTC || m.matchDateTime || "").slice(11, 16);
    const h = m.team1 && (m.team1.shortName || m.team1.teamName) || "";
    const a = m.team2 && (m.team2.shortName || m.team2.teamName) || "";
    const finRes = (m.matchResults || []).find(x => x.resultTypeID === 2) || (m.matchResults || [])[0];
    const rec = { date: dt, time: tm, round: (m.group && m.group.groupName) || "", home: h, away: a };
    if (m.matchIsFinished && finRes) { rec.hg = finRes.pointsTeam1; rec.ag = finRes.pointsTeam2; recent.push(rec); }
    else upcoming.push(rec);
  });
  return renderOpenFootballLeague(id, lg, { season: `${yr}-${String(yr+1).slice(2)}`, standings, recent, upcoming }, "实时", "OpenLigaDB (ODbL)");
}

function espnXcheckItem(it) {
  try {
    const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return null;
    const cs = comp.competitors || [];
    const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1];
    if (!hh || !aa || !hh.team || !aa.team) return null;
    return { src: "ESPN", home: hh.team.displayName || "", away: aa.team.displayName || "", score: [hh.score != null ? Number(hh.score) : null, aa.score != null ? Number(aa.score) : null], lg: it.lg.cn, time: it.ev.date };
  } catch (e) { return null; }
}
function initLiveLayout() {
  let mode = "ds";
  try { mode = localStorage.getItem("fp3_layout") || "ds"; } catch (e) {}
  document.body.classList.toggle("ds-mode", mode === "ds");
  const btn = $("btnLayoutMode");
  if (btn) {
    btn.classList.toggle("on", mode === "ds");
    btn.textContent = mode === "ds" ? "📋 DS列表" : "🗂 卡片视图";
  }
}
function toggleLiveLayout() {
  const isDs = document.body.classList.contains("ds-mode");
  const next = isDs ? "card" : "ds";
  try { localStorage.setItem("fp3_layout", next); } catch (e) {}
  initLiveLayout();
}
function enrichDsRows(box) {
  if (!box) return;
  box.querySelectorAll(".ls-card").forEach(card => {
    if (card.dataset.dsEnriched) return;
    card.dataset.dsEnriched = "1";
    const st = card.dataset.st || "";
    const bot = card.querySelector(".ls-bot");
    if (st === "live") {
      const stEl = card.querySelector(".ls-top .st");
      const m = stEl ? (stEl.textContent || "").match(/(\d+)/) : null;
      const min = m ? Math.min(90, Math.max(1, parseInt(m[1], 10))) : (/HT|中场/.test(stEl ? stEl.textContent : "") ? 45 : 30);
      const pct = Math.round((min / 90) * 100);
      const tl = `<span class="ds-tline" title="比赛进程 ${min}'"><span class="ds-pitch"><i style="width:${pct}%"></i></span><span>${min}'</span></span>`;
      if (bot) bot.insertAdjacentHTML("afterbegin", tl);
    }
    const code = card.dataset.code || "";
    const ana = code
      ? `<span class="ds-act-ana" onclick="event.stopPropagation();predictJCByCode('${esc(code)}')">析</span>`
      : `<span class="ds-act-ana">析</span>`;
    if (bot) bot.insertAdjacentHTML("beforeend", ana);
  });
}
function sortLiveGroupsByImportance(box) {
  if (!box) return;
  const heads = [...box.querySelectorAll(":scope > .lghead")];
  const LG_PRIO = [
    "世界杯","欧洲杯","美洲杯","亚洲杯","非洲杯","世俱杯","世预赛","欧国联","女足世界杯","奥运会",
    "欧冠","欧联","欧协联","亚冠","亚冠二级","解放者杯","南美杯","中北美冠",
    "英超","西甲","意甲","德甲","法甲",
    "荷甲","葡超","比甲","土超","苏超","英冠","德乙","西乙","意乙","法乙","荷乙","希腊超","瑞士超","奥甲","丹超","瑞典超","挪超","俄超","捷克甲","波兰甲","波兰超",
    "中超","日职联","日职","韩K联","韩职","澳超","沙特联","美职联","美职","巴甲","阿甲","墨超","日乙","日职乙"
  ];
  const lgRank = title => {
    const t = String(title || "");
    let r = 999;
    for (let i = 0; i < LG_PRIO.length; i++) {
      if (t.includes(LG_PRIO[i])) { r = i; break; }
    }
    if (/女足|U\d+|青年|友谊|丙|丁|业余/.test(t)) r += 200;
    return r;
  };
  /* 底层硬性优先级（不可改动）：0=竞+北，1=仅竞，2=仅北，3=普通；同档内按国际赛事知名度排序 */
  const cardLotteryTier = c => {
    const k = (c.dataset.th || "") + "|" + (c.dataset.ta || "");
    const hasJc = !!c.querySelector(".sq:not(.bd)") || !!(typeof JC_TAGS !== "undefined" && JC_TAGS[k]);
    const hasBd = !!c.querySelector(".sq.bd") || !!(typeof BD_TAGS !== "undefined" && BD_TAGS[k]);
    if (hasJc && hasBd) return 0;
    if (hasJc) return 1;
    if (hasBd) return 2;
    return 3;
  };
  const groups = heads.map(h => {
    const cards = [];
    let n = h.nextElementSibling;
    while (n && !n.classList.contains("lghead") && (n.classList.contains("ls-card") || n.classList.contains("match"))) {
      cards.push(n);
      n = n.nextElementSibling;
    }
    cards.sort((a, b) => cardLotteryTier(a) - cardLotteryTier(b));
    const tier = cards.length ? Math.min(...cards.map(cardLotteryTier)) : 3;
    const rank = lgRank(h.textContent);
    return { type: "group", h, cards, tier, rank };
  });
  const notes = [...box.querySelectorAll(":scope > p.note")];
  const grouped = new Set();
  groups.forEach(g => g.cards.forEach(c => grouped.add(c)));
  const orphans = [...box.children]
    .filter(el => !grouped.has(el) && !el.classList.contains("lghead") && !notes.includes(el))
    .map(c => {
      const lgEl = c.querySelector(".ls-top .lg");
      const rank = lgEl ? lgRank(lgEl.textContent) : (c.classList.contains("empty") ? -1 : 999);
      const tier = c.classList.contains("empty") ? -1 : cardLotteryTier(c);
      return { type: "orphan", c, tier, rank };
    });
  /* 正在进行底层排序：有竞+北置顶 → 有竞 → 有北 → 普通，同档内严格按国际赛事重点/知名度排序 */
  const units = [...orphans, ...groups];
  units.sort((a, b) => a.tier - b.tier || a.rank - b.rank);
  const frag = document.createDocumentFragment();
  units.forEach(u => {
    if (u.type === "orphan") {
      frag.appendChild(u.c);
    } else {
      frag.appendChild(u.h);
      u.cards.forEach(c => frag.appendChild(c));
    }
  });
  notes.forEach(p => frag.appendChild(p));
  box.innerHTML = "";
  box.appendChild(frag);
}
async function loadLive() {
  const box = $("liveList");
  const fast = (p, fb) => Promise.race([Promise.resolve(p).catch(() => fb), new Promise(r => setTimeout(() => r(fb), 3500))]);
  if (!getBsdKey() && !hasKey()) {
    try {
      const [, , items, ssRaw, tsdbRaw, sstatsRaw, lx] = await Promise.all([
        fast(loadJcTags(), null),
        fast(typeof loadJC === "function" ? loadJC() : null, null),
        fast(fetchEspnBoard(false), []),
        fast(fetchSportScore(), []),
        fast(fetchTsdb(), []),
        fast(fetchSstats(), []),
        fast(fetchLiveExtra(), null)
      ]);
      const liveItems = items.filter(it => it.ev.status && it.ev.status.type && it.ev.status.type.state === "in" && sanitizeLive(it.ev.status.displayClock || "", it.ev.date ? new Date(it.ev.date).getTime() : 0).live && !liveWallDone(it.ev.date, it.lg.cn));
      let ssLive = [];
      try {
        const seenSS = new Set();
        liveItems.forEach(it => { const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return; const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1]; if (hh && aa && hh.team && aa.team) liteSeedKeys(seenSS, it.lg.cn, hh.team.displayName, aa.team.displayName, it.ev.date); });
        ssLive = ssPick(ssRaw || [], "live", seenSS);
      } catch (e) {}
      let tsdbLive = [];
      try {
        const seenT = new Set();
        liveItems.forEach(it => { const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return; const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1]; if (hh && aa && hh.team && aa.team) liteSeedKeys(seenT, it.lg.cn, hh.team.displayName, aa.team.displayName, it.ev.date); });
        ssLive.forEach(m => ssAllKeys(m).forEach(k => seenT.add(k)));
        tsdbLive = tsdbPick(tsdbRaw || [], "live", seenT);
      } catch (e) {}
      let sstatsLive = [];
      try {
        const seenS = new Set();
        liveItems.forEach(it => { const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return; const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1]; if (hh && aa && hh.team && aa.team) liteSeedKeys(seenS, it.lg.cn, hh.team.displayName, aa.team.displayName, it.ev.date); });
        ssLive.forEach(m => ssAllKeys(m).forEach(k => seenS.add(k)));
        tsdbLive.forEach(m => tsdbAllKeys(m).forEach(k => seenS.add(k)));
        sstatsLive = sstatsPick(sstatsRaw || [], "live", seenS);
      } catch (e) {}
      try {
        const _prim = [], _cand = [];
        liveItems.forEach(it => { const x = espnXcheckItem(it); if (x) { _prim.push(x); _cand.push(x); } });
        ssLive.forEach(m => _prim.push({ src: "SportScore", home: m.home, away: m.away, score: [m.home_score, m.away_score], lg: ssCompCn(m), time: m.time }));
        tsdbLive.forEach(m => _prim.push({ src: "TheSportsDB", home: m.home, away: m.away, score: [m.hs, m.as], lg: lgCnCanon(TSDB_LG_CN[m.leagueId] || m.league || ""), time: m.time }));
        sstatsLive.forEach(m => _prim.push({ src: "SportStatsAPI", home: m.home, away: m.away, score: [m.hs, m.as], lg: sstatsLgCn(m), time: m.time }));
        (ssRaw || []).filter(m => m && m.status === "live" && m.home && m.away).forEach(m => _cand.push({ src: "SportScore", home: m.home, away: m.away, score: [m.home_score, m.away_score], lg: ssCompCn(m), time: m.time }));
        xcheckRun(_prim, _cand);
      } catch (e) {}
      let liveExtra = [];
      try {
        const lxSeen = new Set();
        liveItems.forEach(it => { const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return; const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1]; if (hh && aa && hh.team && aa.team) ssKeysOf(hh.team.displayName, aa.team.displayName).forEach(k => lxSeen.add(k)); });
        ssLive.forEach(m => ssKeysOf(m.home, m.away).forEach(k => lxSeen.add(k)));
        tsdbLive.forEach(m => ssKeysOf(m.home, m.away).forEach(k => lxSeen.add(k)));
        sstatsLive.forEach(m => ssKeysOf(m.home, m.away).forEach(k => lxSeen.add(k)));
        liveExtra = ((lx && lx.matches) || []).filter(m => m && m.home && m.away && !ssKeysOf(m.home, m.away).some(k => lxSeen.has(k)));
      } catch (e) {}
      const totalLive = liveItems.length + ssLive.length + tsdbLive.length + sstatsLive.length + liveExtra.length;
      const srcTxt = "ESPN 免密钥" + (ssLive.length ? " + SportScore" : "") + (tsdbLive.length ? " + TheSportsDB" : "") + (sstatsLive.length ? " + SportStatsAPI" : "") + (liveExtra.length ? " + 雷速/DS找回" : "");
      LIVE_SRC_TXT = srcTxt;
      /* v107：N91 此处不再直接写 liveCount（计数由 applyLiveFilters 从 DOM 回填） */
      box.innerHTML = totalLive
        ? (liveItems.length ? espnGroupsHtml(liveItems) : "") + (ssLive.length ? ssGroupsHtml(ssLive) : "") + (tsdbLive.length ? tsdbGroupsHtml(tsdbLive) : "") + (sstatsLive.length ? sstatsGroupsHtml(sstatsLive) : "") + (liveExtra.length ? liveExtraGroupsHtml(liveExtra) : "") + `<p class="note" style="margin-top:6px">免密钥模式：数据源 ESPN（延迟约 1–2 分钟）${ssLive.length ? " + SportScore（长尾联赛补充）" : ""}${tsdbLive.length ? " + TheSportsDB（长尾联赛补充）" : ""}${sstatsLive.length ? " + SportStatsAPI（长尾联赛补充）" : ""}${liveExtra.length ? ` + ${liveExtra.length} 场由 10 分钟交叉巡检找回` : ""}；填入 BSD Token 可解锁 7,500 次/天全量秒级直播。</p>`
        : `<div class="empty">当前暂无进行中的比赛。<br><span class="note">可查看下方今日赛程，或在「⚙️ 接口设置」中填入免费 BSD Token 解锁全球 100+ 联赛实时直播。</span></div>`;
      sortLiveGroupsByImportance(box);
      enrichDsRows(box);
      LIVE_TOTAL_N = box.querySelectorAll('.ls-card[data-st="live"], .match[data-st="live"]').length;
      applyLiveFilters();
    } catch (e) {
      box.innerHTML = keySetupHtml();
    }
    return;
  }
  let bsd = null, bsdFailed = false;
  if (getBsdKey() && BSD_OK !== false) {
    try { bsd = await loadLiveBSD(); BSD_OK = true; } catch (e) { BSD_OK = false; bsdFailed = true; }
  }
  if (hasKey() && !AF_LIVE_DEAD && Date.now() - AF_LIVE_AT > 30 * 60 * 1000) {
    try { AF_LIVE_CACHE = await api("/fixtures?live=all", 45 * 1000); AF_LIVE_AT = Date.now(); }
    catch (e) { if (e.message === "NO_KEY" && !getBsdKey()) { box.innerHTML = keySetupHtml(); $("todayList").innerHTML = ""; return; } AF_LIVE_DEAD = true; }
  }
  try { return await loadLiveInner(box, bsd, bsdFailed); } catch (e) {
    box.innerHTML = `<div class="empty">实时比赛加载失败：${esc(e.message || "未知错误")}<br><button class="btn ghost" onclick="loadLive()">重试</button></div>`;
    if (LIVE_RETRY_N < 3) { const wait = [5000, 15000, 30000][LIVE_RETRY_N]; LIVE_RETRY_N++; setTimeout(() => { if ($("view-live").style.display !== "none") loadLive(); }, wait); }
  }
}
async function loadLiveInner(box, bsd, bsdFailed) {
  const af = AF_LIVE_CACHE || [];
  /* v94：F28/F29/F35 先暖竞彩联赛覆盖图谱（loadJC 本地文件，廉价），供 bsdLgCn 覆盖 BSD 错标
     与同队冲突仲裁；ESPN 图谱由下方 fetchEspnBoard（espnLive 拉取）构建，渲染前已就绪 */
  if (typeof loadJC === "function") await loadJC().catch(() => {});
  /* v43：BSD 直播端点偶尔会带回未开赛场次（如晚场的女足比赛），正在进行列表与计数只保留进行中；未开赛场次归今日赛程 */
  if (bsd) bsd = bsd.filter(ev => ev.status !== "finished" && ev.status !== "notstarted" && ev.period !== "NS" && sanitizeLive(ev.current_minute != null ? ev.current_minute + "'" : null, ev.event_date ? new Date(ev.event_date).getTime() : 0).live && !liveWallDone(ev.event_date, bsdLgCn(ev, ev.league_name || ""))); /* v45：过滤上游过期直播状态；v93：F25/⑤ 挂钟已完赛同样过滤 */
  const norm = s => teamKeyEn(s); /* v91：与 ssKeysOf 同键（去 FC 后缀/重音），BSD/AF/ESPN 间同场不再因队名写法漏合并 */
  /* 去重用两把钥匙：原始英文名 + 翻译后中文名（BSD 与 ESPN/AF 常给同一球队的不同英文写法，如 Athletic Bilbao 与 Athletic Club、Deportivo Alavés 与 Alavés，raw key 对不上） */
  const normCn = s => (s || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, "").replace(/女足|男足|女子|男子|womens|women|female|femenina|femeni|femen|male/g, ""); /* v44：去重键去掉性别后缀——BSD 女队名常带 Femeni/Women（如 Badalona Femeni→巴达洛纳（女足）），ESPN 同队无后缀，去不掉会把同一场算成两场 */
  const cnKey = (h, a) => normCn(tcn(h)) + "|" + normCn(tcn(a));
  /* v93：BSD/AF/ESPN 间去重键双序播种（F24：主客互换容忍；同联赛同日同对球队即同一场） */
  const bsdKeys = new Set((bsd || []).flatMap(ev => { const h = norm(bsdTeamName(ev, "home")), a = norm(bsdTeamName(ev, "away")); return [h + "|" + a, a + "|" + h]; }));
  const bsdCnKeys = new Set((bsd || []).flatMap(ev => { const h = bsdTeamName(ev, "home"), a = bsdTeamName(ev, "away"); return [cnKey(h, a), cnKey(a, h)]; }));
  const afOnly = af.filter(f => !bsdKeys.has(norm(f.teams.home.name) + "|" + norm(f.teams.away.name)) && !bsdCnKeys.has(cnKey(f.teams.home.name, f.teams.away.name)) && !liveWallDone(f.fixture && f.fixture.date, leagueCN(f.league))); /* v93：F25/⑤ AF 直播场次同样挂钟完赛过滤 */
  let espnLive = [], espnAllLive = [];
  try {
    const items = await fetchEspnBoard(false);
    espnAllLive = items.filter(it => it.ev.status && it.ev.status.type && it.ev.status.type.state === "in" && sanitizeLive(it.ev.status.displayClock || "", it.ev.date ? new Date(it.ev.date).getTime() : 0).live && !liveWallDone(it.ev.date, it.lg.cn)).map(espnXcheckItem).filter(Boolean); /* v152：含将被去重丢弃的同场项，供双源校验 */
    const seen = new Set([...bsdKeys, ...afOnly.flatMap(f => { const h = norm(f.teams.home.name), a = norm(f.teams.away.name); return [h + "|" + a, a + "|" + h]; })]);
    const seenCn = new Set([...bsdCnKeys, ...afOnly.flatMap(f => { const h = f.teams.home.name, a = f.teams.away.name; return [cnKey(h, a), cnKey(a, h)]; })]);
    /* v148：ESPN 去重补分层键（03:31 雷速巡检法乙/荷乙 BSD 与 ESPN 同场双卡4+2组——队名写法各异致英文/中文双键均分裂，L6 首词键可合） */
    const seenLite = new Set();
    try { const _blm = await bsdLeagues().catch(() => ({})); (bsd || []).forEach(ev => { const lid = ev.league_id ?? (ev.league && ev.league.id) ?? 0; liteKeysOf(bsdLgCn(ev, _blm[lid] || ""), bsdTeamName(ev, "home"), bsdTeamName(ev, "away"), ev.event_date).forEach(k => seenLite.add(k)); }); } catch (e) {}
    espnLive = items.filter(it => {
      if (!(it.ev.status && it.ev.status.type && it.ev.status.type.state === "in")) return false;
      if (!sanitizeLive(it.ev.status.displayClock || "", it.ev.date ? new Date(it.ev.date).getTime() : 0).live) return false; /* v45：过滤上游过期直播状态 */
      if (liveWallDone(it.ev.date, it.lg.cn)) return false; /* v93：F25/⑤ 挂钟已完赛同样过滤 */
      const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return false;
      const cs = comp.competitors || [];
      const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1];
      if (!hh || !aa || !hh.team || !aa.team) return false;
      const k = norm(hh.team.displayName) + "|" + norm(aa.team.displayName);
      const kc = cnKey(hh.team.displayName, aa.team.displayName);
      const lk = liteKeysOf(it.lg.cn, hh.team.displayName, aa.team.displayName, it.ev.date);
      if (k === "|" || seen.has(k) || seenCn.has(kc) || lk.some(x => seenLite.has(x))) return false;
      seen.add(k); seenCn.add(kc); lk.forEach(x => seenLite.add(x));
      return true;
    });
  } catch (e) {}
  /* v107：N84 跨源同队同日冲突守卫的主源表（BSD + AF + ESPN） */
  const _tdPrim = [];
  (bsd || []).forEach(ev => _tdPrim.push({ h: bsdTeamName(ev, "home"), a: bsdTeamName(ev, "away"), t: ev.event_date ? new Date(ev.event_date).getTime() : 0 }));
  afOnly.forEach(f => _tdPrim.push({ h: f.teams.home.name, a: f.teams.away.name, t: f.fixture && f.fixture.date ? new Date(f.fixture.date).getTime() : 0 }));
  espnLive.forEach(it => { const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return; const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1]; if (hh && aa && hh.team && aa.team) _tdPrim.push({ h: hh.team.displayName, a: aa.team.displayName, t: it.ev.date ? new Date(it.ev.date).getTime() : 0 }); });
  /* v79：SportScore 补充 BSD/AF/ESPN 均无覆盖的长尾联赛直播（印尼超/印尼丁/柬杯/老甲A/女足等） */
  let ssLive = [];
  const bsdLgMap = await bsdLeagues().catch(() => ({})); /* v85：播种分层键需 BSD 联赛中文名，三个 try 块共用 */
  try {
    const seenSS = new Set();
    (bsd || []).forEach(ev => { const lid = ev.league_id ?? (ev.league && ev.league.id) ?? 0; liteSeedKeys(seenSS, bsdLgCn(ev, bsdLgMap[lid] || ""), bsdTeamName(ev, "home"), bsdTeamName(ev, "away"), ev.event_date); });
    afOnly.forEach(f => liteSeedKeys(seenSS, leagueCN(f.league), f.teams.home.name, f.teams.away.name, f.fixture && f.fixture.date));
    espnLive.forEach(it => { const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return; const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1]; if (hh && aa && hh.team && aa.team) liteSeedKeys(seenSS, it.lg.cn, hh.team.displayName, aa.team.displayName, it.ev.date); });
    ssLive = dropTeamDayClash(ssPick(await fetchSportScore(), "live", seenSS), _tdPrim);
  } catch (e) {}
  /* v80：TheSportsDB 再补充（SportScore 之后仍未覆盖的长尾场次；自建去重键集合） */
  let tsdbLive = [];
  try {
    const seenT = new Set();
    (bsd || []).forEach(ev => { const lid = ev.league_id ?? (ev.league && ev.league.id) ?? 0; liteSeedKeys(seenT, bsdLgCn(ev, bsdLgMap[lid] || ""), bsdTeamName(ev, "home"), bsdTeamName(ev, "away"), ev.event_date); });
    afOnly.forEach(f => liteSeedKeys(seenT, leagueCN(f.league), f.teams.home.name, f.teams.away.name, f.fixture && f.fixture.date));
    espnLive.forEach(it => { const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return; const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1]; if (hh && aa && hh.team && aa.team) liteSeedKeys(seenT, it.lg.cn, hh.team.displayName, aa.team.displayName, it.ev.date); });
    ssLive.forEach(m => ssAllKeys(m).forEach(k => seenT.add(k)));
    tsdbLive = dropTeamDayClash(tsdbPick(await fetchTsdb(), "live", seenT), _tdPrim);
  } catch (e) {}
  /* v81：SportStatsAPI 再补充（TSDB 之后仍未覆盖的长尾场次） */
  let sstatsLive = [];
  try {
    const seenS = new Set();
    (bsd || []).forEach(ev => { const lid = ev.league_id ?? (ev.league && ev.league.id) ?? 0; liteSeedKeys(seenS, bsdLgCn(ev, bsdLgMap[lid] || ""), bsdTeamName(ev, "home"), bsdTeamName(ev, "away"), ev.event_date); });
    afOnly.forEach(f => liteSeedKeys(seenS, leagueCN(f.league), f.teams.home.name, f.teams.away.name, f.fixture && f.fixture.date));
    espnLive.forEach(it => { const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return; const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1]; if (hh && aa && hh.team && aa.team) liteSeedKeys(seenS, it.lg.cn, hh.team.displayName, aa.team.displayName, it.ev.date); });
    ssLive.forEach(m => ssAllKeys(m).forEach(k => seenS.add(k)));
    tsdbLive.forEach(m => tsdbAllKeys(m).forEach(k => seenS.add(k)));
    sstatsLive = dropTeamDayClash(sstatsPick(await fetchSstats(), "live", seenS), _tdPrim);
  } catch (e) {}
  /* v152：双源交叉校验（有 Key 分支）——渲染前登记标记；校验方 BSD/ESPN/SportScore，AF 缓存 5 分钟内才参与（其直播缓存最长 30 分钟，滞后比分会误标待核） */
  try {
    const _prim = [], _cand = [];
    (bsd || []).forEach(ev => { const x = { src: "BSD", home: bsdTeamName(ev, "home"), away: bsdTeamName(ev, "away"), score: [ev.home_score, ev.away_score], lg: bsdLgCn(ev, bsdLgMap[ev.league_id ?? (ev.league && ev.league.id) ?? 0] || ""), time: ev.event_date }; _prim.push(x); _cand.push(x); });
    afOnly.forEach(f => _prim.push({ src: "API-Football", home: f.teams.home.name, away: f.teams.away.name, score: [f.goals.home, f.goals.away], lg: leagueCN(f.league), time: f.fixture.date }));
    if (AF_LIVE_AT && Date.now() - AF_LIVE_AT < 5 * 60 * 1000) af.filter(f => LIVE_ST.includes(f.fixture.status.short)).forEach(f => _cand.push({ src: "API-Football", home: f.teams.home.name, away: f.teams.away.name, score: [f.goals.home, f.goals.away], lg: leagueCN(f.league), time: f.fixture.date }));
    espnLive.forEach(it => { const x = espnXcheckItem(it); if (x) _prim.push(x); });
    espnAllLive.forEach(x => _cand.push(x));
    ssLive.forEach(m => _prim.push({ src: "SportScore", home: m.home, away: m.away, score: [m.home_score, m.away_score], lg: ssCompCn(m), time: m.time }));
    tsdbLive.forEach(m => _prim.push({ src: "TheSportsDB", home: m.home, away: m.away, score: [m.hs, m.as], lg: lgCnCanon(TSDB_LG_CN[m.leagueId] || m.league || ""), time: m.time }));
    sstatsLive.forEach(m => _prim.push({ src: "SportStatsAPI", home: m.home, away: m.away, score: [m.hs, m.as], lg: sstatsLgCn(m), time: m.time }));
    (await fetchSportScore()).filter(m => m && m.status === "live" && m.home && m.away).forEach(m => _cand.push({ src: "SportScore", home: m.home, away: m.away, score: [m.home_score, m.away_score], lg: ssCompCn(m), time: m.time }));
    xcheckRun(_prim, _cand);
  } catch (e) {}
  let liveExtra = [];
  try {
    const lxSeen2 = new Set();
    (bsd || []).forEach(ev => ssKeysOf(bsdTeamName(ev, "home"), bsdTeamName(ev, "away")).forEach(k => lxSeen2.add(k)));
    afOnly.forEach(f => ssKeysOf(f.teams.home.name, f.teams.away.name).forEach(k => lxSeen2.add(k)));
    espnLive.forEach(it => { const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return; const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1]; if (hh && aa && hh.team && aa.team) ssKeysOf(hh.team.displayName, aa.team.displayName).forEach(k => lxSeen2.add(k)); });
    ssLive.forEach(m => ssKeysOf(m.home, m.away).forEach(k => lxSeen2.add(k)));
    tsdbLive.forEach(m => ssKeysOf(m.home, m.away).forEach(k => lxSeen2.add(k)));
    sstatsLive.forEach(m => ssKeysOf(m.home, m.away).forEach(k => lxSeen2.add(k)));
    const lx2 = await fetchLiveExtra();
    liveExtra = ((lx2 && lx2.matches) || []).filter(m => m && m.home && m.away && !ssKeysOf(m.home, m.away).some(k => lxSeen2.has(k)));
  } catch (e) {}
  const n = (bsd ? bsd.length : 0) + afOnly.length + espnLive.length + ssLive.length + tsdbLive.length + sstatsLive.length + liveExtra.length;
  const srcs = [];
  if (bsd) srcs.push("BSD");
  if (af.length) srcs.push("API-Football");
  if (espnLive.length) srcs.push("ESPN");
  if (ssLive.length) srcs.push("SportScore");
  if (tsdbLive.length) srcs.push("TheSportsDB");
  if (sstatsLive.length) srcs.push("SportStatsAPI");
  if (liveExtra.length) srcs.push("雷速/DS找回");
  LIVE_SRC_TXT = srcs.join(" + "); /* v107：N91 此处不再直接写 liveCount（计数由 applyLiveFilters 从 DOM 回填） */
  if (afOnly.length) { const ckP = refreshAfLiveStats(afOnly).catch(() => {}); if (afOnly.some(f => !(f.fixture.id in AF_CK))) await ckP; }
  let html = "";
  if (bsd && bsd.length) { await refreshBsdLiveStats(bsd).catch(() => {}); html += await bsdGroupsHtml(bsd).catch(() => ""); }
  if (afOnly.length) html += groupByLeague(afOnly, "live");
  if (espnLive.length) html += espnGroupsHtml(espnLive);
  if (ssLive.length) html += ssGroupsHtml(ssLive);
  if (tsdbLive.length) html += tsdbGroupsHtml(tsdbLive);
  if (sstatsLive.length) html += sstatsGroupsHtml(sstatsLive);
  if (liveExtra.length) html += liveExtraGroupsHtml(liveExtra);
  if (!html) {
    html = `<div class="empty">现在没有正在进行的比赛。<br>看看下方今日热门赛事，或去「预测」里选一场提前分析。${bsdFailed ? "<br>注：BSD 暂时连不上。" : ""}${AF_LIVE_DEAD ? "<br>注：API-Football 今日额度可能已用完，乌超这类小联赛的直播暂时取不到；BSD 覆盖的主流联赛不受影响。" : ""}</div>`;
  } else if (bsdFailed) {
    html = `<p class="note" style="margin-bottom:8px">BSD 暂时连不上，下面是 API-Football 的数据。</p>` + html;
  }
  if (html) html += `<p class="note" style="margin-top:6px">更新于 ${new Date().toLocaleTimeString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" })} · 每分钟自动刷新，异常自动重试</p>`;
  box.innerHTML = html;
  sortLiveGroupsByImportance(box);
  enrichDsRows(box);
  LIVE_TOTAL_N = box.querySelectorAll('.ls-card[data-st="live"], .match[data-st="live"]').length;
  applyLiveFilters();
  LIVE_OK_AT = Date.now(); LIVE_RETRY_N = 0;
  try { localStorage.setItem("fp3_livehtml", JSON.stringify({ t: LIVE_OK_AT, h: html })); } catch (e) {}
}
let TODAY_SUB = "sched";
function setTodaySub(sub) {
  TODAY_SUB = sub === "done" ? "done" : "sched";
  sortTodayChronologically($("todayList"), TODAY_SUB === "done");
  if ((TODAY_SUB === "done" && LIVE_TAB === "sched") || (TODAY_SUB === "sched" && LIVE_TAB === "done")) setLiveTab("all");
  else applyLiveFilters();
}
function sortTodayChronologically(box, desc) {
  if (!box) return;
  const isDesc = typeof desc === "boolean" ? desc : (TODAY_SUB === "done");
  const cards = [...box.querySelectorAll(":scope > .ls-card, :scope > .match")];
  if (!cards.length) return;
  const notes = [...box.querySelectorAll(":scope > p.note")];
  cards.sort((a, b) => {
    const ka = Number(a.dataset.ko || 0) || (isDesc ? 0 : 9e15);
    const kb = Number(b.dataset.ko || 0) || (isDesc ? 0 : 9e15);
    if (ka !== kb) return isDesc ? (kb - ka) : (ka - kb);
    return (b.dataset.hot === "1" ? 1 : 0) - (a.dataset.hot === "1" ? 1 : 0);
  });
  const frag = document.createDocumentFragment();
  cards.forEach(c => frag.appendChild(c));
  notes.forEach(p => frag.appendChild(p));
  box.innerHTML = "";
  box.appendChild(frag);
}
async function loadToday() {
  const box = $("todayList");
  await loadJcTags().catch(() => {});
  let afList = [], bsdList = [], afErr = null;
  if (getBsdKey() && BSD_OK !== false) {
    try { bsdList = await loadTodayBSD(); } catch (e) {}
  }
  if (hasKey()) {
    try {
      const all = await api(`/fixtures?date=${ymd(new Date())}&timezone=Asia/Shanghai`, 4*60*1000);
      afList = all.filter(f => HOT.includes(f.league.id));
    } catch (e) { afErr = e; }
  }
  if (!bsdList.length && !afList.length) {
    try {
      const fastT = (p, fb) => Promise.race([Promise.resolve(p).catch(() => fb), new Promise(r => setTimeout(() => r(fb), 3500))]);
      const [espnItems, jd, ssAll, tsdbAll, sstatsAll, ldCache] = await Promise.all([
        fastT(fetchEspnBoard(false), []),
        fastT(typeof loadJC === "function" ? loadJC() : null, null),
        fastT(fetchSportScore(), []),
        fastT(fetchTsdb(), []),
        fastT(fetchSstats(), []),
        fastT(fetchLeisuDs(), null)
      ]);
      if (espnItems.length) {
        const _td = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
        const schedItems = espnItems.filter(it => { const dd = cstDay(it.ev.date); if (dd !== _td) return false; const st2 = it.ev.status && it.ev.status.type && it.ev.status.type.state; if (st2 !== "in") return true; return !sanitizeLive(it.ev.status.displayClock || "", it.ev.date ? new Date(it.ev.date).getTime() : 0).live || liveWallDone(it.ev.date, it.lg.cn); });
        let jcMiss = [];
        try {
          if (jd) {
            const keyN = s => deacc(s || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, "").replace(/女足|男足|女子|男子|womens|women|female|femenina|femeni|femen|male/g, "");
            const stripPre = s => String(s || "").replace(/^[A-Za-z0-9 .'\-\/]+/, "");
            const keysOf = (h, a) => { const out = [keyN(h) + "|" + keyN(a)]; const sh = stripPre(h), sa = stripPre(a); if (sh && sa) out.push(keyN(sh) + "|" + keyN(sa)); return out; };
            const seenK = new Set();
            schedItems.forEach(it => { const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return; const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1]; if (!hh || !aa || !hh.team || !aa.team) return; keysOf(espnTeamCn(hh.team), espnTeamCn(aa.team)).forEach(k => seenK.add(k)); keysOf(hh.team.displayName, aa.team.displayName).forEach(k => seenK.add(k)); ssKeysOf(espnTeamCn(hh.team), espnTeamCn(aa.team)).forEach(k => seenK.add(k)); ssKeysOf(hh.team.displayName, aa.team.displayName).forEach(k => seenK.add(k)); });
            (jd.matches || []).forEach(m => { if (!m || !m.home || !m.away) return; const km = jcKickoffMs(m); if (km && ymd(new Date(km)) !== _td) return; const ks = [...keysOf(m.home, m.away), ...keysOf(jcEnName(m.home), jcEnName(m.away)), ...ssKeysOf(m.home, m.away), ...ssKeysOf(jcEnName(m.home), jcEnName(m.away))]; if (!ks.some(k => seenK.has(k))) { ks.forEach(k => seenK.add(k)); jcMiss.push(m); } });
          }
        } catch (e) {}
        let ssExtra = [], tsdbExtra = [], sstatsExtra = [];
        try {
          const ssSeen = new Set();
          schedItems.forEach(it => { const comp = it.ev.competitions && it.ev.competitions[0]; if (!comp) return; const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1]; if (hh && aa && hh.team && aa.team) { ssKeysOf(hh.team.displayName, aa.team.displayName).forEach(k => ssSeen.add(k)); ssKeysOf(espnTeamCn(hh.team), espnTeamCn(aa.team)).forEach(k => ssSeen.add(k)); liteSeedKeys(ssSeen, it.lg.cn, hh.team.displayName, aa.team.displayName, it.ev.date); } });
          jcMiss.forEach(m => { ssKeysOf(m.home, m.away).forEach(k => ssSeen.add(k)); liteKeysOf(m.league || "", m.home, m.away, jcKickoffMs(m) ? new Date(jcKickoffMs(m)).toISOString() : m.kickoff).forEach(k => ssSeen.add(k)); });
          ssExtra = ssPick(ssAll || [], "finished", ssSeen).concat(ssPick(ssAll || [], "upcoming", ssSeen)).filter(m => cstDay(m.time) === _td);
          tsdbExtra = tsdbPick(tsdbAll || [], "finished", ssSeen).concat(tsdbPick(tsdbAll || [], "upcoming", ssSeen)).filter(m => cstDay(m.time) === _td);
          sstatsExtra = sstatsPick(sstatsAll || [], "finished", ssSeen).concat(sstatsPick(sstatsAll || [], "upcoming", ssSeen)).filter(m => cstDay(m.time) === _td);
          const ldExtra = ((ldCache && ldCache.matches) || []).filter(m => m && m.home && m.away && (!m.time || cstDay(m.time) === _td) && !ssKeysOf(m.home, m.away).some(k => ssSeen.has(k)));
          ldExtra.forEach(m => ssKeysOf(m.home, m.away).forEach(k => ssSeen.add(k)));
          var _ldHtmlEspn = ldExtra.map(leisuDsRow).join("");
        } catch (e) {}
        box.innerHTML = espnGroupsHtml(schedItems) + (jcMiss.length ? `<div class="lghead">竞彩场次<span class="n">共 ${jcMiss.length} 场</span></div>` + jcMiss.map(jcLiveRow).join("") : "") + (ssExtra.length ? ssGroupsHtml(ssExtra) : "") + (tsdbExtra.length ? tsdbGroupsHtml(tsdbExtra) : "") + (sstatsExtra.length ? sstatsGroupsHtml(sstatsExtra) : "") + (typeof _ldHtmlEspn === "string" ? _ldHtmlEspn : "") + `<p class="note" style="margin-top:6px">数据源：ESPN 公开赛程（免密钥，含五大联赛/欧冠/中超/日职）${jcMiss.length ? `；其中 ${jcMiss.length} 场竞彩场次由竞彩数据补齐` : ""}${ssExtra.length ? `；${ssExtra.length} 场长尾联赛场次由 SportScore 补齐` : ""}${tsdbExtra.length ? `；${tsdbExtra.length} 场长尾联赛场次由 TheSportsDB 补齐` : ""}${sstatsExtra.length ? `；${sstatsExtra.length} 场长尾联赛场次由 SportStatsAPI 补齐` : ""}。</p>`;
        sortTodayChronologically(box);
        applyLiveFilters();
        return;
      }
    } catch (e) {}
    const todayStr = ymd(new Date());
    for (const [loader, label] of [[loadFootballDataCache, "football-data.org"], [loadSportapiCache, "SportAPI"], [loadOpenFootballCache, "开源缓存"]]) {
      const cacheAll = await loader();
      if (cacheAll && cacheAll.leagues) {
        let cHtml = "";
        Object.entries(cacheAll.leagues).forEach(([lid, d]) => {
          /* v97（N43）：缓存日期为 UTC 日，按北京时间日过滤（UTC 晚间场次属次日） */
          const cstDateOf = m => { if (m.date && m.time) { const dd = new Date(m.date + "T" + m.time + ":00Z"); if (!isNaN(dd)) return dd.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }); } return m.date; };
          const ms = (d.recent || []).concat(d.upcoming || []).filter(m => cstDateOf(m) === todayStr);
          if (!ms.length) return;
          const lg = LG[Number(lid)] || { cn: d.name || ("联赛 " + lid), ct: "" };
          cHtml += `<div class="lghead"><img src="${leagueLogo(Number(lid))}" alt="" onerror="this.style.display='none'">${esc(lg.cn)} <span class="n">共 ${ms.length} 场 · ${label}</span></div>` + ms.map(m => ofMatchRow(m, HOT.includes(Number(lid)))).join("");
        });
        if (cHtml) { box.innerHTML = cHtml; sortTodayChronologically(box); applyLiveFilters(); /* v96：N1 缓存分支渲染后同样重跑筛选，否则 60 秒定时刷新会把已选过滤顶掉 */ return; }
      }
    }
    if (!getBsdKey() && (!hasKey() || (afErr && afErr.message === "NO_KEY"))) {
      box.innerHTML = lang === "en" ? '<div class="empty">Today\'s hot matches need a BSD Token or API-Football key — see API Settings above.</div>' : '<div class="empty">今日热门赛事需要 BSD Token 或 API-Football Key，设置后自动显示（见上方接口设置）。</div>';
    } else if (afErr && !getBsdKey()) {
      box.innerHTML = `<div class="empty">今日赛事加载失败：${esc(afErr.message)}</div>`;
    } else {
      box.innerHTML = '<div class="empty">今天热门联赛暂无比赛。</div>';
    }
    return;
  }
  const norm = x => teamKeyEn(x); /* v91：与 ssKeysOf 同键（去 FC 后缀/重音），BSD/AF 间同场不再因队名写法漏合并 */
  const normCn = s => (s || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, "").replace(/女足|男足|女子|男子|womens|women|female|femenina|femeni|femen|male/g, ""); /* v44：同 loadLiveInner，性别后缀不参与去重 */
  const cnKey = (h, a) => normCn(tcn(h)) + "|" + normCn(tcn(a));
  const afKeys = new Set(afList.map(f => norm(f.teams.home.name) + "|" + norm(f.teams.away.name)));
  const afCnKeys = new Set(afList.map(f => cnKey(f.teams.home.name, f.teams.away.name)));
  const bsdOnly = bsdList.filter(ev => !afKeys.has(norm(bsdTeamName(ev, "home")) + "|" + norm(bsdTeamName(ev, "away"))) && !afCnKeys.has(cnKey(bsdTeamName(ev, "home"), bsdTeamName(ev, "away"))));
  /* v46：今日赛程只放未开赛/已完赛，进行中场次归「正在进行」区，避免同一场在两区重复出现、分钟数/概率不同步 */
  const todayStr = ymd(new Date());
  const afSched = afList.filter(f => !LIVE_ST.includes(f.fixture.status.short) && (!f.fixture.date || cstDay(f.fixture.date) === todayStr));
  const bsdSched = bsdOnly.filter(ev => (!ev.event_date || cstDay(ev.event_date) === todayStr) && (ev.status === "finished" || ev.status === "notstarted" || !sanitizeLive(ev.current_minute != null ? ev.current_minute + "'" : null, ev.event_date ? new Date(ev.event_date).getTime() : 0).live));
  /* v94：F28/F29/F35 BSD 渲染前暖覆盖图谱——竞彩（loadJC）+ ESPN 记分板（fetchEspnBoard，
     有 120s 缓存与并发守卫，loadLive 同刻拉取时共享同一轮，不额外多扫） */
  if (typeof loadJC === "function") await loadJC().catch(() => {});
  const espnAllToday = await fetchEspnBoard(false).catch(() => []);
  let html = "";
  if (afSched.length) html += groupByLeague(afSched, "live");
  if (bsdSched.length) html += await bsdTodayGroupsHtml(bsdSched).catch(() => "");
  /* 合并 ESPN 今日+明日未覆盖场次（德乙/英冠/西甲/意甲/日职乙/韩K联等），与 BSD/AF 一同按北京时间排序 */
  const espnTodayOnly = (espnAllToday || []).filter(it => {
    const _td = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
    const dd = cstDay(it.ev.date);
    if (dd !== _td) return false;
    const st2 = it.ev.status && it.ev.status.type && it.ev.status.type.state;
    if (st2 === "in" && sanitizeLive(it.ev.status.displayClock || "", it.ev.date ? new Date(it.ev.date).getTime() : 0).live && !liveWallDone(it.ev.date, it.lg.cn)) return false;
    const comp = it.ev.competitions && it.ev.competitions[0];
    const cs = comp ? (comp.competitors || []) : [];
    const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1];
    if (!hh || !aa || !hh.team || !aa.team) return false;
    const enK = norm(hh.team.displayName) + "|" + norm(aa.team.displayName);
    const cnK = cnKey(hh.team.displayName, aa.team.displayName);
    const dupBsd = bsdList.some(ev => { const bh = bsdTeamName(ev, "home"), ba = bsdTeamName(ev, "away"); return (norm(bh) + "|" + norm(ba) === enK) || (norm(ba) + "|" + norm(bh) === enK) || (cnKey(bh, ba) === cnK); });
    const dupAf = afKeys.has(enK) || afCnKeys.has(cnK);
    return !dupBsd && !dupAf;
  });
  if (espnTodayOnly.length) html += espnGroupsHtml(espnTodayOnly);
  /* v61：BSD/AF 当日赛事同样可能漏掉个别杯赛（F12：云端浏览器已保存 BSD Token，列表走 BSD 路径，洲际杯未被 BSD 返回；v60 只修了 ESPN 分支故未生效）；与 ESPN 分支同理，用 matches.json 当日竞彩场次补齐 BSD/AF 未覆盖场次（中/英文双键去重，防重复），点卡片进预测 */
  try {
    const jd = await loadJC();
    const keyN = s => deacc(s || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, "").replace(/女足|男足|女子|男子|womens|women|female|femenina|femeni|femen|male/g, "");
    const stripPre = s => String(s || "").replace(/^[A-Za-z0-9 .'\-\/]+/, "");
    const keysOf = (h, a) => { const out = [keyN(h) + "|" + keyN(a)]; const sh = stripPre(h), sa = stripPre(a); if (sh && sa) out.push(keyN(sh) + "|" + keyN(sa)); return out; };
    const seenK = new Set();
    (bsdList || []).forEach(ev => { if (!ev) return; const bh = bsdTeamName(ev, "home"), ba = bsdTeamName(ev, "away"); if (!bh || !ba) return; keysOf(tcn(bh), tcn(ba)).forEach(k => seenK.add(k)); keysOf(bh, ba).forEach(k => seenK.add(k)); ssKeysOf(bh, ba).forEach(k => seenK.add(k)); });
    (afList || []).forEach(f => { if (!f || !f.teams || !f.teams.home || !f.teams.away) return; const ah = f.teams.home.name, aa = f.teams.away.name; keysOf(tcn(ah), tcn(aa)).forEach(k => seenK.add(k)); keysOf(ah, aa).forEach(k => seenK.add(k)); ssKeysOf(ah, aa).forEach(k => seenK.add(k)); });
    let jcMiss = [];
    (jd.matches || []).forEach(m => { if (!m || !m.home || !m.away) return; const km = jcKickoffMs(m); if (km && ymd(new Date(km)) !== todayStr) return; const ks = [...keysOf(m.home, m.away), ...keysOf(jcEnName(m.home), jcEnName(m.away)), ...ssKeysOf(m.home, m.away), ...ssKeysOf(jcEnName(m.home), jcEnName(m.away))]; if (!ks.some(k => seenK.has(k))) { ks.forEach(k => seenK.add(k)); jcMiss.push(m); } }); /* v106：N74 补齐去重，仅保留当天 00:00-23:59 */
    if (jcMiss.length) html += `<div class="lghead">竞彩场次<span class="n">共 ${jcMiss.length} 场</span></div>` + jcMiss.map(jcLiveRow).join("") + `<p class="note" style="margin-top:6px">其中 ${jcMiss.length} 场竞彩场次由竞彩数据补齐。</p>`;
  } catch (e) {}
  /* v79：SportScore 补齐 BSD/AF 无覆盖联赛的今日完赛/未开赛场次（印尼超/柬杯/老甲A 等），进行中场次在上方直播区 */
  try {
    const ssSeen = new Set();
    const bsdLgMapT = await bsdLeagues().catch(() => ({}));
    (afList || []).forEach(f => { if (f && f.teams) liteSeedKeys(ssSeen, leagueCN(f.league), f.teams.home.name, f.teams.away.name, f.fixture && f.fixture.date); });
    (bsdList || []).forEach(ev => { if (ev) { const lid = ev.league_id ?? (ev.league && ev.league.id) ?? 0; liteSeedKeys(ssSeen, bsdLgCn(ev, bsdLgMapT[lid] || ""), bsdTeamName(ev, "home"), bsdTeamName(ev, "away"), ev.event_date); } });
    /* v107：N84 跨源同队同日冲突守卫的主源表（AF + BSD） */
    const _tdPrimT = [];
    (afList || []).forEach(f => { if (f && f.teams) _tdPrimT.push({ h: f.teams.home.name, a: f.teams.away.name, t: f.fixture && f.fixture.date ? new Date(f.fixture.date).getTime() : 0 }); });
    (bsdList || []).forEach(ev => { if (ev) _tdPrimT.push({ h: bsdTeamName(ev, "home"), a: bsdTeamName(ev, "away"), t: ev.event_date ? new Date(ev.event_date).getTime() : 0 }); });
    const ssAll = await fetchSportScore();
    const ssExtra = dropTeamDayClash(ssPick(ssAll, "finished", ssSeen).concat(ssPick(ssAll, "upcoming", ssSeen)).filter(m => cstDay(m.time) === todayStr), _tdPrimT);
    if (ssExtra.length) html += ssGroupsHtml(ssExtra) + `<p class="note" style="margin-top:6px">其中 ${ssExtra.length} 场长尾联赛场次由 SportScore 补齐。</p>`;
    /* v80：TheSportsDB 补齐其余长尾联赛今日场次（与 SportScore 互备） */
    const tsdbExtra = dropTeamDayClash(tsdbPick(await fetchTsdb(), "finished", ssSeen).concat(tsdbPick(await fetchTsdb(), "upcoming", ssSeen)).filter(m => cstDay(m.time) === todayStr), _tdPrimT);
    if (tsdbExtra.length) html += tsdbGroupsHtml(tsdbExtra) + `<p class="note" style="margin-top:6px">其中 ${tsdbExtra.length} 场长尾联赛场次由 TheSportsDB 补齐。</p>`;
    /* v81：SportStatsAPI 补齐其余长尾联赛今日场次（与 SportScore/TSDB 互备） */
    const sstatsExtra = dropTeamDayClash(sstatsPick(await fetchSstats(), "finished", ssSeen).concat(sstatsPick(await fetchSstats(), "upcoming", ssSeen)).filter(m => cstDay(m.time) === todayStr), _tdPrimT);
    if (sstatsExtra.length) html += sstatsGroupsHtml(sstatsExtra) + `<p class="note" style="margin-top:6px">其中 ${sstatsExtra.length} 场长尾联赛场次由 SportStatsAPI 补齐。</p>`;
    const ldCache = await fetchLeisuDs();
    const ldExtra = ((ldCache && ldCache.matches) || []).filter(m => m && m.home && m.away && (!m.time || cstDay(m.time) === todayStr) && !ssKeysOf(m.home, m.away).some(k => ssSeen.has(k)));
    if (ldExtra.length) { ldExtra.forEach(m => ssKeysOf(m.home, m.away).forEach(k => ssSeen.add(k))); html += ldExtra.map(leisuDsRow).join("") + `<p class="note" style="margin-top:6px">其中 ${ldExtra.length} 场全网赛程由雷速/DS交叉巡检补齐。</p>`; }
  } catch (e) {}
  box.innerHTML = html || '<div class="empty">今天热门联赛暂无比赛。</div>';
  sortTodayChronologically(box);
  applyLiveFilters();
  try { localStorage.setItem("fp3_todayhtml", JSON.stringify({ t: Date.now(), h: box.innerHTML })); } catch (e) {}
}
function startLiveTimer() {
  if (liveTimer) clearInterval(liveTimer);
  liveTimer = setInterval(() => { if ($("view-live").style.display !== "none") { loadLive(); loadToday(); } }, 60*1000); /* v44：今日赛程同分钟刷新，否则进行中场次在两区的分钟数会不同步 */
  setInterval(() => { if (!document.hidden && $("view-live").style.display !== "none" && LIVE_OK_AT && Date.now() - LIVE_OK_AT > 90000) loadLive(); }, 5000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && $("view-live").style.display !== "none") loadLive(); });
}
