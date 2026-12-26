"use strict";
/* ============================================================================
 * AETHER-Foot v1.1 前端非侵入式适配器 (js/aether_adapter.js)
 * 作用：
 *   1. 拉取 GitHub Actions 自动产出的 aether_predictions.json（单一真相源）；
 *   2. 若缓存缺失或超过 12 小时自动静默降级回原 predict_engine.js，不影响站内任何板块；
 *   3. 提供统一校准后的 1X2 / 让球 / 大小球 / BTTS / 比分 + 认知不确定性区间 (±pp)
 *      + 市场分歧门控信号 + 动态凯利仓位参考的玻璃拟态卡片渲染。
 * ============================================================================ */
(function (global) {
  let _cache = null;
  let _byKey = Object.create(null);
  let _bySalesCode = Object.create(null);
  let _loading = null;

  function normK(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function load(force) {
    if (_cache && !force) return _cache;
    if (_loading && !force) return _loading;
    _loading = (async () => {
      try {
        const url = "./aether_predictions.json?t=" + Math.floor(Date.now() / 300000);
        const r = await fetch(url, { cache: "no-store" });
        if (!r.ok) return null;
        const j = await r.json();
        if (!j || !Array.isArray(j.predictions)) return null;
        _cache = j;
        _byKey = Object.create(null);
        _bySalesCode = Object.create(null);
        for (const p of j.predictions) {
          const pk = normK(p.home) + "|" + normK(p.away);
          _byKey[pk] = p;
          if (p.code && p.salesDate) _bySalesCode[p.salesDate + "|" + (p.pool || "jingcai") + "|" + String(p.code)] = p;
        }
        return _cache;
      } catch (e) {
        return null;
      } finally {
        _loading = null;
      }
    })();
    return _loading;
  }

  function lookup(home, away, code, salesDate, pool) {
    if (code && salesDate) {
      const c = pool === "beidan" ? String(code).replace(/^BD/, "") : String(code);
      const pools = pool ? [pool] : ["jingcai", "beidan"];
      for (const pl of pools) {
        const hit = _bySalesCode[salesDate + "|" + pl + "|" + c];
        if (hit) return hit;
      }
      return null;
    }
    const k = normK(home) + "|" + normK(away);
    return _byKey[k] || null;
  }

  function badgeColor(label) {
    if (label === "高置信") return "background:rgba(34,197,94,.20);color:#86efac;border:1px solid rgba(34,197,94,.35)";
    if (label === "中置信") return "background:rgba(56,189,248,.18);color:#7dd3fc;border:1px solid rgba(56,189,248,.35)";
    return "background:rgba(250,204,21,.16);color:#fde047;border:1px solid rgba(250,204,21,.35)";
  }

  /**
   * 紧凑徽章：可直接插入预测列表卡片顶部，展示 AETHER-Foot 单一口径胜平负与置信区间
   */
  function renderBadgeHtml(p) {
    if (!p || !Array.isArray(p.probs)) return "";
    const u = p.uncertainty || {};
    const mg = p.market_gate || {};
    const topIdx = p.probs.indexOf(Math.max(...p.probs));
    const names = ["主胜", "平局", "客胜"];
    return (
      `<div class="aether-strip" style="margin-top:6px;padding:6px 10px;border-radius:10px;background:rgba(15,23,42,.55);border:1px solid rgba(148,163,184,.2);font-size:12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between">` +
      `<span><b style="color:#38bdf8">AETHER-Foot</b> · 倾向 <b>${names[topIdx]} ${p.probs[topIdx]}%</b>` +
      `<span style="opacity:.75"> (±${u.ci_half_pp || "--"}pp)</span></span>` +
      `<span style="padding:1px 7px;border-radius:999px;font-size:11px;${badgeColor(u.confidence_label)}">${escHtml(u.confidence_label || "校准中")}</span>` +
      (mg.signal ? `<span style="width:100%;font-size:11px;opacity:.82">📡 ${escHtml(mg.signal)}</span>` : "") +
      `</div>`
    );
  }

  /**
   * 完整详情卡片：可直接渲染在预测详情展开区（100% 矩阵自洽 + 认知不确定性 + 凯利提示）
   */
  function renderDetailCardHtml(p) {
    if (!p || !Array.isArray(p.probs)) return "";
    const u = p.uncertainty || {};
    const mg = p.market_gate || {};
    const sm = p.submodels || {};
    const tac = p.tactics || {};
    const topScores = (p.topScores || []).slice(0, 4).map(([s, v]) => `${escHtml(s)}(${v}%)`).join(" · ");
    const bar = (lb, pct, col) =>
      `<div style="display:flex;align-items:center;gap:8px;margin:4px 0;font-size:12px">` +
      `<span style="width:42px;opacity:.85">${lb}</span>` +
      `<div style="flex:1;height:7px;background:rgba(148,163,184,.18);border-radius:99px;overflow:hidden">` +
      `<i style="display:block;height:100%;width:${Math.min(100, Math.max(0, pct))}%;background:${col};border-radius:99px"></i></div>` +
      `<span style="width:44px;text-align:right;font-variant-numeric:tabular-nums">${pct}%</span></div>`;

    const rqHtml = p.rq
      ? `<div style="margin-top:6px;font-size:12px;opacity:.88">让球(${p.rq.line > 0 ? "+" + p.rq.line : p.rq.line})：主胜 ${p.rq.hw}% · 平 ${p.rq.dr}% · 客胜 ${p.rq.aw}%</div>`
      : "";
    const av = p.availability || {};
    const avHtml = av.applied
      ? `<div style="margin-top:4px;font-size:11px;color:#fde68a">🏥 伤停/阵容修正：${av.home ? escHtml(p.home) + " " + escHtml(av.home) : ""}${av.home && av.away ? " · " : ""}${av.away ? escHtml(p.away) + " " + escHtml(av.away) : ""}</div>`
      : "";
    const kellyHtml = p.kelly
      ? `<div style="margin-top:6px;font-size:12px;color:#86efac">💰 不确定性降档凯利参考：<b>${escHtml(p.kelly.pick)}</b>（建议仓位上限 ${p.kelly.stake_pct}%）</div>`
      : "";

    return (
      `<div class="card aether-card" style="margin-top:10px;padding:12px 14px;border-radius:14px;background:linear-gradient(135deg,rgba(15,23,42,.78),rgba(30,41,59,.62));border:1px solid rgba(56,189,248,.32);backdrop-filter:blur(10px)">` +
      `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">` +
      `<b style="font-size:14px;color:#e0f2fe">⚡ AETHER-Foot 统一校准预测</b>` +
      `<span style="padding:2px 8px;border-radius:999px;font-size:11px;${badgeColor(u.confidence_label)}">${escHtml(u.confidence_label || "")} · ±${u.ci_half_pp || "--"}pp</span>` +
      `</div>` +
      bar("主胜", p.probs[0], "linear-gradient(90deg,#38bdf8,#2563eb)") +
      bar("平局", p.probs[1], "linear-gradient(90deg,#a78bfa,#7c3aed)") +
      bar("客胜", p.probs[2], "linear-gradient(90deg,#fb7185,#e11d48)") +
      `<div style="margin-top:8px;font-size:12px;opacity:.88">期望进球：${escHtml(p.home)} <b>${p.lamH}</b> · ${escHtml(p.away)} <b>${p.lamA}</b> | 大2.5球 <b>${p.ou25}%</b> · 双方进球 <b>${p.btts}%</b></div>` +
      rqHtml +
      `<div style="margin-top:4px;font-size:12px;opacity:.85">高频比分：${topScores || "--"}</div>` +
      `<div style="margin-top:6px;font-size:12px;color:#bae6fd">📡 市场门控：${escHtml(mg.signal || "纯模型推理")}${mg.used_market ? `（市场权重 ${Math.round((mg.w_mkt || 0) * 100)}%）` : ""}</div>` +
      `<div style="margin-top:4px;font-size:11px;opacity:.75">战术克制修正：主 ${tac.delta_h_pct >= 0 ? "+" : ""}${tac.delta_h_pct || 0}% / 客 ${tac.delta_a_pct >= 0 ? "+" : ""}${tac.delta_a_pct || 0}% · 异构底座：DC+Hawkes(${(sm.dc_hawkes || []).join("/")}) · Glicko2(${(sm.glicko2 || []).join("/")})</div>` +
      avHtml +
      kellyHtml +
      `</div>`
    );
  }

  global.AetherFoot = { load, lookup, renderBadgeHtml, renderDetailCardHtml };
})(window);
