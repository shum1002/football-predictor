"use strict";
/* ---------- ② 数据：联赛 ---------- */
let curRegion = "热门";
const REGIONS = ["热门","欧洲","亚洲","美洲","中国","国际","全部BSD"];
const REGION_EN = {"热门":"Hot","欧洲":"Europe","亚洲":"Asia","美洲":"Americas","中国":"China","国际":"International","全部BSD":"All BSD"};
async function renderRegions() {
  $("regionChips").innerHTML = REGIONS.map(r => `<button class="chip ${r===curRegion?"on":""}" onclick="setRegion('${r}')">${lang === "en" ? (REGION_EN[r] || r) : r}</button>`).join("");
  const grid = $("leagueGrid");
  if (curRegion === "全部BSD") {
    if (!getBsdKey()) {
      grid.innerHTML = '<div class="empty" style="grid-column:1/-1">请先在「比赛」页的「⚙️ 接口设置」里填入 BSD Token，即可浏览并加载 BSD 覆盖的全部联赛。</div>';
      return;
    }
    grid.innerHTML = '<div class="spin" style="grid-column:1/-1">加载 BSD 全部联赛列表…</div>';
    const list = await bsdLeagueList();
    if (!list.length) {
      grid.innerHTML = '<div class="empty" style="grid-column:1/-1">暂时没有获取到 BSD 联赛列表，请稍后重试。</div>';
      return;
    }
    /* v45：BSD 联赛列表去重（同名联赛多源重复，如巴甲×2/墨超×3）并丢弃无名条目（此前会渲染成“, 意大利”这类空白卡） */
    const _seenLg = new Set();
    const deduped = list.filter(l => {
      const nm = String(l.name || "").trim();
      if (!nm) return false;
      const cn0 = lcn(nm, l.country || l.country_name) || nm;
      const key = cn0.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, "") + "|" + String(l.country || l.country_name || "").toLowerCase().trim();
      if (_seenLg.has(key)) return false;
      _seenLg.add(key); return true;
    });
    grid.innerHTML = deduped.map(l => {
      const cn = lcn(l.name, l.country || l.country_name) || l.name;
      const ct = countryCN(l.country || l.country_name || "");
      const safeName = esc(l.name || "").replace(/'/g, "\'");
      const safeCt = esc(l.country || l.country_name || "").replace(/'/g, "\'");
      return `<div class="lgcard" onclick="openBsdLeagueDirect(${l.id},'${safeName}','${safeCt}')"><div style="font-size:22px;line-height:36px">⚽</div><div class="n" title="${esc(cn)}">${esc(cn)}</div><div class="c">${esc(ct || "BSD")}</div></div>`;
    }).join("");
    return;
  }
  /* v77：联赛网格置顶顺序固定——欧冠、英超、西甲、德甲、意甲、法甲在前，其后接竞彩常选联赛（欧联/英冠/荷甲/葡超/日职/韩K/澳超/巴甲/美职/沙特/亚冠精英/中超），其余保持原序 */
  const LG_ORDER = [2, 39, 140, 78, 135, 61, 3, 40, 88, 94, 98, 292, 188, 71, 253, 307, 17, 169];
  const ids = Object.keys(LG).map(Number).filter(id => curRegion === "热门" ? HOT.includes(id) : LG[id].rg === curRegion)
    .sort((a, b) => { const ia = LG_ORDER.indexOf(a), ib = LG_ORDER.indexOf(b); return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib); });
  grid.innerHTML = ids.map(id => `<div class="lgcard" onclick="openLeague(${id})"><img src="${leagueLogo(id)}" alt="" onerror="this.style.display='none'"><div class="n" title="${esc(lang === "en" ? LG[id].en : LG[id].cn)}">${lang === "en" ? LG[id].en : LG[id].cn}</div><div class="c">${lang === "en" ? (REGION_EN[LG[id].rg] || "") : LG[id].ct}</div></div>`).join("");
}
function setRegion(r) { curRegion = r; renderRegions(); }
let OF_CACHE = undefined, PI_INDEX = null;
async function loadOpenFootballCache() {
  if (OF_CACHE !== undefined) return OF_CACHE;
  try {
    const res = await fetchStatic("leagues_cache.json", "leagues_cache.json?t=" + Math.floor(Date.now() / 300000));
    if (!res.ok) { OF_CACHE = null; return null; }
    const j = await res.json();
    OF_CACHE = (j && j.leagues) ? j : null;
    if (OF_CACHE && OF_CACHE.piRatings) {
      PI_INDEX = {};
      Object.entries(OF_CACHE.piRatings).forEach(([team, val]) => {
        const k = deacc(team).toLowerCase().replace(/[^a-z0-9]/g, "");
        PI_INDEX[k] = { team, ...val };
        /* v49：索引键带 FC 等后缀时查不到（如 Arsenal FC），同步存一份去前后缀的键，与 lookupPi 的剥离规则一致 */
        const ks = deacc(team).toLowerCase().trim().replace(/^(fc|cf|sc|ac|as|sv|fk|sk|losc|rcd|rc|ud|cd|sd|us|ss|ssc|acf|ogc|osc|afc|vfb|vfl|tsg|fsv|1\.\s*fc|1\.\s*fsv)\s+/i, "").replace(/\s+(fc|cf|sc|ac|as|sv|fk|sk|afc|cf|bc|cfc|calcio|04|05|1899|1907)$/i, "").trim().replace(/[^a-z0-9]/g, "");
        if (ks && ks !== k) PI_INDEX[ks] = { team, ...val };
      });
    }
  } catch (e) { OF_CACHE = null; }
  return OF_CACHE;
}
/* v49：俱乐部名模糊匹配回退——Pi/Elo 索引键带后缀、或缓存用全称时，精确查不到就按前后缀/包含/词元子集回退；此前无密钥估算因 Elo/Pi 全部查不到，对所有场次输出同一组联赛均值 */
const CLUB_FILL49 = new Set(["de","la","di","van","der","dos","das","do","del","degli","delle","club","fc","cf","sc","ac","afc","rc","rcd","osc","losc","kv","sv","fk","sk","as","ss","us","cs","cd","sd","sp","acf","ogc"]);
function clubFallback49(INDEX, cands) {
  const norm = x => deacc(x).toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const c of cands) {
    const nc = norm(c);
    if (!nc || nc.length < 4) continue;
    let best = null;
    for (const k in INDEX) {
      if (k.indexOf(nc) >= 0 || nc.indexOf(k) >= 0) { if (!best || k.length > best.length) best = k; }
    }
    if (best) return INDEX[best];
  }
  for (const c of cands) {
    const ct = new Set(deacc(c).toLowerCase().split(/[^a-z0-9]+/).filter(t => t && !CLUB_FILL49.has(t)));
    if (ct.size < 2) continue;
    let best = null, bestN = null;
    for (const k in INDEX) {
      const nm = INDEX[k].team || INDEX[k].club || "";
      const tt = new Set(deacc(nm).toLowerCase().split(/[^a-z0-9]+/).filter(t => t && !CLUB_FILL49.has(t)));
      if (!tt.size) continue;
      const sub = (a, b) => { for (const x of a) if (!b.has(x)) return false; return true; };
      if (sub(ct, tt) || sub(tt, ct)) {
        if (!bestN || tt.size < bestN[0] || (tt.size === bestN[0] && k.length > bestN[1])) { best = k; bestN = [tt.size, k.length]; }
      }
    }
    if (best) return INDEX[best];
  }
  return null;
}
function lookupPi(name) {
  if (!PI_INDEX || !name) return null;
  const raw = String(name).trim();
  const en = TEAM_EN[raw] || raw;
  const norm = x => deacc(x).toLowerCase().replace(/[^a-z0-9]/g, "");
  const clean = deacc(en).toLowerCase().trim();
  const stripped = clean.replace(/^(fc|cf|sc|ac|as|sv|fk|sk|losc|rcd|rc|ud|cd|sd|us|ss|ssc|acf|ogc|osc|afc|vfb|vfl|tsg|fsv|1\.\s*fc|1\.\s*fsv)\s+/i, "")
    .replace(/\s+(fc|cf|sc|ac|as|sv|fk|sk|afc|cf|bc|cfc|calcio|04|05|1899|1907)$/i, "").trim();
  /* v90：ESPN 缩写 "St."（Union St. Gilloise）与缓存全称 "Saint"（Union Saint-Gilloise）互查不到，补一个 st→saint 候选 */
  const saint = clean.replace(/\bst\.?(?=\s|$)/g, "saint");
  for (const c of [clean, stripped, saint]) {
    if (!c) continue;
    const hit = PI_INDEX[norm(c)];
    if (hit) return hit;
  }
  return clubFallback49(PI_INDEX, [clean, stripped, saint]);
}
/* v96：N1 缓存兜底行（.match）补 data-st/data-hot/data-th/data-ta——此前只有 .ls-card 带筛选属性，
   loadToday 走 football-data/SportAPI/开源缓存分支时今日赛程区全是 .match 行，applyLiveFilters 的
   .ls-card 选择器扫不到，一级热门/竞彩筛选点后该区不过滤。hot 由调用方按联赛传（缓存分支有联赛 id），
   联赛/球队页调用不传则默认 0（那些列表不走 applyLiveFilters，无影响）。 */
