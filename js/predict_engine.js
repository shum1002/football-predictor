"use strict";
/* ---------- 预测模型（Dixon-Coles + 双变量泊松 + 负二项三模型融合 + 贝叶斯市场融合） ---------- */
const FACT = [1,1,2,6,24,120,720,5040,40320,362880];
function pois(k, l) { return Math.exp(-l) * Math.pow(l, k) / (FACT[k] || 1); }
function bivarPois(i, j, l1, l2, l3) {
  let s = 0;
  const m = Math.min(i, j);
  for (let k = 0; k <= m; k++) {
    s += (Math.pow(l1, i - k) / FACT[i - k]) * (Math.pow(l2, j - k) / FACT[j - k]) * (Math.pow(l3, k) / FACT[k]);
  }
  return Math.exp(-(l1 + l2 + l3)) * s;
}
function nbVec(N, l, rDisp) {
  const out = [Math.pow(rDisp / (rDisp + l), rDisp)];
  const q = l / (rDisp + l);
  for (let k = 1; k <= N; k++) out.push(out[k - 1] * ((k - 1 + rDisp) / k) * q);
  return out;
}
/* v54 概率校准层：比分矩阵温度缩放 s（2021–24 五大联赛 5,588 场拟合 / 2025–26 3,231 场样本外验证，
   Brier 0.618→0.610；作用于融合矩阵每个格子，胜平负/大小球/BTTS/比分/MC 全部同源校准。
   λ 层调整（学习/Elo/Pi/伤停/战术）在矩阵生成前，校准在矩阵生成后，互不冲突） */
const CAL_S = 0.66;
let MODEL_PARAMS = { calS: CAL_S, weights: { dc: 0.45, bp: 0.30, nb: 0.25 }, teamBias: {} };
async function loadModelParams() {
  try {
    const r = await fetchDyn("model_params.json?t=" + Math.floor(Date.now() / 300000));
    if (r && r.ok) {
      const j = await r.json();
      if (j && Number.isFinite(j.calS) && j.calS > 0) MODEL_PARAMS = j;
    }
  } catch (e) {}
  return MODEL_PARAMS;
}
/* v206 统一口径：解析概率与蒙特卡洛胜平负共用同一事后校准，卡内不再差约4pp */
function postCalibrate3(arr) {
  const pc = MODEL_PARAMS && MODEL_PARAMS.postCal;
  const tot = (arr[0] + arr[1] + arr[2]) || 1;
  let out = [arr[0] / tot, arr[1] / tot, arr[2] / tot];
  if (pc && [pc.t, pc.d, pc.a].every(Number.isFinite) && pc.t > 0) {
    const q = out.map(v => v > 0 ? Math.pow(Math.max(v, 1e-6), pc.t) : 0);
    q[1] *= Math.exp(pc.d); q[2] *= Math.exp(pc.a);
    const qs = q[0] + q[1] + q[2];
    if (Number.isFinite(qs) && qs > 0) out = q.map(v => v / qs);
  }
  return out;
}
function predict(lh, la, rq) {
  const N = 8, rho = -0.13, rDisp = 12, M = [];
  const cs = (MODEL_PARAMS && typeof MODEL_PARAMS.calS === "number") ? MODEL_PARAMS.calS : CAL_S;
  const wts = MODEL_PARAMS.weights || {};
  let w = [wts.dc, wts.bp, wts.nb];
  if (!w.every(v => Number.isFinite(v) && v >= 0) || !w.some(v => v > 0)) w = [0.45, 0.30, 0.25];
  const totalWeight = w[0] + w[1] + w[2];
  const [wDc, wBp, wNb] = w.map(v => v / totalWeight);
  const l3 = Math.min(0.18, 0.08 * Math.min(lh, la));
  const l1 = Math.max(0.05, lh - l3), l2 = Math.max(0.05, la - l3);
  const nbh = nbVec(N, lh, rDisp), nba = nbVec(N, la, rDisp);
  let sDc = 0, sBp = 0, sNb = 0;
  const mass = [0, 0, 0];
  const sub = { dc: [0,0,0], bp: [0,0,0], nb: [0,0,0] };
  for (let i = 0; i <= N; i++) {
    M[i] = [];
    for (let j = 0; j <= N; j++) {
      let pdc = pois(i, lh) * pois(j, la);
      if (i===0&&j===0) pdc *= Math.max(0, 1 - lh*la*rho);
      else if (i===0&&j===1) pdc *= Math.max(0, 1 + lh*rho);
      else if (i===1&&j===0) pdc *= Math.max(0, 1 + la*rho);
      else if (i===1&&j===1) pdc *= Math.max(0, 1 - rho);
      const pbp = bivarPois(i, j, l1, l2, l3);
      const pnb = nbh[i] * nba[j];
      const idx = i > j ? 0 : (i === j ? 1 : 2);
      sub.dc[idx] += pdc; sDc += pdc;
      sub.bp[idx] += pbp; sBp += pbp;
      sub.nb[idx] += pnb; sNb += pnb;
      const p = wDc * pdc + wBp * pbp + wNb * pnb;
      M[i][j] = Math.pow(Math.max(0, p), cs);
      mass[idx] += M[i][j];
    }
  }
  const norm3 = (arr, t) => ({ hw: arr[0]/(t||1), dr: arr[1]/(t||1), aw: arr[2]/(t||1) });
  const models = { dc: norm3(sub.dc, sDc), bp: norm3(sub.bp, sBp), nb: norm3(sub.nb, sNb) };
  let hw = 0, dr = 0, aw = 0, o25 = 0, btts = 0, rhw = 0, rdr = 0, raw = 0;
  const hasRq = rq != null && !isNaN(Number(rq));
  const rqv = hasRq ? Number(rq) : 0;
  const scores = [];
  const mat = [];
  // 只改胜/平/负三块的总质量，保留各块内的条件比分分布。所有玩法和抽样共用这张表。
  const calibrated = postCalibrate3(mass);
  const factors = mass.map((v, k) => v > 0 ? calibrated[k] / v : 0);
  for (let i = 0; i <= N; i++) { mat[i] = []; for (let j = 0; j <= N; j++) {
    const p = M[i][j] * factors[i > j ? 0 : i === j ? 1 : 2];
    mat[i][j] = p;
    if (i > j) hw += p; else if (i === j) dr += p; else aw += p;
    if (i + j > 2.5) o25 += p;
    if (i > 0 && j > 0) btts += p;
    if (hasRq) { const d = (i + rqv) - j; if (d > 0) rhw += p; else if (d === 0) rdr += p; else raw += p; }
    scores.push([i + ":" + j, p]);
  } }
  scores.sort((a, b) => b[1] - a[1]);
  const pickOf = o => [o.hw, o.dr, o.aw].indexOf(Math.max(o.hw, o.dr, o.aw));
  const leader = pickOf({ hw, dr, aw });
  const agree = [models.dc, models.bp, models.nb].every(model => pickOf(model) === leader);
  const sorted3 = [hw, dr, aw].slice().sort((a, b) => b - a);
  const gap = sorted3[0] - sorted3[1];
  const conf = (agree && gap >= 0.16) ? { cls: "hi", txt: "高置信" } : (agree && gap >= 0.08) ? { cls: "md", txt: "中置信" } : { cls: "lo", txt: "胶着/谨慎" };
  const weights = [wDc, wBp, wNb];
  return { hw, dr, aw, o25, btts, top: scores.slice(0, 5), models, weights, calS: cs, conf, mat, rq: hasRq ? { v: rqv, hw: rhw, dr: rdr, aw: raw } : null };
}
/* 贝叶斯对数池融合（Logarithmic Opinion Pool）：结合统计模型与去水市场隐含概率 */
function bayesBlend(statProbs, mktProbs, wStat) {
  const w = wStat == null ? 0.65 : wStat;
  const raw = statProbs.map((p, i) => Math.pow(Math.max(1e-6, p), w) * Math.pow(Math.max(1e-6, mktProbs[i]), 1 - w));
  const s = raw.reduce((a, b) => a + b, 0) || 1;
  return raw.map(x => x / s);
}
function modelBreakdownHtml(r, hn, an) {
  if (!r || !r.models) return "";
  const ms = [["Dixon-Coles", r.models.dc], ["双变量泊松", r.models.bp], ["负二项分布", r.models.nb]]
    .map(([name, item], i) => [r.weights ? name + " (" + +(r.weights[i] * 100).toFixed(1) + "%)" : name, item]);
  return `<details class="jcall"><summary>🔬 3 大子模型分项对比（Dixon-Coles / 双变量泊松 / 负二项）</summary>
    <table class="edgetbl"><tr><th style="text-align:left">子模型</th><th>${esc(hn)}胜</th><th>平局</th><th>${esc(an)}胜</th></tr>` +
    ms.map(([nm, o]) => `<tr><td style="text-align:left">${nm}</td><td>${(o.hw*100).toFixed(1)}%</td><td>${(o.dr*100).toFixed(1)}%</td><td>${(o.aw*100).toFixed(1)}%</td></tr>`).join("") +
    `</table><p class="note" style="margin-top:6px">子模型为校准前的独立结果。融合后先按温度参数 s=${r.calS ?? CAL_S} 缩放，再把胜平负校准结果按比例分回各比分。</p></details>`;
}
/* 赔率去水（Power Method）：从竞彩 SP 还原真实市场隐含概率 */
function devigOdds(odds) {
  if (!Array.isArray(odds) || odds.length < 3) return null;
  const arr = odds.map(Number);
  if (arr.some(x => !(x > 1))) return null;
  const raw = arr.map(x => 1 / x);
  const sumRaw = raw.reduce((a, b) => a + b, 0);
  if (!(sumRaw > 0)) return null;
  let lo = 0.2, hi = 5.0;
  for (let it = 0; it < 32; it++) {
    const mid = (lo + hi) / 2;
    const s = raw.reduce((a, p) => a + Math.pow(p, mid), 0);
    if (s > 1) lo = mid; else hi = mid;
  }
  const k = (lo + hi) / 2;
  const pow = raw.map(p => Math.pow(p, k));
  const sp = pow.reduce((a, b) => a + b, 0) || 1;
  return { probs: pow.map(p => p / sp), payout: (1 / sumRaw) * 100 };
}
function valueEdgeHtml(r, spf, hn, an) {
  const mkt = devigOdds(spf);
  if (!mkt) return "";
  const enH = typeof jcEnName === "function" ? (jcEnName(hn) || hn) : hn;
  const enA = typeof jcEnName === "function" ? (jcEnName(an) || an) : an;
  const io = typeof lookupIntlOdds === "function" ? lookupIntlOdds(enH, enA) : null;
  let mktTarget = mkt.probs.slice(), wStat = 0.65, steamHtml = "";
  if (io && Array.isArray(io.odds) && io.odds.length >= 3) {
    const oInit = Array.isArray(io.initOdds) && io.initOdds.length >= 3 ? io.initOdds : io.odds;
    const oNow = Array.isArray(io.pre1hOdds) && io.pre1hOdds.length >= 3 ? io.pre1hOdds : io.odds;
    const dInit = devigOdds(oInit), dNow = devigOdds(oNow);
    if (dInit && dNow) {
      const steam = [dNow.probs[0] - dInit.probs[0], dNow.probs[1] - dInit.probs[1], dNow.probs[2] - dInit.probs[2]];
      const maxShift = Math.max(Math.abs(steam[0]), Math.abs(steam[1]), Math.abs(steam[2]));
      if (maxShift >= 0.025) wStat = 0.58;
      // 融合竞彩市场与外围赛前1h盘口+动量信号
      const blendedMkt = [0, 1, 2].map(i => Math.max(0.02, (mkt.probs[i] * 0.45 + dNow.probs[i] * 0.55) + steam[i] * 0.35));
      const ms = blendedMkt.reduce((a, b) => a + b, 0) || 1;
      mktTarget = blendedMkt.map(x => x / ms);
      const topIdx = steam.indexOf(Math.max(...steam));
      const lb3 = [hn + "胜", "平局", an + "胜"][topIdx];
      const deltaPct = (steam[topIdx] * 100);
      const moveNote = maxShift >= 0.01
        ? `${esc(lb3)}外围资金升温 <b>+${deltaPct.toFixed(1)}%</b>（权重已动态调优）`
        : "初盘至赛前1小时盘口平稳，维持基准融合权重";
      steamHtml = `<div style="margin-top:8px;padding:8px 10px;border-radius:10px;background:var(--panel2);border:1px solid var(--line);font-size:11.5px">
        📈 <b>外围初盘 → 赛前1h推演：</b>初盘 ${oInit[0].toFixed(2)}/${oInit[1].toFixed(2)}/${oInit[2].toFixed(2)} → 即时/1h <b>${oNow[0].toFixed(2)}/${oNow[1].toFixed(2)}/${oNow[2].toFixed(2)}</b> · ${moveNote}
      </div>`;
    }
  }
  const bay = bayesBlend([r.hw, r.dr, r.aw], mktTarget, wStat);
  const rows = [
    [hn + " 胜", r.hw, mkt.probs[0], bay[0], spf[0]],
    ["平局", r.dr, mkt.probs[1], bay[1], spf[1]],
    [an + " 胜", r.aw, mkt.probs[2], bay[2], spf[2]]
  ];
  return `<div style="margin-top:12px"><h3 style="font-size:14px;margin-bottom:4px">模型 vs 市场去水 &amp; 贝叶斯融合 <span style="font-size:11px;color:var(--mut);font-weight:400">返还率 ${mkt.payout.toFixed(1)}%</span></h3>
    <div class="tblwrap"><table class="edgetbl"><tr><th style="text-align:left">结果</th><th>SP</th><th>去水市场</th><th>纯模型</th><th>贝叶斯融合</th><th>偏离</th></tr>` +
    rows.map(([lb, mp, kp, bp, sp]) => {
      const diff = (mp - kp) * 100;
      const cls = diff >= 3.0 ? "ehi" : diff > 0 ? "epos" : "eneg";
      return `<tr><td style="text-align:left;font-weight:600">${esc(lb)}</td><td>${Number(sp).toFixed(2)}</td><td>${(kp*100).toFixed(1)}%</td><td>${(mp*100).toFixed(1)}%</td><td><b>${(bp*100).toFixed(1)}%</b></td><td><span class="${cls}">${diff >= 0 ? "+" : ""}${diff.toFixed(1)}%</span></td></tr>`;
    }).join("") + `</table></div>${steamHtml}</div>`;
}
function sixCorePredictionsHtml(r, lh, la, hn, an, rq) {
  if (!r || !r.mat) return "";
  const wdlIdx = [r.hw, r.dr, r.aw].indexOf(Math.max(r.hw, r.dr, r.aw));
  const wdlTxt = `${["主胜", "平局", "客胜"][wdlIdx]} (${(Math.max(r.hw, r.dr, r.aw) * 100).toFixed(1)}%)`;
  const rqObj = r.rq || (rq != null && !isNaN(Number(rq)) ? rqProbsFromMat(r.mat, Number(rq)) : null);
  let rqTxt = "无让球盘";
  if (rqObj) {
    const ri = [rqObj.hw, rqObj.dr, rqObj.aw].indexOf(Math.max(rqObj.hw, rqObj.dr, rqObj.aw));
    rqTxt = `${["让胜", "让平", "让负"][ri]} (${(Math.max(rqObj.hw, rqObj.dr, rqObj.aw) * 100).toFixed(1)}%)`;
  }
  const top4 = (r.top || []).slice(0, 4).map(([s, p]) => `${s}(${(p * 100).toFixed(1)}%)`).join(" · ");
  const tg = new Array(8).fill(0);
  for (let i = 0; i < r.mat.length; i++) for (let j = 0; j < r.mat[i].length; j++) tg[Math.min(7, i + j)] += r.mat[i][j];
  const tgTop = tg.map((p, k) => [k === 7 ? "7+" : String(k), p]).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([k, p]) => `${k}球(${(p * 100).toFixed(0)}%)`).join(" / ");
  const lh1 = Math.max(0.05, lh * 0.44), la1 = Math.max(0.05, la * 0.44);
  const lh2 = Math.max(0.05, lh * 0.56), la2 = Math.max(0.05, la * 0.56);
  const wdlOf = (a, b) => {
    let w = 0, d = 0, l = 0;
    for (let i = 0; i <= 5; i++) for (let j = 0; j <= 5; j++) {
      const p = pois(i, a) * pois(j, b);
      if (i > j) w += p; else if (i === j) d += p; else l += p;
    }
    const s = (w + d + l) || 1;
    return [w / s, d / s, l / s];
  };
  const htP = wdlOf(lh1, la1), shP = wdlOf(lh2, la2);
  const htftMap = [];
  const L1 = ["胜", "平", "负"];
  for (let h = 0; h < 3; h++) {
    for (let s2 = 0; s2 < 3; s2++) {
      const fullIdx = h === 1 ? s2 : (h === 0 ? (s2 === 2 ? 1 : 0) : (s2 === 0 ? 1 : 2));
      const nm = L1[h] + L1[fullIdx];
      const hit = htftMap.find(x => x[0] === nm);
      const pr = htP[h] * shP[s2];
      if (hit) hit[1] += pr; else htftMap.push([nm, pr]);
    }
  }
  const htftTop = htftMap.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, p]) => `${k}(${(p * 100).toFixed(0)}%)`).join(" / ");
  const expCor = Math.max(6.5, Math.min(13.5, 7.2 + (lh + la) * 1.15));
  const corOver95 = 1 / (1 + Math.exp(-(expCor - 9.5) * 0.85));
  const corTxt = `约 ${expCor.toFixed(1)} 个（${corOver95 >= 0.5 ? `大9.5 ${(corOver95 * 100).toFixed(0)}%` : `小9.5 ${((1 - corOver95) * 100).toFixed(0)}%`}）`;
  return `<div style="margin:10px 0;padding:10px 12px;border-radius:12px;background:var(--panel2);border:1px solid var(--line)">
    <div style="font-weight:700;font-size:13px;margin-bottom:6px">🎯 六项核心模拟预测</div>
    <div class="kv"><span>① 胜平负</span><b>${esc(wdlTxt)}</b></div>
    <div class="kv"><span>② 让球胜平负</span><b>${esc(rqTxt)}</b></div>
    <div class="kv"><span>③ 最可能4个比分</span><b>${esc(top4)}</b></div>
    <div class="kv"><span>④ 具体进球数</span><b>${esc(tgTop)}</b></div>
    <div class="kv"><span>⑤ 半全场 Top3</span><b>${esc(htftTop)}</b></div>
    <div class="kv"><span>⑥ 全场角球</span><b>${esc(corTxt)}</b></div>
  </div>`;
}
function probRows(r, hn, an) {
  const mx = Math.max(r.hw, r.dr, r.aw);
  const row = (lb, v, color) => `<div class="prow"><span class="lb">${esc(lb)}</span><div class="bar"><i style="width:${(v*100).toFixed(1)}%;background:${color}"></i></div><span class="pc">${(v*100).toFixed(1)}%</span>${v === mx ? `<span class="pk">首选</span>` : ""}</div>`;
  return `<h3 style="margin:2px 0 8px;font-size:14px">胜平负</h3>` + row(hn, r.hw, "#e5484d") + row("平局", r.dr, "#5b6b84") + row(an, r.aw, "#3b82f6") +
    `<div class="kv"><span>大 2.5 球</span><b>${(r.o25*100).toFixed(1)}%</b></div><div class="kv"><span>双方都进球</span><b>${(r.btts*100).toFixed(1)}%</b></div>` +
    `<h3 style="margin:12px 0 8px;font-size:14px">最可能比分</h3><div class="scores">${r.top.map(([s,p])=>`<span>${s} <b>${(p*100).toFixed(1)}%</b></span>`).join("")}</div>`;
}
/* v100：让球胜平负独立小节——与胜平负同源（同一融合比分矩阵按让球数平移主队进球后汇总），不另起模型。
   竞彩场次让球数取 matches.json 的 rq（与竞猜板块一致）；无竞彩让球时用模型整数公平盘并标注「模型盘」。
   标题方向文字与 +/- 符号并列：负号 = 主队让球、正号 = 主队受让，符号数值与 rq 原值完全一致 */
function rqProbsFromMat(mat, rq) {
  let hw = 0, dr = 0, aw = 0;
  for (let i = 0; i < mat.length; i++) for (let j = 0; j < mat[i].length; j++) {
    const p = mat[i][j], d = (i + rq) - j;
    if (d > 0) hw += p; else if (d === 0) dr += p; else aw += p;
  }
  return { hw, dr, aw };
}
function fairRqFromMat(mat) {
  /* 模型整数公平盘：使让胜与让负概率最接近五五开的整数让球；并列时取 |rq| 更小者 */
  let best = 0, bestDiff = Infinity;
  for (let v = -4; v <= 4; v++) {
    const pr = rqProbsFromMat(mat, v), diff = Math.abs(pr.hw - pr.aw);
    if (diff < bestDiff - 1e-12 || (Math.abs(diff - bestDiff) <= 1e-12 && Math.abs(v) < Math.abs(best))) { bestDiff = diff; best = v; }
  }
  return best;
}
function rqDirTxt(v) {
  v = Number(v) || 0;
  return v === 0 ? "平手盘（0）" : (v < 0 ? `主队让 ${-v} 球（${v}）` : `主队受让 ${v} 球（+${v}）`);
}
function rqSectionHtml(o) {
  if (!o) return "";
  const mx = Math.max(o.hw, o.dr, o.aw);
  const row = (lb, v, color) => `<div class="prow"><span class="lb">${lb}</span><div class="bar"><i style="width:${(v*100).toFixed(1)}%;background:${color}"></i></div><span class="pc">${(v*100).toFixed(1)}%</span>${v === mx ? `<span class="pk">首选</span>` : ""}</div>`;
  return `<h3 style="margin:12px 0 8px;font-size:14px">让球胜平负 · ${o.model ? "模型盘 · " : ""}${rqDirTxt(o.v)}</h3>`
    + row("让胜", o.hw, "#e5484d") + row("让平", o.dr, "#5b6b84") + row("让负", o.aw, "#3b82f6");
}
function rqSectionFor(r, jcRq) {
  if (r && r.rq) return rqSectionHtml({ v: r.rq.v, hw: r.rq.hw, dr: r.rq.dr, aw: r.rq.aw, model: false });
  if (!r || !r.mat) return "";
  if (jcRq != null && !isNaN(Number(jcRq))) { const v = Number(jcRq), pr = rqProbsFromMat(r.mat, v); return rqSectionHtml({ v, hw: pr.hw, dr: pr.dr, aw: pr.aw, model: false }); }
  const v = fairRqFromMat(r.mat), pr = rqProbsFromMat(r.mat, v);
  return rqSectionHtml({ v, hw: pr.hw, dr: pr.dr, aw: pr.aw, model: true });
}
/* 详情页按中文队名反查竞彩让球数（与竞猜板块同源）；查不到返回 null，调用方回退模型盘 */
function jcRqLookup(hn, an) {
  const all = [];
  try { if (typeof jcAll !== "undefined" && jcAll) all.push(...jcAll); } catch (e) {}
  try {
    if (typeof jcData !== "undefined" && jcData) {
      if (jcData._all) all.push(...jcData._all);
      if (jcData.matches) all.push(...jcData.matches);
      (jcData.upcomingDays || []).forEach(d => (d.matches || []).forEach(m => all.push(m)));
    }
  } catch (e) {}
  for (const m of all) { if (m && m.home === hn && m.away === an && m.rq != null && !isNaN(Number(m.rq))) return Number(m.rq); }
  /* v104：中文名写法差异（圣吉尔/圣吉罗斯等）时走英文通道兜底，避免详情页让球方向取模型盘反向 */
  try {
    const enH = jcEnName(hn), enA = jcEnName(an);
    if (enH && enA) for (const m of all) { if (m && m.rq != null && !isNaN(Number(m.rq)) && lpNameEq(jcEnName(m.home), enH) && lpNameEq(jcEnName(m.away), enA)) return Number(m.rq); }
  } catch (e) {}
  return null;
}
/* v106：N69/N71 竞彩时间/联赛钉——BSD/AF/ESPN 偶发给错开赛时间与联赛（如马赛 04:00 vs 竞彩 01:45、阿尔克马尔标法国联赛 03:45），
   与竞彩 fixture 同队对（中文精确或英文 lpNameEq，双序）且开赛在 12 小时内时，以竞彩（matches.json）的开赛时间与联赛为准显示；
   非竞彩场次、或无源时间可比时返回 null，原样显示；只钉显示，不改比分/分钟/完赛判定 */
