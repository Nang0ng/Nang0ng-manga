// 南宫漫画 / 插件引擎
// 插件 = JSON + 一段 JS 脚本，脚本 return 一个对象：
//   漫画：{ search, hot?, latest?, categories?, category?, chapters, pages }
//   小说：{ search, hot?, latest?, categories?, category?, chapters, content }
import {
  encodeShareCode, encodePackShareCode, decodeAny, serializePlugin,
  validatePlugin, classifyNsfw, isNsfwLabel, PLUGIN_SCHEMA, PACK_SCHEMA,
} from './core.js';
import { EXTRA_BUILTINS } from './sources.js';
import { ANIME_BUILTINS } from './anime-sources.js';
import { NOVEL_BUILTINS } from './novel-sources.js';

export const STORAGE_KEY = 'ng.plugins.v1';

/* ------------------------------ 内置插件脚本 ------------------------------ */

const COPYMANGA_BASE = `
const H = {
  platform: '3',
  version: '3.0.0',
  Accept: 'application/json',
  Referer: 'https://www.copy5000.com/',
  Origin: 'https://www.copy5000.com',
};
// 可用线路（章节/详情只在网页镜像上有数据；api.* 聚合站只返回空章节，所以不再放进默认列表）
const DEFAULT_BASES = [
  'https://www.manga2024.com',
  'https://api.2024manga.com',
  'https://www.2024manga.com',
  'https://www.manga2026.xyz',
  'https://api.manga2026.xyz',
];
const LIMIT = 20;
const ROAD_KEY = 'ng.roads.copymanga.v2';
const BAD_MS = 60000;

function clean(b) { return String(b || '').trim().replace(/\\/+$/, ''); }
function splitBases(raw) {
  const out = [];
  const push = function (s) { const v = clean(s); if (v && out.indexOf(v) < 0) out.push(v); };
  String(raw || '').split(/[\\s,]+/).forEach(push);
  return out;
}
const confBases = splitBases(ctx.config && ctx.config.baseUrl);
const mainBases = confBases.length ? confBases : DEFAULT_BASES.slice();
const backupBases = DEFAULT_BASES.filter(function (b) { return mainBases.indexOf(b) < 0; });

const roads = (function () {
  let st = null;
  try {
    if (ctx.store && ctx.store.get) {
      const raw = ctx.store.get(ROAD_KEY);
      if (raw) st = JSON.parse(raw);
    }
  } catch (e) { st = null; }
  if (!st || typeof st !== 'object') st = {};
  if (!st.ok || typeof st.ok !== 'object') st.ok = {};
  if (!st.bad || typeof st.bad !== 'object') st.bad = {};
  return st;
})();

let saveTimer = null;
function persist() {
  try {
    if (!ctx.store || !ctx.store.set) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      try { ctx.store.set(ROAD_KEY, JSON.stringify(roads)); } catch (e) { /* ignore */ }
    }, 150);
  } catch (e) { /* ignore */ }
}
function isBad(b) {
  const t = roads.bad[b] || 0;
  return !!t && (Date.now() - t) < BAD_MS;
}
function markOk(b, ms) {
  roads.ok[b] = { ms: Math.max(1, Math.round(ms)), at: Date.now() };
  if (roads.bad[b]) delete roads.bad[b];
  persist();
}
function markBad(b) {
  roads.bad[b] = Date.now();
  persist();
}
function ordered() {
  const list = mainBases.concat(backupBases);
  return list.sort(function (a, b) {
    const sa = (isBad(a) ? 1000000 : 0) + (roads.ok[a] ? roads.ok[a].ms : 50000);
    const sb = (isBad(b) ? 1000000 : 0) + (roads.ok[b] ? roads.ok[b].ms : 50000);
    return sa - sb;
  });
}

async function callBase(b, path, opts) {
  const t0 = Date.now();
  let json = null;
  try {
    json = await ctx.getJSON(b + path, { headers: H, timeout: opts.timeout || 7000 });
  } catch (e) {
    markBad(b);
    const err = (e && e.message) ? e : new Error(String(e));
    err.road = b;
    throw err;
  }
  const ms = Date.now() - t0;
  if (!json || json.code !== 200) {
    markBad(b);
    const err = new Error((json && json.message) || '接口返回异常');
    err.road = b;
    throw err;
  }
  if (opts.expect && !opts.expect(json)) {
    // 线路通但没这份数据（api.* 聚合站的章节接口就是 code=200 + total=0）
    markBad(b);
    const err = new Error(opts.emptyMsg || '接口返回空数据');
    err.empty = true;
    err.road = b;
    throw err;
  }
  markOk(b, ms);
  return json;
}

function race(list, path, opts) {
  return new Promise(function (resolve, reject) {
    if (!list.length) { reject(new Error('没有可用线路')); return; }
    let left = list.length;
    let lastErr = null;
    for (let i = 0; i < list.length; i++) {
      callBase(list[i], path, opts).then(function (json) {
        resolve(json);
      }, function (e) {
        lastErr = e || lastErr;
        left--;
        if (left <= 0) reject(lastErr || new Error('接口不可用'));
      });
    }
  });
}

const HEDGE_MS = 800;
// 粘性线路超过 HEDGE_MS 还没回，就同时并发其余线路，谁先成功用谁（避免干等 8 秒超时）
function hedge(first, rest, path, opts) {
  return new Promise(function (resolve, reject) {
    let done = false;
    let timer = null;
    let fallback = null;
    const win = function (json) {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve(json);
    };
    const fail = function (e) {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      reject(e || new Error('接口不可用'));
    };
    if (rest.length) {
      timer = setTimeout(function () {
        if (done) return;
        fallback = race(rest, path, opts);
        fallback.then(win, function () { /* 备份线路全失败时继续等主线路 */ });
      }, HEDGE_MS);
    }
    callBase(first, path, opts).then(win, function (e) {
      if (done) return;
      if (timer) clearTimeout(timer);
      if (!rest.length) { fail(e); return; }
      if (!fallback) fallback = race(rest, path, opts);
      fallback.then(win, fail);
    });
  });
}

// 先走上次最快的线路；慢于 HEDGE_MS 立即并发竞速其余线路；失败/空结果立刻换线
function apiRaw(path, opts) {
  opts = opts || {};
  const list = ordered();
  const first = list[0];
  const headOk = !!(first && roads.ok[first] && !isBad(first) && roads.ok[first].ms < 8000);
  if (headOk) return hedge(first, list.slice(1), path, opts);
  return race(list, path, opts);
}

// 同一 path 并发只发一次（请求合并）；成功结果按 ttl 缓存进内存，重复打开秒开
const memCache = new Map();
const inflight = new Map();
const MEM_MAX = 120;
function memGet(k, ttl) {
  const rec = memCache.get(k);
  if (!rec) return null;
  if (Date.now() - rec.at > ttl) { memCache.delete(k); return null; }
  return rec.val;
}
function memSet(k, v) {
  memCache.set(k, { at: Date.now(), val: v });
  if (memCache.size > MEM_MAX) {
    const it = memCache.keys();
    for (let i = 0; i < 40; i++) {
      const nxt = it.next();
      if (nxt.done) break;
      memCache.delete(nxt.value);
    }
  }
}
function api(path, opts) {
  opts = opts || {};
  const ttl = opts.ttl || 0;
  if (!ttl) return apiRaw(path, opts);
  const hit = memGet(path, ttl);
  if (hit && (!opts.expect || opts.expect(hit))) return Promise.resolve(hit);
  const pending = inflight.get(path);
  if (pending) return pending;
  const p = apiRaw(path, opts).then(function (json) {
    memSet(path, json);
    return json;
  });
  inflight.set(path, p);
  const clear = function () { inflight.delete(path); };
  p.then(clear, clear);
  return p;
}

function hasList(j) {
  const r = (j && j.results) || {};
  const arr = r.list || r.comics || [];
  return Array.isArray(arr) && arr.length > 0;
}
function hasTheme(j) {
  const r = (j && j.results) || {};
  return !!((r.theme && r.theme.length) || (r.list && r.list.length));
}
async function mapLimit(list, max, fn) {
  const out = new Array(list.length);
  let idx = 0;
  const n = Math.min(max, list.length);
  const workers = [];
  for (let w = 0; w < n; w++) {
    workers.push((async function () {
      while (idx < list.length) {
        const i = idx++;
        try { out[i] = await fn(list[i], i); } catch (e) { out[i] = null; }
      }
    })());
  }
  await Promise.all(workers);
  return out;
}

function authors(v) {
  if (!Array.isArray(v)) return '';
  return v.map(function (x) { return x && (x.name || x); }).filter(Boolean).join(' / ');
}
function tagNames(v) {
  if (!Array.isArray(v)) return [];
  return v.map(function (x) { return x && (x.name || x.path_word || x); }).filter(Boolean);
}
function mapComic(c) {
  if (!c) return null;
  return {
    id: String(c.path_word || c.id || ''),
    title: String(c.name || c.alias || '未命名'),
    author: authors(c.author),
    cover: String(c.cover || ''),
    description: String(c.brief || c.description || (c.alias ? '别名：' + c.alias : '')),
    tags: tagNames(c.theme),
  };
}
function mapList(json, nested) {
  const r = (json && json.results) || {};
  let arr = r.list || r.comics || [];
  if (nested) arr = arr.map(function (x) { return x && x.comic ? x.comic : x; });
  return arr.map(mapComic).filter(function (x) { return x && x.id; });
}

// 章节分页：先取第一页拿 total，剩余页并发拉取（不再一页一页串行等）
async function fetchAll(path) {
  const first = await api(path + '&limit=100&offset=0', {
    expect: hasList, timeout: 8000, emptyMsg: '线路未返回章节（接口可能受限）', ttl: 120000,
  });
  const r0 = (first && first.results) || {};
  let out = Array.isArray(r0.list) ? r0.list.slice() : [];
  const total = Number(r0.total || 0);
  let size = Number(r0.limit || 0) || 100;
  if (out.length && out.length < size) size = out.length;
  if (size < 1) size = 100;
  const offsets = [];
  for (let off = size; off < total && offsets.length < 40; off += size) offsets.push(off);
  if (!offsets.length) return out;
  const parts = await mapLimit(offsets, 3, async function (off) {
    const j = await api(path + '&limit=100&offset=' + off, { timeout: 8000, ttl: 120000 });
    return (j && j.results && Array.isArray(j.results.list)) ? j.results.list : [];
  });
  parts.forEach(function (arr) { if (arr && arr.length) out = out.concat(arr); });
  return out;
}

// 有些书不在 default 分组里：用 comic2 的 groups 兜底
async function groupsChapters(pw) {
  let json = null;
  try {
    json = await api('/api/v3/comic2/' + ctx.encode(pw) + '?platform=3', {
      expect: function (j) { return !!(j.results && (j.results.groups || j.results.comic)); },
      timeout: 8000, ttl: 120000,
    });
  } catch (e) { return { list: [], multi: false }; }
  const groups = (json && json.results && json.results.groups) || {};
  const keys = Object.keys(groups);
  if (!keys.length) return { list: [], multi: false };
  const out = [];
  for (let i = 0; i < keys.length; i++) {
    const g = groups[keys[i]] || {};
    const path = String(g.path_word || keys[i]);
    const label = keys.length > 1 ? String(g.name || g.path_word || keys[i]) : '';
    try {
      const list = await fetchAll('/api/v3/comic/' + ctx.encode(pw) + '/group/' + ctx.encode(path) + '/chapters?platform=3');
      for (let k = 0; k < list.length; k++) {
        if (label && list[k]) list[k]._group = label;
        out.push(list[k]);
      }
    } catch (e) { /* 该分组为空/失败，继续下一个 */ }
  }
  return { list: out, multi: keys.length > 1 };
}

return {
  async search(keyword, page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/search/comic?platform=3&q=' + ctx.encode(String(keyword || '').trim()) + '&limit=' + LIMIT + '&offset=' + off, { timeout: 7000, ttl: 30000 });
    return mapList(json);
  },
  async hot(page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/ranks?platform=3&date_type=day&type=1&limit=' + LIMIT + '&offset=' + off, { timeout: 7000, ttl: 60000 });
    return mapList(json, true);
  },
  async latest(page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/comics?platform=3&limit=' + LIMIT + '&offset=' + off + '&ordering=-datetime_updated', { timeout: 7000, ttl: 60000 });
    return mapList(json);
  },
  async categories() {
    let json = null;
    try {
      json = await api('/api/v3/theme/comic/count?platform=3&limit=100', { expect: hasTheme, timeout: 7000, ttl: 600000 });
    } catch (e) { json = null; }
    if (!json) {
      json = await api('/api/v3/h5/filterIndex/comic/tags?platform=3', { expect: hasTheme, timeout: 7000, ttl: 600000 });
    }
    const themes = (json.results && (json.results.theme || json.results.list)) || [];
    return themes.map(function (t) { return { id: String(t.path_word || t.name), name: String(t.name || t.path_word) }; })
      .filter(function (t) { return t.id; });
  },
  async category(id, page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/comics?platform=3&limit=' + LIMIT + '&offset=' + off + '&theme=' + ctx.encode(String(id)) + '&ordering=-popular', { timeout: 7000, ttl: 60000 });
    return mapList(json);
  },
  async chapters(mangaId) {
    const pw = String(mangaId || '');
    let list = [];
    let multi = false;
    let err = null;
    try {
      list = await fetchAll('/api/v3/comic/' + ctx.encode(pw) + '/group/default/chapters?platform=3');
    } catch (e) { err = e; }
    if (!list.length) {
      const g = await groupsChapters(pw);
      if (g.list.length) { list = g.list; multi = g.multi; err = null; }
    }
    if (!list.length) {
      if (err) throw err;
      throw new Error('目录为空：接口没有返回章节');
    }
    if (!multi && list.length > 1) {
      const num = function (c) {
        const m = /(\\d+(?:\\.\\d+)?)/.exec(String((c && c.name) || ''));
        return m ? Number(m[1]) : NaN;
      };
      const a = num(list[0]);
      const b = num(list[list.length - 1]);
      if (!isNaN(a) && !isNaN(b) && a > b) list = list.slice().reverse();
    }
    return list.map(function (c, i) {
      const cid = c.uuid || c.id || c.chapter_id || ('c' + i);
      const name = String(c.name || ('第 ' + (i + 1) + ' 话'));
      return {
        id: pw + '::' + String(cid),
        title: c._group ? (c._group + ' · ' + name) : name,
        number: i + 1,
        date: String(c.datetime_created || c.created_at || ''),
      };
    });
  },
  async pages(chapterId) {
    const raw = String(chapterId || '');
    const k = raw.indexOf('::');
    if (k < 0) throw new Error('章节标识异常');
    const pw = raw.slice(0, k);
    const cid = raw.slice(k + 2);
    const grab = function (j) {
      const r = (j && j.results) || {};
      const c = r.chapter || {};
      const arr = c.contents || r.contents || [];
      return Array.isArray(arr) ? arr : [];
    };
    const hasPages = function (j) { return grab(j).length > 0; };
    let contents = [];
    let err = null;
    try {
      const j1 = await api('/api/v3/comic/' + ctx.encode(pw) + '/chapter/' + ctx.encode(cid) + '?platform=3', {
        expect: hasPages, timeout: 9000, emptyMsg: '线路未返回章节图片', ttl: 300000,
      });
      contents = grab(j1);
    } catch (e) { err = e; }
    if (!contents.length) {
      try {
        const j2 = await api('/api/v3/comic/' + ctx.encode(pw) + '/chapter2/' + ctx.encode(cid) + '?platform=3', {
          expect: hasPages, timeout: 9000, ttl: 300000,
        });
        contents = grab(j2);
      } catch (e) { if (!err) err = e; }
    }
    if (!contents.length) throw err || new Error('没有拿到章节图片');
    return contents.map(function (p) { return { url: String(p.url || p), headers: H }; });
  },
};
`;

