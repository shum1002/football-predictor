"use strict";
/* ---------- 资讯模块：ESPN 免费新闻流 + 全球伤停突发交叉佐证（免密钥） ---------- */
// ESPN 使用小写联赛路径；id 与站内积分榜球队表对应。
const NEWS_LEAGUES = [
  { id: 39, code: "eng.1", cn: "英超" },
  { id: 140, code: "esp.1", cn: "西甲" },
  { id: 135, code: "ita.1", cn: "意甲" },
  { id: 78, code: "ger.1", cn: "德甲" },
  { id: 61, code: "fra.1", cn: "法甲" },
  { id: 2, code: "uefa.champions", cn: "欧冠" }
];
let newsStandings = null;
let NEWS_ALL = [];
let NEWS_READY = false;
let NEWS_LOADED_AT = 0;
let NEWS_FILTER = "all";
let NEWS_FAILED = new Set();
let newsRequest = null;

function newsTime(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  if (diff >= 0 && diff < 3600e3) return Math.max(1, Math.round(diff / 60e3)) + " 分钟前";
  if (diff >= 0 && diff < 86400e3) return Math.round(diff / 3600e3) + " 小时前";
  const p = d.toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }).split("-");
  return Number(p[1]) + "-" + Number(p[2]) + " " + d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" });
}

function newsCardHtml(a) {
  const img = a.images && a.images[0] && a.images[0].url;
  const href = a.links && a.links.web && a.links.web.href;
  const url = /^https?:\/\//i.test(href || "") ? href : "https://www.espn.com/soccer/story/_/id/" + encodeURIComponent(a.id);
  const t = newsTime(a.lastModified || a.published);
  const lg = NEWS_FILTER === "all" ? (a._leagues || [a._lg]).join(" · ") : NEWS_FILTER;
  const by = a.byline ? esc(a.byline) + " · " : "";
  const imgHtml = img ? '<span class="news-img"><img src="' + esc(img) + '" alt="" loading="lazy" onerror="this.parentElement.style.display=\'none\'"></span>' : "";
  const lgHtml = lg ? '<span class="news-lg">' + esc(lg) + "</span>" : "";
  const descHtml = a.description ? '<span class="news-d">' + esc(a.description) + "</span>" : "";
  return `<a class="newscard" href="${esc(url)}" target="_blank" rel="noopener noreferrer">
    ${imgHtml}
    <span class="news-body">
      <span class="news-top">${lgHtml}<span class="news-t">${esc(t)}</span></span>
      <span class="news-h">${esc(a.headline || "")}</span>
      ${descHtml}
      <span class="news-meta">${by}ESPN</span>
    </span>
  </a>`;
}

function intelNewsCardHtml(n) {
  const cls = (n.confidence || "").includes("高可信") ? "hi" : (n.confidence || "").includes("中可信") ? "md" : "lo";
  const confShort = (n.confidence || "").split("（")[0];
  const safeHref = /^https?:\/\//i.test(n.url || "") ? n.url : "#";
  return `<a class="newscard" href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer">
    <span class="news-body">
      <span class="news-top">
        <span class="news-lg">${esc(n.teamZh)} · ${esc(n.category)}</span>
        <span class="intel-tag ${cls}">${esc(confShort)}</span>
        <span class="news-t">${esc(n.publishedAt || "")}</span>
      </span>
      <span class="news-h">${esc(n.title || "")}</span>
      <span class="news-meta">交叉佐证来源：${esc(n.source || "")}</span>
    </span>
  </a>`;
}