function ofMatchRow(m, hot) {
  const done = m.hg != null && m.ag != null;
  const hw = done && m.hg > m.ag, aw = done && m.ag > m.hg;
  /* v97（N43）：缓存 date/time 为 UTC 口径（football-data/SportAPI 同步脚本均存 UTC），
     显示须换算北京时间——此前直显 UTC 时分，与 ESPN/BSD 分支的本地时间差 8 小时，
     渲染分支一切换同一场时间就跳变（如马赛 17:45 ↔ 次日 01:45） */
  let dt = m.date ? m.date.slice(5).replace("-", "/") : "", tm = m.time ? esc(m.time) : "";
  if (m.date && m.time) { const d = new Date(m.date + "T" + m.time + ":00Z"); if (!isNaN(d)) { dt = d.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }).slice(5).replace("-", "/"); tm = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" }); } }
  const pinO = (!done && typeof jcPinFor === "function") ? jcPinFor(m.home, m.away, (m.date && m.time) ? new Date(m.date + "T" + m.time + ":00Z").getTime() : 0) : null; /* v106：N69/N71 竞彩钉 */
  const ko = pinO ? jcKickoffMs(pinO) : (m.date && m.time ? Date.parse(m.date + "T" + m.time + ":00Z") : 0);
  const when = pinO ? esc(pinO.kickoff.slice(0, 5)) + "<br>" + esc(pinO.kickoff.slice(6)) : (dt.replace("/", "-") + (tm ? "<br>" + tm : ""));
  return `<div class="match" style="cursor:default" data-ko="${ko || 0}" data-st="${done ? "done" : "sched"}" data-fkey="" data-hot="${pinO ? (jcLeagueHot(pinO.league) === "1" ? "1" : "0") : (hot ? "1" : "0")}" data-th="${esc(tcn(m.home))}" data-ta="${esc(tcn(m.away))}"><div class="mtime">${when}</div><div class="mteams">
    <div class="mrow ${hw ? "win" : (aw ? "lose" : "")}">${crestImg(m.home)}<span class="nm">${tnm(m.home)}</span><span class="sc">${done ? m.hg : ""}</span></div>
    <div class="mrow ${aw ? "win" : (hw ? "lose" : "")}">${crestImg(m.away)}<span class="nm">${tnm(m.away)}</span><span class="sc">${done ? m.ag : ""}</span></div>
    ${m.ht ? `<div class="msub"><span><span class="htico">HT</span> ${esc(m.ht)}</span></div>` : ""}
    ${(() => { if (done) return ""; const fc = (typeof FC_CACHE !== "undefined" && FC_CACHE) ? lookupFc(m.home, m.away) : null; if (!fc) return ""; const s = (fc.probHome + fc.probDraw + fc.probAway) || 1; return `<div class="msub"><span>FC 模型：主胜 ${((fc.probHome/s)*100).toFixed(0)}% · 平 ${((fc.probDraw/s)*100).toFixed(0)}% · 客胜 ${((fc.probAway/s)*100).toFixed(0)}%</span></div>`; })()}
  </div><div>${m.round ? `<span class="badge lgbadge">${esc(m.round)}</span>` : ""}</div></div>`;
}
let FD_CACHE = undefined, INTL_ODDS = undefined;
async function loadFootballDataCache() {
  if (FD_CACHE !== undefined) return FD_CACHE;
  try {
    const res = await fetchStatic("football_data_cache.json", "football_data_cache.json?t=" + Math.floor(Date.now() / 300000));
    if (!res.ok) { FD_CACHE = null; return null; }
    const j = await res.json();
    FD_CACHE = (j && j.leagues) ? j : null;
  } catch (e) { FD_CACHE = null; }
  return FD_CACHE;
}
async function loadIntlOddsCache() {
  if (INTL_ODDS !== undefined) return INTL_ODDS;
  try {
    const res = await fetchStatic("intl_odds_cache.json", "intl_odds_cache.json?t=" + Math.floor(Date.now() / 300000));
    if (!res.ok) { INTL_ODDS = null; return null; }
    const j = await res.json();
    INTL_ODDS = (j && Array.isArray(j.matches)) ? j : null;
  } catch (e) { INTL_ODDS = null; }
  return INTL_ODDS;
}
/* v62：新增免费数据源缓存（SportAPI 今日兜底 / Sportmonks 丹超苏超 / 5Dollar Bet365 赔率 /
   Highlightly+ScoreBat 集锦 / Kickoff+SoccerData 赛程交叉核对）。全部由 VM 脚本生成静态缓存，
   前端只消费缓存、访客免 Key 可见；缓存文件缺失时一律返回 null，页面行为与此前完全一致。 */
let SPORTAPI_CACHE = undefined, SPORTMONKS_CACHE = undefined, FD5_CACHE = undefined,
    EXTHL_CACHE = undefined, XCHK_CACHE = undefined;
/* v203：数据新鲜度守卫（大风 2026-12-23 定）——cache 的 updatedAt/updatedIso 超过 48 小时
   一律忽略该源数据，防止冻结缓存把过期数据挂上站（20 个源冻 14 天事故）。
   无时间戳字段的缓存不受影响（保持原行为）。 */
