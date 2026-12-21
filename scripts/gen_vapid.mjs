#!/usr/bin/env node
/* 生成 Web Push VAPID 密钥（P-256 / ES256）。
 * 用法：
 *   node scripts/gen_vapid.mjs            仅打印
 *   node scripts/gen_vapid.mjs --write    若 functions/.dev.vars 不存在则写入（已被 .gitignore 忽略，不会提交）
 *
 * 需要配置到 Cloudflare Pages 的变量/机密：
 *   VAPID_PUBLIC_KEY   公钥（base64url，65 字节未压缩点）——可公开，浏览器订阅用
 *   VAPID_PRIVATE_JWK  私钥 JWK（整段 JSON）——机密
 *   VAPID_SUBJECT      联系方式，如 mailto:you@example.com 或 https://你的站点
 *   CRON_SECRET        自定义一段随机字符串，保护 /api/push/tick
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pubJwk = publicKey.export({ format: "jwk" });
const privJwk = privateKey.export({ format: "jwk" });
const pubRaw = Buffer.concat([Buffer.from([0x04]), Buffer.from(pubJwk.x, "base64url"), Buffer.from(pubJwk.y, "base64url")]);
const publicB64 = b64url(pubRaw);
const privateJwk = JSON.stringify(privJwk);
const cronSecret = b64url(crypto.randomBytes(24));

console.log("================ VAPID / CRON 配置（妥善保存，私钥勿提交到公开仓库） ================");
console.log("VAPID_PUBLIC_KEY=" + publicB64);
console.log("VAPID_PRIVATE_JWK=" + privateJwk);
console.log("VAPID_SUBJECT=mailto:shum1002@users.noreply.github.com");
console.log("CRON_SECRET=" + cronSecret);
console.log("=====================================================================================");

if (process.argv.includes("--write")) {
  const dir = path.join(repoRoot, "functions");
  const file = path.join(dir, ".dev.vars");
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(file)) {
    console.log("functions/.dev.vars 已存在，未覆盖。如需重置请先手动删除。");
  } else {
    const content =
      "# 本地 wrangler pages dev 用；该文件已被 .gitignore 忽略，不会提交\n" +
      "VAPID_PUBLIC_KEY=" + publicB64 + "\n" +
      "VAPID_PRIVATE_JWK='" + privateJwk + "'\n" +
      "VAPID_SUBJECT=mailto:shum1002@users.noreply.github.com\n" +
      "CRON_SECRET=" + cronSecret + "\n";
    fs.writeFileSync(file, content, { mode: 0o600 });
    console.log("已写入 " + path.relative(repoRoot, file) + "（已忽略，不会进 git）");
  }
}
