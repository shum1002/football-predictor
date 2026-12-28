"use strict";
/* ---------- 视图切换（带懒加载钩子） ---------- */
let jcLoaded = false, predictLoaded = false;
/* v170：竞猜/预测此前整会话只加载一次，matches.json 8 分钟一更新后两板块与计算器口径
   长期不一致（13:33 全测竞猜周六 16 场 vs 预测/计算器/matches.json 19 场）。
   改为距上次加载超 4 分钟再进板块即重拉，跨模块场次收敛一致。 */
let jcLoadedAt = 0, predictLoadedAt = 0;
let curView = "live";
const TAB_ORDER = ["live", "data", "jingcai", "predict", "news"];
let _skipHash = false;
function syncHash(v) {
  if (_skipHash || typeof location === "undefined") return;
  if (TAB_ORDER.includes(v)) {
    const h = "#/" + v;
    if (location.hash !== h) {
      try { history.replaceState(null, "", h); } catch (e) { location.hash = h; }
    }
  }
}
showView = function (v) {
  try { localStorage.setItem("fp3_view", v); } catch (e) {}
  syncHash(v);
  VIEWS.forEach(x => { const el = $("view-" + x); if (el) el.style.display = x === v ? "" : "none"; });
  /* 过场动画：主标签之间按方向横滑，进二级页从右滑入，返回时从左滑回 */
  const target = $("view-" + v);
  if (target && v !== curView) {
    const isTab = x => TAB_ORDER.includes(x);
    let cls = "view-anim-up";
    if (isTab(v) && isTab(curView)) cls = TAB_ORDER.indexOf(v) > TAB_ORDER.indexOf(curView) ? "view-anim-r" : "view-anim-l";
    else if (!isTab(v)) cls = "view-anim-r";
    else cls = "view-anim-l";
    target.classList.remove("view-anim-r", "view-anim-l", "view-anim-up");
    target.classList.add(cls);
  }
  curView = v;
  if (TAB_ORDER.includes(v)) NAVS.length = 0; /* 切主标签时清空联赛/球队/详情的逐层返回栈，避免返回落到旧联赛页 */
  const tab = v === "detail" ? (TAB_OF[detailReturn] || "live") : TAB_OF[v];
  ["live","data","jingcai","predict","news"].forEach(x => { const t = $("tab-" + x); if (t) { t.classList.toggle("on", x === tab); if (x === tab) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current"); } });
  window.scrollTo(0, 0);
  const onModuleError = () => {
    if (curView !== v || !target) return;
    const box = target.querySelector("main");
    if (!box || box.querySelector(".module-retry")) return;
    const retry = document.createElement("button");
    retry.className = "module-retry btn ghost";
    retry.textContent = lang === "en" ? "Couldn't load this section · Retry" : "栏目加载失败 · 点此重试";
    retry.onclick = () => { retry.remove(); showView(v); };
    box.prepend(retry);
  };
  if (target) target.querySelector(".module-retry")?.remove();
  if (v === "data" || v === "league" || v === "team") {
    loadCrests();
    ensureDataModule().then(() => { if (v === "data" && curView === v && typeof renderRegions === "function" && !$("leagueGrid")?.children.length) return renderRegions(); }).catch(onModuleError);
  }
  if (v === "jingcai" || v === "predict") {
    loadCrests();
    ensurePredictModule().then(() => {
      if (curView !== v) return;
      if (v === "jingcai" && typeof loadJingcai === "function" && (!jcLoaded || Date.now() - jcLoadedAt > 4 * 60 * 1000)) { jcLoaded = true; jcLoadedAt = Date.now(); loadJingcai(); }
      if (v === "predict" && typeof loadPredictHub === "function" && (!predictLoaded || Date.now() - predictLoadedAt > 4 * 60 * 1000)) { predictLoaded = true; predictLoadedAt = Date.now(); if (typeof jcAll !== "undefined") jcAll = null; loadPredictHub(); }
    }).catch(onModuleError);
  }
  if (v === "news") {
    ensureNewsModule().then(() => { if (curView === v && typeof loadNews === "function") return loadNews(); }).catch(onModuleError);
  }
};
if (typeof openLeague !== "function") {
  window.openLeague = function(id) { return ensureDataModule().then(() => window.openLeague(id)); };
}
if (typeof predictJCByCode !== "function") {
  window.predictJCByCode = function(code) { return ensurePredictModule().then(() => window.predictJCByCode(code)); };
}
/* v169：app_core 初始化期（loadLive/loadToday）会调懒加载模块里的 loadJC/loadFootballDataCache，
   模块未就绪时直接调用抛 ReferenceError 且 .catch 接不住（同步抛错），竞态下产生未处理 rejection；
   先装转发桩，模块加载后真函数声明自动覆盖桩。 */
if (typeof loadJC !== "function") {
  window.loadJC = function() { return ensurePredictModule().then(() => window.loadJC()); };
}
if (typeof loadFootballDataCache !== "function") {
  window.loadFootballDataCache = function() { return ensureDataModule().then(() => window.loadFootballDataCache()); };
}
if (typeof loadSportapiCache !== "function") {
  window.loadSportapiCache = function() { return ensureDataModule().then(() => window.loadSportapiCache()); };
}
if (typeof loadOpenFootballCache !== "function") {
  window.loadOpenFootballCache = function() { return ensureDataModule().then(() => window.loadOpenFootballCache()); };
}

/* ---------- 比赛详情 ---------- */
let curFx = null;
async function openMatch(id, from, tab) {
  detailReturn = from || "live";
  try { localStorage.setItem("fp3_detail", id); localStorage.setItem("fp3_detail_from", detailReturn); } catch (e) {}
  showView("detail");
  $("detailBody").innerHTML = '<div class="spin">加载比赛详情…</div>';
  try {
    const arr = await api(`/fixtures?id=${id}`, 60*1000);
    if (!arr.length) throw new Error("比赛不存在");
    curFx = arr[0];
    renderDetail(tab || "predict");
  } catch (e) { $("detailBody").innerHTML = e.message === "NO_KEY" ? keySetupHtml() : `<div class="empty">加载失败：${esc(e.message)}</div>`; }
}
function dtab(name) { renderDetail(name); }
function renderDetail(tab) {
  const f = curFx, h = f.teams.home, a = f.teams.away, g = f.goals;
  const done = FINISHED.includes(f.fixture.status.short), live = LIVE_ST.includes(f.fixture.status.short);
  const mid = done || live ? `${g.home} : ${g.away}` : "VS";
  const lg = LG[f.league.id];
  const koText = new Date(f.fixture.date).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",weekday:"short"});
  const htLine = f.score && f.score.halftime && f.score.halftime.home != null ? `<br>半场 ${f.score.halftime.home} - ${f.score.halftime.away}` : "";
  const liveProbHtml = live ? (() => { const c = afCards(f); return `<div style="margin-top:10px;text-align:left">${liveProbBar(Math.min(f.fixture.status.elapsed ?? 45, 90), g.home, g.away, c.h.r, c.a.r)}</div>`; })() : "";
  const venueLine = f.fixture.venue && f.fixture.venue.name ? "球场：" + esc(f.fixture.venue.name) + (f.fixture.venue.city ? "（" + esc(f.fixture.venue.city) + "）" : "") + "<br>" : "";
  const refLine = f.fixture.referee ? "裁判：" + esc(f.fixture.referee) : "";
  $("detailBody").innerHTML = `<div class="dhead">
    <div class="vs">
      <div class="tm clk" onclick="openTeam(${h.id})" title="查看球队详情"><img src="${teamLogo(h.id)}" alt="" onerror="this.style.display='none'"><div class="n">${tnm(h.name)}</div></div>
      <div class="mid">${mid}<div class="tm2">${esc(leagueCN(f.league))}<br>${koText}<br>${fxStatus(f)}${htLine}</div></div>
      <div class="tm clk" onclick="openTeam(${a.id})" title="查看球队详情"><img src="${teamLogo(a.id)}" alt="" onerror="this.style.display='none'"><div class="n">${tnm(a.name)}</div></div>
    </div>
    ${liveProbHtml}
    <div class="meta">${venueLine}${refLine}</div>
  </div>
  <div class="dtabs">
    <button class="${tab==="events"?"on":""}" onclick="dtab('events')">📋 事件</button>
    <button class="${tab==="predict"?"on":""}" onclick="dtab('predict')">🔮 预测</button>
    <button class="${tab==="intel"?"on":""}" onclick="dtab('intel')">🏥 伤停</button>
    <button class="${tab==="form"?"on":""}" onclick="dtab('form')">📈 近况</button>
    <button class="${tab==="h2h"?"on":""}" onclick="dtab('h2h')">⚔️ 交锋</button>
    <button class="${tab==="stats"?"on":""}" onclick="dtab('stats')">📊 数据</button>
  </div>
  <div id="dtabBody"><div class="spin">加载中…</div></div>`;
  const handlers = { events: loadEventsTab, predict: loadPredictTab, intel: loadIntelTab, form: loadFormTab, h2h: loadH2hTab, stats: loadStatsTab };
  if (handlers[tab]) handlers[tab]();
}
let EV_FILTER = "all";
function evFilter(kind, btn) {
  EV_FILTER = kind;
  document.querySelectorAll("#evList .tlrow, #evList .evnote").forEach(r => { r.style.display = (kind === "all" || r.dataset.et === kind) ? "" : "none"; });
  if (btn) { btn.parentElement.querySelectorAll(".chip").forEach(c => c.classList.remove("on")); btn.classList.add("on"); }
}
async function loadEventsTab() {
  const el = $("dtabBody"); if (!el || !curFx) return;
  const f = curFx, hid = f.teams.home.id;
  const started = FINISHED.includes(f.fixture.status.short) || LIVE_ST.includes(f.fixture.status.short);
  if (!started) { el.innerHTML = '<div class="empty">比赛尚未开始，开赛后这里按时间列出每个进球、罚牌和换人。</div>'; return; }
  let evs = Array.isArray(f.events) ? f.events : [];
  if (!evs.length) { try { evs = await api(`/fixtures/events?fixture=${f.fixture.id}`, 60 * 1000); } catch (e) {} }
  let ckS = "";
  try {
    const st = await api(`/fixtures/statistics?fixture=${f.fixture.id}`, 60 * 1000);
    const get = (s, t) => { const it = (s.statistics || []).find(x => x.type === t); return it ? it.value : null; };
    const hr = (st || []).find(r => r.team.id === hid), ar = (st || []).find(r => r.team.id !== hid);
    if (hr && ar) { const ch = get(hr, "Corner Kicks"), ca = get(ar, "Corner Kicks"); if (ch != null && ca != null) ckS = `${ch} - ${ca}`; }
  } catch (e) {}
  let hs = 0, as = 0, yh = 0, ya = 0, rh = 0, ra = 0, g1 = 0, g2 = 0;
  const sorted = (evs || []).slice().sort((x, y) => (x.time.elapsed - y.time.elapsed) || ((x.time.extra || 0) - (y.time.extra || 0)));
  const items = [];
  sorted.forEach(e => {
    const home = e.team && e.team.id === hid;
    const min = e.time.elapsed + (e.time.extra ? "+" + e.time.extra : "") + "'";
    if (e.type === "Goal") {
      if (home) hs++; else as++;
      if (e.time.elapsed <= 45) g1++; else g2++;
      const sub = e.detail === "Penalty" ? "点球" : e.detail === "Own Goal" ? "乌龙球" : (e.assist && e.assist.name ? `助攻 ${esc(e.assist.name)}` : "");
      items.push({ min, et: "goal", html: `<span class="evic">⚽</span><span class="evtxt">${esc(e.player && e.player.name || "")}${sub ? ` <span style="color:var(--mut)">${sub}</span>` : ""}</span><span class="evscore">${hs} : ${as}</span><span class="evteam">${esc(tcn(home ? f.teams.home.name : f.teams.away.name))}</span>` });
    } else if (e.type === "Card") {
      const red = /Red/i.test(e.detail || "") || /Second Yellow/i.test(e.detail || "");
      if (red) { home ? rh++ : ra++; } else { home ? yh++ : ya++; }
      items.push({ min, et: "card", html: `<span class="evic">${red ? "🟥" : "🟨"}</span><span class="evtxt">${esc(e.player && e.player.name || "")} <span style="color:var(--mut)">${red ? "红牌" : "黄牌"}</span></span><span class="evscore">${red ? rh + " : " + ra : yh + " : " + ya}</span><span class="evteam">${esc(tcn(home ? f.teams.home.name : f.teams.away.name))}</span>` });
    } else if (e.type === "Subst") {
      items.push({ min, et: "subst", html: `<span class="evic">🔄</span><span class="evtxt"><span style="color:var(--grn)">${esc(e.player && e.player.name || "")}</span> <span style="color:var(--mut)">换下</span> ${esc(e.assist && e.assist.name || "")}</span><span class="evteam">${esc(tcn(home ? f.teams.home.name : f.teams.away.name))}</span>` });
    }
  });
  const nGoal = items.filter(i => i.et === "goal").length, nCard = items.filter(i => i.et === "card").length;
  const ht = f.score && f.score.halftime;
  el.innerHTML = `<div class="card"><h3>比赛事件（进球 / 罚牌 / 换人 · 带分钟）</h3>
    <div class="evsum"><span>半场 <b>${ht && ht.home != null ? ht.home + " - " + ht.away : "—"}</b></span><span>进球分布 <b>上半场 ${g1} · 下半场 ${g2}</b></span><span>角球 <b>${ckS || "暂无"}</b></span><span>黄牌 <b>${yh} - ${ya}</b></span><span>红牌 <b>${rh} - ${ra}</b></span></div>
    <div class="evchips">
      <button class="chip on" onclick="evFilter('all', this)">全部 ${items.length}</button>
      <button class="chip" onclick="evFilter('goal', this)">⚽ 进球 ${nGoal}</button>
      <button class="chip" onclick="evFilter('corner', this)">🚩 角球 ${ckS || "暂无"}</button>
      <button class="chip" onclick="evFilter('card', this)">🟨 罚牌 ${nCard}</button>
      <button class="chip" onclick="evFilter('subst', this)">🔄 换人</button>
    </div>
    <div id="evList">
      <div class="evnote" data-et="corner">🚩 角球全场 ${ckS || "暂无数据"} — 数据源只提供角球总数，不提供每个角球发生的分钟。</div>
      ${items.length ? items.slice().reverse().map(i => `<div class="tlrow" data-et="${i.et}"><span class="min">${i.min}</span>${i.html}</div>`).join("") : '<div class="empty">这场比赛暂时没有事件记录（进球/罚牌/换人）。</div>'}
    </div></div>`;
}
async function loadIntelTab() {
  const el = $("dtabBody"); if (!el || !curFx) return;
  if (!window.FootballIntel) { el.innerHTML = '<div class="empty">伤停情报模块未加载。</div>'; return; }
  el.innerHTML = '<div class="spin">加载双方伤停与全球交叉佐证…</div>';
  await window.FootballIntel.load();
  el.innerHTML = window.FootballIntel.renderMatchIntelCard(
    tcn(curFx.teams.home.name),
    tcn(curFx.teams.away.name),
    false
  );
}
async function loadPredictTab() {
  const el = $("dtabBody"); if (!el || !curFx) return;
  try {
    if (window.FootballIntel) await window.FootballIntel.load();
    const p = await computePrediction(curFx.teams.home.id, curFx.teams.away.id, curFx.fixture.id, curFx.teams.home.name, curFx.teams.away.name, curFx.fixture.date, null, curFx.league ? { name: curFx.league.name, country: curFx.league.country } : null);
    if (!p) { el.innerHTML = '<div class="empty">两队历史数据不足，无法预测。</div>'; return; }
    const hCn = tcn(curFx.teams.home.name), aCn = tcn(curFx.teams.away.name);
    const intlTbl = p.intl ? valueEdgeHtml(p.r, p.intl.odds, hCn, aCn) : "";
    const intelSummary = window.FootballIntel ? window.FootballIntel.renderMatchIntelCard(hCn, aCn, true) : "";
    el.innerHTML = `<div class="card"><h3><span>三模型融合预测（DC + 双泊松 + 负二项）</span><span class="conf ${p.r.conf.cls}">${p.r.conf.txt}</span></h3>${probRows(p.r, hCn, aCn)}${rqSectionFor(p.r, null)}${upsetRadarHtml(p.r, p.intl ? p.intl.odds : null, p.intl)}${intelSummary}${eloLineHtml(p.elo, hCn, aCn)}${piLineHtml(p.pi, hCn, aCn)}${restLineHtml(p.rest, hCn, aCn)}${intlOddsLineHtml(p.intl)}${fivedollarLineHtml(p.fd5)}${intlTbl}${modelBreakdownHtml(p.r, hCn, aCn)}
      <p class="note" style="margin-top:9px">期望进球：${esc(hCn)} ${p.lh.toFixed(2)} · ${esc(aCn)} ${p.la.toFixed(2)}${(p.lh >= 4.2 || p.la >= 4.2) ? "（期望进球已达模型上限 4.20，非模板值）" : ""}。${p.baseTxt ? esc(p.baseTxt) + "。" : ""}模型为 Dixon-Coles (45%) + 双变量泊松 (30%) + 负二项 (25%)${p.elo ? " + Club Elo" : ""}${p.pi ? " + Pi-Rating" : ""}${p.rest && p.rest.adj ? " + 休息天数疲劳修正" : ""}，仅供参考。</p></div>`;
  } catch (e) { el.innerHTML = e.message === "NO_KEY" ? keySetupHtml() : `<div class="empty">预测加载失败：${esc(e.message)}</div>`; }
}
async function loadFormTab() {
  const el = $("dtabBody"); if (!el || !curFx) return;
  try {
    const [hf, af] = await Promise.all([
      teamSeasonFx(curFx.teams.home.id),
      teamSeasonFx(curFx.teams.away.id)
    ]);
    const block = (team, fixtures) => {
      const list = fixtures.filter(f => FINISHED.includes(f.fixture.status.short) && f.fixture.id !== curFx.fixture.id).sort((x,y)=>new Date(y.fixture.date)-new Date(x.fixture.date)).slice(0,8);
      const w = list.filter(f => (f.teams.home.id===team.id ? f.goals.home>f.goals.away : f.goals.away>f.goals.home)).length;
      const d = list.filter(f => f.goals.home===f.goals.away).length;
      return `<div class="card"><h3>${esc(tcn(team.name))} · 近 ${list.length} 场 ${w}胜 ${d}平 ${list.length-w-d}负</h3>${list.map(f=>fxLine(f, team.id)).join("")}
      <p style="margin-top:10px"><button class="btn ghost" onclick="loadCorners(${team.id}, this, ${curFx.fixture.id})">加载近5场角球 / 罚牌数据</button></p><div id="corners-${team.id}"></div></div>`;
    };
    el.innerHTML = block(curFx.teams.home, hf) + block(curFx.teams.away, af);
  } catch (e) { el.innerHTML = `<div class="empty">近况加载失败：${esc(e.message)}</div>`; }
}
async function loadH2hTab() {
  const el = $("dtabBody"); if (!el || !curFx) return;
  try {
    const list = await api(`/fixtures/headtohead?h2h=${curFx.teams.home.id}-${curFx.teams.away.id}`, 6*3600*1000);
    const done = list.filter(f => FINISHED.includes(f.fixture.status.short) && f.fixture.id !== curFx.fixture.id).sort((x,y)=>new Date(y.fixture.date)-new Date(x.fixture.date)).slice(0,6);
    el.innerHTML = `<div class="card"><h3>历史交锋（近 ${done.length} 场）</h3>${done.length ? done.map(f=>matchRow(f,"detail")).join("") : '<div class="empty">暂无交锋记录。</div>'}</div>`;
  } catch (e) { el.innerHTML = `<div class="empty">交锋加载失败：${esc(e.message)}</div>`; }
}
async function loadStatsTab() {
  const el = $("dtabBody"); if (!el || !curFx) return;
  const started = FINISHED.includes(curFx.fixture.status.short) || LIVE_ST.includes(curFx.fixture.status.short);
  if (!started) { el.innerHTML = '<div class="empty">比赛尚未开始，开赛后这里显示控球、射门、角球、罚牌等实时数据。</div>'; return; }
  try {
    const st = await api(`/fixtures/statistics?fixture=${curFx.fixture.id}`, 60*1000);
    if (!st.length) { el.innerHTML = '<div class="empty">本场数据源未提供统计（控球/射门/角球等）。<br>进球、罚牌的分钟时间线在「📋 事件」页。<br><button class="btn ghost" style="margin-top:8px" onclick="dtab(\'events\')">查看事件时间线</button></div>'; return; }
    const [hs, as] = [st[0], st[1]];
    const get = (s,t) => { const it = (s.statistics||[]).find(x=>x.type===t); return it ? it.value : null; };
    const TYPES = [["控球率","Ball Possession"],["总射门","Total Shots"],["射正","Shots on Goal"],["射偏","Shots off Goal"],["角球","Corner Kicks"],["犯规","Fouls"],["越位","Offsides"],["黄牌","Yellow Cards"],["红牌","Red Cards"],["扑救","Goalkeeper Saves"],["传球","Total passes"],["传球成功率","Passes %"]];
    const num = v => v == null ? 0 : parseFloat(String(v).replace("%","")) || 0;
    el.innerHTML = `<div class="card"><h3>${esc(tcn(curFx.teams.home.name))} vs ${esc(tcn(curFx.teams.away.name))} · 本场数据</h3>` + TYPES.map(([lb,t]) => {
      const hv = get(hs,t), av = get(as,t); if (hv == null && av == null) return "";
      const tot = num(hv) + num(av) || 1;
      return `<div class="statbar"><div class="lab"><span class="h">${hv ?? "-"}</span><span style="color:var(--mut)">${lb}</span><span class="a">${av ?? "-"}</span></div><div class="tr"><i class="f" style="width:${num(hv)/tot*100}%"></i><i style="width:${num(av)/tot*100}%"></i></div></div>`;
    }).join("") + "</div>";
  } catch (e) { el.innerHTML = `<div class="empty">数据加载失败：${esc(e.message)}</div>`; }
}

/* ---------- 初始化 ---------- */
/* v84：APP_VER 提前到初始化调用之前——此前在初始化调用之后声明，任一初始化调用抛错都会让 APP_VER 停留在 TDZ，导致预测/竞猜/数据整块不可用（F17–F19） */
const APP_VER = "20261228-214";
$("langBtn").textContent = lang === "zh" ? "🌐 EN" : "🌐 中文";
applyThemeMeta();
if (typeof initLiveLayout === "function") initLiveLayout();
applyI18n();
restoreCustomForm(); /* v96：N10 语言切换 reload 后恢复手动预测表单已填内容 */
const _warmLazy = () => { ensureDataModule().then(() => { const g = $("leagueGrid"); if (g && !g.children.length && typeof renderRegions === "function") renderRegions(); }).catch(() => {}); ensurePredictModule().catch(() => {}); };
if (window.requestIdleCallback) requestIdleCallback(_warmLazy, { timeout: 1800 }); else setTimeout(_warmLazy, 1200);
try { const vt = $("appVerTag"); if (vt) vt.textContent = "版本 " + APP_VER; const vl = $("appVerLine"); if (vl) vl.textContent = "版本 " + APP_VER + " · 竞彩数据每 5 分钟同步"; } catch (e) {}
(function () {
  const fill = (id, key, ttlMs) => { try { const s = JSON.parse(localStorage.getItem(key) || "null"); if (s && Date.now() - s.t < (ttlMs || 6*3600*1000)) { const el = $(id); if (el) el.innerHTML = s.h; } } catch (e) {} };
  /* v93：F25 进行中列表首屏快照有效期 6 小时→90 秒（与 90 秒刷新阈值同拍）：旧快照会把几小时前的分钟
     （如 53'）画上首屏，而详情页实时取数已是 90+1'，列表与详情打架；今日赛程快照仍 6 小时（赛程稳定） */
  fill("liveList", "fp3_livehtml", 90*1000); fill("todayList", "fp3_todayhtml");
  setTimeout(() => {
    const chk = (id, fn, label) => { const el = $(id); if (el && el.querySelector(".spin")) { el.innerHTML = `<div class="empty">${label}加载超时，正在自动重试。<br><button class="btn ghost" onclick="${fn}()">立即重试</button></div>`; return true; } return false; };
    const retryLive = chk("liveList", "loadLive", "实时比赛");
    const retryToday = chk("todayList", "loadToday", "今日赛事");
    if (retryLive) loadLive();
    if (retryToday) loadToday();
  }, 15000);
  fetchDyn("version.json?t=" + Date.now(), { cache: "no-store" }).then(r => r.json()).then(j => {
    if (j && j.v && j.v !== APP_VER && !sessionStorage.getItem("fp3_vchk")) { sessionStorage.setItem("fp3_vchk", "1"); try { sessionStorage.setItem("fp3_splash_done", "1"); } catch (e) {} location.reload(); }
  }).catch(() => {});
})();
loadLive(); loadToday(); startLiveTimer();
(function restoreView() {
  const h = (typeof location !== "undefined" ? location.hash : "").replace(/^#\/?/, "");
  if (h) {
    const parts = h.split("/");
    if (TAB_ORDER.includes(parts[0])) { showView(parts[0]); return; }
    if (parts[0] === "league" && parts[1]) { ensureDataModule().then(() => openLeague(Number(parts[1]))); return; }
    if (parts[0] === "team" && parts[1]) { ensureDataModule().then(() => openTeam(Number(parts[1]))); return; }
  }
  let v = null, lid = null, tid = null, did = null, dfrom = "live";
  try {
    v = localStorage.getItem("fp3_view");
    lid = localStorage.getItem("fp3_league"); tid = localStorage.getItem("fp3_team");
    did = localStorage.getItem("fp3_detail"); dfrom = localStorage.getItem("fp3_detail_from") || "live";
  } catch (e) {}
  if (!v || v === "live") return;
  if (v === "detail" && did) openMatch(Number(did), dfrom);
  else if (v === "league" && lid) ensureDataModule().then(() => openLeague(Number(lid)));
  else if (v === "team" && tid) ensureDataModule().then(() => openTeam(Number(tid)));
  else if (["data","jingcai","predict","news"].includes(v)) {
    showView(v);
    if (v === "predict") {
      try {
        if (localStorage.getItem("fp3_pred_tab") === "past") {
          ensurePredictModule().then(() => setPredTab("past"));
        }
      } catch (e) {}
    }
  }
})();
if (typeof window !== "undefined") {
  window.addEventListener("hashchange", () => {
    const h = (location.hash || "").replace(/^#\/?/, "");
    const parts = h.split("/");
    _skipHash = true;
    try {
      if (TAB_ORDER.includes(parts[0]) && curView !== parts[0]) showView(parts[0]);
      else if (parts[0] === "league" && parts[1]) ensureDataModule().then(() => openLeague(Number(parts[1])));
      else if (parts[0] === "team" && parts[1]) ensureDataModule().then(() => openTeam(Number(parts[1])));
    } finally { _skipHash = false; }
  });
}
/* v55：计算器“分析”入口深链：index.html?pred=周三002 跳预测板块并展开该场 */
(function predParam() {
  try {
    const code = new URLSearchParams(location.search).get("pred");
    if (code) setTimeout(() => { try { predictJCByCode(code); } catch (e) {} }, 600);
  } catch (e) {}
})();
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
