/* ============================================================
 * 足球预测站 · Cloudflare Pages Functions 公共库（不会被路由成接口）
 * 纯 Web 标准实现：Web Crypto 完成 Web Push 加密与 VAPID 签名，无第三方依赖。
 * ============================================================ */

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
  "Access-Control-Max-Age": "86400"
};

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS, ...extra }
  });
}
export function preflight() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/* ---------------- base64url / 编码 ---------------- */
export function b64urlToBytes(s) {
  let t = String(s || "").replace(/-/g, "+").replace(/_/g, "/");
  while (t.length % 4) t += "=";
  const bin = atob(t);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function bytesToB64url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function concatBytes(...arrs) {
  let len = 0;
  for (const a of arrs) len += a.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const a of arrs) { out.set(a, off); off += a.length; }
  return out;
}
export async function sha256Hex(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/* ---------------- KV JSON ---------------- */
export async function kvGetJson(kv, key, fallback = null) {
  if (!kv) return fallback;
  try {
    const v = await kv.get(key, "json");
    return v == null ? fallback : v;
  } catch (e) { return fallback; }
}
export async function kvPutJson(kv, key, val) {
  if (!kv) throw new Error("KV binding PUSH_SUBS 未配置");
  await kv.put(key, JSON.stringify(val));
}

/* ---------------- ESPN 比分板（免密钥、CORS *） ---------------- */
export const ESPN_LEAGUES = ["ENG.1", "ESP.1", "ITA.1", "GER.1", "FRA.1", "UEFA.CHAMPIONS"];
const ESPN_SB = "https://site.api.espn.com/apis/site/v2/sports/soccer/";

export async function fetchScoreboards() {
  const results = await Promise.all(ESPN_LEAGUES.map(async lg => {
    try {
      const r = await fetch(ESPN_SB + lg + "/scoreboard", { cf: { cacheTtl: 20, cacheEverything: true } });
      if (!r.ok) return { league: lg, events: [] };
      const j = await r.json();
      return { league: lg, events: Array.isArray(j.events) ? j.events : [] };
    } catch (e) { return { league: lg, events: [] }; }
  }));
  return results;
}

/* 从 ESPN event 抽取精简状态 */
export function compactEvent(ev, league) {
  try {
    const comp = (ev.competitions && ev.competitions[0]) || {};
    const competitors = comp.competitors || [];
    const home = competitors.find(c => c.homeAway === "home") || {};
    const away = competitors.find(c => c.homeAway === "away") || {};
    const st = (ev.status && ev.status.type) || {};
    return {
      id: String(ev.id),
      league,
      name: ev.name || "",
      shortName: ev.shortName || "",
      state: st.state || "pre",            // pre | in | post
      detail: st.detail || st.shortDetail || "",
      minute: (st && st.period) || null,
      homeId: home.id ? String(home.id) : "",
      awayId: away.id ? String(away.id) : "",
      homeName: (home.team && (home.team.displayName || home.team.name)) || "主队",
      awayName: (away.team && (away.team.displayName || away.team.name)) || "客队",
      homeScore: parseInt(home.score, 10) || 0,
      awayScore: parseInt(away.score, 10) || 0,
      startUtc: ev.date || comp.date || null
    };
  } catch (e) { return null; }
}

/* ---------------- 队名相似度（用于 Sofascore 匹配，容错） ---------------- */
export function normName(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
}
export function nameScore(a, b) {
  const x = normName(a), y = normName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.9;
  const tx = new Set(x.split(" ").filter(w => w.length > 2));
  const ty = y.split(" ").filter(w => w.length > 2);
  if (!tx.size || !ty.length) return 0;
  let hit = 0;
  for (const w of ty) if (tx.has(w)) hit++;
  return hit / Math.max(tx.size, ty.length);
}

/* ============================================================
 * Web Push：RFC 8291 (aes128gcm) 载荷加密 + RFC 8292 VAPID 签名
 * 参考 RFC 8188：GCM 的 additional data 为零长度；单记录 seq=0。
 * ============================================================ */
const TE = new TextEncoder();

async function hkdf(ikm, salt, info, len) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info }, key, len * 8);
  return new Uint8Array(bits);
}

