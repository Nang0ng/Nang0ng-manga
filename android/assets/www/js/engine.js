// 南宫漫画 / 插件引擎
// 插件 = JSON + 一段 JS 脚本，脚本 return 一个对象：
//   漫画：{ search, hot?, latest?, categories?, category?, chapters, pages }
//   小说：{ search, hot?, latest?, categories?, category?, chapters, content }
import {
  encodeShareCode, encodePackShareCode, decodeAny, serializePlugin,
  validatePlugin, classifyNsfw, isNsfwText, PLUGIN_SCHEMA, PACK_SCHEMA,
} from './core.js';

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
const FALLBACK = ['https://www.manga2024.com', 'https://api.copymanga.fun', 'https://api.copy5000.com'];
let bases = (ctx.config && ctx.config.baseUrl ? String(ctx.config.baseUrl).split(/[\\s,]+/) : FALLBACK).filter(Boolean);
const LIMIT = 20;

function clean(b) { return String(b).replace(/\\/+$/, ''); }

async function api(path) {
  let lastErr = null;
  for (const b of bases) {
    try {
      const json = await ctx.getJSON(clean(b) + path, { headers: H, timeout: 20000 });
      if (json && json.code === 200) return json;
      if (json && json.code === 210) throw new Error(json.message || '接口受限');
      lastErr = new Error((json && json.message) || '接口返回异常');
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('拷贝漫画接口不可用');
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
async function fetchAll(path) {
  let out = [];
  let offset = 0;
  for (let i = 0; i < 20; i++) {
    const json = await api(path + '&limit=100&offset=' + offset);
    const r = (json && json.results) || {};
    const list = (r.list || []);
    out = out.concat(list);
    const total = Number(r.total || 0);
    offset = list.length ? offset + list.length : offset;
    if (!list.length || (total > 0 && out.length >= total)) break;
  }
  return out;
}

return {
  async search(keyword, page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/search/comic?platform=3&q=' + ctx.encode(String(keyword || '').trim()) + '&limit=' + LIMIT + '&offset=' + off);
    return mapList(json);
  },
  async hot(page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/ranks?platform=3&date_type=day&type=1&limit=' + LIMIT + '&offset=' + off);
    return mapList(json, true);
  },
  async latest(page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/comics?platform=3&limit=' + LIMIT + '&offset=' + off + '&ordering=-datetime_updated');
    return mapList(json);
  },
  async categories() {
    let json = null;
    try { json = await api('/api/v3/theme/comic/count?platform=3&limit=100'); } catch (e) { json = null; }
    if (!json) json = await api('/api/v3/h5/filterIndex/comic/tags?platform=3');
    const themes = (json.results && (json.results.theme || json.results.list)) || [];
    return themes.map(function (t) { return { id: String(t.path_word || t.name), name: String(t.name || t.path_word) }; })
      .filter(function (t) { return t.id; });
  },
  async category(id, page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/comics?platform=3&limit=' + LIMIT + '&offset=' + off + '&theme=' + ctx.encode(String(id)) + '&ordering=-popular');
    return mapList(json);
  },
  async chapters(mangaId) {
    const pw = String(mangaId || '');
    let list = await fetchAll('/api/v3/comic/' + ctx.encode(pw) + '/group/default/chapters?platform=3');
    if (list.length > 1) {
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
      return {
        id: pw + '::' + String(cid),
        title: String(c.name || ('第 ' + (i + 1) + ' 话')),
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
    let json = null;
    try { json = await api('/api/v3/comic/' + ctx.encode(pw) + '/chapter/' + ctx.encode(cid) + '?platform=3'); } catch (e) { json = null; }
    let contents = (json && json.results && json.results.chapter && json.results.chapter.contents) || [];
    if (!contents.length) {
      const json2 = await api('/api/v3/comic/' + ctx.encode(pw) + '/chapter2/' + ctx.encode(cid) + '?platform=3');
      const results = (json2 && json2.results) || {};
      const ch = results.chapter || {};
      contents = ch.contents || results.contents || [];
    }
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
const FALLBACK = ['https://api.copymanga.fun', 'https://api.copy5000.com'];
let bases = (ctx.config && ctx.config.baseUrl ? String(ctx.config.baseUrl).split(/[\\s,]+/) : FALLBACK).filter(Boolean);
const LIMIT = 21;

function clean(b) { return String(b).replace(/\\/+$/, ''); }

async function api(path) {
  let lastErr = null;
  for (const b of bases) {
    try {
      const json = await ctx.getJSON(clean(b) + path, { headers: H, timeout: 20000 });
      if (json && json.code === 200) return json;
      if (json && json.code === 210) throw new Error(json.message || '接口受限');
      lastErr = new Error((json && json.message) || '接口返回异常');
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('拷贝小说接口不可用');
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
async function volumeInfo(pw, volId) {
  const key = pw + '/' + volId;
  if (VOL_CACHE[key]) return VOL_CACHE[key];
  const json = await api('/api/v3/book/' + ctx.encode(pw) + '/volume/' + ctx.encode(volId) + '?platform=3');
  const vol = (json.results && json.results.volume) || {};
  VOL_CACHE[key] = vol;
  return vol;
}
async function mapLimit(list, max, fn) {
  const out = new Array(list.length);
  let idx = 0;
  const workers = new Array(Math.min(max, list.length)).fill(0).map(async function () {
    while (idx < list.length) {
      const i = idx++;
      try { out[i] = await fn(list[i], i); } catch (e) { out[i] = null; }
    }
  });
  await Promise.all(workers);
  return out;
}

return {
  async search(keyword, page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/search/books?platform=3&q=' + ctx.encode(String(keyword || '').trim()) + '&limit=' + LIMIT + '&offset=' + off);
    const list = ((json.results && json.results.list) || []);
    return list.map(mapBook).filter(function (x) { return x && x.id; });
  },
  async hot(page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/books?platform=3&limit=' + LIMIT + '&offset=' + off + '&ordering=-popular');
    const list = ((json.results && json.results.list) || []);
    return list.map(mapBook).filter(function (x) { return x && x.id; });
  },
  async latest(page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/books?platform=3&limit=' + LIMIT + '&offset=' + off + '&ordering=-datetime_updated');
    const list = ((json.results && json.results.list) || []);
    return list.map(mapBook).filter(function (x) { return x && x.id; });
  },
  async categories() {
    const json = await api('/api/v3/h5/filter/book/tags?platform=3&limit=100');
    const r = (json && json.results) || {};
    let arr = r.theme || r.list || r.tags || [];
    if (arr && !Array.isArray(arr)) arr = Array.isArray(arr.list) ? arr.list : [];
    return arr.map(function (t) { return { id: String(t.path_word || t.name), name: String(t.name || t.path_word) }; })
      .filter(function (t) { return t.id; });
  },
  async category(id, page) {
    const off = (Math.max(1, page || 1) - 1) * LIMIT;
    const json = await api('/api/v3/books?platform=3&limit=' + LIMIT + '&offset=' + off + '&theme=' + ctx.encode(String(id)) + '&ordering=-popular');
    const list = ((json.results && json.results.list) || []);
    return list.map(mapBook).filter(function (x) { return x && x.id; });
  },
  async chapters(bookId) {
    const pw = String(bookId || '');
    const json = await api('/api/v3/book/' + ctx.encode(pw) + '/volumes?platform=3');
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
          n++;
          out.push({
            id: pw + '::' + String(v.id) + '::' + i,
            title: (vname ? vname + ' · ' : '') + String(c.name || ('第 ' + n + ' 章')),
            number: n,
            date: '',
            extra: {
              txt: vol.txt_addr || '',
              enc: vol.txt_encoding || 'utf-8',
              start: Number(c.start_lines || 0),
              end: Number(c.end_lines || 0),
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
    const text = await ctx.getText(String(txt), { encoding: enc, headers: H, timeout: 30000 });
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
    version: '1.3.0',
    author: '南宫漫画',
    description: '内置拷贝漫画源：搜索、热门榜、最新更新、题材分类、章节与图集。接口域名可在插件 config.baseUrl 中修改（多个用逗号分隔）。',
    homepage: 'https://www.copy5000.com',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['漫画', '内置'],
    script: COPYMANGA_BASE,
    config: { baseUrl: 'https://www.manga2024.com,https://api.copymanga.fun,https://api.copy5000.com' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'copymanga.novel',
    name: '拷贝漫画 · 小说',
    version: '1.1.0',
    author: '南宫漫画',
    description: '拷贝漫画书库接口：搜索、热门、最新、题材分类、卷章节与正文（GBK 文本自动转码）。',
    homepage: 'https://www.copy5000.com',
    language: 'zh',
    kind: 'novel',
    nsfw: false,
    tags: ['小说', '内置'],
    script: COPYMANGA_NOVEL_SCRIPT,
    config: { baseUrl: 'https://api.copymanga.fun,https://api.copy5000.com' },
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
];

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
      if (!this.plugins.has(b.id)) {
        this.plugins.set(b.id, { plugin: { ...b }, enabled: b.enabled !== false });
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
  const kind = plugin.kind === 'novel' ? 'novel' : 'manga';
  const call = (name, ...args) => (typeof impl[name] === 'function' ? impl[name](...args) : null);

  return {
    kind,
    async search(keyword, page = 1) {
      if (typeof impl.search !== 'function') throw new Error(plugin.name + ' 不支持搜索');
      return normalizeSearch(await impl.search(keyword, page), plugin);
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
  };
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
    nsfw: !!(c && c.nsfw) || isNsfwText((c && c.name) || '') || !!plugin.nsfw,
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
    .map((p) => (typeof p === 'string'
      ? { url: p, headers: {} }
      : { url: String((p && p.url) || ''), headers: (p && p.headers) || {} }))
    .filter((p) => /^(https?:|data:image\/)/i.test(p.url));
}

export function normalizeContent(raw) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'object') return String(raw.text || raw.content || '');
  return String(raw);
}

export { PLUGIN_SCHEMA, PACK_SCHEMA };