const COPYMANGA_NOVEL_SCRIPT = `
const H = {
  platform: '3',
  version: '3.0.0',
  Accept: 'application/json',
  Referer: 'https://www.copy5000.com/',
  Origin: 'https://www.copy5000.com',
};
// 小说接口只在这些 API 域名上提供（manga2024 系网页站对 /books 一律 404）
const DEFAULT_BASES = [
  'https://api.copy-manga.com',
  'https://api.copymanga.fun',
  'https://api.copy5000.com',
  'https://api.mangacopy.com',
  'https://mapi.copy20.com',
  'https://api.copy202601.com',
];
const LIMIT = 21;
const ROAD_KEY = 'ng.roads.copymanga.novel.v2';
const BAD_MS = 60000;

function clean(b) { return String(b || '').trim().replace(/\\/+$/, ''); }
function splitBases(raw) {
  const out = [];
  const push = function (s) { const v = clean(s); if (v && out.indexOf(v) < 0) out.push(v); };
  String(raw || '').split(/[\\s,]+/).forEach(push);
  return out;
}
const confBases = splitBases(ctx.config && ctx.config.baseUrl);
const mainBases = confBases.length ? confBases : DEFAULT_BASES.slice();
const backupBases = DEFAULT_BASES.filter(function (b) { return mainBases.indexOf(b) < 0; });

const roads = (function () {
  let st = null;
  try {
    if (ctx.store && ctx.store.get) {
      const raw = ctx.store.get(ROAD_KEY);
      if (raw) st = JSON.parse(raw);
    }
  } catch (e) { st = null; }
  if (!st || typeof st !== 'object') st = {};
  if (!st.ok || typeof st.ok !== 'object') st.ok = {};
  if (!st.bad || typeof st.bad !== 'object') st.bad = {};
  return st;
})();

let saveTimer = null;
function persist() {
  try {
    if (!ctx.store || !ctx.store.set) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      try { ctx.store.set(ROAD_KEY, JSON.stringify(roads)); } catch (e) { /* ignore */ }
    }, 150);
  } catch (e) { /* ignore */ }
}
function isBad(b) {
  const t = roads.bad[b] || 0;
  return !!t && (Date.now() - t) < BAD_MS;
}
function markOk(b, ms) {
  roads.ok[b] = { ms: Math.max(1, Math.round(ms)), at: Date.now() };
  if (roads.bad[b]) delete roads.bad[b];
  persist();
}
function markBad(b) {
  roads.bad[b] = Date.now();
  persist();
}
function ordered() {
  const list = mainBases.concat(backupBases);
  return list.sort(function (a, b) {
    const sa = (isBad(a) ? 1000000 : 0) + (roads.ok[a] ? roads.ok[a].ms : 50000);
    const sb = (isBad(b) ? 1000000 : 0) + (roads.ok[b] ? roads.ok[b].ms : 50000);
    return sa - sb;
  });
}

async function callBase(b, path, opts) {
  const t0 = Date.now();
  let json = null;
  try {
    json = await ctx.getJSON(b + path, { headers: H, timeout: opts.timeout || 7000 });
  } catch (e) {
    markBad(b);
    const err = (e && e.message) ? e : new Error(String(e));
    err.road = b;
    throw err;
  }
  const ms = Date.now() - t0;
  if (!json || json.code !== 200) {
    markBad(b);
    const err = new Error((json && json.message) || '接口返回异常');
    err.road = b;
    throw err;
  }
  if (opts.expect && !opts.expect(json)) {
    markBad(b);
    const err = new Error(opts.emptyMsg || '接口返回空数据');
    err.empty = true;
    err.road = b;
    throw err;
  }
  markOk(b, ms);
  return json;
}

function race(list, path, opts) {
  return new Promise(function (resolve, reject) {
    if (!list.length) { reject(new Error('没有可用线路')); return; }
    let left = list.length;
    let lastErr = null;
    for (let i = 0; i < list.length; i++) {
      callBase(list[i], path, opts).then(function (json) {
        resolve(json);
      }, function (e) {
        lastErr = e || lastErr;
        left--;
        if (left <= 0) reject(lastErr || new Error('接口不可用'));
      });
    }
  });
}

function api(path, opts) {
  opts = opts || {};
  const list = ordered();
  const first = list[0];
  const headOk = !!(first && roads.ok[first] && !isBad(first) && roads.ok[first].ms < 8000);
  if (headOk) {
    return callBase(first, path, opts).catch(function () {
      return race(list.slice(1), path, opts);
    });
  }
  return race(list, path, opts);
}

function authors(v) {
  if (!Array.isArray(v)) return '';
  return v.map(function (x) { return x && (x.name || x); }).filter(Boolean).join(' / ');
}
function tagNames(v) {
  if (!Array.isArray(v)) return [];
  return v.map(function (x) { return x && (x.name || x.path_word || x); }).filter(Boolean);
}
function mapBook(b) {
  if (!b) return null;
  return {
    id: String(b.path_word || b.uuid || b.id || ''),
    title: String(b.name || '未命名'),
    author: authors(b.author),
    cover: String(b.cover || ''),
    description: String(b.brief || b.description || ''),
    tags: tagNames(b.theme),
  };
}
const VOL_CACHE = {};
// 整本正文缓存：同一卷的多个章节只下载一次 txt（10 分钟内复用）。
// 整本下载后紧接着要按卷取原文导出，缓存留够整本书的卷数，避免导出时把全部卷再下载一遍。
const TXT_CACHE = {};
const TXT_INFLIGHT = {};
const TXT_TTL = 10 * 60 * 1000;
const TXT_CACHE_MAX = 64;
function fetchBookText(url, enc) {
  const key = String(url) + '|' + String(enc || '');
  const rec = TXT_CACHE[key];
  if (rec && (Date.now() - rec.at) < TXT_TTL) return Promise.resolve(rec.text);
  if (TXT_INFLIGHT[key]) return TXT_INFLIGHT[key];
  const p = ctx.getText(String(url), { encoding: enc, headers: H, timeout: 30000 }).then(function (text) {
    TXT_CACHE[key] = { at: Date.now(), text: text };
    const keys = Object.keys(TXT_CACHE);
    if (keys.length > TXT_CACHE_MAX) {
      keys.sort(function (a, b) { return TXT_CACHE[a].at - TXT_CACHE[b].at; });
      for (let i = 0; i < keys.length - TXT_CACHE_MAX; i++) delete TXT_CACHE[keys[i]];
    }
    return text;
  });
  TXT_INFLIGHT[key] = p;
  const clear = function () { delete TXT_INFLIGHT[key]; };
  p.then(clear, clear);
  return p;
}
async function volumeInfo(pw, volId) {
  const key = pw + '/' + volId;
  if (VOL_CACHE[key]) return VOL_CACHE[key];
  const json = await api('/api/v3/book/' + ctx.encode(pw) + '/volume/' + ctx.encode(volId) + '?platform=3', {
    expect: function (j) { return !!(j.results && j.results.volume); }, timeout: 8000, ttl: 600000,
  });
  const vol = (json.results && json.results.volume) || {};
  VOL_CACHE[key] = vol;
  return vol;
}
async function mapLimit(list, max, fn) {
  const out = new Array(list.length);
  let idx = 0;
  const n = Math.min(max, list.length);
  const workers = [];
  for (let w = 0; w < n; w++) {
    workers.push((async function () {
      while (idx < list.length) {
        const i = idx++;
        try { out[i] = await fn(list[i], i); } catch (e) { out[i] = null; }
      }
    })());
  }
  await Promise.all(workers);
  return out;
}

return {
  async search(keyword, page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/search/books?platform=3&q=' + ctx.encode(String(keyword || '').trim()) + '&limit=' + LIMIT + '&offset=' + off, { timeout: 7000, ttl: 30000 });
    const list = ((json.results && json.results.list) || []);
    return list.map(mapBook).filter(function (x) { return x && x.id; });
  },
  async hot(page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/books?platform=3&limit=' + LIMIT + '&offset=' + off + '&ordering=-popular', { timeout: 7000, ttl: 60000 });
    const list = ((json.results && json.results.list) || []);
    return list.map(mapBook).filter(function (x) { return x && x.id; });
  },
  async latest(page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/books?platform=3&limit=' + LIMIT + '&offset=' + off + '&ordering=-datetime_updated', { timeout: 7000, ttl: 60000 });
    const list = ((json.results && json.results.list) || []);
    return list.map(mapBook).filter(function (x) { return x && x.id; });
  },
  async categories() {
    const json = await api('/api/v3/h5/filter/book/tags?platform=3&limit=100', {
      expect: function (j) { const r = j.results || {}; return !!(r.theme || r.list || r.tags); }, timeout: 7000, ttl: 600000,
    });
    const r = (json && json.results) || {};
    let arr = r.theme || r.list || r.tags || [];
    if (arr && !Array.isArray(arr)) arr = Array.isArray(arr.list) ? arr.list : [];
    return arr.map(function (t) { return { id: String(t.path_word || t.name), name: String(t.name || t.path_word) }; })
      .filter(function (t) { return t.id; });
  },
  async category(id, page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/books?platform=3&limit=' + LIMIT + '&offset=' + off + '&theme=' + ctx.encode(String(id)) + '&ordering=-popular', { timeout: 7000, ttl: 60000 });
    const list = ((json.results && json.results.list) || []);
    return list.map(mapBook).filter(function (x) { return x && x.id; });
  },
  async chapters(bookId) {
    const pw = String(bookId || '');
    const json = await api('/api/v3/book/' + ctx.encode(pw) + '/volumes?platform=3', {
      expect: function (j) { return !!(j.results && Array.isArray(j.results.list)); }, timeout: 8000, ttl: 120000,
    });
    const vols = ((json.results && json.results.list) || []);
    const infos = await mapLimit(vols, 4, function (v) { return volumeInfo(pw, String(v.id)); });
    const out = [];
    let n = 0;
    vols.forEach(function (v, vi) {
      const vol = infos[vi] || {};
      const contents = vol.contents || [];
      const vname = String(vol.name || v.name || '');
      if (contents.length) {
        contents.forEach(function (c, i) {
          // 插图等条目没有正文行范围（start_lines=end_lines=0）：直接跳过。
          // 否则 extra.start/end 都是 0，content() 会把整卷正文当成这一章返回，整本合并后每卷重复 N 遍。
          const cs = Number(c.start_lines || 0);
          const ce = Number(c.end_lines || 0);
          if (!(ce > cs)) return;
          n++;
          out.push({
            id: pw + '::' + String(v.id) + '::' + i,
            title: (vname ? vname + ' · ' : '') + String(c.name || ('第 ' + n + ' 章')),
            number: n,
            date: '',
            extra: {
              txt: vol.txt_addr || '',
              enc: vol.txt_encoding || 'utf-8',
              start: cs,
              end: ce,
              vid: String(v.id),
            },
          });
        });
      } else if (vname) {
        n++;
        out.push({
          id: pw + '::' + String(v.id) + '::0',
          title: vname,
          number: n,
          date: '',
          extra: { txt: vol.txt_addr || '', enc: vol.txt_encoding || 'utf-8', start: 0, end: 0, vid: String(v.id) },
        });
      }
    });
    return out;
  },
  // 整本原文：按卷顺序把每卷的原始 TXT 首尾直接拼接。
  // 不按章节行范围切片（所以不会因为插图条目 start=end=0 把整卷重复），
  // 原书自带标题、空行、目录未覆盖的原文都原样保留；整本下载导出 TXT 时优先用它。
  async bookText(bookId) {
    const pw = String(bookId || '');
    const json = await api('/api/v3/book/' + ctx.encode(pw) + '/volumes?platform=3', {
      expect: function (j) { return !!(j.results && Array.isArray(j.results.list)); }, timeout: 8000, ttl: 120000,
    });
    const list = [];
    const seen = {};
    ((json.results && json.results.list) || []).forEach(function (v) {
      const vid = String((v && v.id) || '');
      if (!vid || seen[vid]) return;
      seen[vid] = 1;
      list.push(v);
    });
    const out = new Array(list.length);
    let idx = 0;
    async function worker() {
      while (idx < list.length) {
        const i = idx++;
        const vol = await volumeInfo(pw, String(list[i].id));
        const addr = String(vol.txt_addr || '');
        if (!addr) { out[i] = ''; continue; }
        const text = await fetchBookText(addr, vol.txt_encoding || 'utf-8');
        out[i] = String(text == null ? '' : text);
      }
    }
    const workers = [];
    for (let w = 0; w < Math.min(4, list.length); w++) workers.push(worker());
    await Promise.all(workers);
    return out.join('');
  },
  async content(chapterId, chapter) {
    const extra = (chapter && chapter.extra) || {};
    const parts = String(chapterId || '').split('::');
    const pw = parts[0];
    const volId = extra.vid || parts[1];
    let txt = extra.txt || '';
    let enc = extra.enc || 'utf-8';
    if (!txt) {
      const vol = await volumeInfo(pw, volId);
      txt = vol.txt_addr || '';
      enc = vol.txt_encoding || enc;
    }
    if (!txt) throw new Error('没有找到正文地址');
    const text = await fetchBookText(String(txt), enc);
    const lines = String(text).replace(/\\r\\n?/g, '\\n').split('\\n');
    const s = Number(extra.start || 0);
    const e = Number(extra.end || 0) > 0 ? Number(extra.end) : lines.length;
    return lines.slice(s, e).join('\\n').trim();
  },
};
`;

