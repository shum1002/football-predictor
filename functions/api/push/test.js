// GET/POST /api/push/test?secret=CRON_SECRET[&endpoint=<仅发某一条>]
// 向当前 KV 中的订阅发送一条“测试推送”，用于部署后验证真实 Web Push 链路。
// 复用 CRON_SECRET 鉴权，避免被外人滥发。
import { json, preflight, kvGetJson, sendWebPush, vapidConfigFromEnv } from "../_lib/core.js";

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

export async function onRequestOptions() { return preflight(); }
export async function onRequestGet(context) { return handle(context); }
export async function onRequestPost(context) { return handle(context); }

async function handle(context) {
  const env = context.env || {};
  const url = new URL(context.request.url);
  let secret = url.searchParams.get("secret") || "";
  if (context.request.method === "POST") {
    const body = await context.request.json().catch(() => null);
    if (body && body.secret) secret = String(body.secret);
  }

  if (!env.CRON_SECRET) return json({ ok: false, error: "未配置 CRON_SECRET" }, 503);
  if (!safeEqual(secret, env.CRON_SECRET)) return json({ ok: false, error: "forbidden" }, 403);
  const kv = env.PUSH_SUBS;
  if (!kv) return json({ ok: false, error: "KV binding PUSH_SUBS 未配置" }, 503);
  const vapid = vapidConfigFromEnv(env);
  if (!vapid) return json({ ok: false, error: "VAPID 未配置" }, 503);

  const only = url.searchParams.get("endpoint") || "";
  let subs = await listSubs(kv);
  if (only) subs = subs.filter(s => s.endpoint === only);

  const nowCn = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
  const payload = {
    title: "✅ 后台推送测试",
    body: "足球预测站推送链路正常 · " + nowCn,
    tag: "fp-test",
    url: "./"
  };

  let sent = 0, failed = 0, removed = 0;
  const results = [];
  for (const sub of subs) {
    try {
      const res = await sendWebPush(sub, payload, vapid);
      if (res.status === 404 || res.status === 410) {
        await kv.delete("sub:" + sub.id);
        removed++;
        results.push({ status: res.status, removed: true });
      } else if (res.ok || res.status === 201) {
        sent++;
        results.push({ status: res.status, ok: true });
      } else {
        failed++;
        const txt = await res.text().catch(() => "");
        results.push({ status: res.status, body: String(txt).slice(0, 180) });
      }
    } catch (e) {
      failed++;
      results.push({ error: String((e && e.message) || e).slice(0, 180) });
    }
  }

  return json({ ok: true, total: subs.length, sent, failed, removed, results: results.slice(0, 20), at: new Date().toISOString() });
}