function _cacheFresh(j) {
  if (!j || typeof j !== "object") return true;
  const raw = j.updatedIso || j.updatedAt || j.updated_at || j.generatedAt || "";
  if (!raw) return true;
  const m = String(raw).match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return true;
  const isUtc = /UTC|Z$/.test(String(raw));
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - (isUtc ? 0 : 8 * 3600 * 1000);
  return Date.now() - t < 48 * 3600 * 1000;
}
async function _loadCacheJson(path, okFn, setter) {
  try {
    const res = await fetchStatic(path, path + "?t=" + Math.floor(Date.now() / 300000));
    if (!res.ok) { setter(null); return null; }
    const j = await res.json();
    const v = (okFn(j) && _cacheFresh(j)) ? j : null;
    setter(v);
    return v;
  } catch (e) { setter(null); return null; }
}
async function loadSportapiCache() {
  if (SPORTAPI_CACHE !== undefined) return SPORTAPI_CACHE;
  return _loadCacheJson("sportapi_cache.json", j => !!(j && j.leagues), v => { SPORTAPI_CACHE = v; });
}
async function loadSportmonksCache() {
  if (SPORTMONKS_CACHE !== undefined) return SPORTMONKS_CACHE;
  return _loadCacheJson("sportmonks_cache.json", j => !!(j && j.leagues), v => { SPORTMONKS_CACHE = v; });
}
async function loadFivedollarCache() {
  if (FD5_CACHE !== undefined) return FD5_CACHE;
  return _loadCacheJson("fivedollar_cache.json", j => !!(j && Array.isArray(j.matches)), v => { FD5_CACHE = v; });
}
async function loadExtHlCache() {
  if (EXTHL_CACHE !== undefined) return EXTHL_CACHE;
  const [b] = await Promise.all([
    _loadCacheJson("scorebat_cache.json", j => !!(j && Array.isArray(j.matches)), () => {})
  ]);
  const out = [];
  if (b) b.matches.forEach(m => out.push({ ...m, src: "ScoreBat" }));
  EXTHL_CACHE = out.length ? { matches: out } : null;
  return EXTHL_CACHE;
}
async function loadCrosscheckCache() {
  if (XCHK_CACHE !== undefined) return XCHK_CACHE;
  const [a, b, c, d, e, f, g, h, i, j] = await Promise.all([
    Promise.resolve(null), /* kickoff_cache.json 尚未接入定时生成，避免每页触发 404 */
    _loadCacheJson("soccerdataapi_cache.json", j => !!(j && typeof j.checked === "number"), () => {}),
    _loadCacheJson("sportscore_cache.json", j => !!(j && typeof j.checked === "number"), () => {}),
    _loadCacheJson("goalapi_cache.json", j => !!(j && typeof j.checked === "number"), () => {}),
    _loadCacheJson("openfoot_cache.json", j => !!(j && typeof j.checked === "number"), () => {}),
    _loadCacheJson("footballcharts_cache.json", j => !!(j && typeof j.checked === "number"), () => {}),
    Promise.resolve(null), /* iSports 试用已到期，2026-12-23 下线 */
    _loadCacheJson("sgo_cache.json", j => !!(j && typeof j.checked === "number"), () => {}),
    _loadCacheJson("sportradar_cache.json", j => !!(j && typeof j.checked === "number"), () => {}),
    Promise.resolve(null) /* TheStatsAPI 试用已过期，2026-12-23 下线 */
  ]);
  const parts = [];
  if (a) parts.push(`KickoffAPI ${a.matched}/${a.checked}（Powered by KickoffAPI）`);
  if (b) parts.push(`SoccerDataAPI ${b.matched}/${b.checked}`);
  /* v63：SportScore 为实时 feed 核对，仅在确有命中时展示（避免非直播时段 0 命中误导），展示时按其条款挂署名链接 */
  const ssHit = !!(c && c.matched > 0);
  if (ssHit) parts.push(`SportScore ${c.matched}/${c.checked}`);
  /* v64：GOAL API 同为 feed 核对，仅命中时展示 */
  if (d && d.matched > 0) parts.push(`GOAL API ${d.matched}/${d.checked}`);
  /* v64：OpenFoot 同为覆盖型 feed，仅命中时展示 */
  if (e && e.matched > 0) parts.push(`OpenFoot ${e.matched}/${e.checked}`);
  /* v65：Football Charts 为日更赛程 feed，仅命中时展示 */
  if (f && f.matched > 0) parts.push(`Football Charts ${f.matched}/${f.checked}`);
  /* v71：SportsGameOdds 为赔率核对源（欧冠/MLS），仅命中时展示 */
  if (h && h.matched > 0) parts.push(`SportsGameOdds ${h.matched}/${h.checked}`);
  /* v73：Sportradar 试用（至 2027-01-08）为覆盖型核对源，仅命中时展示 */
  if (i && i.matched > 0) parts.push(`Sportradar ${i.matched}/${i.checked}`);
  /* v77：逐场核对映射——统计每场竞彩对阵被多少个源的赛程表覆盖，供竞猜行展示「✓ N 源已核对」；
     各源 matches/fixtures 的中英队名变体都入键，查询侧用同一归一化函数 */
  const pairSrc = new Map();
  const addPair = (src, h, a2) => { if (!h || !a2) return; const k = _pnorm77(h) + "|" + _pnorm77(a2); if (!k.replace(/\|/g, "")) return; if (!pairSrc.has(k)) pairSrc.set(k, new Set()); pairSrc.get(k).add(src); };
  const feedPairs = (src, list) => (list || []).forEach(mt => {
    if (!mt) return;
    addPair(src, mt.home, mt.away);
    if (mt.homeEn) addPair(src, mt.homeEn, mt.awayEn);
    addPair(src, tcn(mt.home || ""), tcn(mt.away || ""));
    if (mt.homeEn) addPair(src, tcn(mt.homeEn), tcn(mt.awayEn));
  });
  feedPairs("OpenFoot", e && e.matches);
  feedPairs("Football Charts", f && f.fixtures);
  feedPairs("SportsGameOdds", h && h.matches);
  feedPairs("Sportradar", i && i.matches);
  /* v107：ESPN 记分板并入核对源——005/010 两场欧协联不在 6 个缓存源的赛程里（其 fixture 集只含欧联 8 场），但 ESPN 扫板含 uefa.europa.conf；用记分板对子补齐后两场亦可显示「✓ N 源已核对」，绝不编造 */
  try {
    const board = await fetchEspnBoard(false).catch(() => []);
    (board || []).forEach(it => {
      const comp = it.ev && it.ev.competitions && it.ev.competitions[0]; if (!comp) return;
      const cs = comp.competitors || []; const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1];
      if (hh && aa && hh.team && aa.team) { addPair("ESPN", espnTeamCn(hh.team), espnTeamCn(aa.team)); addPair("ESPN", hh.team.displayName || "", aa.team.displayName || ""); }
    });
  } catch (e) {}
  XCHK_PAIRS = pairSrc;
  XCHK_CACHE = parts.length ? { text: parts.join(" · "), ss: ssHit } : null;
  return XCHK_CACHE;
}
let XCHK_PAIRS = null;
function _pnorm77(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, ""); }
function xchkCount(m) {
  if (!XCHK_PAIRS || !m) return 0;
  const ks = [_pnorm77(m.home) + "|" + _pnorm77(m.away)];
  const eh = jcEnName(m.home), ea = jcEnName(m.away);
  if (eh && ea) ks.push(_pnorm77(eh) + "|" + _pnorm77(ea));
  let best = 0;
  ks.forEach(k => { const s = XCHK_PAIRS.get(k); if (s) best = Math.max(best, s.size); });
  return best;
}
/* v63：FPL 官方英超球员状态缓存（Fantasy Premier League 公开接口，免 Key） */
let FPL_CACHE = undefined;
async function loadFplCache() {
  if (FPL_CACHE !== undefined) return FPL_CACHE;
  return _loadCacheJson("fpl_cache.json", j => !!(j && j.teams), v => { FPL_CACHE = v; });
}
async function fplNoteInto(m, gen) {
  try {
    const c = await loadFplCache();
    if (!c || gen !== jcpGen) return;
    const slot = $("jcpAv");
    if (!slot) return;
    const lines = [];
    [m.home, m.away].forEach(cn => {
      const en = TEAM_EN[cn] || cn;
      const t = c.teams[en];
      if (!t || !(t.flags || []).length) return;
      const fl = t.flags.slice(0, 4).map(p => `${esc(p.name)}（${esc(p.status)}${p.note ? "：" + esc(p.note) : ""}${p.chance != null ? "，出场概率 " + p.chance + "%" : ""}）`).join("、");
      if (fl) lines.push(`<div style="margin:3px 0">🚑 ${esc(cn)} FPL 官方动态：${fl}</div>`);
    });
    if (lines.length) slot.insertAdjacentHTML("beforeend", `<div style="margin-top:6px">${lines.join("")}<p class="note" style="margin-top:2px">球员状态来自 Fantasy Premier League 官方（仅英超）</p></div>`);
  } catch (e) {}
}
/* v64：OpenFoot 积分榜缓存（免费 Starter 档，VM 脚本生成） */
let OPENFOOT_CACHE = undefined;
async function loadOpenfootCache() {
  if (OPENFOOT_CACHE !== undefined) return OPENFOOT_CACHE;
  return _loadCacheJson("openfoot_cache.json", j => !!(j && j.leagues), v => { OPENFOOT_CACHE = v; });
}
/* v63：GOLMUN TV（thesportswave）K 联赛官方积分榜缓存（免 Key，署名制） */
let KLEAGUE_CACHE = undefined;
async function loadKleagueCache() {
  if (KLEAGUE_CACHE !== undefined) return KLEAGUE_CACHE;
  return _loadCacheJson("kleague_cache.json", j => !!(j && j.leagues), v => { KLEAGUE_CACHE = v; });
}
/* v64：GOAL API（goal-api.com）主要联赛积分榜缓存（免费档 1,000 次/天，VM 脚本生成） */
let GOALAPI_CACHE = undefined;
async function loadGoalapiCache() {
  if (GOALAPI_CACHE !== undefined) return GOALAPI_CACHE;
  return _loadCacheJson("goalapi_cache.json", j => !!(j && j.leagues), v => { GOALAPI_CACHE = v; });
}
/* v68：Sports Data Platform（SDP）Sandbox 积分榜缓存（英超+西甲，VM 脚本由 events 计算生成） */
let SDP_CACHE = undefined;
async function loadSdpCache() {
  if (SDP_CACHE !== undefined) return SDP_CACHE;
  return _loadCacheJson("sdp_cache.json", j => !!(j && j.leagues), v => { SDP_CACHE = v; });
}
/* v68：PlayerElo 球员级 Elo 缓存（核心球员 Elo 展示，仅展示、不参与本站模型计算） */
let PLAYERELO_CACHE = undefined;
/* v77：SportScore 积分榜缓存——此前只被交叉核对计数消费，其欧冠/欧联/世界杯积分榜从未展示，现接入联赛页回退链 */
/* v84：改名 SS_STANDINGS_CACHE——此前与 SportScore 直播缓存 let SS_CACHE 重名，跨 <script> 块共享全局词法作用域导致本块实例化即抛 SyntaxError，整块函数（loadCrosscheckCache/renderRegions/openLeague/loadFootballDataCache）全部未定义，引发 F17–F19 */
let SS_STANDINGS_CACHE = undefined;
async function loadSportscoreCache() {
  if (SS_STANDINGS_CACHE !== undefined) return SS_STANDINGS_CACHE;
  return _loadCacheJson("sportscore_cache.json", j => !!(j && j.standings), v => { SS_STANDINGS_CACHE = v; });
}
function ssLeagueData(id) {
  if (!SS_STANDINGS_CACHE || !SS_STANDINGS_CACHE.standings) return null;
  const slug = { 2: "uefa-champions-league", 3: "uefa-europa-league", 1: "fifa-world-cup" }[id];
  const c = slug ? SS_STANDINGS_CACHE.standings[slug] : null;
  if (!c || !(c.tables || []).length) return null;
  const rows = [];
  c.tables.forEach(t => (t.rows || []).forEach(r => rows.push({ team_name: r.team, position: r.pos, played: r.p, won: r.w, drawn: r.d, lost: r.l, gf: r.gf, ga: r.ga, pts: r.pts, form: r.form || "" })));
  return rows.length ? { season: "", name: c.competition || "", standings: rows, recent: [], upcoming: [] } : null;
}
async function loadPlayereloCache() {
  if (PLAYERELO_CACHE !== undefined) return PLAYERELO_CACHE;
  return _loadCacheJson("playerelo_cache.json", j => !!(j && j.teams), v => { PLAYERELO_CACHE = v; });
}
function lookupPlayerElo(name) {
  if (!PLAYERELO_CACHE || !PLAYERELO_CACHE.teams || !name) return null;
  const en = TEAM_EN[String(name).trim()] || String(name).trim();
  if (PLAYERELO_CACHE.teams[en]) return PLAYERELO_CACHE.teams[en];
  const t = _pairNorm62(en);
  if (!t) return null;
  for (const k of Object.keys(PLAYERELO_CACHE.teams)) if (_pairMatch62(_pairNorm62(k), t)) return PLAYERELO_CACHE.teams[k];
  return null;
}
function playereloLineHtml(pe, hn, an) {
  if (!pe) return "";
  const row = (t, nm) => t ? `<div class="kv"><span>核心球员 Elo · ${esc(nm)}</span><b>${t.top.map(p => esc(p.name) + " " + p.elo).join(" · ")}（全队均 ${t.avg}）</b></div>` : "";
  const h = row(pe.h, hn) + row(pe.a, an);
  return h ? h + `<p class="note" style="margin-top:2px">球员 Elo 来自 PlayerElo，仅展示、不参与模型计算</p>` : "";
}
/* v77：球队页补充区——核心球员 Elo（PlayerElo）+ 球员状态（FPL 官方，仅英超队有数据）。
   这两份数据此前只出现在预测卡里，球队页从未展示；调用前需先 loadPlayereloCache/loadFplCache */
function peFplHtml(enName) {
  let h = "";
  const pe = lookupPlayerElo(enName);
  if (pe && (pe.top || []).length) {
    h += `<div class="card"><h3>⭐ 核心球员 Elo（PlayerElo）</h3>` +
      pe.top.map(p => `<div class="kv"><span>${esc(p.name)} · ${esc(p.pos || "")}</span><b>${p.elo}</b></div>`).join("") +
      `<div class="kv"><span>全队平均 Elo</span><b>${pe.avg}</b></div></div>`;
  }
  const ft = (typeof FPL_CACHE !== "undefined" && FPL_CACHE && FPL_CACHE.teams) ? FPL_CACHE.teams[enName] : null;
  if (ft && (ft.flags || []).length) {
    h += `<div class="card"><h3>🚑 球员状态（FPL 官方）</h3>` +
      ft.flags.map(p => `<div class="kv"><span>${esc(p.name)} · ${esc(p.pos || "")}</span><b>${esc(p.status)}${p.chance != null ? " · 出场概率 " + p.chance + "%" : ""}</b></div>${p.note ? `<p class="note" style="margin:1px 0 5px">${esc(p.note)}</p>` : ""}`).join("") + `</div>`;
  }
  return h;
}
/* v65：Football Charts（基线模型概率）与 Bet Better（CC BY 4.0 开放模型主胜率）缓存；v67：FC 升级 Key 层（200 次/日、全联赛）。
   两者都只是外部模型对照，仅展示、不参与本站 λ 与概率计算；缓存缺失时行为与此前一致。 */