const DEMO_SCRIPT = `
const COVER = function (t) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="300" height="420" fill="#2b2f45"/><text x="150" y="200" font-size="24" fill="#fff" text-anchor="middle">' + t + '</text><text x="150" y="240" font-size="14" fill="#aaa" text-anchor="middle">离线示例</text></svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
};
const PAGE = function (n) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1024"><rect width="720" height="1024" fill="#ffffff"/><rect x="40" y="40" width="640" height="944" fill="#eef0ff" stroke="#c9d2ff" stroke-width="4"/><text x="360" y="500" font-size="44" fill="#333" text-anchor="middle">示例第 ' + n + ' 页</text></svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
};
const BOOKS = [
  { id: 'demo-1', title: '南宫示例 · 体验漫画', author: '南宫漫画', tags: ['演示', '离线'], desc: '离线示例数据，用来体验搜索、收藏、阅读、下载、导出 CBZ 的完整流程。', chapters: 3 },
  { id: 'demo-2', title: '南宫示例 · 第二本', author: '南宫漫画', tags: ['演示'], desc: '第二本示例书，体验多来源合并搜索。', chapters: 4 },
];
return {
  async search(keyword) {
    const k = String(keyword || '').trim().toLowerCase();
    return BOOKS.filter(function (b) { return !k || b.title.toLowerCase().includes(k) || b.author.includes(k); })
      .map(function (b) { return { id: b.id, title: b.title, author: b.author, cover: COVER(b.title), description: b.desc, tags: b.tags }; });
  },
  async hot() {
    return BOOKS.map(function (b) { return { id: b.id, title: b.title, author: b.author, cover: COVER(b.title), description: b.desc, tags: b.tags }; });
  },
  async latest() { return this.hot(); },
  async categories() { return [{ id: 'demo', name: '示例分类' }]; },
  async category() { return this.hot(); },
  async chapters(mangaId) {
    const b = BOOKS.find(function (x) { return x.id === mangaId; }) || BOOKS[0];
    const arr = [];
    for (let i = 1; i <= b.chapters; i++) arr.push({ id: b.id + '-ch' + i, title: '第 ' + i + ' 话', number: i, date: '' });
    return arr;
  },
  async pages(chapterId) {
    return [1, 2, 3, 4].map(function (n) { return { url: PAGE(n) }; });
  },
};
`;

