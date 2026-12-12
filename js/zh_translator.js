/**
 * 足球联赛 & 球队中文名锁死模块
 * 功能：
 * 1. 强制默认语言锁定为中文 ('zh')
 * 2. 优先通过 league_id / team_id 精确映射，彻底避免同名联赛串台（如意乙 vs 巴乙）
 * 3. 未命中 ID 时，自动清洗英文队名（去 FC/SC/CF/FK/符号/连字符）后再查兜底词库
 */

class FootballZhTranslator {
  constructor(dictUrl = './data/zh_dict.json') {
    this.dictUrl = dictUrl;
    this.dict = {
      leagues_by_id: {},
      leagues_by_name: {},
      teams_by_id: {},
      teams_by_name: {}
    };
    this.loaded = false;
    this.lockDefaultZh();
  }

  lockDefaultZh() {
    try {
      localStorage.setItem('app_lang', 'zh');
      document.documentElement.lang = 'zh-CN';
    } catch (e) {
      // 忽略隐私模式下 localStorage 不可用的情况
    }
  }

  async init() {
    if (this.loaded) return this.dict;
    try {
      const cacheBuster = Math.floor(Date.now() / (1000 * 60 * 30));
      /* v153：同源优先（2 秒超时），失败再回退 jsDelivr CDN，避免冷启动卡 4 秒 */
      let res = null;
      try {
        const ctl = new AbortController();
        const tm = setTimeout(() => ctl.abort(), 2000);
        res = await fetch(`${this.dictUrl}?v=${cacheBuster}`, { signal: ctl.signal });
        clearTimeout(tm);
        if (!res.ok) res = null;
      } catch (e) { res = null; }
      if (!res) {
        const ctl2 = new AbortController();
        const tm2 = setTimeout(() => ctl2.abort(), 2500);
        res = await fetch('https://cdn.jsdelivr.net/gh/shum1002/football-predictor@main/data/zh_dict.json', { signal: ctl2.signal });
        clearTimeout(tm2);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      this.dict = {
        leagues_by_id: data.leagues_by_id || {},
        leagues_by_name: data.leagues_by_name || {},
        teams_by_id: data.teams_by_id || {},
        teams_by_name: data.teams_by_name || {}
      };
      this.loaded = true;
    } catch (err) {
      console.error('[FootballZhTranslator] 词库加载失败:', err);
    }
    return this.dict;
  }

  normalizeName(name) {
    if (!name || typeof name !== 'string') return '';
    return name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\./g, '')
      .replace(/[\-_'"/()]/g, ' ')
      .replace(/\b(fc|sc|cf|cd|ac|as|fk|sk|bk|if|ik|sv|ud|sd|rc|ca|cs|ss|us|uc|afc|sad|club|deportivo|futebol|futbol|sport|calcio)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  getLeagueName(leagueId, fallbackName = '') {
    const idKey = String(leagueId || '').trim().toLowerCase();
    if (idKey && this.dict.leagues_by_id[idKey]) {
      return this.dict.leagues_by_id[idKey];
    }

    const rawLower = String(fallbackName || '').trim().toLowerCase();
    if (rawLower && this.dict.leagues_by_name[rawLower]) {
      return this.dict.leagues_by_name[rawLower];
    }

    const cleaned = this.normalizeName(fallbackName);
    if (cleaned && this.dict.leagues_by_name[cleaned]) {
      return this.dict.leagues_by_name[cleaned];
    }

    return fallbackName;
  }

  getTeamName(teamId, fallbackName = '') {
    const idKey = String(teamId || '').trim();
    if (idKey && this.dict.teams_by_id[idKey]) {
      return this.dict.teams_by_id[idKey];
    }

    const rawLower = String(fallbackName || '').trim().toLowerCase();
    if (rawLower && this.dict.teams_by_name[rawLower]) {
      return this.dict.teams_by_name[rawLower];
    }

    const cleaned = this.normalizeName(fallbackName);
    if (cleaned && this.dict.teams_by_name[cleaned]) {
      return this.dict.teams_by_name[cleaned];
    }

    return fallbackName;
  }
}

if (typeof window !== 'undefined') {
  window.FootballZhTranslator = FootballZhTranslator;
  window.zhTranslator = new FootballZhTranslator('./data/zh_dict.json');
}