function jcPinFor(hEn, aEn, srcMs) {
  let all = [];
  try { if (typeof jcAll !== "undefined" && jcAll) all.push(...jcAll); } catch (e) {}
  try { if (typeof jcData !== "undefined" && jcData) { if (jcData._all) all.push(...jcData._all); if (jcData.matches) all.push(...jcData.matches); (jcData.upcomingDays || []).forEach(d => (d.matches || []).forEach(m => all.push(m))); } } catch (e) {}
  if (!all.length || !hEn || !aEn || !srcMs) return null;
  const cH = tcn(hEn), cA = tcn(aEn);
  const enOf = s => { try { const e = jcEnName(s); if (e) return e; } catch (e2) {} return /[A-Za-z]/.test(s || "") ? s : ""; };
  const enH = enOf(cH) || enOf(hEn), enA = enOf(cA) || enOf(aEn);
  for (const m of all) {
    if (!m || !m.home || !m.away || !m.kickoff) continue;
    const cnHit = (cH === m.home && cA === m.away) || (cH === m.away && cA === m.home);
    let enHit = false;
    try { if (enH && enA) enHit = (lpNameEq(jcEnName(m.home), enH) && lpNameEq(jcEnName(m.away), enA)) || (lpNameEq(jcEnName(m.home), enA) && lpNameEq(jcEnName(m.away), enH)); } catch (e) {}
    if (!cnHit && !enHit) continue;
    const km = jcKickoffMs(m);
    if (!km || Math.abs(km - srcMs) > 12 * 3600 * 1000) continue;
    return { code: m.code, league: m.league, kickoff: m.kickoff, koMs: km, koISO: new Date(km).toISOString() };
  }
  return null;
}
function teamRates(fixtures, teamId) {
  const done = fixtures.filter(f => FINISHED.includes(f.fixture.status.short)).sort((a,b)=>new Date(b.fixture.date)-new Date(a.fixture.date)).slice(0,10);
  const W = i => Math.pow(0.5, i/10);
  function agg(atHome) {
    let gf=0, ga=0, w=0, pts=0, n=0;
    done.forEach((f,i) => { const isH = f.teams.home.id===teamId; if (atHome !== null && isH !== atHome) return; const s0 = isH?f.goals.home:f.goals.away, c0 = isH?f.goals.away:f.goals.home; const s = Math.min(s0, 4), c = Math.min(c0, 4); gf+=s*W(i); ga+=c*W(i); w+=W(i); pts += (s0>c0?3:s0===c0?1:0)*W(i); n++; });
    return w ? { gf: gf/w, ga: ga/w, ppg: pts/w, n } : null;
  }
  /* v52：样本众数联赛（供联赛基准归一化取两队各自联赛基准） */
  const lgCount = {};
  done.forEach(f => { const nm = f.league && f.league.name; if (!nm) return; const k = nm + "|" + ((f.league && f.league.country) || ""); lgCount[k] = (lgCount[k] || 0) + 1; });
  let lg = null, lgN = 0;
  Object.keys(lgCount).forEach(k => { if (lgCount[k] > lgN) { lgN = lgCount[k]; const p = k.split("|"); lg = { name: p[0], country: p[1] || "" }; } });
  return { all: agg(null), home: agg(true), away: agg(false), lg };
}
/* 免费版套餐禁用 last/next 参数：改按赛季拉全量赛程，本地筛选近场/后续 */
async function teamSeasonFx(teamId) {
  if (getBsdKey()) { try { const r = await bsdTeamFx(teamId); if (r) return r; } catch (e) {} }
  let firstErr = null;
  const one = async y => { try { return await api(`/fixtures?team=${teamId}&season=${y}&timezone=Asia/Shanghai`, 30*60*1000); } catch (e) { if (e.message === "NO_KEY") throw e; if (!firstErr) firstErr = e; return []; } };
  const y = new Date().getFullYear();
  let list = await one(y);
  if (list.filter(f => FINISHED.includes(f.fixture.status.short)).length < 5) {
    const prev = await one(y - 1);
    const seen = new Set(list.map(f => f.fixture.id));
    list = list.concat(prev.filter(f => !seen.has(f.fixture.id)));
  }
  if (!list.length && firstErr) throw firstErr;
  return list;
}
const fxLast = (list, n, excl) => (list || []).filter(f => FINISHED.includes(f.fixture.status.short) && f.fixture.id !== excl).sort((x, y) => new Date(y.fixture.date) - new Date(x.fixture.date)).slice(0, n);
const fxNext = (list, n) => (list || []).filter(f => ["NS", "TBD"].includes(f.fixture.status.short)).sort((x, y) => new Date(x.fixture.date) - new Date(y.fixture.date)).slice(0, n);
/* ---------- Club Elo 球队实力分修正（来自 elo_cache.json） ---------- */
let ELO_CACHE = undefined, ELO_INDEX = null;
const ELO_ALIAS = {
  "manchester city":"man city","manchester united":"man united","paris saint germain":"paris sg",
  "paris saint-germain":"paris sg","bayern munich":"bayern","fc bayern munich":"bayern",
  "borussia dortmund":"dortmund","atletico madrid":"atletico","atletico de madrid":"atletico",
  "bayer leverkusen":"leverkusen","bayer 04 leverkusen":"leverkusen","borussia monchengladbach":"gladbach",
  "eintracht frankfurt":"frankfurt","vfb stuttgart":"stuttgart","rb leipzig":"rb leipzig",
  "inter milan":"inter","ac milan":"milan","as roma":"roma","ssc napoli":"napoli",
  "athletic club":"bilbao","athletic bilbao":"bilbao","real sociedad":"sociedad","real betis":"betis",
  "celta vigo":"celta","rayo vallecano":"rayo vallecano","sporting cp":"sporting","sl benfica":"benfica",
  "fc porto":"porto","psv eindhoven":"psv","olympique de marseille":"marseille","olympique lyonnais":"lyon",
  "tottenham hotspur":"tottenham","newcastle united":"newcastle","west ham united":"west ham",
  "wolverhampton wanderers":"wolves","nottingham forest":"forest","brighton & hove albion":"brighton",
  "crystal palace":"crystal palace","aston villa":"aston villa","sheffield united":"sheffield united"
};
async function loadEloCache() {
  if (ELO_CACHE !== undefined) return ELO_CACHE;
  try {
    const res = await fetchDyn("elo_cache.json?t=" + Math.floor(Date.now() / 300000));
    if (!res.ok) { ELO_CACHE = null; return null; }
    const j = await res.json();
    if (j && j.ratings) {
      ELO_CACHE = j;
      ELO_INDEX = {};
      Object.entries(j.ratings).forEach(([club, info]) => {
        const k = deacc(club).toLowerCase().replace(/[^a-z0-9]/g, "");
        ELO_INDEX[k] = { club, ...info };
        /* v49：同 Pi 索引，同步存一份去前后缀的键，与 lookupElo 的剥离规则一致 */
        const ks = deacc(club).toLowerCase().trim().replace(/^(fc|cf|sc|ac|as|sv|fk|sk|losc|rkc|rcd|rc|ud|cd|sd|us|ss|ssc|acf|ogc|osc|afc|vfb|vfl|tsg|fsv|1\.\s*fc|1\.\s*fsv)\s+/i, "").replace(/\s+(fc|cf|sc|ac|as|sv|fk|sk|afc|united|city|cf|bc|cfc|calcio|04|05|1899|1907)$/i, "").trim().replace(/[^a-z0-9]/g, "");
        if (ks && ks !== k) ELO_INDEX[ks] = { club, ...info };
      });
    } else { ELO_CACHE = null; }
  } catch (e) { ELO_CACHE = null; }
  return ELO_CACHE;
}
function lookupElo(name) {
  if (!ELO_INDEX || !name) return null;
  const raw = String(name).trim();
  const en = TEAM_EN[raw] || raw;
  const norm = x => deacc(x).toLowerCase().replace(/[^a-z0-9]/g, "");
  const clean = deacc(en).toLowerCase().trim();
  const stripped = clean.replace(/^(fc|cf|sc|ac|as|sv|fk|sk|losc|rkc|rcd|rc|ud|cd|sd|us|ss|ssc|acf|ogc|osc|afc|vfb|vfl|tsg|fsv|1\.\s*fc|1\.\s*fsv)\s+/i, "")
    .replace(/\s+(fc|cf|sc|ac|as|sv|fk|sk|afc|united|city|cf|bc|cfc|calcio|04|05|1899|1907)$/i, "").trim();
  /* v90：与 lookupPi 同理，补 st→saint 候选（如 St Etienne ↔ Saint-Etienne） */
  const saint = clean.replace(/\bst\.?(?=\s|$)/g, "saint");
  const cands = [ELO_ALIAS[clean], clean, stripped, saint].filter(Boolean);
  for (const c of cands) {
    const hit = ELO_INDEX[norm(c)];
    if (hit) return hit;
  }
  return clubFallback49(ELO_INDEX, cands);
}
/* 冷门预警雷达：综合模型分歧、盘口剪刀差、国际机构离散度与比赛胶着度 */
function upsetRadar(r, spf, intl) {
  const mp = [r.hw, r.dr, r.aw];
  const mTop = Math.max(...mp), mPick = mp.indexOf(mTop);
  const mSorted = mp.slice().sort((a, b) => b - a);
  const mGap = mSorted[0] - mSorted[1];
  const mkt = devigOdds(spf);
  const imkt = intl && intl.odds ? devigOdds(intl.odds) : null;
  const reasons = [];
  let risk = 0;

  if (mGap < 0.08 || mTop < 0.42) { risk += 2; reasons.push("胜平负概率胶着"); }
  if (mkt) {
    const kPick = mkt.probs.indexOf(Math.max(...mkt.probs));
    const maxDiff = Math.max(Math.abs(mp[0] - mkt.probs[0]), Math.abs(mp[1] - mkt.probs[1]), Math.abs(mp[2] - mkt.probs[2]));
    /* v109：N116/N118 大偏离必须同等预警——此前方向分歧时 else-if 跳过偏离分支（005：方向分歧 +2 止步黄灯），
       同向大偏离也只 +1（001：偏离 +39.8% 仍黄灯「正常博弈」，标题与正文「偏离较大」自相矛盾）。
       改为：方向分歧 +2，偏离 ≥15% 再 +1；同向偏离 ≥7% +1、≥20% 再 +1、≥30% 再 +1（001 +39.8% 计 +3 变红灯） */
    if (mPick !== kPick) { risk += 2; reasons.push("模型与市场热门方向分歧"); if (maxDiff >= 0.15) { risk += 1; reasons.push("模型与市场偏离较大"); } }
    else if (maxDiff >= 0.07) { risk += 1; reasons.push("模型与市场偏离较大"); if (maxDiff >= 0.20) risk += 1; if (maxDiff >= 0.30) risk += 1; }
  }
  if (mkt && imkt) {
    const sc = Math.max(Math.abs(mkt.probs[0] - imkt.probs[0]), Math.abs(mkt.probs[1] - imkt.probs[1]), Math.abs(mkt.probs[2] - imkt.probs[2]));
    if (sc >= 0.045) { risk += 1; reasons.push("国际盘口与竞彩存在剪刀差"); }
  }
  if (intl && Number(intl.disp) >= 2.2) { risk += 1; reasons.push(`国际机构分歧偏高(±${Number(intl.disp).toFixed(1)}%)`); }

  if (risk >= 3) return { cls: "warn", title: "🔴 冷门预警", desc: reasons.slice(0, 2).join(" · ") };
  if (risk === 0 && mTop >= 0.54 && mGap >= 0.20) return { cls: "safe", title: "🟢 稳胆倾向", desc: "模型与市场方向一致，优势显著" };
  /* v109：N118 风险分 >0 时标题不再写「正常博弈」（此前标题正常、正文却列偏离原因）；有原因则「需留意」，无原因才「正常博弈」 */
  if (risk > 0) return { cls: "norm", title: "🟡 需留意", desc: reasons.slice(0, 2).join(" · ") };
  return { cls: "norm", title: "🟡 正常博弈", desc: "强弱格局正常，关注临场阵容" };
}
function upsetRadarHtml(r, spf, intl) {
  const rd = upsetRadar(r, spf, intl);
  return `<div class="radar ${rd.cls}"><b>${rd.title}</b><span>${esc(rd.desc)}</span></div>`;
}
function eloLineHtml(elo, hn, an) {
  if (!elo) return "";
  const sign = elo.diff > 0 ? "+" : "";
  return `<div class="kv"><span>Club Elo 实力分</span><b>${esc(hn)} ${elo.h} vs ${esc(an)} ${elo.a}（${sign}${elo.diff}）</b></div>`;
}
function restDaysFrom(list, refMs) {
  if (!list || !list.length) return null;
  const t = new Date(list[0].fixture.date).getTime();
  if (!t || isNaN(t)) return null;
  const d = Math.round((refMs - t) / 86400000);
  return d >= 0 && d <= 21 ? d : null;
}
function piLineHtml(pi, hn, an) {
  if (!pi) return "";
  const sign = pi.diff > 0 ? "+" : "";
  return `<div class="kv"><span>Pi-Rating 主/客实力分</span><b>${esc(hn)}(主) ${pi.h.toFixed(2)} vs ${esc(an)}(客) ${pi.a.toFixed(2)}（${sign}${pi.diff.toFixed(2)}）</b></div>`;
}
function restLineHtml(rest, hn, an) {
  if (!rest || rest.h == null || rest.a == null) return "";
  const note = rest.adj ? "（已纳入疲劳修正）" : "";
  return `<div class="kv"><span>距上场休息天数</span><b>${esc(hn)} ${rest.h}天 vs ${esc(an)} ${rest.a}天${note}</b></div>`;
}
/* ================= v52：分联赛进球基准归一化 + 极端比分截尾 =================
   标定口径：本地收割数据集近3季（football-data 总表 2023-08 起 / openfootball 2023-24~2026-27 / 其他联赛赛果CSV 2023-2026），
   h=主场进球均值、a=客场进球均值。无标定联赛回退 GLOBAL；欧罗巴暂以欧冠标定为代理；杯赛等无标定赛事用两队基准均值。 */
const LEAGUE_BASE = {
  ENG1: { h: 1.608, a: 1.356 },
  ENG2: { h: 1.458, a: 1.151 },
  ENG3: { h: 1.438, a: 1.182 },
  ENG4: { h: 1.47, a: 1.215 },
  ESP1: { h: 1.51, a: 1.175 },
  ESP2: { h: 1.429, a: 1.069 },
  ITA1: { h: 1.383, a: 1.206 },
  ITA2: { h: 1.402, a: 1.13 },
  GER1: { h: 1.775, a: 1.447 },
  GER2: { h: 1.668, a: 1.336 },
  FRA1: { h: 1.556, a: 1.295 },
  FRA2: { h: 1.383, a: 1.155 },
  NED1: { h: 1.752, a: 1.427 },
  POR1: { h: 1.473, a: 1.224 },
  TUR1: { h: 1.576, a: 1.245 },
  NOR1: { h: 1.761, a: 1.458 },
  SCO1: { h: 1.596, a: 1.276 },
  SCO2: { h: 1.385, a: 1.159 },
  BEL1: { h: 1.569, a: 1.224 },
  GRE1: { h: 1.481, a: 1.184 },
  AUT1: { h: 1.435, a: 1.239 },
  UCL: { h: 1.84, a: 1.42 },
  CHN1: { h: 1.741, a: 1.331 },
  JPN1: { h: 1.397, a: 1.182 },
  KOR1: { h: 1.753, a: 1.364 },
  USA1: { h: 1.728, a: 1.3 },
  BRA1: { h: 1.472, a: 1.057 },
  ARG1: { h: 1.18, a: 0.885 },
  MEX1: { h: 1.616, a: 1.232 },
  RUS1: { h: 1.48, a: 1.162 },
  AUS1: { h: 1.657, a: 1.633 },
  GLOBAL: { h: 1.518, a: 1.236 }
};
const LGB_CN = { "英超":"ENG1","英冠":"ENG2","英甲":"ENG3","英乙":"ENG4","西甲":"ESP1","西乙":"ESP2","意甲":"ITA1","意乙":"ITA2","德甲":"GER1","德乙":"GER2","法甲":"FRA1","法乙":"FRA2","荷甲":"NED1","葡超":"POR1","土超":"TUR1","挪超":"NOR1","苏超":"SCO1","比甲":"BEL1","奥甲":"AUT1","希超":"GRE1","欧冠":"UCL","欧罗巴":"UCL","中超":"CHN1","日职联":"JPN1","日职":"JPN1","韩K联":"KOR1","韩职":"KOR1","美职联":"USA1","美职":"USA1","巴甲":"BRA1","阿甲":"ARG1","墨西超":"MEX1","墨超":"MEX1","俄超":"RUS1","澳超":"AUS1","瑞典超":"GLOBAL","芬超":"GLOBAL","丹超":"GLOBAL","瑞士超":"GLOBAL","捷克甲":"GLOBAL","波兰甲":"GLOBAL","欧协联":"GLOBAL" };
const LGB_EN = { "premierleague":"ENG1","championship":"ENG2","leagueone":"ENG3","leaguetwo":"ENG4","laliga":"ESP1","primeradivision":"ESP1","segundadivision":"ESP2","laliga2":"ESP2","seriea":"ITA1","serieb":"ITA2","bundesliga":"GER1","2bundesliga":"GER2","ligue1":"FRA1","ligue2":"FRA2","eredivisie":"NED1","primeiraliga":"POR1","ligaportugal":"POR1","superlig":"TUR1","eliteserien":"NOR1","premiership":"SCO1","scottishpremiership":"SCO1","scottishchampionship":"SCO2","proleague":"BEL1","jupilerproleague":"BEL1","firstdivisiona":"BEL1","championsleague":"UCL","uefachampionsleague":"UCL","europaleague":"UCL","uefaeuropaleague":"UCL","aleague":"AUS1","aleaguemen":"AUS1","mls":"USA1","majorleaguesoccer":"USA1","ligamx":"MEX1","j1league":"JPN1","kleague1":"KOR1","kleague":"KOR1","brasileirao":"BRA1","campeonatobrasileiro":"BRA1" };
function lgNormName(s) { return deacc(String(s || "")).toLowerCase().replace(/[^a-z0-9]/g, ""); }
function lgBaseKeyOf(name, country) {
  const raw = String(name || "").trim();
  if (!raw) return null;
  if (LGB_CN[raw]) return LGB_CN[raw];
  const n = lgNormName(raw), c = lgNormName(country);
  if (c === "austria" && n === "bundesliga") return "AUT1";
  if (c === "brazil" && n === "seriea") return "BRA1";
  if (c === "china" && n === "superleague") return "CHN1";
  if (c === "greece" && n.indexOf("superleague") === 0) return "GRE1";
  return LGB_EN[n] || null;
}
function lgBaseOf(name, country) { const k = lgBaseKeyOf(name, country); return k ? LEAGUE_BASE[k] : LEAGUE_BASE.GLOBAL; }
async function computePrediction(homeId, awayId, excludeId, homeName, awayName, refDate, rq, mLeague, fxSrc) {
  /* v58：fxSrc 可选数据入口覆盖（ESPN 免 Key 通道用）；不传时走既有 teamSeasonFx（BSD→AF），行为零变化 */
  const fxFn = fxSrc || teamSeasonFx;
  const [hf, af] = await Promise.all([
    fxFn(homeId).then(l => fxLast(l, 10, excludeId)),
    fxFn(awayId).then(l => fxLast(l, 10, excludeId)),
    loadEloCache(),
    loadOpenFootballCache(),
    loadIntlOddsCache(),
    loadFivedollarCache(),
    loadFcCache(),
    loadBbCache(),
    loadPlayereloCache(),
    loadSgoCache()
  ]);
  const hr = teamRates(hf.filter(f => f.fixture.id !== excludeId), homeId);
  const ar = teamRates(af.filter(f => f.fixture.id !== excludeId), awayId);
  if (!hr.all || !ar.all) return null;
  /* v90：主客拆分小样本收缩——拆分场次 n≥2 时向总样本收缩（先验权重 2 场），避免 2 场 0 球把 λ 钉到 0.15 底
     或 2 场狂胜把 λ 顶到封顶；n<2 时沿用旧逻辑直接取总样本 */
  const shrinkSplit = (sp, all) => {
    if (!sp || sp.n == null || sp.n < 2) return { gf: all.gf, ga: all.ga };
    const w = sp.n / (sp.n + 2);
    return { gf: sp.gf * w + all.gf * (1 - w), ga: sp.ga * w + all.ga * (1 - w) };
  };
  const hR = shrinkSplit(hr.home, hr.all), aR = shrinkSplit(ar.away, ar.all);
  const hGF = hR.gf, hGA = hR.ga, aGF = aR.gf, aGA = aR.ga;
  /* v52：分联赛基准归一化——攻防率先除以各自样本联赛基准、再乘本场联赛基准（同联赛时退化为原逻辑的分拆分版） */
  const bh = lgBaseOf(hr.lg && hr.lg.name, hr.lg && hr.lg.country);
  const ba = lgBaseOf(ar.lg && ar.lg.name, ar.lg && ar.lg.country);
  const bmK = mLeague ? lgBaseKeyOf(typeof mLeague === "string" ? mLeague : mLeague.name, typeof mLeague === "string" ? "" : mLeague.country) : null;
  const bm = bmK ? LEAGUE_BASE[bmK] : { h: (bh.h + ba.h) / 2, a: (bh.a + ba.a) / 2 };
  let lh = (hGF / bh.h) * (aGA / ba.a) * bm.h, la = (aGF / ba.a) * (hGA / bh.h) * bm.a;
  const lgTot = b => (b.h + b.a).toFixed(2);
  const cnLg = (nm, ct) => { try { return nm ? lcn(nm, ct || "") : "—"; } catch (e) { return nm || "—"; } };
  const baseTxt = `联赛基准归一化：主队样本联赛 ${cnLg(hr.lg && hr.lg.name, hr.lg && hr.lg.country)} 场均 ${lgTot(bh)} 球 · 客队样本联赛 ${cnLg(ar.lg && ar.lg.name, ar.lg && ar.lg.country)} 场均 ${lgTot(ba)} 球 · 本场联赛 ${mLeague ? cnLg(typeof mLeague === "string" ? mLeague : mLeague.name, typeof mLeague === "string" ? "" : mLeague.country) : "两队基准均值"} 场均 ${lgTot(bm)} 球（近3季标定，单场进失球 >4 已截尾）`;
  const formDiff = hr.all.ppg - ar.all.ppg;
  lh *= 1 + 0.03 * formDiff; la *= 1 - 0.03 * formDiff;
  let elo = null;
  const eh = lookupElo(homeName || AF_TEAM_NAMES[homeId]);
  const ea = lookupElo(awayName || AF_TEAM_NAMES[awayId]);
  if (eh && ea) {
    const diff = eh.elo - ea.elo;
    const fac = Math.max(-0.22, Math.min(0.22, diff / 1600));
    lh *= (1 + fac); la *= (1 - fac);
    elo = { h: Math.round(eh.elo), a: Math.round(ea.elo), diff: Math.round(diff) };
  }
  const refMs = refDate ? new Date(refDate).getTime() : Date.now();
  const hRest = restDaysFrom(hf, refMs), aRest = restDaysFrom(af, refMs);
  let restAdj = false;
  if (hRest != null && aRest != null && Math.min(hRest, aRest) <= 4 && Math.abs(hRest - aRest) >= 2) {
    const rf = Math.max(-0.07, Math.min(0.07, (hRest - aRest) * 0.015));
    lh *= (1 + rf); la *= (1 - rf);
    restAdj = true;
  }
  let pi = null;
  const ph = lookupPi(homeName || AF_TEAM_NAMES[homeId]);
  const pa = lookupPi(awayName || AF_TEAM_NAMES[awayId]);
  if (ph && pa) {
    const pdiff = ph.h - pa.a;
    const pfac = Math.max(-0.14, Math.min(0.14, pdiff * 0.08));
    lh *= (1 + pfac); la *= (1 - pfac);
    pi = { h: ph.h, a: pa.a, diff: pdiff };
  }
  const rest = (hRest != null && aRest != null) ? { h: hRest, a: aRest, adj: restAdj } : null;
  const intl = lookupIntlOdds(homeName || AF_TEAM_NAMES[homeId], awayName || AF_TEAM_NAMES[awayId]);
  const fd5 = lookupFiveDollar(homeName || AF_TEAM_NAMES[homeId], awayName || AF_TEAM_NAMES[awayId]);
  const fc = lookupFc(homeName || AF_TEAM_NAMES[homeId], awayName || AF_TEAM_NAMES[awayId]);
  const bb = lookupBb(homeName || AF_TEAM_NAMES[homeId], awayName || AF_TEAM_NAMES[awayId]);
  const sgo = lookupSgo(homeName || AF_TEAM_NAMES[homeId], awayName || AF_TEAM_NAMES[awayId]);
  const pe = { h: lookupPlayerElo(homeName || AF_TEAM_NAMES[homeId]), a: lookupPlayerElo(awayName || AF_TEAM_NAMES[awayId]) };
  lh = Math.min(4.2, Math.max(0.15, lh)); la = Math.min(4.2, Math.max(0.15, la));
  return { r: predict(lh, la, rq), lh, la, elo, pi, rest, intl, fd5, fc, bb, sgo, pe, hf, af, baseTxt };
}
/* v93（F24a）：手动预测优先走真实数据链，与详情页同一口径——AF/BSD 实算 → ESPN 免Key（联赛取自已扫 ESPN 板块中的同场）→ 跨源数据；无真实数据返回 null，调用方回退手动试算。旧版直接按表单默认值算出 50.4%，与详情页 ESPN 实算 25.2% 同场打架，根因就是两条口径用了不同数据源且无标注 */
async function manualRealPrediction(hn, an) {
  let lgCn = "", koMs = null;
  try {
    const enH = (typeof TEAM_EN !== "undefined" && TEAM_EN[hn]) || hn, enA = (typeof TEAM_EN !== "undefined" && TEAM_EN[an]) || an;
    const nh = normTN(enH), na = normTN(enA);
    const items = (typeof ESPN_CACHE !== "undefined" && ESPN_CACHE.items) || [];
    for (const it of items) {
      const comp = it.ev && it.ev.competitions && it.ev.competitions[0];
      const cs = (comp && comp.competitors) || [];
      if (cs.length < 2) continue;
      const hC = cs.find(c => c.homeAway === "home") || cs[0], aC = cs.find(c => c.homeAway === "away") || cs[1];
      const hN = hC && hC.team && normTN(hC.team.displayName || ""), aN = aC && aC.team && normTN(aC.team.displayName || "");
      if ((hN === nh && aN === na) || (hN === na && aN === nh)) {
        lgCn = (it.lg && it.lg.cn) || "";
        const d = it.ev && it.ev.date ? new Date(it.ev.date) : null;
        koMs = d && !isNaN(d) ? d.getTime() : null;
        break;
      }
    }
  } catch (e) {}
  try { return await detailComputePrediction(hn, an, lgCn, koMs); } catch (e) { return null; }
}
async function runCustomPredict() {
  const revision = ++customRevision;
  const out = $("customOut");
  for (const id of ["pHomeGF", "pHomeGA", "pAwayGF", "pAwayGA"]) {
    const field = $(id);
    if (!Number.isFinite(field.valueAsNumber) || field.valueAsNumber < 0) {
      const label = $("lb" + id.slice(1)).textContent;
      out.textContent = label + (lang === "en" ? ": enter a number of 0 or more." : "：请输入大于或等于 0 的数字。");
      field.focus();
      return;
    }
  }
  out.textContent = lang === "en" ? "Calculating…" : "正在计算…";
  await Promise.allSettled([
    loadEloCache(),
    loadOpenFootballCache(),
    window.FootballIntel ? window.FootballIntel.load() : Promise.resolve()
  ]);
  if (revision !== customRevision) return;
  const v = id => $(id).valueAsNumber;
  const hn = $("pHomeName").value.trim() || "主队", an = $("pAwayName").value.trim() || "客队";
  let lh = Math.max(0.15, (v("pHomeGF") + v("pAwayGA"))/2 * 1.08);
  let la = Math.max(0.15, (v("pAwayGF") + v("pHomeGA"))/2 * 0.95);
  let elo = null, pi = null;
  const eh = lookupElo(hn), ea = lookupElo(an);
  if (eh && ea) {
    const diff = eh.elo - ea.elo;
    const fac = Math.max(-0.22, Math.min(0.22, diff / 1600));
    lh *= (1 + fac); la *= (1 - fac);
    elo = { h: Math.round(eh.elo), a: Math.round(ea.elo), diff: Math.round(diff) };
  }
  const ph = lookupPi(hn), pa = lookupPi(an);
  if (ph && pa) {
    const pdiff = ph.h - pa.a;
    const pfac = Math.max(-0.14, Math.min(0.14, pdiff * 0.08));
    lh *= (1 + pfac); la *= (1 - pfac);
    pi = { h: ph.h, a: pa.a, diff: pdiff };
  }
  let intelNote = "";
  let intelCardHtml = "";
  if (window.FootballIntel) {
    const im = window.FootballIntel.applyLambdaModifier(lh, la, hn, an);
    lh = im.lh;
    la = im.la;
    if (im.applied) {
      intelNote =
        " + 伤停佐证修正(主攻" + Math.round(im.homeMod.attack * 100) +
        "%/守" + Math.round(im.homeMod.defense * 100) +
        "%, 客攻" + Math.round(im.awayMod.attack * 100) +
        "%/守" + Math.round(im.awayMod.defense * 100) + "%)";
    }
    intelCardHtml = window.FootballIntel.renderMatchIntelCard(hn, an, true);
  }
  lh = Math.min(4.2, Math.max(0.15, lh)); la = Math.min(4.2, Math.max(0.15, la));
  const res = predict(lh, la);
  /* v53：自定义预测补蒙特卡洛模块（与 v52 无密钥估算卡同款调用，仅需 λ+矩阵） */
  const trialHtml = intelCardHtml + probRows(res, hn, an) + mcHtml(mcFromMatrix(res.mat, 10000, mcRng(mcSeedStr(mcSeedMat(res.mat)))), mcMinuteSim(lh, la, null, null, 6000, mcRng(mcSeedStr(mcSeedMin(lh, la, null, null)))), hn, an) + eloLineHtml(elo, hn, an) + piLineHtml(pi, hn, an) + modelBreakdownHtml(res, hn, an) +
    `<p class="note" style="margin-top:8px">手动试算：期望进球 ${esc(hn)} ${lh.toFixed(2)} · ${esc(an)} ${la.toFixed(2)}（按表单输入的场均进失球计算，未使用真实赛果样本；Dixon-Coles + 双变量泊松 + 负二项融合${elo ? " + Club Elo" : ""}${pi ? " + Pi-Rating" : ""}${intelNote}）</p>`;
  out.innerHTML = '<div class="spin">正在取两队真实赛果并计算…</div>';
  let rp = null;
  try { rp = await manualRealPrediction(hn, an); } catch (e) { rp = null; }
  if (revision !== customRevision) return;
  if (rp) {
    out.innerHTML = detailPredCardHtml(rp, hn, an) + `<div class="card"><h3>手动试算（表单输入对照）</h3>${trialHtml}</div>`;
  } else {
    out.innerHTML = `<div class="card"><h3>样本估算（手动输入）</h3>${trialHtml}</div>`;
  }
}

/* ---------- 竞彩数据（matches.json，每30分钟自动同步） ---------- */
/* v89 F20：模块级 jcAll 持有预测全量列表——loadPredictHub 把 18 场挂在 jcData._all 上，
   但任一次 loadJC（比赛/竞猜/赛程刷新）都会替换 jcData 对象，_all 随之丢失，predictJC 回退到
   仅周三 10 场的 jcData.matches，索引 10+ 为 undefined 静默返回，周四 8 场点不开。 */