const TEMPLATE_MANGA_SCRIPT = `
// 通用 HTTP 漫画模板：按目标站点接口改 URL 与字段路径即可
// ctx 可用：ctx.get / ctx.getJSON / ctx.getText / ctx.pick / ctx.encode / ctx.config / ctx.settings
return {
  async search(keyword, page) {
    const base = ctx.config.baseUrl || 'https://example.com';
    const json = await ctx.getJSON(base + '/search?q=' + ctx.encode(keyword) + '&page=' + (page || 1));
    const data = ctx.pick(json, ctx.config.searchPath || 'data') || [];
    return data.map(function (m) {
      return {
        id: String(ctx.pick(m, ctx.config.idField || 'id') || ''),
        title: String(ctx.pick(m, ctx.config.titleField || 'name') || ''),
        author: String(ctx.pick(m, ctx.config.authorField || 'author') || ''),
        cover: String(ctx.pick(m, ctx.config.coverField || 'cover') || ''),
        description: String(ctx.pick(m, ctx.config.descField || 'description') || ''),
        tags: [],
      };
    });
  },
  async chapters(mangaId) {
    const base = ctx.config.baseUrl || 'https://example.com';
    const json = await ctx.getJSON(base + '/manga/' + mangaId);
    const data = ctx.pick(json, ctx.config.chaptersPath || 'chapters') || [];
    return data.map(function (c, i) {
      return {
        id: String(ctx.pick(c, ctx.config.chapterIdField || 'id') || ('c' + i)),
        title: String(ctx.pick(c, ctx.config.chapterTitleField || 'title') || ('第 ' + (i + 1) + ' 话')),
        number: i + 1,
        date: '',
      };
    });
  },
  async pages(chapterId) {
    const base = ctx.config.baseUrl || 'https://example.com';
    const json = await ctx.getJSON(base + '/chapter/' + chapterId);
    const list = ctx.pick(json, ctx.config.pagesPath || 'pages') || [];
    return list.map(function (p) { return { url: String(typeof p === 'string' ? p : (p.url || '')) }; });
  },
};
`;

