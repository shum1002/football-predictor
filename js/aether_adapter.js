"use strict";
// AETHER 是独立的赛前快照。失效、缺场、标识歧义或异常时不阻塞本机推演。
(function (global) {
  const interval = 5 * 60000, lifetime = 12 * 3600000;
  let state = null, pending = null;
  const tr = (cn, en) => typeof lang !== "undefined" && lang === "en" ? en : cn;
  const escape = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const team = x => String(x || "").normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  const pair = (h, a) => JSON.stringify([team(h), team(a)]);
  const ticket = (day, pool, id) => JSON.stringify([day, pool,
    pool === "beidan" ? String(id).replace(/^BD/i, "") : String(id)]);
  const pct = n => Number.isFinite(n) && n >= 0 && n <= 100;
  const valid3 = v => Array.isArray(v) && v.length === 3 && v.every(pct) && Math.abs(v[0]+v[1]+v[2]-100) <= .2;
  const labels = () => tr(["主胜", "平局", "客胜"], ["Home", "Draw", "Away"]);
  const fresh = ts => Number.isFinite(ts) && ts <= Date.now() + 60000 && Date.now() - ts < lifetime;
  function timestamp(s) {
    // 此处的 CST 是北京时间。不同浏览器对不带时区的字符串解释不同。
    const cn = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) CST$/.exec(s);
    if (cn) return Date.parse(cn[1] + "T" + cn[2] + "+08:00");
    return /(?:Z|[+-]\d\d:\d\d)$/.test(s) ? Date.parse(s) : NaN;
  }
  function unique(map, id, item) { map.set(id, map.has(id) ? null : item); }
  function load(force = false) {
    if (pending) return pending;
    if (!force && state && fresh(state.ts) && Date.now() - state.checked < interval) return Promise.resolve(state.data);
    pending = (async () => {
      const url = "aether_predictions.json?t=" + Math.floor(Date.now() / interval);
      const res = await (typeof fetchDyn === "function" ? fetchDyn(url, { cache: "no-store" }, 4000) : fetch(url, { cache: "no-store" }));
      if (!res.ok) throw Error("snapshot unavailable");
      const data = await res.json();
      const ts = timestamp(data?.updatedAt);
      if (!fresh(ts) || !Array.isArray(data.predictions)) throw Error("invalid snapshot");
      if (state && state.ts > ts && fresh(state.ts)) return state.data;
      const ids = new Map(), teams = new Map();
      for (const row of data.predictions) {
        if (!row || !valid3(row.probs) || !team(row.home) || !team(row.away)) continue;
        const item = { ...row, snapshotTime: ts };
        unique(teams, pair(row.home, row.away), item);
        if (row.salesDate && row.code != null) unique(ids, ticket(row.salesDate, row.pool || "jingcai", row.code), item);
      }
      state = { data, ts, ids, teams, checked: Date.now() };
      return data;
    })().catch(() => state && fresh(state.ts) ? state.data : null).finally(() => { pending = null; });
    return pending;
  }
  function lookup(home, away, code, date, pool, kickoff) {
    if (!state || !fresh(state.ts)) return null;
    const key = pair(home, away);
    if (code == null && !date) return state.teams.get(key) || null;
    if (!date || code == null) return null;
    const matches = (pool ? [pool] : ["jingcai", "beidan"]).map(p => state.ids.get(ticket(date, p, code)))
      .filter(p => p && pair(p.home, p.away) === key && (!kickoff || !p.kickoff || p.kickoff === kickoff));
    return matches.length === 1 ? matches[0] : null;
  }
  function renderBadgeHtml(p) {
    if (!valid3(p?.probs)) return "";
    const top = Math.max(...p.probs);
    const values = labels().map((name, i) => '<span' + (p.probs[i] === top ? ' class="leading"' : '') + '>' + name + ' <b>' + p.probs[i].toFixed(1) + '%</b></span>').join('');
    const segments = p.probs.map(v => '<i style="flex:' + v + '"></i>').join('');
    return '<div class="aether-strip"><div class="fp-triplet">' + values + '</div><div class="fp-rail" aria-hidden="true">' + segments + '</div></div>';
  }
  function renderDetailCardHtml(p) {
    if (!valid3(p?.probs)) return "";
    const mg = p.market_gate || {}, av = p.availability || {}, u = p.uncertainty || {};
    const score = (Array.isArray(p.topScores) ? p.topScores : []).filter(v => Array.isArray(v) && pct(v[1]))
      .slice(0, 4).map(v => escape(v[0]) + ' <b>' + v[1] + '%</b>').join(' · ');
    const stamp = Number.isFinite(p.snapshotTime) ? new Date(p.snapshotTime + 28800000).toISOString().slice(5, 16).replace('T', ' ') : '';
    const stats = [[tr('进球强度 λ', 'Goal rates'), [p.lamH,p.lamA].every(Number.isFinite) ? p.lamH + ' : ' + p.lamA : null],
      [tr('大 2.5 球','Over 2.5'), pct(p.ou25) ? p.ou25 + '%' : null], [tr('双方进球','Both score'), pct(p.btts) ? p.btts + '%' : null]];
    const sub = p.submodels || {};
    const models = [['DC / Hawkes', sub.dc_hawkes], ['Glicko-2', sub.glicko2], [tr('表格模型','Tabular'), sub.tabular]].filter(x => valid3(x[1]));
    const spread = models.length > 1 ? Math.max(...[0,1,2].map(i => {
      const values = models.map(m => m[1][i]);
      return Math.max(...values) - Math.min(...values);
    })) : null;
    const row = (k,v) => '<div class="fp-line"><span>' + k + '</span><b>' + v + '</b></div>';
    const rq = p.rq;
    const rqLine = rq && Number.isFinite(rq.line) && valid3([rq.hw,rq.dr,rq.aw]) ? row(tr('让球','Handicap')+' ('+rq.line+')', [rq.hw,rq.dr,rq.aw].join('% / ')+'%') : '';
    return '<article class="card aether-card"><div class="fp-snapshot"><b>AETHER-Foot · ' + tr('赛前快照','Pre-match') + '</b><time>' + stamp + ' UTC+8</time></div>' +
      renderBadgeHtml(p) + '<div class="fp-metrics">' + stats.filter(x => x[1]).map(x => row(...x)).join('') + '</div>' +
      (score ? row(tr('常见比分','Top scores'),score) : '') + rqLine +
      '<p class="note">' + escape(u.confidence_label) + (spread == null ? '' : ' · ' + tr('子模型最大分歧 ','Largest model gap ') + spread.toFixed(1) + tr(' 个百分点',' pp')) + '</p>' +
      '<details><summary>' + tr('查看模型依据','Model inputs') + '</summary>' +
      (p.sharedForecast ? '<p class="note">' + tr('与竞足 ', 'Shared with Jingcai ') + escape(p.sharedForecast.code) + tr(' 共用胜平负预测，让球按本场计算。',' · handicap uses this fixture’s own line.') + '</p>' : '') +
      models.map(([name, v]) => row(name,v.join('% / ')+'%')).join('') +
      '<p class="note">' + escape(mg.signal || tr('未融合市场','No market signal')) + (mg.used_market && pct(mg.w_mkt * 100) ? ' · ' + tr('市场权重','Market weight ') + Math.round(mg.w_mkt*100) + '%' : '') + '</p>' +
      (av.applied ? '<p class="note">' + escape([av.home,av.away].filter(Boolean).join(' · ')) + '</p>' : '') +
      '<p class="note">' + tr('置信标签来自模型间分歧和样本信息，不代表命中率。下方本机模型独立计算，复盘沿用原记录。','Confidence is heuristic, not hit rate. Local forecasts and historical records are separate.') + '</p></details></article>';
  }
  global.AetherFoot = { load, lookup, renderBadgeHtml, renderDetailCardHtml };
})(window);
