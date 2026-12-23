"use strict";
/* ---------- 资讯模块：ESPN 免费新闻流 + 全球伤停突发交叉佐证（免密钥） ---------- */
const NEWS_LEAGUES = [
  { code: "ENG.1", cn: "英超" },
  { code: "ESP.1", cn: "西甲" },
  { code: "ITA.1", cn: "意甲" },
  { code: "GER.1", cn: "德甲" },
  { code: "FRA.1", cn: "法甲" },
  { code: "UEFA.CHAMPIONS", cn: "欧冠" }
];
let NEWS_ALL = [];
let NEWS_READY = false;
let NEWS_LOADED_AT = 0;
let NEWS_FILTER = "all";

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
  const url = (a.links && a.links.web && a.links.web.href) || ("https://www.espn.com/soccer/story/_/id/" + a.id);
  const t = newsTime(a.lastModified || a.published);
  const lg = a._lg || "";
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
  const box = $("#newsList");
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
  const list = NEWS_FILTER === "all" ? NEWS_ALL : NEWS_ALL.filter(a => a._lg === NEWS_FILTER);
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
    const wrap = $("#newsFilter");
    if (wrap) wrap.querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === btn));
  }
  if (f === "伤停突发" && window.FootballIntel) {
    window.FootballIntel.load().then(() => renderNews());
    return;
  }
  renderNews();
}

async function loadNews() {
  if (window.FootballIntel) {
    window.FootballIntel.load().then(() => { if (NEWS_FILTER === "伤停突发") renderNews(); });
  }
  const box = $("#newsList");
  if (NEWS_READY && Date.now() - NEWS_LOADED_AT < 10 * 60 * 1000) { renderNews(); return; }
  if (box) box.innerHTML = '<div class="spin">加载足球资讯…</div>';
  const cached = cacheGet("espn_news", 10 * 60 * 1000);
  if (cached && cached.length) {
    NEWS_ALL = cached; NEWS_READY = true; NEWS_LOADED_AT = Date.now(); renderNews();
  }
  try {
    const settled = await Promise.allSettled(NEWS_LEAGUES.map(async lg => {
      const r = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg.code}/news?limit=18`, {}, 9000);
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      return (j.articles || []).map(a => Object.assign({}, a, { _lg: lg.cn }));
    }));
    const merged = [], seen = new Set();
    settled.forEach(res => {
      if (res.status === "fulfilled" && Array.isArray(res.value)) res.value.forEach(a => {
        if (a && a.id && !seen.has(a.id)) { seen.add(a.id); merged.push(a); }
      });
    });
    merged.sort((a, b) => (new Date(b.lastModified || b.published || 0)) - (new Date(a.lastModified || a.published || 0)));
    if (merged.length) {
      NEWS_ALL = merged; NEWS_READY = true; NEWS_LOADED_AT = Date.now(); cacheSet("espn_news", merged);
      renderNews();
    } else if (!NEWS_READY) {
      NEWS_READY = true;
      if (box) box.innerHTML = `<div class="empty">暂时无法连接 ESPN 资讯源，请检查网络后重试。<br><button class="btn ghost" style="margin-top:8px" onclick="NEWS_READY=false;NEWS_LOADED_AT=0;loadNews()">重新加载</button></div>`;
    } else {
      renderNews();
    }
  } catch (e) {
    if (box && !NEWS_READY) box.innerHTML = `<div class="empty">资讯加载失败：${esc(e && e.message || e)}</div>`;
  }
}