let jcData = null, jcAll = null;
let jcSource = null;
async function loadJC(force = false) {
  const snapshot = await loadScheduleSnapshot(force);
  if (jcSource === snapshot && jcData) return jcData;
  jcSource = snapshot;
  jcData = { ...snapshot }; // _all 仅属于本页，不能写到共享快照
  try { buildJcLgOv(jcData); } catch (e) {} /* v94：F28 竞彩联赛覆盖图谱（当日+未来日+赛果） */
  return jcData;
}
let JC_ODDS_30M = null, JC_ODDS_INIT = null;
function jcRow(m) {
  const hIntel = window.FootballIntel ? window.FootballIntel.renderMatchBadge(m.home) : "";
  const aIntel = window.FootballIntel ? window.FootballIntel.renderMatchBadge(m.away) : "";
  const p30 = m.prev30 || ((JC_ODDS_30M && JC_ODDS_30M.matches && JC_ODDS_30M.matches[m.code]) ? { at: JC_ODDS_30M.at, ...JC_ODDS_30M.matches[m.code] } : {});
  const initRec = (JC_ODDS_INIT && JC_ODDS_INIT.byCode && JC_ODDS_INIT.byCode[m.code]) || null;
  const cmpBase = initRec || p30 || {};
  const cmpLabel = initRec ? `初盘(${initRec.at || "开盘"})` : (p30.at || "30分钟前");
  const initSpan = (kind, key) => {
    if (!initRec) return "";
    const iv = Array.isArray(initRec[kind]) ? initRec[kind][key] : (initRec[kind] && initRec[kind][key]);
    if (iv == null || isNaN(Number(iv))) return "";
    return `<span class="jc-init" title="初始开盘赔率(${esc(initRec.at || "开盘")})">初${Number(iv).toFixed(2)}</span>`;
  };
  const arr = (cur, prev) => {
    if (cur == null || prev == null || isNaN(Number(cur)) || isNaN(Number(prev))) return "";
    const d = Number(cur) - Number(prev);
    if (d >= 0.005) return `<span class="ds-up" title="较${esc(cmpLabel)} ${Number(prev).toFixed(2)} 升">▲</span>`;
    if (d <= -0.005) return `<span class="ds-dn" title="较${esc(cmpLabel)} ${Number(prev).toFixed(2)} 降">▼</span>`;
    return `<span class="ds-flat" title="较${esc(cmpLabel)} ${Number(prev).toFixed(2)} 持平"></span>`;
  };
  const secMeta = (cur, prev) => {
    if (!cur || !prev) return "";
    let tot = 0, chg = 0;
    const keys = Array.isArray(cur) ? cur.map((_, i) => i) : Object.keys(cur);
    for (const k of keys) {
      const c = cur[k], p = prev[k];
      if (c == null || p == null || isNaN(Number(c)) || isNaN(Number(p))) continue;
      tot++;
      if (Math.abs(Number(c) - Number(p)) >= 0.005) chg++;
    }
    if (!tot) return "";
    const ref = esc(cmpLabel);
    return chg > 0 ? `<span class="jcall-diff">较${ref} · ${chg}项变动</span>` : `<span class="jcall-diff flat">较${ref} · 暂无变动（持平）</span>`;
  };
  const od = (lb, v, pv, kind, key) => `<span class="od" onclick="this.classList.toggle('show-init')" title="点击显示/隐藏初始开盘赔率"><span class="od-lb">${lb}</span><span class="od-val">${initSpan(kind, key)}<b>${v != null ? Number(v).toFixed(2) : "--"}</b>${arr(v, pv)}</span></span>`;
  const grid = (obj, pobj, keys, cls, kind) => `<div class="odgrid ${cls || ""}">${keys.map(k => {
    const cv = obj && obj[k] != null ? obj[k] : null;
    const pv = pobj && pobj[k] != null ? pobj[k] : null;
    return `<span onclick="this.classList.toggle('show-init')" title="点击显示/隐藏初始开盘赔率"><span class="od-lb">${k}</span><span class="od-val">${initSpan(kind, k)}<b>${cv != null ? Number(cv).toFixed(2) : "--"}</b>${arr(cv, pv)}</span></span>`;
  }).join("")}</div>`;
  const scoreGroups = (obj, pobj) => {
    const ks = Object.keys(obj || {});
    if (!ks.length) return "";
    const winK = [], drawK = [], loseK = [];
    for (const k of ks) {
      if (k === "胜其他") winK.push(k);
      else if (k === "平其他") drawK.push(k);
      else if (k === "负其他") loseK.push(k);
      else {
        const ps = k.split(":");
        const h = Number(ps[0]), a = Number(ps[1]);
        if (h > a) winK.push(k);
        else if (h === a) drawK.push(k);
        else loseK.push(k);
      }
    }
    return [
      winK.length ? `<div class="jcall-sub">胜比分</div>${grid(obj, pobj, winK, "odgrid-score", "score")}` : "",
      drawK.length ? `<div class="jcall-sub">平比分</div>${grid(obj, pobj, drawK, "odgrid-score", "score")}` : "",
      loseK.length ? `<div class="jcall-sub">负比分</div>${grid(obj, pobj, loseK, "odgrid-score", "score")}` : ""
    ].join("");
  };
  const pSpf = cmpBase.spf || [], pRq = cmpBase.rqspf || [];
  return `<div class="jcrow">
    <div class="top"><span class="code">${esc(m.code)}</span><span>${esc(lgCnCanon(m.league))}</span><span>${esc(m.kickoff)} 开赛</span><span class="xchk77" data-xh="${esc(m.home)}" data-xa="${esc(m.away)}" style="color:var(--grn);font-weight:600"></span><span style="margin-left:auto">${cmpBase.at ? `对比${esc(cmpLabel)}赔率 · ` : ""}${esc(String(m.deadline || "").replace(/\s*截止$/, ""))} 截止</span></div>
    <div class="teams" onclick="const d=this.closest('.jcrow').querySelector('details.jcall');if(d)d.open=!d.open;" title="点此展开/收起全部玩法赔率" style="cursor:pointer"><span>${jcLogo(m.home)}${jcName(m.home, m.hr, m.hrLg, m.league)}${hIntel}</span><span style="color:var(--mut);font-weight:400;font-size:13px">vs</span><span>${jcLogo(m.away)}${jcName(m.away, m.ar, m.arLg, m.league)}${aIntel}</span><span class="rq">让球 ${m.rq > 0 ? "+" + m.rq : m.rq}</span><button type="button" class="predgo" style="border:none;cursor:pointer;position:relative;z-index:2" onclick="event.stopPropagation();predictJCByCode('${esc(m.code)}')">预测 ›</button></div>
    <div class="odrow">${od("胜", m.spf[0], pSpf[0], "spf", 0)}${od("平", m.spf[1], pSpf[1], "spf", 1)}${od("负", m.spf[2], pSpf[2], "spf", 2)}</div>
    ${(() => { const mv = devigOdds(m.spf) || (m._bd ? devigOdds(m.rqspf) : null); return mv ? `<div class="impbar"><span>${devigOdds(m.spf) ? "去水隐含" : "让球去水隐含"}</span><span>胜 <b>${(mv.probs[0]*100).toFixed(1)}%</b></span><span>平 <b>${(mv.probs[1]*100).toFixed(1)}%</b></span><span>负 <b>${(mv.probs[2]*100).toFixed(1)}%</b></span><span style="margin-left:auto">返还率 ${mv.payout.toFixed(1)}%</span></div>` : ""; })()}
    <div class="odrow">${od("让胜", m.rqspf[0], pRq[0], "rqspf", 0)}${od("让平", m.rqspf[1], pRq[1], "rqspf", 1)}${od("让负", m.rqspf[2], pRq[2], "rqspf", 2)}</div>
    <details class="jcall"><summary>${m._bd ? "展开全部玩法：让球 / 比分 / 总进球 / 半全场（北单参考SP为浮动奖金，胜平负无官方SP）" : "展开全部玩法：胜平负 / 让球 / 比分 / 总进球 / 半全场（含较初盘升降，点赔率看初盘）"}</summary>
      <div class="jcall-sec"><div class="jcall-hd"><span>胜平负</span>${secMeta(m.spf, pSpf)}</div><div class="odrow">${od("胜", m.spf[0], pSpf[0], "spf", 0)}${od("平", m.spf[1], pSpf[1], "spf", 1)}${od("负", m.spf[2], pSpf[2], "spf", 2)}</div></div>
      <div class="jcall-sec"><div class="jcall-hd"><span>让球胜平负 (${m.rq > 0 ? "+" + m.rq : m.rq})</span>${secMeta(m.rqspf, pRq)}</div><div class="odrow">${od("让胜", m.rqspf[0], pRq[0], "rqspf", 0)}${od("让平", m.rqspf[1], pRq[1], "rqspf", 1)}${od("让负", m.rqspf[2], pRq[2], "rqspf", 2)}</div></div>
      <div class="jcall-sec"><div class="jcall-hd"><span>比分</span>${secMeta(m.score, cmpBase.score)}</div>${scoreGroups(m.score, cmpBase.score)}</div>
      <div class="jcall-sec"><div class="jcall-hd"><span>总进球数</span>${secMeta(m.tg, cmpBase.tg)}</div>${grid(m.tg, cmpBase.tg, Object.keys(m.tg || {}), "odgrid-tg", "tg")}</div>
      <div class="jcall-sec"><div class="jcall-hd"><span>半全场</span>${secMeta(m.htft, cmpBase.htft)}</div>${grid(m.htft, cmpBase.htft, Object.keys(m.htft || {}), "odgrid-htft", "htft")}</div>
    </details>
    <div style="margin-top:8px"><button class="btn ghost sm" onclick="loadJCBg(this,'${esc(m.code)}')">📊 两队背景（近10场）</button><div class="jcbg"></div></div>
  </div>`;
}
const JC_BY_CODE = {};
let _jcRefreshTimer = 0;
async function loadJingcai() {
  if (!_jcRefreshTimer) {
    _jcRefreshTimer = setInterval(() => {
      try { if (typeof curView !== "undefined" && curView === "jingcai") loadJingcai(); } catch (e) {}
    }, 60000);
  }
  const box = $("jcBody");
  try {
    const [d, o30, oinit] = await Promise.all([
      loadJC(),
      fetchDyn("jc_odds_30m.json?t=" + Math.floor(Date.now() / 60000)).then(r => r && r.ok ? r.json() : null).catch(() => null),
      fetchDyn("jc_odds_init.json?t=" + Math.floor(Date.now() / 60000)).then(r => r && r.ok ? r.json() : null).catch(() => null),
      window.FootballIntel ? window.FootballIntel.load().catch(() => null) : Promise.resolve(null)
    ]);
    if (o30 && o30.matches) JC_ODDS_30M = o30;
    if (oinit && oinit.byCode) JC_ODDS_INIT = oinit;
    Object.keys(JC_BY_CODE).forEach(k => delete JC_BY_CODE[k]);
    (d.matches || []).forEach(m => JC_BY_CODE[m.code] = m);
    (d.upcomingDays || []).forEach(day => (day.matches || []).forEach(m => JC_BY_CODE[m.code] = m));
    let html = `<div class="jcmeta">销售日：${esc(d.dateLabel || d.salesDate || "")} · 更新于 ${esc(d.updatedAt || "")}<br>数据来源：${esc(d.source || "")} · 每 5 分钟自动同步官网最新场次与赔率</div>` +
    d.matches.map(jcRow).join("");
    (d.upcomingDays || []).forEach(day => {
      if (!(day.matches || []).length) return;
      html += `<div class="sec">📅 ${esc(day.dateLabel || day.salesDate || "")} · 提前在售 ${day.matches.length} 场</div>` + day.matches.map(jcRow).join("");
    });
    /* v209：竞猜页北单板块与竞足同规格卡片（让球/比分/总进球/半全场参考SP浮动奖金；
       让球无参考SP时用平均赔率并标注，胜平负无官方SP显示 --） */
    const bdOn = (d.beidan || []).filter(b => b && !b.score && b.home && b.away);
    if (bdOn.length) {
      html += `<div class="sec">🎯 北京单场 · 在售 ${bdOn.length} 场（参考SP为浮动奖金，以开奖SP为准）</div>` + bdOn.map(b => {
        const hasSp = Array.isArray(b.rqspfSp) && b.rqspfSp.some(v => v > 0);
        const m = { code: "BD" + b.code, league: b.league || "北单", home: b.home, away: b.away,
          kickoff: b.kickoff || "", deadline: "", rq: (b.rq != null ? b.rq : 0),
          spf: b.spfAvg || [null, null, null],
          rqspf: hasSp ? b.rqspfSp : (b.rqspfAvg || [null, null, null]),
          score: b.scoreSp || {}, tg: b.tg || {}, htft: b.htft || {}, hr: b.hr, ar: b.ar, hrLg: b.hrLg, arLg: b.arLg, _bd: true };
        const note = hasSp ? "让球为参考SP（浮动）" : "让球为平均赔率（非官方SP，参考SP未开售）";
        return jcRow(m).replace("</details>", `</details><div style="font-size:12px;color:var(--mut);margin-top:4px">北单口径：${note} · 比分/总进球/半全场为参考SP（浮动，未显示=暂无）${b.spfAvg ? " · 胜平负行为欧赔均值（非官方SP）" : ""}</div>`);
      }).join("");
    }
    if ((d.results || []).length) html += `<div class="sec">🏁 赛果复盘（近3个销售日）</div>` + jcTrackRecordHtml(d.results) + d.results.map(jcResultRow).join("");
    html += `<p class="note">本页只展示赔率与计算，不提供购买渠道；实际出票以体彩实体店 SP 为准。</p><p class="note" id="jcXchk62" style="display:none"></p>`;
    box.innerHTML = html;
    /* v62：赛程交叉核对摘要（KickoffAPI/SoccerDataAPI 低频核对缓存）；无缓存则整行隐藏 */
    loadCrosscheckCache().then(x => {
      /* v77：逐场填充核对标记（该场被几个数据源的赛程表覆盖） */
      document.querySelectorAll(".xchk77").forEach(el => {
        const n = xchkCount({ home: el.dataset.xh, away: el.dataset.xa });
        if (n > 0) el.textContent = n >= 2 ? `✓ ${n} 源已核对` : "✓ 已核对";
      });
      const el = $("jcXchk62");
      if (el && x && x.text) {
        el.style.display = ""; el.textContent = "赛程交叉核对（匹配/总场次）：" + x.text;
        if (x.ss) { const a = document.createElement("a"); a.href = "https://sportscore.com/"; a.setAttribute("rel", "dofollow"); a.target = "_blank"; a.textContent = "Powered by SportScore"; a.style.marginLeft = "8px"; el.appendChild(a); }
      }
    }).catch(() => {});
  } catch (e) {
    box.innerHTML = `<div class="empty">竞彩数据加载失败：${esc(e.message)}<br><a class="btn" href="calculator.html">直接打开计算器</a></div>`;
  }
}

function jcTrackRecordHtml(results) {
  let store = {};
  try { store = JSON.parse(localStorage.getItem("fp3_jcpred") || "{}"); } catch (e) {}
  let arch = null; /* v106：N70 懒加载档案（本机快照缺失时回退服务器存档并入的快照，见 jcResultRow v104 N66 同口径） */
  const archGet = k => { try { if (!arch) arch = archLoad(); const sn = arch[k]; return (sn && Array.isArray(sn.probs) && sn.probs.length >= 3) ? sn : null; } catch (e) { return null; } };
  let n = 0, hits = 0, rpsSum = 0, brierSum = 0;
  const total = (results || []).length;
  (results || []).forEach(r => {
    let saved = store[`${r.salesDate}|${r.code}`];
    if (!saved || !Array.isArray(saved.probs) || saved.probs.length < 3) {
      const sn = archGet(`${r.salesDate}|${r.code}`);
      if (sn) saved = { pick: pickLetterOf(sn.probs), probs: sn.probs };
      else return;
    }
    const parts = String(r.score || "").split(":");
    const hg = Number(parts[0]), ag = Number(parts[1]);
    if (isNaN(hg) || isNaN(ag)) return;
    const out = hg > ag ? "H" : hg < ag ? "A" : "D";
    const y = [out === "H" ? 1 : 0, out === "D" ? 1 : 0, out === "A" ? 1 : 0];
    const p = saved.probs.map(x => Number(x) / 100);
    n++;
    if (saved.pick === out) hits++;
    const c1 = p[0] - y[0], c2 = (p[0] + p[1]) - (y[0] + y[1]);
    rpsSum += 0.5 * (c1 * c1 + c2 * c2);
    brierSum += (p[0] - y[0]) ** 2 + (p[1] - y[1]) ** 2 + (p[2] - y[2]) ** 2;
  });
  if (!n) return total ? `<div class="card"><h3>📊 模型历史复盘（近3日赛果）</h3><p class="note">共 ${total} 场赛果，本机暂无预测记录，命中率等需有预测快照才能计算。</p></div>` : "";
  const rps = rpsSum / n, brier = brierSum / n, acc = (hits / n) * 100;
  return `<div class="card"><h3>📊 模型历史复盘（近3日赛果）</h3>
    <div class="trgrid">
      <div class="trbox"><div class="l">已复盘</div><div class="v">${n} 场</div></div>
      <div class="trbox"><div class="l">胜平负命中</div><div class="v" style="color:${acc>=50?'var(--grn)':'var(--txt)'}">${acc.toFixed(1)}%</div></div>
      <div class="trbox"><div class="l">平均 RPS</div><div class="v" style="color:${rps<=0.20?'var(--grn)':'var(--txt)'}">${rps.toFixed(3)}</div></div>
      <div class="trbox"><div class="l">Brier 评分</div><div class="v">${brier.toFixed(3)}</div></div>
    </div>
    <p class="note" style="margin-top:8px">共 ${total} 场赛果，已复盘其中 ${n} 场（有预测记录：本机快照 + 服务器存档）；命中率、RPS、Brier 均按这 ${n} 场计算。RPS 与 Brier 越低代表概率校准越精准（行业基准：RPS &lt; 0.20 为优秀）。</p></div>`;
}
function jcResultRow(r) {
  const parts = String(r.score || "").split(":");
  const hg = Number(parts[0]), ag = Number(parts[1]);
  const outcome = isNaN(hg) || isNaN(ag) ? "" : hg > ag ? "H" : hg < ag ? "A" : "D";
  const outcomeCN = { H: "主胜", D: "平局", A: "客胜" }[outcome] || "";
  const w = r.win || {};
  /* v104：N66 五项开奖固定全列，源数据缺失的项显式标「未记录」，避免卡片字段忽有忽无 */
  const winTxt = [["胜平负", w.spf], ["让球", w.rqspf], ["比分", w.score], ["总进球", w.tg], ["半全场", w.htft]]
    .map(([n, v]) => (v && v.label != null) ? `${n} ${esc(v.label)} <b style="color:var(--acc)">@${v.sp}</b>` : `${n} <span style="color:var(--mut)">未记录</span>`).join(" · ");
  let saved = null;
  try { saved = (JSON.parse(localStorage.getItem("fp3_jcpred") || "{}"))[`${r.salesDate}|${r.code}`] || null; } catch (e) {}
  if (!saved) { /* v104：N66 本机没存过时回退服务器存档（predictions_log 并入的快照），「模型当时预测」行不再凭打开设备忽有忽无 */
    try { const sn = archLoad()[`${r.salesDate}|${r.code}`]; if (sn && sn.probs) saved = { pick: pickLetterOf(sn.probs), probs: sn.probs }; } catch (e) {} /* v106：N70 修 v104 N66 兜底潜 bug——pickLetterOf(sn) 传了整个快照对象会抛错致兜底恒失效（周二/周一 15 卡因此无「模型当时预测」行），改为传 sn.probs 数组 */
  }
  let predHtml = "";
  if (saved && outcome) {
    const hit = saved.pick === outcome;
    predHtml = `<div style="font-size:12.5px;margin-top:5px;color:var(--mut)">模型当时预测：${{ H: "主胜", D: "平局", A: "客胜" }[saved.pick]}（胜 ${saved.probs[0]}% / 平 ${saved.probs[1]}% / 负 ${saved.probs[2]}%）→ <b style="color:${hit ? "var(--grn)" : "var(--red)"}">${hit ? "✓ 命中" : "✗ 未中"}</b></div>`;
  }
  return `<div class="jcrow">
    <div class="top"><span class="code">${esc(r.code)}</span><span>${esc(lgOvLookup(r.home, r.away, String(r.kickoff || "").slice(0, 5)) || lgCnCanon(r.league))}</span><span>${esc(r.salesDate || "")}</span><span style="margin-left:auto">${esc(r.kickoff || "")}</span></div>
    <div class="teams">${jcLogo(r.home)}${jcName(r.home, r.hr, r.hrLg, r.league)} <span style="font-size:18px">${esc(r.score || "-")}</span> ${jcLogo(r.away)}${jcName(r.away, r.ar, r.arLg, r.league)}</div>
    <div style="font-size:12.5px;color:var(--mut)">赛果：${outcomeCN}${r.htScore ? ` · 半场 ${esc(r.htScore)}` : ""}</div>
    ${winTxt ? `<div style="font-size:12.5px;margin-top:3px">开奖：${winTxt}</div>` : ""}
    ${predHtml}
    <div style="margin-top:6px"><button class="btn ghost" style="padding:4px 14px;font-size:12px" onclick="openResultDetail('${esc(r.code)}','${esc(r.salesDate || "")}',this)">详情</button></div>
  </div>`;
}
function showSoftTip(btn, msg) {
  if (btn && btn.parentElement) {
    let tip = btn.parentElement.querySelector(".soft-tip");
    if (!tip) { tip = document.createElement("span"); tip.className = "soft-tip"; tip.style.cssText = "margin-left:8px;font-size:12px;color:var(--mut)"; btn.parentElement.appendChild(tip); }
    tip.textContent = msg;
    clearTimeout(tip._t); tip._t = setTimeout(() => { tip.textContent = ""; }, 4000);
  }
}
/* v97（N25）：赛果卡「详情」——此前赛果行没有任何入口。按竞彩联赛定 ESPN slug、
   按开赛日期拉当日记分板按队名匹配，再走既有 ESPN 详情页；找不到时明确提示 */