let FC_CACHE = undefined, BB_CACHE = undefined;
async function loadFcCache() {
  if (FC_CACHE !== undefined) return FC_CACHE;
  return _loadCacheJson("footballcharts_cache.json", j => !!(j && Array.isArray(j.fixtures)), v => { FC_CACHE = v; });
}
async function loadBbCache() {
  if (BB_CACHE !== undefined) return BB_CACHE;
  return _loadCacheJson("betbetter_cache.json", j => !!(j && Array.isArray(j.matches)), v => { BB_CACHE = v; });
}
function lookupFc(homeName, awayName) {
  if (!FC_CACHE || !FC_CACHE.fixtures || !homeName || !awayName) return null;
  const nh = _pairNorm62(homeName), na = _pairNorm62(awayName);
  if (!nh || !na) return null;
  return FC_CACHE.fixtures.find(m => m.probHome != null && _pairMatch62(_pairNorm62(m.home), nh) && _pairMatch62(_pairNorm62(m.away), na)) || null;
}
function fcLineHtml(fc) {
  if (!fc) return "";
  return `<div class="kv"><span>外部模型概率（Football Charts）</span><b>${(fc.probHome * 100).toFixed(1)}% / ${(fc.probDraw * 100).toFixed(1)}% / ${(fc.probAway * 100).toFixed(1)}%</b></div>` +
    `<p class="note" style="margin-top:2px">Data by football-charts.com</p>`;
}
function lookupBb(homeName, awayName) {
  if (!BB_CACHE || !BB_CACHE.matches || !homeName || !awayName) return null;
  const nh = _pairNorm62(homeName), na = _pairNorm62(awayName);
  if (!nh || !na) return null;
  return BB_CACHE.matches.find(m => _pairMatch62(_pairNorm62(m.home), nh) && _pairMatch62(_pairNorm62(m.away), na)) || null;
}
function bbLineHtml(bb) {
  if (!bb) return "";
  return `<div class="kv"><span>外部模型主胜率（Bet Better）</span><b>${(bb.homeWinProb * 100).toFixed(1)}%</b></div>` +
    `<p class="note" style="margin-top:2px">Model estimate by Bet Better · CC BY 4.0</p>`;
}
/* v71：SportsGameOdds（Amateur 免费档）多家书商 1X2 中位数→去水共识概率；仅欧冠/MLS 覆盖，
   仅展示、不参与本站 λ 与概率计算；缓存缺失时行为与此前一致。_pairNorm62 的 NFD 去音标不处理 ø，
   故查找时两侧再做 ø→o 转写（博德闪耀等北欧队名）。 */