const TEMPLATE_NOVEL_SCRIPT = `
// 通用 HTTP 小说模板：按目标站点接口改 URL 与字段路径即可
return {
  async search(keyword, page) {
    const base = ctx.config.baseUrl || 'https://example.com';
    const json = await ctx.getJSON(base + '/search?q=' + ctx.encode(keyword) + '&page=' + (page || 1));
    const data = ctx.pick(json, ctx.config.searchPath || 'data') || [];
    return data.map(function (m) {
      return {
        id: String(ctx.pick(m, ctx.config.idField || 'id') || ''),
        title: String(ctx.pick(m, ctx.config.titleField || 'name') || ''),
        author: String(ctx.pick(m, ctx.config.authorField || 'author') || ''),
        cover: String(ctx.pick(m, ctx.config.coverField || 'cover') || ''),
        description: String(ctx.pick(m, ctx.config.descField || 'description') || ''),
        tags: [],
      };
    });
  },
  async chapters(bookId) {
    const base = ctx.config.baseUrl || 'https://example.com';
    const json = await ctx.getJSON(base + '/book/' + bookId + '/chapters');
    const data = ctx.pick(json, ctx.config.chaptersPath || 'chapters') || [];
    return data.map(function (c, i) {
      return {
        id: String(ctx.pick(c, ctx.config.chapterIdField || 'id') || ('c' + i)),
        title: String(ctx.pick(c, ctx.config.chapterTitleField || 'title') || ('第 ' + (i + 1) + ' 章')),
        number: i + 1,
        date: '',
      };
    });
  },
  async content(chapterId) {
    const base = ctx.config.baseUrl || 'https://example.com';
    const json = await ctx.getJSON(base + '/chapter/' + chapterId);
    return String(ctx.pick(json, ctx.config.contentPath || 'content') || '');
  },
};
`;