function renderNews() {
  const box = $("newsList");
  if (!box) return;
  if (NEWS_FILTER === "伤停突发") {
    const items = window.FootballIntel ? window.FootballIntel.getAllBreakingNews() : [];
    if (!items.length) {
      box.innerHTML = '<div class="empty">暂无已聚合的伤停与突发情报（等待定时任务同步 intel.json）。</div>';
      return;
    }
    box.innerHTML = '<div class="news-src">来源：BBC / Sky Sports / ESPN / The Guardian / 中文资讯索引 · 雷速中文名基准交叉佐证</div>' + items.map(intelNewsCardHtml).join("");
    return;
  }
  const list = NEWS_FILTER === "all" ? NEWS_ALL : NEWS_ALL.filter(a => a._lg === NEWS_FILTER || a._leagues?.includes(NEWS_FILTER));
  const failed = NEWS_FILTER === "all" ? NEWS_FAILED.size === NEWS_LEAGUES.length : NEWS_FAILED.has(NEWS_FILTER);
  if (failed) {
    const intel = window.FootballIntel;
    const lg = NEWS_LEAGUES.find(x => x.cn === NEWS_FILTER);
    const rows = lg ? newsStandings?.leagues?.[lg.id]?.standings || [] : [];
    const teams = new Set(rows.map(r => intel?.resolveLeisuName(r.team_name)));
    const fallback = (intel?.getAllBreakingNews() || []).filter(n => !lg || teams.has(n.teamZh));
    const stamp = intel?.state.updatedAt;
    const source = list.length ? "上次获取的 ESPN 新闻" : fallback.length
      ? "站内球队伤停与突发资讯" + (stamp ? " · 同步于 " + esc(newsTime(stamp)) : "") : "暂无可用的站内资讯";
    box.innerHTML = `<div class="news-src">暂时无法连接 ESPN · ${source} <button class="btn ghost" onclick="loadNews(true)">重新加载</button></div>` +
      (list.length ? list.map(newsCardHtml).join("") : fallback.slice(0, 40).map(intelNewsCardHtml).join(""));
    return;
  }
  if (!list.length) {
    box.innerHTML = `<div class="empty">${NEWS_READY ? "暂无相关资讯" : "加载足球资讯…"}</div>`;
    return;
  }
  const html = list.map(newsCardHtml).join("");
  box.innerHTML = `<div class="news-src">来源：ESPN 全球足球新闻 · 免密钥 · 约 10 分钟缓存</div>` + html;
}

function setNewsFilter(f, btn) {
  NEWS_FILTER = f;
  if (btn) {
    const wrap = $("newsFilter");
    if (wrap) wrap.querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === btn));
  }
  if (f === "伤停突发" && window.FootballIntel) {
    window.FootballIntel.load().then(() => renderNews());
    return;
  }
  renderNews();
}

function loadNews(force = false) {
  if (!newsRequest) newsRequest = refreshNews(force).finally(() => { newsRequest = null; });
  return newsRequest;
}

async function refreshNews(force) {
  if (window.FootballIntel) {
    window.FootballIntel.load().then(() => { if (NEWS_FILTER === "伤停突发") renderNews(); });
  }
  if (!force && NEWS_READY && Date.now() - NEWS_LOADED_AT < 10 * 60 * 1000) { renderNews(); return; }
  NEWS_FAILED.clear();
  if (!NEWS_ALL.length) NEWS_READY = false;
  renderNews();
  const cached = !force && cacheGet("espn_news_by_league", 10 * 60 * 1000);
  if (cached && cached.length) {
    NEWS_ALL = cached; NEWS_READY = true; NEWS_LOADED_AT = Date.now(); renderNews();
  }
  try {
    // 冷启动首个联赛一到就显示。已有内容时保留旧列表，避免慢源导致闪空。
    const seen = new Map();
    const latest = () => [...seen.values()].sort((a, b) =>
      Date.parse(b.lastModified || b.published || 0) - Date.parse(a.lastModified || a.published || 0));
    let firstPaint = !NEWS_ALL.length;
    await Promise.all(NEWS_LEAGUES.map(async lg => {
      try {
        const r = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg.code}/news?limit=18`, {}, 9000);
        if (!r.ok) throw new Error("HTTP " + r.status);
        const j = await r.json();
        for (const a of (j.articles || [])) {
          if (!a?.id) continue;
          if (!seen.has(a.id)) seen.set(a.id, { ...a, _lg: lg.cn, _leagues: [] });
          const leagues = seen.get(a.id)._leagues;
          if (!leagues.includes(lg.cn)) leagues.push(lg.cn);
        }
        if (seen.size && (firstPaint || lg.cn === NEWS_FILTER)) {
          firstPaint = false;
          NEWS_ALL = latest();
          renderNews();
        }
      } catch (err) { NEWS_FAILED.add(lg.cn); }
    }));
    const merged = latest();
    if (merged.length || !NEWS_FAILED.size) {
      NEWS_ALL = merged;
      NEWS_LOADED_AT = Date.now();
      if (!NEWS_FAILED.size) cacheSet("espn_news_by_league", merged);
    }
  } catch (e) {
    NEWS_FAILED = new Set(NEWS_LEAGUES.map(lg => lg.cn));
  }
  if (NEWS_FAILED.size) {
    // 直连受限时，沿用站内定时同步的情报与积分榜，保留分类和手动重试。
    await Promise.allSettled([
      window.FootballIntel?.load(),
      loadFootballDataCache().then(data => { newsStandings = data; })
    ]);
    NEWS_LOADED_AT = Date.now();
  }
  NEWS_READY = true;
  renderNews();
}