let SGO_CACHE = undefined;
async function loadSgoCache() {
  if (SGO_CACHE !== undefined) return SGO_CACHE;
  return _loadCacheJson("sgo_cache.json", j => !!(j && Array.isArray(j.matches)), v => { SGO_CACHE = v; });
}
function _sgoNorm(x) { return _pairNorm62(String(x || "").replace(/ø/g, "o").replace(/æ/g, "ae").replace(/ß/g, "ss").replace(/ł/g, "l").replace(/đ/g, "d")); }
function lookupSgo(homeName, awayName) {
  if (!SGO_CACHE || !SGO_CACHE.matches || !homeName || !awayName) return null;
  const nh = _sgoNorm(homeName), na = _sgoNorm(awayName);
  if (!nh || !na) return null;
  return SGO_CACHE.matches.find(m => Array.isArray(m.probs) && _pairMatch62(_sgoNorm(m.home), nh) && _pairMatch62(_sgoNorm(m.away), na)) || null;
}
function sgoLineHtml(sg) {
  if (!sg || !Array.isArray(sg.probs) || sg.probs.length < 3) return "";
  return `<div class="kv"><span>SGO 共识概率（SportsGameOdds）</span><b>${(sg.probs[0] * 100).toFixed(1)}% / ${(sg.probs[1] * 100).toFixed(1)}% / ${(sg.probs[2] * 100).toFixed(1)}%</b></div>` +
    `<p class="note" style="margin-top:2px">多家机构胜平负赔率中位数去水，仅展示、不参与模型计算</p>`;
}
/* v93（F24d）：队名归一改分词子集匹配——旧版先拼成一串再子串匹配，且 city/united 同被丢弃，"Manchester City" 与 "Manchester United" 同归 "manchester"、"Sheffield United" 与 "Sheffield Wednesday" 同归 "sheffield"，模糊档会串队。改为保留分词边界（"|" 连接），city 与 united 均保留为区分词（与 v91 teamKeyEn 保留 City 同理），匹配规则为一方的分词全在另一方中：Inter ⊂ Inter Milan、Lens ⊂ RC Lens、LASK ⊂ LASK Linz、Leeds Utd ⊂ Leeds United 仍可匹配，City/Utd 与 Sheffield Utd/Wed 不再互串 */
function _pairNorm62(x) {
  const en = TEAM_EN[String(x || "").trim()] || String(x || "").trim();
  const toks = deacc(en).toLowerCase().replace(/ø/g, "o").replace(/æ/g, "ae").replace(/ß/g, "ss").replace(/ł/g, "l").replace(/đ/g, "d").replace(/[^a-z0-9]+/g, " ").split(" ").filter(t => t && !/^(fc|cf|sc|ac|as|sv|afc|utd|club|calcio|04|05|1899|1907)$/.test(t));
  return toks.join("|");
}
function _pairMatch62(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const ta = a.split("|").filter(Boolean), tb = b.split("|").filter(Boolean);
  if (!ta.length || !tb.length) return false;
  const sa = new Set(ta), sb = new Set(tb);
  return ta.every(t => sb.has(t)) || tb.every(t => sa.has(t));
}
function lookupFiveDollar(homeName, awayName) {
  if (!FD5_CACHE || !FD5_CACHE.matches || !homeName || !awayName) return null;
  const nh = _pairNorm62(homeName), na = _pairNorm62(awayName);
  if (!nh || !na) return null;
  return FD5_CACHE.matches.find(m => _pairMatch62(_pairNorm62(m.home), nh) && _pairMatch62(_pairNorm62(m.away), na)) || null;
}
function fivedollarLineHtml(fd) {
  if (!fd || !Array.isArray(fd.odds) || fd.odds.length < 3) return "";
  return `<div class="kv"><span>Bet365 赔率（5DollarFootballAPI）</span><b>${fd.odds[0].toFixed(2)} / ${fd.odds[1].toFixed(2)} / ${fd.odds[2].toFixed(2)}</b></div>` +
    `<p class="note" style="margin-top:2px">Football data by 5DollarFootballAPI</p>`;
}
function lookupExtHl(homeName, awayName) {
  if (!EXTHL_CACHE || !EXTHL_CACHE.matches || !homeName || !awayName) return [];
  const nh = _pairNorm62(homeName), na = _pairNorm62(awayName);
  if (!nh || !na) return [];
  return EXTHL_CACHE.matches.filter(m => _pairMatch62(_pairNorm62(m.home), nh) && _pairMatch62(_pairNorm62(m.away), na));
}
function lookupIntlOdds(homeName, awayName) {
  if (!INTL_ODDS || !INTL_ODDS.matches || !homeName || !awayName) return null;
  const nh = _pairNorm62(homeName), na = _pairNorm62(awayName);
  if (!nh || !na) return null;
  return INTL_ODDS.matches.find(m => _pairMatch62(_pairNorm62(m.home), nh) && _pairMatch62(_pairNorm62(m.away), na)) || null;
}
function intlOddsLineHtml(io) {
  if (!io || !Array.isArray(io.odds) || io.odds.length < 3) return "";
  const dv = devigOdds(io.odds);
  const tail = dv ? `（去水 胜 ${(dv.probs[0]*100).toFixed(1)}% / 平 ${(dv.probs[1]*100).toFixed(1)}% / 负 ${(dv.probs[2]*100).toFixed(1)}% · 返还率 ${dv.payout.toFixed(1)}%）` : "";
  /* v93（F24a）：均赔标注缓存日期——intl_odds_cache.json 为 2026-12-07 快照，过期数据若不标注会与另一处详情页的数值“打架”却无从核对 */
  const upd = (typeof INTL_ODDS !== "undefined" && INTL_ODDS && INTL_ODDS.updatedAt) ? ` · 数据 ${INTL_ODDS.updatedAt}` : "";
  return `<div class="kv"><span>国际机构均赔 (${io.books || ""}家${upd})</span><b>${io.odds[0].toFixed(2)} / ${io.odds[1].toFixed(2)} / ${io.odds[2].toFixed(2)}</b></div>` +
    (tail ? `<p class="note" style="margin-top:2px">国际盘口${tail}</p>` : "");
}
function switchLgSub(tab, btn) {
  document.querySelectorAll(".lg-subpane").forEach(el => { el.style.display = el.dataset.lgp === tab ? "" : "none"; });
  if (btn) { btn.parentElement.querySelectorAll("button").forEach(b => b.classList.remove("on")); btn.classList.add("on"); }
}
const UEFA_ZONES = new Set([39, 140, 135, 78, 61, 88, 94]);
const AFC_ZONES = new Set([169, 98, 292]);
function renderZoneCls(pos, total, leagueId) {
  if (UEFA_ZONES.has(Number(leagueId))) {
    if (pos <= 4) return ["zrow-q", pos === 1 ? '<span class="ztag q">欧冠正赛</span>' : ""];
    if (pos === 5) return ["zrow-e", '<span class="ztag e">欧联</span>'];
  } else if (AFC_ZONES.has(Number(leagueId))) {
    if (pos <= 3) return ["zrow-q", pos === 1 ? '<span class="ztag q">亚冠</span>' : ""];
  } else if (pos <= 2) {
    return ["zrow-q", pos === 1 ? '<span class="ztag q">榜首</span>' : ""];
  }
  if (total >= 16 && pos > total - 3) return ["zrow-r", pos === total - 2 ? '<span class="ztag r">降级区</span>' : ""];
  return ["", ""];
}
function renderOpenFootballLeague(id, lg, data, updatedAt, srcLabel) {
  const tag = srcLabel || "开源缓存";
  const rawRows = data.standings || [];
  const rowPts = r => { const a = Number(r.won), b = Number(r.drawn); return (r.won != null && r.drawn != null && Number.isFinite(a) && Number.isFinite(b)) ? a * 3 + b : (Number(r.pts) || 0); };
  const rowGd = r => (r.gd != null && Number.isFinite(Number(r.gd))) ? Number(r.gd) : ((Number(r.gf) || 0) - (Number(r.ga) || 0));
  const rows = rawRows.slice().sort((a, b) => {
    const dp = rowPts(b) - rowPts(a); if (dp !== 0) return dp;
    const dg = rowGd(b) - rowGd(a); if (dg !== 0) return dg;
    const df = (Number(b.gf) || 0) - (Number(a.gf) || 0); if (df !== 0) return df;
    return (Number(a.position) || 999) - (Number(b.position) || 999);
  });
  const maxP = rows.reduce((m, r) => Math.max(m, r.played || 0), 0);
  const totR = rows.length >= 10 ? (rows.length - 1) * 2 : 34;
  const pct = Math.min(100, Math.round((maxP / (totR || 34)) * 100));
  let html = `<div class="lg-hero">
    <img src="${leagueLogo(id)}" alt="" onerror="this.style.display='none'">
    <div class="lgn">${esc(lg.cn)}</div>
    <div class="lge">${esc(lg.en || "")}${data.season ? " · " + esc(data.season) : ""} · ${esc(tag)}</div>
    ${maxP ? `<div class="lg-prog"><i style="width:${pct}%"></i></div><div class="lg-pmeta"><span>已赛 ${maxP}/${totR} 轮</span><span>${esc(updatedAt || "")}</span></div>` : ""}
  </div>`;
  /* v87：缓存联赛页此前把 最近赛果/后续赛程 藏在默认隐藏的“赛程 / 赛果”子标签下，打开联赛页第一眼看不到最近赛果（F2）；改为与 BSD 路径一致的三区直出：积分榜 → 最近赛果 → 后续赛程 */
  if (rows.length) {
    const recentFormOf = tn => {
      const k = typeof normTN === "function" ? normTN(tn) : String(tn || "").toLowerCase();
      const ms = (data.recent || []).filter(m => m.hg != null && m.ag != null && ((typeof normTN === "function" ? normTN(m.home) : String(m.home).toLowerCase()) === k || (typeof normTN === "function" ? normTN(m.away) : String(m.away).toLowerCase()) === k))
        .slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 5);
      return ms.map(m => {
        const isH = (typeof normTN === "function" ? normTN(m.home) : String(m.home).toLowerCase()) === k;
        const gf = isH ? m.hg : m.ag, ga = isH ? m.ag : m.hg;
        return gf > ga ? "W" : gf === ga ? "D" : "L";
      }).join("");
    };
    const ofStandRow = (r, listLen, ix) => {
      const pos = ix + 1;
      const [zcls, ztag] = renderZoneCls(pos, listLen, id);
      const safeTm = esc(r.team_name).replace(/'/g, "\'");
      const rawForm = (r.form || "") || recentFormOf(r.team_name);
      const formCell = rawForm ? `<span class="fdots">${String(rawForm).split("").map(c => `<span class="badge ${c === "W" ? "bW" : c === "D" ? "bD" : "bL"}">${c === "W" ? "胜" : c === "D" ? "平" : "负"}</span>`).join("")}</span>` : "—";
      return `<tr class="trow ${zcls}" onclick="openCacheTeam('${safeTm}',${id})"><td><b>${pos}</b></td><td class="tm">${crestImg(r.team_name)}${esc(tcn(r.team_name))}${ztag}</td><td>${r.played}</td><td>${r.won}/${r.drawn}/${r.lost}</td><td>${r.gf ?? "-"}/${r.ga ?? "-"}</td><td><b>${rowPts(r)}</b></td><td>${formCell}</td></tr>`;
    };
    const ofStandTable = (title, list) => `<div class="card"><h3>${title} <span style="font-size:11px;color:var(--mut);font-weight:400">点任意球队查看后续赛程与倒计时</span></h3><div class="tblwrap"><table class="stand2"><tr><th>#</th><th style="text-align:left">球队</th><th>赛</th><th>胜/平/负</th><th>进/失</th><th>积分</th><th>近5场</th></tr>` + list.map((r, ix) => ofStandRow(r, list.length, ix)).join("") + "</table></div></div>";
    /* v107：N17 多组联赛按组分表并补「近5场」列（世界杯 12 组此前拍成一张总榜且无近5场列；无 form 的行诚实显示 —） */
    const grpTitle = g => { const mm = String(g).match(/(\d+)/); return mm ? `第 ${mm[1]} 组` : `${g} 组`; };
    if (rows.some(r => r.group != null && r.group !== "")) {
      const groups = new Map();
      rows.forEach(r => { const g = String(r.group || "其他"); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); });
      [...groups.entries()].sort((a, b) => { const na = parseInt((String(a[0]).match(/(\d+)/) || [0, "0"])[1], 10), nb = parseInt((String(b[0]).match(/(\d+)/) || [0, "0"])[1], 10); return na - nb || String(a[0]).localeCompare(String(b[0])); }).forEach(([g, list]) => { html += ofStandTable(grpTitle(g), list); });
    } else {
      html += ofStandTable("总榜", rows);
    }
  }
  if ((data.recent || []).length) html += `<div class="card"><h3>最近赛果</h3>${data.recent.slice(0, 15).map(ofMatchRow).join("")}</div>`;
  if ((data.upcoming || []).length) html += `<div class="card"><h3>后续赛程</h3>${data.upcoming.slice(0, 15).map(ofMatchRow).join("")}</div>`;
  return html;
}
/* 免费缓存球队详情页（雷速风格：头图 + 4大指标 + 下一场倒计时 + 月份分组赛程） */
async function openCacheTeam(teamName, leagueId) {
  showView("team");
  const box = $("teamDetail");
  box.innerHTML = '<div class="spin">正在从免费数据库聚合球队资料…</div>';
  const [fdAll, ofAll, eloAll] = await Promise.all([loadFootballDataCache(), loadOpenFootballCache(), loadEloCache()]);
  const src = (fdAll && fdAll.leagues && fdAll.leagues[String(leagueId)]) || (ofAll && ofAll.leagues && ofAll.leagues[String(leagueId)]);
  const lg = LG[leagueId] || { cn: "联赛" };
  const tmKey = typeof normTN === "function" ? normTN(teamName) : String(teamName || "").toLowerCase();
  const sameTm = s => {
    const sk = typeof normTN === "function" ? normTN(s) : String(s || "").toLowerCase();
    return sk === tmKey || (typeof lpNameEq === "function" && lpNameEq(s, teamName));
  };
  const allSrcs = [fdAll && fdAll.leagues && fdAll.leagues[String(leagueId)], ofAll && ofAll.leagues && ofAll.leagues[String(leagueId)]].filter(Boolean);
  let row = null, recent = [], upcoming = [];
  /* v170：缓存 recent 是全联赛最近约 15 场、单队通常只占约 2 场，此前取首个非空源
     导致球队页「近10场」只剩 2 场。改为双源合并去重，并用 ESPN 该联赛近 70 天
     记分板补齐真实近 10 场（免 Key，失败静默回退缓存）。 */
  const dedupeMs = list => { const seen = new Set(); return list.filter(m => { const k = [m.date, normTN(m.home || ""), normTN(m.away || "")].join("|"); if (seen.has(k)) return false; seen.add(k); return true; }); };
  for (const s of allSrcs) {
    if (!row) row = (s.standings || []).find(r => sameTm(r.team_name));
    recent = recent.concat((s.recent || []).filter(m => sameTm(m.home) || sameTm(m.away)));
    upcoming = upcoming.concat((s.upcoming || []).filter(m => sameTm(m.home) || sameTm(m.away)));
  }
  recent = dedupeMs(recent);
  /* v170：双源合并后须剔除已过期「后续赛程」（陈旧缓存的 upcoming 混入会让下一场显示旧场次） */
  const _todayIso = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  upcoming = dedupeMs(upcoming).filter(m => String(m.date || "") >= _todayIso).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  try {
    const slug = (typeof ESPN_BY_ID !== "undefined" && ESPN_BY_ID[leagueId]) || null;
    if (slug) {
      const ds = off => { const d = new Date(Date.now() + off * 864e5); return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`; };
      const r = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${ds(0)}`, {}, 4000);
      if (r && r.ok) {
        const j = await r.json();
        const espnRecent = [];
        (j.events || []).forEach(ev => {
          const comp = ev.competitions && ev.competitions[0]; if (!comp) return;
          const st = comp.status && comp.status.type && comp.status.type.state;
          if (st !== "post") return;
          const cs = comp.competitors || [];
          const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1];
          if (!hh || !aa || !hh.team || !aa.team) return;
          if (!sameTm(hh.team.displayName) && !sameTm(aa.team.displayName)) return;
          const hg = Number(hh.score), ag = Number(aa.score);
          if (!isFinite(hg) || !isFinite(ag)) return;
          espnRecent.push({ date: String(ev.date || "").slice(0, 10), time: String(ev.date || "").slice(11, 16), round: lg.cn, home: hh.team.displayName, away: aa.team.displayName, hg, ag, _espnId: ev.id, _slug: slug });
        });
        if (espnRecent.length) recent = dedupeMs(espnRecent.concat(recent));
      }
    }
  } catch (e) {}
  recent.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const elo = lookupElo(teamName);
  const nextM = upcoming[0] || null;
  const nextIso = nextM ? (nextM.date + (nextM.time ? "T" + nextM.time + ":00Z" : "T12:00:00Z")) : "";
  const last10 = recent.filter(m => m.hg != null && m.ag != null).slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 10);
  const derivedForm = (row && row.form) ? row.form : last10.slice(0, 5).map(m => { const isH = sameTm(m.home); const gf = isH ? m.hg : m.ag, ga = isH ? m.ag : m.hg; return gf > ga ? "W" : gf === ga ? "D" : "L"; }).join("");
  const formHtml = derivedForm ? derivedForm.split("").map(c => `<span class="badge ${c==="W"?"bW":c==="D"?"bD":"bL"}">${c === "W" ? "胜" : c === "D" ? "平" : "负"}</span>`).join(" ") : "—";
  let html = `<div class="tm-hero">
    <div class="tmn">${esc(tcn(teamName))}</div>
    <div class="tme">${esc(teamName)} · ${esc(lg.cn)}</div>
    <div class="tm-kpis">
      <div class="tm-kpi"><div class="v">${row ? row.position : "—"}</div><div class="l">${esc(lg.cn)}排名</div></div>
      <div class="tm-kpi"><div class="v">${elo ? Math.round(elo.elo) : "—"}</div><div class="l">Club Elo</div></div>
      <div class="tm-kpi"><div class="v">${row ? `${row.won}/${row.drawn}/${row.lost}` : "—"}</div><div class="l">联赛战绩</div></div>
      <div class="tm-kpi"><div class="v" style="font-size:12px;margin-top:3px">${formHtml}</div><div class="l">近5场</div></div>
    </div>
  </div>`;
  if (nextM) {
    const nextLocal = nextIso ? `${ymd(nextIso)} ${nextM.time ? hhmm(nextIso) : "待定"}` : `${nextM.date} ${nextM.time || "待定"}`;
    html += `<div class="next-card">
      <div class="next-head"><span>⏱️ 下一场比赛 · ${esc(lg.cn)} ${esc(nextM.round || "")}</span><span class="cd-pill">${esc(fmtCountdown(nextIso))}</span></div>
      <div class="next-vs"><span>${esc(tcn(nextM.home))}</span><span style="color:var(--mut);font-size:13px">VS</span><span>${esc(tcn(nextM.away))}</span></div>
      <div class="note" style="margin-top:6px">开赛时间（北京时间）：${esc(nextLocal)}</div>
    </div>`;
  }
  /* v77：走势汇总（近10场胜平负/进失球）+ 核心球员/球员状态补充区 */
  if (last10.length) {
    let w2 = 0, d2 = 0, l2 = 0, gf2 = 0, ga2 = 0;
    last10.forEach(m => { const isH = sameTm(m.home); const gf = isH ? m.hg : m.ag, ga = isH ? m.ag : m.hg; gf2 += gf; ga2 += ga; if (gf > ga) w2++; else if (gf === ga) d2++; else l2++; });
    const n2 = w2 + d2 + l2;
    html += `<div class="card"><h3>📈 近${n2}场走势</h3><div class="kv"><span>战绩</span><b>${w2}胜 ${d2}平 ${l2}负</b></div><div class="kv"><span>进 / 失</span><b>${gf2} / ${ga2}</b></div><div class="kv"><span>场均进球 / 场均失球</span><b>${(gf2 / n2).toFixed(2)} / ${(ga2 / n2).toFixed(2)}</b></div></div>`;
  }
  await Promise.all([loadPlayereloCache(), loadFplCache()]).catch(() => {});
  html += peFplHtml(teamName);
  const allMs = upcoming.map(m => ({ ...m, _up: true })).concat(recent.map(m => ({ ...m, _up: false })));
  allMs.forEach((m, i) => { m._idx = i; });
  window._cacheTeamCtx = { teamName, leagueId, list: allMs };
  const byMonth = {};
  allMs.forEach(m => { const mk = (m.date || "").slice(0, 7).replace("-", "/") || "近期"; (byMonth[mk] = byMonth[mk] || []).push(m); });
  if (Object.keys(byMonth).length) {
    html += `<div class="card"><h3>全部比赛（后续赛程 &amp; 近期赛果）</h3>` + Object.keys(byMonth).sort().reverse().map(mk => {
      return `<div class="mth-hd">${esc(mk)}</div>` + byMonth[mk].map(m => {
        const isH = m.home === teamName;
        const done = !m._up && m.hg != null && m.ag != null;
        const win = done && (isH ? m.hg > m.ag : m.ag > m.hg);
        const draw = done && m.hg === m.ag;
        const badge = done ? `<span class="badge ${win?"bW":draw?"bD":"bL"}">${win?"W":draw?"D":"L"}</span>` : `<span class="badge lgbadge">${esc(fmtCountdown(m.date + (m.time ? "T" + m.time + ":00Z" : "T12:00:00Z")))}</span>`;
        const cst = (m.date && m.time) ? new Date(m.date + "T" + m.time + ":00Z") : null;
        const cstTxt = cst && !isNaN(cst) ? `${cst.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" })}<br>${cst.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" })}` : `${esc(m.date)}<br>${esc(m.time || "")}`;
        return `<div class="tm-fx" onclick="openCacheMatch(${m._idx})" style="cursor:pointer" title="查看比赛详情">
          <div class="meta">${esc(m.round || lg.cn)}<br>${cstTxt}</div>
          <div class="pair"><div class="${isH?"me":""}">${esc(tcn(m.home))}</div><div class="${!isH?"me":""}">${esc(tcn(m.away))}</div></div>
          <div class="rt">${done ? `<div style="font-weight:800;font-size:15px">${m.hg} : ${m.ag}</div>` : ""}<div style="margin-top:3px">${badge}</div></div>
        </div>`;
      }).join("");
    }).join("") + `</div>`;
  } else {
    html += `<div class="empty">当前免费缓存中暂无该队更多赛程，可配置 BSD Token 或 API-Football Key 获取实时全量数据。</div>`;
  }
  box.innerHTML = html;
}
/* v170：缓存球队页比赛行此前无点击绑定（点不开）。ESPN 补齐的场次直达 ESPN 详情；
   纯缓存场次渲染本地详情卡（比分/半场/时间/轮次），可返回球队页。 */
