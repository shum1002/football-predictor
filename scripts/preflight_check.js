#!/usr/bin/env node
/* ================================================================
 * 发布门禁 preflight_check —— 任何 index.html 改动推送前必须跑，退出码 0 才许推。
 * 背景：v83 的 SS_CACHE 跨 <script> 块重声明（SyntaxError）让整块函数未定义，
 *       竞猜/数据/预测三大板块全灭（F17–F19）。本脚本就是为杜绝这类事故而设。
 *
 * 用法：node scripts/preflight_check.js [--no-smoke]
 * 退出码：0 = 全部通过；1 = 有检查失败（禁止推送）；2 = 门禁自身运行异常。
 *
 * 检查项：
 *  1. 每个内联 <script> 块单独语法解析（vm.Script）
 *  2. 全部块合并解析 —— 跨块 let/const/class 重名会在此暴露（单块解析查不出）
 *  3. 函数引用完整性审计：被调用的全局名必须有定义（内置/浏览器 API 白名单除外），
 *     含 HTML 内联事件处理器（onclick=...）引用的函数
 *  4. 版本三处一致：index.html APP_VER == version.json == sw.js CACHE 后缀
 *  5. matches.json 可解析且结构完整
 *  6. jsdom 运行时冒烟：跑通初始化路径，断言四板块关键容器渲染非空/无报错
 *     （比赛列表 spinner 解除、数据联赛网格有卡片、竞猜表有场次、预测列表+首场可展开）
 * ================================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = path.resolve(__dirname, '..');
const NO_SMOKE = process.argv.includes('--no-smoke');
let failures = 0;
function report(ok, name, detail) {
  if (!ok) failures++;
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + String(detail).slice(0, 300) : ''));
}

/* ---------------- 0. 读取源文件 ---------------- */
const htmlPath = path.join(REPO, 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const blocks = [];
{
  const loaded = new Set();
  const re = /<script([^>]*)>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const srcM = m[1].match(/\bsrc=["']([^"']+)["']/);
    if (srcM) {
      const rel = srcM[1].replace(/^\.\//, '').split('?')[0];
      if (rel.startsWith('js/') && !rel.endsWith('zh_translator.js')) {
        loaded.add(rel);
        try { blocks.push(fs.readFileSync(path.join(REPO, rel), 'utf8')); } catch (e) {}
      }
    } else {
      blocks.push(m[2]);
    }
  }
  for (const lazyRel of ['js/data_leagues.js', 'js/predict_engine.js', 'js/views_news.js']) {
    if (!loaded.has(lazyRel)) {
      try { blocks.push(fs.readFileSync(path.join(REPO, lazyRel), 'utf8')); } catch (e) {}
    }
  }
}
let translatorSrc = '';
try { translatorSrc = fs.readFileSync(path.join(REPO, 'js', 'zh_translator.js'), 'utf8'); } catch (e) { /* 缺失时审计范围缩小 */ }

/* ---------------- 1. 单块语法解析 ---------------- */
blocks.forEach((b, i) => {
  try { new vm.Script(b, { filename: 'block_' + i + '.js' }); report(true, 'syntax block ' + i); }
  catch (e) { report(false, 'syntax block ' + i, e.message); }
});

const calcHtml = fs.readFileSync(path.join(REPO, 'calculator.html'), 'utf8');
for (const [name, src] of [
  ['calculator.html', [...calcHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n')],
  ['sw.js', fs.readFileSync(path.join(REPO, 'sw.js'), 'utf8')]
]) {
  try { new vm.Script(src, { filename: name }); report(true, 'syntax ' + name); }
  catch (e) { report(false, 'syntax ' + name, e.message); }
}

/* ---------------- 2. 合并解析（跨块词法冲突） ---------------- */
try {
  new vm.Script(blocks.join('\n;\n'), { filename: 'combined.js' });
  report(true, 'combined parse (no cross-block lexical redeclaration)');
} catch (e) {
  report(false, 'combined parse (cross-block lexical redeclaration?)', e.message);
}

/* ---------------- 3. 函数引用完整性审计 ---------------- */
/* 简易分词：抹掉注释、字符串与正则字面量内容，保留模板字符串 ${} 内的表达式代码。
 * 正则字面量用「上一显著字符」启发式识别——词典里带引号的队名、代码里的 /"/ 类正则
 * 都曾让朴素扫描器串位产生伪报，故必须处理。 */
function stripNoise(src) {
  let out = '', i = 0, n = src.length;
  const stack = [];
  let mode = 'code';
  let lastSig = ''; // 最后一个显著（非空白）输出字符
  const regexPrev = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^', '']);
  while (i < n) {
    const c = src[i], c2 = src[i + 1];
    if (mode === 'code') {
      if (c === '/' && c2 === '/') { mode = 'lc'; i += 2; continue; }
      if (c === '/' && c2 === '*') { mode = 'bc'; i += 2; continue; }
      if (c === '/' && regexPrev.has(lastSig)) { mode = 'rx'; i++; continue; }
      if (c === "'") { mode = 'sq'; i++; continue; }
      if (c === '"') { mode = 'dq'; i++; continue; }
      if (c === '`') { stack.push('tpl'); mode = 'tpl'; i++; continue; }
      if (c === '}' && stack.length && stack[stack.length - 1] === 'expr') { stack.pop(); mode = 'tpl'; out += c; lastSig = c; i++; continue; }
      out += c; if (!/\s/.test(c)) lastSig = c; i++; continue;
    }
    if (mode === 'rx') { // 正则字面量：跳过到未转义的 / （字符类内除外）
      if (c === '\\') { i += 2; continue; }
      if (c === '[') { mode = 'rxc'; i++; continue; }
      if (c === '/') { mode = 'code'; lastSig = '/'; i++; continue; }
      if (c === '\n') { mode = 'code'; continue; }
      i++; continue;
    }
    if (mode === 'rxc') { if (c === '\\') { i += 2; continue; } if (c === ']') mode = 'rx'; i++; continue; }
    if (mode === 'lc') { if (c === '\n') { mode = 'code'; out += c; } i++; continue; }
    if (mode === 'bc') { if (c === '*' && c2 === '/') { mode = 'code'; i += 2; } else i++; continue; }
    if (mode === 'sq' || mode === 'dq') {
      const q = mode === 'sq' ? "'" : '"';
      if (c === '\\') { i += 2; continue; }
      if (c === q) { mode = 'code'; lastSig = q; }
      i++; continue;
    }
    if (mode === 'tpl') {
      if (c === '\\') { i += 2; continue; }
      if (c === '`') { stack.pop(); mode = 'code'; lastSig = '`'; i++; continue; }
      if (c === '$' && c2 === '{') { stack.push('expr'); mode = 'code'; out += ' '; lastSig = ''; i += 2; continue; }
      i++; continue;
    }
  }
  return out;
}

const WHITELIST = new Set((
  'if for while switch catch return function new typeof do else in of delete void await yield instanceof async ' +
  'parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent encodeURI decodeURI ' +
  'setTimeout setInterval clearTimeout clearInterval requestAnimationFrame cancelAnimationFrame requestIdleCallback cancelIdleCallback ' +
  'fetch Response Request Headers alert confirm prompt Number String Boolean Array Object JSON Math Date Promise Map Set WeakMap WeakSet ' +
  'RegExp Error TypeError RangeError SyntaxError Symbol BigInt Intl URL URLSearchParams FormData Blob File FileReader ArrayBuffer DataView ' +
  'Uint8Array Uint8ClampedArray Uint16Array Uint32Array Int8Array Int16Array Int32Array Float32Array Float64Array BigInt64Array BigUint64Array ' +
  'Event CustomEvent KeyboardEvent MouseEvent TouchEvent AbortController DOMParser Image Audio Notification Worker SharedWorker ' +
  'queueMicrotask structuredClone atob btoa getComputedStyle matchMedia scrollTo scrollBy open close print postMessage ' +
  'addEventListener removeEventListener dispatchEvent undefined NaN Infinity globalThis ' +
  'rgba rgb hsl hsla url var calc linear-gradient radial-gradient translate scale rotate'
).split(/\s+/));

function auditRefs() {
  const sources = blocks.concat(translatorSrc ? [translatorSrc] : []);
  const defined = new Set();
  const defRes = [
    /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
    /(?:^|[;\n{,])\s*(?:var|let|const)\s+([A-Za-z_$][\w$]*)/g,
    /window\.([A-Za-z_$][\w$]*)\s*=/g,
    /(?<![\w$.])([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/g,
    /^\s+(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm, // 类/对象方法简写
    /\bclass\s+([A-Za-z_$][\w$]*)/g
  ];
  for (const s of sources) for (const re of defRes) { let m; while ((m = re.exec(s)) !== null) defined.add(m[1]); }
  // 解构声明：const [a, b] = ... / const {x, y: z} = ...
  for (const s of sources) {
    let m; const reD = /(?:var|let|const)\s*\[([^\]]*)\]/g;
    while ((m = reD.exec(s)) !== null) for (const p of m[1].split(',')) { const name = p.trim().split('=')[0].trim(); if (/^[A-Za-z_$][\w$]*$/.test(name)) defined.add(name); }
    const reO = /(?:var|let|const)\s*\{([^}]*)\}/g;
    while ((m = reO.exec(s)) !== null) for (const p of m[1].split(',')) { const name = (p.includes(':') ? p.split(':')[1] : p).trim().split('=')[0].trim(); if (/^[A-Za-z_$][\w$]*$/.test(name)) defined.add(name); }
  }
  // 形参名也视为已定义（_loadCacheJson 的 loader/okFn/setter 等局部名不是全局缺失；
  // 全局缺失与形参同名的极端情况由 jsdom 冒烟兜底）
  for (const s of sources) {
    const clean0 = stripNoise(s);
    let m; const reP = /(?:function\s*[A-Za-z_$]*\s*|catch\s*)\(([^)]*)\)/g;
    while ((m = reP.exec(clean0)) !== null) for (const p of m[1].split(',')) { const name = p.trim().split('=')[0].trim().replace(/^\.\.\./, ''); if (/^[A-Za-z_$][\w$]*$/.test(name)) defined.add(name); }
    const reA = /(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=>/g;
    while ((m = reA.exec(clean0)) !== null) defined.add(m[1]);
    const reB = /\(([^()]*)\)\s*=>/g;
    while ((m = reB.exec(clean0)) !== null) for (const p of m[1].split(',')) { const name = p.trim().split('=')[0].trim().replace(/^\.\.\./, '').replace(/^\{|\}$/g, ''); if (/^[A-Za-z_$][\w$]*$/.test(name)) defined.add(name); }
  }

  const called = new Map();
  const addCall = (name, where) => { if (!called.has(name)) called.set(name, where); };
  for (const s of sources) {
    const clean = stripNoise(s);
    let m; const re = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g;
    while ((m = re.exec(clean)) !== null) addCall(m[1], 'script');
  }
  // HTML 内联事件处理器：markup 原文整段取值；源码里只用严格的首个被调名模式
  // （普通引号形与 JS 字符串内的转义引号形），避免跨属性误抓
  const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
  for (const m of markup.matchAll(/\bon\w+="([^"]*)"/g)) {
    const clean = stripNoise(m[1]);
    let cm; const re = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g;
    while ((cm = re.exec(clean)) !== null) addCall(cm[1], 'inline-handler');
  }
  for (const s of sources) {
    for (const re of [/\bon\w+="\s*(?:return\s+)?([A-Za-z_$][\w$]*)\s*\(/g, /\bon\w+=\\"\s*(?:return\s+)?([A-Za-z_$][\w$]*)\s*\(/g]) {
      let m; while ((m = re.exec(s)) !== null) addCall(m[1], 'inline-handler');
    }
  }
  const undef = [...called.keys()].filter(n => !defined.has(n) && !WHITELIST.has(n));
  report(undef.length === 0, 'function reference integrity (' + called.size + ' called / ' + defined.size + ' defined)',
    undef.length ? 'undefined: ' + undef.join(', ') : '');
}
auditRefs();

/* ---------------- 4. 版本三处一致 ---------------- */
{
  const allSrc = html + '\n' + blocks.join('\n');
  const appVer = (allSrc.match(/const APP_VER\s*=\s*"([^"]+)"/) || [])[1];
  let vj = null; try { vj = JSON.parse(fs.readFileSync(path.join(REPO, 'version.json'), 'utf8')).v; } catch (e) {}
  const sw = fs.readFileSync(path.join(REPO, 'sw.js'), 'utf8');
  const swN = (sw.match(/football-predictor-v(\d+)/) || [])[1];
  const vN = appVer ? appVer.split('-')[1] : null;
  report(!!appVer && appVer === vj && swN === vN, 'version consistency (APP_VER/version.json/sw CACHE)',
    'APP_VER=' + appVer + ' version.json=' + vj + ' sw=v' + swN);
}

/* ---------------- 5. matches.json 结构 ---------------- */
let firstHome = null, matchCount = 0;
{
  try {
    const mj = JSON.parse(fs.readFileSync(path.join(REPO, 'matches.json'), 'utf8'));
    matchCount = (mj.matches || []).length;
    firstHome = mj.matches && mj.matches[0] && mj.matches[0].home;
    const ok = typeof mj.salesDate === 'string' && Array.isArray(mj.matches) &&
      mj.matches.every(m => m.code && m.home && m.away);
    report(ok, 'matches.json structure', 'salesDate=' + mj.salesDate + ' matches=' + matchCount);
  } catch (e) { report(false, 'matches.json structure', e.message); }
}

/* ---------------- 6. jsdom 四板块冒烟 ---------------- */
function loadJsdom() {
  try { return require('jsdom'); } catch (e) {}
  const alt = path.join(process.env.HOME || '', 'workspace/goals/github-500/hidden_files/preflight_env/node_modules/jsdom');
  try { return require(alt); } catch (e) {}
  return null;
}

async function smoke() {
  const jsdom = loadJsdom();
  if (!jsdom) { report(false, 'jsdom smoke', 'jsdom not installed (see GOAL.md 发布门禁 for env path)'); return; }
  // 页面顶层 async 调用（如 loadToday）在浏览器里抛错只是未处理 rejection；
  // 在 Node 里默认会打崩进程。接住并计入失败，保证报告完整输出。
  const unhandled = [];
  process.on('unhandledRejection', e => unhandled.push(String((e && e.message) || e)));
  const { JSDOM, ResourceLoader, VirtualConsole } = jsdom;
  const repoFile = rel => { try { return fs.readFileSync(path.join(REPO, rel), 'utf8'); } catch (e) { return null; } };
  class Loader extends ResourceLoader {
    fetch(url) {
      const m = url.match(/football-predictor\/([^?]+)/);
      if (m) { const c = repoFile(m[1]); if (c !== null) return Promise.resolve(Buffer.from(c)); }
      return Promise.resolve(Buffer.from(''));
    }
  }
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push('jsdomError: ' + ((e.detail && e.detail.message) || e.message)));
  const dom = new JSDOM(html, {
    url: 'https://shum1002.github.io/football-predictor/',
    runScripts: 'dangerously', resources: new Loader(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(window) {
      window.fetch = input => {
        const raw = typeof input === 'string' ? input : (input && input.url) || '';
        let rel = null;
        const cdn = raw.match(/cdn\.jsdelivr\.net\/gh\/shum1002\/football-predictor@main\/(.+)$/);
        if (cdn) rel = cdn[1].split('?')[0];
        else if (!/^https?:\/\//.test(raw)) rel = raw.replace(/^\.\//, '').split('?')[0];
        else if (raw.startsWith('https://shum1002.github.io/football-predictor/')) rel = raw.slice(43).split('?')[0];
        const mk = (body, ok, status) => ({ ok, status, headers: { get: () => null }, json: async () => JSON.parse(body), text: async () => body, clone() { return this; } });
        if (rel !== null) { const c = repoFile(rel === '' ? 'index.html' : rel); return Promise.resolve(c !== null ? mk(c, true, 200) : mk('{}', false, 404)); }
        if (/espn/.test(raw)) return Promise.resolve(mk('{"events":[],"leagues":[]}', true, 200));
        if (/bzzoiro/.test(raw)) return Promise.resolve(mk('{}', true, 200));
        return Promise.reject(new TypeError('preflight: external fetch blocked'));
      };
      window.matchMedia = q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
      window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
      window.scrollTo = () => {};
      window.requestIdleCallback = cb => setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 }), 0);
      window.cancelIdleCallback = id => clearTimeout(id);
      const grad = { addColorStop() {} };
      window.HTMLCanvasElement.prototype.getContext = function () {
        return new Proxy({}, { get: (t, k) => {
          if (k === 'canvas') return this;
          if (k === 'measureText') return () => ({ width: 0 });
          if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => grad;
          if (k === 'getImageData') return () => ({ data: [] });
          return () => {};
        }, set: () => true });
      };
      window.addEventListener('error', e => errors.push('window.onerror: ' + e.message));
    }
  });
  const { window } = dom;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const $ = id => window.document.getElementById(id);
  const hasSpin = el => !!(el && el.querySelector('.spin'));
  const waitFor = async (fn, cap) => { let w = 0; while (w < cap) { if (fn()) return true; await sleep(500); w += 500; } return fn(); };

  await waitFor(() => { const g = $('leagueGrid'), lv = $('liveList'), td = $('todayList'); return g && g.children.length > 0 && lv && !hasSpin(lv) && td && !hasSpin(td); }, 30000);

  for (const fn of ['loadCrosscheckCache', 'renderRegions', 'openLeague', 'loadJingcai', 'loadPredictHub', 'loadLive', 'loadToday', 'showView', 'predictJC'])
    report(typeof window[fn] === 'function', 'smoke: global fn ' + fn, typeof window[fn]);

  const grid = $('leagueGrid');
  report(!!(grid && grid.children.length >= 10), 'smoke: 数据 leagueGrid non-empty', grid ? 'children=' + grid.children.length : 'missing');
  const lv = $('liveList'), td = $('todayList');
  report(!!(lv && !hasSpin(lv) && !/加载失败/.test(lv.innerHTML)), 'smoke: 比赛 liveList resolved');
  report(!!(td && !hasSpin(td) && !/加载失败/.test(td.innerHTML)), 'smoke: 比赛 todayList resolved');

  window.showView('jingcai');
  await waitFor(() => { const b = $('jcBody'); return b && !hasSpin(b); }, 20000);
  const jc = $('jcBody');
  report(!!(jc && !/加载失败/.test(jc.innerHTML) && (!firstHome || jc.innerHTML.includes(firstHome))),
    'smoke: 竞猜 jcBody renders fixtures', jc ? 'len=' + jc.innerHTML.length : 'missing');

  window.showView('predict');
  await waitFor(() => { const b = $('jcPredictList'); return b && !hasSpin(b); }, 20000);
  const pl = $('jcPredictList');
  report(!!(pl && pl.innerHTML.length > 100 && (!firstHome || pl.innerHTML.includes(firstHome))),
    'smoke: 预测 jcPredictList renders fixtures', pl ? 'len=' + pl.innerHTML.length : 'missing');
  if (typeof window.predictJC === 'function' && pl) {
    window.predictJC(0);
    await waitFor(() => { const s = $('jcpSlot0') || $('jcPredictOut'); return s && s.textContent.length > 80; }, 20000);
    const s = $('jcpSlot0') || $('jcPredictOut');
    report(!!(s && /%/.test(s.textContent)), 'smoke: 预测 first fixture expandable', s ? 'len=' + s.textContent.length : 'missing');
  }

  if (grid && grid.children.length) {
    const first = window.document.querySelector('#leagueGrid [onclick]');
    if (first) {
      first.click();
      await waitFor(() => { const d = $('leagueDetail'); return d && !hasSpin(d) && d.innerHTML.length > 100; }, 20000);
      const det = $('leagueDetail');
      report(!!(det && det.innerHTML.length > 100), 'smoke: 数据 openLeague detail renders', det ? 'len=' + det.innerHTML.length : 'missing');
    }
  }
  // 新闻接口按联赛返回一条独有文章和一条跨联赛文章；不需要外网或真实授权。
  const baseFetch = window.fetch;
  window.fetch = async url => {
    const match = String(url).match(/soccer\/([a-z.0-9]+)\/news\?/);
    if (!match) return baseFetch(url);
    return { ok: true, json: async () => ({ articles: [
      { id: match[1], headline: match[1] }, { id: 'shared', headline: 'Shared story' }
    ] }) };
  };
  await window.ensureNewsModule();
  const newsFetch = window.fetch;
  const originalBreaking = window.FootballIntel.getAllBreakingNews;
  window.FootballIntel.getAllBreakingNews = () => [{ teamZh: 'Home', title: 'Local update', source: 'Test' }];
  window.fetch = async url => {
    if (String(url).includes('/news?')) throw new TypeError('Offline');
    return baseFetch(url);
  };
  await window.loadNews(true);
  report($('newsList').textContent.includes('Local update') && !!$('newsList').querySelector('button'),
    'smoke: news falls back to local intel with retry');
  window.FootballIntel.getAllBreakingNews = originalBreaking;
  window.fetch = newsFetch;
  await window.loadNews(true);
  const cards = () => $('newsList').querySelectorAll('.newscard');
  report(cards().length === 7, 'smoke: all news renders and deduplicates');
  const laLiga = $('newsFilter').querySelector('[data-nlg="西甲"]');
  laLiga.click();
  report(laLiga.classList.contains('on') && cards().length === 2 && $('newsList').textContent.includes('esp.1'),
    'smoke: league-specific and shared news remain visible');
  window.fetch = baseFetch;

  const now = Date.parse('2026-12-26T12:00:00+08:00');
  const inWindow = (ko, st) => window.inTodayWindow({ dataset: { ko: Date.parse(ko + '+08:00'), st } }, now);
  report(inWindow('2026-12-26T23:59', 'sched') && !inWindow('2026-12-27T00:00', 'sched') &&
    !inWindow('2026-12-26T11:59', 'sched') && inWindow('2026-12-26T00:00', 'done') &&
    !inWindow('2026-12-25T23:59', 'done') && !inWindow('2026-12-26T13:00', 'done'),
    'smoke: Beijing fixture and result boundaries');
  const intel = window.FootballIntel;
  const originalTeamIntel = intel.getTeamIntel;
  intel.getTeamIntel = name => ({ activeInjuries: name === 'Injured' ? [{}] : [] });
  lv.innerHTML = ['Injured', 'Other'].map(team => `<div class="ls-card" data-st="live" data-th="${team}" data-ta="Away"></div>`).join('');
  $('lfIntel').click();
  report(lv.children[0].style.display !== 'none' && lv.children[1].style.display === 'none', 'smoke: injury filter hides unrelated cards');
  intel.getTeamIntel = originalTeamIntel;
  $('lfAll').click();
  for (const invalid of ['', '-1']) {
    $('pHomeGF').value = invalid;
    await window.runCustomPredict();
    report($('customOut').textContent.includes('请输入') && !$('customOut').textContent.includes('%'),
      'smoke: invalid prediction rate rejected ' + JSON.stringify(invalid));
  }
  $('pHomeGF').value = '0';
  await window.runCustomPredict();
  report($('customOut').textContent.includes('%'), 'smoke: zero is a valid rate');

  const calculator = new JSDOM(calcHtml, {
    url: 'https://example.org/calculator.html', runScripts: 'dangerously', virtualConsole: vc,
    beforeParse(win) { win.fetch = async () => ({ ok: false, status: 503 }); }
  });
  const w = calculator.window, field = id => w.document.getElementById(id).textContent;
  try {
    await sleep(10);
    report(!w.document.querySelector('#matchList .match') && field('datebar').includes('无法加载'), 'smoke: no sample fixtures after network error');
    const source = { dateLabel: 'Day 1', matches: [2, 3, 4].map((odd, i) => ({
      code: 'M' + i, home: 'Home' + i, away: 'Away', spf: [odd, 5, 6], rqspf: [2, 3, 4], tg: { '1': 4 }
    })) };
    w.applyData(source); w.render();
    for (let i = 0; i < 3; i++) w.togglePick(i, 'h');
    w.togglePick(0, 'd');
    w.document.querySelector('[data-pass="free"]').click();
    report(field('mLines') === '5' && field('mCost') === '10.00' && field('mBest') === '94.00' && field('mWorst') === '52.00',
      'smoke: multi-choice 3 choose 2 totals');
    w.stepFree(1); w.togglePick(2, 'h');
    report(field('freeNVal') === '2' && field('mLines') === '2', 'smoke: free pass clamps on deselection');
    w.setPlay('tg'); w.setXOdd(0, '1', '7'); w.applyData(source); w.render();
    report(field('mBest') === '14.00', 'smoke: manual correction survives unchanged odds');
    source.matches[0].tg['1'] = 6; w.applyData(source); w.render();
    report(field('mBest') === '12.00', 'smoke: fresh odds replace stale manual value');
    source.matches[0].home = 'New team'; w.applyData(source); w.render();
    report(field('selCount') === '0', 'smoke: reused match code does not inherit previous selections');
  } finally { w.close(); }
  await sleep(1000); // 让初始化期迟到的 rejection 落地
  report(unhandled.length === 0, 'smoke: no unhandled promise rejections', unhandled.slice(0, 2).join(' ;; '));
  report(errors.length === 0, 'smoke: zero runtime errors', errors.slice(0, 3).join(' ;; '));
  window.close();
}

/* ---------------- 7. 不可修改最底层核心逻辑校验 (LOCKED CORE) ---------------- */
{
  const appCore = (() => { try { return fs.readFileSync(path.join(REPO, 'js', 'app_core.js'), 'utf8'); } catch (e) { return ''; } })();
  const hasLockedConst = /const CORE_IMMUTABLE_RULES\s*=\s*Object\.freeze/.test(appCore);
  const hasTierSort = /cardLotteryTier\(a\)\s*-\s*cardLotteryTier\(b\)/.test(appCore) && /"jc\+bd"/.test(appCore);
  const hasTodayModes = /sortTodayChronologically/.test(appCore) && /setTodaySub/.test(appCore) && /TODAY_SUB\s*===\s*"done"/.test(appCore);
  const hasAutoFetch = /fetchLiveExtra/.test(appCore) && /fetchLeisuDs/.test(appCore);
  report(hasLockedConst && hasTierSort && hasTodayModes && hasAutoFetch, 'locked core: js/app_core.js immutable rules intact');

  const requiredFiles = [
    'CORE_RULES_LOCKED.md',
    'model_params.json',
    'scripts/live_cross_check.py',
    'scripts/daily_coverage_check.py',
    'scripts/hourly_site_autofix.py',
    'scripts/gen_predictions.py',
    'scripts/gen_live_predictions.py',
    'scripts/autonomous_model_optimizer.py',
    '.github/workflows/live-cross-check.yml',
    '.github/workflows/daily-coverage-check.yml',
    '.github/workflows/hourly-autofix.yml'
  ];
  const missing = requiredFiles.filter(f => !fs.existsSync(path.join(REPO, f)));
  report(missing.length === 0, 'locked core: autonomous scripts & workflows present', missing.length ? 'missing: ' + missing.join(', ') : 'all ' + requiredFiles.length + ' present');
}

(async () => {
  if (!NO_SMOKE) { try { await smoke(); } catch (e) { report(false, 'jsdom smoke harness', e.message); } }
  console.log('== PREFLIGHT ' + (failures ? 'FAILED (' + failures + ')' : 'ALL PASSED') + ' ==');
  process.exit(failures ? 1 : 0);
})();
