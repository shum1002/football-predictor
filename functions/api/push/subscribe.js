// /api/push/subscribe
//  POST   上报/更新订阅：{ subscription: PushSubscriptionJSON, cfg, favs, espnIds }
//  DELETE 退订：{ endpoint } 或 ?endpoint=
// 存储：Cloudflare KV，绑定名 PUSH_SUBS，键 sub:<sha256(endpoint)>
import { json, preflight, sha256Hex, kvPutJson } from "../_lib/core.js";

export async function onRequestOptions() { return preflight(); }

export async function onRequestPost(context) {
  try {
    const kv = context.env && context.env.PUSH_SUBS;
    if (!kv) return json({ ok: false, error: "KV binding PUSH_SUBS 未配置" }, 503);

    const body = await context.request.json().catch(() => null);
    const sub = body && body.subscription ? body.subscription : body; // 兼容直接上报 PushSubscriptionJSON
    if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
      return json({ ok: false, error: "订阅缺少 endpoint/keys" }, 400);
    }
    const id = await sha256Hex(sub.endpoint);
    const record = {
      id,
      endpoint: sub.endpoint,
      keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
      cfg: body.cfg || { goals: true, kickoff: true, fulltime: true, scope: "fav" },
      favs: Array.isArray(body.favs) ? body.favs.slice(0, 500) : [],
      espnIds: Array.isArray(body.espnIds) ? body.espnIds.map(String).slice(0, 500) : [],
      ua: body.ua || (context.request.headers.get("user-agent") || "").slice(0, 160),
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    await kvPutJson(kv, "sub:" + id, record);
    return json({ ok: true, id });
  } catch (e) {
    return json({ ok: false, error: String((e && e.message) || e) }, 500);
  }
}

export async function onRequestDelete(context) {
  try {
    const kv = context.env && context.env.PUSH_SUBS;
    if (!kv) return json({ ok: false, error: "KV binding PUSH_SUBS 未配置" }, 503);
    const url = new URL(context.request.url);
    let endpoint = url.searchParams.get("endpoint") || "";
    if (!endpoint) {
      const body = await context.request.json().catch(() => null);
      endpoint = (body && body.endpoint) || "";
    }
    if (!endpoint) return json({ ok: false, error: "缺少 endpoint" }, 400);
    const id = await sha256Hex(endpoint);
    await kv.delete("sub:" + id);
    return json({ ok: true, id });
  } catch (e) {
    return json({ ok: false, error: String((e && e.message) || e) }, 500);
  }
}