function openCacheMatch(idx) {
  const ctx = window._cacheTeamCtx;
  if (!ctx || !ctx.list || !ctx.list[idx]) return;
  const m = ctx.list[idx];
  const lg = LG[ctx.leagueId] || { cn: "联赛" };
  if (m._espnId && m._slug && typeof openEspnMatch === "function") { openEspnMatch(m._slug, m._espnId, lg.cn); return; }
  const box = $("teamDetail");
  const done = m.hg != null && m.ag != null;
  const iso = m.date ? (m.date + (m.time ? "T" + m.time + ":00Z" : "T12:00:00Z")) : "";
  const when = iso ? `${ymd(iso)} ${m.time ? hhmm(iso) : "待定"}（北京时间）` : "时间待定";
  box.innerHTML = `<div class="card">
    <button class="btn ghost" onclick="openCacheTeam('${esc(ctx.teamName).replace(/'/g, "\\'")}', ${Number(ctx.leagueId) || 0})">← 返回球队</button>
    <div style="margin-top:10px"><span class="badge lgbadge">${esc(m.round || lg.cn)}</span> <span style="color:var(--mut);font-size:12px">${esc(when)}</span></div>
    <div style="display:flex;align-items:center;gap:10px;margin-top:14px">
      <div style="flex:1;text-align:center">${crestImg(m.home)}<div style="font-size:17px;font-weight:700">${esc(tcn(m.home))}</div><div class="note">${esc(m.home)}</div></div>
      <div style="font-size:26px;font-weight:800">${done ? `${m.hg} : ${m.ag}` : "VS"}</div>
      <div style="flex:1;text-align:center">${crestImg(m.away)}<div style="font-size:17px;font-weight:700">${esc(tcn(m.away))}</div><div class="note">${esc(m.away)}</div></div>
    </div>
    ${m.ht ? `<div style="text-align:center;color:var(--mut);font-size:12px;margin-top:6px">半场 ${esc(m.ht)}</div>` : ""}
    <div class="note" style="margin-top:12px">${done ? "已完赛" : "未开赛 · " + esc(fmtCountdown(iso))} · 数据来源：免费缓存聚合</div>
  </div>`;
  showView("team");
}
let LG_WD_GEN = 0;
async function openLeague(id) {
  try { localStorage.setItem("fp3_league", id); } catch (e) {}
  showView("league");
  if ($("backLeague")) $("backLeague").style.display = "";
  const lg = LG[id] || { cn: "联赛", ct: "" };
  const box = $("leagueDetail");
  box.innerHTML = '<div class="spin">加载联赛数据…</div>';
  /* v97（N40）：加载看门狗——兜底链串行拉多个缓存/接口，任一环节卡住此前会无限转圈；
     12 秒后仍停在转圈则给超时提示与重试（正常渲染会替换掉 .spin，看门狗自动失效） */
  const wdGen = ++LG_WD_GEN;
  setTimeout(() => { if (wdGen === LG_WD_GEN && box.querySelector(".spin")) box.innerHTML = `<div class="empty">加载超时，网络可能较慢或数据源暂时无响应。<br><button class="btn ghost" onclick="openLeague(${id})" style="margin-top:10px">重试</button></div>`; }, 12000);
  /* v77：预加载 Football Charts 模型概率，缓存联赛页的赛程行可附带外部模型对照（ofMatchRow 同步查 FC_CACHE） */
  await loadFcCache().catch(() => {});
  if (getBsdKey()) {
    const bid = await resolveBsdLeagueId(id, lg).catch(() => null);
    if (bid) {
      CUR_BSD_LG = id;
      try { box.innerHTML = await openLeagueBSD(id, lg, bid); return; } catch (e) {}
    }
  }
  const fdAll = await loadFootballDataCache();
  const fdLg = fdAll && fdAll.leagues && fdAll.leagues[String(id)];
  if (fdLg) {
    box.innerHTML = renderOpenFootballLeague(id, lg, fdLg, fdAll.updatedAt, "football-data.org");
    return;
  }
  /* v62：Sportmonks 免费档（丹超/苏超）作这两个联赛的第二数据源，结构同开源缓存 */
  const smAll = await loadSportmonksCache();
  const smLg = smAll && smAll.leagues && smAll.leagues[String(id)];
  if (smLg) {
    box.innerHTML = renderOpenFootballLeague(id, lg, smLg, smAll.updatedAt, "Sportmonks");
    return;
  }
  /* v63：GOLMUN TV 的 K 联赛官方积分榜（kleague.com 记录页）作韩K联/韩K2联兜底，署名链接为其使用条件 */
  const klAll = await loadKleagueCache();
  const klLg = klAll && klAll.leagues && klAll.leagues[String(id)];
  if (klLg) {
    box.innerHTML = renderOpenFootballLeague(id, lg, klLg, klAll.updatedAt, "GOLMUN TV") +
      `<p class="note" style="margin-top:8px">Data: <a href="https://thesportswave.net/k-league-standings" target="_blank" rel="noopener">GOLMUN TV</a></p>`;
    return;
  }
  /* v64：GOAL API 主要联赛积分榜（五大联赛/欧冠/欧联等 13 个）作缓存兜底链尾 */
  const gaAll = await loadGoalapiCache();
  const gaLg = gaAll && gaAll.leagues && gaAll.leagues[String(id)];
  if (gaLg) {
    box.innerHTML = renderOpenFootballLeague(id, lg, gaLg, gaAll.updatedAt, "GOAL API");
    return;
  }
  /* v64：OpenFoot 积分榜（38 个联赛）作缓存兜底链最尾，覆盖 GOAL API 未含的联赛 */
  const oftAll = await loadOpenfootCache();
  const oftLg = oftAll && oftAll.leagues && oftAll.leagues[String(id)];
  if (oftLg) {
    box.innerHTML = renderOpenFootballLeague(id, lg, oftLg, oftAll.updatedAt, "OpenFoot");
    return;
  }
  /* v68：SDP Sandbox 积分榜（英超/西甲，由 events 计算生成）作缓存兜底链最尾 */
  const sdpAll = await loadSdpCache();
  const sdpLg = sdpAll && sdpAll.leagues && sdpAll.leagues[String(id)];
  if (sdpLg) {
    box.innerHTML = renderOpenFootballLeague(id, lg, sdpLg, sdpAll.updatedAt, "Sports Data Platform");
    return;
  }
  /* v77：SportScore 积分榜（欧冠/欧联/世界杯）接入回退链，展示时按其条款挂署名 */
  await loadSportscoreCache();
  const ssLg = ssLeagueData(id);
  if (ssLg) {
    box.innerHTML = renderOpenFootballLeague(id, lg, ssLg, SS_STANDINGS_CACHE.updatedAt, "SportScore") +
      `<p class="note" style="margin-top:8px">Powered by <a href="https://sportscore.com/" target="_blank" rel="dofollow">SportScore</a></p>`;
    return;
  }

  try {
    let season = 2026, firstErr = "";
    const grab = async (p, ttl) => { try { return await api(p, ttl); } catch (e) { if (!firstErr && e.message !== "NO_KEY") firstErr = e.message; if (e.message === "NO_KEY") throw e; return []; } };
    const lgInfo = await grab(`/leagues?id=${id}`, 24*3600*1000);
    const seasons = (lgInfo[0] && lgInfo[0].seasons) || [];
    if (seasons.length) { const cur = seasons.find(s => s.current) || seasons[seasons.length - 1]; if (cur) season = cur.year; }
    const [stand, lgFx] = await Promise.all([
      grab(`/standings?league=${id}&season=${season}`, 6*3600*1000),
      grab(`/fixtures?league=${id}&season=${season}&timezone=Asia/Shanghai`, 30*60*1000)
    ]);
    const recent = fxLast(lgFx, 8), upcoming = fxNext(lgFx, 12);
    let html = `<div class="lghead" style="margin-top:4px"><img src="${leagueLogo(id)}" alt="">${esc(lg.cn)} <span class="c">${esc(lg.ct)} · ${season} 赛季</span></div>`;
    const table = stand && stand[0] && stand[0].league && stand[0].league.standings ? stand[0].league.standings[0] : null;
    if (table) {
      html += `<div class="card"><h3>积分榜 <span style="font-size:11px;color:var(--mut);font-weight:400">点任意球队查看详情</span></h3><div class="tblwrap"><table class="stand"><tr><th>#</th><th style="text-align:left">球队</th><th>赛</th><th>胜</th><th>平</th><th>负</th><th>净</th><th>分</th><th>近5场</th></tr>` +
        table.map(r => `<tr class="trow" onclick="openTeam(${r.team.id})"><td><span class="rk">${r.rank}</span></td><td class="tm"><img src="${teamLogo(r.team.id)}" alt="" onerror="this.style.display='none'">${esc(tcn(r.team.name))}</td><td>${r.all.played}</td><td>${r.all.win}</td><td>${r.all.draw}</td><td>${r.all.lose}</td><td>${r.goalsDiff}</td><td><b>${(()=>{const a=Number(r.all.win),b=Number(r.all.draw);return (r.all&&r.all.win!=null&&r.all.draw!=null&&Number.isFinite(a)&&Number.isFinite(b))?a*3+b:r.points;})()}</b></td><td><span class="fdots">${(r.form||"").split("").map(c=>`<span class="badge ${c==="W"?"bW":c==="D"?"bD":"bL"}">${c==="W"?"胜":c==="D"?"平":"负"}</span>`).join("")}</span></td></tr>`).join("") + "</table></div></div>";
    }
    if (recent && recent.length) html += `<div class="card"><h3>最近赛果</h3>${recent.map(f=>matchRow(f,"data")).join("")}</div>`;
    if (upcoming && upcoming.length) html += `<div class="card"><h3>后续赛程</h3>${upcoming.map(f=>matchRow(f,"data")).join("")}</div>`;
    if (!table && !(recent||[]).length && !(upcoming||[]).length) {
      const olHtml = await loadOpenLigaDB(id, lg).catch(() => null);
      if (olHtml) { box.innerHTML = olHtml; return; }
      const ofAll = await loadOpenFootballCache();
      const ofLg = ofAll && ofAll.leagues && ofAll.leagues[String(id)];
      if (ofLg) { box.innerHTML = renderOpenFootballLeague(id, lg, ofLg, ofAll.updatedAt); return; }
      html += `<div class="empty">这个联赛当前没有取到数据（可能处于休赛期，或本赛季数据未更新）。${firstErr ? "<br>接口提示：" + esc(firstErr) : ""}${firstErr && firstErr.includes("season") ? "<br>说明：API-Football 免费版不开放当前赛季数据。在「比赛」页的「⚙️ 接口设置」里填入 BSD Token 后，联赛页会自动改走 BSD 显示。" : ""}<br><button class="btn ghost" onclick="openLeague(${id})" style="margin-top:10px">重试</button></div>`;
    }
    box.innerHTML = html;
  } catch (e) {
    const olHtml = await loadOpenLigaDB(id, lg).catch(() => null);
    if (olHtml) { box.innerHTML = olHtml; return; }
    const ofAll = await loadOpenFootballCache();
    const ofLg = ofAll && ofAll.leagues && ofAll.leagues[String(id)];
    if (ofLg) { box.innerHTML = renderOpenFootballLeague(id, lg, ofLg, ofAll.updatedAt); return; }
    if (e.message === "NO_KEY") { box.innerHTML = keySetupHtml(); return; }
    box.innerHTML = `<div class="empty">加载失败：${esc(e.message)}<br><button class="btn ghost" onclick="openLeague(${id})">重试</button></div>`;
  }
}

