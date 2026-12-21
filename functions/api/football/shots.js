// GET /api/football/shots
//   1) ?url=<sofascore api path/url>           白名单透传，便于联调/校准坐标（?raw=1）
//   2) ?event=<espnId>&home=&away=&date=       自动在 Sofascore 搜索比赛并取 shotmap，标准化后返回
//
// 说明：Sofascore 对机房 IP 有 Cloudflare 风控（本机/云主机直连均 403）。
// Cloudflare Pages Function 的出口 IP 信誉可能不同，需部署后实测；若仍被拦，
// 前端会静默隐藏射门图卡片，此时需改用付费数据 API（见 docs/深度数据与消息推送部署.md）。
import { json, preflight, nameScore } from "../_lib/core.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const SF_HEADERS = {
  "User-Agent": UA,
  "Accept": "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9,zh-CN;q=0.8",
  "Referer": "https://www.sofascore.com/",
  "Origin": "https://www.sofascore.com",
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin"
};

function sfUrl(u) {
  if (/^https?:\/\//i.test(u)) return u;
  return "https://www.sofascore.com" + (u.startsWith("/") ? u : "/api/v1/" + u);
}
function isAllowed(u) {
  try { const h = new URL(sfUrl(u)).hostname; return /(^|\.)sofascore\.com$/i.test(h); }
  catch (e) { return false; }
}

async function sfGet(u) {
  const res = await fetch(sfUrl(u), { headers: SF_HEADERS, cf: { cacheTtl: 60, cacheEverything: true } });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch (e) { body = { _raw: text.slice(0, 300) }; }
  return { status: res.status, ok: res.ok, body };
}

function mapShot(s, idx) {
  const c = s.playerCoordinates || s.coordinates || {};
  const x = num(c.x != null ? c.x : s.x);
  const y = num(c.y != null ? c.y : s.y);
  if (x == null || y == null) return null;
  const player = (s.player && (s.player.name || s.player.shortName)) || s.playerName || "";
  return {
    x, y,
    isHome: typeof s.isHome === "boolean" ? s.isHome : (s.team === "home"),
    result: s.shotType || s.resultType || s.eventType || s.outcome || "off",
    situation: s.situation || "",
    xg: num(s.xg != null ? s.xg : (s.shot && s.shot.xg)),
    minute: s.time != null ? s.time : (s.timeSeconds != null ? Math.round(s.timeSeconds / 60) : ""),
    player
  };
}
function num(v) { const n = typeof v === "number" ? v : parseFloat(v); return Number.isFinite(n) ? n : null; }

function dateScore(ts, dateStr) {
  if (!dateStr || !ts) return 0.5;
  const d = new Date(ts * 1000);
  let target;
  if (/^\d{8}$/.test(dateStr)) target = Date.UTC(+dateStr.slice(0, 4), +dateStr.slice(4, 6) - 1, +dateStr.slice(6, 8));
  else { const t = Date.parse(dateStr); if (!Number.isFinite(t)) return 0.5; target = t; }
  const dayMs = 86400000;
  const diff = Math.abs(d.getTime() - target);
  if (diff < dayMs) return 1;
  if (diff < 2 * dayMs) return 0.6;
  return 0.1;
}

async function resolveEvent(home, away, dateStr) {
  const q = encodeURIComponent((home || "") + " " + (away || ""));
  const search = await sfGet("/api/v1/search/events?q=" + q);
  if (!search.ok || !search.body || !Array.isArray(search.body.events)) {
    const err = new Error("search_failed"); err.upstream = search.status; err.detail = search.body; throw err;
  }
  let best = null, bestScore = -1;
  for (const ev of search.body.events) {
    const hn = ev.homeTeam && ev.homeTeam.name, an = ev.awayTeam && ev.awayTeam.name;
    const ns = (nameScore(home, hn) + nameScore(away, an)) / 2;
    const ds = dateScore(ev.startTimestamp, dateStr);
    const score = ns * 0.75 + ds * 0.25;
    if (score > bestScore) { bestScore = score; best = ev; }
  }
  if (!best || bestScore < 0.55) {
    const err = new Error("no_confident_match"); err.candidates = (search.body.events || []).slice(0, 5).map(e => ({
      id: e.id, home: e.homeTeam && e.homeTeam.name, away: e.awayTeam && e.awayTeam.name, ts: e.startTimestamp
    }));
    throw err;
  }
  return { event: best, score: bestScore };
}

export async function onRequestOptions() { return preflight(); }

export async function onRequestGet(context) {
  try {
    const url = new URL(context.request.url);
    const p = url.searchParams;
    const wantRaw = p.get("raw") === "1";

    // ① 白名单透传
    const passthrough = p.get("url");
    if (passthrough) {
      if (!isAllowed(passthrough)) return json({ ok: false, error: "host_not_allowed" }, 400);
      const r = await sfGet(passthrough);
      return new Response(JSON.stringify(r.body), {
        status: r.status,
        headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=60" }
      });
    }

    // ② 自动解析 + 射门图
    const home = p.get("home") || "", away = p.get("away") || "", date = p.get("date") || "";
    if (!home || !away) return json({ ok: false, error: "missing_home_or_away" }, 400);

    let resolved;
    try { resolved = await resolveEvent(home, away, date); }
    catch (e) {
      return json({ ok: false, error: String(e.message), upstream: e.upstream || null, candidates: e.candidates || null, detail: wantRaw ? e.detail : undefined }, 502);
    }
    const sfId = resolved.event.id;
    const sm = await sfGet("/api/v1/event/" + sfId + "/shotmap");
    if (!sm.ok || !sm.body) {
      return json({ ok: false, error: "shotmap_failed", upstream: sm.status, sfEventId: sfId, detail: wantRaw ? sm.body : undefined }, 502);
    }
    const list = Array.isArray(sm.body.shotmap) ? sm.body.shotmap : (Array.isArray(sm.body.shots) ? sm.body.shots : []);
    const shots = list.map(mapShot).filter(Boolean);

    let homeXg = 0, awayXg = 0;
    for (const s of shots) { if (s.xg) { if (s.isHome) homeXg += s.xg; else awayXg += s.xg; } }

    const out = {
      ok: true, source: "sofascore", sfEventId: sfId, matchScore: Number(resolved.score.toFixed(2)),
      homeName: resolved.event.homeTeam && resolved.event.homeTeam.name,
      awayName: resolved.event.awayTeam && resolved.event.awayTeam.name,
      homeXg: Number(homeXg.toFixed(2)) || null,
      awayXg: Number(awayXg.toFixed(2)) || null,
      shots
    };
    if (wantRaw) out.rawShotmap = sm.body;
    return json(out, 200, { "Cache-Control": "public, max-age=120, s-maxage=120" });
  } catch (e) {
    return json({ ok: false, error: String((e && e.message) || e) }, 500);
  }
}