function vapidJwkFromEnv(env) {
  if (env.VAPID_PRIVATE_JWK) {
    try { return typeof env.VAPID_PRIVATE_JWK === "string" ? JSON.parse(env.VAPID_PRIVATE_JWK) : env.VAPID_PRIVATE_JWK; }
    catch (e) { throw new Error("VAPID_PRIVATE_JWK 不是合法 JSON"); }
  }
  // 备用：原始私钥 d(base64url 32B) + 公钥(base64url 65B) 拼 JWK
  if (env.VAPID_PRIVATE_B64 && env.VAPID_PUBLIC_KEY) {
    const pub = b64urlToBytes(env.VAPID_PUBLIC_KEY);
    if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID_PUBLIC_KEY 格式应为 65 字节未压缩点");
    return {
      kty: "EC", crv: "P-256", ext: true,
      x: bytesToB64url(pub.slice(1, 33)),
      y: bytesToB64url(pub.slice(33, 65)),
      d: env.VAPID_PRIVATE_B64
    };
  }
  return null;
}

export function vapidConfigFromEnv(env) {
  const publicKey = env.VAPID_PUBLIC_KEY || "";
  const jwk = vapidJwkFromEnv(env);
  const subject = env.VAPID_SUBJECT || "mailto:admin@example.com";
  if (!publicKey || !jwk) return null;
  return { publicKey, jwk, subject };
}

async function importVapidPrivate(jwk) {
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

/* 向单个订阅推送一条消息；返回上游 Response（调用方按状态码清理失效订阅） */
export async function sendWebPush(sub, payload, vapid) {
  if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
    throw new Error("订阅缺少 endpoint/keys");
  }
  const uaPub = b64urlToBytes(sub.keys.p256dh);
  const auth = b64urlToBytes(sub.keys.auth);

  // 1) 临时 ECDH P-256，与订阅公钥协商 ecdh_secret
  const asPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", asPair.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPair.privateKey, 256));

  // 2) RFC8291：IKM = HKDF(ecdh, salt=auth, info="WebPush: info\0"+uaPub+asPub)
  const webInfo = concatBytes(TE.encode("WebPush: info"), new Uint8Array([0]), uaPub, asPub);
  const ikm = await hkdf(ecdh, auth, webInfo, 32);

  // 3) RFC8188：每次随机 salt，派生 CEK / NONCE
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, salt, concatBytes(TE.encode("Content-Encoding: aes128gcm"), new Uint8Array([0])), 16);
  const nonce = await hkdf(ikm, salt, concatBytes(TE.encode("Content-Encoding: nonce"), new Uint8Array([0])), 12);

  // 4) 明文 = JSON/文本 + 末记录分隔符 0x02；AAD 为空
  const bodyText = typeof payload === "string" ? payload : JSON.stringify(payload || {});
  const plain = concatBytes(TE.encode(bodyText), new Uint8Array([0x02]));
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: new Uint8Array(0), tagLength: 128 }, aesKey, plain));

  // 5) aes128gcm 头：salt(16)|rs(4)|idlen(1)|keyid(asPub 65)
  const rs = 4096;
  const header = new Uint8Array(16 + 4 + 1 + asPub.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, rs);
  header[20] = asPub.length;
  header.set(asPub, 21);
  const body = concatBytes(header, cipher);

  // 6) VAPID JWT（ES256 签名即 raw R||S，正是 JWS 所需）
  const aud = new URL(sub.endpoint).origin;
  const hB = bytesToB64url(TE.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const now = Math.floor(Date.now() / 1000);
  const pB = bytesToB64url(TE.encode(JSON.stringify({ aud, exp: now + 12 * 3600, sub: vapid.subject })));
  const signingInput = hB + "." + pB;
  const priv = await importVapidPrivate(vapid.jwk);
  const sig = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, priv, TE.encode(signingInput)));
  const jwt = signingInput + "." + bytesToB64url(sig);

  return fetch(sub.endpoint, {
    method: "POST",
    headers: {
      "Authorization": "vapid t=" + jwt + ", k=" + vapid.publicKey,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      "TTL": "2419200",
      "Urgency": (payload && payload.urgency) || "normal"
    },
    body
  });
}
