/* ============================================================
 * views_xg.js  v200  深度比赛数据
 *  1) ESPN 官方 summary 内的真实预期进球 xG（免密钥、GitHub Pages 直连可用）
 *     —— ESPN 把 xG 放在 leaders 球员/门将统计里：
 *        某队门将的 expectedGoalsConceded(xGC) ≈ 对手全队 xG，据此换算双方团队 xG。
 *  2) 射门图 / 射门密度热力图（SVG），数据走适配层：
 *        Cloudflare 代理(/api/football/shots) 或 静态 data/shots/{event}.json；
 *        两源都没有时不渲染任何占位，避免出现“空卡片”。
 *  本文件为经典脚本，全部挂全局函数，供 app_core.openEspnMatch 与内联事件调用。
 * ============================================================ */
'use strict';

var XG_PITCH_W = 68, XG_PITCH_H = 105;

function xgEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function xgNum(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
function xgNormName(s) {
  return String(s || '').toLowerCase()
    .replace(/\b(fc|afc|cf|sc|ac|ssc|calcio|club|de|the|town|city|united|utd)\b/g, '')
    .replace(/[^a-z0-9一-鿿]+/g, '').trim();
}

/* ---------- 1. 从 ESPN summary 提取双方团队 xG ---------- */
function espnExtractXg(j, homeComp, awayComp) {
  try {
    if (!j || !Array.isArray(j.leaders) || j.leaders.length < 2) return null;
    const homeId = homeComp && homeComp.team && homeComp.team.id != null ? String(homeComp.team.id) : null;
    const awayId = awayComp && awayComp.team && awayComp.team.id != null ? String(awayComp.team.id) : null;
    const homeName = homeComp && homeComp.team ? homeComp.team.displayName : '';
    const awayName = awayComp && awayComp.team ? awayComp.team.displayName : '';

    const gkXgc = {};   // 本队门将预期失球 ≈ 对手 xG
    const playerXg = []; // 球员射门领袖 xG（亮点）
    j.leaders.forEach(function (block) {
      if (!block || !block.team) return;
      const tid = block.team.id != null ? String(block.team.id) : ('name:' + xgNormName(block.team.displayName));
      (block.leaders || []).forEach(function (group) {
        const entries = (group && Array.isArray(group.leaders) && group.leaders.length) ? group.leaders : (group ? [group] : []);
        entries.forEach(function (e) {
          if (!e || !Array.isArray(e.statistics)) return;
          e.statistics.forEach(function (st) {
            if (!st) return;
            if (st.name === 'expectedGoalsConceded') {
              const v = xgNum(st.value != null ? st.value : st.displayValue);
              if (v != null) gkXgc[tid] = v;
            } else if (st.name === 'expectedGoals') {
              const v = xgNum(st.value != null ? st.value : st.displayValue);
              if (v != null && e.athlete && e.athlete.displayName) {
                playerXg.push({ tid: tid, name: e.athlete.displayName, xg: v });
              }
            }
          });
        });
      });
    });

    const keyOf = function (id, name) { return id != null ? String(id) : ('name:' + xgNormName(name)); };
    // 主队 xG = 客队门将 xGC；客队 xG = 主队门将 xGC
    let homeXg = gkXgc[keyOf(awayId, awayName)];
    let awayXg = gkXgc[keyOf(homeId, homeName)];
    // ID 对不上时，按 block 顺序兜底（ESPN 固定主前客后）
    if (homeXg == null && awayXg == null) {
      const vals = j.leaders.map(function (b) {
        let x = null;
        try {
          (b.leaders || []).forEach(function (g) {
            const es = (g && g.leaders) || (g ? [g] : []);
            es.forEach(function (e) {
              (e.statistics || []).forEach(function (s) { if (s && s.name === 'expectedGoalsConceded') x = xgNum(s.value); });
            });
          });
        } catch (e) {}
        return x;
      });
      // vals[0]=主队门将xGC(=客队xG)，vals[1]=客队门将xGC(=主队xG)
      if (vals[0] != null) awayXg = vals[0];
      if (vals[1] != null) homeXg = vals[1];
    }
    if (homeXg == null && awayXg == null) return null;

    const hScore = xgNum(homeComp && homeComp.score);
    const aScore = xgNum(awayComp && awayComp.score);
    return {
      homeXg: homeXg, awayXg: awayXg,
      homeScore: hScore, awayScore: aScore,
      homeName: homeName, awayName: awayName,
      players: playerXg
    };
  } catch (e) { return null; }
}

function xgFmt(v) { return v == null ? '–' : (Math.round(v * 100) / 100).toFixed(2); }

/* ---------- xG 对比卡 HTML（无数据返回空串） ---------- */
function espnXgCardHtml(j, h, a) {
  const x = espnExtractXg(j, h, a);
  if (!x) return '';
  const max = Math.max(x.homeXg || 0, x.awayXg || 0, 0.2);
  const hp = Math.max(4, Math.round(((x.homeXg || 0) / max) * 100));
  const ap = Math.max(4, Math.round(((x.awayXg || 0) / max) * 100));
  const delta = function (goals, xg) {
    if (goals == null || xg == null) return '';
    const d = goals - xg;
    if (Math.abs(d) < 0.25) return '<span class="xg-delta flat">机会与进球基本匹配</span>';
    if (d > 0) return '<span class="xg-delta over">终结高效 +' + d.toFixed(2) + '</span>';
    return '<span class="xg-delta under">浪费机会 ' + d.toFixed(2) + '</span>';
  };
  const row = function (side, name, xg, pct, score) {
    const cls = side === 'home' ? 'hm' : 'aw';
    return '<div class="xg-row">' +
      '<div class="xg-top"><span class="xg-name">' + xgEsc(name || (side === 'home' ? '主队' : '客队')) + '</span>' +
      '<span class="xg-val"><b>' + xgFmt(xg) + '</b><i>xG</i>' + (score != null ? '<em>' + score + ' 球</em>' : '') + '</span></div>' +
      '<div class="xg-track"><span class="xg-fill ' + cls + '" style="width:' + pct + '%"></span></div>' +
      '<div class="xg-sub">' + delta(score, xg) + '</div>' +
    '</div>';
  };
  return '<div class="card xgcard">' +
    '<h3>预期进球 xG <span class="xg-src">ESPN 官方数据</span></h3>' +
    '<div class="xg-grid">' +
      row('home', x.homeName, x.homeXg, hp, x.homeScore) +
      row('away', x.awayName, x.awayXg, ap, x.awayScore) +
    '</div>' +
    '<div class="xg-note">xG 衡量每次射门的进球概率总和，反映真实机会质量；本卡由 ESPN 门将预期失球(xGC)换算双方团队 xG，与实际比分不同属正常。</div>' +
  '</div>';
}

/* ============================================================
 * 2) 射门图 / 热力图
 * ============================================================ */

/* 适配层：按优先级取标准化射门数据；全部失败返回 null（调用方不渲染卡片） */
async function shotLoadData(eventId, slug, ctx) {
  const candidates = [];
  // ① Cloudflare Pages Functions / Workers 代理（window.FP_API_BASE 或 localStorage.fp3_api_base 配置，或 pages.dev 同源 /api）
  let lsBase = '';
  try { lsBase = localStorage.getItem('fp3_api_base') || ''; } catch (e) {}
  const apiBase = ((typeof window !== 'undefined' && window.FP_API_BASE) || lsBase || '').replace(/\/$/, '');
  if (apiBase || location.protocol === 'https:' && /\.pages\.dev$/.test(location.hostname)) {
    const base = apiBase || '';
    candidates.push(base + '/api/football/shots?event=' + encodeURIComponent(eventId) + '&slug=' + encodeURIComponent(slug || '') +
      '&home=' + encodeURIComponent((ctx && ctx.homeName) || '') + '&away=' + encodeURIComponent((ctx && ctx.awayName) || '') +
      '&date=' + encodeURIComponent((ctx && ctx.date) || ''));
  }
  // ② GitHub Actions 预取并提交的静态 JSON（data/shots/{event}.json）
  const dataBase = (typeof dynUrl === 'function') ? dynUrl('') : '';
  candidates.push(dataBase + 'data/shots/' + encodeURIComponent(eventId) + '.json');

  for (const u of candidates) {
    try {
      const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      const tm = ctrl ? setTimeout(function () { ctrl.abort(); }, 6500) : null;
      const r = await fetch(u, ctrl ? { signal: ctrl.signal } : {});
      if (tm) clearTimeout(tm);
      if (!r.ok) continue;
      const j = await r.json();
      const norm = shotNormalize(j, ctx);
      if (norm && Array.isArray(norm.shots) && norm.shots.length) return norm;
    } catch (e) { /* 尝试下一个源 */ }
  }
  return null;
}

/* 把各源数据统一为 {homeName,awayName,homeXg,awayXg,shots:[{team,px,py,xg,result,minute,player}]}
 * 球场坐标系统一为竖场：宽 68、长 105；主队攻上方球门(y=0)，客队攻下方球门(y=105)。 */
function shotNormalize(j, ctx) {
  if (!j || typeof j !== 'object') return null;
  const out = {
    source: j.source || 'unknown',
    homeName: j.homeName || (ctx && ctx.homeName) || '主队',
    awayName: j.awayName || (ctx && ctx.awayName) || '客队',
    homeXg: xgNum(j.homeXg), awayXg: xgNum(j.awayXg),
    shots: []
  };
  const raw = Array.isArray(j.shots) ? j.shots : (Array.isArray(j.items) ? j.items : []);
  raw.forEach(function (s) {
    if (!s || typeof s !== 'object') return;
    let px = xgNum(s.px), py = xgNum(s.py);
    if (px == null || py == null) {
      const x = xgNum(s.x != null ? s.x : (s.coords && s.coords.x));
      const y = xgNum(s.y != null ? s.y : (s.coords && s.coords.y));
      if (x == null || y == null) return;
      // 0..100 归一化坐标：x 视为横向(宽)，y 视为纵向(长)
      px = (x / 100) * XG_PITCH_W; py = (y / 100) * XG_PITCH_H;
    }
    px = Math.max(0, Math.min(XG_PITCH_W, px));
    py = Math.max(0, Math.min(XG_PITCH_H, py));
    const team = (s.team === 'away' || s.side === 'away' || s.isHome === false) ? 'away' : 'home';
    out.shots.push({
      team: team, px: px, py: py,
      xg: xgNum(s.xg != null ? s.xg : s.expectedGoals) || 0,
      result: String(s.result || s.type || s.outcome || 'off').toLowerCase(),
      minute: s.minute || s.time || '',
      player: s.player || s.name || ''
    });
  });
  return out.shots.length ? out : null;
}

function shotResultKind(r) {
  r = String(r || '').toLowerCase();
  if (/goal|own|penalty-goal|score/.test(r)) return 'goal';
  if (/saved|on.?target|on_target|ontarget/.test(r)) return 'on';
  if (/block/.test(r)) return 'blocked';
  if (/post|bar|wood/.test(r)) return 'post';
  return 'off'; // miss / off target
}
function shotColor(kind) {
  return kind === 'goal' ? '#34d399' : kind === 'on' ? '#38bdf8' : kind === 'blocked' ? '#fbbf24' : kind === 'post' ? '#c084fc' : '#94a3b8';
}

function shotMapCardHtml(eventId) {
  return '<div class="card sm-card" id="shotmap-card-' + xgEsc(eventId) + '" style="display:none">' +
    '<h3>射门图 · 热力图 <span class="xg-src">深度数据</span>' +
      '<button class="sm-heatbtn" id="smHeatBtn-' + xgEsc(eventId) + '" onclick="shotToggleHeat(\'' + xgEsc(eventId) + '\')">🔥 热力层</button>' +
    '</h3>' +
    '<div id="shotmap-body-' + xgEsc(eventId) + '" class="sm-body"><div class="spin">正在加载射门数据…</div></div>' +
  '</div>';
}

function shotMapSvg(d, eventId) {
  const W = XG_PITCH_W, H = XG_PITCH_H;
  const line = 'rgba(255,255,255,.55)', lw = 0.35;
  // 球场线（竖场）
  const pitch =
    '<rect x="0" y="0" width="' + W + '" height="' + H + '" rx="2.2" fill="url(#smGrass-' + eventId + ')"/>' +
    '<g fill="none" stroke="' + line + '" stroke-width="' + lw + '">' +
      '<rect x="0.4" y="0.4" width="' + (W - 0.8) + '" height="' + (H - 0.8) + '" rx="1.6"/>' +
      '<line x1="0" y1="' + (H / 2) + '" x2="' + W + '" y2="' + (H / 2) + '"/>' +
      '<circle cx="' + (W / 2) + '" cy="' + (H / 2) + '" r="9.15"/>' +
      '<circle cx="' + (W / 2) + '" cy="' + (H / 2) + '" r="0.5" fill="' + line + '"/>' +
      // 上方禁区（主队攻）
      '<rect x="' + ((W - 40.3) / 2) + '" y="0.4" width="40.3" height="16.5"/>' +
      '<rect x="' + ((W - 18.3) / 2) + '" y="0.4" width="18.3" height="5.5"/>' +
      '<circle cx="' + (W / 2) + '" cy="11" r="0.5" fill="' + line + '"/>' +
      '<path d="M ' + (W / 2 - 8) + ' 16.9 A 9.15 9.15 0 0 0 ' + (W / 2 + 8) + ' 16.9"/>' +
      // 下方禁区（客队攻）
      '<rect x="' + ((W - 40.3) / 2) + '" y="' + (H - 16.9) + '" width="40.3" height="16.5"/>' +
      '<rect x="' + ((W - 18.3) / 2) + '" y="' + (H - 5.9) + '" width="18.3" height="5.5"/>' +
      '<circle cx="' + (W / 2) + '" cy="' + (H - 11) + '" r="0.5" fill="' + line + '"/>' +
      '<path d="M ' + (W / 2 - 8) + ' ' + (H - 16.9) + ' A 9.15 9.15 0 0 1 ' + (W / 2 + 8) + ' ' + (H - 16.9) + '"/>' +
    '</g>';

  // 热力层（模糊光斑）
  let heat = '<g id="smHeat-' + eventId + '" style="display:none">';
  d.shots.forEach(function (s) {
    const r = 4 + (s.xg || 0.05) * 26;
    const col = s.team === 'home' ? '56,189,248' : '251,113,133';
    heat += '<circle cx="' + s.px + '" cy="' + s.py + '" r="' + r + '" fill="rgba(' + col + ',.30)" filter="url(#smBlur-' + eventId + ')"/>';
  });
  heat += '</g>';

  // 射门点
  let pts = '<g>';
  d.shots.forEach(function (s, i) {
    const kind = shotResultKind(s.result);
    const col = shotColor(kind);
    const r = Math.max(1.1, Math.min(3.4, 1.1 + (s.xg || 0.05) * 7));
    const tip = xgEsc((s.minute ? s.minute + "′ " : "") + (s.player || "") + " · " + kind + (s.xg ? " · xG " + s.xg.toFixed(2) : ""));
    pts += '<circle cx="' + s.px + '" cy="' + s.py + '" r="' + (r + 0.5) + '" fill="rgba(0,0,0,.35)"/>' +
           '<circle class="sm-shot" data-i="' + i + '" cx="' + s.px + '" cy="' + s.py + '" r="' + r + '" fill="' + col + '" stroke="#0b1220" stroke-width="0.35">' +
             '<title>' + tip + '</title>' +
           '</circle>';
  });
  pts += '</g>';

  const legend =
    '<div class="sm-legend">' +
      '<span><i style="background:#34d399"></i>进球</span>' +
      '<span><i style="background:#38bdf8"></i>射正/扑救</span>' +
      '<span><i style="background:#94a3b8"></i>射偏</span>' +
      '<span><i style="background:#fbbf24"></i>被挡</span>' +
      '<span class="sm-team-h">● ' + xgEsc(d.homeName) + '（上）</span>' +
      '<span class="sm-team-a">● ' + xgEsc(d.awayName) + '（下）</span>' +
    '</div>';

  return '<svg class="sm-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="射门图">' +
      '<defs>' +
        '<linearGradient id="smGrass-' + eventId + '" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0" stop-color="#0e3a2f"/><stop offset=".5" stop-color="#0c3329"/><stop offset="1" stop-color="#0e3a2f"/>' +
        '</linearGradient>' +
        '<filter id="smBlur-' + eventId + '" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="2.4"/></filter>' +
      '</defs>' + pitch + heat + pts +
    '</svg>' + legend;
}

var SM_HEAT_ON = {};
function shotToggleHeat(eventId) {
  const g = document.getElementById('smHeat-' + eventId);
  const btn = document.getElementById('smHeatBtn-' + eventId);
  if (!g) return;
  SM_HEAT_ON[eventId] = !SM_HEAT_ON[eventId];
  g.style.display = SM_HEAT_ON[eventId] ? '' : 'none';
  if (btn) btn.classList.toggle('on', !!SM_HEAT_ON[eventId]);
}

/* openEspnMatch 渲染后调用：有数据才显示卡片，无数据直接移除插槽 */
async function initShotMapSlot(eventId, slug, ctx) {
  const card = document.getElementById('shotmap-card-' + eventId);
  const body = document.getElementById('shotmap-body-' + eventId);
  if (!card || !body) return;
  const data = await shotLoadData(eventId, slug, ctx);
  if (!data) { card.remove(); return; }
  body.innerHTML = shotMapSvg(data, eventId);
  if (data.homeXg != null || data.awayXg != null) {
    const sum = '<div class="sm-xg">全队 xG：<b>' + xgFmt(data.homeXg) + '</b> ' + xgEsc(data.homeName) +
      '　vs　' + xgEsc(data.awayName) + ' <b>' + xgFmt(data.awayXg) + '</b></div>';
    body.insertAdjacentHTML('afterbegin', sum);
  }
  card.style.display = '';
}