async function openResultDetail(code, salesDate, btn) {
  let r = null;
  try { const jd = await loadJC(); r = (jd.results || []).find(x => x.code === code && x.salesDate === salesDate) || (jd.results || []).find(x => x.code === code); } catch (e) {}
  if (!r) { showSoftTip(btn, "这场比赛的赛果数据暂时找不到了"); return; }
  const slug = (typeof ESPN_JC_SLUG !== "undefined" && ESPN_JC_SLUG[r.league]) || (() => { const cn = lgCnCanon(r.league); for (const id in LG) if (LG[id].cn === cn && ESPN_BY_ID[id]) return ESPN_BY_ID[id]; return null; })();
  /* v104：N67 候选日期按北京时间开球换算 UTC 日期并 ±1 天——ESPN 记分板按赛事当地日分组，
     原实现只查北京日期，凌晨场（01:00–05:00）整批查空，详情永远打不开 */
  const km = String(r.kickoff || "").match(/(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  const yr = Number(String(r.salesDate || "").slice(0, 4));
  const dateList = [], isoList = [];
  if (km && yr) {
    const base = Date.UTC(yr, +km[1] - 1, +km[2], +km[3] - 8, +km[4]);
    for (const off of [0, -864e5, 864e5]) {
      const d = new Date(base + off);
      const ds = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
      if (!dateList.includes(ds)) { dateList.push(ds); isoList.push(`${ds.slice(0, 4)}-${ds.slice(4, 6)}-${ds.slice(6, 8)}`); }
    }
  }
  const keyN = s => deacc(s || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, "");
  const enH = (typeof jcEnName === "function") ? jcEnName(r.home) : "", enA = (typeof jcEnName === "function") ? jcEnName(r.away) : "";
  /* v104：N67 球队匹配双通道——中文名（espnTeamCn）或英文名（lpNameEq 对 jcEnName）任一命中即可，
     原实现仅中文精确比对，ESPN 写法差异（Real Betis 等）即整场落空 */
  const teamHit = (team, cn, en) => {
    if (!team) return false;
    if (keyN(cn) && keyN(espnTeamCn(team)) === keyN(cn)) return true;
    if (en) { for (const nm of [team.displayName, team.shortDisplayName, team.name]) if (nm && lpNameEq(nm, en)) return true; }
    return false;
  };
  if (slug && dateList.length) {
    try {
      for (const ds of dateList) {
        const res = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${ds}`, {}, 12000);
        if (!res.ok) continue;
        const j = await res.json();
        for (const ev of (j.events || [])) {
          const comp = ev.competitions && ev.competitions[0]; if (!comp) continue;
          const cs = comp.competitors || [];
          const hh = cs.find(c => c.homeAway === "home") || cs[0], aa = cs.find(c => c.homeAway === "away") || cs[1];
          if (!hh || !aa) continue;
          if ((teamHit(hh.team, r.home, enH) && teamHit(aa.team, r.away, enA)) || (teamHit(hh.team, r.away, enA) && teamHit(aa.team, r.home, enH))) { openEspnMatch(slug, ev.id, lgCnCanon(r.league)); return; }
        }
      }
    } catch (e) {}
  }
  /* v104：N67 ESPN 无此赛事/未收录时回退 TheSportsDB（洲际杯等 ESPN 完全不载的比赛也能打开站内详情） */
  if (enH && enA) {
    try {
      const tryEv = ev => ev && lpNameEq(ev.strHomeTeam || "", enH) && lpNameEq(ev.strAwayTeam || "", enA);
      const sRes = await fetchT(`https://www.thesportsdb.com/api/v1/json/123/searchevents.php?e=${encodeURIComponent((enH + " vs " + enA).replace(/ /g, "_"))}`, {}, 12000).catch(() => null);
      if (sRes && sRes.ok) { const sj = await sRes.json(); const ev = ((sj.event || sj.events) || []).find(tryEv); if (ev) { renderResultTsdbDetail(r, ev); return; } } /* v106：N49 searchevents.php 返回单数 event（实测 2026-12-10），原实现只读 sj.events 恒取空，致帕尔梅拉斯详情永远落到「数据源未收录」 */
      for (const iso of isoList) {
        const dRes = await fetchT(`https://www.thesportsdb.com/api/v1/json/123/eventsday.php?d=${iso}&s=Soccer`, {}, 12000).catch(() => null);
        if (!dRes || !dRes.ok) continue;
        const dj = await dRes.json();
        const ev = ((dj.event || dj.events) || []).find(tryEv); /* v106：N49 同上，eventsday 容错单数形态 */
        if (ev) { renderResultTsdbDetail(r, ev); return; }
      }
    } catch (e) {}
  }
  renderResultLocalDetail(r);
}
function renderResultLocalDetail(r) {
  if ($("backLeague")) $("backLeague").style.display = "none";
  const box = $("leagueDetail"); if (!box) return;
  const parts = String(r.score || "").split(":");
  const w = r.win || {};
  const winRows = [["胜平负", w.spf], ["让球胜平负", w.rqspf], ["比分", w.score], ["总进球", w.tg], ["半全场", w.htft]]
    .filter(([, v]) => v && v.label != null)
    .map(([n, v]) => `<div class="kv"><span>${n}</span><b>${esc(v.label)} @${esc(v.sp)}</b></div>`).join("");
  const eh = (typeof jcEnName === "function" && jcEnName(r.home)) || r.home;
  const ea = (typeof jcEnName === "function" && jcEnName(r.away)) || r.away;
  const eloH = typeof lookupElo === "function" ? lookupElo(eh) : null;
  const eloA = typeof lookupElo === "function" ? lookupElo(ea) : null;
  box.innerHTML = `<div class="card">
    <button class="btn ghost" onclick="showView('jingcai')">← 返回竞猜</button>
    <div style="margin-top:10px"><span class="badge lgbadge">${esc(lgOvLookup(r.home, r.away, String(r.kickoff || "").slice(0, 5)) || lgCnCanon(r.league))}</span> <span style="color:var(--mut);font-size:12px">${esc(r.salesDate || "")} · ${esc(r.kickoff || "")}</span></div>
    <div style="display:flex;align-items:center;gap:10px;margin-top:12px">
      <div style="flex:1;text-align:center">${jcLogo(r.home)}<div style="font-size:17px;font-weight:700">${esc(cnDisp(r.home))}</div>${eloH ? `<div class="note">Elo ${Math.round(eloH.elo)}</div>` : ""}</div>
      <div style="font-size:24px;font-weight:800">${esc(parts[0] || "-")} : ${esc(parts[1] || "-")}</div>
      <div style="flex:1;text-align:center">${jcLogo(r.away)}<div style="font-size:17px;font-weight:700">${esc(cnDisp(r.away))}</div>${eloA ? `<div class="note">Elo ${Math.round(eloA.elo)}</div>` : ""}</div>
    </div>
    ${r.htScore ? `<div style="text-align:center;color:var(--mut);font-size:12px;margin-top:6px">半场 ${esc(r.htScore)}</div>` : ""}
    ${winRows ? `<div style="margin-top:14px"><h3 style="margin-bottom:6px">竞彩开奖详情</h3>${winRows}</div>` : ""}
    <div class="note" style="margin-top:10px">来源：竞彩官方赛果与站内缓存聚合</div>
  </div>`;
  showView("league");
  setTabHighlight(detailTabFromView("jingcai"));
}
function renderResultTsdbDetail(r, ev) {
  if ($("backLeague")) $("backLeague").style.display = "none";
  const box = $("leagueDetail"); if (!box) return;
  const hs = ev.intHomeScore, as = ev.intAwayScore;
  const tsdbIso = (ev.dateEvent && ev.strTime) ? `${ev.dateEvent}T${String(ev.strTime).slice(0, 8)}Z` : "";
  const tsdbTime = tsdbIso && !isNaN(new Date(tsdbIso)) ? `${ymd(tsdbIso)} ${hhmm(tsdbIso)}` : `${ev.dateEvent || ""} ${String(ev.strTime || "").slice(0, 5)}`;
  box.innerHTML = `<div class="card">
    <button class="btn ghost" onclick="showView('jingcai')">← 返回竞猜</button>
    <div style="margin-top:10px"><span class="badge lgbadge">${esc(lgCnCanon(r.league))}</span> <span style="color:var(--mut);font-size:12px">${esc(ev.strLeague || "")} · ${esc(tsdbTime)}</span></div>
    <div style="display:flex;align-items:center;gap:10px;margin-top:12px">
      <div style="flex:1;text-align:center"><div style="font-size:17px;font-weight:700">${esc(r.home)}</div><div style="font-size:11px;color:var(--mut)">${esc(ev.strHomeTeam || "")}</div></div>
      <div style="font-size:24px;font-weight:800">${hs != null && hs !== "" ? esc(hs) : "-"} : ${as != null && as !== "" ? esc(as) : "-"}</div>
      <div style="flex:1;text-align:center"><div style="font-size:17px;font-weight:700">${esc(r.away)}</div><div style="font-size:11px;color:var(--mut)">${esc(ev.strAwayTeam || "")}</div></div>
    </div>
    ${r.htScore ? `<div style="text-align:center;color:var(--mut);font-size:12px;margin-top:6px">半场 ${esc(r.htScore)}</div>` : ""}
    ${ev.strVenue ? `<div style="text-align:center;color:var(--mut);font-size:12px;margin-top:4px">球场：${esc(ev.strVenue)}</div>` : ""}
    <div style="color:var(--mut);font-size:11px;margin-top:10px">该场 ESPN 未收录，详情数据来源：TheSportsDB（仅比分与基本信息）</div>
  </div>`;
  showView("league");
    setTabHighlight(detailTabFromView("jingcai")); /* v107：N83 TSDB 赛果详情高亮跟随来源板块「竞猜」（此前亮「数据」） */
}
let JC_HIST_CACHE = undefined;
async function loadJcHistoryCache() {
  if (JC_HIST_CACHE !== undefined) return JC_HIST_CACHE;
  try {
    const r = await fetchStatic("jc_history_cache.json", "jc_history_cache.json?t=" + Math.floor(Date.now() / 300000));
    if (r && r.ok) { const j = await r.json(); JC_HIST_CACHE = (j && j.teams) ? j.teams : null; return JC_HIST_CACHE; }
  } catch (e) {}
  JC_HIST_CACHE = null;
  return null;
}
async function loadJCBgFromCache(m) {
  if (typeof loadFootballDataCache !== "function" && typeof ensureDataModule === "function") {
    await ensureDataModule().catch(() => {});
  }
  const [fdAll, ofAll, , , , jcHist] = await Promise.all([
    typeof loadFootballDataCache === "function" ? loadFootballDataCache().catch(() => null) : null,
    typeof loadOpenFootballCache === "function" ? loadOpenFootballCache().catch(() => null) : null,
    typeof loadEloCache === "function" ? loadEloCache().catch(() => null) : null,
    loadPlayereloCache().catch(() => {}),
    loadFplCache().catch(() => {}),
    loadJcHistoryCache().catch(() => null)
  ]);
  const enH = (typeof jcEnName === "function" && jcEnName(m.home)) || m.home;
  const enA = (typeof jcEnName === "function" && jcEnName(m.away)) || m.away;
  const findCacheTeam = (cnName, enName) => {
    if (jcHist && jcHist[cnName] && Array.isArray(jcHist[cnName].recent) && jcHist[cnName].recent.length) {
      const disp = jcHist[cnName].en || enName;
      return {
        row: null,
        tn: disp,
        recent: jcHist[cnName].recent.map(x => ({
          date: x.date,
          home: x.isH ? disp : x.home,
          away: x.isH ? x.away : disp,
          hg: x.hs,
          ag: x.as,
          _raw: x
        }))
      };
    }
    const k1 = typeof normTN === "function" ? normTN(enName) : String(enName || "").toLowerCase();
    const scan = all => {
      if (!all || !all.leagues) return null;
      for (const lgData of Object.values(all.leagues)) {
        const hit = (lgData.standings || []).find(r => (typeof normTN === "function" ? normTN(r.team_name) : String(r.team_name || "").toLowerCase()) === k1 || tcn(r.team_name) === cnName);
        if (hit) {
          const tn = hit.team_name;
          const rec = (lgData.recent || []).filter(x => (x.home === tn || x.away === tn) && x.hg != null && x.ag != null)
            .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 10);
          return { row: hit, recent: rec, tn };
        }
      }
      return null;
    };
    return scan(fdAll) || scan(ofAll);
  };
  const sideHtml = (cnName, enName, rankHint) => {
    const hit = findCacheTeam(cnName, enName);
    const elo = typeof lookupElo === "function" ? lookupElo(enName) : null;
    const pe = typeof lookupPlayerElo === "function" ? lookupPlayerElo(enName) : null;
    const ft = (typeof FPL_CACHE !== "undefined" && FPL_CACHE && FPL_CACHE.teams) ? FPL_CACHE.teams[enName] : null;
    const rec = hit ? hit.recent : [];
    let w3 = 0, d3 = 0, l3 = 0, gf = 0, ga = 0, o25 = 0, btts = 0;
    const seq = [];
    rec.forEach(x => {
      const isH = x.home === hit.tn;
      const s = isH ? x.hg : x.ag, c = isH ? x.ag : x.hg;
      gf += s; ga += c;
      if (s + c > 2.5) o25++;
      if (s > 0 && c > 0) btts++;
      if (s > c) { w3++; seq.push("W"); } else if (s === c) { d3++; seq.push("D"); } else { l3++; seq.push("L"); }
    });
    const rk = (hit && hit.row && hit.row.position) || rankHint || "";
    const o25Pct = rec.length ? Math.round((o25 / rec.length) * 100) : null;
    const bttsPct = rec.length ? Math.round((btts / rec.length) * 100) : null;
    let streakTag = "";
    if (seq.length >= 2) {
      let winRun = 0, noWinRun = 0;
      for (const r0 of seq) { if (r0 === "W") winRun++; else break; }
      for (const r0 of seq) { if (r0 !== "W") noWinRun++; else break; }
      if (winRun >= 3) streakTag = `<span class="badge bW">🔥 ${winRun}连胜</span>`;
      else if (noWinRun >= 3) streakTag = `<span class="badge bL">⚠️ ${noWinRun}场不胜</span>`;
    }
    const meta = [
      rk ? `排名 ${rk}` : "",
      elo ? `Elo ${Math.round(elo.elo)}` : "",
      pe ? `核心球员 Elo ${pe.avg}` : ""
    ].filter(Boolean).join(" · ");
    const dsStatLine = rec.length
      ? `大2.5率 <b>${o25Pct}%</b> · 双进率 <b>${bttsPct}%</b> · 场均净胜 <b>${((gf - ga) / rec.length >= 0 ? "+" : "") + ((gf - ga) / rec.length).toFixed(2)}</b>`
      : "";
    const recRows = rec.map(x => {
      const isH = x.home === hit.tn;
      const s = isH ? x.hg : x.ag, c = isH ? x.ag : x.hg;
      const opp = isH ? x.away : x.home;
      const res = s > c ? "W" : s === c ? "D" : "L";
      return `<div class="fxrow"><span class="badge ${res === "W" ? "bW" : res === "D" ? "bD" : "bL"}">${res === "W" ? "胜" : res === "D" ? "平" : "负"}</span><span class="dt">${esc((x.date || "").slice(5))}</span><span class="vs">${isH ? "主" : "客"} vs ${esc(tcn(opp))}</span><span class="rs">${s}:${c}</span></div>`;
    }).join("");
    return `<div>
      <div style="font-weight:700;font-size:13.5px">${esc(cnName)}${rk ? ` <span style="color:var(--mut);font-size:11px">[排名 ${rk}]</span>` : ""} ${streakTag}</div>
      <div style="font-size:11.5px;color:var(--mut);margin:2px 0 4px">${rec.length ? `近${rec.length}场 ${w3}胜${d3}平${l3}负 · 进${gf} 失${ga}` : (meta || "免密钥缓存汇总")}</div>
      ${dsStatLine ? `<div style="font-size:11px;color:var(--acc);margin:0 0 4px">${dsStatLine}</div>` : ""}
      ${rec.length && meta ? `<div style="font-size:11px;color:var(--mut);margin:0 0 4px">${esc(meta)}</div>` : ""}
      ${ft && (ft.flags || []).length ? `<div style="font-size:11.5px;color:var(--mut);margin:0 0 4px">🚑 ${ft.flags.slice(0, 3).map(p => esc(p.name) + " " + esc(p.status)).join("、")}</div>` : ""}
      ${recRows || `<div class="note">该联赛暂未收录近10场明细（可点击顶部「⚙️」填 Key 获取全量历史）</div>`}
    </div>`;
  };
  const ehObj = typeof lookupElo === "function" ? lookupElo(enH) : null;
  const eaObj = typeof lookupElo === "function" ? lookupElo(enA) : null;
  const ioObj = typeof lookupIntlOdds === "function" ? lookupIntlOdds(enH, enA) : null;
  let preBar = "";
  if (ehObj && eaObj) {
    const diff = (ehObj.elo - eaObj.elo + 55) / 400;
    const expDiff = Math.max(-2.2, Math.min(2.2, diff * 1.45));
    const hcp = Math.round(expDiff * 4) / 4;
    const hcpTxt = hcp === 0 ? "平手盘 (0)" : (hcp > 0 ? `主让 ${hcp.toFixed(2).replace(/\.00$/, "")} 球` : `客让 ${Math.abs(hcp).toFixed(2).replace(/\.00$/, "")} 球`);
    const ioTxt = (ioObj && Array.isArray(ioObj.odds) && ioObj.odds.length >= 3) ? ` · 国际均赔 ${ioObj.odds[0].toFixed(2)}/${ioObj.odds[1].toFixed(2)}/${ioObj.odds[2].toFixed(2)}` : "";
    preBar = `<div style="margin-top:8px;padding:8px 10px;border-radius:10px;background:var(--panel2);border:1px solid var(--line);font-size:11.5px">📐 <b>外围参考盘口：</b>${hcpTxt} · 大小球参考 2.5 球${ioTxt}</div>`;
  }
  return `<div class="jcbg-grid">${sideHtml(m.home, enH, m.hr)}${sideHtml(m.away, enA, m.ar)}</div>${preBar}`;
}
async function loadJCBg(btn, code) {
  const m = JC_BY_CODE[code];
  const box = btn.parentElement.querySelector(".jcbg");
  if (!m || !box) return;
  btn.disabled = true;
  box.innerHTML = '<div class="spin">加载两队近况…</div>';
  if (!hasKey()) {
    try {
      box.innerHTML = await loadJCBgFromCache(m);
      return;
    } catch (e) {}
  }
  try {
    await Promise.all([loadPlayereloCache(), loadFplCache()]).catch(() => {});
    const [hid, aid] = await Promise.all([findTeamId(m.home), findTeamId(m.away)]);
    if (!hid || !aid) throw new Error("NO_KEY");
    const [hf, af] = await Promise.all([teamSeasonFx(hid), teamSeasonFx(aid)]);
    const block = (id, name, list) => {
      const rows = fxLast(list, 10);
      let gf = 0, ga = 0, w3 = 0, d3 = 0, l3 = 0;
      rows.forEach(f => { const isH = f.teams.home.id === id; const s = isH ? f.goals.home || 0 : f.goals.away || 0, c = isH ? f.goals.away || 0 : f.goals.home || 0; gf += s; ga += c; if (s > c) w3++; else if (s === c) d3++; else l3++; });
      /* v77：背景区补核心球员 Elo 均值与 FPL 球员状态（英超队） */
      const pe = lookupPlayerElo(name);
      const ft = (typeof FPL_CACHE !== "undefined" && FPL_CACHE && FPL_CACHE.teams) ? FPL_CACHE.teams[jcEnName(name)] : null;
      const _rk = id === hid ? rankTxt(m.hr, m.hrLg, m.league) : id === aid ? rankTxt(m.ar, m.arLg, m.league) : ""; return `<div><div style="font-weight:700;font-size:13.5px">${_rk ? `<span class="rankpfx">${esc(_rk)}</span>` : ""}${esc(name)}</div><div style="font-size:11.5px;color:var(--mut);margin:2px 0 4px">近${rows.length}场 ${w3}胜${d3}平${l3}负 · 进${gf} 失${ga}${pe ? ` · 核心球员 Elo 均值 ${pe.avg}` : ""}</div>${ft && (ft.flags || []).length ? `<div style="font-size:11.5px;color:var(--mut);margin:0 0 4px">🚑 ${ft.flags.slice(0, 3).map(p => esc(p.name) + " " + esc(p.status)).join("、")}</div>` : ""}${rows.map(f => fxLine(f, id)).join("") || '<div class="empty">暂无数据</div>'}</div>`;
    };
    /* v77：历史交锋（两队赛季赛程中直接对话的最近 3 次） */
    const h2h = hf.filter(f => (f.teams.home.id === hid && f.teams.away.id === aid) || (f.teams.home.id === aid && f.teams.away.id === hid))
      .sort((x, y) => new Date(y.fixture.date) - new Date(x.fixture.date)).slice(0, 3);
    const h2hHtml = h2h.length ? `<div style="margin-top:10px"><div style="font-weight:700;font-size:13.5px">⚔️ 历史交锋（近${h2h.length}次）</div>${h2h.map(f => `<div class="fxrow"><span class="dt">${mmdd(f.fixture.date)}</span><span class="vs">${esc(tcn(f.teams.home.name))} <b>${f.goals.home}:${f.goals.away}</b> ${esc(tcn(f.teams.away.name))}</span><span class="cp">${esc(leagueCN(f.league))}</span></div>`).join("")}</div>` : "";
    box.innerHTML = `<div class="jcbg-grid">${block(hid, m.home, hf)}${block(aid, m.away, af)}</div>` + h2hHtml;
  } catch (e) {
    try {
      box.innerHTML = await loadJCBgFromCache(m);
    } catch (e2) {
      box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
      btn.disabled = false;
    }
  }
}

/* ---------- ④ 预测：竞彩 + 热门 ---------- */
async function loadPredictHub() {
  /* v97（N31）：在途去重——showView 懒加载与 predictJCByCode 可能并发调用，两次重渲染
     互相冲掉展开结果是「分析」跳转偶发失效的根源；并发时共享同一次加载 */
  if (loadPredictHub._p) return loadPredictHub._p;
  loadPredictHub._p = _loadPredictHubImpl();
  try { return await loadPredictHub._p; } finally { loadPredictHub._p = null; }
}
/* v102：预测列表渲染（销售日分组头 + 场次行 + 展开槽），loadPredictHub 与 ensureJcList 共用 */
function snapshotFor(m) {
  return window.AetherFoot?.lookup(m.home, m.away, m.code, m._sd, m._bd ? "beidan" : "jingcai", m.kickoff);
}
function refreshSnapshotBadges(all) {
  if (jcAll !== all) return;
  let covered = 0;
  all.forEach((m, i) => {
    const p = snapshotFor(m);
    const badge = $("fpBadge" + i);
    if (p) covered++;
    if (badge) {
      const label = p ? (lang === "en" ? "AETHER · Pre-match" : "AETHER · 赛前快照") : (lang === "en" ? "Local analysis" : "本机分析");
      const html = '<span class="fp-src">' + label + '</span>' + (p ? window.AetherFoot.renderBadgeHtml(p) : '');
      if (badge.innerHTML !== html) badge.innerHTML = html;
      badge.classList.toggle("ready", !!p);
    }
    const detail = $("fpSnapshot" + i);
    if (detail && jcpOpen === i && detail.dataset.stamp !== String(p?.snapshotTime)) {
      detail.dataset.stamp = String(p?.snapshotTime);
      detail.innerHTML = p ? window.AetherFoot.renderDetailCardHtml(p) : "";
    }
  });
  const count = $("fpCoverage");
  if (count) count.textContent = lang === "en" ? covered + " / " + all.length + " pre-match snapshots" : "赛前快照 " + covered + " / " + all.length + " 场";
}
function renderJcPredictList(all) {
  const counts = new Map();
  const group = m => (m._bd ? "BD|" : "JC|") + m._sd;
  for (const m of all) counts.set(group(m), (counts.get(group(m)) || 0) + 1);
  let last = null, html = "";
  all.forEach((m, i) => {
    if (last !== group(m)) {
      last = group(m);
      const title = lang === "en" ? (m._bd ? "Beidan" : "Jingcai") + " · " + m._sd : m._dl;
      html += '<div class="sec">' + esc(title) + ' <span>· ' + counts.get(last) + (lang === "en" ? ' matches' : ' 场') + '</span></div>';
    }
    html += `<div class="match fp-fixture" role="button" tabindex="0" aria-expanded="false" aria-controls="jcpSlot${i}" onclick="predictJC(${i})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();if(!event.repeat)this.click()}">
      <div class="mtime"><b>${esc(m.code)}</b><br>${esc(m.kickoff)}</div>
      <div class="mteams"><div class="mrow">${jcLogo(m.home)}<span class="nm">${jcName(m.home, m.hr, m.hrLg, m.league)}</span></div><div class="mrow">${jcLogo(m.away)}<span class="nm">${jcName(m.away, m.ar, m.arLg, m.league)}</span></div></div>
      <div class="fp-league"><span class="badge lgbadge">${esc(lgCnCanon(m.league))}</span><i aria-hidden="true"></i></div>
      <div class="fp-signal" id="fpBadge${i}"></div></div><div class="jcp-slot" id="jcpSlot${i}" style="display:none"></div>`;
  });
  $("jcPredictList").innerHTML = html || '<p class="empty">' + (lang === "en" ? 'No fixtures available' : '当前暂无可选场次') + '</p>';
  refreshSnapshotBadges(all);
}
/* v102（问题 B）：只加载并渲染预测列表（不含热门列表第二阶段）。此前 predictJCByCode 切视图前要
   await 整个 loadPredictHub（含热门列表的 AF/ESPN 网络拉取、无超时保护），慢或挂起时点击「分析」
   长时间停留在竞猜页。拆分后跳转只需这一阶段；在途去重，重复调用共享同一次加载 */
let _jcListProm = null;
async function ensureJcList() {
  if (jcAll && jcAll.length) return jcAll;
  if (_jcListProm) return _jcListProm;
  _jcListProm = (async () => {
    const snapshots = window.AetherFoot?.load();
    const d = await loadJC();
    const all = [];
    (d.matches || []).forEach(m => all.push(Object.assign({}, m, { _sd: d.salesDate, _dl: d.dateLabel || d.salesDate })));
    (d.upcomingDays || []).forEach(day => (day.matches || []).forEach(m => all.push(Object.assign({}, m, { _sd: day.salesDate, _dl: day.dateLabel || day.salesDate }))));
    /* v208：北单在售场次并入预测列表（与竞足同结构预测卡：胜平负/让球分行、方向符号、概率口径一致；
       北单只有让球平均赔率、无官方SP，spf 置空如实标注） */
    (d.beidan || []).filter(b => b && !b.score && b.home && b.away).forEach(b => all.push({
      code: "BD" + b.code, league: b.league || "北单", home: b.home, away: b.away,
      kickoff: b.kickoff || "", rq: (b.rq != null ? b.rq : 0),
      spf: b.spfAvg || [null, null, null],
      rqspf: (Array.isArray(b.rqspfSp) && b.rqspfSp.some(v => v > 0)) ? b.rqspfSp : (b.rqspfAvg || [null, null, null]),
      score: b.scoreSp || {}, tg: b.tg || {}, htft: b.htft || {}, hr: b.hr, ar: b.ar, hrLg: b.hrLg, arLg: b.arLg, _bd: true, _bdOddsSrc: b.oddsSrc || "",
      _sd: b.salesDate || d.salesDate, _dl: "北单 " + (b.salesDate || d.salesDate || "")
    }));
    jcData._all = all;
    jcAll = all;
    jcpOpen = -1; jcpGen++;
    renderJcPredictList(all);
    if (snapshots) snapshots.then(() => refreshSnapshotBadges(all)).catch(() => {});
    return all;
  })();
  try { return await _jcListProm; } finally { _jcListProm = null; }
}
/* v170：今日热门快速通道——此前无 Key 时走 fetchEspnBoard 全量横扫（57 联赛分批串行，
   最坏约 70 秒），中文界面长时间停在「加载今日比赛…」，切 EN 时缓存已暖才出。
   热门只需 HOT 联赛：并行拉其 ESPN 记分板（今明两日），5 秒超时，失败回退空态。 */
async function hotEspnFast() {
  if (typeof fetchEspnBoard === "function") {
    try { const b = await fetchEspnBoard(false); if (b && b.length) return b; } catch (e) {}
  }
  const ids = (typeof HOT !== "undefined" ? HOT : []).filter(id => typeof ESPN_BY_ID !== "undefined" && ESPN_BY_ID[id]);
  const ds = off => { const d = new Date(Date.now() + off * 864e5); return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`; };
  const parts = await Promise.all(ids.slice(0, 12).map(async id => {
    const slug = ESPN_BY_ID[id];
    try {
      const r = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${ds(0)}`, {}, 3500);
      if (!r || !r.ok) return [];
      const j = await r.json();
      const lg = (typeof ESPN_SLUGS !== "undefined" && ESPN_SLUGS.find(x => x.slug === slug)) || { id, slug, cn: (LG[id] && LG[id].cn) || slug };
      return (j.events || []).map(ev => ({ ev, lg }));
    } catch (e) { return []; }
  }));
  const seen = new Set();
  return parts.flat().filter(it => { if (!it.ev || seen.has(it.ev.id)) return false; seen.add(it.ev.id); return true; });
}
async function _loadPredictHubImpl() {
  /* v170：热门区看门狗——15 秒仍转圈给重试入口，杜绝无限加载 */
  setTimeout(() => { const h = $("hotPredictList"); if (h && h.querySelector(".spin")) h.innerHTML = `<div class="empty">今日热门加载超时，网络可能较慢。<br><button class="btn ghost" onclick="predictLoadedAt=0;loadPredictHub()" style="margin-top:10px">重试</button></div>`; }, 15000);
  try { await ensureJcList(); } catch (e) { $("jcPredictList").innerHTML = `<div class="empty">竞彩场次加载失败：${esc(e.message)}</div>`; }
  try {
    const all = await api(`/fixtures?date=${ymd(new Date())}&timezone=Asia/Shanghai`, 4*60*1000);
    const list = all.filter(f => HOT.includes(f.league.id));
    if (list.length) {
      $("hotPredictList").innerHTML = groupByLeague(list, "predict");
    } else if (getBsdKey()) {
      /* v94：F35 热门 BSD 分支渲染前暖 ESPN 联赛覆盖图谱（loadJC 已在函数开头拉过），
         供 bsdLgCn 覆盖 BSD 错标（如欧冠场标欧联、米兰标英甲） */
      await fetchEspnBoard(false).catch(() => {});
      const bsdToday = await loadTodayBSD().catch(() => []);
      $("hotPredictList").innerHTML = bsdToday.length ? await bsdTodayGroupsHtml(bsdToday) : '<div class="empty">今天热门联赛暂无比赛。</div>';
    } else {
      $("hotPredictList").innerHTML = '<div class="empty">今天热门联赛暂无比赛。</div>';
    }
  } catch (e) {
    if (getBsdKey()) {
      await fetchEspnBoard(false).catch(() => {}); /* v94：F35 同上，catch 分支亦暖图谱 */
      const bsdToday = await loadTodayBSD().catch(() => []);
      if (bsdToday.length) { $("hotPredictList").innerHTML = await bsdTodayGroupsHtml(bsdToday); return; }
    }
    if (e.message !== "NO_KEY") $("hotPredictList").innerHTML = `<div class="empty">加载失败：${esc(e.message)}</div>`;
    else {
      /* v77：无 Key 时热门列表改走 ESPN 分组赛程（此前直接显示 Key 设置卡，访客看不到任何热门场次）；点卡片进 ESPN 详情页自动出预测 */
      try {
        const items = await hotEspnFast();
        const _td = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
        const _tm = new Date(Date.now() + 864e5).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
        const todays = items.filter(it => { const dd = cstDay(it.ev.date); return dd === _td || dd === _tm; });
        $("hotPredictList").innerHTML = todays.length ? espnGroupsHtml(todays) : keySetupHtml();
      } catch (e2) { $("hotPredictList").innerHTML = keySetupHtml(); }
    }
  }
}
/* v56：队名→API 队 ID 持久缓存（fp3_teamid_cache，英文名为键，7 天有效）——重复看同队直接跳过 /teams?search */
function teamIdCacheGet(en) { try { const all = JSON.parse(localStorage.getItem("fp3_teamid_cache") || "{}"); const e = all[en.toLowerCase()]; if (e && e.id && Date.now() - e.t < 7 * 864e5) return e; } catch (e) {} return null; }
function teamIdCacheSet(en, id, name) { try { const all = JSON.parse(localStorage.getItem("fp3_teamid_cache") || "{}"); all[en.toLowerCase()] = { id, name, t: Date.now() }; localStorage.setItem("fp3_teamid_cache", JSON.stringify(all)); } catch (e) {} }
async function findTeamId(cnName) {
  let en = TEAM_EN[cnName];
  if (!en) { const zh = cnName.replace(/^[A-Za-z0-9 .'\-\/]+/, ""); if (zh && zh !== cnName) en = TEAM_EN[zh]; }
  if (!en) return null;
  const tc = teamIdCacheGet(en);
  if (tc) { noteTeam(tc.id, tc.name); return tc.id; }
  const res = await api(`/teams?search=${encodeURIComponent(en)}`, 24*3600*1000);
  const hit = res.find(r => r.team && r.team.name.toLowerCase() === en.toLowerCase()) || res[0];
  if (hit) { noteTeam(hit.team.id, hit.team.name); teamIdCacheSet(en, hit.team.id, hit.team.name); }
  return hit ? hit.team.id : null;
}
/* ---------- 伤停与官方阵容：球员可用性调整（v49，原创实现） ----------
   业界通用的可用性加权思路：缺阵球员按位置影响期望进球 λ——前锋/中场缺阵压低本队进攻，
   后卫/门将缺阵抬高对方进攻；单人基准 2.5%，单队进攻乘数封顶 ±15%（[0.85, 1.15]）。
   官方首发公布后，再拿本场首发与上一场首发 diff：缺席的常规主力按同一规则计入，与伤停名单去重。
   数据源：API-Football（伤停/首发，需 Key）为主，ESPN（无密钥）与 BSD（有 Token 时）补阵容。 */
const AV_CACHE = {};
function avCacheGet(k, ttl) { const h = AV_CACHE[k]; return h && Date.now() - h.t < ttl ? h.v : undefined; }
function avCacheSet(k, v) { AV_CACHE[k] = { t: Date.now(), v }; return v; }
const normPlayer = s => deacc(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
function posGroupOf(p) {
  const s = String(p || "").toUpperCase().replace(/[^A-Z]/g, "");
  if (!s) return "M";
  if (s === "G" || s === "GK" || s.indexOf("GOALKEEPER") === 0) return "G";
  if (s === "D" || s === "DF" || s === "SW" || s.indexOf("CD") === 0 || s.indexOf("DEF") === 0 || /(CB|LB|RB|LWB|RWB)$/.test(s)) return "D";
  if (s === "F" || s === "FW" || s === "CF" || s === "SS" || s === "LW" || s === "RW" || s.indexOf("ST") === 0 || s.indexOf("FORWARD") === 0 || s.indexOf("STRIKER") === 0) return "F";
  return "M";
}
function jcEnName(cn) { let en = TEAM_EN[cn]; if (!en) { const zh = cn.replace(/^[A-Za-z0-9 .'\-\/]+/, ""); if (zh && zh !== cn) en = TEAM_EN[zh]; } return en || ""; }
function jcKickoffMs(m) {
  /* v107：N65/N69 开球一律按北京时间解析（此前 new Date(y,mo-1,dy,hh,mi) 用设备本地时区，云端 IST 设备整体晚 2.5 小时） */
  const mt = String((m && m.kickoff) || "").match(/(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  if (!mt) return 0;
  const now = new Date(), y = now.getFullYear();
  let t = Date.UTC(y, +mt[1] - 1, +mt[2], +mt[3], +mt[4]) - 8 * 3600 * 1000;
  if (t < now.getTime() - 6 * 3600 * 1000) t = Date.UTC(y + 1, +mt[1] - 1, +mt[2], +mt[3], +mt[4]) - 8 * 3600 * 1000;
  return t;
}
async function afFixtureFor(hid, aid, koMs) {
  const base = koMs || Date.now();
  for (const off of [0, -1, 1]) {
    try {
      const ds = ymd(new Date(base + off * 864e5));
      const res = await api(`/fixtures?date=${ds}&team=${hid}&timezone=Asia/Shanghai`, 30 * 60 * 1000);
      const hit = (res || []).find(f => f.teams && ((f.teams.home.id === hid && f.teams.away.id === aid) || (f.teams.home.id === aid && f.teams.away.id === hid)));
      if (hit) return hit.fixture.id;
    } catch (e) { if (e.message === "NO_KEY") return null; }
  }
  return null;
}
async function afInjuriesBySide(fid, hid, aid) {
  try {
    const res = await api(`/injuries?fixture=${fid}`, 6 * 3600 * 1000);
    const out = { home: [], away: [] };
    (res || []).forEach(r => {
      if (!r.team || !r.player || !r.player.name) return;
      const side = r.team.id === hid ? "home" : r.team.id === aid ? "away" : null;
      if (!side) return;
      out[side].push({ name: r.player.name, kind: /suspend/i.test((r.reason || "") + " " + (r.type || "")) ? "停赛" : "伤病", reason: r.reason || "" });
    });
    return out;
  } catch (e) { return null; }
}
async function afLineupsBySide(fid, hid, aid, koMs) {
  const ttl = koMs && koMs - Date.now() <= 90 * 60 * 1000 && koMs > Date.now() - 2 * 3600 * 1000 ? 5 * 60 * 1000 : 3600 * 1000;
  try {
    const res = await api(`/fixtures/lineups?fixture=${fid}`, ttl);
    const byId = {};
    (res || []).forEach(t => { if (t.team) byId[t.team.id] = { formation: t.formation || "", xi: (t.startXI || []).map(x => ({ name: (x.player && x.player.name) || "", pos: posGroupOf(x.player && x.player.pos) })).filter(x => x.name) }; });
    if (!byId[hid] || !byId[aid]) return null;
    return { home: byId[hid], away: byId[aid] };
  } catch (e) { return null; }
}
async function afPrevStarters(teamId, excludeFid) {
  const ck = "prevXI" + teamId;
  const c = avCacheGet(ck, 24 * 3600 * 1000);
  if (c !== undefined) return c;
  let out = null;
  try {
    const list = await teamSeasonFx(teamId);
    const last = fxLast(list, 1, excludeFid)[0];
    if (last && last.fixture && last.fixture.id > 0) {
      const res = await api(`/fixtures/lineups?fixture=${last.fixture.id}`, 24 * 3600 * 1000);
      const t = (res || []).find(x => x.team && x.team.id === teamId);
      if (t) { out = {}; (t.startXI || []).forEach(x => { if (x.player && x.player.name) out[normPlayer(x.player.name)] = { name: x.player.name, pos: posGroupOf(x.player.pos) }; }); }
    }
  } catch (e) {}
  return avCacheSet(ck, out);
}
let ESPN_UCL = null, ESPN_UCL_T = 0;
async function espnUclEvents() {
  if (ESPN_UCL && Date.now() - ESPN_UCL_T < 10 * 60 * 1000) return ESPN_UCL;
  const byId = {};
  for (const off of [0, 1, -1]) {
    try {
      const ds = ymd(new Date(Date.now() + off * 864e5)).replace(/-/g, "");
      const r = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard?dates=${ds}`, {}, 9000);
      if (r.ok) { const j = await r.json(); (j.events || []).forEach(ev => { byId[ev.id] = ev; }); }
    } catch (e) {}
  }
  ESPN_UCL = Object.values(byId); ESPN_UCL_T = Date.now();
  return ESPN_UCL;
}
async function espnSummaryFor(enH, enA, koMs) {
  try {
    if (!enH || !enA) return null;
    const evs = await espnUclEvents();
    const nh = normTN(enH), na = normTN(enA);
    const ev = (evs || []).find(e => { const cs = (e.competitions && e.competitions[0] && e.competitions[0].competitors) || []; const names = cs.map(c => normTN(c.team && c.team.displayName)); return names.indexOf(nh) >= 0 && names.indexOf(na) >= 0; });
    if (!ev) return null;
    const ttl = koMs && koMs - Date.now() <= 90 * 60 * 1000 && koMs > Date.now() - 2 * 3600 * 1000 ? 5 * 60 * 1000 : 3600 * 1000;
    const ck = "espnSum" + ev.id;
    const c = avCacheGet(ck, ttl);
    if (c !== undefined) return c;
    const r = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/summary?event=${ev.id}`, {}, 12000);
    if (!r.ok) return avCacheSet(ck, null);
    return avCacheSet(ck, await r.json());
  } catch (e) { return null; }
}
/* ================= v58：ESPN 免 Key 预测通道（原创实现） =================
   回退链：BSD（Token）→ API-Football（Key）→ ESPN 免 Key → 联赛均值估算。
   仅当有 Key 路径失败/无 Key 时才触发，不给有 Key 路径增加任何请求。
   解析：先按竞彩开赛日在赛事 scoreboard 里匹配本场 event 取两队 ESPN id；取不到再用该赛事 teams 列表按归一化英文名匹配。
   近场：球队赛程接口（单赛事口径）整理成与 AF 同构的 fixtures 喂既有 teamRates/computePrediction——
   主客分离/时近加权/动量/v52 联赛基准归一与截尾/v54 校准全部既有逻辑不改，只换数据入口。
   载荷没有的半场比分等字段置 null，下游（下半场进球份额等）走既有默认值降级，不编造。 */
const ESPN_SLUG_LG = {
  "eng.1":["Premier League","England"],"eng.2":["Championship","England"],"eng.3":["League One","England"],"eng.4":["League Two","England"],
  "esp.1":["La Liga","Spain"],"esp.2":["Segunda Division","Spain"],"ita.1":["Serie A","Italy"],"ita.2":["Serie B","Italy"],
  "ger.1":["Bundesliga","Germany"],"ger.2":["2. Bundesliga","Germany"],"fra.1":["Ligue 1","France"],"fra.2":["Ligue 2","France"],
  "ned.1":["Eredivisie","Netherlands"],"ned.2":["Eerste Divisie","Netherlands"],"por.1":["Primeira Liga","Portugal"],
  "bel.1":["Pro League","Belgium"],"tur.1":["Super Lig","Turkey"],"tur.2":["1. Lig","Turkey"],"sco.1":["Premiership","Scotland"],
  "sui.1":["Super League","Switzerland"],"aut.1":["Bundesliga","Austria"],"aut.2":["2. Liga","Austria"],
  "den.1":["Superliga","Denmark"],"swe.1":["Allsvenskan","Sweden"],"nor.1":["Eliteserien","Norway"],"gre.1":["Super League","Greece"],
  "cze.1":["First League","Czech Republic"],"uefa.champions":["UEFA Champions League",""],"uefa.europa":["UEFA Europa League",""],
  "uefa.europa.conf":["UEFA Conference League",""],"uefa.nations":["UEFA Nations League",""],
  "chn.1":["Super League","China"],"jpn.1":["J1 League","Japan"],"kor.1":["K League 1","South Korea"],
  "usa.1":["MLS","USA"],"ksa.1":["Saudi Pro League","Saudi Arabia"],"arg.1":["Liga Profesional","Argentina"],
  "bra.1":["Serie A","Brazil"],"bra.2":["Serie B","Brazil"],"mex.1":["Liga MX","Mexico"],"mex.2":["Liga de Expansion MX","Mexico"],
  "aus.1":["A-League","Australia"],"rus.1":["Premier League","Russia"],"conmebol.libertadores":["Copa Libertadores",""],
  "conmebol.sudamericana":["Copa Sudamericana",""],"afc.champions":["AFC Champions League",""],"fifa.world":["World Cup",""]
};
const ESPN_JC_SLUG = { "欧罗巴": "uefa.europa", "欧联杯": "uefa.europa", "日职": "jpn.1" };
function espnSlugForLeague(cnLeague) {
  const raw = String(cnLeague || "").trim();
  if (!raw) return null;
  if (ESPN_JC_SLUG[raw]) return ESPN_JC_SLUG[raw];
  const hit = ESPN_SLUGS.find(l => l.cn === raw);
  if (hit) return hit.slug;
  /* v72：联赛名未译成中文时（如 BSD 透传 UEFA Champions League），按 ESPN 英文名反查，避免详情升级静默失败 */
  const rl = raw.toLowerCase();
  const hit2 = Object.entries(ESPN_SLUG_LG).find(([, v]) => v && v[0] && v[0].toLowerCase() === rl);
  return hit2 ? hit2[0] : null;
}
function espnLsGet(key, ttl) { try { const h = JSON.parse(localStorage.getItem(key) || "null"); return h && Date.now() - h.t < ttl ? h.v : undefined; } catch (e) { return undefined; } }
function espnLsSet(key, v) { try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v })); } catch (e) {} return v; }
const espnNameMatch = (disp, en) => { const a = normTN(disp), b = normTN(en); return !!a && !!b && (a === b || a.indexOf(b) >= 0 || b.indexOf(a) >= 0); };
async function espnEventFor(slug, enH, enA, koMs) {
  const base = koMs || Date.now();
  for (const off of [0, -1, 1]) {
    try {
      const ds = ymd(new Date(base + off * 864e5)).replace(/-/g, "");
      const r = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${ds}`, {}, 9000);
      if (!r.ok) continue;
      const j = await r.json();
      for (const ev of (j.events || [])) {
        const cs = (ev.competitions && ev.competitions[0] && ev.competitions[0].competitors) || [];
        if (cs.length < 2) continue;
        const hC = cs.find(c => c.homeAway === "home") || cs[0];
        const aC = cs.find(c => c.homeAway === "away") || cs[1];
        const hn = hC.team && hC.team.displayName, an = aC.team && aC.team.displayName;
        if ((espnNameMatch(hn, enH) && espnNameMatch(an, enA)) || (espnNameMatch(hn, enA) && espnNameMatch(an, enH))) {
          const idOf = (c, en) => espnNameMatch(c.team && c.team.displayName, en) ? parseInt(c.team.id, 10) : null;
          const hid = idOf(hC, enH) != null ? idOf(hC, enH) : idOf(aC, enH);
          const aid = idOf(aC, enA) != null ? idOf(aC, enA) : idOf(hC, enA);
          if (hid != null && aid != null && !isNaN(hid) && !isNaN(aid)) return { hid, aid };
        }
      }
    } catch (e) {}
  }
  return null;
}
async function espnTeamIdByName(slug, enName) {
  const ck = "fp3_espn_tid_" + slug + "_" + normTN(enName);
  const c = espnLsGet(ck, 30 * 60 * 1000);
  if (c !== undefined) return c;
  let out = null;
  try {
    const lk = "fp3_espn_teams_" + slug;
    let list = espnLsGet(lk, 30 * 60 * 1000);
    if (!list) {
      const r = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/teams`, {}, 10000);
      if (r.ok) {
        const j = await r.json();
        const raw = (((j.sports || [])[0] || {}).leagues || [])[0];
        list = ((raw && raw.teams) || []).map(t => ({ id: parseInt(t.team && t.team.id, 10), name: (t.team && t.team.displayName) || "" })).filter(t => !isNaN(t.id) && t.name);
        espnLsSet(lk, list);
      } else list = [];
    }
    const hit = (list || []).find(t => normTN(t.name) === normTN(enName)) || (list || []).find(t => espnNameMatch(t.name, enName));
    out = hit ? hit.id : null;
  } catch (e) { out = null; }
  return espnLsSet(ck, out);
}
async function espnTeamFx(slug, teamId) {
  const ck = "fp3_espn_sch_" + slug + "_" + teamId;
  const c = espnLsGet(ck, 30 * 60 * 1000);
  if (c !== undefined) return c;
  const lg = ESPN_SLUG_LG[slug] || ["", ""];
  let out = [];
  try {
    const r = await fetchT(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/teams/${teamId}/schedule`, {}, 12000);
    if (r.ok) {
      const j = await r.json();
      (j.events || []).forEach(ev => {
        const comp = ev.competitions && ev.competitions[0];
        if (!comp) return;
        const cs = comp.competitors || [];
        if (cs.length < 2) return;
        const hC = cs.find(x => x.homeAway === "home") || cs[0];
        const aC = cs.find(x => x.homeAway === "away") || cs[1];
        if (!hC.team || !aC.team) return;
        const st = (ev.status && ev.status.type) || (comp.status && comp.status.type) || {};
        const done = st.state === "post";
        const gv = x => { const s = x.score; if (s == null) return null; const v = typeof s === "object" ? s.value : Number(s); return v == null || isNaN(v) ? null : v; };
        out.push({
          fixture: { id: 1000000000 + (parseInt(ev.id, 10) || 0), date: ev.date, status: { short: done ? "FT" : "NS" } },
          league: { name: lg[0], country: lg[1] },
          teams: { home: { id: parseInt(hC.team.id, 10), name: hC.team.displayName || "" }, away: { id: parseInt(aC.team.id, 10), name: aC.team.displayName || "" } },
          goals: { home: done ? gv(hC) : null, away: done ? gv(aC) : null },
          score: { halftime: null, fulltime: { home: done ? gv(hC) : null, away: done ? gv(aC) : null } }
        });
      });
    }
  } catch (e) { out = []; }
  return espnLsSet(ck, out);
}
/* v90：多赛事取数——ESPN 免 Key 通道此前只取本场联赛赛程，导致两处可信度问题：
   (a) 休息天数取自欧战赛程：欧战球队统一显示 13–15 天，实际国内联赛刚踢完仅 3–6 天；
   (b) 样本只剩 5 场欧战、主客拆分 n=2 时 λ 被钉死（006 米兰主场 0 球 → λh 触底 0.15，模型 6.6% 对市场 59.8%；
       007 圣吉尔联合客场 2 场进 5 球 → λa 偏高，模型 19.9% 对市场 45.4%），且 006/007 样本经逐场核对并未颠倒、是小样本问题。
   修法：同时取该队国内联赛赛程并合并去重（ESPN teamId 全联赛通用），近 10 场按所有赛事取；
   国内联赛取不到（pol.1/cze.1 未提供球队/赛程接口；Elo 缺失且无兜底映射的球队）时静默回退单赛事样本。 */
const ESPN_DOMESTIC_BY_COUNTRY = { ENG: "eng.1", ESP: "esp.1", ITA: "ita.1", GER: "ger.1", FRA: "fra.1", NED: "ned.1", POR: "por.1", TUR: "tur.1", BEL: "bel.1", SCO: "sco.1", GRE: "gre.1", AUT: "aut.1", MEX: "mex.1", BRA: "bra.1", RUS: "rus.1", NOR: "nor.1", DEN: "den.1", SWE: "swe.1", SUI: "sui.1", JPN: "jpn.1", CHN: "chn.1", USA: "usa.1", ARG: "arg.1", ROU: "rou.1" };
/* 键用 normTN 形式（保留空格，如 "union st gilloise"）；Elo 缓存缺失的球队走此兜底 */
const ESPN_DOMESTIC_BY_TEAM = { "union st gilloise": "bel.1", "royale union saint gilloise": "bel.1", "toluca": "mex.1", "palmeiras": "bra.1", "bodo glimt": "nor.1" };
function espnDomesticSlug(enName) {
  try {
    const e = lookupElo(enName);
    if (e && e.country && ESPN_DOMESTIC_BY_COUNTRY[e.country]) return ESPN_DOMESTIC_BY_COUNTRY[e.country];
  } catch (err) {}
  const n = normTN(enName);
  if (!n) return null;
  return ESPN_DOMESTIC_BY_TEAM[n] || ESPN_DOMESTIC_BY_TEAM[n.replace(/ /g, "")] || null;
}
async function espnTeamFxAll(slug, domSlug, teamId) {
  const main = await espnTeamFx(slug, teamId);
  /* 本场联赛无样本时返回空（保留跨源数据档/估算卡的回退链，不让国内联赛样本把 ESPN 档“撑活”、挤掉专为杯赛建的 xs 档） */
  if (!main || !main.length) return [];
  const lists = [main,
    (domSlug && domSlug !== slug) ? await espnTeamFx(domSlug, teamId).catch(() => []) : []];
  const seen = new Set(), out = [];
  lists.forEach(l => (l || []).forEach(f => {
    const k = f.fixture && f.fixture.id;
    if (k == null || seen.has(k)) return;
    seen.add(k); out.push(f);
  }));
  return out;
}
async function espnComputePrediction(m) {
  const enH = jcEnName(m.home), enA = jcEnName(m.away);
  if (!enH || !enA) return null;
  const slug = espnSlugForLeague(m.league);
  if (!slug) return null;
  let hid = null, aid = null;
  const ev = await espnEventFor(slug, enH, enA, jcKickoffMs(m)).catch(() => null);
  if (ev) { hid = ev.hid; aid = ev.aid; }
  if (hid == null) hid = await espnTeamIdByName(slug, enH).catch(() => null);
  if (aid == null) aid = await espnTeamIdByName(slug, enA).catch(() => null);
  if (hid == null || aid == null) return null;
  /* v90：多赛事取数——国内联赛赛程并入样本（见 espnTeamFxAll 注释）；Elo 缓存提供球队所属国家 */
  await loadEloCache().catch(() => null);
  const domById = {};
  domById[hid] = espnDomesticSlug(enH);
  domById[aid] = espnDomesticSlug(enA);
  const fxOf = id => espnTeamFxAll(slug, domById[id] || null, id);
  /* v90：休息天数以开赛时间为基准（“到本场开赛时已休息 X 天”，与最近比赛日/开赛日直接可核对） */
  const p = await computePrediction(hid, aid, 0, m.home, m.away, jcKickoffMs(m), m.rq, m.league, fxOf);
  if (!p) return null;
  p.srcEspn = Math.min((p.hf || []).length, (p.af || []).length);
  if (!p.srcEspn) return null;
  return { p, hid, aid };
}
/* v76（F15）：跨源数据预测——杯赛跨联赛对阵（洲际杯等）在本场联赛 slug 下两队赛程为空，
   ESPN 档实算不出；sync_xs_teams.py 已把这类球队的主联赛近场赛果补进 xs_teams_cache.json，
   本档在 ESPN 档与样本估算之间用同一 computePrediction 口径实算，样本为真实赛果而非估算 */
let XS_CACHE = undefined;
async function loadXsCache() {
  if (XS_CACHE !== undefined) return XS_CACHE;
  return _loadCacheJson("xs_teams_cache.json", j => !!(j && j.teams), v => { XS_CACHE = v; });
}
function xsTeamEntry(enName) {
  if (!XS_CACHE || !XS_CACHE.teams || !enName) return null;
  if (XS_CACHE.teams[enName]) return XS_CACHE.teams[enName];
  const n = normTN(enName);
  const key = Object.keys(XS_CACHE.teams).find(k => { const b = normTN(k); return !!b && !!n && (b === n || b.indexOf(n) >= 0 || n.indexOf(b) >= 0); });
  return key ? XS_CACHE.teams[key] : null;
}
async function xsComputePrediction(m) {
  const enH = jcEnName(m.home), enA = jcEnName(m.away);
  if (!enH || !enA) return null;
  await loadXsCache().catch(() => null);
  const eh = xsTeamEntry(enH), ea = xsTeamEntry(enA);
  if (!eh || !ea || !eh.id || !ea.id) return null;
  const byId = {};
  byId[eh.id] = eh.fixtures || [];
  byId[ea.id] = ea.fixtures || [];
  const fxOf = id => Promise.resolve(byId[id] || []);
  const p = await computePrediction(eh.id, ea.id, 0, m.home, m.away, jcKickoffMs(m), m.rq, m.league, fxOf);
  if (!p) return null;
  p.srcXs = Math.min((p.hf || []).length, (p.af || []).length);
  if (!p.srcXs) return null;
  return { p, hid: eh.id, aid: ea.id };
}
/* v93（F24d）：ESPN 阵容按队名校验归属——上游 summary 的 rosters 曾把别队球员挂到本场名下（如热刺 XI 里出现罗伯逊/托纳利）；只认队名与本场两队一致的一侧，未传入队名时退回 homeAway 标记 */
function espnLineupsFrom(j, enH, enA) {
  if (!j || !Array.isArray(j.rosters)) return null;
  const out = { home: null, away: null };
  j.rosters.forEach(r => {
    const ros = (r.roster || []).filter(x => x.starter);
    if (ros.length < 7) return;
    const tn = normTN(r.team && (r.team.displayName || r.team.name || ""));
    let side = null;
    if (enH || enA) {
      if (tn && enH && tn === normTN(enH)) side = "home";
      else if (tn && enA && tn === normTN(enA)) side = "away";
      else return; /* 队名对不上本场两队：上游串队数据，直接丢弃该侧 */
    } else {
      side = r.homeAway === "home" ? "home" : "away";
    }
    out[side] = { formation: r.formation || "", xi: ros.map(x => ({ name: (x.athlete && x.athlete.displayName) || "", pos: posGroupOf(x.position && x.position.abbreviation) })).filter(x => x.name) };
  });
  return out.home && out.away ? out : null;
}
function espnInjuriesFrom(j, enH, enA) {
  try {
    if (!j || !Array.isArray(j.injuries) || !j.injuries.length) return null;
    const out = { home: [], away: [] };
    let any = false;
    j.injuries.forEach(g => {
      const tn = normTN(g.team && (g.team.displayName || g.team.name || ""));
      const side = tn === normTN(enH) ? "home" : tn === normTN(enA) ? "away" : null;
      if (!side) return;
      (g.injuries || g.entries || []).forEach(en => {
        const ath = en.athlete || en.player || {};
        const nm = ath.displayName || ath.name || "";
        if (!nm) return;
        const reason = (en.details && (en.details.detail || en.details.type)) || en.status || "";
        out[side].push({ name: nm, kind: /suspend/i.test(reason) ? "停赛" : "伤病", reason });
        any = true;
      });
    });
    return any ? out : null;
  } catch (e) { return null; }
}
async function bsdLineupsFor(enH, enA) {
  if (!getBsdKey() || !enH || !enA) return null;
  try {
    const evs = await bsdFetch(`/api/v2/events/?team_name=${encodeURIComponent(enH)}&status=notstarted&date_from=${ymd(new Date())}&date_to=${ymd(new Date(Date.now() + 2 * 864e5))}&limit=30`);
    const ev = (evs || []).find(e => { const h = normTN(e.home_team), a = normTN(e.away_team); return (h === normTN(enH) && a === normTN(enA)) || (h === normTN(enA) && a === normTN(enH)); });
    if (!ev) return null;
    const lu = await bsdJson(`/api/v2/events/${ev.id}/lineups/`).catch(() => null);
    const L = lu && lu.lineups;
    if (!L || !L.home || !L.away) return null;
    const okSide = (side, en) => { const a = normTN(side && side.team_name), b = normTN(en); return !!(a && b && (a === b || a.indexOf(b) >= 0 || b.indexOf(a) >= 0)); };
    const flip = normTN(L.home.team_name) !== normTN(enH);
    const hS = flip ? L.away : L.home, aS = flip ? L.home : L.away;
    if (!okSide(hS, enH) || !okSide(aS, enA)) return null;
    const mapSide = s => ({ formation: s.formation || "", xi: (s.players || []).map(pl => ({ name: pl.short_name || pl.name || "", pos: posGroupOf(pl.position) })).filter(x => x.name) });
    const out = { home: mapSide(hS), away: mapSide(aS) };
    return out.home.xi.length >= 7 && out.away.xi.length >= 7 ? out : null;
  } catch (e) { return null; }
}
function buildMissList(injList, prevMap, xiNames) {
  const seen = new Set(), out = [];
  (injList || []).forEach(p => {
    const k = normPlayer(p.name);
    if (!k || seen.has(k)) return;
    seen.add(k);
    if (xiNames && xiNames.has(k)) return;
    const pv = prevMap && prevMap[k];
    out.push({ name: p.name, kind: p.kind || "伤病", reason: p.reason || "", pos: pv ? pv.pos : "M", posKnown: !!pv });
  });
  if (xiNames && prevMap) Object.keys(prevMap).forEach(k => {
    if (seen.has(k) || xiNames.has(k)) return;
    seen.add(k);
    out.push({ name: prevMap[k].name, kind: "首发缺席", reason: "上一场首发、本场未进首发", pos: prevMap[k].pos, posKnown: true });
  });
  return out;
}
function calcAvailAdj(missH, missA) {
  let fH = 1, fA = 1;
  missH.forEach(p => { if (p.pos === "F" || p.pos === "M") fH -= 0.025; else fA += 0.025; });
  missA.forEach(p => { if (p.pos === "F" || p.pos === "M") fA -= 0.025; else fH += 0.025; });
  const cl = v => Math.max(0.85, Math.min(1.15, v));
  return { fH: cl(fH), fA: cl(fA) };
}
async function loadAvailability(hid, aid, m) {
  const koMs = jcKickoffMs(m);
  const enH = jcEnName(m.home), enA = jcEnName(m.away);
  const av = { injKnown: false, lineups: null, sources: [], miss: { home: [], away: [] }, adj: { fH: 1, fA: 1 } };
  let injSide = null, luSide = null, prevH = null, prevA = null;
  if (getKey()) {
    const fid = await afFixtureFor(hid, aid, koMs);
    if (fid) {
      const [inj, lu] = await Promise.all([afInjuriesBySide(fid, hid, aid), afLineupsBySide(fid, hid, aid, koMs)]);
      if (inj) { injSide = inj; av.injKnown = true; av.sources.push("API-Football 伤停"); }
      if (lu) { luSide = lu; av.sources.push("API-Football 首发"); }
      [prevH, prevA] = await Promise.all([afPrevStarters(hid, fid), afPrevStarters(aid, fid)]);
    }
  }
  const sum = await espnSummaryFor(enH, enA, koMs);
  if (sum) {
    const ei = espnInjuriesFrom(sum, enH, enA);
    if (ei) {
      injSide = injSide || { home: [], away: [] };
      ["home", "away"].forEach(s => { const seen = new Set(injSide[s].map(p => normPlayer(p.name))); ei[s].forEach(p => { if (!seen.has(normPlayer(p.name))) injSide[s].push(p); }); });
      av.injKnown = true; av.sources.push("ESPN 伤停");
    }
    if (!luSide) { const el = espnLineupsFrom(sum, enH, enA); if (el) { luSide = el; av.sources.push("ESPN 首发"); } }
  }
  if (!luSide && getBsdKey() && koMs && koMs - Date.now() < 2 * 3600 * 1000 && koMs > Date.now() - 2 * 3600 * 1000) {
    const bl = await bsdLineupsFor(enH, enA);
    if (bl) { luSide = bl; av.sources.push("BSD 首发"); }
  }
  av.lineups = luSide;
  if (luSide) av.injKnown = true;
  const xiNames = side => luSide && luSide[side] ? new Set(luSide[side].xi.map(x => normPlayer(x.name))) : null;
  av.miss.home = buildMissList(injSide ? injSide.home : [], prevH, xiNames("home"));
  av.miss.away = buildMissList(injSide ? injSide.away : [], prevA, xiNames("away"));
  av.adj = calcAvailAdj(av.miss.home, av.miss.away);
  return av;
}
function availabilityHtml(av, hn, an) {
  if (!av) return "";
  const posCn = { G: "门将", D: "后卫", M: "中场", F: "前锋" };
  const missHtml = list => list.length
    ? `<div style="margin:3px 0">🚑 缺阵：${list.map(p => `${esc(p.name)}<span style="color:var(--mut)">（${posCn[p.pos] || "中场"}·${esc(p.kind)}${p.reason ? "：" + esc(p.reason) : ""}）</span>`).join("、")}</div>`
    : `<div style="margin:3px 0">🚑 缺阵：${av.injKnown ? "无伤停/缺席记录" : "暂无可用数据"}</div>`;
  const teamBlock = (side, nm) => {
    const lu = av.lineups && av.lineups[side];
    const luHtml = lu
      ? `<div style="margin:3px 0">📋 官方首发${lu.formation ? `（${esc(lu.formation)}）` : ""}：${lu.xi.map(x => esc(x.name)).join("、")}</div>`
      : `<div style="margin:3px 0">📋 官方首发尚未公布（通常开赛前约 1 小时公布）</div>`;
    return `<div style="margin-top:6px"><b>${esc(nm)}</b>${missHtml(av.miss[side])}${luHtml}</div>`;
  };
  return `<div style="margin-top:12px"><h3 style="font-size:14px;margin-bottom:4px">🩹 伤停与阵容${av.sources.length ? ` <span style="font-size:11px;color:var(--mut);font-weight:400">数据：${av.sources.join(" / ")}</span>` : ""}</h3>${teamBlock("home", hn)}${teamBlock("away", an)}</div>`;
}
/* ---------- 蒙特卡洛模拟 + 教练战术前置条件 + 球员射手份额（v50，原创实现） ----------
   方法吸收（均为 MIT 项目、仅借鉴思路、代码全部原创）：
   · CupCast（declerke/World-Cup-2026-Forecast）：在融合比分概率矩阵上做累积分布抽样，把解析矩阵升级为「模拟 N 次」呈现；
   · 0xNadr/wc2026：球员射手份额法——把球队进球 λ 按球员近场进球份额拆到人，得到每人至少进 1 球的概率。
   战术相克只调总进球标量：单项 ≤3%、合计封顶 ±5%，触发原因与数值在卡内明示；教练经验（年限/带队数）只展示、不改 λ，避免伪精度。 */
/* v106：N71 蒙特卡洛逐次重抽致重渲染漂移——抽样改用种子 RNG（mulberry32 + FNV-1a 种子），
   同一场同矩阵/同 λ 每次渲染同值；不传种子时仍走 Math.random（兼容旧调用） */
function mcSeedStr(s) { let h = 2166136261; const str = String(s || ""); for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mcRng(seed) { let a = (seed >>> 0) || 1; return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function mcSeedMat(mat) { try { return "mat|" + JSON.stringify((mat || []).map(r => r.map(v => Math.round(v * 1e4) / 1e4))); } catch (e) { return "mat|"; } }
function mcSeedMin(lh, la, shH, shA) { const f = v => (v == null || isNaN(v) ? "" : Number(v).toFixed(3)); return "min|" + f(lh) + "|" + f(la) + "|" + f(shH) + "|" + f(shA); }
function mcFromMatrix(mat, N, rng) {
  N = N || 10000;
  const cum = [];
  let acc = 0;
  for (let i = 0; i < mat.length; i++) for (let j = 0; j < mat[i].length; j++) { acc += mat[i][j]; cum.push([acc, i, j]); }
  if (!(acc > 0)) return null;
  const rnd = (typeof rng === "function") ? rng : Math.random;
  const cnt = { h: 0, d: 0, a: 0, o25: 0, btts: 0 };
  const sc = {};
  for (let s = 0; s < N; s++) {
    const r = rnd() * acc;
    let lo = 0, hi = cum.length - 1, cell = cum[hi];
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (cum[mid][0] < r) lo = mid + 1; else { cell = cum[mid]; hi = mid - 1; } }
    const i = cell[1], j = cell[2];
    if (i > j) cnt.h++; else if (i === j) cnt.d++; else cnt.a++;
    if (i + j > 2.5) cnt.o25++;
    if (i > 0 && j > 0) cnt.btts++;
    const k = i + ":" + j; sc[k] = (sc[k] || 0) + 1;
  }
  const top = Object.entries(sc).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([s2, c]) => [s2, c / N]);
  return { n: N, hw: cnt.h / N, dr: cnt.d / N, aw: cnt.a / N, o25: cnt.o25 / N, btts: cnt.btts / N, top };
}
/* 逐分钟泊松过程模拟：λ 按该队下半场进球占比拆到上下半场（缺数据默认下半场 55%），每分钟做一次进球判定；
   产出矩阵法给不出的字段：首个进球归属、75 分钟后改变赛果的进球（绝杀=平→胜负、绝平=负→平）概率。 */
function mcMinuteSim(lh, la, shH, shA, N, rng) {
  N = N || 6000;
  const rnd = (typeof rng === "function") ? rng : Math.random;
  const clampSh = v => v == null || isNaN(v) ? 0.55 : Math.min(0.75, Math.max(0.3, v));
  const seg = (l, sh) => {
    const p1 = 1 - Math.exp(-(l * (1 - clampSh(sh))) / 45), p2 = 1 - Math.exp(-(l * clampSh(sh)) / 45);
    const out = new Array(90);
    for (let m = 0; m < 90; m++) out[m] = m < 45 ? p1 : p2;
    return out;
  };
  const PH = seg(lh, shH), PA = seg(la, shA);
  let fgH = 0, fgA = 0, fgN = 0, late = 0, lateWin = 0, lateEq = 0;
  const sgn = x => x > 0 ? 1 : x < 0 ? -1 : 0;
  for (let s = 0; s < N; s++) {
    let h = 0, a = 0, fg = 0, hasLate = false, hasWin = false, hasEq = false;
    for (let m = 0; m < 90; m++) {
      const gh = rnd() < PH[m] ? 1 : 0;
      const ga = rnd() < PA[m] ? 1 : 0;
      if (!gh && !ga) continue;
      const stB = h - a;
      if (!fg) fg = gh && ga ? 3 : gh ? 1 : 2;
      h += gh; a += ga;
      if (m >= 75 && sgn(stB) !== sgn(h - a)) {
        hasLate = true;
        if (stB === 0) hasWin = true;
        else if (h - a === 0) hasEq = true;
      }
    }
    if (fg === 1) fgH++; else if (fg === 2) fgA++; else if (fg === 3) { fgH += 0.5; fgA += 0.5; } else fgN++;
    if (hasLate) late++;
    if (hasWin) lateWin++;
    if (hasEq) lateEq++;
  }
  return { n: N, first: { h: fgH / N, a: fgA / N, none: fgN / N }, late: late / N, lateWin: lateWin / N, lateEq: lateEq / N };
}
function mcHtml(mc, mm, hn, an) {
  if (!mc) return "";
  const pc = v => (v * 100).toFixed(1) + "%";
  let h = `<div style="margin-top:12px"><h3 style="font-size:14px;margin-bottom:4px">🎲 蒙特卡洛模拟 <span style="font-size:11px;color:var(--mut);font-weight:400">按融合比分矩阵抽样 ${mc.n} 次，胜平负 95% 抽样误差约 ±${(1.96 * Math.sqrt(0.25 / mc.n) * 100).toFixed(1)}%</span></h3>`;
  const mcCal = [mc.hw, mc.dr, mc.aw]; // 已从校准后的矩阵抽样，不能重复校准。
  h += `<div class="kv"><span>模拟胜/平/负（同一张校准矩阵的抽样结果）</span><b>${esc(hn)}胜 ${pc(mcCal[0])} · 平 ${pc(mcCal[1])} · ${esc(an)}胜 ${pc(mcCal[2])}</b></div>`;
  h += `<div class="kv"><span>模拟大 2.5 球 / 双方都进球</span><b>${pc(mc.o25)} / ${pc(mc.btts)}</b></div>`;
  h += `<h3 style="margin:10px 0 8px;font-size:14px">模拟比分分布 Top8</h3><div class="scores">${mc.top.map(([s, p]) => `<span>${s} <b>${pc(p)}</b></span>`).join("")}</div>`;
  if (mm) h += `<div class="kv" style="margin-top:8px"><span>首个进球（逐分钟模拟 ${mm.n} 次）</span><b>${esc(hn)} ${pc(mm.first.h)} · ${esc(an)} ${pc(mm.first.a)} · 无进球 ${pc(mm.first.none)}</b></div><div class="kv"><span>75 分钟后绝杀/绝平概率（同一场可同时出现）</span><b>${pc(mm.late)}（绝杀 ${pc(mm.lateWin)} · 绝平 ${pc(mm.lateEq)}）</b></div>`;
  return h + `</div>`;
}
/* 风格指标全部由近 10 场真实赛果算出；标签由阈值推出，禁止人工编造 */
function teamTactics(fixtures, teamId) {
  const done = (fixtures || []).filter(f => FINISHED.includes(f.fixture.status.short));
  let n = 0, tot = 0, btts = 0, cs = 0, gf = 0, ga = 0, hGf = 0, hN = 0, aGf = 0, aN = 0, htN = 0, g2 = 0, gAll = 0;
  done.forEach(f => {
    const isH = f.teams.home.id === teamId;
    const s = isH ? f.goals.home : f.goals.away, c = isH ? f.goals.away : f.goals.home;
    if (s == null || c == null) return;
    n++; tot += s + c; gf += s; ga += c;
    if (s > 0 && c > 0) btts++;
    if (c === 0) cs++;
    if (isH) { hGf += s; hN++; } else { aGf += s; aN++; }
    const ht = f.score && f.score.halftime;
    if (ht && ht.home != null && ht.away != null) { const hs = isH ? ht.home : ht.away; g2 += s - hs; gAll += s; htN++; }
  });
  if (n < 4) return null;
  const m = { n, avgTotal: tot / n, gfPg: gf / n, gaPg: ga / n, btts: btts / n, cs: cs / n,
    shShare: htN >= 4 && gAll >= 5 ? g2 / gAll : null,
    haDiff: hN >= 2 && aN >= 2 ? hGf / hN - aGf / aN : null };
  if (m.avgTotal >= 3.1 && m.btts >= 0.55) m.label = "对攻型（攻强守弱）";
  else if (m.cs >= 0.4 && m.avgTotal <= 2.4) m.label = "防守反击型";
  else if (m.gfPg >= 1.6 && m.gaPg <= 1.05) m.label = "攻守俱佳（压制型）";
  else if (m.gaPg <= 0.9 && m.avgTotal <= 2.6) m.label = "防守稳固型";
  else if (m.gfPg >= 1.65) m.label = "进攻主导型";
  else if (m.gfPg <= 1.0 && m.gaPg >= 1.5) m.label = "攻弱守弱（被动型）";
  else m.label = "攻守均衡型";
  return m;
}
/* 战术相克：只动总进球标量（同时乘两队 λ、保胜负比），单项 3%、合计封顶 ±5% */
function tacticsAdjOf(tH, tA, hn, an) {
  if (!tH || !tA) return null;
  let s = 1; const reasons = [];
  if (tH.avgTotal >= 3.0 && tA.avgTotal >= 3.0) { s += 0.03; reasons.push(`双方近场场均总进球 ${tH.avgTotal.toFixed(2)} / ${tA.avgTotal.toFixed(2)}（均 ≥3.0），高节奏对攻，总进球期望 +3%`); }
  const defs = [];
  if (tH.cs >= 0.5 && tH.avgTotal <= 2.2) defs.push(hn);
  if (tA.cs >= 0.5 && tA.avgTotal <= 2.2) defs.push(an);
  if (defs.length) { s -= 0.03; reasons.push(`${defs.join("、")} 极端防守（零封率 ≥50% 且场均总进球 ≤2.2），总进球期望 −3%`); }
  s = Math.max(0.95, Math.min(1.05, s));
  return { s, reasons };
}
async function afCoachInfo(teamId) {
  const ck = "coach" + teamId;
  const c = avCacheGet(ck, 24 * 3600 * 1000);
  if (c !== undefined) return c;
  let out = null;
  try {
    const res = await api(`/coachs?team=${teamId}`, 24 * 3600 * 1000);
    const pick = (res || []).find(x => (x.career || []).some(cr => cr.team && cr.team.id === teamId && !cr.end)) || (res || [])[0];
    if (pick && pick.name) {
      let yrs = 0; const now = Date.now();
      (pick.career || []).forEach(cr => { const st = cr.start ? new Date(cr.start).getTime() : 0; const en = cr.end ? new Date(cr.end).getTime() : now; if (st && en > st) yrs += (en - st) / (365.25 * 864e5); });
      out = { name: pick.name, years: Math.round(yrs * 10) / 10, teams: (pick.career || []).length };
    }
  } catch (e) {}
  return avCacheSet(ck, out);
}
/* 近 5 场首发阵型取众数 = 惯用阵型；顺带取 AF/BSD 阵容里的教练名作 /coachs 的兜底 */
async function recentFormation(teamId, fixtures) {
  const ck = "form" + teamId;
  const c = avCacheGet(ck, 24 * 3600 * 1000);
  if (c !== undefined) return c;
  const forms = []; let coach = "";
  const last5 = (fixtures || []).filter(f => FINISHED.includes(f.fixture.status.short)).slice(0, 5);
  /* v56：近 5 场阵容请求改并发（原为逐场串行等待），结果按场次顺序汇总，众数/教练取值口径不变 */
  const perFx = await Promise.all(last5.map(async f => {
    try {
      if (f.fixture.id > 0) {
        if (!getKey()) return null;
        const res = await api(`/fixtures/lineups?fixture=${f.fixture.id}`, 24 * 3600 * 1000);
        const t = (res || []).find(x => x.team && x.team.id === teamId);
        return t ? { formation: t.formation || "", coach: (t.coach && t.coach.name) || "" } : null;
      } else if (f.fixture.id < 0 && getBsdKey()) {
        const lu = await bsdJson(`/api/v2/events/${-f.fixture.id}/lineups/`).catch(() => null);
        const L = lu && lu.lineups;
        if (!L) return null;
        const tn = AF_TEAM_NAMES[teamId] || "";
        const side = [L.home, L.away].find(s => s && tn && normTN(s.team_name) === normTN(tn)) || (f.teams.home.id === teamId ? L.home : L.away);
        if (!side) return null;
        const ch = side.coach || null;
        return { formation: side.formation || "", coach: ch ? (typeof ch === "string" ? ch : ch.name || "") : "" };
      }
    } catch (e) {}
    return null;
  }));
  perFx.forEach(r => { if (!r) return; if (r.formation) forms.push(r.formation); if (!coach && r.coach) coach = r.coach; });
  let mode = "";
  if (forms.length) { const cnt = {}; forms.forEach(x => { cnt[x] = (cnt[x] || 0) + 1; }); mode = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0]; }
  return avCacheSet(ck, { formation: mode, coach, samples: forms.length });
}
async function loadCoachTac(hid, aid, hf, af, hn, an) {
  const [ciH, ciA, fmH, fmA] = await Promise.all([
    getKey() ? afCoachInfo(hid) : Promise.resolve(null),
    getKey() ? afCoachInfo(aid) : Promise.resolve(null),
    recentFormation(hid, hf),
    recentFormation(aid, af)
  ]);
  const tH = teamTactics(hf, hid), tA = teamTactics(af, aid);
  const mk = (ci, fm, t) => ({ name: (ci && ci.name) || (fm && fm.coach) || "", years: ci ? ci.years : null, teams: ci ? ci.teams : null, formation: fm ? fm.formation : "", metrics: t });
  return { home: mk(ciH, fmH, tH), away: mk(ciA, fmA, tA), adj: tacticsAdjOf(tH, tA, hn, an) };
}
function coachTacHtml(ct, hn, an) {
  if (!ct) return "";
  const blk = (t, nm) => {
    const rows = [];
    if (t.name) rows.push(`<div style="margin:3px 0">👔 教练：${esc(t.name)}${t.years != null ? `<span style="color:var(--mut)">（执教经验 ${t.years} 年 · 带过 ${t.teams} 支球队，仅作背景展示）</span>` : ""}</div>`);
    if (t.formation) rows.push(`<div style="margin:3px 0">🧩 惯用阵型：${esc(t.formation)}<span style="color:var(--mut)">（近 5 场首发众数）</span></div>`);
    const mm = t.metrics;
    if (mm) rows.push(`<div style="margin:3px 0">🎯 风格：<b>${esc(mm.label)}</b><span style="color:var(--mut)">（近 ${mm.n} 场：场均总进球 ${mm.avgTotal.toFixed(2)} · 双方进球率 ${(mm.btts * 100).toFixed(0)}% · 零封率 ${(mm.cs * 100).toFixed(0)}%${mm.shShare != null ? ` · 下半场进球占比 ${(mm.shShare * 100).toFixed(0)}%` : ""}${mm.haDiff != null ? ` · 主客场进球差 ${mm.haDiff >= 0 ? "+" : ""}${mm.haDiff.toFixed(2)}` : ""}）</span></div>`);
    return rows.length ? `<div style="margin-top:6px"><b>${esc(nm)}</b>${rows.join("")}</div>` : "";
  };
  const h = blk(ct.home, hn), a = blk(ct.away, an);
  if (!h && !a) return "";
  return `<div style="margin-top:12px"><h3 style="font-size:14px;margin-bottom:4px">🧠 教练与战术</h3>${h}${a}</div>`;
}
/* 球员射手份额：近 10 场进球事件按球员汇总，球队 λ 按份额拆到人；拿不到事件数据整块隐藏，绝不编造 */
async function teamScorerShare(teamId, fixtures) {
  const ck = "scorer" + teamId;
  const c = avCacheGet(ck, 6 * 3600 * 1000);
  if (c !== undefined) return c;
  const done = (fixtures || []).filter(f => FINISHED.includes(f.fixture.status.short)).slice(0, 10);
  const goals = {}; let total = 0, got = false;
  if (getBsdKey()) {
    /* v56：逐场 incidents 请求改并发，汇总口径不变 */
    const incLists = await Promise.all(done.map(async f => {
      if (!(f.fixture.id < 0)) return null;
      try {
        const inc = await bsdJson(`/api/v2/events/${-f.fixture.id}/incidents/`).catch(() => null);
        const list = inc && Array.isArray(inc.incidents) ? inc.incidents : null;
        return list ? { list, isH: f.teams.home.id === teamId } : null;
      } catch (e) { return null; }
    }));
    incLists.forEach(r => {
      if (!r) return;
      got = true;
      r.list.filter(x => x.type === "goal").forEach(x => { if (!!x.is_home === r.isH && x.player) { goals[x.player] = (goals[x.player] || 0) + 1; total++; } });
    });
  }
  if (!got && getKey()) {
    /* v56：逐场 events 请求改并发，汇总口径不变 */
    const evLists = await Promise.all(done.slice(0, 8).map(async f => {
      if (!(f.fixture.id > 0)) return null;
      try { return await api(`/fixtures/events?fixture=${f.fixture.id}`, 24 * 3600 * 1000); } catch (e) { return null; }
    }));
    evLists.forEach(res => {
      (res || []).forEach(e => {
        if (e.type === "Goal" && e.detail !== "Own Goal" && e.team && e.team.id === teamId && e.player && e.player.name) { goals[e.player.name] = (goals[e.player.name] || 0) + 1; total++; got = true; }
      });
    });
  }
  const out = got && total > 0 ? { total, list: Object.entries(goals).map(([name, g]) => ({ name, goals: g, share: g / total })).sort((a, b) => b.goals - a.goals) } : null;
  return avCacheSet(ck, out);
}
function scorerHtml(scH, scA, lh, la, hn, an) {
  if (!scH && !scA) return "";
  const blk = (sc, lam, nm) => {
    if (!sc) return "";
    const rows = sc.list.slice(0, 3).map(p => { const pr = 1 - Math.exp(-lam * p.share); return `<div style="margin:3px 0">⚽ ${esc(p.name)}<span style="color:var(--mut)">（近 10 场 ${p.goals} 球 · 占全队 ${(p.share * 100).toFixed(0)}% · 本场至少进 1 球 ${(pr * 100).toFixed(1)}%）</span></div>`; }).join("");
    return `<div style="margin-top:6px"><b>${esc(nm)}</b>${rows}</div>`;
  };
  return `<div style="margin-top:12px"><h3 style="font-size:14px;margin-bottom:4px">🎯 最可能进球球员 <span style="font-size:11px;color:var(--mut);font-weight:400">射手份额法</span></h3>${blk(scH, lh, hn)}${blk(scA, la, an)}</div>`;
}
/* 竞彩预测展开状态：再点已展开的同一场 → 收起；jcpGen 用来作废进行中的计算，防止收起后结果又写回来 */
let jcpOpen = -1, jcpGen = 0;
/* ---------- v51：预测快照存档 + 赛后评分 + 模型自学习 + 近30天复盘（原创实现） ----------
   机制：每次竞彩预测出结果时把完整快照存入 localStorage fp3_pred_archive（同场覆盖、保留已评分状态）；
   仓库 predictions_log.json 是系统预测日志（网站启动时 fetch 合并，本机快照优先）。
   赛果由 matches.json results[] 提供（仅保留近 3 个销售日）——页面加载即自动评分并永久 scored，
   保证赛果滚出窗口前已完成评分与学习。评分按在线学习规则更新两队偏置：
   attBias/defBias 初值 1，实际进/失球与 λ 之比为 r，学习率 lr——胜平负预测对 lr=0.10（巩固）、
   错 lr=0.30（重点修正），bias ← clamp(bias·(1+lr·(r−1)), 0.85, 1.18)，scored 标记防重复计入。
   下一次该队比赛：λ_att ×= attBias、对方 λ ×= 本队 defBias，学习总修正封顶 ±12%，
   修正后的 λ 同时进入比分矩阵与蒙特卡洛模拟（没预测对的结果直接喂给下一次模拟）。 */
const PRED_ARCH_KEY = "fp3_pred_archive", LEARN_KEY = "fp3_learn";
const LEARN_BIAS_RG = [0.85, 1.18], LEARN_FACTOR_RG = [0.88, 1.12];
const clampTo = (v, rg) => Math.min(rg[1], Math.max(rg[0], v));
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
const pctSigned = v => (v >= 0 ? "+" : "") + v.toFixed(1) + "%";
const snapKeyOf = s => `${s.salesDate}|${s.code}`;
const pickLetterOf = probs => ["H", "D", "A"][probs.indexOf(Math.max(...probs))];
function archLoad() { try { const a = JSON.parse(localStorage.getItem(PRED_ARCH_KEY) || "{}"); return a && typeof a === "object" ? a : {}; } catch (e) { return {}; } }
function archStore(a) { try { localStorage.setItem(PRED_ARCH_KEY, JSON.stringify(a)); } catch (e) {} }
function learnLoad() { try { const l = JSON.parse(localStorage.getItem(LEARN_KEY) || "null"); if (l && l.teams && l.stats) return l; } catch (e) {} return { teams: {}, stats: { n: 0, wdl: 0, rq: 0, rqN: 0, ou: 0, score: 0 } }; }
function learnStore(l) { try { localStorage.setItem(LEARN_KEY, JSON.stringify(l)); } catch (e) {} }
/* 纯函数：单队偏置更新。lamAtt=本队进攻 λ，lamOpp=对方进攻 λ（即本队防守面对的 λ）；λ 缺失则不更新 */
function learnUpdateTeam(st, gf, ga, lamAtt, lamOpp, correct) {
  st = st && typeof st === "object" ? st : { attBias: 1, defBias: 1, n: 0, lastUpdate: null };
  if (lamAtt == null || lamOpp == null || isNaN(lamAtt) || isNaN(lamOpp)) return { st, updated: false };
  const lr = correct ? 0.10 : 0.30;
  const rA = gf / Math.max(lamAtt, 0.3), rD = ga / Math.max(lamOpp, 0.3);
  const before = { attBias: st.attBias, defBias: st.defBias };
  st.attBias = clampTo(st.attBias * (1 + lr * (rA - 1)), LEARN_BIAS_RG);
  st.defBias = clampTo(st.defBias * (1 + lr * (rD - 1)), LEARN_BIAS_RG);
  st.n = (st.n || 0) + 1;
  st.lastUpdate = new Date().toISOString().slice(0, 10);
  return { st, updated: true, before, lr };
}
/* v101：归一化读取一条存档的让球信息，兼容三种格式——
   ① 服务器竞彩日志/本机旧快照：rqPick 对象 {v, pick, probs}；
   ② 本机新快照与全量积累条目：扁平字段 rq / rqPH / rqPD / rqPA / rqPick（字母）；
   ③ 残缺旧条目：只有 v 与 pick、没有三项概率 → probs 为 null，展示层只显示首选不编造概率 */
function snapRqInfo(s) {
  if (!s) return null;
  let v = null, probs = null, pick = null, model = false;
  if (s.rq != null && !isNaN(Number(s.rq))) { v = Number(s.rq); model = !!s.rqModel; }
  if (s.rqPH != null && s.rqPD != null && s.rqPA != null) probs = [Number(s.rqPH), Number(s.rqPD), Number(s.rqPA)];
  if (typeof s.rqPick === "string" && s.rqPick) pick = s.rqPick;
  if (s.rqPick && typeof s.rqPick === "object") {
    if (v == null && s.rqPick.v != null && !isNaN(Number(s.rqPick.v))) v = Number(s.rqPick.v);
    if (!probs && Array.isArray(s.rqPick.probs) && s.rqPick.probs.length >= 3) probs = s.rqPick.probs.map(Number);
    if (!pick && s.rqPick.pick) pick = s.rqPick.pick;
  }
  if (v == null && !pick && !probs) return null;
  if (!pick && probs) pick = pickLetterOf(probs);
  return { v, probs, pick, model };
}
/* 纯函数：用实际比分给一条快照判定各玩法命中 */
function scoreSnapshotCalc(snap, scoreStr) {
  const parts = String(scoreStr || "").split(":");
  const hg = Number(parts[0]), ag = Number(parts[1]);
  if (isNaN(hg) || isNaN(ag) || !Array.isArray(snap.probs) || snap.probs.length < 3) return null;
  const outcome = hg > ag ? "H" : hg < ag ? "A" : "D";
  const hits = { wdl: pickLetterOf(snap.probs) === outcome };
  const rqi = snapRqInfo(snap);
  if (rqi && rqi.v != null && rqi.pick) { const d = hg + rqi.v - ag; hits.rq = rqi.pick === (d > 0 ? "H" : d < 0 ? "A" : "D"); }
  if (snap.ou25 != null) hits.ou = (snap.ou25 >= 50) === (hg + ag >= 3);
  if (snap.btts != null) hits.btts = (snap.btts >= 50) === (hg > 0 && ag > 0);
  if (Array.isArray(snap.topScores) && snap.topScores.length) {
    hits.score = snap.topScores.slice(0, 3).includes(`${hg}:${ag}`);
    hits.scoreTop1 = snap.topScores[0] === `${hg}:${ag}`;
  }
  return { hg, ag, outcome, hits };
}
function scoreDualAgainstResults(results) {
  const dual = dualPredLoad();
  const byKey = {};
  (results || []).forEach(r => { if (r && r.salesDate && r.code && r.score) byKey[`${r.salesDate}|${r.code}`] = r; });
  let changed = false;
  Object.keys(dual).forEach(k => {
    const rec = dual[k], r = byKey[k];
    if (!rec || !r || !r.score) return;
    const parts = String(r.score).split(":");
    const hg = Number(parts[0]), ag = Number(parts[1]);
    if (isNaN(hg) || isNaN(ag)) return;
    const actPick = hg > ag ? "主胜" : hg < ag ? "客胜" : "平局";
    const actScore = `${hg}:${ag}`;
    const evalStage = st => !st ? null : {
      wdl: st.pick === actPick,
      ou: st.o25 != null ? (st.o25 >= 50) === (hg + ag >= 3) : null,
      score: Array.isArray(st.top) ? st.top.includes(actScore) : null
    };
    if (rec.t1 && !rec.t1Hit) { rec.t1Hit = evalStage(rec.t1); rec.actualScore = actScore; rec.actualPick = actPick; changed = true; }
    if (rec.t2 && !rec.t2Hit) { rec.t2Hit = evalStage(rec.t2); rec.actualScore = actScore; rec.actualPick = actPick; changed = true; }
  });
  if (changed) dualPredSave(dual);
}
/* 把 results[] 里已有赛果的未评分快照全部评分 + 学习（scored 把关，重复调用不重复计入） */
function scorePending(results) {
  try { scoreDualAgainstResults(results); } catch (e) {}
  const arch = archLoad(), learn = learnLoad();
  const pairK = (h, a) => {
    const clean = s => deacc(String(s || "")).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
    const nh = clean(h), na = clean(a);
    return (nh && na) ? (nh + "|" + na) : "";
  };
  const byKey = {}, byPair = {};
  (results || []).forEach(r => {
    if (r && r.salesDate && r.code) byKey[`${r.salesDate}|${r.code}`] = r;
    if (r && r.home && r.away && r.score) {
      const pk = pairK(r.home, r.away);
      if (pk) byPair[pk] = r;
    }
  });
  // 自愈：清理未开赛或尚未完赛却被历史误标为已完赛的快照（如 future 12-13/12-14/12-15 误判 2:0）
  const nowMs = Date.now();
  const snapKoMs = sn => {
    if (!sn) return 0;
    const km = String(sn.kickoff || "").match(/(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})/);
    const yr = Number(String(sn.salesDate || "").slice(0, 4)) || new Date().getFullYear();
    if (km) return Date.UTC(yr, +km[1] - 1, +km[2], +km[3] - 8, +km[4]);
    if (sn.salesDate) return new Date(sn.salesDate + "T12:00:00+08:00").getTime();
    return 0;
  };
  let changed = false, healed = false;
  Object.values(arch).forEach(snap => {
    if (!snap) return;
    const ko = snapKoMs(snap);
    if (snap.scored && snap.src !== "syslog" && ko && nowMs < ko + 95 * 60 * 1000) {
      snap.scored = false; delete snap.actualScore; delete snap.hits; delete snap.learnDelta; delete snap.scoredAt;
      changed = true; healed = true;
      return;
    }
    if (snap.scored) return;
    if (ko && nowMs < ko + 95 * 60 * 1000) return;
    const pk = pairK(snap.home, snap.away);
    const res = byKey[snapKeyOf(snap)] || (pk ? byPair[pk] : null);
    if (!res) return;
    const sc = scoreSnapshotCalc(snap, res.score);
    if (!sc) return;
    snap.actualScore = `${sc.hg}:${sc.ag}`;
    snap.hits = sc.hits;
    snap.scored = true;
    snap.scoredAt = Date.now();
    const delta = {};
    [["home", snap.home, sc.hg, sc.ag, snap.lamH, snap.lamA], ["away", snap.away, sc.ag, sc.hg, snap.lamA, snap.lamH]].forEach(([side, name, gf, ga, lamAtt, lamOpp]) => {
      const cur = learn.teams[name] || { attBias: 1, defBias: 1, n: 0, lastUpdate: null };
      const out = learnUpdateTeam(cur, gf, ga, lamAtt, lamOpp, sc.hits.wdl);
      learn.teams[name] = out.st;
      delta[side] = { name, updated: out.updated, before: out.before || { attBias: cur.attBias, defBias: cur.defBias }, after: { attBias: out.st.attBias, defBias: out.st.defBias }, n: out.st.n || 0 };
    });
    snap.learnDelta = delta;
    const st = learn.stats;
    st.n++;
    if (sc.hits.wdl) st.wdl++;
    if (sc.hits.rq != null) { st.rqN++; if (sc.hits.rq) st.rq++; }
    if (sc.hits.ou) st.ou++;
    if (sc.hits.score) st.score++;
    changed = true;
  });
  if (healed) {
    const st = { n: 0, wdl: 0, rq: 0, rqN: 0, ou: 0, score: 0 };
    Object.values(arch).forEach(sn => {
      if (!sn || !sn.scored || !sn.hits) return;
      st.n++;
      if (sn.hits.wdl) st.wdl++;
      if (sn.hits.rq != null) { st.rqN++; if (sn.hits.rq) st.rq++; }
      if (sn.hits.ou) st.ou++;
      if (sn.hits.score) st.score++;
    });
    learn.stats = st;
  }
  if (changed) { archStore(arch); learnStore(learn); }
  return changed;
}
function mergeLogEntries(entries) {
  const arch = archLoad(); let changed = false;
  (entries || []).forEach(e => { if (!e || !e.salesDate || !e.code) return; const k = snapKeyOf(e);
    /* v207：服务器已评分/已作废覆盖本地未评分（旧逻辑本地先存未评分版会永久挡住服务器评分） */
    if (!arch[k] || ((e.scored || e.void) && !arch[k].scored)) { arch[k] = Object.assign({}, e, { src: "syslog" }); changed = true; } });
  if (changed) archStore(arch);
  return changed;
}
function pruneArchive() {
  const arch = archLoad();
  const cut = Date.now() - 30 * 24 * 3600 * 1000;
  let changed = false;
  Object.keys(arch).forEach(k => { const s = arch[k]; const t = s && s.salesDate ? new Date(s.salesDate + "T23:59:59+08:00").getTime() : 0; if (!t || t < cut) { delete arch[k]; changed = true; } });
  if (changed) archStore(arch);
}
async function reviewRefresh() {
  /* v62：复盘日志改走同源直取；v181：同步加载 model_params.json 与 live_now/leisu_ds 赛果补全竞足+北单评分 */
  await loadModelParams().catch(() => {});
  /* v203：预测日志瘦身加载——走静态 CDN 通道 + 5 分钟缓存桶，不再每次 no-store 全量拉取；
     只合并近 45 天条目（本地存档本就只保留 30 天），旧条目仍完整保留在仓库文件中供模型学习读取 */
  try { const r = await fetchStatic("predictions_log.json", "predictions_log.json?t=" + Math.floor(Date.now() / 300000)); if (r && r.ok) { const j = await r.json(); const cut = Date.now() - 45 * 24 * 3600 * 1000; mergeLogEntries((j.entries || []).filter(e => !e.salesDate || new Date(e.salesDate + "T23:59:59+08:00").getTime() >= cut)); } } catch (e) {}
  try {
    const extraRes = [];
    for (const fn of ["live_now.json"]) /* v203：leisu_ds_cache 已清空停用，不再拉取 */ {
      try {
        const rr = await fetchDyn(fn + "?t=" + Math.floor(Date.now() / 60000));
        if (rr && rr.ok) {
          const jj = await rr.json();
          (jj.matches || []).forEach(cm => {
            if (cm && cm.status === "finished" && cm.hs != null && cm.as != null) {
              extraRes.push({ home: cm.home, away: cm.away, score: `${cm.hs}:${cm.as}` });
            }
          });
        }
      } catch (e2) {}
    }
    const j = await loadScheduleSnapshot();
    scorePending((j.results || []).concat((j.beidan || []).filter(b => b && b.score)));
    if (extraRes.length) {
      const arch = archLoad(), learn = learnLoad();
      const byPair = {};
      extraRes.forEach(x => { if (x.home && x.away) byPair[tcn(x.home) + "|" + tcn(x.away)] = x.score; });
      let chg = false;
      Object.values(arch).forEach(snap => {
        if (!snap || snap.scored) return;
        const scS = byPair[snap.home + "|" + snap.away];
        if (!scS) return;
        const sc = scoreSnapshotCalc(snap, scS);
        if (!sc) return;
        snap.actualScore = `${sc.hg}:${sc.ag}`; snap.hits = sc.hits; snap.scored = true; snap.scoredAt = Date.now();
        chg = true;
      });
      if (chg) { archStore(arch); learnStore(learn); }
    }
  } catch (e) {}
  pruneArchive();
}
/* 学习修正：优先合并服务器 model_params.json 累积偏置与本地学习偏置，返回 {fH, fA, lines} 并就地修正 p.lh/p.la */
function applyLearningToP(p, homeName, awayName) {
  const learn = learnLoad();
  const srvBias = (MODEL_PARAMS && MODEL_PARAMS.teamBias) || {};
  const th = learn.teams[homeName] || srvBias[homeName] || null;
  const ta = learn.teams[awayName] || srvBias[awayName] || null;
  const fH = clampTo((th ? th.attBias : 1) * (ta ? ta.defBias : 1), LEARN_FACTOR_RG);
  const fA = clampTo((ta ? ta.attBias : 1) * (th ? th.defBias : 1), LEARN_FACTOR_RG);
  if (Math.abs(fH - 1) < 0.001 && Math.abs(fA - 1) < 0.001) return null;
  p.lh = Math.min(4.2, Math.max(0.15, p.lh * fH));
  p.la = Math.min(4.2, Math.max(0.15, p.la * fA));
  const teamLine = (name, self, oppDef, f) => {
    const parts = [];
    if (self && Math.abs(self.attBias - 1) >= 0.005) parts.push(`近 ${self.n} 场实际进球${self.attBias > 1 ? "高于" : "低于"}预测，进攻修正 ${pctSigned((self.attBias - 1) * 100)}`);
    if (oppDef && Math.abs(oppDef.defBias - 1) >= 0.005) parts.push(`对手近 ${oppDef.n} 场实际失球${oppDef.defBias > 1 ? "高于" : "低于"}预测，防守修正 ${pctSigned((oppDef.defBias - 1) * 100)}`);
    return `${name} 进攻 ×${f.toFixed(3)}${parts.length ? "（" + parts.join("；") + "）" : ""}`;
  };
  return { fH, fA, lines: [teamLine(homeName, th, ta, fH), teamLine(awayName, ta, th, fA)] };
}
/* predictJC 出结果后落盘完整快照；同场重算覆盖，但保留已评分状态与赛后信息 */
const DUAL_KEY = "fp3_dual_pred_v1";
function dualPredLoad() { try { return JSON.parse(localStorage.getItem(DUAL_KEY) || "{}") || {}; } catch (e) { return {}; } }
function dualPredSave(obj) { try { localStorage.setItem(DUAL_KEY, JSON.stringify(obj)); } catch (e) {} }
function dualMatchKey(m) { return `${m._sd || (typeof jcData !== "undefined" && jcData && jcData.salesDate) || ""}|${m.code}`; }
function dualStageUpdate(m, p, av, forceT2) {
  const store = dualPredLoad(), k = dualMatchKey(m);
  const rec = store[k] || {};
  const io = typeof lookupIntlOdds === "function" ? lookupIntlOdds((typeof jcEnName === "function" && jcEnName(m.home)) || m.home, (typeof jcEnName === "function" && jcEnName(m.away)) || m.away) : null;
  const r1v = v => Math.round(v * 1000) / 10;
  // 计算融合后最终胜平负（含外围初盘/赛前1h动量）
  let final3 = [p.r.hw, p.r.dr, p.r.aw];
  const mkt = Array.isArray(m.spf) && m.spf.length >= 3 ? devigOdds(m.spf) : null;
  if (mkt) {
    let mktT = mkt.probs.slice(), wS = 0.65;
    if (io && Array.isArray(io.odds) && io.odds.length >= 3) {
      const oI = Array.isArray(io.initOdds) && io.initOdds.length >= 3 ? io.initOdds : io.odds;
      const oN = Array.isArray(io.pre1hOdds) && io.pre1hOdds.length >= 3 ? io.pre1hOdds : io.odds;
      const dI = devigOdds(oI), dN = devigOdds(oN);
      if (dI && dN) {
        const st = [dN.probs[0] - dI.probs[0], dN.probs[1] - dI.probs[1], dN.probs[2] - dI.probs[2]];
        if (Math.max(Math.abs(st[0]), Math.abs(st[1]), Math.abs(st[2])) >= 0.025) wS = 0.58;
        const bm = [0, 1, 2].map(ix => Math.max(0.02, mkt.probs[ix] * 0.45 + dN.probs[ix] * 0.55 + st[ix] * 0.35));
        const bms = bm.reduce((a, b) => a + b, 0) || 1;
        mktT = bm.map(x => x / bms);
      }
    }
    final3 = bayesBlend(final3, mktT, wS);
  }
  const snapObj = (tag) => ({
    tag,
    ts: Date.now(),
    probs: final3.map(r1v),
    pick: ["主胜", "平局", "客胜"][final3.indexOf(Math.max(...final3))],
    o25: r1v(p.r.o25),
    btts: r1v(p.r.btts),
    top: (p.r.top || []).slice(0, 2).map(x => x[0]),
    hasLineup: !!av,
    odds: (io && (io.pre1hOdds || io.odds)) || m.spf || null
  });
  if (!rec.t1) rec.t1 = snapObj("T1 盘前基准");
  const koMs = typeof jcKickoffMs === "function" ? jcKickoffMs(m) : 0;
  const minsToKo = koMs ? (koMs - Date.now()) / 60000 : 999;
  if (forceT2 || (minsToKo <= 75 && minsToKo >= -15)) {
    rec.t2 = snapObj("T2 赛前1h+阵容");
  }
  store[k] = rec;
  dualPredSave(store);
  return rec;
}
function dualStageCardHtml(m, idx, rec) {
  if (!rec || !rec.t1) return "";
  const t1 = rec.t1, t2 = rec.t2 || null;
  const fmtT = ts => new Date(ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Shanghai" });
  const koMs = typeof jcKickoffMs === "function" ? jcKickoffMs(m) : 0;
  const minsToKo = koMs ? Math.round((koMs - Date.now()) / 60000) : null;
  let summary = "";
  if (t2) {
    const same = t1.pick === t2.pick;
    const pIdx = ["主胜", "平局", "客胜"].indexOf(t2.pick);
    const dlt = pIdx >= 0 ? (t2.probs[pIdx] - t1.probs[pIdx]).toFixed(1) : "0.0";
    summary = same
      ? `<div style="margin-top:8px;padding:7px 10px;border-radius:8px;background:var(--grn-bg);color:var(--grn);font-size:12px">✅ <b>交叉核对一致：</b>T1 与 T2 均首选 <b>${esc(t2.pick)}</b>（概率 ${t1.probs[pIdx]}% → ${t2.probs[pIdx]}%，${Number(dlt) >= 0 ? "+" : ""}${dlt}%），方向较稳。</div>`
      : `<div style="margin-top:8px;padding:7px 10px;border-radius:8px;background:var(--amb-bg);color:var(--amb);font-size:12px">⚠️ <b>交叉核对分歧：</b>T1 首选 <b>${esc(t1.pick)}</b>，T2 赛前修正为 <b>${esc(t2.pick)}</b>（受盘口升降/阵容影响），建议谨慎防冷。</div>`;
  } else {
    const tip = minsToKo != null && minsToKo > 75 ? `距开赛约 ${(minsToKo / 60).toFixed(1)} 小时（赛前 1 小时自动触发 T2）` : "等待进入赛前 1 小时窗口";
    summary = `<div style="margin-top:8px;font-size:11.5px;color:var(--mut)">⏳ ${tip}，当前已锁定 T1 盘前基准作对照组。</div>`;
  }
  return `<div style="margin-top:12px;padding:10px;border-radius:12px;background:var(--panel2);border:1px solid var(--line)">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px">
      <b style="font-size:13px">🔬 双阶段模拟对照与交叉核对</b>
      <span style="display:flex;gap:6px">
        <button type="button" class="btn ghost sm" onclick="event.stopPropagation();resetDualT1(${idx})">重设T1基准</button>
        <button type="button" class="btn sm" onclick="event.stopPropagation();triggerDualT2(${idx})">⚡ 执行T2(赛前1h+阵容)</button>
      </span>
    </div>
    <div class="tblwrap"><table class="edgetbl">
      <tr><th style="text-align:left">阶段</th><th>时间</th><th>胜 / 平 / 负</th><th>首选</th><th>大2.5</th><th>Top比分</th></tr>
      <tr><td style="text-align:left"><b>T1 盘前基准（锁定时刻快照）</b></td><td>${fmtT(t1.ts)}</td><td>${t1.probs.join("% / ")}%</td><td><b>${esc(t1.pick)}</b></td><td>${t1.o25}%</td><td>${(t1.top || []).join("、")}</td></tr>
      ${t2 ? `<tr><td style="text-align:left"><b>T2 赛前1h${t2.hasLineup ? "+阵容" : ""}</b></td><td>${fmtT(t2.ts)}</td><td>${t2.probs.join("% / ")}%</td><td><b>${esc(t2.pick)}</b></td><td>${t2.o25}%</td><td>${(t2.top || []).join("、")}</td></tr>` : `<tr><td style="text-align:left;color:var(--mut)">T2 赛前1h</td><td colspan="5" style="color:var(--mut)">待开赛前 1 小时触发或点击上方「执行T2」</td></tr>`}
    </table></div>${summary}
  </div>`;
}
function resetDualT1(idx) {
  const m = ((jcAll && jcAll.length ? jcAll : null) || jcData._all || jcData.matches)[idx];
  if (!m) return;
  const store = dualPredLoad(); delete store[dualMatchKey(m)]; dualPredSave(store);
  jcpOpen = -1; predictJC(idx, true);
}
function triggerDualT2(idx) {
  const m = ((jcAll && jcAll.length ? jcAll : null) || jcData._all || jcData.matches)[idx];
  if (!m) return;
  const p = JC_PRED_CACHE[jcPredKey(m)];
  if (p) {
    const rec = dualStageUpdate(m, p, p._av || null, true);
    const el = document.getElementById("jcpDual");
    if (el) el.innerHTML = dualStageCardHtml(m, idx, rec);
  } else {
    window._forceT2Idx = idx;
    jcpOpen = -1; predictJC(idx, true);
  }
}
function savePredSnapshot(m, p) {
  const arch = archLoad();
  const sd = m._sd || jcData.salesDate;
  const key = `${sd}|${m.code}`;
  const old = arch[key];
  const snap = {
    salesDate: sd, code: m.code, league: m.league, home: m.home, away: m.away, kickoff: m.kickoff, hr: m.hr || null, ar: m.ar || null, hrLg: m.hrLg || null, arLg: m.arLg || null,
    probs: [p.r.hw, p.r.dr, p.r.aw].map(x => r1(x * 100)),
    /* v101：让球改存扁平字段，与服务器存档（gen_live_predictions 口径）对齐：rq / rqPH / rqPD / rqPA / rqPick（首选字母）；
       旧版 rqPick 对象格式的历史条目由 snapRqInfo 兼容读取，评分口径不变 */
    rq: p.r.rq ? Number(p.r.rq.v) : null,
    rqPH: p.r.rq ? r1(p.r.rq.hw * 100) : null,
    rqPD: p.r.rq ? r1(p.r.rq.dr * 100) : null,
    rqPA: p.r.rq ? r1(p.r.rq.aw * 100) : null,
    rqPick: p.r.rq ? pickLetterOf([p.r.rq.hw, p.r.rq.dr, p.r.rq.aw]) : null,
    topScores: (p.r.top || []).slice(0, 4).map(t => t[0]),
    ou25: r1(p.r.o25 * 100), btts: r1(p.r.btts * 100),
    lamH: r2(p.lh), lamA: r2(p.la),
    modelVer: (typeof APP_VER !== "undefined" ? APP_VER : "v51"),
    ts: Date.now(), scored: old ? !!old.scored : false, src: "page"
  };
  if (old && old.scored) { snap.actualScore = old.actualScore; snap.hits = old.hits; snap.learnDelta = old.learnDelta; snap.scoredAt = old.scoredAt; }
  arch[key] = snap;
  archStore(arch);
}
/* ---------- 复盘视图 ---------- */
let reviewOpen = false, reviewDate = null, reviewGroup = "jc";
function setReviewGroup(g) { reviewGroup = g; reviewDate = null; renderReview(); }
/* v59：预测板块分段页签「今日预测 / 往期复盘」——往期复盘即原近30天复盘视图，统一以页签为正式入口（toggleReview 保留为兼容别名） */
function setPredTab(t) {
  const past = t === "past";
  reviewOpen = past;
  try { localStorage.setItem("fp3_pred_tab", past ? "past" : "today"); } catch (e) {}
  const tw = $("predTodayWrap");
  if (tw) tw.style.display = past ? "none" : "";
  const sT = $("segToday"), sP = $("segPast");
  if (sT) sT.classList.toggle("on", !past);
  if (sP) sP.classList.toggle("on", past);
  sT?.setAttribute("aria-pressed", String(!past));
  sP?.setAttribute("aria-pressed", String(past));
  const box = $("reviewBox");
  if (!box) return;
  box.style.display = past ? "" : "none";
  if (past) { box.innerHTML = '<div class="spin">加载复盘…</div>'; reviewRefresh().then(() => renderReview()).catch(() => renderReview()); }
}
function toggleReview() { setPredTab(reviewOpen ? "today" : "past"); }
function setReviewDate(d) { reviewDate = d; renderReview(); }
function learnSummaryHtml(learn) {
  const s = (learn && learn.stats) || { n: 0, wdl: 0, rq: 0, rqN: 0, ou: 0, score: 0 };
  if (!s.n) {
    const ms = MODEL_PARAMS && MODEL_PARAMS.stats;
    if (ms && ms.totalScored > 0) {
      return `<div class="trgrid">
        <div class="trbox"><div class="l">服务器累计学习</div><div class="v">${ms.totalScored} 场</div></div>
        <div class="trbox"><div class="l">胜平负命中</div><div class="v">${ms.wdlHitRate}%</div></div>
        <div class="trbox"><div class="l">平均 Brier</div><div class="v">${ms.avgBrier}</div></div>
        <div class="trbox"><div class="l">已学习球队</div><div class="v">${ms.teamsLearned} 支</div></div>
        <div class="trbox"><div class="l">温度校准 calS</div><div class="v">${MODEL_PARAMS.calS}</div></div>
      </div>`;
    }
    return `<p class="note">模型尚未从历史比赛中学习（已评分 0 场）。预测过的比赛结束后，这里会累计命中率，相关球队的攻防偏置也会自动更新。</p>`;
  }
  const pc = (a, b) => b ? (a / b * 100).toFixed(1) + "%" : "--";
  return `<div class="trgrid">
    <div class="trbox"><div class="l">已学习/评分</div><div class="v">${s.n} 场</div></div>
    <div class="trbox"><div class="l">胜平负命中</div><div class="v">${pc(s.wdl, s.n)}</div></div>
    <div class="trbox"><div class="l">让球命中</div><div class="v">${pc(s.rq, s.rqN)}</div></div>
    <div class="trbox"><div class="l">大小球命中</div><div class="v">${pc(s.ou, s.n)}</div></div>
    <div class="trbox"><div class="l">比分Top1命中</div><div class="v">${pc(s.score, s.n)}</div></div>
  </div>`;
}
function learnDeltaHtml(s) {
  const d = s.learnDelta; if (!d) return "";
  const fmt = dd => { if (!dd) return ""; if (!dd.updated) return `${esc(dd.name)}：λ 数据不足，未更新偏置`; return `${esc(dd.name)}：进攻 ${dd.before.attBias.toFixed(2)}→${dd.after.attBias.toFixed(2)} · 防守 ${dd.before.defBias.toFixed(2)}→${dd.after.defBias.toFixed(2)}（样本 ${dd.n}）`; };
  return `<div style="font-size:12px;margin-top:4px;color:var(--mut)">🧠 赛后学习：${fmt(d.home)}；${fmt(d.away)}</div>`;
}
function reviewRowHtml(s) {
  /* v52：标明当时预测的来源——系统日志（VM 整合模型重预测）与本机快照口径不同，避免与页面无密钥估算混淆 */
  const srcLb = s.src === "syslog" ? "（系统日志·VM整合模型）" : s.src === "page" ? "（本机快照）" : (s.lamH == null && s.lamA == null ? "（系统日志·VM整合模型）" : "（本机快照）");
  const pickCN = { H: "主胜", D: "平局", A: "客胜" }[pickLetterOf(s.probs)] || "";
  const badge = (lb, v) => v == null ? "" : ` <span class="badge" style="background:${v ? "rgba(34,197,94,.18)" : "rgba(239,68,68,.15)"};color:${v ? "var(--grn)" : "var(--red)"}">${lb} ${v ? "✓" : "✗"}</span>`;
  /* v101：与 v100 预测卡一致的双列项——胜平负、让球胜平负各占一行，命中标记并入行尾；
     原徽章行只保留大小球/双进/比分，避免与两行行尾标记重复。让球标注口径同 v100（rqDirTxt，含 +/- 符号与模型盘字样） */
  const h = s.scored ? Object.assign({}, s.hits || {}) : {};
  if (s.scored && s.actualScore && Array.isArray(s.topScores) && s.topScores.length) {
    const parts = String(s.actualScore).split(":");
    if (parts.length >= 2) h.score = s.topScores.slice(0, 3).includes(`${Number(parts[0])}:${Number(parts[1])}`);
  }
  const hitMark = v => v == null ? "" : ` <b style="color:${v ? "var(--grn)" : "var(--red)"}">${v ? "✓" : "✗"}</b>`;
  const rqi = snapRqInfo(s);
  const rqPickCN = rqi && rqi.pick ? ({ H: "让胜", D: "让平", A: "让负" }[rqi.pick] || "") : "";
  const rqLine = !rqi ? `<div style="font-size:12.5px;margin-top:2px;color:var(--mut)">让球胜平负：当时未存档让球预测</div>` /* v104：N66 老存档无让球数据时保留占位行（不编造数字），复盘卡结构统一 */ : `<div style="font-size:12.5px;margin-top:2px">让球胜平负${rqi.model ? " · 模型盘" : ""}${rqi.v != null ? " · " + rqDirTxt(rqi.v) : ""}：${rqi.probs ? `让胜 ${rqi.probs[0]}% / 让平 ${rqi.probs[1]}% / 让负 ${rqi.probs[2]}% · ` : ""}首选 <b>${rqPickCN}</b>${hitMark(h.rq)}</div>`;
  let body;
  if (s.scored) {
    body = `<div style="font-size:12.5px;margin-top:4px">实际比分 <b style="font-size:15px">${esc(s.actualScore || "-")}</b>${badge("大小球", h.ou)}${badge("双进", h.btts)}${badge("比分", h.score)}</div>${learnDeltaHtml(s)}`;
  } else { const overdue = s.salesDate && (Date.now() - new Date(s.salesDate + "T23:59:59+08:00").getTime() > 48 * 3600 * 1000);
    body = `<div style="font-size:12.5px;margin-top:4px;color:var(--mut)">${overdue ? "赛果未回填（超48小时，等待回填通道）" : `待赛果（${esc(s.kickoff || "")} 开赛）`}</div>`; }
  const detId = `revDet-${s.salesDate}-${s.code}`;
  return `<div class="jcrow" style="cursor:pointer" onclick="toggleReviewDetail('${esc(s.salesDate)}','${esc(s.code)}')"><div class="top"><span class="code">${esc(s.code)}</span><span>${esc(s.league || "")}</span><span style="margin-left:auto">${esc(s.salesDate)} · <span style="color:var(--acc)">详情 ›</span></span></div>
    <div class="teams">${jcLogo(s.home)}${jcName(s.home, s.hr, s.hrLg, s.league)} <span style="color:var(--mut);font-size:12px">vs</span> ${jcLogo(s.away)}${jcName(s.away, s.ar, s.arLg, s.league)}</div>
    <div style="font-size:12.5px;color:var(--mut);margin-top:3px">当时预测${srcLb}</div>
    <div style="font-size:12.5px;margin-top:2px">胜平负：胜 ${s.probs[0]}% / 平 ${s.probs[1]}% / 负 ${s.probs[2]}% · 首选 <b>${pickCN}</b>${hitMark(h.wdl)}</div>${rqLine}
    <div style="font-size:12px;color:var(--mut);margin-top:2px">最可能比分 ${(s.topScores || []).join("、") || "-"} · 大2.5 ${s.ou25 != null ? s.ou25 + "%" : "-"} · 双进 ${s.btts != null ? s.btts + "%" : "-"}</div>${body}
    <div id="${esc(detId)}" style="display:none;margin-top:10px" onclick="event.stopPropagation()"></div>
  </div>`;
}
function toggleReviewDetail(salesDate, code) {
  const id = `revDet-${salesDate}-${code}`;
  const el = document.getElementById(id);
  if (!el) return;
  if (el.style.display !== "none") { el.style.display = "none"; return; }
  const arch = archLoad();
  const s = arch[`${salesDate}|${code}`];
  if (!s) return;
  const h = s.scored ? Object.assign({}, s.hits || {}) : {};
  if (s.scored && s.actualScore && Array.isArray(s.topScores) && s.topScores.length) {
    const parts = String(s.actualScore).split(":");
    if (parts.length >= 2) h.score = s.topScores.slice(0, 3).includes(`${Number(parts[0])}:${Number(parts[1])}`);
  }
  const pickCN = { H: "主胜", D: "平局", A: "客胜" }[pickLetterOf(s.probs)] || "";
  const rqi = snapRqInfo(s);
  const dual = (typeof dualPredLoad === "function" ? dualPredLoad()[`${salesDate}|${code}`] : null) || null;
  // 最上方：总结区
  let sumLines = [];
  if (s.scored) {
    const parts = String(s.actualScore || "").split(":");
    const hg = Number(parts[0]), ag = Number(parts[1]);
    const actCN = (!isNaN(hg) && !isNaN(ag)) ? (hg > ag ? "主胜" : hg < ag ? "客胜" : "平局") : "";
    const hitItems = [];
    if (h.wdl != null) hitItems.push(`胜平负${h.wdl ? "✓命中" : "✗未中"}`);
    if (h.rq != null) hitItems.push(`让球${h.rq ? "✓命中" : "✗未中"}`);
    if (h.ou != null) hitItems.push(`大小球${h.ou ? "✓命中" : "✗未中"}`);
    if (h.btts != null) hitItems.push(`双进${h.btts ? "✓命中" : "✗未中"}`);
    if (h.score != null) hitItems.push(`比分${h.score ? "✓命中" : "✗未中"}`);
    sumLines.push(`赛果：<b>${esc(s.home)} ${esc(s.actualScore || "-")} ${esc(s.away)}</b>（${actCN}），当时首选 <b>${pickCN}</b>。`);
    if (hitItems.length) sumLines.push(`复盘战绩：${hitItems.join(" · ")}。`);
    if (s.lamH != null && s.lamA != null && !isNaN(hg) && !isNaN(ag)) {
      sumLines.push(`期望进球偏差：模型预期 ${Number(s.lamH).toFixed(2)} : ${Number(s.lamA).toFixed(2)} vs 实际 ${hg} : ${ag}。`);
    }
    if (s.learnDelta) sumLines.push(`自学习反馈：已根据本场偏差自动更新两队攻防权重。`);
  } else {
    const overdue = s.salesDate && (Date.now() - new Date(s.salesDate + "T23:59:59+08:00").getTime() > 48 * 3600 * 1000);
    sumLines.push(overdue ? `本场赛果未回填（已超48小时），预测快照保留，待回填通道补评。` : `本场尚未完赛（${esc(s.kickoff || "")} 开赛），当前保留赛前预测快照等待赛果结算。`);
  }
  if (dual && dual.t1) {
    const t1Ok = dual.t1Hit ? (dual.t1Hit.wdl ? "✓命中" : "✗未中") : "待核";
    const t2Ok = dual.t2 ? (dual.t2Hit ? (dual.t2Hit.wdl ? "✓命中" : "✗未中") : "待核") : "";
    sumLines.push(`双阶段赛后核查：T1 盘前基准 <b>${esc(dual.t1.pick)}</b> (${dual.t1.probs.join("%/")}%) [${t1Ok}]${dual.t2 ? ` · T2 赛前1h <b>${esc(dual.t2.pick)}</b> (${dual.t2.probs.join("%/")}%) [${t2Ok}]` : ""}。`);
  }
  const summaryHtml = `<div style="padding:10px 12px;border-radius:10px;background:${s.scored ? (h.wdl ? "var(--grn-bg)" : "var(--panel2)") : "var(--panel2)"};border:1px solid var(--line);margin-bottom:10px">
    <div style="font-weight:700;font-size:13px;margin-bottom:4px">📋 赛后复盘总结</div>
    <div style="font-size:12px;line-height:1.6">${sumLines.join("<br>")}</div>
  </div>`;
  // 下方：前面的完整预测结果
  const bar = (lb, pct, col) => `<div class="prow"><span class="lb">${lb}</span><div class="bar"><i style="width:${pct}%;background:${col}"></i></div><span class="pc">${pct}%</span></div>`;
  const predHtml = `<div style="padding:10px 12px;border-radius:10px;background:var(--panel2);border:1px solid var(--line)">
    <div style="font-weight:700;font-size:13px;margin-bottom:6px">🔮 当时预测结果明细</div>
    ${bar(esc(s.home) + " 胜", s.probs[0], "#e5484d")}
    ${bar("平局", s.probs[1], "#5b6b84")}
    ${bar(esc(s.away) + " 胜", s.probs[2], "#3b82f6")}
    ${rqi && rqi.probs ? `<div class="kv" style="margin-top:6px"><span>让球胜平负 (${rqi.v != null ? rqDirTxt(rqi.v) : ""})</span><b>让胜 ${rqi.probs[0]}% / 让平 ${rqi.probs[1]}% / 让负 ${rqi.probs[2]}%</b></div>` : ""}
    <div class="kv"><span>大小球 / 双方进球</span><b>大2.5 ${s.ou25 != null ? s.ou25 + "%" : "-"} · 双进 ${s.btts != null ? s.btts + "%" : "-"}</b></div>
    <div class="kv"><span>最可能比分</span><b>${(s.topScores || []).join("、") || "-"}</b></div>
    ${s.lamH != null && s.lamA != null ? `<div class="kv"><span>当时期望进球 (λ)</span><b>${Number(s.lamH).toFixed(2)} vs ${Number(s.lamA).toFixed(2)}</b></div>` : ""}
  </div>`;
  el.innerHTML = summaryHtml + predHtml;
  el.style.display = "";
}
function renderReview() {
  const box = $("reviewBox"); if (!box) return;
  const arch = archLoad(), learn = learnLoad();
  /* v207：竞彩/北单分组（竞彩为主视图），作废条目移出复盘只计数 */
  const all = Object.values(arch).filter(s => s && !s.void);
  const voidN = Object.values(arch).filter(s => s && s.void).length;
  const isBD = s => String(s.code || "").startsWith("BD");
  const jcN = all.filter(s => !isBD(s)).length, bdN = all.filter(isBD).length;
  const grouped = all.filter(s => reviewGroup === "bd" ? isBD(s) : !isBD(s));
  const dates = [...new Set(grouped.map(s => s.salesDate))].sort().reverse();
  const groupBtns = `<div style="display:flex;gap:6px;padding:10px 0 0">
    <button class="btn ${reviewGroup === "jc" ? "" : "ghost"} sm" onclick="setReviewGroup('jc')">竞彩 (${jcN})</button>
    <button class="btn ${reviewGroup === "bd" ? "" : "ghost"} sm" onclick="setReviewGroup('bd')">北单 (${bdN})</button>
    ${voidN ? `<span class="note" style="align-self:center">已作废 ${voidN} 条（重复/无赛果，不计入复盘）</span>` : ""}</div>`;
  if (!dates.length) { box.innerHTML = `<div class="card"><h3>📚 近30天复盘</h3>${learnSummaryHtml(learn)}${groupBtns}<p class="note">该分组暂无预测存档。</p></div>`; return; }
  if (!reviewDate || !dates.includes(reviewDate)) {
    reviewDate = dates.find(d => grouped.some(s => s.salesDate === d && s.scored)) || dates[0];
  }
  const chips = dates.map(d => `<button class="btn ${d === reviewDate ? "" : "ghost"} sm" style="flex:0 0 auto" onclick="setReviewDate('${d}')">${esc(d)}</button>`).join("");
  const dayMatches = grouped.filter(s => s.salesDate === reviewDate).sort((a, b) => String(a.code).localeCompare(String(b.code), "zh"));
  box.innerHTML = `<div class="card"><h3>📚 近30天复盘</h3>${learnSummaryHtml(learn)}${groupBtns}
    <div style="display:flex;gap:6px;overflow-x:auto;padding:10px 0 4px">${chips}</div>
    ${dayMatches.map(reviewRowHtml).join("")}
    <p class="note" style="margin-top:8px">学习机制：预测对的场次小步巩固（lr=0.10），预测错的大步修正（lr=0.30）两队攻防偏置（钳制 0.85–1.18）；下次该队比赛时 λ 按偏置修正（总幅度封顶 ±12%），并同步进入蒙特卡洛模拟。系统日志条目来自 VM 整合模型重预测（ESPN 近10场数据），与页面样本估算口径不同，仅供对照。</p></div>`;
}
/* 页面加载即合并系统日志并自动评分，保证 results[] 滚出 3 天窗口前已评分入库 */
if (typeof document !== "undefined") {
  const bootReview = () => setTimeout(() => { reviewRefresh().catch(() => {}); }, 800);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootReview); else bootReview();
}

async function predictJC(i, forceOpen) {
  let out = $("jcpSlot" + i) || $("jcPredictOut");
  if (jcpOpen === i) {
    if (forceOpen) return;
    jcpGen++;
    jcpOpen = -1;
    document.querySelectorAll("#jcPredictList .match").forEach(el => { el.classList.remove("sel"); el.setAttribute("aria-expanded", "false"); });
    if (out) {
      out.classList.remove("opening");
      out.classList.add("closing");
      setTimeout(() => { if (jcpOpen !== i) { out.style.display = "none"; out.innerHTML = ""; out.classList.remove("closing"); } }, 170);
    }
    return;
  }
  const m = ((jcAll && jcAll.length ? jcAll : null) || jcData._all || jcData.matches)[i];
  if (!m) return;
  const gen = ++jcpGen;
  jcpOpen = i;
  document.querySelectorAll(".jcp-slot").forEach(s => { if (s !== out) { s.innerHTML = ""; s.style.display = "none"; s.classList.remove("opening", "closing"); } });
  out.classList.remove("closing");
  out.classList.add("opening");
  out.style.display = "";
  out.innerHTML = '<div id="fpSnapshot' + i + '"></div><div class="fp-local"><div class="spin">' + (lang === "en" ? "Running local model…" : "本机模型正在匹配球队…") + '</div></div>';
  out = out.lastElementChild;
  if (jcAll) {
    const rows = jcAll;
    refreshSnapshotBadges(rows);
    window.AetherFoot?.load().then(() => { if (gen === jcpGen) refreshSnapshotBadges(rows); });
  }
  document.querySelectorAll("#jcPredictList .match").forEach((el, j) => { el.classList.toggle("sel", j === i); el.setAttribute("aria-expanded", String(j === i)); });
  try {
    /* v58：回退链 BSD→AF→ESPN 免 Key→估算。有 Key 路径与旧版完全一致（findTeamId+computePrediction）；
       仅当无 Key（NO_KEY）、AF 匹配不到或 AF 数据不足时才落到 ESPN 免 Key 通道，最后才是估算卡 */
    let hid = null, aid = null, p = null, idErr = null;
    try {
      [hid, aid] = await Promise.all([findTeamId(m.home), findTeamId(m.away)]);
    } catch (e) { if (e.message === "NO_KEY") idErr = e; else throw e; }
    if (gen !== jcpGen) return;
    if (hid && aid) {
      p = await computePrediction(hid, aid, 0, m.home, m.away, jcKickoffMs(m), m.rq, m.league);
      if (p) p.srcAf = Math.min((p.hf || []).length, (p.af || []).length); /* v93（F24a）：AF/BSD 实算通道打上数据来源标记（见 detailComputePrediction） */
      if (gen !== jcpGen) return;
    }
    if (!p) {
      const ep = await espnComputePrediction(m).catch(() => null);
      if (gen !== jcpGen) return;
      if (ep) { p = ep.p; hid = ep.hid; aid = ep.aid; }
    }
    if (!p) {
      /* v76（F15）：跨源数据档——杯赛跨联赛对阵 ESPN 本场 slug 无样本时，用补充缓存的主联赛真实赛果实算 */
      const xp = await xsComputePrediction(m).catch(() => null);
      if (gen !== jcpGen) return;
      if (xp) { p = xp.p; hid = xp.hid; aid = xp.aid; }
    }
    if (!p) {
      if (idErr) { const estR = await estimatePredCard(m.home, m.away, m.rq); if (gen !== jcpGen) return; let dualEst = ""; if (estR.p) { try { savePredSnapshot(m, estR.p); } catch (e) {} try { JC_PRED_CACHE[jcPredKey(m)] = estR.p; } catch (e) {} try { dualEst = dualStageCardHtml(m, i, dualStageUpdate(m, estR.p, null, false)); } catch (e) {} } out.innerHTML = (estR.html || `<div class="card"><h3>🔮 ${esc(rankTxt(m.hr, m.hrLg, m.league))}${m.hr ? " " : ""}${esc(m.home)} vs ${esc(rankTxt(m.ar, m.arLg, m.league))}${m.ar ? " " : ""}${esc(m.away)}（${esc(m.code)} · ${esc(m.league)}）</h3><p class="note">本场暂时取不到两队真实赛果样本，估算也生成失败，请稍后重试。</p></div>`) + `<div id="jcpDual">${dualEst}</div>` + (await estRefsHtml(m)) + keySetupHtml(); return; }
      if (hid && aid) { out.innerHTML = `<div class="card"><h3>${esc(rankTxt(m.hr, m.hrLg, m.league))}${m.hr ? " " : ""}${esc(m.home)} vs ${esc(rankTxt(m.ar, m.arLg, m.league))}${m.ar ? " " : ""}${esc(m.away)}</h3><p class="note">两队历史数据不足，无法预测。</p></div>`; return; }
      out.innerHTML = `<div class="card"><h3>${esc(rankTxt(m.hr, m.hrLg, m.league))}${m.hr ? " " : ""}${esc(m.home)} vs ${esc(rankTxt(m.ar, m.arLg, m.league))}${m.ar ? " " : ""}${esc(m.away)}</h3><p class="note">有一支球队暂时没在数据库里匹配到（${!hid ? esc(m.home) : ""}${!hid && !aid ? "、" : ""}${!aid ? esc(m.away) : ""}），没法自动取数预测。可以到下方「自定义对阵」手动填两队场均进失球来算。</p></div>`;
      return;
    }
    /* v51：自学习修正——用历史复盘学到的两队攻防偏置先行修正 λ（封顶 ±12%），之后伤停/战术/MC 全部基于修正后的 λ */
    try { const lrn = applyLearningToP(p, m.home, m.away); if (lrn) { p.learnAdj = lrn; p.r = predict(p.lh, p.la, m.rq); } } catch (e) {}
    if (gen !== jcpGen) return;
    /* v56：渐进渲染 + 三路并行——核心概率（矩阵+校准）先渲染，伤停/教练战术/射手份额并发拉取、各自就绪后注入占位区；
       λ 调整（伤停/战术）到达后重算概率并刷新动态区。两项调整均为 λ 乘法、顺序无关，最终数值与旧版整卡等待完全一致 */
    let av = null, ct = null, scH = null, scA = null, rBase = null;
    let avDone = false, ctDone = false, scDone = false, finalized = false;
    const avP = withTimeout(loadAvailability(hid, aid, m).catch(() => null), 2200, null);
    const ctP = withTimeout(loadCoachTac(hid, aid, p.hf, p.af, m.home, m.away).catch(() => null), 2200, null);
    const scP = withTimeout(Promise.all([teamScorerShare(hid, p.hf), teamScorerShare(aid, p.af)]).catch(() => [null, null]), 2200, [null, null]);
    const pctS = v => (v >= 0 ? "+" : "") + v.toFixed(1) + "%";
    const rqLineHtml = () => rqSectionFor(p.r, m.rq);
    const adjLinesHtml = () => {
      let h = "";
      if (rBase && av) h += `<div class="kv"><span>伤停调整</span><b>${esc(m.home)} 进攻 ${pctS((av.adj.fH - 1) * 100)} · ${esc(m.away)} 进攻 ${pctS((av.adj.fA - 1) * 100)}</b></div><div class="kv"><span>调整前概率</span><b>主胜 ${(rBase.hw * 100).toFixed(1)}% · 平 ${(rBase.dr * 100).toFixed(1)}% · 客胜 ${(rBase.aw * 100).toFixed(1)}%</b></div>`;
      if (p.tacAdj) h += `<div class="kv"><span>战术调整</span><b>总进球期望 ${pctS((p.tacAdj.s - 1) * 100)}：${p.tacAdj.reasons.map(esc).join("；")}</b></div>`;
      if (p.learnAdj) h += `<div class="kv"><span>学习修正</span><b>${p.learnAdj.lines.map(esc).join("；")}</b></div>`;
      return h;
    };
    const footHtml = () => `<p class="note" style="margin-top:9px">期望进球：${esc(m.home)} ${p.lh.toFixed(2)} · ${esc(m.away)} ${p.la.toFixed(2)}${(p.lh >= 4.2 || p.la >= 4.2) ? "（期望进球已达模型上限 4.20，非模板值）" : ""}${p.lh0 != null ? `（伤停调整前 ${p.lh0.toFixed(2)} / ${p.la0.toFixed(2)}）` : ""}${p.tacAdj ? `（已含战术相克总进球 ×${p.tacAdj.s.toFixed(2)}）` : ""}${p.baseTxt ? `（${esc(p.baseTxt)}）` : ""}${p.srcAf ? `。数据来源：API-Football/BSD · 近${p.srcAf}场真实赛果` : ""}${p.srcEspn ? `。数据来源：ESPN 免Key · 近${p.srcEspn}场真实赛果` : ""}${p.srcXs ? `。数据来源：跨源数据（两队主联赛真实赛果）· 近${p.srcXs}场` : ""}。三模型融合：Dixon-Coles (45%) + 双变量泊松 (30%) + 负二项 (25%)${p.elo ? " + Club Elo" : ""}${p.pi ? " + Pi-Rating" : ""}${p.rest && p.rest.adj ? " + 休息天数疲劳修正" : ""}${rBase ? " + 伤停可用性调整" : ""}${p.tacAdj ? " + 战术相克调整" : ""}${p.learnAdj ? " + 历史复盘自学习修正" : ""}，另以蒙特卡洛 10000 次抽样交叉验证（基于修正后的 λ），仅供数据分析参考。</p>`;
    const setSlot = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
    const refreshDyn = () => {
      if (gen !== jcpGen) return;
      const conf = document.getElementById("jcpConf");
      if (conf) { conf.className = "conf " + p.r.conf.cls; conf.textContent = p.r.conf.txt; }
      setSlot("jcpSixCore", sixCorePredictionsHtml(p.r, p.lh, p.la, m.home, m.away, m.rq));
      setSlot("jcpProbs", probRows(p.r, m.home, m.away));
      setSlot("jcpUpset", upsetRadarHtml(p.r, m.spf, p.intl));
      setSlot("jcpAdj", adjLinesHtml());
      setSlot("jcpRq", rqLineHtml());
      setSlot("jcpVE", valueEdgeHtml(p.r, m.spf, m.home, m.away) + modelBreakdownHtml(p.r, m.home, m.away));
      setSlot("jcpFoot", footHtml());
    };
    const maybeFinal = () => {
      if (finalized || !avDone || !ctDone || gen !== jcpGen) return;
      finalized = true;
      const mc = p.r.mat ? mcFromMatrix(p.r.mat, 2500, mcRng(mcSeedStr(mcSeedMat(p.r.mat)))) : null;
      const mm = mcMinuteSim(p.lh, p.la, ct && ct.home.metrics ? ct.home.metrics.shShare : null, ct && ct.away.metrics ? ct.away.metrics.shShare : null, 1500, mcRng(mcSeedStr(mcSeedMin(p.lh, p.la, ct && ct.home.metrics ? ct.home.metrics.shShare : null, ct && ct.away.metrics ? ct.away.metrics.shShare : null))));
      setSlot("jcpMc", mcHtml(mc, mm, m.home, m.away));
      if (scDone) setSlot("jcpSc", scorerHtml(scH, scA, p.lh, p.la, m.home, m.away));
      try { const store = JSON.parse(localStorage.getItem("fp3_jcpred") || "{}"); const probs = [p.r.hw, p.r.dr, p.r.aw]; store[`${m._sd || jcData.salesDate}|${m.code}`] = { pick: ["H", "D", "A"][probs.indexOf(Math.max(...probs))], probs: probs.map(x => Math.round(x * 1000) / 10) }; localStorage.setItem("fp3_jcpred", JSON.stringify(store)); } catch (e) {}
      try { savePredSnapshot(m, p); } catch (e) {}
      try { p._av = av; const fT2 = window._forceT2Idx === i; if (fT2) window._forceT2Idx = -1; const dRec = dualStageUpdate(m, p, av, fT2); setSlot("jcpDual", dualStageCardHtml(m, i, dRec)); } catch (e) {}
      try { JC_PRED_CACHE[jcPredKey(m)] = p; } catch (e) {} /* v102：与详情页共用同一缓存对象 */
      setSlot("jcpFoot", footHtml());
    };
    const waitBox = t => `<p class="note" style="margin-top:10px">${t}</p>`;
    if (gen !== jcpGen) return;
    out.innerHTML = `<div class="card"><h3><span>🔮 ${esc(rankTxt(m.hr, m.hrLg, m.league))}${m.hr ? " " : ""}${esc(m.home)} vs ${esc(rankTxt(m.ar, m.arLg, m.league))}${m.ar ? " " : ""}${esc(m.away)}（${esc(m.code)} · ${esc(lgCnCanon(m.league))}）</span><span id="jcpConf" class="conf ${p.r.conf.cls}">${p.r.conf.txt}</span><span style="font-size:11px;color:var(--mut);font-weight:400">${p.srcAf ? "API-Football/BSD 真实数据预测" : p.srcXs ? "跨源数据预测" : p.srcEspn ? "ESPN 真实数据预测" : "三模型融合预测"}</span></h3><div id="jcpSixCore">${sixCorePredictionsHtml(p.r, p.lh, p.la, m.home, m.away, m.rq)}</div><div id="jcpProbs">${probRows(p.r, m.home, m.away)}</div><div id="jcpMc">${waitBox("🎲 蒙特卡洛模拟计算中…")}</div><div id="jcpUpset">${upsetRadarHtml(p.r, m.spf, p.intl)}</div><div id="jcpAdj">${adjLinesHtml()}</div><div id="jcpCt">${waitBox("🧠 教练与战术加载中…")}</div><div id="jcpAv">${waitBox("🩹 伤停与阵容加载中…")}</div><div id="jcpSc">${waitBox("🎯 射手份额加载中…")}</div><div id="jcpRq">${rqLineHtml()}</div>${eloLineHtml(p.elo, m.home, m.away)}${piLineHtml(p.pi, m.home, m.away)}${restLineHtml(p.rest, m.home, m.away)}${intlOddsLineHtml(p.intl)}${fivedollarLineHtml(p.fd5)}${fcLineHtml(p.fc)}${bbLineHtml(p.bb)}${sgoLineHtml(p.sgo)}${playereloLineHtml(p.pe, m.home, m.away)}<div id="jcpVE">${valueEdgeHtml(p.r, m.spf, m.home, m.away)}${modelBreakdownHtml(p.r, m.home, m.away)}</div><div id="jcpDual"></div><div id="jcpFoot">${footHtml()}</div></div>`;
    avP.then(v => {
      if (gen !== jcpGen) return;
      av = v;
      if (av && (av.adj.fH !== 1 || av.adj.fA !== 1)) {
        rBase = p.r;
        p.lh0 = p.lh; p.la0 = p.la;
        p.lh = Math.min(4.2, Math.max(0.15, p.lh * av.adj.fH));
        p.la = Math.min(4.2, Math.max(0.15, p.la * av.adj.fA));
        p.r = predict(p.lh, p.la, m.rq);
      }
      setSlot("jcpAv", av ? availabilityHtml(av, m.home, m.away) : "");
      if (/英超/.test(m.league || "")) fplNoteInto(m, gen);
      avDone = true;
      refreshDyn();
      maybeFinal();
    });
    ctP.then(v => {
      if (gen !== jcpGen) return;
      ct = v;
      if (ct && ct.adj && ct.adj.s !== 1) {
        p.tacAdj = ct.adj;
        p.lh = Math.min(4.2, Math.max(0.15, p.lh * ct.adj.s));
        p.la = Math.min(4.2, Math.max(0.15, p.la * ct.adj.s));
        p.r = predict(p.lh, p.la, m.rq);
      }
      setSlot("jcpCt", ct ? coachTacHtml(ct, m.home, m.away) : "");
      ctDone = true;
      refreshDyn();
      maybeFinal();
    });
    scP.then(pair => {
      if (gen !== jcpGen) return;
      scH = pair && pair[0]; scA = pair && pair[1]; scDone = true;
      if (finalized) setSlot("jcpSc", scorerHtml(scH, scA, p.lh, p.la, m.home, m.away));
    });
  } catch (e) {
    if (gen !== jcpGen) return;
    if (e.message === "NO_KEY") { const estR = await estimatePredCard(m.home, m.away, m.rq); if (gen !== jcpGen) return; if (estR.p) { try { savePredSnapshot(m, estR.p); } catch (e) {} try { JC_PRED_CACHE[jcPredKey(m)] = estR.p; } catch (e) {} } out.innerHTML = (estR.html || `<div class="card"><h3>🔮 ${esc(rankTxt(m.hr, m.hrLg, m.league))}${m.hr ? " " : ""}${esc(m.home)} vs ${esc(rankTxt(m.ar, m.arLg, m.league))}${m.ar ? " " : ""}${esc(m.away)}（${esc(m.code)} · ${esc(m.league)}）</h3><p class="note">本场暂时取不到两队真实赛果样本，估算也生成失败，请稍后重试。</p></div>`) + (await estRefsHtml(m)) + keySetupHtml(); return; }
    out.innerHTML = `<div class="card"><p class="note">预测失败：${esc(e.message)}</p></div>`;
  }
}
/* 竞猜页点某场比赛 → 跳预测页并直接算这场 */
async function predictJCByCode(code) {
  /* v102（问题 B）：先切视图再等数据——此前 showView 在 await loadPredictHub() 之后，热门列表
     第二阶段的网络拉取慢/挂起会让点击长时间停留在竞猜页（08:51 全测回归实锤） */
  showView("predict");
  if (!jcAll || !jcAll.length) {
    predictLoaded = true; /* 与 showView 的懒加载共用 ensureJcList 的在途去重，不重复渲染 */
    try { await ensureJcList(); } catch (e) {}
  }
  const all = (jcAll && jcAll.length ? jcAll : (jcData && (jcData._all || jcData.matches))) || [];
  const i = all.findIndex(m => m.code === code);
  if (i >= 0) {
    /* v97（N31）：等目标卡的展开槽渲染到位再展开——槽位未就绪时展开会写进游离的
       jcPredictOut、随后被列表重渲染冲掉（此前「分析」跳转一轮过一轮不过的竞态） */
    for (let w = 0; w < 24 && !$("jcpSlot" + i); w++) await new Promise(r => setTimeout(r, 150));
    predictJC(i, true);
  }
  else { const outEl = $("jcPredictOut"); if (outEl) outEl.innerHTML = '<div class="card"><p class="note">这场比赛暂时不在预测列表里，请稍后再试。</p></div>'; }
}
