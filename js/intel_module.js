/**
 * js/intel_module.js (v205)
 * 全站伤停、近 365 天履历与全球交叉佐证核心模块
 * - 严格锁定雷速体育中文队名基准
 * - 统一服务 index.html（列表/详情/预测/资讯/提醒）与 calculator.html（串关计算器）
 * - 严格遵循 preflight_check.js 词法规范（不在 ${} 内嵌套 {} 块，显式挂 window.FootballIntel）
 */
"use strict";
(function () {
  const state = {
    loaded: false,
    loading: null,
    updatedAt: "",
    aliasIndex: {},
    teams: {},
    enabled: true,
    overrides: {},
  };

  function intelEsc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function intelSafeUrl(u) {
    return /^https?:\/\//i.test(u || "") ? u : "#";
  }

  function intelNormKey(s) {
    return String(s || "").trim().toLowerCase()
      .replace(/[._'"/()-]/g, " ")
      .replace(/\b(fc|sc|cf|cd|ac|as|fk|sk|bk|if|ik|sv|ud|sd|rc|ca|cs|ss|us|uc|afc|sad|club|deportivo|futebol|futbol|sport|calcio)\b/g, " ")
      .replace(/\s+/g, " ").trim();
  }

  function formatUpdatedTime(iso) {
    if (!iso) return "待同步";
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return "待同步";
      return d.toLocaleString("zh-CN", { hour12: false });
    } catch (e) {
      return "待同步";
    }
  }

  async function load(force) {
    if (state.loaded && !force) return state;
    if (state.loading && !force) return state.loading;
    const qs = "intel.json?t=" + Math.floor(Date.now() / 60000);
    /* v206 镜像回源：calculator 页无 app_core 的 fetchDyn，模块内自算 DATA_BASE，
       *.pages.dev 镜像先取主站 intel.json，失败回退同源；主站行为不变 */
    const dataBase = /\.pages\.dev$/i.test(location.hostname) ? "https://shum1002.github.io/football-predictor/" : "";
    const req = typeof fetchDyn === "function"
      ? fetchDyn(qs, { cache: "no-store" })
      : (dataBase
          ? fetch(dataBase + qs, { cache: "no-store" }).then((r) => (r && r.ok ? r : fetch("./" + qs, { cache: "no-store" }))).catch(() => fetch("./" + qs, { cache: "no-store" }))
          : fetch("./" + qs, { cache: "no-store" }));
    state.loading = req
      .then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then((data) => {
        state.updatedAt = data.updatedAt || "";
        state.aliasIndex = data.aliasIndex || {};
        state.teams = data.teams || {};
        state.loaded = true;
        return state;
      })
      .catch((err) => {
        console.warn("[FootballIntel] 暂未加载到 intel.json：", err && err.message);
        state.loaded = true;
        return state;
      })
      .finally(() => {
        state.loading = null;
      });
    return state.loading;
  }

  function resolveLeisuName(rawName) {
    const cleaned = String(rawName || "").trim();
    if (!cleaned) return "";
    if (state.teams[cleaned]) return cleaned;
    const low = cleaned.toLowerCase();
    if (state.aliasIndex[low]) return state.aliasIndex[low];
    const nk = intelNormKey(cleaned);
    if (nk && state.aliasIndex[nk]) return state.aliasIndex[nk];
    if (typeof tcn === "function") {
      const cn = String(tcn(cleaned) || "").trim();
      if (state.teams[cn]) return cn;
      if (state.aliasIndex[cn.toLowerCase()]) return state.aliasIndex[cn.toLowerCase()];
    }
    return cleaned;
  }

  function getTeamIntel(rawName) {
    const name = resolveLeisuName(rawName);
    return name ? state.teams[name] || null : null;
  }

  function getEffectiveModifier(rawName) {
    const name = resolveLeisuName(rawName);
    if (state.overrides[name]) return state.overrides[name];
    const intel = getTeamIntel(name);
    const mod = (intel && intel.impactModifier) || { attack: 0, defense: 0, moraleAlert: false };
    return {
      attack: Number(mod.attack) || 0,
      defense: Number(mod.defense) || 0,
      moraleAlert: Boolean(mod.moraleAlert),
    };
  }

  function hasNotableIntel(rawName) {
    const intel = getTeamIntel(rawName);
    if (!intel) return false;
    if (intel.impactModifier && intel.impactModifier.moraleAlert) return true;
    if ((intel.activeInjuries || []).length > 0) return true;
    return (intel.breakingNews || []).some((n) => (n.confidence || "").includes("高可信"));
  }

  function applyLambdaModifier(lh, la, homeRaw, awayRaw) {
    const baseH = Number(lh) || 1.2;
    const baseA = Number(la) || 1.0;
    if (!state.enabled) return { lh: baseH, la: baseA, applied: false, homeMod: null, awayMod: null };
    const mH = getEffectiveModifier(homeRaw);
    const mA = getEffectiveModifier(awayRaw);
    const changed = Boolean(mH.attack || mH.defense || mA.attack || mA.defense);
    const adjH = Math.min(4.2, Math.max(0.15, baseH * (1 + mH.attack) * (1 - mA.defense)));
    const adjA = Math.min(4.2, Math.max(0.15, baseA * (1 + mA.attack) * (1 - mH.defense)));
    return { lh: adjH, la: adjA, applied: changed, homeMod: mH, awayMod: mA };
  }

  function calcSpfAdjustedProbs(spf, homeRaw, awayRaw) {
    if (!Array.isArray(spf) || spf.length < 3) return null;
    const oH = parseFloat(spf[0]);
    const oD = parseFloat(spf[1]);
    const oA = parseFloat(spf[2]);
    if (!(oH > 1 && oD > 1 && oA > 1)) return null;
    const invH = 1 / oH;
    const invD = 1 / oD;
    const invA = 1 / oA;
    const sumInv = invH + invD + invA;
    const base = { h: invH / sumInv, d: invD / sumInv, a: invA / sumInv };
    const mH = state.enabled ? getEffectiveModifier(homeRaw) : { attack: 0, defense: 0 };
    const mA = state.enabled ? getEffectiveModifier(awayRaw) : { attack: 0, defense: 0 };
    const sH = Math.max(0.02, base.h * (1 + mH.attack - mA.defense));
    const sA = Math.max(0.02, base.a * (1 + mA.attack - mH.defense));
    const sD = Math.max(
      0.02,
      base.d * (1 - 0.25 * (mH.attack + mA.attack) + 0.20 * (mH.defense + mA.defense))
    );
    const sumS = sH + sD + sA;
    const pct = (v) => Number((v * 100).toFixed(1));
    return {
      base: { h: pct(base.h), d: pct(base.d), a: pct(base.a) },
      adj: { h: pct(sH / sumS), d: pct(sD / sumS), a: pct(sA / sumS) },
    };
  }

  function confClass(conf) {
    if ((conf || "").includes("高可信")) return "hi";
    if ((conf || "").includes("中可信")) return "md";
    return "lo";
  }

  function renderMatchBadge(rawName) {
    const intel = getTeamIntel(rawName);
    if (!intel) return "";
    const highCnt = (intel.breakingNews || []).filter((n) => (n.confidence || "").includes("高可信")).length;
    const apiCnt = (intel.activeInjuries || []).length;
    const out = [];
    if (intel.impactModifier && intel.impactModifier.moraleAlert) {
      out.push('<span class="intel-badge alert">突发预警</span>');
    }
    /* v206 徽标分开计数：结构化伤停条数与高可信新闻佐证数不混算 */
    if (apiCnt > 0) out.push('<span class="intel-badge inj">伤停(' + apiCnt + ")</span>");
    if (highCnt > 0) out.push('<span class="intel-badge inj">资讯佐证(' + highCnt + ")</span>");
    return out.join("");
  }

  function renderTeamBlock(role, rawName, withSliders) {
    const name = resolveLeisuName(rawName);
    const escName = intelEsc(name);
    const escRole = intelEsc(role);
    const badge = renderMatchBadge(name);
    const intel = getTeamIntel(name);
    const mod = getEffectiveModifier(name);
    const atkPct = Math.round(mod.attack * 100);
    const defPct = Math.round(mod.defense * 100);
    const news = (intel && intel.breakingNews) || [];
    const injuries = (intel && intel.activeInjuries) || [];
    const history = (intel && intel.history365d) || [];

    let sliderHtml = "";
    if (withSliders) {
      sliderHtml =
        '<div class="intel-sliders">' +
        '<label>进攻修正 <span class="intel-val">' + atkPct + '%</span>' +
        '<input type="range" min="-25" max="10" step="1" value="' + atkPct + '" data-intel-slider="attack" data-team="' + escName + '" />' +
        "</label>" +
        '<label>防守修正 <span class="intel-val">' + defPct + '%</span>' +
        '<input type="range" min="-25" max="10" step="1" value="' + defPct + '" data-intel-slider="defense" data-team="' + escName + '" />' +
        "</label>" +
        "</div>";
    }

    let newsHtml = '<li class="intel-empty">近期暂无交叉佐证的重大伤停或突发消息</li>';
    if (news.length) {
      newsHtml = news.slice(0, 5).map((n) => {
        const cCls = confClass(n.confidence);
        const cShort = intelEsc((n.confidence || "").split("（")[0]);
        const cat = intelEsc(n.category);
        const url = intelSafeUrl(n.url);
        const ttl = intelEsc(n.title);
        const src = intelEsc(n.source);
        return (
          '<li><span class="intel-tag ' + cCls + '">' + cat + "·" + cShort + "</span>" +
          '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + ttl + "</a>" +
          '<span class="intel-src">(' + src + ")</span></li>"
        );
      }).join("");
    }

    let injHtml = "";
    if (injuries.length) {
      const injItems = injuries.slice(0, 6).map((i) => intelEsc(i.player) + "(" + intelEsc(i.detail) + ")").join("、");
      injHtml = '<div class="intel-injlist"><b>官方伤停名单：</b>' + injItems + "</div>";
    }

    let histHtml = '<div class="intel-empty">近 365 天暂无已归档伤停记录</div>';
    if (history.length) {
      histHtml = history.slice(0, 20).map((h) => {
        return (
          '<div class="intel-hrow">' +
          '<span class="intel-hdate">' + intelEsc(h.date) + "</span>" +
          '<b class="intel-hcat">[' + intelEsc(h.category) + "]</b>" +
          "<span>" + intelEsc(h.summary) + "</span>" +
          '<span class="intel-src">(' + intelEsc(h.source) + ")</span>" +
          "</div>"
        );
      }).join("");
    }

    return (
      '<div class="intel-team">' +
      '<div class="intel-thd"><strong>' + escRole + "：" + escName + " " + badge + "</strong>" +
      '<span class="intel-mod">攻 ' + atkPct + "% / 守 " + defPct + "%</span></div>" +
      sliderHtml +
      '<ul class="intel-news">' + newsHtml + "</ul>" +
      injHtml +
      '<details class="intel-hist">' +
      "<summary>查看近 365 天伤停与突发履历 (" + history.length + " 条)</summary>" +
      '<div class="intel-hlist">' + histHtml + "</div>" +
      "</details></div>"
    );
  }

  function renderMatchIntelCard(homeRaw, awayRaw, compact) {
    const hZh = resolveLeisuName(homeRaw);
    const aZh = resolveLeisuName(awayRaw);
    const updated = intelEsc(formatUpdatedTime(state.updatedAt));
    if (compact) {
      const mH = getEffectiveModifier(hZh);
      const mA = getEffectiveModifier(aZh);
      if (!hasNotableIntel(hZh) && !hasNotableIntel(aZh)) return "";
      return (
        '<div class="intel-summary">' +
        "<b>🏥 伤停与突发预警（雷速中文基准 · " + updated + "）</b>" +
        "<div>主队 " + intelEsc(hZh) + "：攻 " + Math.round(mH.attack * 100) + "% / 守 " + Math.round(mH.defense * 100) + "% " + renderMatchBadge(hZh) + "</div>" +
        "<div>客队 " + intelEsc(aZh) + "：攻 " + Math.round(mA.attack * 100) + "% / 守 " + Math.round(mA.defense * 100) + "% " + renderMatchBadge(aZh) + "</div>" +
        "</div>"
      );
    }
    return (
      '<div class="card intel-card">' +
      '<h3>🏥 双方伤停、突发与全球交叉佐证 <span class="intel-meta">雷速中文基准 · 更新 ' + updated + "</span></h3>" +
      '<div class="intel-grid">' +
      renderTeamBlock("主队", hZh, false) +
      renderTeamBlock("客队", aZh, false) +
      "</div></div>"
    );
  }

  function renderMatchProbBar(match) {
    const res = calcSpfAdjustedProbs(match.spf, match.home, match.away);
    if (!res) return '<div class="intel-empty">本场暂无胜平负赔率基准</div>';
    const diff = (a, b) => {
      const d = Number((a - b).toFixed(1));
      if (!d) return "";
      const cls = d > 0 ? "intel-up" : "intel-dn";
      return '<span class="' + cls + '">(' + (d > 0 ? "+" : "") + d + "%)</span>";
    };
    return (
      '<div class="intel-probbar">' +
      "<span>主胜 " + res.base.h + "% → <b>" + res.adj.h + "%</b>" + diff(res.adj.h, res.base.h) + "</span>" +
      "<span>平局 " + res.base.d + "% → <b>" + res.adj.d + "%</b>" + diff(res.adj.d, res.base.d) + "</span>" +
      "<span>客胜 " + res.base.a + "% → <b>" + res.adj.a + "%</b>" + diff(res.adj.a, res.base.a) + "</span>" +
      "</div>"
    );
  }

  function renderParlayIntelPanel(containerId, selectedMatches, onAdjust) {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (!Array.isArray(selectedMatches) || !selectedMatches.length) {
      el.innerHTML = "";
      return;
    }
    const updated = intelEsc(formatUpdatedTime(state.updatedAt));
    const cards = selectedMatches.map((m, idx) => {
      const hZh = resolveLeisuName(m.home);
      const aZh = resolveLeisuName(m.away);
      return (
        '<div class="intel-match" data-intel-match="' + idx + '">' +
        '<div class="intel-mhd">' +
        "<strong>" + intelEsc(m.code || "") + " " + intelEsc(m.league || "") + "｜" + intelEsc(hZh) + " vs " + intelEsc(aZh) + "</strong>" +
        '<span class="intel-meta">开赛：' + intelEsc(m.kickoff || "--") + "</span>" +
        "</div>" +
        '<div class="intel-prob-wrap">' + renderMatchProbBar(m) + "</div>" +
        '<div class="intel-grid">' + renderTeamBlock("主队", hZh, true) + renderTeamBlock("客队", aZh, true) + "</div>" +
        "</div>"
      );
    }).join("");

    const checkedAttr = state.enabled ? "checked" : "";
    el.innerHTML =
      '<section class="intel-panel">' +
      '<div class="intel-phd">' +
      '<div><strong>🏥 已选场次伤停与全球交叉佐证面板</strong><span class="intel-meta">雷速中文基准 · ' + updated + "</span></div>" +
      '<label class="intel-toggle"><input type="checkbox" id="intel-enable-toggle" ' + checkedAttr + " />启用伤停胜率修正</label>" +
      "</div>" +
      cards +
      "</section>";

    const refresh = () => {
      selectedMatches.forEach((m, idx) => {
        const box = el.querySelector('[data-intel-match="' + idx + '"] .intel-prob-wrap');
        if (box) box.innerHTML = renderMatchProbBar(m);
      });
      if (typeof onAdjust === "function") onAdjust();
    };
    const tgl = el.querySelector("#intel-enable-toggle");
    if (tgl) {
      tgl.addEventListener("change", (e) => {
        state.enabled = e.target.checked;
        refresh();
      });
    }
    el.querySelectorAll("input[data-intel-slider]").forEach((sl) => {
      sl.addEventListener("input", (e) => {
        const team = e.target.dataset.team;
        const field = e.target.dataset.intelSlider;
        const pct = Number(e.target.value) || 0;
        const nextMod = Object.assign({}, getEffectiveModifier(team));
        nextMod[field] = pct / 100;
        state.overrides[team] = nextMod;
        const lbl = e.target.closest("label");
        const sp = lbl ? lbl.querySelector(".intel-val") : null;
        if (sp) sp.textContent = pct + "%";
        refresh();
      });
    });
  }

  function getAllBreakingNews() {
    const out = [];
    const seen = new Set();
    Object.entries(state.teams || {}).forEach((pair) => {
      const teamZh = pair[0];
      const info = pair[1];
      (info.breakingNews || []).forEach((n) => {
        const key = (n.url || n.title || "").trim();
        if (!key || seen.has(key)) return;
        seen.add(key);
        out.push(Object.assign({}, n, { teamZh: teamZh }));
      });
    });
    const rank = (c) => (c || "").includes("高可信") ? 0 : (c || "").includes("中可信") ? 1 : 2;
    out.sort((a, b) => rank(a.confidence) - rank(b.confidence) || String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")));
    return out;
  }

  window.FootballIntel = {
    state: state,
    load: load,
    resolveLeisuName: resolveLeisuName,
    getTeamIntel: getTeamIntel,
    getEffectiveModifier: getEffectiveModifier,
    hasNotableIntel: hasNotableIntel,
    applyLambdaModifier: applyLambdaModifier,
    calcSpfAdjustedProbs: calcSpfAdjustedProbs,
    renderMatchBadge: renderMatchBadge,
    renderMatchIntelCard: renderMatchIntelCard,
    renderParlayIntelPanel: renderParlayIntelPanel,
    getAllBreakingNews: getAllBreakingNews,
  };
})();