/* ---------- ② 数据：球队搜索与详情 ---------- */
let teamSearchSeq = 0;
async function searchTeams() {
  const seq = ++teamSearchSeq;
  const q0 = ($("teamSearch").value || "").trim();
  const q = TEAM_EN[q0] || q0;
  const box = $("teamResults");
  if (!q0) { box.innerHTML = '<p class="note" style="margin-top:8px">输入球队名搜索，中文英文都可以，如 阿森纳、皇家马德里、Arsenal。</p>'; return; }
  if (!hasKey()) {
    box.innerHTML = '<div class="spin">正在从本地缓存库搜索…</div>';
    const [fdAll, ofAll] = await Promise.all([loadFootballDataCache(), loadOpenFootballCache()]);
    if (seq !== teamSearchSeq) return;
    const hits = [];
    const seen = new Set();
    const ql = q0.toLowerCase(), qe = q.toLowerCase();
    const scanSrc = all => {
      if (!all || !all.leagues) return;
      Object.entries(all.leagues).forEach(([lid, lgData]) => {
        (lgData.standings || []).forEach(r => {
          const en = r.team_name || "";
          const cn = tcn(en);
          if (en.toLowerCase().includes(ql) || en.toLowerCase().includes(qe) || cn.toLowerCase().includes(ql)) {
            // 合并同一联赛中 Arsenal / Arsenal FC 等双源别名，不合并不同赛事或梯队。
            const name = normTN(en) || en.trim().toLowerCase();
            const k = lid + "|" + name.replace(/^(?:fc |afc )| (?:fc|afc)$/g, "");
            if (!seen.has(k)) { seen.add(k); hits.push({ lid: Number(lid), en, cn, lgCn: (LG[lid] && LG[lid].cn) || "" }); }
          }
        });
      });
    };
    scanSrc(fdAll); scanSrc(ofAll);
    if (hits.length) {
      box.innerHTML = hits.slice(0, 15).map(h => `<div class="teamrow" onclick="openCacheTeam('${esc(h.en).replace(/'/g, "\\'")}',${h.lid})">${crestImg(h.en)}${esc(h.cn)}<span class="c">${esc(h.lgCn)}</span></div>`).join("");
      return;
    }
    box.innerHTML = '<div class="empty">本地缓存未搜到该队。如需搜索全球更多球队，可点击顶部导航栏「⚙️」填入 API-Football Key。</div>' + keySetupHtml();
    try { box.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (e) {}
    return;
  }
  box.innerHTML = '<div class="spin">搜索中…</div>';
  try {
    const res = await api(`/teams?search=${encodeURIComponent(q)}`, 24*3600*1000);
    if (seq !== teamSearchSeq) return;
    const teams = res.filter(r => r.team && !r.team.national).slice(0, 12);
    teams.forEach(r => noteTeam(r.team.id, r.team.name));
    box.innerHTML = teams.length ? teams.map(r => `<div class="teamrow" onclick="openTeam(${r.team.id})"><img src="${teamLogo(r.team.id)}" alt="" onerror="this.style.display='none'">${esc(tcn(r.team.name))}${lang==="en" && TEAM_CN[r.team.name] ? `<span style="color:var(--mut);font-size:12px">${esc(TEAM_CN[r.team.name])}</span>` : ""}<span class="c">${esc(countryCN(r.team.country || ""))}</span></div>`).join("") : '<div class="empty">没搜到这支球队，换个名字试试。</div>';
  } catch (e) {
    if (seq !== teamSearchSeq) return;
    if (e.message === "NO_KEY") { box.innerHTML = '<div class="empty">球队搜索需要 API-Football Key：点击顶部导航栏的「⚙️」填一次 Key，之后即可搜索。</div>' + keySetupHtml(); return; }
    box.innerHTML = `<div class="empty">搜索失败：${esc(e.message)}</div>`;
  }
}
function fxLine(f, teamId) {
  const isH = f.teams.home.id === teamId;
  const opp = isH ? f.teams.away : f.teams.home;
  const s = isH ? f.goals.home : f.goals.away, c = isH ? f.goals.away : f.goals.home;
  const r = s > c ? "W" : s === c ? "D" : "L";
  return `<div class="fxrow"><span class="dt">${mmdd(f.fixture.date)}</span><span class="badge ${r==="W"?"bW":r==="D"?"bD":"bL"}">${r==="W"?"胜":r==="D"?"平":"负"}</span><span class="vs">${isH?"vs":"@ "}${tnmI(opp.name)} <span class="cp">${esc(leagueCN(f.league))}</span></span><span class="rs">${s}:${c}</span></div>`;
}
async function openTeam(id) {
  try { localStorage.setItem("fp3_team", id); } catch (e) {}
  showView("team");
  const box = $("teamDetail");
  box.innerHTML = '<div class="spin">加载球队数据…</div>';
  try {
    const [info, allFx] = await Promise.all([
      api(`/teams?id=${id}`, 24*3600*1000),
      teamSeasonFx(id)
    ]);
    const recent = fxLast(allFx, 10), next = fxNext(allFx, 8);
    const t = info[0] && info[0].team, v = info[0] && info[0].venue;
    if (!t) throw new Error("球队不存在");
    const done = recent.filter(f => FINISHED.includes(f.fixture.status.short)).sort((x,y)=>new Date(y.fixture.date)-new Date(x.fixture.date));
    const w = done.filter(f => (f.teams.home.id===id ? f.goals.home>f.goals.away : f.goals.away>f.goals.home)).length;
    const d = done.filter(f => f.goals.home===f.goals.away).length;
    await loadEloCache();
    const elo = lookupElo(t.name);
    const formBadges = done.slice(0, 5).map(f => { const isH = f.teams.home.id === id; const gf = isH ? f.goals.home : f.goals.away, ga = isH ? f.goals.away : f.goals.home; const c = gf > ga ? "W" : gf === ga ? "D" : "L"; return `<span class="badge ${c==="W"?"bW":c==="D"?"bD":"bL"}">${c}</span>`; }).join(" ");
    let html = `<div class="tm-hero">
      <img src="${teamLogo(t.id)}" alt="" onerror="this.style.display='none'">
      <div class="tmn">${tnm(t.name)}</div>
      <div class="tme">${esc(t.name)}${v && v.name ? " | " + esc(v.name) : ""}</div>
      <div class="tm-kpis">
        <div class="tm-kpi"><div class="v">${elo ? Math.round(elo.elo) : "—"}</div><div class="l">Club Elo</div></div>
        <div class="tm-kpi"><div class="v">${w}/${d}/${done.length-w-d}</div><div class="l">近${done.length}场战绩</div></div>
        <div class="tm-kpi"><div class="v">${next ? next.length : 0}</div><div class="l">后续赛程</div></div>
        <div class="tm-kpi"><div class="v" style="font-size:11px;margin-top:3px">${formBadges || "—"}</div><div class="l">近5场</div></div>
      </div>
    </div>`;
    if (next && next.length) {
      const nf = next[0];
      html += `<div class="next-card" onclick="openMatch(${nf.fixture.id},'team')" style="cursor:pointer">
        <div class="next-head"><span>⏱️ 下一场比赛 · ${esc(leagueCN(nf.league))}</span><span class="cd-pill">${esc(fmtCountdown(nf.fixture.date))}</span></div>
        <div class="next-vs"><span>${esc(tcn(nf.teams.home.name))}</span><span style="color:var(--mut);font-size:13px">VS</span><span>${esc(tcn(nf.teams.away.name))}</span></div>
        <div class="note" style="margin-top:6px">开赛时间：${new Date(nf.fixture.date).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false,timeZone:"Asia/Shanghai"})}</div>
      </div>`;
    }
    if (next && next.length) html += `<div class="card"><h3>后续赛程</h3>${next.map(f=>matchRow(f,"data")).join("")}</div>`;
    /* v77：核心球员 Elo + FPL 球员状态补充区（此前仅预测卡展示） */
    await Promise.all([loadPlayereloCache(), loadFplCache()]).catch(() => {});
    html += peFplHtml(t.name);
    let gfT = 0, gaT = 0;
    done.forEach(f => { const isH = f.teams.home.id === id; gfT += isH ? f.goals.home || 0 : f.goals.away || 0; gaT += isH ? f.goals.away || 0 : f.goals.home || 0; });
    html += `<div class="card"><h3>近 ${done.length} 场战绩（${w}胜 ${d}平 ${done.length-w-d}负）</h3><div class="kv"><span>近${done.length}场进 / 失</span><b>${gfT} / ${gaT}</b></div>${done.map(f=>fxLine(f, id)).join("")}
      <p style="margin-top:10px"><button class="btn ghost" onclick="loadCorners(${id}, this, 0)">加载近5场角球 / 罚牌数据</button></p><div id="corners-${id}"></div></div>`;
    box.innerHTML = html;
  } catch (e) {
    if (e.message === "NO_KEY") { box.innerHTML = keySetupHtml(); return; }
    box.innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
  }
}
async function loadCorners(teamId, btn, excludeId) {
  btn.disabled = true; btn.textContent = "加载中…";
  const box = $("corners-" + teamId);
  try {
    const fixtures = fxLast(await teamSeasonFx(teamId), 5, excludeId).filter(f => f.fixture.id > 0);
    if (!fixtures.length) { box.innerHTML = '<div class="empty">角球/罚牌来自 API-Football 的单场统计，BSD 数据源不提供这一项；这支球队近期没有可用的 API-Football 场次。</div>'; btn.disabled = false; btn.textContent = "加载近5场角球 / 罚牌数据"; return; }
    let tc=0, tyc=0, trc=0, rows="";
    for (const f of fixtures) {
      const st = await api(`/fixtures/statistics?fixture=${f.fixture.id}`, 24*3600*1000);
      const mine = st.find(s => s.team.id === teamId), oppo = st.find(s => s.team.id !== teamId);
      const get = (s, tt) => { const it = (s && s.statistics || []).find(x => x.type === tt); return it ? it.value : null; };
      const c1 = get(mine,"Corner Kicks"), c2 = get(oppo,"Corner Kicks"), y1 = get(mine,"Yellow Cards"), r1 = get(mine,"Red Cards");
      if (c1 != null) tc += Number(c1); if (y1 != null) tyc += Number(y1); if (r1 != null) trc += Number(r1);
      const opp = f.teams.home.id === teamId ? f.teams.away : f.teams.home;
      rows += `<div class="fxrow"><span class="dt">${mmdd(f.fixture.date)}</span><span class="vs">vs ${esc(tcn(opp.name))}</span><span class="cp">角球 ${c1 ?? "-"}:${c2 ?? "-"} · 黄牌 ${y1 ?? "-"} · 红牌 ${r1 ?? "-"}</span></div>`;
    }
    const n = fixtures.length || 1;
    box.innerHTML = `<div class="kv"><span>近${fixtures.length}场场均角球（本队）</span><b>${(tc/n).toFixed(1)}</b></div><div class="kv"><span>场均黄牌</span><b>${(tyc/n).toFixed(1)}</b></div><div class="kv"><span>场均红牌</span><b>${(trc/n).toFixed(2)}</b></div>${rows}`;
    btn.style.display = "none";
  } catch (e) { box.innerHTML = `<p class="note">角球数据加载失败：${esc(e.message)}</p>`; btn.disabled = false; btn.textContent = "重试"; }
}