const BUILTINS = [
  {
    id: 'copymanga',
    name: '拷贝漫画',
    version: '1.5.0',
    author: '南宫漫画',
    description: '内置拷贝漫画源：搜索、热门榜、最新更新、题材分类、章节与图集。多线路竞速 / 对冲换线 / 故障切换，章节并行分页，请求合并与内存缓存。接口域名可在插件 config.baseUrl 中修改（多个用逗号分隔）。',
    homepage: 'https://www.copy5000.com',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['漫画', '内置'],
    script: COPYMANGA_BASE,
    config: { baseUrl: 'https://www.manga2024.com,https://api.2024manga.com,https://www.2024manga.com,https://www.manga2026.xyz,https://api.manga2026.xyz' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'copymanga.novel',
    name: '拷贝漫画 · 小说',
    version: '1.3.1',
    author: '南宫漫画',
    description: '拷贝漫画书库接口：搜索、热门、最新、题材分类、卷章节与正文（GBK 文本自动转码）。多线路竞速 / 对冲换线 / 故障切换，整卷正文缓存。',
    homepage: 'https://www.copy5000.com',
    language: 'zh',
    kind: 'novel',
    nsfw: false,
    tags: ['小说', '内置'],
    script: COPYMANGA_NOVEL_SCRIPT,
    config: { baseUrl: 'https://api.copy-manga.com,https://api.copymanga.fun,https://api.copy5000.com,https://api.mangacopy.com,https://mapi.copy20.com,https://api.copy202601.com' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'demo.offline',
    name: '离线示例',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置离线示例源，2 本示例漫画 × 4 页 SVG，用来演示搜索→收藏→阅读→下载→导出 CBZ。',
    homepage: '',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['演示', '离线'],
    script: DEMO_SCRIPT,
    config: {},
    builtin: true,
    enabled: false,
  },
  {
    id: 'template.manga',
    name: '通用漫画源模板',
    version: '0.1.0',
    author: '南宫漫画',
    description: '空白漫画适配模板：改 config.baseUrl 与字段路径即可接入站点，默认禁用。',
    homepage: '',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['模板'],
    script: TEMPLATE_MANGA_SCRIPT,
    config: {
      baseUrl: 'https://example.com',
      searchPath: 'data', idField: 'id', titleField: 'name', authorField: 'author',
      coverField: 'cover', descField: 'description', chaptersPath: 'chapters',
      chapterIdField: 'id', chapterTitleField: 'title', pagesPath: 'pages',
    },
    builtin: true,
    enabled: false,
  },
  {
    id: 'template.novel',
    name: '通用小说源模板',
    version: '0.1.0',
    author: '南宫漫画',
    description: '空白小说适配模板：改 config.baseUrl 与字段路径即可接入站点，默认禁用。',
    homepage: '',
    language: 'zh',
    kind: 'novel',
    nsfw: false,
    tags: ['模板'],
    script: TEMPLATE_NOVEL_SCRIPT,
    config: {
      baseUrl: 'https://example.com',
      searchPath: 'data', idField: 'id', titleField: 'name', authorField: 'author',
      coverField: 'cover', descField: 'description', chaptersPath: 'chapters',
      chapterIdField: 'id', chapterTitleField: 'title', contentPath: 'content',
    },
    builtin: true,
    enabled: false,
  },
].concat(EXTRA_BUILTINS).concat(ANIME_BUILTINS).concat(NOVEL_BUILTINS);

export function builtinPlugins() {
  return BUILTINS.map((p) => {
    const r = validatePlugin(p);
    if (!r.ok) throw new Error('内置插件校验失败(' + p.id + ')：' + r.errors.join('；'));
    return { ...r.plugin, builtin: true, enabled: p.enabled !== false };
  });
}

/** 可供「源商店 / 插件列表」展示的内置目录条目（含可安装的 JSON） */
export function builtinCatalog() {
  return builtinPlugins().map((p) => ({
    id: p.id,
    name: p.name,
    version: p.version,
    kind: p.kind,
    nsfw: !!p.nsfw,
    description: p.description,
    author: p.author,
    plugin: JSON.parse(serializePlugin(p)),
  }));
}

/* ------------------------------ 插件管理器 ------------------------------ */

/** 旧版内置源的默认 baseUrl：命中这些值时升级会直接换成新版默认线路 */
const LEGACY_DEFAULT_BASE_URL = {
  copymanga: [
    'https://www.manga2024.com,https://api.copymanga.fun,https://api.copy5000.com',
    'https://www.manga2024.com',
  ],
  'copymanga.novel': [
    'https://api.copymanga.fun,https://api.copy5000.com',
    'https://api.copymanga.fun',
  ],
};

function versionParts(v) {
  return String(v || '0').split(/[^0-9]+/).filter((s) => s !== '').map((s) => Number(s));
}

export function isNewerVersion(a, b) {
  const pa = versionParts(a);
  const pb = versionParts(b);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

function isLegacyBaseUrl(id, value) {
  const list = LEGACY_DEFAULT_BASE_URL[id] || [];
  return list.indexOf(String(value || '').trim()) >= 0;
}

export class PluginManager {
  constructor({ storage, builtins = builtinPlugins() }) {
    this.storage = storage;
    this.builtins = builtins;
    this.plugins = new Map();
    this.init();
  }

  init() {
    let saved = null;
    try {
      const raw = this.storage.get(STORAGE_KEY);
      if (raw) saved = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (e) {
      saved = null;
    }
    if (saved && typeof saved === 'object') {
      for (const [id, rec] of Object.entries(saved)) {
        const r = validatePlugin(rec.plugin || rec);
        if (r.ok) {
          this.plugins.set(id, {
            plugin: { ...r.plugin, builtin: !!rec.builtin },
            enabled: rec.enabled !== false,
          });
        }
      }
    }
    let changed = false;
    for (const b of this.builtins) {
      const cur = this.plugins.get(b.id);
      if (!cur) {
        this.plugins.set(b.id, { plugin: { ...b }, enabled: b.enabled !== false });
        changed = true;
        continue;
      }
      // 内置源元数据始终以当前版本为准：纠正旧记录里缺失/过期的成人标记、类型与名称，
      // 否则成人源可能按普通源渲染进首页
      if (cur.plugin.builtin) {
        let metaChanged = false;
        if (!!cur.plugin.nsfw !== !!b.nsfw) { cur.plugin.nsfw = !!b.nsfw; metaChanged = true; }
        if ((cur.plugin.kind || 'manga') !== (b.kind || 'manga')) { cur.plugin.kind = b.kind || 'manga'; metaChanged = true; }
        if (cur.plugin.name !== b.name) { cur.plugin.name = b.name; metaChanged = true; }
        if (metaChanged) changed = true;
      } else if (b.nsfw && !cur.plugin.nsfw) {
        // 旧记录丢了 builtin 标记时也不能丢掉成人标记：否则成人源会被当成普通源显示
        cur.plugin.nsfw = true;
        changed = true;
      }
      // 内置源升级：替换脚本与默认配置，保留启用状态与自定义配置
      // （旧版默认 baseUrl 指向已失效/空壳的 api 站，直接换成新版默认线路）
      if (cur.plugin.builtin && isNewerVersion(b.version, cur.plugin.version)) {
        const cfg = { ...(b.config || {}) };
        const oldCfg = cur.plugin.config || {};
        for (const k of Object.keys(oldCfg)) {
          if (k === 'baseUrl' && isLegacyBaseUrl(b.id, oldCfg[k])) continue;
          cfg[k] = oldCfg[k];
        }
        this.plugins.set(b.id, { plugin: { ...b, config: cfg }, enabled: cur.enabled !== false });
        changed = true;
      }
    }
    if (changed || !saved) this.save();
  }

  save() {
    const out = {};
    for (const [id, rec] of this.plugins) {
      out[id] = { plugin: serializePlugin(rec.plugin), enabled: rec.enabled, builtin: !!rec.plugin.builtin };
    }
    this.storage.set(STORAGE_KEY, JSON.stringify(out));
  }

  list() {
    return [...this.plugins.entries()].map(([id, rec]) => ({ ...rec.plugin, id, enabled: rec.enabled }));
  }

  get(id) {
    const rec = this.plugins.get(id);
    return rec ? { ...rec.plugin, id, enabled: rec.enabled } : null;
  }

  enabledList() {
    return this.list().filter((p) => p.enabled);
  }

  install(plugin) {
    const r = validatePlugin(plugin);
    if (!r.ok) return { ok: false, errors: r.errors };
    const prev = this.plugins.get(r.plugin.id);
    const builtin = prev ? !!prev.plugin.builtin : false;
    const existed = !!prev;
    this.plugins.set(r.plugin.id, { plugin: { ...r.plugin, builtin }, enabled: true });
    this.save();
    return { ok: true, replaced: existed, plugin: this.get(r.plugin.id) };
  }

  remove(id) {
    if (!this.plugins.has(id)) return false;
    this.plugins.delete(id);
    this.save();
    return true;
  }

  setEnabled(id, enabled) {
    const rec = this.plugins.get(id);
    if (!rec) return false;
    rec.enabled = !!enabled;
    this.save();
    return true;
  }

  updateConfig(id, config) {
    const rec = this.plugins.get(id);
    if (!rec) return false;
    rec.plugin.config = { ...(rec.plugin.config || {}), ...(config || {}) };
    this.save();
    return true;
  }

  exportJson(id) {
    const rec = this.plugins.get(id);
    return rec ? serializePlugin(rec.plugin) : '';
  }

  shareCode(id) {
    const rec = this.plugins.get(id);
    return rec ? encodeShareCode(rec.plugin) : '';
  }

  packShareCode(ids) {
    const chosen = ids ? ids.map((id) => this.plugins.get(id)).filter(Boolean) : [...this.plugins.values()];
    return encodePackShareCode(chosen.map((r) => r.plugin));
  }

  importText(text) {
    const decoded = decodeAny(text);
    const result = { ok: false, added: [], replaced: [], errors: decoded.errors || [] };
    if (!decoded.ok) return result;
    for (const p of decoded.plugins) {
      const r = this.install(p);
      if (r.ok) {
        if (r.replaced) result.replaced.push(p.id);
        else result.added.push(p.id);
        result.ok = true;
      } else {
        result.errors.push(p.id + '：' + r.errors.join('；'));
      }
    }
    return result;
  }

  resetBuiltins() {
    for (const [id, rec] of [...this.plugins.entries()]) {
      if (rec.plugin.builtin) this.plugins.delete(id);
    }
    for (const b of this.builtins) {
      this.plugins.set(b.id, { plugin: { ...b }, enabled: b.enabled !== false });
    }
    this.save();
  }
}

/* ------------------------------ 运行时 ------------------------------ */

export function createRuntime(plugin, ctx) {
  if (!plugin || typeof plugin.script !== 'string' || !plugin.script.trim()) {
    throw new Error('插件缺少脚本');
  }
  const factory = new Function('ctx', '"use strict";\n' + plugin.script + '\n//# sourceURL=plugin://' + plugin.id);
  const impl = factory(ctx);
  if (!impl || typeof impl !== 'object') {
    throw new Error('插件脚本必须 return 一个对象');
  }
  const kind = plugin.kind === 'novel' ? 'novel' : (plugin.kind === 'anime' ? 'anime' : 'manga');
  const call = (name, ...args) => (typeof impl[name] === 'function' ? impl[name](...args) : null);

  return {
    kind,
    async search(keyword, page = 1, opts) {
      if (typeof impl.search !== 'function') throw new Error(plugin.name + ' 不支持搜索');
      return normalizeSearch(await impl.search(keyword, page, opts || undefined), plugin);
    },
    async hot(page = 1) {
      return normalizeSearch(await call('hot', page), plugin);
    },
    async latest(page = 1) {
      return normalizeSearch(await call('latest', page), plugin);
    },
    async categories() {
      return normalizeCategories(await call('categories'), plugin);
    },
    async category(id, page = 1) {
      return normalizeSearch(await call('category', id, page), plugin);
    },
    async chapters(mangaId, manga) {
      if (typeof impl.chapters !== 'function') throw new Error(plugin.name + ' 不支持章节列表');
      return normalizeChapters(await impl.chapters(mangaId, manga));
    },
    async pages(chapterId, chapter) {
      if (typeof impl.pages !== 'function') throw new Error(plugin.name + ' 不支持图片页');
      return normalizePages(await impl.pages(chapterId, chapter));
    },
    async content(chapterId, chapter) {
      if (typeof impl.content !== 'function') throw new Error(plugin.name + ' 不支持正文');
      return normalizeContent(await impl.content(chapterId, chapter));
    },
    /** 可选的整本原文接口：返回整本书的原始文本（不经过章节切片）；插件没实现时返回 null */
    async bookText(bookId) {
      if (typeof impl.bookText !== 'function') return null;
      return normalizeContent(await impl.bookText(bookId));
    },
    async play(chapterId, chapter) {
      if (typeof impl.play !== 'function') throw new Error(plugin.name + ' 不支持视频播放');
      return normalizePlay(await impl.play(chapterId, chapter), plugin);
    },
  };
}

/** 播放信息：{ url, type: 'hls'|'mp4', headers, lines: [{name,url,headers}] } */
export function normalizePlay(raw, plugin) {
  if (!raw || typeof raw !== 'object') throw new Error((plugin && plugin.name ? plugin.name + '：' : '') + '没有返回播放地址');
  const url = String(raw.url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('播放地址无效');
  const headers = raw.headers && typeof raw.headers === 'object' ? raw.headers : {};
  const lines = asArray(raw.lines).map((l) => ({
    name: String((l && l.name) || ''),
    url: String((l && l.url) || '').trim(),
    headers: (l && l.headers && typeof l.headers === 'object') ? l.headers : headers,
  })).filter((l) => /^https?:\/\//i.test(l.url));
  if (!lines.length) lines.push({ name: '默认线路', url, headers });
  let type = String(raw.type || '').toLowerCase();
  if (type !== 'hls' && type !== 'mp4') type = /\.m3u8(\?|#|$)/i.test(url) ? 'hls' : 'mp4';
  return { url, type, headers, lines };
}

function asArray(v) {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object') return Object.values(v);
  return [];
}

export function normalizeSearch(raw, plugin) {
  return asArray(raw).map((m, i) => {
    const item = {
      id: String(m && m.id !== undefined ? m.id : 'idx-' + i),
      title: String((m && m.title) || '未命名'),
      author: String((m && m.author) || ''),
      cover: String((m && m.cover) || ''),
      description: String((m && m.description) || ''),
      tags: Array.isArray(m && m.tags) ? m.tags.map(String) : [],
      kind: (m && m.kind) || plugin.kind || 'manga',
      sourceId: plugin.id,
      sourceName: plugin.name,
    };
    item.nsfw = classifyNsfw(item) || !!plugin.nsfw;
    return item;
  });
}

export function normalizeCategories(raw, plugin) {
  return asArray(raw).map((c, i) => ({
    id: String(c && c.id !== undefined ? c.id : 'cat-' + i),
    name: String((c && c.name) || '分类 ' + (i + 1)),
    nsfw: !!(c && c.nsfw) || isNsfwLabel((c && c.name) || '') || !!plugin.nsfw,
    sourceId: plugin.id,
    sourceName: plugin.name,
    kind: plugin.kind || 'manga',
  }));
}

export function normalizeChapters(raw) {
  return asArray(raw).map((c, i) => {
    const out = {
      id: String(c && c.id !== undefined ? c.id : 'ch-' + i),
      title: String((c && c.title) || '第 ' + (i + 1) + ' 话'),
      number: Number.isFinite(Number(c && c.number)) ? Number(c.number) : i + 1,
      date: String((c && c.date) || ''),
    };
    if (c && c.extra) out.extra = c.extra;
    return out;
  });
}

export function normalizePages(raw) {
  let list = raw;
  if (list && typeof list === 'object' && !Array.isArray(list) && Array.isArray(list.pages)) list = list.pages;
  return asArray(list)
    .map((p) => {
      if (typeof p === 'string') return { url: p, headers: {} };
      const out = { url: String((p && p.url) || ''), headers: (p && p.headers) || {} };
      if (p && p.decode && typeof p.decode === 'object') out.decode = p.decode;
      return out;
    })
    .filter((p) => /^(https?:|data:image\/)/i.test(p.url));
}

export function normalizeContent(raw) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'object') return String(raw.text || raw.content || '');
  return String(raw);
}

export { PLUGIN_SCHEMA, PACK_SCHEMA };
