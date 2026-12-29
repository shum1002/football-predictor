// GET /api/push/tick?secret=CRON_SECRET[&dry=1]
// 由 GitHub Actions 每 5 分钟调用（也可在 Cloudflare 控制台手动触发）：
// 轮询 ESPN 六联赛比分板，做 开赛/进球/完赛 状态跃迁检测，按订阅过滤后用 Web Push 下发。
import {
  json, fetchScoreboards, compactEvent, kvGetJson, kvPutJson,
  sendWebPush, vapidConfigFromEnv
} from "../_lib/core.js";

const LG_CN = {
  "ENG.1": "英超", "ESP.1": "西甲", "ITA.1": "意甲",
  "GER.1": "德甲", "FRA.1": "法甲", "UEFA.CHAMPIONS": "欧冠"
};

function safeEqual(a, b) {
  a = String(a || ""); b = String(b || "");
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function listSubs(kv) {
  const out = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: "sub:", cursor, limit: 1000 });
    for (const k of page.keys) {
      const rec = await kvGetJson(kv, k.name, null);
      if (rec && rec.endpoint) out.push(rec);
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return out;
}

function subWants(sub, ev) {
  const cfg = sub.cfg || {};
  if ((cfg.scope || "fav") === "all") return true;
  const ids = new Set((sub.espnIds || []).map(String));
  if (ids.has(String(ev.id))) return true;
  const favs = Array.isArray(sub.favs) ? sub.favs : [];
  return favs.some(f => String(f).indexOf("espn:" + ev.id) >= 0);
}

function buildAlerts(ev, prev) {
  const alerts = [];
  const lg = LG_CN[ev.league] || ev.league || "";
  const score = ev.homeScore + " - " + ev.awayScore;
  if (!prev) return alerts; // 首次见到只建基线，不补发历史
  // 开赛
  if (prev.state === "pre" && ev.state === "in") {
    alerts.push({ kind: "kickoff", tag: "ko-" + ev.id, title: "⚽ 开赛：" + ev.homeName + " vs " + ev.awayName, body: lg + " · 比赛开始", url: "./#/live" });
  }
  // 进球（总进球增加，判断是哪一方）
  const prevTotal = (prev.homeScore || 0) + (prev.awayScore || 0);
  const nowTotal = ev.homeScore + ev.awayScore;
  if (ev.state !== "pre" && nowTotal > prevTotal) {
    let side = "";
    if (ev.homeScore > (prev.homeScore || 0)) side = ev.homeName;
    else if (ev.awayScore > (prev.awayScore || 0)) side = ev.awayName;
    alerts.push({
      kind: "goal", tag: "goal-" + ev.id + "-" + nowTotal,
      title: "⚽ 进球！" + (side || "比分变化"),
      body: ev.homeName + " " + score + " " + ev.awayName + "（" + lg + "）",
      url: "./#/live"
    });
  }
  // 完赛
  if (ev.state === "post" && prev.state !== "post") {
    alerts.push({ kind: "fulltime", tag: "ft-" + ev.id, title: "🏁 完赛：" + ev.homeName + " " + score + " " + ev.awayName, body: lg + " · 点击查看数据与战报", url: "./#/live" });
  }
  return alerts;
}

export async function onRequestGet(context) {
  const env = context.env || {};
  const url = new URL(context.request.url);
  const dry = url.searchParams.get("dry") === "1";

  if (!env.CRON_SECRET) return json({ ok: false, error: "未配置 CRON_SECRET" }, 503);
  if (!safeEqual(url.searchParams.get("secret"), env.CRON_SECRET)) return json({ ok: false, error: "forbidden" }, 403);

  const kv = env.PUSH_SUBS;
  if (!kv) return json({ ok: false, error: "KV binding PUSH_SUBS 未配置" }, 503);
  const vapid = vapidConfigFromEnv(env);
  if (!dry && !vapid) return json({ ok: false, error: "VAPID 未配置" }, 503);

  const subs = await listSubs(kv);
  const boards = await fetchScoreboards();

  let events = 0, alertsCount = 0, sent = 0, failed = 0, removed = 0;
  const sample = [];

  for (const board of boards) {
    for (const rawEv of board.events) {
      const ev = compactEvent(rawEv, board.league);
      if (!ev) continue;
      events++;
      const stateKey = "state:" + ev.id;
      const prev = await kvGetJson(kv, stateKey, null);
      const alerts = buildAlerts(ev, prev);
      // 更新基线状态。注意：字段名必须与 buildAlerts 读取的 state/homeScore/awayScore 一致；
      // dry 试运行不落库，避免污染基线或造成重复告警。
      if (!dry) {
        await kvPutJson(kv, stateKey, {
          state: ev.state,
          homeScore: ev.homeScore,
          awayScore: ev.awayScore,
          t: Date.now()
        });
      }

      for (const a of alerts) {
        alertsCount++;
        const recipients = subs.filter(s => subWants(s, ev) && (s.cfg ? s.cfg[a.kind] !== false : true));
        if (sample.length < 20) sample.push({ match: ev.homeName + " vs " + ev.awayName, kind: a.kind, recipients: recipients.length, dry });
        if (dry) { sent += recipients.length; continue; }
        for (const sub of recipients) {
          try {
            const res = await sendWebPush(sub, { title: a.title, body: a.body, tag: a.tag, url: a.url }, vapid);
            if (res.status === 404 || res.status === 410) { await kv.delete("sub:" + sub.id); removed++; }
            else if (res.ok || res.status === 201) sent++;
            else { failed++; if (failed <= 5) sample.push({ pushError: res.status, endpoint: sub.endpoint.slice(0, 48) }); }
          } catch (e) {
            failed++;
            if (failed <= 5) sample.push({ pushError: String((e && e.message) || e).slice(0, 160) });
          }
        }
      }
    }
  }

  return json({ ok: true, dry, subs: subs.length, events, alerts: alertsCount, sent, failed, removed, sample, at: new Date().toISOString() });
}
