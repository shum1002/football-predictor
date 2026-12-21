// GET /api/push/vapid —— 返回 Web Push 应用服务器公钥；未配置时 503（前端自动隐藏后台推送）
import { json, preflight, vapidConfigFromEnv } from "../_lib/core.js";

export async function onRequestOptions() { return preflight(); }

export async function onRequestGet(context) {
  const vapid = vapidConfigFromEnv(context.env || {});
  if (!vapid) {
    return json({ ok: false, configured: false, publicKey: "", hint: "尚未在 Cloudflare 配置 VAPID_PUBLIC_KEY / VAPID_PRIVATE_JWK" }, 503);
  }
  return json({ ok: true, configured: true, publicKey: vapid.publicKey });
}
