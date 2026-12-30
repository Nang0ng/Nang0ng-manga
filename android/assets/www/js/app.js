// 南宫漫画 / 主程序
import {
  APP_NAME, escapeHtml, sanitizeFilename, humanSize, nowText,
  serializePlugin, toBase64, NSFW_KEYWORDS, isNsfwText, isNsfwLabel, classifyNsfw,
  savedLocationText, exportLocationText,
} from './core.js';
import { PluginManager, builtinCatalog, createRuntime } from './engine.js';
import * as HTTP from './http.js';
import * as Store from './store.js';
import { TaskQueue, fetchChapterImages, cbzBytesFromRecord, triggerDownload } from './downloader.js';
import { MangaReader, NovelReader } from './reader.js';
import { AnimePlayer, probeAnimeSource } from './anime.js';
import { downloadAnimeEpisode, buildOfflineAnimePlay, exportAnimeRecord } from './animedl.js';
import { ANIME_MACCM_SCRIPT } from './anime-sources.js';

/* ========================================================================== */
/*                                  基础                                      */
/* ========================================================================== */

const SETTINGS_KEY = 'ng.settings.v1';
const SHELF_KEY = 'ng.shelf.v1';
const SHELF_GROUPS_KEY = 'ng.shelf.groups.v1';
const HISTORY_KEY = 'ng.history.v1';
const MARKS_KEY = 'ng.marks.v1';
const SEARCH_HISTORY_KEY = 'ng.search.history.v1';
const ANIME_HEALTH_KEY = 'ng.anime.health.v1';
const VERSION = '1.2.0';
const AUTHOR_QQ = '2239235146';
const AUTHOR_EMAIL = '2239235146@qq.com';
// 关于作者的初衷：在「我的 → 关于作者的初衷」页与「关于」弹层展示。修改文字只需改下面的数组。
const AUTHOR_WORDS = [
  '本软件由作者个人独立开发并长期维护，全程不接任何形式的广告，不设付费内容、会员体系或任何盈利项目，软件本身及其全部功能永久免费向所有人开放。开发、测试与维护过程中产生的一切开销均由作者个人承担，作者不会、也从未以此谋求任何经济回报。做这款软件，只出于对漫画与阅读本身的热爱，希望每一个喜欢看漫画的人都能不用费劲地用上它——为所有人服务，是它唯一的出发点。',
  '做这款软件的缘由其实很朴素：各大平台看东西太麻烦，版本经常更新、旧版动辄被和谐，还要忍受广告。为了方便自己、也为了方便大家，我把它们整合到了一处，于是有了这个软件。它会持续更新、持续打磨，而不是一次性作品。',
  '欢迎各位随时反馈问题、提出建议，我会一条条收下并逐一整改。也欢迎分享给身边的朋友，帮忙宣传，让更多人用得上。旧版本如有问题会持续修复与更新，请以最新版本为准。',
  '唯一需要共同遵守的底线是：请勿以任何形式倒卖、贩卖、出租或对软件进行二次牟利，也请勿将其包装后对外销售。',
];
const SPONSOR_MAX = 200;
const SPONSOR_NAME_MAX = 40;

// 赞助名单：软件内置、只读，应用内不提供增删入口。
// 新增赞助者：在下面的数组里追加 { name: '昵称', avatar: 'img/文件名.jpg' }，头像文件放到 www/img/ 下；avatar 可省略，省略时显示名字首字。
const BUILTIN_SPONSORS = [
  { name: '阿轩', avatar: 'img/sponsor-axuan.jpg' },
];

const DEFAULT_SETTINGS = {
  readerMode: 'scroll',
  brightness: 1,
  novelFont: 18,
  novelTheme: 'auto',
  novelMode: 'scroll',    // scroll 上下滚动 / page 左右单页
  volumeKeys: true,       // 音量键控制（只对漫画 / 小说阅读器生效）
  volumeKeyMode: 'follow',// follow 跟随阅读模式 / scroll 上下滚动 / page 左右翻页
  volumeKeyManga: true,   // 漫画阅读器单独启用
  volumeKeyNovel: true,   // 小说阅读器单独启用
  showR18: false,
  concurrency: 3,
  storeUrl: '',
  themeMode: 'dark',      // dark 黑 / light 白 / glass 透明玻璃 / auto 跟随系统
  themeAccent: 'mono',    // mono 黑白 / violet 原版 / blue / green / orange / custom
  themeCustom: '#7c5cff',
  themeBackground: '',    // 透明玻璃主题的背景图片（dataURL，留空用默认极光）
  customLogo: '',         // 自定义软件图片（dataURL）
  customName: '',         // 自定义软件名称，留空用 APP_NAME
  playbackRate: 1,        // 播放倍速
  autoNext: true,         // 播完自动下一集
  resumePlay: true,       // 记住每集播放位置
  adultSourceIds: [],     // 用户单独标记为“含成人内容”的来源 id
};

const storage = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
};

function loadJSON(key, fallback) {
  try {
    const raw = storage.get(key);
    if (!raw) return fallback;
    const v = JSON.parse(raw);
    return v == null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

let settings = { ...DEFAULT_SETTINGS, ...loadJSON(SETTINGS_KEY, {}) };
if (!Array.isArray(settings.adultSourceIds)) settings.adultSourceIds = [];
delete settings.sponsors;   // 赞助名单已改为软件内置，旧版本存下的本地名单不再生效
let shelf = loadJSON(SHELF_KEY, {});        // key -> { book, addedAt, progress, pinnedAt, groupId }
let shelfGroups = loadJSON(SHELF_GROUPS_KEY, []); // [{ id, name, createdAt }] 自定义书架分组
let history = loadJSON(HISTORY_KEY, []);    // [{ key, book, chapterId, chapterTitle, chapterIndex, pageIndex, totalPages, ratio, updatedAt }]
let marks = loadJSON(MARKS_KEY, []);        // [{ id, key, book, chapterId, chapterTitle, chapterIndex, pageIndex, total, createdAt }]
let searchHistory = loadJSON(SEARCH_HISTORY_KEY, []); // [keyword, ...] 最近搜索在前

if (!shelf || typeof shelf !== 'object') shelf = {};
for (const rec of Object.values(shelf)) {
  if (!rec || typeof rec !== 'object') continue;
  rec.pinnedAt = Number(rec.pinnedAt) || 0;
  rec.groupId = typeof rec.groupId === 'string' ? rec.groupId : '';
}
shelfGroups = normalizeShelfGroups(shelfGroups);
if (!Array.isArray(history)) history = [];
if (!Array.isArray(marks)) marks = [];
if (!Array.isArray(searchHistory)) searchHistory = [];
searchHistory = searchHistory.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim());

function saveSettings() { return storage.set(SETTINGS_KEY, JSON.stringify(settings)); }
function saveShelf() { storage.set(SHELF_KEY, JSON.stringify(shelf)); }
function saveShelfGroups() { storage.set(SHELF_GROUPS_KEY, JSON.stringify(shelfGroups)); }
function saveHistory() { storage.set(HISTORY_KEY, JSON.stringify(history)); }
function saveMarks() { storage.set(MARKS_KEY, JSON.stringify(marks)); }
function saveSearchHistory() { storage.set(SEARCH_HISTORY_KEY, JSON.stringify(searchHistory)); }

const SEARCH_HISTORY_MAX = 20;

function addSearchHistory(q) {
  const word = String(q || '').trim();
  if (!word) return;
  searchHistory = [word, ...searchHistory.filter((x) => x !== word)].slice(0, SEARCH_HISTORY_MAX);
  saveSearchHistory();
}

function removeSearchHistory(q) {
  const word = String(q || '').trim();
  searchHistory = searchHistory.filter((x) => x !== word);
  saveSearchHistory();
}

/** 赞助者头像只接受站内图片、http(s) 或图片 dataURL，避免其它协议 */
function normalizeSponsorAvatar(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return '';
  return /^(img\/|plugins\/|https?:\/\/|data:image\/)/i.test(s) ? s : '';
}

/** 赞助名单规范化：每条 { name, avatar }，去重、限长限量 */
function normalizeSponsors(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  const seen = new Set();
  for (const it of v) {
    const rawName = typeof it === 'string' ? it : (it && typeof it === 'object' ? String(it.name || '') : '');
    const name = rawName.trim().slice(0, SPONSOR_NAME_MAX);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const avatar = normalizeSponsorAvatar(it && typeof it === 'object' ? it.avatar : '');
    out.push(avatar ? { name, avatar } : { name });
    if (out.length >= SPONSOR_MAX) break;
  }
  return out;
}

// 赞助名单固定在软件里，只读；新增 / 修改由开发者在 BUILTIN_SPONSORS 里维护。
const SPONSOR_LIST = Object.freeze(normalizeSponsors(BUILTIN_SPONSORS).map((sp) => Object.freeze(sp)));

function sponsorList() {
  return SPONSOR_LIST;
}

/* --------------------------- 外观主题（黑 / 白 / 自定义） --------------------------- */

const THEME_ACCENTS = {
  violet: { a: '#7c5cff', b: '#ff5c8a' },
  blue: { a: '#3b82f6', b: '#22d3ee' },
  green: { a: '#22c55e', b: '#14a37f' },
  orange: { a: '#f97316', b: '#f43f5e' },
};

const THEME_PRESETS = [
  ['mono', '黑白'],
  ['violet', '原版'],
  ['blue', '海蓝'],
  ['green', '森绿'],
  ['orange', '落日'],
  ['custom', '自定义'],
];

function resolveThemeMode() {
  const m = settings.themeMode;
  if (m === 'light' || m === 'dark' || m === 'glass') return m;
  try {
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  } catch (e) {
    return 'dark';
  }
}

function parseHexColor(hex) {
  const s = String(hex || '').trim().replace(/^#/, '');
  const full = s.length === 3 ? s.split('').map((c) => c + c).join('') : s;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

function hexOf(rgb) {
  return '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

function mixHex(rgb, target, ratio) {
  return rgb.map((v, i) => v + (target[i] - v) * ratio);
}

function lumOf(rgb) {
  const ch = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

function contrastOf(l1, l2) {
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function normalizeThemeHex(text) {
  const rgb = parseHexColor(text);
  return rgb ? hexOf(rgb) : null;
}

function resolveThemeAccent(mode) {
  const key = settings.themeAccent || 'mono';
  if (key === 'mono') {
    return mode === 'light' ? { a: '#1c1c20', b: '#1c1c20' } : { a: '#e6e6e6', b: '#e6e6e6' };
  }
  if (key === 'custom') {
    const c = normalizeThemeHex(settings.themeCustom) || '#7c5cff';
    return { a: c, b: c };
  }
  const p = THEME_ACCENTS[key] || THEME_ACCENTS.violet;
  return { a: p.a, b: p.b };
}

function themeSwatchStyle(key, mode) {
  if (key === 'mono') {
    return mode === 'light'
      ? 'linear-gradient(135deg, #ffffff, #1c1c20)'
      : 'linear-gradient(135deg, #f2f2f2, #1a1a1e)';
  }
  if (key === 'custom') {
    return 'conic-gradient(from 0deg, #ff5c5c, #ffb15c, #f7f36a, #6ee7a0, #5cc8ff, #7c5cff, #ff5c8a, #ff5c5c)';
  }
  const p = THEME_ACCENTS[key] || THEME_ACCENTS.violet;
  return 'linear-gradient(135deg, ' + p.a + ', ' + p.b + ')';
}

/** 校验玻璃背景图 dataURL，避免把任意 CSS/脚本带进样式变量 */
function normalizeThemeBackground(dataUrl) {
  const s = String(dataUrl || '').trim();
  if (!s || s.length > 1400 * 1024) return '';
  return /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s) ? s : '';
}

function applyThemeBackground() {
  const s = document.documentElement.style;
  const bg = normalizeThemeBackground(settings.themeBackground);
  if (bg) s.setProperty('--theme-bg-custom', 'url("' + bg + '")');
  else s.removeProperty('--theme-bg-custom');
}

function applyTheme() {
  const mode = resolveThemeMode();
  const root = document.documentElement;
  root.setAttribute('data-theme', mode);
  try { root.style.colorScheme = mode === 'light' ? 'light' : 'dark'; } catch (e) { /* ignore */ }
  const acc = resolveThemeAccent(mode);
  const ra = parseHexColor(acc.a) || [124, 92, 255];
  const rb = parseHexColor(acc.b) || ra;
  const bgLum = lumOf(mode === 'light' ? [245, 245, 247] : mode === 'glass' ? [11, 16, 32] : [14, 14, 18]);
  // 强调色作为文字颜色：和背景对比不够时自动加亮 / 压暗
  let ink = ra;
  for (let i = 0; i <= 10 && contrastOf(lumOf(ink), bgLum) < 4.5; i++) {
    ink = mixHex(ra, mode === 'light' ? [0, 0, 0] : [255, 255, 255], Math.min(1, (i + 1) * 0.12));
  }
  // 强调色上的文字（按钮 / 选中态）：按渐变两端的平均亮度挑黑字或白字
  const avgLum = (lumOf(ra) + lumOf(rb)) / 2;
  const onAccent = avgLum > 0.38 ? '#111114' : '#ffffff';
  const soft = mode === 'light' ? mixHex(ra, [0, 0, 0], 0.35) : mixHex(ra, [255, 255, 255], 0.5);
  const s = root.style;
  s.setProperty('--accent', acc.a);
  s.setProperty('--accent2', acc.b);
  s.setProperty('--accent-rgb', ra.join(', '));
  s.setProperty('--accent2-rgb', rb.join(', '));
  s.setProperty('--accent-ink', hexOf(ink));
  s.setProperty('--accent-soft', hexOf(soft));
  s.setProperty('--on-accent', onAccent);
  applyThemeBackground();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', mode === 'light' ? '#f5f5f7' : mode === 'glass' ? '#0b1020' : '#0e0e12');
  try {
    if (window.Native && window.Native.setTheme) window.Native.setTheme(mode === 'light' ? 'light' : 'dark');
  } catch (e) { /* 旧版壳没有这个方法，忽略 */ }
}

/* --------------------------- 定制：软件图片 / 名称 --------------------------- */

function appBrandName() {
  const v = String(settings.customName || '').trim();
  return v || APP_NAME;
}

function appLogoUrl() {
  return settings.customLogo || 'img/avatar.png';
}

function applyBranding() {
  try { document.title = appBrandName(); } catch (e) { /* ignore */ }
  try {
    const links = document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]');
    for (const l of links) l.setAttribute('href', appLogoUrl());
  } catch (e) { /* ignore */ }
}

/* --------------------------- 首页时钟 --------------------------- */

const CLOCK_WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function pad2(n) { return String(n).padStart(2, '0'); }

function homeClockHtml(d) {
  const t = d || new Date();
  return '<span class="hc-date">' + (t.getMonth() + 1) + '月' + t.getDate() + '日 ' + CLOCK_WEEKDAYS[t.getDay()] + '</span>'
    + '<span class="hc-time">' + pad2(t.getHours()) + '<i>:</i>' + pad2(t.getMinutes()) + '<small>:' + pad2(t.getSeconds()) + '</small></span>';
}

let clockTimer = null;

function startClock() {
  if (clockTimer) return;
  const tick = () => {
    const el = document.getElementById('home-clock');
    if (el) el.innerHTML = homeClockHtml();
  };
  tick();
  clockTimer = setInterval(tick, 1000);
  try {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  } catch (e) { /* ignore */ }
}

/* --------------------------- 本地缓存（秒开 / 离线兜底） --------------------------- */

// v2：拷贝漫画小说源从 1.3.1 起不再把插图条目（无正文行范围）放进目录。
// 旧目录缓存里仍带着这些条目，会让旧缓存把整卷正文重复下进离线库，因此换 key 作废旧缓存。
const CHAP_CACHE_KEY = 'ng.cache.chapters.v2';
const HOME_CACHE_KEY = 'ng.cache.home.v1';
const CACHE_MAX_BOOKS = 30;
const CACHE_MAX_HOME = 60;
const CHAP_CACHE_TTL = 24 * 3600 * 1000;
const HOME_CACHE_TTL = 30 * 60 * 1000;

function loadCacheObj(key) {
  const v = loadJSON(key, {});
  return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
}

function readChapterCache(key) {
  try {
    const all = loadCacheObj(CHAP_CACHE_KEY);
    const rec = all[key];
    if (!rec || !Array.isArray(rec.list)) return null;
    if (Date.now() - (rec.ts || 0) > CHAP_CACHE_TTL) return null;
    return rec.list;
  } catch (e) { return null; }
}

function writeChapterCache(key, list) {
  if (!Array.isArray(list) || !list.length) return;
  try {
    const all = loadCacheObj(CHAP_CACHE_KEY);
    all[key] = { ts: Date.now(), list };
    const keys = Object.keys(all);
    if (keys.length > CACHE_MAX_BOOKS) {
      keys.sort((a, b) => (all[a].ts || 0) - (all[b].ts || 0));
      for (let i = 0; i < keys.length - CACHE_MAX_BOOKS; i++) delete all[keys[i]];
    }
    storage.set(CHAP_CACHE_KEY, JSON.stringify(all));
  } catch (e) { /* ignore */ }
}

/** 首页可展示的来源：当前类型、已启用；成人内容总开关关闭时排除成人来源 */
function homeSources(kind) {
  const k = kind || state.home.kind || 'manga';
  return activeSources().filter((p) => (p.kind || 'manga') === k && (adultAllowed() || !sourceIsNsfw(p)));
}

/** 搜索来源：all 表示全部已启用来源，否则只取对应类型（漫画 / 动漫 / 小说）；成人内容总开关关闭时排除成人来源 */
function searchSources(kind) {
  const k = kind || state.search.kind || 'all';
  const list = activeSources().filter((p) => adultAllowed() || !sourceIsNsfw(p));
  if (k === 'all') return list;
  return list.filter((p) => (p.kind || 'manga') === k);
}

function readHomeCache(tab) {
  try {
    const all = loadCacheObj(HOME_CACHE_KEY);
    const rec = all[tab];
    if (!rec || !Array.isArray(rec.items)) return null;
    if (Date.now() - (rec.ts || 0) > HOME_CACHE_TTL) return null;
    // 旧缓存里可能混进了成人条目，这里按总开关再筛一遍
    return rec.items.filter((it) => it && (adultAllowed() || !isAdultBook(it)));
  } catch (e) { return null; }
}

function writeHomeCache(tab, items) {
  try {
    const all = loadCacheObj(HOME_CACHE_KEY);
    const clean = (items || []).filter((it) => it && (adultAllowed() || !isAdultBook(it)));
    all[tab] = { ts: Date.now(), items: clean.slice(0, CACHE_MAX_HOME) };
    storage.set(HOME_CACHE_KEY, JSON.stringify(all));
  } catch (e) { /* ignore */ }
}

/* ------------------------------ 插件 ------------------------------ */

const pm = new PluginManager({ storage });
const runtimeCache = new Map();

function clearRuntimeCache() { runtimeCache.clear(); }

function getRuntime(id) {
  if (runtimeCache.has(id)) return runtimeCache.get(id);
  const plugin = pm.get(id);
  if (!plugin) throw new Error('来源不存在：' + id);
  if (!plugin.enabled) throw new Error('来源已在「漫画源」里禁用：' + plugin.name);
  const ctx = makeContext(plugin);
  const rt = createRuntime(plugin, ctx);
  runtimeCache.set(id, rt);
  return rt;
}

async function ctxGetText(url, opts = {}) {
  if (!opts.encoding) return HTTP.requestText(url, opts);
  const bytes = await HTTP.requestBytes(url, opts);
  try {
    return new TextDecoder(opts.encoding).decode(bytes);
  } catch (e) {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function pickPath(obj, path) {
  // 与 core.pick 相同的点路径取值（本地实现避免循环依赖）
  if (path === undefined || path === null || path === '' || path === '.') return obj;
  const parts = String(path).replace(/\[(\*|\d+)\]/g, '.$1').split('.').filter((s) => s !== '');
  const out = [];
  const step = (cur, i) => {
    if (i === parts.length) { out.push(cur); return; }
    if (cur === null || cur === undefined) return;
    const p = parts[i];
    if (p === '*') {
      if (Array.isArray(cur)) cur.forEach((v) => step(v, i + 1));
      else if (typeof cur === 'object') Object.values(cur).forEach((v) => step(v, i + 1));
      return;
    }
    step(cur[p], i + 1);
  };
  step(obj, 0);
  if (!out.length) return undefined;
  return out.length === 1 ? out[0] : out;
}

function makeContext(plugin) {
  return {
    get: (url, opts = {}) => HTTP.requestText(url, opts),
    getJSON: (url, opts = {}) => HTTP.requestJSON(url, opts),
    getText: ctxGetText,
    pick: pickPath,
    encode: (s) => encodeURIComponent(String(s)),
    proxy: (u, h) => HTTP.proxyUrl(u, h),
    config: plugin.config || {},
    settings,
    store: {
      get: (k) => storage.get(k),
      set: (k, v) => storage.set(k, v),
      del: (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
    },
    log: (...args) => console.log('[plugin:' + plugin.id + ']', ...args),
  };
}

function activeSources() {
  return pm.enabledList();
}

/** 内置成人来源 id：即使本地旧插件记录丢了 nsfw / builtin 标记，也永远按成人来源处理 */
const BUILTIN_NSFW_IDS = new Set(builtinCatalog().filter((it) => it.nsfw).map((it) => it.id));

/** 用户手动把某个来源单独标记为“含成人内容” */
function isManualAdultSource(id) {
  return !!id && Array.isArray(settings.adultSourceIds) && settings.adultSourceIds.indexOf(id) >= 0;
}

/** 来源是否属于成人来源：内置成人源 / 用户单独标记 / 插件自身 nsfw 标记 */
function sourceIsNsfw(p) {
  if (!p) return false;
  const id = p.id || '';
  if (id && (BUILTIN_NSFW_IDS.has(id) || isManualAdultSource(id))) return true;
  return !!p.nsfw;
}

/** 分类是否属于成人分类：分类自身标记 / 分类名 / 所属成人来源 */
function categoryIsAdult(c) {
  if (!c) return false;
  if (c.nsfw) return true;
  if (isNsfwLabel(c.name || '')) return true;
  return sourceIsNsfw(c.sourceId ? pm.get(c.sourceId) : null);
}

/** 源商店目录项是否属于成人来源 */
function storeItemIsNsfw(it) {
  if (!it) return false;
  const id = it.id || '';
  if (id && (BUILTIN_NSFW_IDS.has(id) || isManualAdultSource(id))) return true;
  return !!it.nsfw;
}

/* ========================================================================== */
/*                                  状态                                      */
/* ========================================================================== */

const state = {
  view: 'home',
  params: {},
  nav: [],
  home: { kind: 'manga', tab: 'hot', sourceId: '', items: [], page: 1, loading: false, error: '', noMore: false },
  search: { q: '', kind: 'all', sourceId: '', items: [], page: 1, loading: false, errors: [], searched: false, focus: false },
  detail: { book: null, chapters: [], loading: false, error: '', sel: new Set(), downloaded: new Set() },
  zones: {
    tab: 'manga', cats: [], loadingCats: false, catError: '', cat: null, items: [], page: 1, loading: false, error: '', inited: false, noMore: false, loadSeq: 0, catsSeq: 0,
    search: { q: '', active: false, loading: false, items: [], page: 1, noMore: false, errors: [], seq: 0, searched: false, notice: '' },
  },
  shelfTab: 'shelf',
  shelfKind: 'all',       // all / manga / anime / novel
  shelfGroup: 'all',      // all / none / 自定义分组 id
  downloadRecords: null,
  downloadAutoRefreshed: new Set(),
  dlTaskOpen: new Map(),      // 任务分组展开状态（bookKey -> 是否展开）
  dlDoneOpen: new Map(),      // 已下载内容分组展开状态（group id -> 是否展开）
  storageInfo: null,
  storeItems: null,
  storeLoading: false,
  storeError: '',
  animeHealth: loadJSON(ANIME_HEALTH_KEY, {}),
  animeProbing: false,
};

const BOOKS = new Map();

function bookKeyOf(b) { return String(b.sourceId || '') + '\u241f' + String(b.id || ''); }

/* ------------------------------ 书架自定义分组 ------------------------------ */

const SHELF_GROUP_MAX = 60;

function normalizeShelfGroups(raw) {
  const out = [];
  const ids = new Set();
  const names = new Set();
  for (const item of (Array.isArray(raw) ? raw : [])) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    const name = String(item.name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!id || !name || ids.has(id) || names.has(name)) continue;
    ids.add(id);
    names.add(name);
    out.push({ id, name, createdAt: Number(item.createdAt) || Date.now() });
    if (out.length >= SHELF_GROUP_MAX) break;
  }
  return out;
}

function newShelfGroupId() {
  return 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function findShelfGroup(id) {
  return shelfGroups.find((g) => g.id === id) || null;
}

function shelfGroupName(id) {
  const g = findShelfGroup(id);
  return g ? g.name : '';
}

function createShelfGroup(rawName) {
  const name = String(rawName || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!name) return { ok: false, msg: '分组名称不能为空' };
  if (shelfGroups.some((g) => g.name === name)) return { ok: false, msg: '已有同名分组：' + name };
  if (shelfGroups.length >= SHELF_GROUP_MAX) return { ok: false, msg: '分组数量已达上限（' + SHELF_GROUP_MAX + ' 个）' };
  const group = { id: newShelfGroupId(), name, createdAt: Date.now() };
  shelfGroups.push(group);
  saveShelfGroups();
  return { ok: true, group };
}

function renameShelfGroup(id, rawName) {
  const group = findShelfGroup(id);
  if (!group) return { ok: false, msg: '分组不存在' };
  const name = String(rawName || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!name) return { ok: false, msg: '分组名称不能为空' };
  if (shelfGroups.some((g) => g.id !== id && g.name === name)) return { ok: false, msg: '已有同名分组：' + name };
  group.name = name;
  saveShelfGroups();
  return { ok: true, group };
}

function deleteShelfGroup(id) {
  const group = findShelfGroup(id);
  if (!group) return false;
  shelfGroups = shelfGroups.filter((g) => g.id !== id);
  saveShelfGroups();
  let moved = 0;
  for (const rec of Object.values(shelf)) {
    if (rec && rec.groupId === id) {
      rec.groupId = '';
      moved++;
    }
  }
  if (moved) saveShelf();
  if (state.shelfGroup === id) state.shelfGroup = 'all';
  return true;
}

function assignShelfGroup(key, groupId) {
  const rec = shelf[key];
  if (!rec) return false;
  rec.groupId = (groupId && findShelfGroup(groupId)) ? groupId : '';
  saveShelf();
  return true;
}

function rememberBook(b) {
  if (!b || b.id === undefined || b.id === null) return null;
  BOOKS.set(bookKeyOf(b), b);
  return b;
}

/* ------------------------------ 成人内容总开关 ------------------------------ */

/** 成人内容总开关：settings.showR18 关闭时，首页 / 搜索 / 专区 / 书架 / 历史 / 书签 / 下载 / 详情全部过滤成人内容 */
function adultAllowed() { return settings.showR18 === true; }

/** 判断一本书 / 条目是否属于成人内容：条目标记、来源标记、标题/作者/简介/标签关键词任一命中 */
function isAdultBook(b) {
  if (!b) return false;
  if (b.nsfw) return true;
  const sid = b.sourceId || '';
  if (sid && (BUILTIN_NSFW_IDS.has(sid) || isManualAdultSource(sid))) return true;
  if (sid) {
    const p = pm.get(sid);
    if (p && sourceIsNsfw(p)) return true;
  }
  return classifyNsfw(b);
}

/** 总开关关闭时，成人内容一律不可见、不可打开 */
function adultBlocked(b) { return !adultAllowed() && isAdultBook(b); }

function visibleShelfRecords() {
  return Object.values(shelf)
    .filter((rec) => rec && rec.book && !adultBlocked(rec.book))
    .sort((a, b) => {
      const pa = Number(a.pinnedAt) || 0;
      const pb = Number(b.pinnedAt) || 0;
      if (!!pa !== !!pb) return pb ? 1 : -1;        // 置顶永远排在最前
      if (pa && pb && pa !== pb) return pb - pa;    // 后置顶的在前
      return (b.addedAt || 0) - (a.addedAt || 0);   // 其余按加入时间倒序
    });
}

function visibleHistory() {
  return history.filter((h) => h && (!h.book || !adultBlocked(h.book)));
}

function visibleMarks() {
  return marks.filter((m) => m && (!m.book || !adultBlocked(m.book)));
}

function isAdultDownload(r) {
  if (!r) return false;
  if (r.book) return isAdultBook(r.book);
  const sid = r.sourceId || '';
  if (sid && (BUILTIN_NSFW_IDS.has(sid) || isManualAdultSource(sid))) return true;
  const p = sid ? pm.get(sid) : null;
  return sourceIsNsfw(p) || isNsfwText(r.mangaTitle || '');
}

function visibleDownloads() {
  const list = state.downloadRecords || [];
  if (adultAllowed()) return list;
  return list.filter((r) => !isAdultDownload(r));
}

function visibleSearchHistory() {
  return adultAllowed() ? searchHistory.slice() : searchHistory.filter((q) => !isNsfwLabel(q));
}

/** 切换成人内容总开关后，把各页残留的旧结果全部清掉，避免开关前的缓存内容继续显示 */
function resetAdultContentState() {
  homeSeq++;
  searchSeq++;
  state.home.items = [];
  state.home.page = 1;
  state.home.noMore = false;
  state.home.error = '';
  state.home.loading = false;
  if (state.home.sourceId && !homeSources(state.home.kind).some((p) => p.id === state.home.sourceId)) {
    state.home.sourceId = '';
  }
  state.search.items = [];
  state.search.q = '';
  state.search.sourceId = '';
  state.search.errors = [];
  state.search.page = 1;
  state.search.noMore = false;
  state.search.searched = false;
  state.search.loading = false;
  state.zones.inited = false;
  state.zones.cat = null;
  state.zones.cats = [];
  state.zones.items = [];
  state.zones.page = 1;
  state.zones.loadingCats = false;
  state.zones.loading = false;
  state.zones.catsSeq = (state.zones.catsSeq || 0) + 1;
  state.zones.loadSeq = (state.zones.loadSeq || 0) + 1;
  if (state.zones.tab === 'r18') state.zones.tab = 'manga';
  state.downloadRecords = null;
  resetZoneSearch(true);
}

/* ========================================================================== */
/*                                  小工具                                    */
/* ========================================================================== */

const esc = escapeHtml;

function toast(msg, isErr = false, ms = 2200) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = String(msg);
  root.appendChild(el);
  setTimeout(() => el.remove(), Math.max(600, Number(ms) || 2200));
}

function placeholderCover(text) {
  const label = esc(String(text || '南宫漫画').slice(0, 12));
  const light = resolveThemeMode() === 'light';
  const c = light
    ? { bg: '#e4e4ea', inner: '#f3f3f7', label: '#4a4a57', sub: '#8b8b97' }
    : { bg: '#23243a', inner: '#2c2e4c', label: '#aab0d8', sub: '#7e84ab' };
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="300" height="420" fill="' + c.bg + '"/>'
    + '<rect x="24" y="24" width="252" height="372" rx="14" fill="' + c.inner + '"/>'
    + '<text x="150" y="215" font-size="22" fill="' + c.label + '" text-anchor="middle" font-family="sans-serif">' + label + '</text>'
    + '<text x="150" y="250" font-size="14" fill="' + c.sub + '" text-anchor="middle" font-family="sans-serif">南宫漫画</text></svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

const SOURCE_REFERER = {
  copymanga: 'https://www.copy5000.com/',
  'copymanga.novel': 'https://www.copy5000.com/',
  jm: 'https://18comic.vip/',
  manhuagui: 'https://www.manhuagui.com/',
  kanman: 'https://m.kanman.com/',
  zaimanhua: 'https://www.zaimanhua.com/',
  dm5: 'https://m.dm5.com/',
};

function coverUrl(book) {
  if (!book || !book.cover) return placeholderCover(book && book.title);
  if (/^(data:|blob:)/i.test(book.cover)) return book.cover;
  if (book.kind === 'anime' && !SOURCE_REFERER[book.sourceId]) return HTTP.proxyUrl(book.cover, {});
  const referer = SOURCE_REFERER[book.sourceId] || 'https://www.copy5000.com/';
  return HTTP.proxyUrl(book.cover, { Referer: referer });
}

/* ------------------------------ 弹层 ------------------------------ */

let sheetActions = [];

function openSheet({ title, html, actions = [] }) {
  sheetActions = actions;
  const root = document.getElementById('sheet-root');
  root.innerHTML = '<div class="sheet-mask" data-sheet="mask"></div>'
    + '<div class="sheet"><div class="sheet-head"><b>' + esc(title || '') + '</b>'
    + '<button class="icon-btn" data-sheet="close">✕</button></div>'
    + '<div class="sheet-body">' + (html || '') + '</div>'
    + (actions.length
      ? '<div class="sheet-actions">' + actions.map((a, i) => '<button class="btn ' + (a.primary ? 'primary' : '') + '" data-sheet-act="' + i + '">' + esc(a.text) + '</button>').join('') + '</div>'
      : '')
    + '</div>';
  root.classList.add('open');
}

function closeSheet() {
  const root = document.getElementById('sheet-root');
  root.classList.remove('open');
  root.innerHTML = '';
  sheetActions = [];
}

function sheetConfirm(title, html, okText = '确定', cancelText = '取消') {
  return new Promise((resolve) => {
    openSheet({
      title, html,
      actions: [
        { text: cancelText, onClick: () => { closeSheet(); resolve(false); } },
        { text: okText, primary: true, onClick: () => { closeSheet(); resolve(true); } },
      ],
    });
  });
}

function sheetInput(title, { value = '', placeholder = '', okText = '确定', multiline = false } = {}) {
  return new Promise((resolve) => {
    const field = multiline
      ? '<textarea id="sheet-input" class="ta" rows="10" placeholder="' + esc(placeholder) + '">' + esc(value) + '</textarea>'
      : '<input id="sheet-input" class="inp" value="' + esc(value) + '" placeholder="' + esc(placeholder) + '">';
    openSheet({
      title, html: field,
      actions: [
        { text: '取消', onClick: () => { closeSheet(); resolve(null); } },
        { text: okText, primary: true, onClick: () => { const el = document.getElementById('sheet-input'); const v = el ? el.value : ''; closeSheet(); resolve(v); } },
      ],
    });
  });
}

async function copyText(text) {
  const s = String(text || '');
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(s);
      toast('已复制');
      return true;
    }
  } catch (e) { /* fallthrough */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = s;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast('已复制');
    return true;
  } catch (e2) {
    toast('复制失败', true);
    return false;
  }
}

function pickFile(accept = '*/*', multiple = false) {
  return new Promise((resolve) => {
    const input = document.getElementById('file-picker');
    input.value = '';
    input.accept = accept;
    input.multiple = multiple;
    const onChange = () => {
      input.removeEventListener('change', onChange);
      resolve(Array.from(input.files || []));
    };
    input.addEventListener('change', onChange);
    input.click();
  });
}

async function readFileText(file) {
  const buf = await file.arrayBuffer();
  return new TextDecoder('utf-8').decode(buf);
}

/** 把用户选的图片压成小尺寸 dataURL，存进设置里当软件图片或玻璃背景（png 优先，过大转 jpeg） */
function readImageToDataUrl(file, maxSide = 256, maxBytes = 1200 * 1024) {
  return new Promise((resolve, reject) => {
    if (!file) { reject(new Error('没有选择图片')); return; }
    const type = String(file.type || '');
    if (type && !/^image\//i.test(type)) { reject(new Error('请选择图片文件')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('图片解析失败'));
      img.onload = () => {
        try {
          const w = Number(img.naturalWidth || img.width) || 0;
          const h = Number(img.naturalHeight || img.height) || 0;
          if (!w || !h) throw new Error('图片尺寸无效');
          const scale = Math.min(1, maxSide / Math.max(w, h));
          const cw = Math.max(1, Math.round(w * scale));
          const ch = Math.max(1, Math.round(h * scale));
          const cv = document.createElement('canvas');
          cv.width = cw;
          cv.height = ch;
          const ctx = cv.getContext('2d');
          ctx.clearRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          let url = cv.toDataURL('image/png');
          if (url.length > 420 * 1024) url = cv.toDataURL('image/jpeg', 0.86);
          if (url.length > maxBytes) url = cv.toDataURL('image/jpeg', 0.72);
          if (url.length > maxBytes) throw new Error('图片太大，换一张小一点的');
          resolve(url);
        } catch (e) { reject(e); }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

/* ------------------------------ 保存文件到手机 ------------------------------ */

// 分块写文件：每块原始字节 32KB（base64 约 43KB）。Android WebView 的 JS 桥单次传整本小说的大
// base64 会触发 Java 侧异常（"Java exception was raised during method invocation"），分块可规避；
// 块开小一点，避免个别机型 WebView 对 JS 桥单次参数长度的隐性上限。
const NATIVE_SAVE_CHUNK = 32 * 1024;
const NATIVE_SAVE_YIELD_EVERY = 8;

function parseNativeSaved(raw) {
  if (typeof raw === 'string') {
    if (!raw) return {};
    try { return JSON.parse(raw); } catch (e) { return { ok: false, error: raw }; }
  }
  return raw || {};
}

/** 当前原生壳平台：android / ios；浏览器返回空串 */
function nativePlatform() {
  try {
    const N = (typeof window !== 'undefined' && window.Native) || null;
    if (!N || typeof N.getInfo !== 'function') return '';
    const info = parseNativeSaved(N.getInfo());
    return String(info.platform || '');
  } catch (e) { return ''; }
}

/** 导出文件默认存放位置（页面固定提示用） */
function exportDirLabel() {
  return exportLocationText(nativePlatform());
}

/** 导出完成提示：把保存结果里的原路径翻成「我的手机 > Download > 南宫漫画 > 文件名」 */
function savedNoticeText(res, fallbackName) {
  return '已保存到：' + savedLocationText(res && res.path, fallbackName);
}

/** 一键打开导出文件夹：Android 跳到系统文件管理的 Download/南宫漫画，iOS 打开「文件」App；浏览器没有原生入口 */
function openExportFolder() {
  const N = (typeof window !== 'undefined' && window.Native) || null;
  if (!N || typeof N.openExportFolder !== 'function') {
    toast('当前环境没有系统文件夹，请手动前往：' + exportDirLabel(), true, 4600);
    return;
  }
  try {
    const res = parseNativeSaved(N.openExportFolder());
    if (res && res.ok === false) {
      toast('打开文件夹失败：' + (res.error || '系统未响应') + '（保存位置：' + exportDirLabel() + '）', true, 4600);
    }
  } catch (e) {
    toast('打开文件夹失败：' + ((e && e.message) || e) + '（保存位置：' + exportDirLabel() + '）', true, 4600);
  }
}

/**
 * 分块调用原生保存会话（Android Bridge: saveStart / saveChunk / saveFinish / saveAbort）。
 * 中途失败立即 saveAbort 清理半成品，错误以普通对象返回，不再让 JS 桥抛裸异常。
 */
async function saveBytesNativeChunked(N, name, bytes, mime) {
  const src = bytes && typeof bytes.subarray === 'function' ? bytes : new Uint8Array(bytes || []);
  let sid = '';
  let stage = '打开保存会话';
  try {
    const start = parseNativeSaved(await N.saveStart(name, mime));
    if (!start.ok || !start.session) return { ok: false, error: start.error || '创建文件失败' };
    sid = String(start.session);
    let chunkNo = 0;
    for (let off = 0; off < src.length; off += NATIVE_SAVE_CHUNK) {
      stage = '写入第 ' + (chunkNo + 1) + ' 块';
      const part = src.subarray(off, Math.min(src.length, off + NATIVE_SAVE_CHUNK));
      const r = parseNativeSaved(await N.saveChunk(sid, toBase64(part)));
      if (!r.ok) {
        try { N.saveAbort(sid); } catch (e) { /* ignore */ }
        sid = '';
        return { ok: false, error: r.error || '写入文件失败' };
      }
      chunkNo++;
      if (chunkNo % NATIVE_SAVE_YIELD_EVERY === 0) await new Promise((r2) => setTimeout(r2, 0));
    }
    stage = '结束保存';
    const fin = parseNativeSaved(await N.saveFinish(sid));
    sid = '';
    return fin.ok ? fin : { ok: false, error: fin.error || '保存文件失败' };
  } catch (e) {
    if (sid) { try { N.saveAbort(sid); } catch (ignored) { /* ignore */ } }
    return { ok: false, error: stage + '失败：' + String((e && e.message) || e) };
  }
}

async function saveBytesToPhone(filename, bytes, mime, opts = {}) {
  const quiet = !!opts.silent;
  const say = (msg, isErr, ms) => { if (!quiet) toast(msg, isErr, ms); };
  const safeName = sanitizeFilename(filename, 'file.bin');
  const N = (typeof window !== 'undefined' && window.Native) || null;
  if (HTTP.NATIVE && N) {
    const canChunk = typeof N.saveStart === 'function' && typeof N.saveChunk === 'function'
      && typeof N.saveFinish === 'function' && typeof N.saveAbort === 'function';
    if (canChunk || N.saveFileAsync || N.saveFile) {
      try {
        let res;
        if (canChunk) {
          res = await saveBytesNativeChunked(N, safeName, bytes, mime);
        } else {
          const b64 = toBase64(bytes);
          const raw = N.saveFileAsync
            ? await N.saveFileAsync(safeName, b64, mime)
            : N.saveFile(safeName, b64, mime);
          res = parseNativeSaved(raw);
        }
        if (res.ok) {
          say(savedNoticeText(res, safeName), false, 4600);
        } else {
          say('保存失败：' + (res.error || ''), true);
        }
        return res;
      } catch (e) {
        say('保存失败：' + ((e && e.message) || e), true);
        return { ok: false, error: String((e && e.message) || e) };
      }
    }
  }
  try {
    triggerDownload(new Blob([bytes], { type: mime }), safeName);
    say('已开始下载：' + safeName + '（保存在' + exportDirLabel() + '）', false, 4600);
    return { ok: true };
  } catch (e) {
    say('保存失败', true);
    return { ok: false };
  }
}

/* ========================================================================== */
/*                                  下载                                      */
/* ========================================================================== */

const dlTasks = new Map(); // key -> task
const queue = new TaskQueue({ concurrency: Math.max(1, Number(settings.concurrency) || 3) });
queue.on(() => patchDownloadsUI());

function taskSummary() {
  let running = 0;
  let pending = 0;
  let failed = 0;
  for (const t of dlTasks.values()) {
    if (t && t.book && adultBlocked(t.book)) continue;
    if (t.status === 'running') running++;
    else if (t.status === 'pending') pending++;
    else if (t.status === 'error') failed++;
  }
  const parts = [];
  if (running) parts.push('下载中 ' + running);
  if (pending) parts.push('等待 ' + pending);
  if (failed) parts.push('失败 ' + failed);
  return parts.join(' · ');
}

function patchDownloadsUI() {
  const list = document.getElementById('dl-task-list');
  if (list) list.innerHTML = dlTaskListHtml();
  const sum = document.getElementById('task-summary');
  if (sum) sum.textContent = taskSummary();
  const bar = document.getElementById('detail-task-summary');
  if (bar) bar.textContent = taskSummary();
  syncWholeBookHint();
}

/** 结束一个下载任务并通知所有等待者（整本下载靠它统计进度） */
function settleTask(task, result) {
  if (!task || typeof task._resolve !== 'function') return;
  const fn = task._resolve;
  task._resolve = null;
  try { fn(result); } catch (e) { /* ignore */ }
}

function enqueueDownload(book, chapter, opts = {}) {
  if (adultBlocked(book)) {
    if (!opts.silent) toast('成人内容已关闭，请先在「设置」里开启成人内容总开关', true);
    return null;
  }
  const key = Store.chapterKey(book.sourceId, book.id, chapter.id);
  const prev = dlTasks.get(key);
  if (prev && (prev.status === 'pending' || prev.status === 'running' || prev.status === 'done')) {
    if (!opts.silent) toast('已在下载队列：' + chapter.title);
    if (!prev.promise) prev.promise = Promise.resolve({ status: prev.status });
    return prev;
  }
  const idxNum = (opts.chapterIndex === null || opts.chapterIndex === undefined || opts.chapterIndex === '')
    ? NaN : Number(opts.chapterIndex);
  const task = {
    key, book: { ...book }, chapter: { ...chapter }, status: 'pending',
    chapterIndex: Number.isFinite(idxNum) ? idxNum : null,
    silent: !!opts.silent,
    done: 0, total: 0, bytes: 0, estimatedTotal: 0, segmentDone: 0, segmentTotal: 0,
    stage: '', error: '', startedAt: Date.now(),
  };
  task.promise = new Promise((resolve) => { task._resolve = resolve; });
  dlTasks.set(key, task);
  if (!opts.silent) toast('加入下载：' + chapter.title);
  const alive = () => !task.canceled && dlTasks.get(key) === task;
  queue.add(async () => {
    if (!alive()) { settleTask(task, { status: 'canceled' }); return; }
    task.status = 'running';
    patchDownloadsUI();
    try {
      const rt = getRuntime(book.sourceId);
      const mangaKey = Store.mangaKey(book.sourceId, book.id);
      const kind = book.kind || 'manga';
      if (kind === 'novel') {
        const text = await rt.content(chapter.id, chapter);
        if (!text) throw new Error('没有正文');
        if (!alive()) { settleTask(task, { status: 'canceled' }); return; }
        const novelBytes = new TextEncoder().encode(String(text)).length;
        task.bytes = novelBytes;
        task.estimatedTotal = novelBytes;
        await Store.putChapter({
          key, mangaKey, sourceId: book.sourceId, mangaId: book.id, mangaTitle: book.title,
          kind: 'novel', book: { ...book }, chapter: { ...chapter }, text, size: novelBytes,
          chapterIndex: task.chapterIndex, created: Date.now(),
        });
        task.done = 1;
        task.total = 1;
      } else if (kind === 'anime') {
        const anime = await downloadAnimeEpisode(rt, chapter, {
          shouldCancel: () => task.canceled,
          onProgress: (p) => {
            task.done = p.done || 0;
            task.total = p.total || 0;
            if (typeof p.bytes === 'number') task.bytes = p.bytes;
            if (typeof p.estimatedTotal === 'number' && p.estimatedTotal > 0) task.estimatedTotal = p.estimatedTotal;
            if (typeof p.segmentDone === 'number') task.segmentDone = p.segmentDone;
            if (typeof p.segmentTotal === 'number') task.segmentTotal = p.segmentTotal;
            if (p.stage === 'segments' || p.stage === 'video') task.stage = p.stage;
            patchDownloadsUI();
          },
        });
        if (!alive()) { settleTask(task, { status: 'canceled' }); return; }
        await Store.putChapter({
          key, mangaKey, sourceId: book.sourceId, mangaId: book.id, mangaTitle: book.title,
          kind: 'anime', book: { ...book }, chapter: { ...chapter }, anime,
          chapterIndex: task.chapterIndex, created: Date.now(),
        });
        task.done = anime.segmentCount || 1;
        task.total = anime.segmentCount || 1;
        task.bytes = anime.size || task.bytes;
        task.estimatedTotal = anime.size || task.estimatedTotal;
        task.stage = 'done';
      } else {
        const images = await fetchChapterImages(rt, chapter, (p) => {
          task.done = p.index;
          task.total = p.total;
          if (typeof p.bytes === 'number') task.bytes = p.bytes;
          if (typeof p.estimatedTotal === 'number') task.estimatedTotal = p.estimatedTotal;
          task.stage = 'page';
          patchDownloadsUI();
        }, { shouldCancel: () => task.canceled });
        if (!alive()) { settleTask(task, { status: 'canceled' }); return; }
        await Store.putChapter({
          key, mangaKey, sourceId: book.sourceId, mangaId: book.id, mangaTitle: book.title,
          kind: 'manga', book: { ...book }, chapter: { ...chapter }, images,
          chapterIndex: task.chapterIndex, created: Date.now(),
        });
        task.done = images.length;
        task.total = images.length;
        let imageBytes = 0;
        for (const im of images) imageBytes += (im && im.blob && im.blob.size) || 0;
        task.bytes = imageBytes;
        task.estimatedTotal = imageBytes;
      }
      if (!alive()) { settleTask(task, { status: 'canceled' }); return; }
      task.status = 'done';
      settleTask(task, { status: 'done' });
      if (!task.silent) {
        toast('下载完成：' + chapter.title);
        if (state.view === 'detail' && state.detail.book) refreshDetailDownloaded(state.detail.book);
      }
    } catch (e) {
      if (!alive()) { settleTask(task, { status: 'canceled' }); return; }
      task.status = 'error';
      task.error = (e && e.message) || String(e);
      settleTask(task, { status: 'error', error: task.error });
      if (!task.silent) toast('下载失败：' + task.error, true);
    }
    patchDownloadsUI();
    if (state.view === 'downloads') refreshDownloadRecords();
  });
  return task;
}

async function refreshDownloadRecords() {
  try {
    state.downloadRecords = await Store.listChapterMeta();
  } catch (e) {
    state.downloadRecords = [];
  }
  if (state.view === 'downloads') render();
}

/** 详情页「已下载」标记同步：只查 key，不读正文，下载完成后各章节能立刻显示并可离线继续看 */
async function refreshDetailDownloaded(book) {
  if (!book) return;
  const key = bookKeyOf(book);
  try {
    const keys = await Store.listKeysByManga(Store.mangaKey(book.sourceId, book.id));
    if (state.detail && state.detail.book && bookKeyOf(state.detail.book) === key) {
      state.detail.downloaded = new Set(keys || []);
      if (state.view === 'detail') render();
    }
  } catch (e) { /* 忽略标记查询失败 */ }
}

/** 按章节 key 打开已下载内容（任务「打开」与已下载列表共用） */
async function openDownloadedByKey(key) {
  let recs = state.downloadRecords;
  if (!Array.isArray(recs)) {
    await refreshDownloadRecords();
    recs = state.downloadRecords || [];
  }
  let rec = recs.find((r) => r.key === key);
  if (!rec) {
    await refreshDownloadRecords();
    rec = (state.downloadRecords || []).find((r) => r.key === key);
  }
  if (!rec) {
    toast('离线文件还没准备好，请稍后重试', true);
    return false;
  }
  if (adultAllowed() === false && isAdultDownload(rec)) {
    toast('成人内容已关闭，请先在「设置」里开启成人内容总开关', true);
    return false;
  }
  const book = rec.book || { id: rec.mangaId, title: rec.mangaTitle, sourceId: rec.sourceId, kind: rec.kind || 'manga', sourceName: '' };
  rememberBook(book);
  let full = rec;
  if (rec.kind === 'novel' && !rec.text) {
    try { full = (await Store.getChapter(rec.key)) || rec; } catch (e) { full = rec; }
  }
  openReading(book, [full.chapter], 0, 0, 0, { offline: rec.kind === 'anime' });
  return true;
}

async function exportChapterRecord(rec) {
  try {
    if (rec.kind === 'novel') {
      let full = rec;
      if (!rec.text) {
        try { full = (await Store.getChapter(rec.key)) || rec; } catch (e) { full = rec; }
      }
      const text = String(full.text || '');
      const name = sanitizeFilename(rec.mangaTitle + ' - ' + rec.chapter.title) + '.txt';
      await saveBytesToPhone(name, new TextEncoder().encode(text), 'text/plain');
    } else if (rec.kind === 'anime') {
      toast('正在合并视频文件…');
      const out = await exportAnimeRecord(rec);
      const name = sanitizeFilename(rec.mangaTitle + ' - ' + rec.chapter.title) + '.' + out.ext;
      await saveBytesToPhone(name, out.bytes, out.mime);
    } else {
      const bytes = await cbzBytesFromRecord(rec);
      const name = sanitizeFilename(rec.mangaTitle + ' - ' + rec.chapter.title) + '.cbz';
      await saveBytesToPhone(name, bytes, 'application/vnd.comicbook+zip');
    }
  } catch (e) {
    toast('导出失败：' + ((e && e.message) || e), true);
  }
}

/* ------------------------------ 整本下载 / 合并 TXT ------------------------------ */

const wholeBookJobs = new Map(); // 书 key -> 整本下载任务

function wholeBookJobActive(job) {
  return !!job && (job.stage === 'downloading' || job.stage === 'merging');
}

function wholeBookStatusText(job) {
  if (!job) return '';
  if (job.stage === 'downloading') {
    return '整本下载中 ' + job.done + '/' + job.total + (job.failed ? ' · 失败 ' + job.failed : '');
  }
  if (job.stage === 'merging') {
    const progress = job.mergeTotal ? '（' + (job.mergeDone || 0) + '/' + job.mergeTotal + ' 章）' : '';
    return '章节已下载，正在逐章写入 TXT…' + progress;
  }
  if (job.stage === 'done') {
    const missing = (job.total && job.count < job.total) ? '（' + job.count + '/' + job.total + ' 章）' : '';
    return '已合并导出：' + (job.file || 'TXT') + missing;
  }
  if (job.stage === 'error') return '整本导出失败：' + (job.error || '未知错误');
  if (job.stage === 'canceled') return '已取消整本下载';
  return '';
}

function syncWholeBookHint() {
  const btn = document.getElementById('dl-whole-btn');
  const hint = document.getElementById('whole-book-hint');
  if (!btn && !hint) return;
  const b = state.detail && state.detail.book;
  const job = b ? wholeBookJobs.get(bookKeyOf(b)) : null;
  if (btn) {
    btn.textContent = wholeBookJobActive(job)
      ? '取消整本下载（' + job.done + '/' + job.total + '）'
      : '下载整本txt';
  }
  if (hint) hint.textContent = wholeBookStatusText(job);
}

/** 标题里能看出第几章就按章节号排，兼容老版本没存章节下标的记录 */
function chapterNoFromTitle(title) {
  const s = String(title || '');
  const m = s.match(/第\s*([0-9]+)\s*[章节话回集]/);
  if (m) return Number(m[1]);
  // 兼容「1」「001 标题」「12、标题」这类纯数字开头的章节名
  const n = s.match(/^\s*([0-9]+)(?=\s*[.、:：\-_]|\s|$)/);
  return n ? Number(n[1]) : null;
}

function novelRecordOrder(rec, orderMap) {
  if (orderMap && rec && rec.chapter && rec.chapter.id !== undefined && rec.chapter.id !== null) {
    const id = String(rec.chapter.id);
    if (orderMap.has(id)) return orderMap.get(id);
  }
  const ci = rec ? rec.chapterIndex : null;
  if (typeof ci === 'number' && Number.isFinite(ci)) return ci;
  return chapterNoFromTitle(rec && rec.chapter ? rec.chapter.title : '');
}

/** 小说章节记录按阅读顺序排序：目录下标 > 章节号 > 下载时间 */
function sortNovelRecords(recs, orderMap = null) {
  const scored = recs.map((r, i) => ({ r, i, n: novelRecordOrder(r, orderMap) }));
  const known = [];
  const unknown = [];
  for (const x of scored) {
    if (x.n !== null && x.n !== undefined && Number.isFinite(x.n)) known.push(x);
    else unknown.push(x);
  }
  known.sort((a, b) => (a.n - b.n) || (a.i - b.i));
  unknown.sort((a, b) => ((a.r.created || 0) - (b.r.created || 0)) || (a.i - b.i));
  return known.map((x) => x.r).concat(unknown.map((x) => x.r));
}

/** 整本 TXT 只统一换行符：不删除、不改写原书的标题、正文与空行 */
function normalizeNovelTxtText(text) {
  return String(text == null ? '' : text).replace(/\r\n?/g, '\n');
}

/**
 * 章节兜底合并块：原样使用章节正文，不做空白压缩。
 * 有些 HTML 小说源的正文不含章节标题，这种才把章节标题作为首行补上；
 * 不添加书名 / 作者 / 来源 / 章节数头部，不添加额外分隔符。
 */
function novelChapterBlock(r) {
  const raw = (r && r.text != null) ? String(r.text) : '';
  if (!raw.trim()) return '';
  const body = normalizeNovelTxtText(raw);
  const title = String((r && r.chapter && r.chapter.title) || '').replace(/[\r\n]+/g, ' ').trim();
  if (!title) return body;
  const lead = body.replace(/^\s+/, '');
  if (lead.startsWith(title)) return body;
  // 拷贝漫画的章标题形如「卷名 · 章名」，原书正文首行只有「章名」时同样不重复加
  const cut = title.lastIndexOf(' · ');
  if (cut >= 0) {
    const short = title.slice(cut + 3).trim();
    if (short && lead.startsWith(short)) return body;
  }
  return title + '\n' + body;
}

/** 章节兜底整本拼接：按目录顺序直接首尾相接（无书头部、无分隔符） */
function buildNovelTxt(recs) {
  let out = '';
  for (const r of recs || []) {
    const block = novelChapterBlock(r);
    if (!block) continue;
    if (out && !out.endsWith('\n') && !block.startsWith('\n')) out += '\n';
    out += block;
  }
  return out;
}

// 整本导出始终写入同一个 书名.txt：不分卷、不拆文件。
// - Android / iOS 原生壳：走 saveStart / saveChunk / saveFinish 逐块流式写入（32KB 原始字节一块），
//   不把整本正文拼成一个字符串，也不把整本 base64 一次性塞给原生桥；
// - 浏览器 / 旧壳没有分块桥时：按 Blob 分片缓冲，最后一次性下载为单个 TXT。
const NOVEL_TXT_MIME = 'text/plain';
const NOVEL_BUFFER_FLUSH_BYTES = 512 * 1024;

class NovelTxtStream {
  constructor(baseName) {
    this.baseName = sanitizeFilename(baseName || '未命名') || '未命名';
    this.name = this.baseName + '.txt';
    const N = (typeof window !== 'undefined' && window.Native) || null;
    this.N = (HTTP.NATIVE && N && typeof N.saveStart === 'function' && typeof N.saveChunk === 'function'
      && typeof N.saveFinish === 'function' && typeof N.saveAbort === 'function') ? N : null;
    this.mode = this.N ? 'native' : 'buffer';
    this.encoder = new TextEncoder();
    this.current = null;
  }

  async open() {
    if (this.current) return;
    const base = {
      name: this.name, path: '', sid: '', bytes: 0, chapters: 0,
      chunks: [], blobs: [], pending: 0,
    };
    if (this.mode === 'native') {
      const st = parseNativeSaved(await this.N.saveStart(this.name, NOVEL_TXT_MIME));
      if (!st.ok || !st.session) throw new Error(st.error || '创建 TXT 失败');
      this.current = { ...base, path: st.path || this.name, sid: String(st.session), chunks: null, blobs: null };
    } else {
      this.current = base;
    }
  }

  async writeBytes(bytes) {
    if (!bytes || !bytes.length) return;
    const cur = this.current;
    if (!cur) throw new Error('TXT 保存会话尚未开始');
    if (this.mode === 'native') {
      let chunkNo = 0;
      for (let off = 0; off < bytes.length; off += NATIVE_SAVE_CHUNK) {
        const part = bytes.subarray(off, Math.min(bytes.length, off + NATIVE_SAVE_CHUNK));
        const r = parseNativeSaved(await this.N.saveChunk(cur.sid, toBase64(part)));
        if (!r.ok) throw new Error(r.error || '写入 TXT 失败');
        chunkNo++;
        if (chunkNo % NATIVE_SAVE_YIELD_EVERY === 0) await new Promise((res) => setTimeout(res, 0));
      }
    } else {
      cur.chunks.push(bytes);
      cur.pending += bytes.length;
      if (cur.pending >= NOVEL_BUFFER_FLUSH_BYTES) {
        cur.blobs.push(new Blob(cur.chunks, { type: NOVEL_TXT_MIME }));
        cur.chunks = [];
        cur.pending = 0;
      }
    }
    cur.bytes += bytes.length;
  }

  async writeText(text) {
    if (!text) return;
    await this.writeBytes(this.encoder.encode(String(text)));
  }

  async finish() {
    const cur = this.current;
    if (!cur) return null;
    let out;
    if (this.mode === 'native') {
      const fin = parseNativeSaved(await this.N.saveFinish(cur.sid));
      cur.sid = '';
      if (!fin.ok) throw new Error(fin.error || '保存 TXT 失败');
      out = { name: cur.name, path: fin.path || cur.path, bytes: cur.bytes, chapters: cur.chapters, native: true };
    } else {
      if (cur.chunks.length) cur.blobs.push(new Blob(cur.chunks, { type: NOVEL_TXT_MIME }));
      const blob = new Blob(cur.blobs, { type: NOVEL_TXT_MIME });
      cur.blobs = [];
      cur.chunks = [];
      triggerDownload(blob, cur.name);
      out = { name: cur.name, path: cur.name, bytes: cur.bytes, chapters: cur.chapters, native: false };
    }
    this.current = null;
    return out;
  }

  async abort() {
    const cur = this.current;
    this.current = null;
    if (!cur) return;
    if (this.mode === 'native' && cur.sid) {
      try { await this.N.saveAbort(cur.sid); } catch (e) { /* ignore */ }
    }
  }
}

/** 当前详情页目录 → {chapterId: 下标}，用于把已下载章节按目录顺序拼起来 */
function detailChapterOrder(book) {
  const d = state.detail;
  if (!d || !d.book || !Array.isArray(d.chapters) || !d.chapters.length) return null;
  if (book && bookKeyOf(d.book) !== bookKeyOf(book)) return null;
  const m = new Map();
  d.chapters.forEach((c, i) => {
    if (c && c.id !== undefined && c.id !== null) m.set(String(c.id), i);
  });
  return m.size ? m : null;
}

async function exportNovelBookTxt(book, recs, opts = {}) {
  const list = (recs || [])
    .filter((r) => r && r.kind === 'novel' && (r.key || r.text))
    .map((r) => {
      if (r && r.text && r.key) {
        const { text, ...meta } = r; // 不把整本正文留在内存里，正文用 key 逐章读
        return { ...meta, hasText: true };
      }
      return r;
    });
  if (!list.length) return { ok: false, count: 0, total: 0, error: '还没有可合并的章节' };
  const orderMap = opts.orderMap || detailChapterOrder(book);
  const ordered = sortNovelRecords(list, orderMap);
  const total = Number(opts.total) || (orderMap ? orderMap.size : 0);
  const keyList = ordered.map((r) => r && r.key).filter(Boolean);
  let existing = ordered.length;
  if (keyList.length && typeof Store.countExistingChapters === 'function') {
    try { existing = await Store.countExistingChapters(keyList); } catch (e) { existing = ordered.length; }
  }
  // 插件有整本原文接口时（拷贝漫画小说源）：整本导出直接用原文。
  // 原文按卷原样拼接，不经过章节行范围切片 → 插图等无正文范围条目（start=end=0）不会把整卷重复；
  // 原书全部标题、空行和目录未覆盖的原文都保留，不另加书名 / 作者头部与分隔符。
  let rawText = '';
  if (!opts.noRawText && book && book.sourceId) {
    try {
      const rt = getRuntime(book.sourceId);
      if (rt && typeof rt.bookText === 'function') {
        const raw = await rt.bookText(book.id);
        if (typeof raw === 'string' && raw) rawText = normalizeNovelTxtText(raw);
      }
    } catch (e) { rawText = ''; }
  }
  if (!rawText && !existing) return { ok: false, count: 0, total, error: '没有可合并的章节' };
  const baseName = sanitizeFilename(((book && book.title) || (list[0] && list[0].mangaTitle) || '未命名')) || '未命名';
  const stream = new NovelTxtStream(baseName);
  let written = 0;
  try {
    if (opts.shouldCancel && opts.shouldCancel()) {
      return { ok: false, canceled: true, count: 0, total, names: [], paths: [], volumes: 0 };
    }
    await stream.open();
    if (rawText) {
      await stream.writeText(rawText);
      written = existing;
      if (stream.current) stream.current.chapters = written;
      if (typeof opts.onProgress === 'function') {
        try { opts.onProgress({ written, total: existing }); } catch (e) { /* ignore */ }
      }
    } else {
      let lastEndsNewline = true;
      for (let i = 0; i < ordered.length; i++) {
        if (opts.shouldCancel && opts.shouldCancel()) {
          await stream.abort();
          return { ok: false, canceled: true, count: written, total, names: [], paths: [], volumes: 0 };
        }
        const meta = ordered[i];
        let full = null;
        if (meta && meta.key) {
          try {
            full = await Store.getChapter(meta.key);
          } catch (e) {
            throw new Error('读取章节失败：' + ((e && e.message) || e));
          }
        } else if (meta && meta.text !== undefined) {
          full = meta;
        }
        const text = full ? String(full.text || '') : '';
        if (!text) continue;
        const block = novelChapterBlock({ ...(full || {}), chapter: (full && full.chapter) || (meta && meta.chapter) });
        if (!block) continue;
        // 原文首尾直接相接；只有上段末尾不是换行且下段开头也不是换行时才补一个换行，避免两章粘成一行
        if (written > 0 && !lastEndsNewline && !block.startsWith('\n')) await stream.writeText('\n');
        await stream.writeBytes(stream.encoder.encode(block));
        lastEndsNewline = block.endsWith('\n');
        if (stream.current) stream.current.chapters++;
        written++;
        if (typeof opts.onProgress === 'function') {
          try { opts.onProgress({ written, total: existing }); } catch (e) { /* ignore */ }
        }
        full = null;
      }
      if (opts.shouldCancel && opts.shouldCancel()) {
        await stream.abort();
        return { ok: false, canceled: true, count: written, total, names: [], paths: [], volumes: 0 };
      }
      if (!written) {
        await stream.abort();
        return { ok: false, count: 0, total, error: '没有可合并的章节' };
      }
    }
    const out = await stream.finish();
    const name = (out && out.name) || (baseName + '.txt');
    const path = (out && out.path) || name;
    if (out && out.native === false) {
      toast('已开始下载：' + name + '（保存在' + exportDirLabel() + '）', false, 4600);
    } else {
      toast('已保存到：' + savedLocationText(path, name), false, 4600);
    }
    return { ok: true, count: written, total, name, names: [name], paths: [path], volumes: 1 };
  } catch (e) {
    await stream.abort();
    return {
      ok: false, count: written, total,
      error: String((e && e.message) || e),
      names: [], paths: [], volumes: 0,
    };
  }
}

function cancelWholeBookJob(bk) {
  const job = wholeBookJobs.get(bk);
  if (!job || !wholeBookJobActive(job)) return false;
  job.canceled = true;
  for (const key of job.keys) {
    const t = dlTasks.get(key);
    if (!t) continue;
    t.canceled = true;
    if (t.status === 'pending' || t.status === 'running') dlTasks.delete(key);
    settleTask(t, { status: 'canceled' });
  }
  job.stage = 'canceled';
  syncWholeBookHint();
  patchDownloadsUI();
  return true;
}

async function downloadWholeNovelAsTxt(book) {
  if (adultBlocked(book)) {
    toast('成人内容已关闭，请先在「设置」里开启成人内容总开关', true);
    return;
  }
  if ((book.kind || 'manga') !== 'novel') {
    toast('整本合并 TXT 只适用于小说', true);
    return;
  }
  const bk = bookKeyOf(book);
  if (wholeBookJobActive(wholeBookJobs.get(bk))) {
    cancelWholeBookJob(bk);
    toast('已取消整本下载');
    return;
  }
  const chapters = (state.detail && state.detail.book && bookKeyOf(state.detail.book) === bk)
    ? state.detail.chapters : [];
  if (!chapters.length) {
    toast('目录还没加载好，请稍后再试', true);
    return;
  }
  const job = {
    bookKey: bk, title: book.title, total: chapters.length, done: 0, failed: 0,
    stage: 'downloading', error: '', file: '', count: 0, keys: [], canceled: false,
    mergeDone: 0, mergeTotal: chapters.length,
  };
  wholeBookJobs.set(bk, job);
  render();
  toast('开始整本下载：共 ' + chapters.length + ' 章，完成后合并成一个 TXT');
  const waits = [];
  for (let i = 0; i < chapters.length; i++) {
    const t = enqueueDownload(book, chapters[i], { silent: true, chapterIndex: i });
    if (!t) continue;
    job.keys.push(t.key);
    waits.push(t.promise.then((res) => {
      job.done = Math.min(job.total, job.done + 1);
      if (res && res.status === 'error') job.failed++;
      syncWholeBookHint();
    }));
  }
  await Promise.all(waits);
  if (job.canceled) {
    job.stage = 'canceled';
    syncWholeBookHint();
    return;
  }
  // 下载落库后立刻同步应用内列表与详情页「已下」标记，不读正文，之后可直接离线接着看
  await refreshDownloadRecords();
  await refreshDetailDownloaded(book);
  job.stage = 'merging';
  job.mergeDone = 0;
  job.mergeTotal = chapters.length;
  syncWholeBookHint();
  // 只保留章节元数据，正文导出时按 key 逐章从 IndexedDB 读取，不再 listChapters().getAll() 整本拉进内存
  const recs = [];
  const orderMap = new Map();
  chapters.forEach((c, i) => {
    if (!c || c.id === undefined || c.id === null) return;
    orderMap.set(String(c.id), i);
    recs.push({
      key: Store.chapterKey(book.sourceId, book.id, c.id),
      kind: 'novel', book, chapter: c, chapterIndex: i,
      mangaKey: Store.mangaKey(book.sourceId, book.id), mangaTitle: book.title,
    });
  });
  if (!recs.length) {
    job.stage = 'error';
    job.error = '没有下载到任何章节';
    syncWholeBookHint();
    toast('整本下载失败：没有下载到任何章节', true);
    return;
  }
  const res = await exportNovelBookTxt(book, recs, {
    orderMap,
    total: chapters.length,
    shouldCancel: () => !!job.canceled,
    onProgress: (p) => {
      job.mergeDone = p.written;
      job.mergeTotal = p.total;
      syncWholeBookHint();
    },
  });
  if (job.canceled || (res && res.canceled)) {
    job.stage = 'canceled';
    job.error = '';
    syncWholeBookHint();
    return;
  }
  if (!res || res.ok === false) {
    job.stage = 'error';
    job.error = (res && res.error) || '没有下载到任何章节';
    syncWholeBookHint();
    toast('整本下载失败：' + job.error, true);
    return;
  }
  job.count = res.count || 0;
  job.file = res.name || '';
  job.stage = 'done';
  syncWholeBookHint();
  if (job.count < chapters.length) {
    toast('已合并 ' + job.count + '/' + chapters.length + ' 章（' + (chapters.length - job.count) + ' 章缺失）', true);
  }
}

/* ========================================================================== */
/*                                  阅读                                      */
/* ========================================================================== */

const readerBlobUrls = [];

function revokeReaderBlobs() {
  while (readerBlobUrls.length) {
    try { URL.revokeObjectURL(readerBlobUrls.pop()); } catch (e) { /* ignore */ }
  }
}

async function loadMangaChapter(manga, chapter) {
  revokeReaderBlobs();
  const key = Store.chapterKey(manga.sourceId, manga.id, chapter.id);
  const rec = await Store.getChapter(key).catch(() => null);
  if (rec && rec.kind === 'manga' && Array.isArray(rec.images) && rec.images.length) {
    const pages = rec.images.map((img) => {
      const src = URL.createObjectURL(img.blob);
      readerBlobUrls.push(src);
      return { src };
    });
    return { pages, offline: true };
  }
  const rt = getRuntime(manga.sourceId);
  const pages = await rt.pages(chapter.id, chapter);
  return { pages: pages.map((p) => ({ src: HTTP.proxyUrl(p.url, p.headers), decode: p.decode })), offline: false };
}

async function loadNovelChapter(book, chapter) {
  const key = Store.chapterKey(book.sourceId, book.id, chapter.id);
  const rec = await Store.getChapter(key).catch(() => null);
  if (rec && rec.kind === 'novel' && rec.text) return { text: rec.text };
  const rt = getRuntime(book.sourceId);
  const text = await rt.content(chapter.id, chapter);
  return { text };
}

/* ------------------------------ 下一话预取 ------------------------------ */

const prefetchSeen = new Set();
const prefetchImages = [];

function prefetchMangaChapter(manga, chapter) {
  if (!manga || !chapter || !chapter.id) return;
  const key = Store.chapterKey(manga.sourceId, manga.id, chapter.id);
  if (prefetchSeen.has(key)) return;
  prefetchSeen.add(key);
  const release = () => { prefetchSeen.delete(key); };
  (async () => {
    const rec = await Store.getChapter(key).catch(() => null);
    if (rec && rec.kind === 'manga' && Array.isArray(rec.images) && rec.images.length) return;
    const rt = getRuntime(manga.sourceId);
    const pages = await rt.pages(chapter.id, chapter);
    // 预热下一话前两页图片（走原生代理缓存，翻页不用再等网络）
    for (let i = 0; i < Math.min(2, pages.length); i++) {
      const p = pages[i];
      const src = p && p.url ? HTTP.proxyUrl(p.url, p.headers) : '';
      if (!src) continue;
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
      prefetchImages.push(img);
      while (prefetchImages.length > 2) prefetchImages.shift();
    }
  })().catch(release);
}

function prefetchNovelChapter(book, chapter) {
  if (!book || !chapter || !chapter.id) return;
  const key = Store.chapterKey(book.sourceId, book.id, chapter.id);
  if (prefetchSeen.has(key)) return;
  prefetchSeen.add(key);
  const release = () => { prefetchSeen.delete(key); };
  (async () => {
    const rec = await Store.getChapter(key).catch(() => null);
    if (rec && rec.kind === 'novel' && rec.text) return;
    const rt = getRuntime(book.sourceId);
    await rt.content(chapter.id, chapter);
  })().catch(release);
}

function progressEntryOf(book) {
  const key = bookKeyOf(book);
  const rec = shelf[key];
  if (rec && rec.progress) return rec.progress;
  return history.find((h) => h.key === key) || null;
}

function recordProgress(evt) {
  const book = evt.manga;
  if (!book) return;
  const key = bookKeyOf(book);
  const entry = {
    key,
    book,
    chapterId: evt.chapter ? evt.chapter.id : '',
    chapterTitle: evt.chapter ? evt.chapter.title : '',
    chapterIndex: evt.chapterIndex || 0,
    pageIndex: evt.pageIndex || 0,
    totalPages: evt.total || 0,
    ratio: evt.ratio || 0,
    chapterTotal: evt.chapterTotal || 0,
    updatedAt: Date.now(),
  };
  history = [entry, ...history.filter((h) => h.key !== key)].slice(0, 200);
  saveHistory();
  if (shelf[key]) {
    shelf[key].progress = entry;
    saveShelf();
  }
}

function markIdOf(book, chapter, pageIndex) {
  return bookKeyOf(book) + '\u241f' + (chapter ? chapter.id : '') + '\u241f' + String(pageIndex || 0);
}

function hasMark(book, chapter, pageIndex) {
  const id = markIdOf(book, chapter, Math.round(pageIndex || 0));
  return marks.some((m) => m.id === id);
}

function toggleMark(book, chapter, chapterIndex, pageIndex, total, ratio) {
  const p = Math.round(pageIndex || 0);
  const id = markIdOf(book, chapter, p);
  const idx = marks.findIndex((m) => m.id === id);
  if (idx >= 0) {
    marks.splice(idx, 1);
    saveMarks();
    toast('已移除书签');
    return false;
  }
  marks.unshift({
    id,
    key: bookKeyOf(book),
    book,
    chapterId: chapter.id,
    chapterTitle: chapter.title,
    chapterIndex,
    pageIndex: p,
    total: total || 0,
    ratio: ratio || 0,
    createdAt: Date.now(),
  });
  saveMarks();
  toast('已添加书签');
  return true;
}

const mangaReader = new MangaReader({
  loadChapter: loadMangaChapter,
  prefetchChapter: prefetchMangaChapter,
  getSettings: () => settings,
  saveSettings: (patch) => { Object.assign(settings, patch); saveSettings(); },
  onClose: () => { revokeReaderBlobs(); render(); },
  onProgress: recordProgress,
  onDownload: (manga, chapter) => enqueueDownload(manga, chapter),
  onMark: (manga, chapter, chapterIndex, pageIndex, total) => toggleMark(manga, chapter, chapterIndex, pageIndex, total, 0),
  isMarked: (manga, chapter, pageIndex) => hasMark(manga, chapter, pageIndex),
  onToast: (m) => toast(m),
  onStateChange: () => syncReaderVolumeKeys(),
});

const novelReader = new NovelReader({
  loadContent: loadNovelChapter,
  prefetchChapter: prefetchNovelChapter,
  getSettings: () => settings,
  saveSettings: (patch) => { Object.assign(settings, patch); saveSettings(); },
  onClose: () => { render(); },
  onProgress: recordProgress,
  onMark: (book, chapter, chapterIndex, ratio) => toggleMark(book, chapter, chapterIndex, 0, 0, ratio),
  isMarked: (book, chapter) => hasMark(book, chapter, 0),
  onToast: (m) => toast(m),
  onStateChange: () => syncReaderVolumeKeys(),
});

/** 漫画 / 小说阅读器打开且各自启用时，才让 Android 壳接管音量键；动漫播放不接管 */
function syncReaderVolumeKeys() {
  try {
    if (!window.Native || typeof window.Native.setVolumeKeyNav !== 'function') return;
    const on = settings.volumeKeys !== false && (
      (mangaReader.isOpen && settings.volumeKeyManga !== false) ||
      (novelReader.isOpen && settings.volumeKeyNovel !== false)
    );
    window.Native.setVolumeKeyNav(!!on);
  } catch (e) { /* ignore */ }
}

/** Android 壳拦截音量键后回调到这里；返回 '1' 表示已处理 */
window.__onVolumeKey = function (dir) {
  const d = dir === 'up' ? 'up' : 'down';
  if (mangaReader.isOpen && settings.volumeKeys !== false && settings.volumeKeyManga !== false) {
    mangaReader.volumeNav(d);
    return '1';
  }
  if (novelReader.isOpen && settings.volumeKeys !== false && settings.volumeKeyNovel !== false) {
    novelReader.volumeNav(d);
    return '1';
  }
  syncReaderVolumeKeys();
  return '0';
};

async function getOfflineAnimePlay(book, chapter) {
  if (!book || !chapter) return null;
  const key = Store.chapterKey(book.sourceId, book.id, chapter.id);
  const rec = await Store.getChapter(key).catch(() => null);
  if (!rec || rec.kind !== 'anime' || !rec.anime) return null;
  return buildOfflineAnimePlay(rec);
}

const animePlayer = new AnimePlayer({
  getRuntime,
  getOfflinePlay: getOfflineAnimePlay,
  onClose: () => { render(); },
  onProgress: recordProgress,
  onToast: (m) => toast(m),
  getSettings: () => settings,
  saveSettings: (patch) => { Object.assign(settings, patch); saveSettings(); },
});

function openReading(book, chapters, startIndex = 0, startPage = 0, startRatio = 0, opts = {}) {
  if (adultBlocked(book)) {
    toast('成人内容已关闭，请先在「设置」里开启成人内容总开关', true);
    return;
  }
  if (!chapters || !chapters.length) {
    toast('章节列表还没加载好', true);
    return;
  }
  if ((book.kind || 'manga') === 'anime') {
    rememberBook(book);
    animePlayer.open({ book, chapters, index: startIndex, offline: !!opts.offline });
    return;
  }
  if ((book.kind || 'manga') === 'novel') {
    novelReader.open({ book, chapters, startIndex, startPage, startRatio });
  } else {
    mangaReader.open({ manga: book, chapters, startIndex, startPage });
  }
}

async function resumeEntry(entry, pageOverride) {
  if (!entry || !entry.book) return;
  if (adultBlocked(entry.book)) {
    toast('成人内容已关闭，请先在「设置」里开启成人内容总开关', true);
    return;
  }
  rememberBook(entry.book);
  let chapters = [];
  if (state.detail.book && bookKeyOf(state.detail.book) === bookKeyOf(entry.book) && state.detail.chapters.length) {
    chapters = state.detail.chapters;
  } else {
    chapters = await openDetail(entry.book, { silent: true });
  }
  if (!chapters.length) return;
  let idx = Number(entry.chapterIndex) || 0;
  if (entry.chapterId) {
    const found = chapters.findIndex((c) => c.id === entry.chapterId);
    if (found >= 0) idx = found;
  }
  idx = Math.max(0, Math.min(idx, chapters.length - 1));
  const page = pageOverride !== undefined ? pageOverride : (entry.pageIndex || 0);
  openReading(entry.book, chapters, idx, page, entry.ratio || 0);
}

/* ========================================================================== */
/*                                 数据加载                                    */
/* ========================================================================== */

let homeSeq = 0;
let searchSeq = 0;

async function loadHome(tab, more = false) {
  const h = state.home;
  if (more && h.loading) return;
  if (tab) h.tab = tab;
  if (more && h.noMore) { toast('没有更多了'); return; }
  const seq = ++homeSeq;
  const tabNow = h.tab;
  const kindNow = h.kind || 'manga';
  // 选中的来源若已停用 / 被标为成人 / 不属当前类型，自动回到「全部来源」
  let avail = homeSources(kindNow);
  if (h.sourceId && !avail.some((p) => p.id === h.sourceId)) h.sourceId = '';
  const cacheKey = kindNow + ':' + tabNow + ':' + (h.sourceId || 'all') + (adultAllowed() ? ':adult' : '');
  const page = more ? h.page + 1 : 1;
  if (!more) {
    // 先秒开上次的首页缓存（已有列表就保留旧内容，等刷新完成再替换）
    if (!h.items.length) {
      const cached = readHomeCache(cacheKey);
      if (cached && cached.length) h.items = cached;
    }
    h.noMore = false;
  }
  h.loading = true;
  h.error = '';
  render();
  const sources = h.sourceId ? avail.filter((p) => p.id === h.sourceId) : avail;
  const fresh = [];
  const seen = new Set(more ? h.items.map(bookKeyOf) : []);
  const errs = [];
  let added = 0;
  // 每个来源一到就渲染，不等最慢的那个；后来的一次刷新会让旧的请求结果作废
  await Promise.all(sources.map(async (p) => {
    try {
      const rt = getRuntime(p.id);
      const items = tabNow === 'latest' ? await rt.latest(page) : await rt.hot(page);
      if (seq !== homeSeq) return;
      const mine = [];
      for (const it of (items || [])) {
        if (adultBlocked(it)) continue; // 成人内容总开关关闭时，成人条目一律不进首页
        const k = bookKeyOf(it);
        if (seen.has(k)) continue;
        seen.add(k);
        rememberBook(it);
        fresh.push(it);
        mine.push(it);
      }
      if (mine.length) {
        added += mine.length;
        if (more) h.items = h.items.concat(mine);
        else if (!h.items.length) h.items = fresh.slice();
        render();
      }
    } catch (e) {
      if (seq !== homeSeq) return;
      errs.push(p.name + '：' + ((e && e.message) || String(e)));
    }
  }));
  if (seq !== homeSeq) return;
  if (!more) {
    if (fresh.length) h.items = fresh;
    else if (errs.length && !h.items.length) h.items = [];
  }
  h.page = page;
  h.loading = false;
  const err = errs.length ? '来源加载失败｜' + errs[0] : '';
  h.error = err;
  if (more && added === 0) h.noMore = true;
  if (!more && h.items.length) writeHomeCache(cacheKey, h.items);
  render();
}

async function loadSearch(more = false) {
  const s = state.search;
  const q = String(s.q || '').trim();
  if (!q) { toast('请输入搜索关键词'); return; }
  // 成人内容总开关关闭时，成人关键词一律不搜（也就不会有漏检的成人结果）
  if (!adultAllowed() && isNsfwLabel(q)) {
    searchSeq++;
    s.items = [];
    s.page = 1;
    s.noMore = false;
    s.loading = false;
    s.errors = [];
    s.searched = true;
    render();
    toast('成人内容已关闭，开启「成人内容总开关」后再搜索这类关键词', true);
    return;
  }
  if (more && s.loading) return;
  if (more && s.noMore) { toast('没有更多了'); return; }
  const kindNow = s.kind || 'all';
  const page = more ? s.page + 1 : 1;
  const seq = ++searchSeq;
  if (!more) { s.items = []; s.page = 1; s.noMore = false; addSearchHistory(q); }
  s.loading = true;
  s.errors = [];
  s.searched = true;
  render();
  let sources = searchSources(kindNow);
  if (s.sourceId) {
    const only = sources.filter((p) => p.id === s.sourceId);
    if (only.length) sources = only;
    else s.sourceId = '';
  }
  const seen = new Set(s.items.map(bookKeyOf));
  const errs = [];
  let added = 0;
  await Promise.all(sources.map(async (p) => {
    try {
      const rt = getRuntime(p.id);
      const items = await rt.search(q, page);
      if (seq !== searchSeq) return;
      let n = 0;
      for (const it of (items || [])) {
        if (adultBlocked(it)) continue;
        const k = bookKeyOf(it);
        if (seen.has(k)) continue;
        seen.add(k);
        rememberBook(it);
        s.items.push(it);
        n++;
      }
      if (n > 0) { added += n; render(); }
    } catch (e) {
      if (seq !== searchSeq) return;
      errs.push(p.name + '：' + ((e && e.message) || String(e)));
    }
  }));
  if (seq !== searchSeq) return;
  s.errors = errs;
  s.page = page;
  s.loading = false;
  if (more && added === 0) s.noMore = true;
  if (more && added === 0 && !s.errors.length) toast('没有更多了');
  render();
}

async function openDetail(book, { silent = false } = {}) {
  if (adultBlocked(book)) {
    toast('成人内容已关闭，请先在「设置」里开启成人内容总开关', true);
    return [];
  }
  rememberBook(book);
  const key = bookKeyOf(book);
  const cached = readChapterCache(key);
  state.detail = { book, chapters: cached || [], loading: true, error: '', sel: new Set(), downloaded: new Set() };
  refreshDetailDownloaded(book);
  if (!silent) {
    state.nav.push({ view: state.view, params: state.params });
    state.view = 'detail';
    state.params = { key };
    render();
  } else {
    render();
  }
  try {
    const rt = getRuntime(book.sourceId);
    const chapters = await rt.chapters(book.id, book);
    if (chapters && chapters.length) {
      if ((book.kind || 'manga') === 'anime') {
        // 番剧集数多，缓存里只留轻量字段，不带播放线路，避免撑爆本地存储
        const light = chapters.slice(0, 400).map((c) => ({ id: c.id, title: c.title, number: c.number, date: c.date || '' }));
        writeChapterCache(key, light);
      } else {
        writeChapterCache(key, chapters);
      }
    }
    if (state.detail.book === book) {
      state.detail.chapters = chapters || [];
      state.detail.loading = false;
      state.detail.error = '';
      render();
    }
    return chapters || [];
  } catch (e) {
    if (state.detail.book === book) {
      state.detail.loading = false;
      state.detail.error = (e && e.message) || String(e);
      if (cached && cached.length) {
        state.detail.chapters = cached;
        toast('目录刷新失败，显示的是上次缓存', true);
      }
      render();
    }
    return [];
  }
}

async function loadZoneCats(force = false) {
  const z = state.zones;
  if (z.inited && !force) return;
  if (z.loadingCats && !force) return;
  // 成人内容总开关未开启时，R18 分区一律回到漫画分区，避免残留状态泄露成人分类
  if (z.tab === 'r18' && !adultAllowed()) {
    z.tab = 'manga';
    z.cat = null;
    z.cats = [];
    z.items = [];
  }
  const seq = z.catsSeq = (z.catsSeq || 0) + 1;
  const tab = z.tab;
  z.loadingCats = true;
  z.catError = '';
  z.cat = null;
  z.items = [];
  z.cats = [];
  z.loadSeq = (z.loadSeq || 0) + 1;
  z.loading = false;
  render();
  // R18 分区只在成人内容总开关开启时可用；普通分区始终不查成人来源
  const sources = activeSources().filter((p) => {
    if (tab === 'r18') return adultAllowed();
    return !sourceIsNsfw(p) && (p.kind || 'manga') === tab;
  });
  const errs = [];
  await Promise.all(sources.map(async (p) => {
    try {
      const rt = getRuntime(p.id);
      const cats = await rt.categories();
      if ((z.catsSeq || 0) !== seq) return; // 已切换分区，丢弃旧结果
      const added = [];
      const srcAdult = sourceIsNsfw(p);
      for (const c of cats) {
        const item = { ...c, kind: p.kind || 'manga', sourceName: p.name, sourceId: c.sourceId || p.id };
        // 成人来源 / 成人分类名 / 分类自带 nsfw 标记，任一命中都算成人分类
        if (srcAdult || isNsfwLabel(c.name || '')) item.nsfw = true;
        if (tab === 'r18') {
          if (item.nsfw) added.push(item);
        } else if (!item.nsfw) {
          // 普通分区只展示非成人分类；成人分类只在 R18 专区出现
          added.push(item);
        }
      }
      if (added.length) {
        z.cats.push(...added);
        render();
      }
    } catch (e) {
      if ((z.catsSeq || 0) !== seq) return;
      errs.push(p.name + '：' + (e && e.message ? e.message : e));
      z.catError = errs[0];
    }
  }));
  if ((z.catsSeq || 0) !== seq) return;
  z.loadingCats = false;
  z.inited = true;
  z.catError = errs.length ? errs[0] : '';
  render();
}

function resetZoneSearch(clearQuery = false) {
  const s = state.zones.search;
  if (!s) return;
  s.seq = (s.seq || 0) + 1;
  if (clearQuery) s.q = '';
  s.active = false;
  s.loading = false;
  s.items = [];
  s.page = 1;
  s.noMore = false;
  s.errors = [];
  s.searched = false;
  s.notice = '';
}

/** 专区搜索范围：分类页只搜当前来源并传入分类；分区页搜当前分区的来源 */
function zoneSearchPlan() {
  const z = state.zones;
  if (z.cat) {
    const p = pm.get(z.cat.sourceId);
    // 总开关关闭时，成人来源 / 成人分类一律不参与专区搜索
    if (p && p.enabled !== false && (adultAllowed() || (!sourceIsNsfw(p) && !categoryIsAdult(z.cat)))) return { sources: [p], cat: z.cat, adultOnly: false };
    return { sources: [], cat: z.cat, adultOnly: false };
  }
  if (z.tab === 'r18') {
    if (!adultAllowed()) return { sources: [], cat: null, adultOnly: true };
    return { sources: activeSources(), cat: null, adultOnly: true };
  }
  const srcs = activeSources().filter((p) => !sourceIsNsfw(p) && (p.kind || 'manga') === z.tab);
  return { sources: srcs, cat: null, adultOnly: false };
}

async function loadZoneSearch(more = false) {
  const z = state.zones;
  const s = z.search;
  const q = String(s.q || '').trim();
  if (!q) { toast('请输入搜索关键词'); return; }
  // 成人内容总开关关闭时，成人关键词一律不搜
  if (!adultAllowed() && isNsfwLabel(q)) {
    s.seq = (s.seq || 0) + 1;
    s.items = [];
    s.page = 1;
    s.noMore = false;
    s.loading = false;
    s.errors = [];
    s.searched = true;
    s.active = true;
    s.notice = '成人内容已关闭，这类关键词只在开启「成人内容总开关」后可搜索。';
    render();
    toast('成人内容已关闭，开启「成人内容总开关」后再搜索这类关键词', true);
    return;
  }
  if (more && s.loading) return;
  if (more && s.noMore) { toast('没有更多了'); return; }
  const page = more ? s.page + 1 : 1;
  const seq = s.seq = (s.seq || 0) + 1;
  if (!more) { s.items = []; s.page = 1; s.noMore = false; addSearchHistory(q); }
  s.loading = true;
  s.errors = [];
  s.notice = '';
  s.active = true;
  s.searched = true;
  render();
  const plan = zoneSearchPlan();
  if (!plan.sources.length) {
    s.loading = false;
    s.errors = [];
    s.notice = '当前范围没有可搜索的来源。';
    render();
    return;
  }
  const seen = new Set(s.items.map(bookKeyOf));
  const errs = [];
  let added = 0;
  let unscoped = 0;
  await Promise.all(plan.sources.map(async (p) => {
    try {
      const rt = getRuntime(p.id);
      const opts = plan.cat ? { categoryId: plan.cat.id, categoryName: plan.cat.name } : undefined;
      if (plan.cat && !/categoryId/.test(String(p.script || ''))) unscoped++;
      const items = opts ? await rt.search(q, page, opts) : await rt.search(q, page);
      if (seq !== s.seq) return;
      let n = 0;
      for (const it of (items || [])) {
        if (plan.adultOnly) {
          if (!isAdultBook(it)) continue;
        } else if (adultBlocked(it)) continue;
        const k = bookKeyOf(it);
        if (seen.has(k)) continue;
        seen.add(k);
        rememberBook(it);
        s.items.push(it);
        n++;
      }
      if (n > 0) { added += n; render(); }
    } catch (e) {
      if (seq !== s.seq) return;
      errs.push(p.name + '：' + ((e && e.message) || String(e)));
    }
  }));
  if (seq !== s.seq) return;
  s.errors = errs;
  s.page = page;
  s.loading = false;
  if (plan.cat && unscoped) s.notice = '当前来源不支持按分类限定搜索，已在该来源内搜索。';
  if (more && added === 0) s.noMore = true;
  if (more && added === 0 && !errs.length) toast('没有更多了');
  render();
}

async function loadZoneCat(cat, more = false) {
  const z = state.zones;
  let seq = z.loadSeq || 0;
  if (!more) {
    resetZoneSearch();
    z.cat = cat;
    z.items = [];
    z.page = 1;
    z.noMore = false;
    z.error = '';
    z.loading = false;
    seq = z.loadSeq = (z.loadSeq || 0) + 1;
  } else if (z.loading) {
    return;
  }
  if (more && z.noMore) { toast('没有更多了'); return; }
  const page = more ? z.page + 1 : 1;
  z.loading = true;
  render();
  try {
    const rt = getRuntime(cat.sourceId);
    let items = await rt.category(cat.id, page);
    if ((z.loadSeq || 0) !== seq) return; // 已切换 / 关闭分类，丢弃旧结果
    // 分类本身是成人分类时，分类里的条目整体按成人内容处理（标题没有成人词也一样）
    const catAdult = categoryIsAdult(cat);
    items = (items || []).map((it) => {
      if (catAdult && it && !it.nsfw) it.nsfw = true;
      return it;
    });
    items = items.filter((it) => {
      const adult = isAdultBook(it);
      if (!adultAllowed()) return !adult;
      // 普通分区保持干净，成人内容只放 R18 专区
      return z.tab === 'r18' ? true : !adult;
    });
    if (z.tab === 'r18' && adultAllowed() && z.cat && !catAdult) {
      items = items.filter((it) => isAdultBook(it));
    }
    const seen = new Set(z.items.map(bookKeyOf));
    let added = 0;
    for (const it of items) {
      const k = bookKeyOf(it);
      if (seen.has(k)) continue;
      seen.add(k);
      rememberBook(it);
      z.items.push(it);
      added++;
    }
    z.page = page;
    if (more && added === 0) z.noMore = true;
  } catch (e) {
    if ((z.loadSeq || 0) !== seq) return;
    z.error = (e && e.message) || String(e);
  }
  if ((z.loadSeq || 0) !== seq) return;
  z.loading = false;
  render();
}

async function loadStorageInfo() {
  const est = await Store.storageEstimate();
  let count = 0;
  try { count = await Store.countChapters(); } catch (e) { /* ignore */ }
  state.storageInfo = {
    usage: est && typeof est.usage === 'number' ? est.usage : null,
    quota: est && typeof est.quota === 'number' ? est.quota : null,
    count,
  };
  if (state.view === 'settings' || state.view === 'me' || state.view === 'downloads') render();
}

async function loadStore(force = false) {
  if (state.storeLoading) return;
  if (state.storeItems && !force) return;
  state.storeLoading = true;
  state.storeError = '';
  render();
  const items = builtinCatalog();
  const url = String(settings.storeUrl || '').trim();
  if (url) {
    try {
      const json = await HTTP.requestJSON(url, { timeout: 15000 });
      const list = Array.isArray(json) ? json : (json && Array.isArray(json.plugins) ? json.plugins : []);
      for (const it of list) {
        const p = it && it.plugin ? it.plugin : it;
        if (!p || !p.id) continue;
        items.push({
          id: p.id, name: p.name || p.id, version: p.version || '', kind: p.kind || 'manga',
          nsfw: !!p.nsfw, description: p.description || '', author: p.author || '', plugin: p, remote: true,
        });
      }
    } catch (e) {
      state.storeError = '远程源列表加载失败：' + ((e && e.message) || e);
    }
  }
  state.storeItems = items;
  state.storeLoading = false;
  render();
}

/* ========================================================================== */
/*                              收藏 / 历史 / 书签                              */
/* ========================================================================== */

function toggleShelf(book) {
  const key = bookKeyOf(book);
  if (shelf[key]) {
    delete shelf[key];
    saveShelf();
    toast('已移出书架');
    return false;
  }
  rememberBook(book);
  const prog = progressEntryOf(book);
  shelf[key] = { book, addedAt: Date.now(), progress: prog || null, pinnedAt: 0, groupId: '' };
  saveShelf();
  toast('已加入书架');
  return true;
}

/* ========================================================================== */
/*                                  源管理                                    */
/* ========================================================================== */

async function importPluginText(text, sourceLabel = '') {
  const res = pm.importText(text);
  const parts = [];
  if (res.added.length) parts.push('新增 ' + res.added.length + ' 个');
  if (res.replaced.length) parts.push('更新 ' + res.replaced.length + ' 个');
  if (res.errors && res.errors.length) parts.push('失败 ' + res.errors.length + ' 个：' + res.errors[0]);
  if (res.ok) {
    clearRuntimeCache();
    state.zones.inited = false;
    state.home.items = [];
    toast((sourceLabel ? sourceLabel + '：' : '') + (parts.join('，') || '导入完成'));
  } else {
    toast('导入失败：' + (res.errors && res.errors[0] ? res.errors[0] : '内容无效'), true);
  }
  render();
  return res;
}

async function importPluginFromFiles() {
  const files = await pickFile('.json,.mangahub,.cplugin,application/json,text/plain', true);
  if (!files.length) return;
  for (const f of files) {
    try {
      const text = await readFileText(f);
      await importPluginText(text, f.name);
    } catch (e) {
      toast('读取失败：' + ((e && e.message) || e), true);
    }
  }
}

function sourceEditSheet(plugin) {
  const json = JSON.stringify(JSON.parse(serializePlugin(plugin)), null, 2);
  openSheet({
    title: '编辑来源 · ' + plugin.name,
    html: '<div class="hint">修改后保存即生效；config 里 baseUrl 多个域名用逗号分隔。</div>'
      + '<textarea id="src-edit-ta" class="ta mono" rows="18">' + esc(json) + '</textarea>',
    actions: [
      { text: '取消', onClick: () => closeSheet() },
      {
        text: '保存', primary: true,
        onClick: async () => {
          const ta = document.getElementById('src-edit-ta');
          const text = ta ? ta.value : '';
          const res = pm.importText(text);
          if (res.ok) {
            clearRuntimeCache();
            state.zones.inited = false;
            closeSheet();
            toast('已保存');
            render();
          } else {
            toast('保存失败：' + (res.errors && res.errors[0]), true);
          }
        },
      },
    ],
  });
}

/* ========================================================================== */
/*                              用户数据迁移                                    */
/* ========================================================================== */

async function gzipBytes(bytes) {
  if (typeof CompressionStream === 'undefined') return bytes;
  try {
    const cs = new CompressionStream('gzip');
    const stream = new Blob([bytes]).stream().pipeThrough(cs);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (e) {
    return bytes;
  }
}

async function gunzipBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('当前环境不支持解压');
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function profileObject() {
  return {
    format: 'nangong.user/1',
    app: APP_NAME,
    version: VERSION,
    exportedAt: Date.now(),
    settings: { ...settings },
    shelf: Object.values(shelf),
    shelfGroups: shelfGroups.map((g) => ({ ...g })),
    history,
    marks,
    searchHistory,
    plugins: pm.list().map((p) => ({
      plugin: JSON.parse(pm.exportJson(p.id)),
      enabled: p.enabled,
      builtin: p.builtin,
    })),
  };
}

async function exportProfile() {
  const data = profileObject();
  const json = JSON.stringify(data);
  let bytes = new TextEncoder().encode(json);
  bytes = await gzipBytes(bytes);
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  const res = await saveBytesToPhone('南宫漫画-用户数据-' + stamp + '.nguser', bytes, 'application/gzip');
  return res;
}

function applyProfile(data) {
  if (data.settings && typeof data.settings === 'object') {
    settings = { ...DEFAULT_SETTINGS, ...data.settings };
    if (!Array.isArray(settings.adultSourceIds)) settings.adultSourceIds = [];
    delete settings.sponsors;   // 赞助名单随软件内置，不从用户档案导入
    saveSettings();
    queue.setConcurrency(settings.concurrency);
  }
  shelfGroups = normalizeShelfGroups(data.shelfGroups);
  shelf = {};
  for (const s of (Array.isArray(data.shelf) ? data.shelf : [])) {
    if (s && s.book) {
      rememberBook(s.book);
      const rec = { ...s };
      rec.pinnedAt = Number(rec.pinnedAt) || 0;
      rec.groupId = rec.groupId && findShelfGroup(rec.groupId) ? rec.groupId : '';
      shelf[bookKeyOf(s.book)] = rec;
    }
  }
  saveShelf();
  saveShelfGroups();
  history = Array.isArray(data.history) ? data.history : [];
  for (const h of history) if (h && h.book) rememberBook(h.book);
  saveHistory();
  marks = Array.isArray(data.marks) ? data.marks : [];
  saveMarks();
  searchHistory = Array.isArray(data.searchHistory)
    ? data.searchHistory.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).slice(0, SEARCH_HISTORY_MAX)
    : [];
  saveSearchHistory();
  if (Array.isArray(data.plugins)) {
    for (const rec of data.plugins) {
      const p = rec && rec.plugin ? rec.plugin : rec;
      if (!p || !p.id) continue;
      try {
        pm.install(p);
        if (rec.enabled === false) pm.setEnabled(p.id, false);
      } catch (e) { /* ignore */ }
    }
  }
  clearRuntimeCache();
  resetAdultContentState();
  applyTheme();
  applyBranding();
}

async function importProfileFromFile() {
  const files = await pickFile('.nguser,.json,application/gzip,application/json', false);
  if (!files.length) return;
  try {
    const buf = new Uint8Array(await files[0].arrayBuffer());
    let bytes = buf;
    if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) bytes = await gunzipBytes(buf);
    const text = new TextDecoder('utf-8').decode(bytes);
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || (data.format !== 'nangong.user/1' && !data.shelf && !data.history)) {
      throw new Error('不是南宫漫画的用户数据文件');
    }
    const ok = await sheetConfirm(
      '导入用户数据',
      '<p>将覆盖本机书架、历史、书签、搜索历史与设置，并合并来源插件。</p>'
      + '<p>书架 ' + (Array.isArray(data.shelf) ? data.shelf.length : 0) + ' 本 · 历史 '
      + (Array.isArray(data.history) ? data.history.length : 0) + ' 条 · 书签 '
      + (Array.isArray(data.marks) ? data.marks.length : 0) + ' 个 · 搜索历史 '
      + (Array.isArray(data.searchHistory) ? data.searchHistory.length : 0) + ' 条</p>',
      '确认导入', '取消',
    );
    if (!ok) return;
    applyProfile(data);
    toast('导入完成');
    render();
    loadHome('hot');
  } catch (e) {
    toast('导入失败：' + ((e && e.message) || e), true);
    render();
  }
}

/* ========================================================================== */
/*                                  路由                                      */
/* ========================================================================== */

function pushNav() {
  state.nav.push({ view: state.view, params: state.params });
}

function go(view, params = {}) {
  pushNav();
  state.view = view;
  state.params = params;
  render();
}

function closeZoneCat() {
  const z = state.zones;
  if (!z.cat) return false;
  z.cat = null;
  z.items = [];
  z.page = 1;
  z.error = '';
  z.noMore = false;
  z.loading = false;
  z.loadSeq = (z.loadSeq || 0) + 1;
  resetZoneSearch();
  return true;
}

function switchTab(tab) {
  state.nav = [];
  state.view = tab;
  state.params = {};
  // 重新点底部「专区」标签：回到分类列表，不停在上一次打开的分类里
  if (tab === 'zones') { closeZoneCat(); resetZoneSearch(); }
  render();
  if (tab === 'home' && !state.home.items.length) loadHome(state.home.tab);
  if (tab === 'zones' && !state.zones.inited && !state.zones.loadingCats) loadZoneCats();
  if (tab === 'me') loadStorageInfo();
}

function back() {
  const prev = state.nav.pop();
  if (prev) {
    state.view = prev.view;
    state.params = prev.params;
    render();
    if (state.view === 'downloads') { refreshDownloadRecords(); loadStorageInfo(); }
    return true;
  }
  // 专区的分类详情：先退回专区分类列表，不直接跳回首页
  if (state.view === 'zones' && closeZoneCat()) {
    render();
    return true;
  }
  // 专区搜索中按返回：先清掉搜索结果，回到当前分区的分类列表
  if (state.view === 'zones' && state.zones.search && state.zones.search.active) {
    resetZoneSearch();
    render();
    return true;
  }
  if (state.view !== 'home') {
    state.view = 'home';
    state.params = {};
    render();
    return true;
  }
  return false;
}

function onBack() {
  if (animePlayer.isOpen) {
    if (animePlayer.isFullscreen) { animePlayer.setFullscreen(false); return true; }
    animePlayer.close(); return true;
  }
  if (mangaReader.isOpen) { mangaReader.close(); return true; }
  if (novelReader.isOpen) { novelReader.close(); return true; }
  const sheetRoot = document.getElementById('sheet-root');
  if (sheetRoot && sheetRoot.classList.contains('open')) { closeSheet(); return true; }
  return back();
}

window.__onBack = onBack;

/* ========================================================================== */
/*                                  渲染                                      */
/* ========================================================================== */

function tabbar() {
  const tabs = [
    ['home', '首页', '⌂'],
    ['zones', '专区', '▦'],
    ['shelf', '书架', '☆'],
    ['me', '我的', '☰'],
  ];
  const cur = state.view === 'search' ? 'home' : state.view;
  return '<nav class="tabbar">' + tabs.map(([id, label, icon]) =>
    '<button class="tab' + (cur === id ? ' on' : '') + '" data-act="tab" data-tab="' + id + '">'
    + '<span class="tab-icon">' + icon + '</span><span>' + label + '</span></button>').join('') + '</nav>';
}

function topbar({ title = '', back: hasBack = false, right = '', backAct = 'back' } = {}) {
  return '<header class="topbar">'
    + (hasBack ? '<button class="icon-btn" data-act="' + esc(backAct) + '">‹</button>' : '')
    + '<div class="topbar-title ellipsis">' + esc(title) + '</div>'
    + '<div class="topbar-right">' + right + '</div></header>';
}

function sourceBadge(b, mini) {
  const name = (b && b.sourceName) ? String(b.sourceName) : '';
  if (!name) return '';
  return '<span class="badge src' + (mini ? ' mini' : '') + '">' + esc(name) + '</span>';
}

function bookCard(b) {
  const key = bookKeyOf(b);
  rememberBook(b);
  const kind = b.kind || 'manga';
  const kindTag = kind === 'novel' ? '<span class="badge kind-novel">小说</span>'
    : (kind === 'anime' ? '<span class="badge kind-anime">动漫</span>' : '');
  const nsfwTag = (b.nsfw || sourceIsNsfw(pm.get(b.sourceId)) || isManualAdultSource(b.sourceId)) ? '<span class="badge kind-r18">R18</span>' : '';
  return '<div class="card" data-act="book" data-key="' + esc(key) + '">'
    + '<div class="cover-wrap"><img loading="lazy" src="' + esc(coverUrl(b)) + '" alt="" onerror="this.style.visibility=\'hidden\'">'
    + kindTag + nsfwTag + sourceBadge(b) + '</div>'
    + '<div class="card-title">' + esc(b.title) + '</div>'
    + '<div class="card-sub">' + esc(b.author || '') + '</div>'
    + '</div>';
}

function gridHtml(items) {
  return '<div class="grid">' + items.map(bookCard).join('') + '</div>';
}

function skeleton(text) {
  return '<div class="loading-line"><span class="spin"></span> ' + esc(text || '加载中…') + '</div>';
}

function emptyHtml(text, btnHtml = '') {
  return '<div class="empty"><p>' + esc(text) + '</p>' + (btnHtml || '') + '</div>';
}

function segRow(items, current, act) {
  return '<div class="seg-row">' + items.map(([id, label]) =>
    '<button class="seg' + (current === id ? ' on' : '') + '" data-act="' + act + '" data-tab="' + id + '">' + esc(label) + '</button>').join('') + '</div>';
}

/* ------------------------------ 首页 ------------------------------ */

function viewHome() {
  const h = state.home;
  const items = h.items.filter((it) => !adultBlocked(it));
  const kindLabel = h.kind === 'anime' ? '动漫' : (h.kind === 'novel' ? '小说' : '漫画');
  let body;
  if (!items.length && h.loading) {
    body = skeleton('正在加载' + kindLabel + (h.tab === 'latest' ? '最新更新' : '热门') + '…');
  } else if (!items.length && h.error) {
    body = emptyHtml(h.error, '<button class="btn" data-act="home-refresh">重试</button>');
  } else if (!items.length) {
    body = emptyHtml('没有拿到' + kindLabel + '内容，检查一下网络或启用更多' + kindLabel + '来源。',
      '<button class="btn" data-act="home-refresh">刷新</button>'
      + '<button class="btn" data-act="nav" data-view="store">看看源商店</button>');
  } else {
    body = (h.error ? '<div class="hint err">' + esc(h.error) + '</div>' : '')
      + gridHtml(items)
      + (h.loading ? skeleton('加载中…') : '<button class="btn wide" data-act="home-more">加载更多</button>');
  }
  const kinds = segRow([['manga', '漫画'], ['anime', '动漫'], ['novel', '小说']], h.kind || 'manga', 'home-kind');
  const srcs = homeSources(h.kind);
  const srcRow = srcs.length
    ? '<div class="src-row">'
      + '<button class="chip' + (!h.sourceId ? ' on' : '') + '" data-act="home-source" data-source="">全部来源</button>'
      + srcs.map((p) => '<button class="chip' + (h.sourceId === p.id ? ' on' : '') + '" data-act="home-source" data-source="' + esc(p.id) + '">' + esc(p.name) + '</button>').join('')
      + '</div>'
    : '';
  return '<header class="topbar home-topbar"><div class="brand home-brand">'
    + '<img class="brand-logo" src="' + esc(appLogoUrl()) + '" alt="" onerror="this.style.visibility=\'hidden\'">'
    + '<span class="brand-name">' + esc(appBrandName()) + '</span></div>'
    + '<div class="home-clock" id="home-clock" aria-label="当前时间">' + homeClockHtml() + '</div></header>'
    + '<div class="searchbar" data-act="nav" data-view="search"><span class="sb-icon">⌕</span> 搜索漫画 / 动漫 / 小说…</div>'
    + kinds
    + srcRow
    + segRow([['hot', '热门'], ['latest', '最新更新']], h.tab, 'home-tab')
    + body;
}

/* ------------------------------ 搜索 ------------------------------ */

/** 搜索历史（首页搜索与专区搜索共用同一份本地记录） */
function searchHistoryHtml(target) {
  const hist = visibleSearchHistory();
  if (!hist.length) return '';
  const clickAct = target === 'zone' ? 'zone-search-history' : 'search-history';
  return '<div class="search-history"><div class="sh-head"><span>搜索历史</span>'
    + '<button class="btn small" data-act="clear-search-history">清空</button></div>'
    + '<div class="sh-list">' + hist.map((q) =>
      '<div class="sh-item"><button class="sh-word" data-act="' + clickAct + '" data-q="' + esc(q) + '">' + esc(q) + '</button>'
      + '<button class="sh-del" data-act="del-search-history" data-q="' + esc(q) + '" aria-label="删除搜索记录">✕</button></div>').join('')
    + '</div></div>';
}

function viewSearch() {
  const s = state.search;
  const kind = s.kind || 'all';
  const kindLabel = kind === 'manga' ? '漫画' : (kind === 'anime' ? '动漫' : (kind === 'novel' ? '小说' : ''));
  const sources = searchSources(kind);
  const curSource = String(s.sourceId || '');
  const chosen = curSource ? sources.filter((p) => p.id === curSource) : [];
  if (curSource && !chosen.length) s.sourceId = '';
  const items = s.items.filter((it) => !adultBlocked(it));
  const errors = s.errors.length ? '<div class="hint err">' + esc(s.errors.join('；')) + '</div>' : '';
  let body;
  if (!sources.length) {
    body = emptyHtml('当前没有启用的' + (kindLabel || '') + '来源。', '<button class="btn" data-act="nav" data-view="store">去源商店</button>');
  } else if (s.loading && !items.length) body = skeleton('搜索中…');
  else if (!s.searched) body = emptyHtml(!chosen.length
    ? (kind === 'all' ? '输入关键词，在所有启用的来源里一起搜；也可以点上面的来源只搜一个来源。' : '输入关键词，在启用的' + kindLabel + '来源里搜；也可以点上面的来源只搜一个来源。')
    : ('输入关键词，只在「' + chosen[0].name + '」里搜。'));
  else if (!items.length) body = errors + emptyHtml(s.errors.length ? '没有搜到结果。部分来源报错，见上方。' : '没有搜到相关结果。', '');
  else body = errors + gridHtml(items) + (s.loading ? skeleton('加载中…') : '<button class="btn wide" data-act="search-more">加载更多</button>');
  const historyHtml = searchHistoryHtml('search');
  const placeholder = kind === 'all' ? '漫画 / 动漫 / 小说关键词' : kindLabel + '关键词';
  const scopeHint = chosen.length
    ? '当前来源：' + chosen[0].name + '，只搜这个来源。'
    : '当前启用 ' + sources.length + ' 个' + (kind === 'all' ? '来源，合并搜索。' : kindLabel + '来源，只搜' + kindLabel + '。');
  const srcRow = sources.length
    ? '<div class="src-row">'
      + '<button class="chip' + (!chosen.length ? ' on' : '') + '" data-act="search-source" data-source="">全部来源</button>'
      + sources.map((p) => '<button class="chip' + (chosen.length && chosen[0].id === p.id ? ' on' : '') + '" data-act="search-source" data-source="' + esc(p.id) + '">' + esc(p.name) + '</button>').join('')
      + '</div>'
    : '';
  return '<header class="topbar"><button class="icon-btn" data-act="back">‹</button>'
    + '<form id="search-form" class="search-form"><input id="search-input" class="search-input" type="search" placeholder="' + esc(placeholder) + '" value="' + esc(s.q) + '">'
    + '<button class="btn primary" type="submit">搜索</button></form></header>'
    + segRow([['all', '全部'], ['manga', '漫画'], ['anime', '动漫'], ['novel', '小说']], kind, 'search-kind')
    + srcRow
    + '<div class="hint">' + esc(scopeHint) + '</div>'
    + historyHtml
    + body;
}

/* ------------------------------ 专区 ------------------------------ */

function zoneSearchBar() {
  const z = state.zones;
  const s = z.search;
  let ph = '在漫画专区搜索…';
  if (z.cat) ph = '在「' + (z.cat.name || '分类') + '」中搜索…';
  else if (z.tab === 'anime') ph = '在动漫专区搜索…';
  else if (z.tab === 'novel') ph = '在小说专区搜索…';
  else if (z.tab === 'r18') ph = '在 R18 专区搜索…';
  return '<div class="zone-search"><form id="zone-search-form" class="search-form">'
    + '<input id="zone-search-input" class="search-input" type="search" placeholder="' + esc(ph) + '" value="' + esc(s.q || '') + '">'
    + '<button class="btn primary" type="submit">搜索</button></form>'
    + searchHistoryHtml('zone') + '</div>';
}

function zoneSearchBodyHtml() {
  const z = state.zones;
  const s = z.search;
  const q = String(s.q || '').trim();
  const items = (s.items || []).filter((it) => !adultBlocked(it));
  let scope;
  if (z.cat) scope = '在分类「' + (z.cat.name || '') + '」中搜索「' + q + '」';
  else {
    const label = z.tab === 'anime' ? '动漫' : (z.tab === 'novel' ? '小说' : (z.tab === 'r18' ? 'R18' : '漫画'));
    scope = '在' + label + '专区搜索「' + q + '」';
  }
  const errHtml = s.errors.length ? '<div class="hint err">' + esc(s.errors.join('；')) + '</div>' : '';
  const noticeHtml = s.notice ? '<div class="hint">' + esc(s.notice) + '</div>' : '';
  let body;
  if (s.loading && !items.length) body = skeleton('搜索中…');
  else if (!items.length) body = emptyHtml(s.searched ? '没有搜到相关结果。可以换个关键词或换个来源试试。' : '');
  else {
    body = gridHtml(items) + (s.loading ? skeleton('加载中…')
      : (s.noMore ? '<div class="hint">没有更多了</div>' : '<button class="btn wide" data-act="zone-search-more">加载更多</button>'));
  }
  return '<div class="hint zone-search-hint">' + esc(scope) + ' · 共 ' + items.length + ' 本'
    + ' <button class="btn small" data-act="zone-search-clear">清除搜索</button></div>'
    + errHtml + noticeHtml + body;
}

function viewZones() {
  const z = state.zones;
  // 关掉成人内容后，若还停留在 R18 分区则自动切回漫画
  if (z.tab === 'r18' && !adultAllowed()) {
    z.tab = 'manga';
    z.cat = null;
    z.cats = [];
    z.items = [];
    z.inited = false;
    resetZoneSearch();
  }
  const tabs = [['manga', '漫画'], ['novel', '小说'], ['anime', '动漫']];
  if (adultAllowed()) tabs.push(['r18', 'R18 专区']);
  const seg = segRow(tabs, z.tab, 'zone-tab');
  const animeHint = z.tab === 'anime'
    ? '<div class="hint">公开番剧源按分类聚合 · <button class="btn small" data-act="nav" data-view="anime-health">源测速</button></div>'
    : '';
  const searchBar = zoneSearchBar();
  const searching = !!(z.search && z.search.active);

  const cats = z.cats.filter((c) => adultAllowed() || !categoryIsAdult(c));
  if (z.cat) {
    const items = z.items.filter((it) => !adultBlocked(it));
    let body;
    if (searching) body = zoneSearchBodyHtml();
    else if (z.loading && !items.length) body = skeleton('加载中…');
    else if (z.error && !items.length) body = emptyHtml('加载失败：' + z.error, '<button class="btn" data-act="zone-reload">重试</button>');
    else if (!items.length) body = emptyHtml('这个分类暂时没有内容。');
    else {
      body = gridHtml(items) + (z.loading ? skeleton('加载中…') : '<button class="btn wide" data-act="zone-more">加载更多</button>');
    }
    return topbar({ title: z.cat.name, back: true, backAct: 'zone-back', right: '<span class="badge src">' + esc(z.cat.sourceName || '') + '</span>' })
      + searchBar
      + animeHint
      + (searching ? '' : '<div class="hint">' + (z.tab === 'r18' ? 'R18 专区 · ' : '') + '共 ' + items.length + ' 本</div>')
      + body;
  }

  let body = '';
  if (searching) body = zoneSearchBodyHtml();
  else if (z.loadingCats && !cats.length) body = skeleton('正在加载分类…');
  else if (!cats.length) {
    if (z.tab === 'r18') {
      body = emptyHtml('当前来源没有解码出 R18 分类标签。可以：'
        + '① 在设置里确认已开启成人内容；② 安装带 nsfw 标记的来源；'
        + '③ 直接在搜索里搜关键词（已开启成人内容时不会被过滤）。',
        '<button class="btn" data-act="nav" data-view="store">去源商店</button>');
      body += '<div class="kw-wrap"><div class="hint">常用关键词</div><div class="chips">'
        + NSFW_KEYWORDS.slice(0, 24).map((k) => '<button class="chip" data-act="kw-search" data-kw="' + esc(k) + '">' + esc(k) + '</button>').join('')
        + '</div></div>';
    } else {
      body = emptyHtml('这个分区还没有分类。可以在「我的 → 漫画源」启用对应类型的来源。',
        '<button class="btn" data-act="nav" data-view="store">去源商店</button>');
    }
    if (z.catError) body = '<div class="hint err">' + esc(z.catError) + '</div>' + body;
  } else {
    const groups = new Map();
    for (const c of cats) {
      const g = c.sourceName || c.sourceId;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(c);
    }
    body = [...groups.entries()].map(([name, list]) =>
      '<div class="zone-group"><div class="zone-src">' + esc(name) + '</div><div class="chips">'
      + list.map((c) => '<button class="chip' + (c.nsfw ? ' nsfw' : '') + '" data-act="zone-cat" data-source="' + esc(c.sourceId) + '" data-cat="' + esc(c.id) + '">' + esc(c.name) + '</button>').join('')
      + '</div></div>').join('');
    if (z.catError) body = '<div class="hint err">' + esc(z.catError) + '</div>' + body;
  }

  return '<header class="topbar"><div class="brand">专区</div>'
    + '<div class="topbar-right"><button class="icon-btn" data-act="nav" data-view="anime-health" title="动漫源测速">⚡</button>'
    + '<button class="icon-btn" data-act="zone-refresh" title="刷新分类">↻</button></div></header>'
    + seg + searchBar + animeHint + body;
}

/* ------------------------------ 书架 / 历史 / 书签 ------------------------------ */

function shelfKindOf(book) {
  const k = book && book.kind;
  return k === 'anime' || k === 'novel' ? k : 'manga';
}

function openShelfGroupPicker(key) {
  const rec = shelf[key];
  if (!rec) return;
  const current = rec.groupId && findShelfGroup(rec.groupId) ? rec.groupId : '';
  const items = (current ? [{ id: '', name: '移出分组' }] : []).concat(shelfGroups);
  const html = '<div class="hint">选择《' + esc(rec.book.title) + '》所在的分组。分组只用于书架归类，不影响阅读进度。</div>'
    + '<div class="group-pick-list">' + items.map((g) =>
      '<button class="pick-item' + (current === g.id ? ' on' : '') + '" data-act="shelf-move-set" data-key="' + esc(key) + '" data-group="' + esc(g.id) + '">'
      + '<span class="ellipsis">' + esc(g.name) + '</span><span class="pick-check">' + (current === g.id ? '✓' : '') + '</span></button>').join('') + '</div>'
    + '<button class="btn wide" data-act="shelf-group-new" data-key="' + esc(key) + '">＋ 新建分组并加入</button>';
  openSheet({ title: '移动到分组', html, actions: [{ text: '关闭', onClick: () => closeSheet() }] });
}

function openShelfGroupsSheet() {
  const rows = shelfGroups.map((g) => {
    const count = Object.values(shelf).filter((rec) => rec && rec.book && rec.groupId === g.id && !adultBlocked(rec.book)).length;
    return '<div class="group-row"><div class="group-row-main"><b class="ellipsis">' + esc(g.name) + '</b><small>' + count + ' 本</small></div>'
      + '<button class="btn small" data-act="shelf-group-rename" data-id="' + esc(g.id) + '">重命名</button>'
      + '<button class="btn small danger" data-act="shelf-group-del" data-id="' + esc(g.id) + '">删除</button></div>';
  }).join('');
  const html = '<div class="hint">自定义书架分组：新建分组后，在书的「分组」里选择即可。删除分组只取消归类，书仍留在书架。</div>'
    + (rows || '<div class="empty-slim">还没有自定义分组，点下方按钮新建一个。</div>')
    + '<button class="btn wide" data-act="shelf-group-new">＋ 新建分组</button>';
  openSheet({ title: '分组管理', html, actions: [{ text: '完成', primary: true, onClick: () => closeSheet() }] });
}

function viewShelf() {
  const shelfList = visibleShelfRecords();
  const historyList = visibleHistory();
  const markList = visibleMarks();
  const seg = segRow([['shelf', '书架 ' + shelfList.length], ['history', '历史 ' + historyList.length], ['marks', '书签 ' + markList.length]], state.shelfTab, 'shelf-tab');
  let body = '';
  if (state.shelfTab === 'shelf') {
    const validGroup = (id) => !!(id && findShelfGroup(id));
    if (state.shelfGroup !== 'all' && !validGroup(state.shelfGroup)) state.shelfGroup = 'all';
    const kindCounts = { all: shelfList.length, manga: 0, anime: 0, novel: 0 };
    for (const rec of shelfList) kindCounts[shelfKindOf(rec.book)]++;
    const kind = ['manga', 'anime', 'novel'].includes(state.shelfKind) ? state.shelfKind : 'all';
    state.shelfKind = kind;
    const byKind = kind === 'all' ? shelfList : shelfList.filter((rec) => shelfKindOf(rec.book) === kind);

    const groupCounts = {};
    for (const g of shelfGroups) groupCounts[g.id] = 0;
    for (const rec of byKind) {
      const gid = validGroup(rec.groupId) ? rec.groupId : '';
      if (gid) groupCounts[gid]++;
    }
    const list = byKind.filter((rec) => {
      if (state.shelfGroup === 'all') return true;
      const gid = validGroup(rec.groupId) ? rec.groupId : '';
      return gid === state.shelfGroup;
    });

    const kindRow = '<div class="seg-row shelf-kind-row">'
      + [['all', '全部'], ['manga', '漫画'], ['anime', '动漫'], ['novel', '小说']].map(([id, label]) =>
        '<button class="seg' + (kind === id ? ' on' : '') + '" data-act="shelf-kind" data-kind="' + id + '">' + label
        + ' <small>' + (kindCounts[id] || 0) + '</small></button>').join('') + '</div>';

    const groupBar = '<div class="shelf-group-bar"><div class="shelf-group-scroll">'
      + '<button class="chip' + (state.shelfGroup === 'all' ? ' on' : '') + '" data-act="shelf-group-filter" data-group="all">全部</button>'
      + shelfGroups.map((g) => '<button class="chip' + (state.shelfGroup === g.id ? ' on' : '') + '" data-act="shelf-group-filter" data-group="' + esc(g.id) + '">'
        + esc(g.name) + ' <small>' + (groupCounts[g.id] || 0) + '</small></button>').join('')
      + '</div><button class="btn small" data-act="shelf-groups">管理</button></div>';

    let listHtml = '';
    if (!shelfList.length) {
      listHtml = emptyHtml('书架还是空的，去首页或专区找一本加进来，再用上方按钮按漫画 / 动漫 / 小说分类或建分组。');
    } else if (!list.length) {
      listHtml = emptyHtml('当前分类 / 分组下还没有书。', '<button class="btn" data-act="shelf-filter-reset">查看全部</button>');
    } else {
      listHtml = '<div class="shelf-list">' + list.map((rec) => {
        const b = rec.book;
        const key = bookKeyOf(b);
        rememberBook(b);
        const p = rec.progress;
        const kindOfBook = shelfKindOf(b);
        const kindName = kindOfBook === 'anime' ? '动漫' : (kindOfBook === 'novel' ? '小说' : '漫画');
        const pinned = !!rec.pinnedAt;
        const gname = rec.groupId ? shelfGroupName(rec.groupId) : '';
        const progText = p
          ? (p.chapterTitle || '') + (p.totalPages ? ' · 第 ' + (Math.min(p.pageIndex + 1, p.totalPages)) + '/' + p.totalPages + ' 页' : '')
          : (kindOfBook === 'anime' ? '还没开始看' : '还没开始读');
        return '<div class="shelf-item' + (pinned ? ' pinned' : '') + '">'
          + '<div class="shelf-cover" data-act="book" data-key="' + esc(key) + '"><img loading="lazy" src="' + esc(coverUrl(b)) + '" alt="">' + sourceBadge(b, true) + '</div>'
          + '<div class="shelf-info">'
          + '<div class="shelf-title ellipsis" data-act="book" data-key="' + esc(key) + '">' + (pinned ? '<span class="pin-dot">置顶</span>' : '') + esc(b.title) + '</div>'
          + '<div class="shelf-sub ellipsis">' + esc(b.author || '') + ' · ' + esc(b.sourceName || '') + '</div>'
          + '<div class="shelf-tags"><span class="shelf-tag kind-' + kindOfBook + '">' + kindName + '</span>'
          + (gname ? '<span class="shelf-tag group">' + esc(gname) + '</span>' : '') + '</div>'
          + '<div class="shelf-prog ellipsis">' + esc(progText) + '</div>'
          + '<div class="shelf-actions">'
          + '<button class="btn small primary" data-act="resume" data-key="' + esc(key) + '">' + (p ? '继续' : '阅读') + '</button>'
          + '<button class="btn small" data-act="shelf-pin" data-key="' + esc(key) + '">' + (pinned ? '取消置顶' : '置顶') + '</button>'
          + '<button class="btn small" data-act="shelf-group-move" data-key="' + esc(key) + '">分组</button>'
          + '<button class="btn small danger" data-act="unshelf" data-key="' + esc(key) + '">移除</button>'
          + '</div></div></div>';
      }).join('') + '</div>';
    }
    body = (shelfList.length ? kindRow + groupBar : '') + listHtml;
  } else if (state.shelfTab === 'history') {
    if (!historyList.length) body = emptyHtml('还没有阅读历史。');
    else {
      body = '<div class="rows">' + historyList.map((h) => {
        if (h.book) rememberBook(h.book);
        const pos = h.totalPages ? '第 ' + Math.min((h.pageIndex || 0) + 1, h.totalPages) + '/' + h.totalPages + ' 页' : (h.ratio ? '读完 ' + Math.round((h.ratio || 0) * 100) + '%' : '');
        return '<div class="row" data-act="open-history" data-key="' + esc(h.key) + '">'
          + '<div class="row-thumb"><img loading="lazy" src="' + esc(coverUrl(h.book)) + '" alt="">' + sourceBadge(h.book, true) + '</div>'
          + '<div class="row-main"><div class="row-title ellipsis">' + esc(h.book ? h.book.title : h.key) + '</div>'
          + '<div class="row-sub ellipsis">' + esc(h.chapterTitle || '') + (pos ? ' · ' + esc(pos) : '') + '</div>'
          + '<div class="row-sub ellipsis">' + esc(nowText(h.updatedAt)) + '</div></div>'
          + '<div class="row-actions"><button class="btn small" data-act="del-history" data-key="' + esc(h.key) + '">删</button></div>'
          + '</div>';
      }).join('') + '</div>'
        + '<button class="btn wide danger" data-act="clear-history">清空历史</button>';
    }
  } else {
    if (!markList.length) body = emptyHtml('还没有书签。阅读时点右上角「书签」就能标记。');
    else {
      body = '<div class="rows">' + markList.map((m) => {
        if (m.book) rememberBook(m.book);
        const pos = m.total ? '第 ' + Math.min((m.pageIndex || 0) + 1, m.total) + '/' + m.total + ' 页' : (m.ratio ? '进度 ' + Math.round((m.ratio || 0) * 100) + '%' : '');
        return '<div class="row" data-act="open-mark" data-id="' + esc(m.id) + '">'
          + '<div class="row-thumb"><img loading="lazy" src="' + esc(coverUrl(m.book)) + '" alt="">' + sourceBadge(m.book, true) + '</div>'
          + '<div class="row-main"><div class="row-title ellipsis">' + esc(m.book ? m.book.title : '') + '</div>'
          + '<div class="row-sub ellipsis">' + esc(m.chapterTitle || '') + (pos ? ' · ' + esc(pos) : '') + '</div>'
          + '<div class="row-sub ellipsis">' + esc(nowText(m.createdAt)) + '</div></div>'
          + '<div class="row-actions"><button class="btn small" data-act="del-mark" data-id="' + esc(m.id) + '">删</button></div>'
          + '</div>';
      }).join('') + '</div>';
    }
  }
  return '<header class="topbar"><div class="brand">我的书架</div>'
    + (state.shelfTab === 'shelf' ? '<div class="topbar-right"><button class="btn small" data-act="shelf-group-new">＋ 新建分组</button></div>' : '')
    + '</header>' + seg + body;
}

/* ------------------------------ 我的 ------------------------------ */

function viewMe() {
  const si = state.storageInfo;
  const storageText = si
    ? (si.usage !== null ? humanSize(si.usage) + (si.quota ? ' / ' + humanSize(si.quota) : '') : '-')
      + ' · 已下载 ' + si.count + ' 章'
    : '点击刷新存储信息';
  const items = [
    ['downloads', '下载管理', '已下载章节 · 导出 CBZ / TXT'],
    ['anime-health', '动漫源测速', '延迟 · 流畅度 · 可用性检测'],
    ['store', '源商店', '浏览并安装可选来源'],
    ['sources', '漫画源与插件', '启停 / 编辑 / 导入导出 / 分享码'],
    ['settings', '设置', '成人内容 · 阅读 · 存储'],
    ['migrate', '用户数据迁移', '导出 / 导入 本地用户档案'],
    ['author-words', '关于作者的初衷', '免费 · 禁止倒卖'],
    ['sponsors', '赞助名单', '感谢支持者'],
    ['contact', '联系作者', 'QQ · 邮箱'],
  ];
  return '<header class="topbar"><div class="brand">我的</div></header>'
    + '<div class="card-block">'
    + '<div class="profile"><div class="avatar"><img src="' + esc(appLogoUrl()) + '" alt=""></div><div class="profile-info"><div class="profile-name">本地用户档案</div>'
    + '<div class="profile-sub">书架 ' + visibleShelfRecords().length + ' · 历史 ' + visibleHistory().length + ' · 书签 ' + visibleMarks().length + '</div>'
    + '<div class="profile-sub">存储 ' + esc(storageText) + '</div></div></div>'
    + '</div>'
    + '<div class="menu">' + items.map(([v, t, s]) =>
      '<button class="menu-item" data-act="nav" data-view="' + v + '"><span class="mi-main"><b>' + esc(t) + '</b><small>' + esc(s) + '</small></span><span class="mi-arrow">›</span></button>').join('')
    + '</div>'
    + '<div class="about-line">' + esc(APP_NAME) + ' v' + VERSION + ' · MIT 开源 · 本地优先</div>'
    + '<button class="btn wide" data-act="about">关于与开源协议</button>';
}

/* ------------------------------ 赞助名单 ------------------------------ */

function viewSponsors() {
  const list = sponsorList();
  const rows = list.map((sp) => {
    const av = sp.avatar
      ? '<span class="avatar sponsor-avatar"><img src="' + esc(sp.avatar) + '" alt=""></span>'
      : '<span class="avatar sponsor-avatar">' + esc(sp.name.slice(0, 1)) + '</span>';
    return '<div class="row">' + av
      + '<div class="row-main"><div class="row-title ellipsis">' + esc(sp.name) + '</div>'
      + '<div class="row-sub ellipsis">赞助者</div></div>'
      + '</div>';
  }).join('');
  const body = list.length
    ? '<div class="rows">' + rows + '</div>'
    : emptyHtml('名单还是空的。');
  return topbar({ title: '赞助名单', back: true })
    + '<div class="block">'
    + '<div class="hint">感谢以下朋友的赞助与支持。名单随软件内置、只读；如需加入或修改，请联系作者。</div>'
    + '</div>'
    + body;
}

/* ------------------------------ 联系作者 ------------------------------ */

function viewContact() {
  return topbar({ title: '联系作者', back: true })
    + '<div class="block">'
    + '<div class="hint">反馈问题、提交建议或申请收录来源，可通过以下方式联系作者。</div>'
    + '</div>'
    + '<div class="rows">'
    + '<div class="row"><div class="row-main"><div class="row-title ellipsis">QQ</div><div class="row-sub ellipsis">' + esc(AUTHOR_QQ) + '</div></div>'
    + '<div class="row-actions"><button class="btn small primary" data-act="copy-author" data-kind="qq">复制</button></div></div>'
    + '<div class="row"><div class="row-main"><div class="row-title ellipsis">邮箱</div><div class="row-sub ellipsis">' + esc(AUTHOR_EMAIL) + '</div></div>'
    + '<div class="row-actions"><button class="btn small primary" data-act="copy-author" data-kind="email">复制</button></div></div>'
    + '</div>';
}

/* ------------------------------ 关于作者的初衷 ------------------------------ */

function viewAuthorWords() {
  return topbar({ title: '关于作者的初衷', back: true })
    + '<div class="block">'
    + '<div class="author-note">'
    + AUTHOR_WORDS.map((p) => '<p>' + esc(p) + '</p>').join('')
    + '</div>'
    + '</div>'
    + '<div class="about-line">—— ' + esc(APP_NAME) + ' 作者</div>';
}

/* ------------------------------ 详情 ------------------------------ */

function viewDetail() {
  const d = state.detail;
  const b = d.book;
  if (!b) return topbar({ title: '详情', back: true }) + emptyHtml('没有书');
  if (adultBlocked(b)) {
    return topbar({ title: '详情', back: true })
      + emptyHtml('成人内容已关闭。开启「设置 → 成人内容总开关」后再查看。',
        '<button class="btn primary" data-act="nav" data-view="settings">去设置</button>');
  }
  rememberBook(b);
  const key = bookKeyOf(b);
  const onShelf = !!shelf[key];
  const prog = progressEntryOf(b);
  const isNovel = (b.kind || 'manga') === 'novel';
  const isAnime = (b.kind || 'manga') === 'anime';
  const kindLabel = isAnime ? '动漫' : (isNovel ? '小说' : '漫画');
  const kindClass = isAnime ? 'kind-anime' : (isNovel ? 'kind-novel' : '');
  const progText = prog
    ? (prog.chapterTitle || '') + (prog.totalPages ? ' · 第 ' + Math.min((prog.pageIndex || 0) + 1, prog.totalPages) + '/' + prog.totalPages + ' 页' : (prog.ratio ? ' · ' + Math.round(prog.ratio * 100) + '%' : ''))
    : '';

  let chHtml = '';
  if (d.loading && !d.chapters.length) {
    chHtml = skeleton('正在获取目录…');
  } else if (d.error && !d.chapters.length) {
    chHtml = emptyHtml('目录加载失败：' + d.error, '<button class="btn" data-act="detail-reload">重试</button>');
  } else if (!d.chapters.length) {
    chHtml = emptyHtml('没有章节。');
  } else {
    const refreshHint = d.loading
      ? skeleton('目录来自本地缓存，正在刷新…')
      : (d.error ? '<div class="hint err">刷新失败：' + esc(d.error) + '（显示上次缓存）</div>' : '');
    chHtml = refreshHint + d.chapters.map((c, i) => {
      const sel = d.sel.has(i);
      const dlDone = !!(d.downloaded && c && c.id !== undefined && d.downloaded.has(Store.chapterKey(b.sourceId, b.id, c.id)));
      const dateText = (dlDone ? '已下' + (c.date ? ' · ' : '') : '') + (c.date || '');
      if (isAnime) {
        return '<div class="ch-row' + (sel ? ' sel' : '') + '">'
          + '<button class="ch-box" data-act="ch-select" data-idx="' + i + '">' + (sel ? '✓' : '') + '</button>'
          + '<button class="ch-title" data-act="ch-read" data-idx="' + i + '">▶ ' + esc(c.title) + '</button>'
          + '<span class="ch-date">' + esc(dateText) + '</span>'
          + '<button class="ch-dl" data-act="dl-ch" data-idx="' + i + '">↓</button>'
          + '</div>';
      }
      return '<div class="ch-row' + (sel ? ' sel' : '') + '">'
        + '<button class="ch-box" data-act="ch-select" data-idx="' + i + '">' + (sel ? '✓' : '') + '</button>'
        + '<button class="ch-title" data-act="ch-read" data-idx="' + i + '">' + esc(c.title) + '</button>'
        + '<span class="ch-date">' + esc(dateText) + '</span>'
        + '<button class="ch-dl" data-act="dl-ch" data-idx="' + i + '">↓</button>'
        + '</div>';
    }).join('');
  }

  const selCount = d.sel.size;
  const actions = '<div class="action-row">'
    + '<button class="btn primary grow" data-act="read-start">' + (isAnime ? (prog ? '继续播放' : '开始播放') : (prog ? '继续阅读' : (isNovel ? '开始阅读' : '从头阅读'))) + '</button>'
    + '<button class="btn' + (onShelf ? ' on' : '') + '" data-act="shelf-toggle">' + (onShelf ? '已收藏' : '加书架') + '</button>'
    + '</div>';

  const wholeJob = isNovel ? wholeBookJobs.get(key) : null;
  const wholeTxtHtml = (isNovel && d.chapters.length)
    ? '<div class="block"><button class="btn wide primary" id="dl-whole-btn" data-act="dl-whole-txt">'
      + esc(wholeBookJobActive(wholeJob) ? ('取消整本下载（' + wholeJob.done + '/' + wholeJob.total + '）') : '下载整本txt')
      + '</button>'
      + '<div class="hint" id="whole-book-hint">' + esc(wholeBookStatusText(wholeJob)) + '</div></div>'
    : '';

  const selectBar = d.chapters.length
    ? '<div class="select-bar"><button class="btn small" data-act="sel-all">' + (selCount === d.chapters.length ? '取消全选' : '全选') + '</button>'
      + '<span class="grow">已选 ' + selCount + (isAnime ? ' 集' : ' 话') + '</span>'
      + '<button class="btn small primary" data-act="dl-selected"' + (selCount ? '' : ' disabled') + '>下载选中</button></div>'
    : '';

  return '<header class="topbar"><button class="icon-btn" data-act="back">‹</button>'
    + '<div class="topbar-title ellipsis">' + esc(b.title) + '</div>'
    + '<div class="topbar-right"><span class="badge ' + kindClass + '">' + kindLabel + '</span></div></header>'
    + '<div class="detail-hero">'
    + '<div class="detail-cover"><img src="' + esc(coverUrl(b)) + '" alt="">' + sourceBadge(b, true) + '</div>'
    + '<div class="detail-meta">'
    + '<div class="d-title">' + esc(b.title) + '</div>'
    + '<div class="d-sub">' + esc(b.author || '佚名') + '</div>'
    + '<div class="d-sub">来源：' + esc(b.sourceName || '') + '</div>'
    + (b.tags && b.tags.length ? '<div class="tags">' + b.tags.slice(0, 12).map((t) => '<span class="tag">' + esc(t) + '</span>').join('') + '</div>' : '')
    + '</div></div>'
    + (b.description ? '<div class="desc">' + esc(b.description) + '</div>' : '')
    + (progText ? '<div class="hint">' + (isAnime ? '上次看到：' : '上次读到：') + esc(progText) + '</div>' : '')
    + actions
    + '<div class="hint" id="detail-task-summary">' + esc(taskSummary()) + '</div>'
    + wholeTxtHtml
    + selectBar
    + '<div class="chapter-list">' + chHtml + '</div>';
}

/* ------------------------------ 下载管理 ------------------------------ */

function recordSizeBytes(r) {
  if (!r) return 0;
  if (r.kind === 'anime') {
    const a = r.anime || {};
    if (Number(a.size) > 0) return Number(a.size);
    let n = 0;
    if (a.blob && a.blob.size) n += a.blob.size;
    for (const k of Object.keys(a.blobs || {})) n += (a.blobs[k] && a.blobs[k].size) || 0;
    return n;
  }
  if (r.kind === 'novel') {
    if (Number(r.size) > 0) return Number(r.size);
    const s = String(r.text || '');
    try { return new TextEncoder().encode(s).length; } catch (e) { return s.length; }
  }
  let n = 0;
  for (const im of (r.images || [])) n += (im && im.blob && im.blob.size) || 0;
  return n;
}

function downloadSpaceText(t) {
  const bytes = Math.max(0, Number(t.bytes) || 0);
  const est = Math.max(0, Number(t.estimatedTotal) || 0);
  if (t.status === 'done') return est || bytes ? '占用空间约 ' + humanSize(est || bytes) : '已完成';
  if (t.status === 'error') {
    return bytes > 0
      ? '失败前已下载约 ' + humanSize(bytes) + '，未写入离线内容'
      : '未写入离线内容，不占用空间';
  }
  if (t.status === 'running') {
    if (est > 0) return '预计需要约 ' + humanSize(est) + (bytes > 0 ? ' · 已下载约 ' + humanSize(bytes) : '');
    if (bytes > 0) return '已下载约 ' + humanSize(bytes) + ' · 正在估算总大小…';
    return '正在计算所需空间…';
  }
  return '等待下载 · 开始后显示所需空间';
}

/** 任务分组的展开状态：默认有进行中/失败任务展开，全部完成的自动收起；用户点过的以用户为准 */
function dlTaskGroupOpenState(bk, hasLive) {
  const ov = state.dlTaskOpen ? state.dlTaskOpen.get(bk) : undefined;
  if (ov === true || ov === false) return ov;
  return !!hasLive;
}

/** 已下载内容分组的展开状态：章节少默认展开，多章节的书默认折叠成一条，用户点过的以用户为准 */
function dlDoneGroupOpenState(g) {
  const ov = state.dlDoneOpen ? state.dlDoneOpen.get(g.id) : undefined;
  if (ov === true || ov === false) return ov;
  return !g.list || g.list.length <= 5;
}

function dlTaskCardHtml(t) {
  const total = t.total || 0;
  const done = Math.min(t.done || 0, total || Infinity);
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const kindText = (t.book && t.book.kind) === 'anime' ? '动漫' : ((t.book && t.book.kind) === 'novel' ? '小说' : '漫画');
  const runningText = t.stage === 'video' || !total ? '下载中…' : '下载中 ' + done + '/' + total;
  const label = t.status === 'done' ? '完成' : t.status === 'error' ? '失败：' + (t.error || '未知错误') : t.status === 'running' ? runningText : '排队中';
  const keyAttr = esc(t.key);
  let foot = '';
  if (t.status === 'done') {
    foot = '<div class="task-foot"><button class="btn small" data-act="dl-task-open" data-key="' + keyAttr + '">打开</button>'
      + '<button class="btn small" data-act="dl-task-del" data-key="' + keyAttr + '">清除记录</button></div>';
  } else if (t.status === 'error') {
    foot = '<div class="task-foot"><button class="btn small primary" data-act="dl-task-retry" data-key="' + keyAttr + '">重试</button>'
      + '<button class="btn small danger" data-act="dl-task-del" data-key="' + keyAttr + '">删除失败记录</button></div>';
  } else {
    foot = '<div class="task-foot"><button class="btn small danger" data-act="dl-task-cancel" data-key="' + keyAttr + '">取消下载</button></div>';
  }
  const segmentLine = t.status === 'running' && t.stage === 'segments' && t.segmentTotal
    ? '分片 ' + (t.segmentDone || 0) + ' / ' + t.segmentTotal
    : '';
  const taskAct = t.status === 'done' ? 'dl-task-open' : (t.status === 'error' ? 'dl-task-retry' : '');
  return '<div class="task' + (t.status === 'error' ? ' task-error' : '') + (taskAct ? ' task-clickable' : '') + '"'
    + (taskAct ? ' data-act="' + taskAct + '" data-key="' + keyAttr + '" role="button" tabindex="0"' : '') + '>'
    + '<div class="task-head"><span class="ellipsis"><span class="shelf-tag kind-' + ((t.book && t.book.kind) || 'manga') + '">' + kindText + '</span> '
    + esc(t.book.title) + ' · ' + esc(t.chapter.title) + '</span>'
    + '<span class="task-state s-' + t.status + '">' + esc(label) + '</span></div>'
    + (t.status === 'running' && total ? '<div class="bar"><i style="width:' + pct + '%"></i></div>' : '')
    + '<div class="task-space">' + esc(downloadSpaceText(t)) + (segmentLine ? ' · ' + segmentLine : '') + '</div>'
    + foot
    + '</div>';
}

function dlTaskListHtml() {
  const tasks = [...dlTasks.values()]
    .filter((t) => t && !(t.book && adultBlocked(t.book)));
  if (!tasks.length) return '<div class="hint">没有下载任务。</div>';
  // 同一本书的任务折叠成一个分组（按书名 + 分类 + 状态汇总），组内仍按章节号 1、2、3… 升序，书目按最近下载时间排
  const groups = new Map();
  for (const t of tasks) {
    const bk = bookKeyOf(t.book || {});
    if (!groups.has(bk)) groups.set(bk, { id: bk, book: t.book || {}, list: [], latest: 0 });
    const g = groups.get(bk);
    g.list.push(t);
    const ts = t.startedAt || 0;
    if (ts > g.latest) g.latest = ts;
  }
  const taskNo = (t) => {
    const n = novelRecordOrder({ chapter: t.chapter, chapterIndex: t.chapterIndex }, null);
    return (typeof n === 'number' && Number.isFinite(n)) ? n : Number.MAX_SAFE_INTEGER;
  };
  for (const g of groups.values()) {
    g.list.sort((a, b) => {
      const na = taskNo(a);
      const nb = taskNo(b);
      if (na !== nb) return na - nb;
      return (a.startedAt || 0) - (b.startedAt || 0);
    });
  }
  const ordered = [...groups.values()].sort((a, b) => b.latest - a.latest);
  return ordered.map((g) => {
    const st = { done: 0, running: 0, pending: 0, error: 0 };
    let bytes = 0;
    for (const t of g.list) {
      if (st[t.status] === undefined) continue;
      st[t.status]++;
      if (t.status === 'done') bytes += Math.max(0, Number(t.estimatedTotal) || Number(t.bytes) || 0);
    }
    const hasLive = st.running > 0 || st.pending > 0 || st.error > 0;
    const open = dlTaskGroupOpenState(g.id, hasLive);
    const kind = (g.book.kind === 'anime') ? 'anime' : (g.book.kind === 'novel' ? 'novel' : 'manga');
    const kindText = kind === 'anime' ? '动漫' : (kind === 'novel' ? '小说' : '漫画');
    const unit = kind === 'anime' ? ' 集' : ' 章';
    const parts = [];
    if (st.running) parts.push('下载中 ' + st.running);
    if (st.pending) parts.push('等待 ' + st.pending);
    if (st.error) parts.push('失败 ' + st.error);
    if (st.done) parts.push('已完成 ' + st.done + unit);
    if (bytes > 0) parts.push('占用空间约 ' + humanSize(bytes));
    const meta = parts.join(' · ');
    const clearBtn = hasLive ? ''
      : '<button class="btn small danger" data-act="dl-task-group-clear" data-key="' + esc(g.id) + '">清除记录</button>';
    return '<div class="dl-task-group' + (open ? '' : ' is-collapsed') + '">'
      + '<div class="dl-task-group-head" data-act="dl-task-group-toggle" data-key="' + esc(g.id) + '" data-open="' + (open ? '1' : '0') + '" role="button" tabindex="0">'
      + '<div class="dl-task-group-main">'
      + '<div class="dl-task-group-title ellipsis"><span class="shelf-tag kind-' + kind + '">' + kindText + '</span> ' + esc(g.book.title || '未命名') + '</div>'
      + '<div class="dl-task-group-meta">' + esc(meta) + '</div>'
      + '</div>'
      + clearBtn
      + '<span class="dl-task-group-caret">' + (open ? '▾' : '▸') + '</span>'
      + '</div>'
      + '<div class="dl-task-items">' + g.list.map(dlTaskCardHtml).join('') + '</div>'
      + '</div>';
  }).join('');
}

function viewDownloads() {
  if (state.downloadRecords === null) {
    refreshDownloadRecords();
    return topbar({ title: '下载管理', back: true }) + skeleton('读取已下载内容…');
  }
  const allRecs = state.downloadRecords || [];
  const recs = visibleDownloads();
  const groups = new Map();
  for (const r of recs) {
    const g = r.mangaKey || (r.sourceId + '\u241f' + r.mangaId);
    if (!groups.has(g)) groups.set(g, { id: g, title: r.mangaTitle || '未命名', kind: r.kind || 'manga', list: [] });
    groups.get(g).list.push(r);
  }
  // 已下载列表按章节顺序 1、2、3… 升序展示，不再按完成时间倒序乱排
  for (const g of groups.values()) g.list = sortNovelRecords(g.list, null);

  // 任务已完成但离线列表尚未刷新到时，自动补一次刷新，避免出现「任务完成但已下载为空」
  const allDoneTasks = [...dlTasks.values()].filter((t) => t && t.status === 'done' && !(t.book && adultBlocked(t.book)));
  const missingDone = allDoneTasks.filter((t) => !recs.some((r) => r.key === t.key));
  const firstMissing = [];
  for (const t of missingDone) {
    if (!state.downloadAutoRefreshed.has(t.key)) {
      state.downloadAutoRefreshed.add(t.key);
      firstMissing.push(t);
    }
  }
  if (firstMissing.length) {
    setTimeout(() => { if (state.view === 'downloads') refreshDownloadRecords(); }, 350);
  }
  const waitingRecords = missingDone.length > 0 && firstMissing.length > 0;

  const doneHtml = groups.size
    ? [...groups.values()].map((g) => {
      const kindName = g.kind === 'anime' ? '动漫' : (g.kind === 'novel' ? '小说' : '漫画');
      const unit = g.kind === 'anime' ? ' 集' : ' 章';
      const wholeBtn = g.kind === 'novel'
        ? '<div class="row-actions" style="margin-top:8px;"><button class="btn small primary" data-act="dl-book-export" data-key="' + esc(g.id) + '">导出整本 TXT</button></div>'
        : '';
      const open = dlDoneGroupOpenState(g);
      const groupBytes = g.list.reduce((n, r) => n + recordSizeBytes(r), 0);
      const rows = g.list.map((r) => {
        const size = recordSizeBytes(r);
        return '<div class="row" data-act="dl-read" data-key="' + esc(r.key) + '">'
          + '<div class="row-main"><div class="row-title ellipsis">' + esc(r.chapter ? r.chapter.title : r.chapterId) + '</div>'
          + '<div class="row-sub ellipsis">' + (r.kind === 'anime' ? '离线视频 · 点击播放 · ' : '') + esc(nowText(r.created))
          + (size > 0 ? ' · 约 ' + humanSize(size) : '') + '</div></div>'
          + '<div class="row-actions">'
          + '<button class="btn small" data-act="dl-export" data-key="' + esc(r.key) + '">导出</button>'
          + '<button class="btn small danger" data-act="dl-del" data-key="' + esc(r.key) + '">删</button>'
          + '</div></div>';
      }).join('');
      return '<div class="dl-group' + (open ? '' : ' is-collapsed') + '">'
        + '<div class="dl-done-group-head" data-act="dl-done-group-toggle" data-key="' + esc(g.id) + '" data-open="' + (open ? '1' : '0') + '" role="button" tabindex="0">'
        + '<div class="dl-group-title"><span class="ellipsis">' + esc(g.title) + '</span> <span class="badge">' + kindName + ' · ' + g.list.length + unit + (groupBytes > 0 ? ' · 约 ' + humanSize(groupBytes) : '') + '</span></div>'
        + '<span class="dl-task-group-caret">' + (open ? '▾' : '▸') + '</span>'
        + '</div>'
        + wholeBtn
        + '<div class="dl-group-items">' + rows + '</div>'
        + '</div>';
    }).join('')
    : (waitingRecords
      ? '<div class="loading-line"><span class="spin"></span> 下载已完成，正在刷新离线列表…</div>'
      : emptyHtml('还没有已下载的内容。在详情页勾选章节或剧集后点「下载选中」，动漫会保存为可离线播放的缓存。'));

  const errorCount = [...dlTasks.values()].filter((t) => t && t.status === 'error' && !(t.book && adultBlocked(t.book))).length;
  const doneCount = [...dlTasks.values()].filter((t) => t && t.status === 'done' && !(t.book && adultBlocked(t.book))).length;
  const clearableCount = doneCount + errorCount;
  const totalSize = recs.reduce((n, r) => n + recordSizeBytes(r), 0);
  const si = state.storageInfo;
  const freeBytes = si && typeof si.quota === 'number' && typeof si.usage === 'number' && si.quota > 0
    ? Math.max(0, si.quota - si.usage) : null;
  const summaryLine = '<div class="hint dl-summary">已下载 ' + recs.length + ' 项 · 离线文件约 ' + humanSize(totalSize)
    + (freeBytes !== null ? ' · 剩余可用约 ' + humanSize(freeBytes) : '') + '</div>';
  const canOpenFolder = !!(typeof window !== 'undefined' && window.Native && typeof window.Native.openExportFolder === 'function');
  const exportHintLine = '<div class="hint dl-export-hint"><span>导出文件保存位置：' + esc(exportDirLabel()) + '</span>'
    + (canOpenFolder ? '<button class="btn small" data-act="dl-open-folder">打开文件夹</button>' : '')
    + '</div>';
  return topbar({ title: '下载管理', back: true })
    + summaryLine
    + exportHintLine
    + '<div class="block"><div class="block-title">任务 <span id="task-summary" class="hint">' + esc(taskSummary()) + '</span>'
    + (clearableCount ? '<button class="btn small danger" data-act="dl-task-clear-records">一键清理记录（' + clearableCount + '）</button>' : '')
    + (errorCount ? '<button class="btn small danger" data-act="dl-task-clear-errors">清除失败记录（' + errorCount + '）</button>' : '')
    + '</div>'
    + '<div id="dl-task-list">' + dlTaskListHtml() + '</div></div>'
    + '<div class="block"><div class="block-title">已下载内容</div>' + doneHtml + '</div>'
    + (allRecs.length ? '<button class="btn wide danger" data-act="dl-clear">清空全部下载</button>' : '');
}

/* ------------------------------ 漫画源 ------------------------------ */

function viewSources() {
  // 成人内容总开关关闭时，成人类来源在管理列表里也隐藏
  const list = pm.list().filter((p) => adultAllowed() || !sourceIsNsfw(p));
  const html = list.map((p) => {
    const kindName = p.kind === 'anime' ? '动漫' : (p.kind === 'novel' ? '小说' : '漫画');
    const kindLabel = kindName + (p.builtin ? ' · 内置' : '');
    const marked = isManualAdultSource(p.id);
    const adult = sourceIsNsfw(p);
    const adultBtn = marked
      ? '<button class="btn small" data-act="src-nsfw" data-id="' + esc(p.id) + '">取消成人标记</button>'
      : (adult ? '' : '<button class="btn small" data-act="src-nsfw" data-id="' + esc(p.id) + '">单独屏蔽（含成人内容）</button>');
    return '<div class="src-item">'
      + '<div class="src-head"><b class="ellipsis">' + esc(p.name) + '</b>'
      + '<button class="switch' + (p.enabled ? ' on' : '') + '" data-act="src-toggle" data-id="' + esc(p.id) + '" aria-label="启用"><i></i></button></div>'
      + '<div class="src-meta">' + esc(kindLabel) + ' · v' + esc(p.version || '') + (adult ? ' · NSFW' : '') + (p.author ? ' · ' + esc(p.author) : '') + '</div>'
      + (p.description ? '<div class="src-desc">' + esc(p.description) + '</div>' : '')
      + (adult ? '<div class="hint">此来源仅在「成人内容总开关」开启后显示。</div>' : '')
      + '<div class="src-actions">'
      + adultBtn
      + '<button class="btn small" data-act="src-edit" data-id="' + esc(p.id) + '">编辑</button>'
      + '<button class="btn small" data-act="src-share" data-id="' + esc(p.id) + '">分享码</button>'
      + '<button class="btn small" data-act="src-export" data-id="' + esc(p.id) + '">导出</button>'
      + '<button class="btn small danger" data-act="src-del" data-id="' + esc(p.id) + '">删除</button>'
      + '</div></div>';
  }).join('');
  return topbar({ title: '漫画源与插件', back: true })
    + '<div class="hint">插件就是一个 JSON + 一段 JS。支持文件导入、分享码、粘贴 JSON。</div>'
    + '<div class="src-toolbar">'
    + '<button class="btn" data-act="import-file">文件导入</button>'
    + '<button class="btn" data-act="import-paste">粘贴导入</button>'
    + '<button class="btn" data-act="nav" data-view="store">源商店</button>'
    + '<button class="btn" data-act="src-reset">恢复内置</button>'
    + '</div>'
    + '<div class="src-list">' + html + '</div>';
}

/* ------------------------------ 源商店 ------------------------------ */

function viewStore() {
  if (state.storeItems === null && !state.storeLoading) loadStore();
  const active = new Set(pm.list().filter((p) => p.enabled).map((p) => p.id));
  let body;
  if (state.storeLoading && !state.storeItems) body = skeleton('加载商店列表…');
  else if (!state.storeItems) body = skeleton('加载商店列表…');
  else {
    const storeItems = state.storeItems.filter((it) => adultAllowed() || !storeItemIsNsfw(it));
    body = (state.storeError ? '<div class="hint err">' + esc(state.storeError) + '</div>' : '')
      + storeItems.map((it) => {
        const installed = !!pm.get(it.id);
        const on = active.has(it.id);
        return '<div class="src-item">'
          + '<div class="src-head"><b class="ellipsis">' + esc(it.name) + '</b>'
          + '<button class="btn small ' + (on ? 'on' : 'primary') + '" data-act="store-install" data-id="' + esc(it.id) + '">' + (on ? '已启用' : installed ? '启用' : '安装') + '</button></div>'
          + '<div class="src-meta">' + (it.kind === 'anime' ? '动漫' : (it.kind === 'novel' ? '小说' : '漫画')) + ' · v' + esc(it.version || '') + (storeItemIsNsfw(it) ? ' · NSFW' : '') + (it.remote ? ' · 远程' : ' · 内置') + '</div>'
          + (it.description ? '<div class="src-desc">' + esc(it.description) + '</div>' : '')
          + '</div>';
      }).join('');
  }
  return topbar({ title: '源商店', back: true })
    + '<div class="hint">从列表里选你想要的来源安装；也可以在设置里填写远程清单地址（JSON 数组或 {plugins:[]}）。</div>'
    + body;
}

/* ------------------------------ 设置 ------------------------------ */

function viewSettings() {
  const si = state.storageInfo;
  const usage = si && si.usage !== null ? humanSize(si.usage) : '计算中…';
  const quota = si && si.quota ? humanSize(si.quota) : '-';
  const readerModes = [['scroll', '滚屏（默认）'], ['single', '单页横滑']];
  const mode = (settings.themeMode === 'light' || settings.themeMode === 'auto' || settings.themeMode === 'glass') ? settings.themeMode : 'dark';
  const curAccent = settings.themeAccent || 'mono';
  const resolvedMode = resolveThemeMode();
  const customHex = normalizeThemeHex(settings.themeCustom) || '#7c5cff';
  const modeBtns = [['dark', '黑（深色）'], ['light', '白（浅色）'], ['glass', '透明玻璃'], ['auto', '跟随系统']]
    .map(([v, t]) => '<button class="seg' + (mode === v ? ' on' : '') + '" data-act="theme-mode" data-mode="' + v + '">' + t + '</button>').join('');
  const swatches = THEME_PRESETS
    .map(([k, t]) => '<button class="swatch' + (curAccent === k ? ' on' : '') + '" data-act="theme-accent" data-accent="' + k + '"><i style="background:' + themeSwatchStyle(k, resolvedMode) + '"></i><span>' + t + '</span></button>').join('');
  const customRow = curAccent === 'custom'
    ? '<div class="theme-custom-row">'
      + '<input type="color" class="theme-color-input" data-theme-color value="' + esc(customHex) + '" aria-label="自定义主题色">'
      + '<input class="inp mono" data-theme-hex value="' + esc(customHex) + '" maxlength="7" placeholder="#7c5cff" spellcheck="false" aria-label="主题色十六进制">'
      + '</div>' : '';
  const novelThemeVal = (settings.novelTheme === 'dark' || settings.novelTheme === 'light') ? settings.novelTheme : 'auto';
  const rateVal = Number(settings.playbackRate) || 1;
  const logoCustom = !!settings.customLogo;
  const bgCustom = !!normalizeThemeBackground(settings.themeBackground);
  return topbar({ title: '设置', back: true })
    + '<div class="block"><div class="block-title">外观</div>'
    + '<div class="set-row col"><div><b>主题</b><small>深色 / 浅色 / 透明玻璃，也可以跟随系统</small></div>'
    + '<div class="theme-modes">' + modeBtns + '</div></div>'
    + '<div class="set-row col"><div><b>玻璃背景图</b><small>透明玻璃主题下显示；选择后自动启用透明玻璃主题，支持相册图片，自动压缩到 1600px 以内（当前：' + (bgCustom ? '自定义图片' : '默认极光') + '）</small></div>'
    + '<div class="theme-bg-pick-row"><div class="theme-bg-preview" aria-hidden="true"></div>'
    + '<button class="btn" data-act="pick-theme-bg">' + (bgCustom ? '更换图片' : '选择图片') + '</button>'
    + (bgCustom ? '<button class="btn" data-act="reset-theme-bg">恢复默认</button>' : '')
    + '</div></div>'
    + '<div class="set-row col"><div><b>主题色</b><small>默认黑白（单色）；也可以选预设或自定义颜色</small></div>'
    + '<div class="theme-swatches">' + swatches + '</div>' + customRow + '</div>'
    + '</div>'

    + '<div class="block"><div class="block-title">定制</div>'
    + '<div class="set-row col"><div><b>软件图片</b><small>显示在首页标题、我的头像与应用图标上；支持相册图片，自动缩到 256px 以内</small></div>'
    + '<div class="logo-pick-row"><div class="logo-preview"><img src="' + esc(appLogoUrl()) + '" alt=""></div>'
    + '<button class="btn" data-act="pick-logo">更换图片</button>'
    + (logoCustom ? '<button class="btn" data-act="reset-logo">恢复默认</button>' : '')
    + '</div></div>'
    + '<div class="set-row col"><div><b>软件名称</b><small>显示在首页标题；留空用默认「' + esc(APP_NAME) + '」</small></div>'
    + '<input class="inp" type="text" maxlength="16" placeholder="' + esc(APP_NAME) + '" value="' + esc(settings.customName || '') + '" data-set="customName"></div>'
    + '</div>'

    + '<div class="block">'
    + '<div class="block-title">成人内容</div>'
    + '<div class="set-row"><div><b>成人内容总开关</b><small>关闭后：首页、搜索、专区、书架、历史与下载都不显示成人内容，所有普通来源里的成人条目与成人分类也会被过滤；开启后才会出现成人来源与 R18 专区。可在「漫画源与插件」把某个来源单独屏蔽（仅总开关开启时显示）</small></div>'
    + '<button class="switch' + (settings.showR18 ? ' on' : '') + '" data-act="toggle-r18" aria-label="成人内容总开关"><i></i></button></div>'
    + '</div>'

    + '<div class="block"><div class="block-title">阅读</div>'
    + '<div class="set-row"><div><b>漫画默认阅读模式</b><small>阅读器里也能随时切换</small></div>'
    + '<select class="sel" data-set="readerMode">' + readerModes.map(([v, t]) => '<option value="' + v + '"' + (settings.readerMode === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></div>'
    + '<div class="set-row"><div><b>小说默认阅读模式</b><small>左右单页：点击屏幕左侧/右侧翻页，也支持左右滑动、方向键、滚轮、音量键与底栏翻页按钮；阅读器里也能随时切换</small></div>'
    + '<select class="sel" data-set="novelMode">'
    + '<option value="scroll"' + (settings.novelMode !== 'page' ? ' selected' : '') + '>上下滚动（默认）</option>'
    + '<option value="page"' + (settings.novelMode === 'page' ? ' selected' : '') + '>左右单页</option>'
    + '</select></div>'
    + '<div class="set-row"><div><b>音量键控制</b><small>阅读漫画 / 小说时用音量加、减键滚动或翻页；动漫播放不接管音量键</small></div>'
    + '<input class="chk" type="checkbox" data-set="volumeKeys"' + (settings.volumeKeys !== false ? ' checked' : '') + '></div>'
    + '<div class="set-row"><div><b>音量键方向</b><small>跟随阅读模式：滚屏上下滚动、单页左右翻页；也可固定为上下滚动或左右翻页</small></div>'
    + '<select class="sel" data-set="volumeKeyMode">'
    + [['follow', '跟随阅读模式'], ['scroll', '上下滚动'], ['page', '左右翻页']].map(([v, t]) => '<option value="' + v + '"' + ((settings.volumeKeyMode || 'follow') === v ? ' selected' : '') + '>' + t + '</option>').join('')
    + '</select></div>'
    + '<div class="set-row"><div><b>漫画启用音量键</b><small>只对漫画阅读器生效，可单独关闭</small></div>'
    + '<input class="chk" type="checkbox" data-set="volumeKeyManga"' + (settings.volumeKeyManga !== false ? ' checked' : '') + '></div>'
    + '<div class="set-row"><div><b>小说启用音量键</b><small>只对小说阅读器生效，可单独关闭</small></div>'
    + '<input class="chk" type="checkbox" data-set="volumeKeyNovel"' + (settings.volumeKeyNovel !== false ? ' checked' : '') + '></div>'
    + '<div class="set-row"><div><b>阅读亮度</b><small>' + Math.round((Number(settings.brightness) || 1) * 100) + '%</small></div>'
    + '<input class="rg" type="range" min="40" max="140" value="' + Math.round((Number(settings.brightness) || 1) * 100) + '" data-set="brightness" data-type="percent"></div>'
    + '<div class="set-row"><div><b>小说字号</b><small>' + settings.novelFont + 'px</small></div>'
    + '<input class="rg" type="range" min="12" max="40" step="2" value="' + settings.novelFont + '" data-set="novelFont" data-type="number"></div>'
    + '<div class="set-row"><div><b>小说底色</b><small>跟随外观 / 深色 / 浅色</small></div>'
    + '<select class="sel" data-set="novelTheme">'
    + '<option value="auto"' + (novelThemeVal === 'auto' ? ' selected' : '') + '>跟随外观</option>'
    + '<option value="dark"' + (novelThemeVal === 'dark' ? ' selected' : '') + '>深色</option>'
    + '<option value="light"' + (novelThemeVal === 'light' ? ' selected' : '') + '>浅色</option>'
    + '</select></div>'
    + '<div class="set-row"><div><b>同时下载章节数</b><small>1~6</small></div>'
    + '<input class="num" type="number" min="1" max="6" value="' + (Number(settings.concurrency) || 3) + '" data-set="concurrency" data-type="number"></div>'
    + '</div>'

    + '<div class="block"><div class="block-title">播放</div>'
    + '<div class="set-row"><div><b>自动连播下一集</b><small>播完本集后自动播放下一集</small></div>'
    + '<input class="chk" type="checkbox" data-set="autoNext"' + (settings.autoNext !== false ? ' checked' : '') + '></div>'
    + '<div class="set-row"><div><b>记住播放位置</b><small>再次打开同一集时自动续播</small></div>'
    + '<input class="chk" type="checkbox" data-set="resumePlay"' + (settings.resumePlay !== false ? ' checked' : '') + '></div>'
    + '<div class="set-row"><div><b>播放倍速</b><small>播放器里也能随时切换</small></div>'
    + '<select class="sel" data-set="playbackRate" data-type="number">'
    + [[0.5, '0.5x'], [0.75, '0.75x'], [1, '1x'], [1.25, '1.25x'], [1.5, '1.5x'], [2, '2x']]
      .map(([v, t]) => '<option value="' + v + '"' + (Math.abs(rateVal - v) < 0.001 ? ' selected' : '') + '>' + t + '</option>').join('')
    + '</select></div>'
    + '</div>'

    + '<div class="block"><div class="block-title">插件与网络</div>'
    + '<div class="set-row col"><div><b>远程源清单地址</b><small>可选，JSON 数组或 {plugins:[]}，填好后在源商店里能看到更多可选来源</small></div>'
    + '<input class="inp" type="url" placeholder="https://example.com/plugins.json" value="' + esc(settings.storeUrl || '') + '" data-set="storeUrl"></div>'
    + '</div>'

    + '<div class="block"><div class="block-title">存储</div>'
    + '<div class="set-row"><div><b>已用空间</b><small>已下载 ' + (si ? si.count : '-') + ' 章 · 上限 ' + quota + '</small></div><b>' + esc(usage) + '</b></div>'
    + '<div class="row-btns"><button class="btn" data-act="storage-refresh">刷新</button>'
    + '<button class="btn danger" data-act="clear-cache">清理已下载章节</button></div>'
    + '</div>'

    + '<div class="block"><div class="block-title">数据</div>'
    + '<div class="row-btns"><button class="btn" data-act="nav" data-view="migrate">导出 / 导入用户数据</button></div>'
    + '</div>'

    + '<div class="about-line">' + esc(APP_NAME) + ' v' + VERSION + '</div>';
}

/* ------------------------------ 数据迁移 ------------------------------ */

function viewMigrate() {
  return topbar({ title: '用户数据迁移', back: true })
    + '<div class="block"><div class="block-title">导出本地用户档案</div>'
    + '<div class="hint">把书架（含阅读进度）、阅读历史、书签、设置和来源插件压缩成一个 <b>.nguser</b> 文件，保存到：' + esc(exportDirLabel()) + '。换手机时把它拷过去导入即可复原。</div>'
    + '<button class="btn wide primary" data-act="migrate-export">导出 .nguser 文件</button></div>'
    + '<div class="block"><div class="block-title">导入用户档案</div>'
    + '<div class="hint">选择 .nguser（或同格式 .json），确认后覆盖本机书架 / 历史 / 书签 / 设置，并合并插件。建议先导出备份当前数据。</div>'
    + '<button class="btn wide" data-act="migrate-import">选择文件导入</button></div>'
    + '<div class="hint">当前本地数据：书架 ' + Object.keys(shelf).length + ' 本 · 历史 ' + history.length + ' 条 · 书签 ' + marks.length + ' 个 · 插件 ' + pm.list().length + ' 个</div>';
}

/* ------------------------------ 动漫源测速 ------------------------------ */

function animeHealthList() {
  return pm.list().filter((p) => (p.kind || 'manga') === 'anime' && (adultAllowed() || !sourceIsNsfw(p)));
}

function healthStatusOf(h) {
  if (!h) return { label: '未测', cls: '' };
  if (!h.ok) return { label: '不可用', cls: 'err' };
  if (h.quality === '流畅') return { label: '流畅', cls: 'ok' };
  if (h.quality === '一般') return { label: '一般', cls: 'mid' };
  return { label: h.quality || '可用', cls: 'bad' };
}

function viewAnimeHealth() {
  const list = animeHealthList();
  const items = list.map((p) => {
    const h = state.animeHealth[p.id];
    const st = healthStatusOf(h);
    const meta = h
      ? ('延迟 ' + h.latency + ' ms · 速度 ' + (h.speedKBps ? h.speedKBps + ' KB/s' : '-') + ' · ' + nowText(h.testedAt))
      : '尚未检测';
    return '<div class="health-item">'
      + '<div class="health-main">'
      + '<div class="health-name ellipsis">' + esc(p.name) + (p.enabled ? '' : ' <span class="badge">已停用</span>') + '</div>'
      + '<div class="health-meta">' + esc(meta) + '</div>'
      + (h && h.message ? '<div class="health-msg">' + esc(h.message) + (h.sample ? ' · ' + esc(h.sample) : '') + '</div>' : '')
      + '</div>'
      + '<div class="health-side"><span class="health-tag ' + st.cls + '">' + esc(st.label) + '</span>'
      + '<button class="btn small" data-act="anime-probe-one" data-id="' + esc(p.id) + '"' + (state.animeProbing ? ' disabled' : '') + '>测速</button>'
      + '</div></div>';
  }).join('');
  const head = '<div class="block">'
    + '<div class="row-btns">'
    + '<button class="btn primary" data-act="anime-probe-all"' + (state.animeProbing ? ' disabled' : '') + '>' + (state.animeProbing ? '测速中…' : '一键测速') + '</button>'
    + '<button class="btn" data-act="anime-add">添加采集站</button>'
    + '<button class="btn" data-act="nav" data-view="sources">源管理</button>'
    + '</div>'
    + '<div class="hint">测每个源：接口延迟 → 能否取到剧集 → 首个 m3u8 分片下载速度（KB/s）。'
    + '速度 ≥500 记「流畅」，≥200「一般」，≥60「卡顿」，其余「很慢 / 不可用」；只是抽样结果，不代表每部剧都稳定。</div>'
    + '</div>';
  return topbar({ title: '动漫源测速', back: true })
    + head
    + (list.length ? '<div class="health-list">' + items + '</div>' : emptyHtml('没有动漫源。可以在「漫画源与插件」里启用，或点上面的「添加采集站」。'));
}

async function runAnimeProbe(ids) {
  if (state.animeProbing) return;
  const all = animeHealthList();
  const targets = ids && ids.length ? all.filter((p) => ids.indexOf(p.id) >= 0) : all;
  if (!targets.length) { toast('没有可测的动漫源'); return; }
  state.animeProbing = true;
  render();
  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const p = targets[cursor++];
      let res;
      if (!p.enabled) {
        res = { ok: false, latency: 0, speedKBps: 0, quality: '不可用', message: '来源已停用', testedAt: Date.now() };
      } else {
        try {
          const rt = getRuntime(p.id);
          res = await probeAnimeSource(rt);
        } catch (e) {
          res = { ok: false, latency: 0, speedKBps: 0, quality: '不可用', message: (e && e.message) || String(e), testedAt: Date.now() };
        }
      }
      state.animeHealth[p.id] = res;
      try { storage.set(ANIME_HEALTH_KEY, JSON.stringify(state.animeHealth)); } catch (e) { /* ignore */ }
      if (state.view === 'anime-health') render();
    }
  };
  const workers = [];
  for (let i = 0; i < Math.min(3, targets.length); i++) workers.push(worker());
  await Promise.all(workers);
  state.animeProbing = false;
  render();
  toast('测速完成');
}

async function addAnimeSite() {
  const name = await sheetInput('添加动漫采集站', { placeholder: '名称，例如：某某资源', okText: '下一步' });
  if (!name || !name.trim()) return;
  const url = await sheetInput('采集接口地址', { placeholder: 'https://example.com/ （只填域名也可以）', okText: '添加' });
  if (!url || !url.trim()) return;
  let base = String(url).trim().replace(/\/+$/, '');
  base = base.replace(/\/api\.php(?:\/provide\/vod)?.*$/i, '');
  if (!/^https?:\/\//i.test(base)) base = 'https://' + base;
  const id = 'anime.custom.' + Date.now().toString(36);
  const plugin = {
    schema: 'mangahub.plugin/1',
    id: id,
    name: String(name).trim(),
    version: '1.0.0',
    author: '用户添加',
    description: '自定义 MacCMS V10 动漫采集站：' + base,
    homepage: base,
    language: 'zh',
    kind: 'anime',
    nsfw: false,
    tags: ['动漫', '自定义'],
    script: ANIME_MACCM_SCRIPT,
    config: { baseUrl: base },
  };
  const r = pm.install(plugin);
  if (r.ok) {
    pm.setEnabled(id, true);
    clearRuntimeCache();
    state.zones.inited = false;
    toast('已添加：' + plugin.name);
  } else {
    toast('添加失败：' + ((r.errors && r.errors[0]) || '内容无效'), true);
  }
  render();
}

/* ------------------------------ 总渲染 ------------------------------ */

/** 重绘前记下正在编辑的搜索框和光标位置，避免异步结果刷新时把键盘/光标顶掉 */
function focusedSearchField() {
  const el = document.activeElement;
  if (!el || (el.id !== 'search-input' && el.id !== 'zone-search-input')) return null;
  let start = null;
  let end = null;
  try {
    start = el.selectionStart;
    end = el.selectionEnd;
  } catch (e) { /* 某些输入类型不支持选区 */ }
  return { id: el.id, start, end };
}

function render() {
  const app = document.getElementById('app');
  if (!app) return;
  const activeSearch = focusedSearchField();
  let body = '';
  const topLevel = ['home', 'zones', 'shelf', 'me'].includes(state.view);
  switch (state.view) {
    case 'home': body = viewHome(); break;
    case 'search': body = viewSearch(); break;
    case 'zones': body = viewZones(); break;
    case 'shelf': body = viewShelf(); break;
    case 'me': body = viewMe(); break;
    case 'detail': body = viewDetail(); break;
    case 'downloads': body = viewDownloads(); break;
    case 'sources': body = viewSources(); break;
    case 'store': body = viewStore(); break;
    case 'settings': body = viewSettings(); break;
    case 'sponsors': body = viewSponsors(); break;
    case 'contact': body = viewContact(); break;
    case 'author-words': body = viewAuthorWords(); break;
    case 'migrate': body = viewMigrate(); break;
    case 'anime-health': body = viewAnimeHealth(); break;
    default: body = viewHome();
  }
  app.className = 'app' + (topLevel ? ' has-tabs' : '');
  app.innerHTML = body + (topLevel ? tabbar() : '');
  if (state.view === 'search') {
    const inp = document.getElementById('search-input');
    if (inp && state.search.focus) {
      state.search.focus = false;
      setTimeout(() => inp.focus(), 30);
    }
  }
  if (activeSearch) {
    const inp = document.getElementById(activeSearch.id);
    if (inp) {
      try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); }
      try {
        if (activeSearch.start != null) inp.setSelectionRange(activeSearch.start, activeSearch.end);
      } catch (e) { /* ignore */ }
    }
  }
}

/* ========================================================================== */
/*                                  事件                                      */
/* ========================================================================== */

async function handleAction(act, el) {
  switch (act) {
    case 'tab':
      switchTab(el.dataset.tab);
      return;
    case 'nav': {
      const v = el.dataset.view;
      if (v === 'search') { state.search.focus = true; }
      if (v === 'store') { state.storeItems = null; }
      if (v === 'downloads') { state.downloadRecords = null; }
      go(v);
      if (v === 'store') loadStore();
      if (v === 'downloads') { refreshDownloadRecords(); loadStorageInfo(); }
      if (v === 'settings' || v === 'me') loadStorageInfo();
      return;
    }
    case 'back':
      back();
      return;
    case 'zone-back':
      if (closeZoneCat()) render();
      return;
    case 'theme-mode': {
      const m = el.dataset.mode;
      settings.themeMode = (m === 'light' || m === 'auto' || m === 'glass') ? m : 'dark';
      saveSettings();
      applyTheme();
      toast('主题：' + (settings.themeMode === 'light' ? '浅色' : settings.themeMode === 'glass' ? '透明玻璃' : settings.themeMode === 'auto' ? '跟随系统' : '深色'));
      render();
      return;
    }
    case 'theme-accent': {
      const k = el.dataset.accent || 'mono';
      settings.themeAccent = k;
      saveSettings();
      applyTheme();
      render();
      return;
    }
    case 'pick-theme-bg': {
      const files = await pickFile('image/*', false);
      if (!files || !files.length) return;
      try {
        const dataUrl = await readImageToDataUrl(files[0], 1600, 900 * 1024);
        const prevBg = settings.themeBackground;
        const prevMode = settings.themeMode;
        settings.themeBackground = dataUrl;
        settings.themeMode = 'glass';
        if (!saveSettings()) {
          settings.themeBackground = prevBg;
          settings.themeMode = prevMode;
          applyTheme();
          toast('存储空间不足，背景图片未保存', true);
          return;
        }
        applyTheme();
        render();
        toast('已设置玻璃背景并启用透明玻璃主题');
      } catch (e) {
        toast('图片处理失败：' + ((e && e.message) || e), true);
      }
      return;
    }
    case 'reset-theme-bg': {
      const prevBg = settings.themeBackground;
      settings.themeBackground = '';
      if (!saveSettings()) {
        settings.themeBackground = prevBg;
        toast('保存失败，已保留当前背景', true);
        return;
      }
      applyTheme();
      render();
      toast('已恢复默认极光背景');
      return;
    }
    case 'pick-logo': {
      const files = await pickFile('image/*', false);
      if (!files || !files.length) return;
      try {
        const dataUrl = await readImageToDataUrl(files[0], 256);
        settings.customLogo = dataUrl;
        saveSettings();
        applyBranding();
        render();
        toast('已更换软件图片');
      } catch (e) {
        toast('图片处理失败：' + ((e && e.message) || e), true);
      }
      return;
    }
    case 'reset-logo': {
      settings.customLogo = '';
      saveSettings();
      applyBranding();
      render();
      toast('已恢复默认图片');
      return;
    }
    case 'book': {
      const b = BOOKS.get(el.dataset.key);
      if (b) openDetail(b);
      return;
    }
    case 'home-kind': {
      const kind = el.dataset.tab || el.dataset.kind || 'manga';
      if ((state.home.kind || 'manga') === kind) return;
      state.home.kind = kind;
      state.home.sourceId = '';
      state.home.items = [];
      state.home.page = 1;
      state.home.noMore = false;
      state.home.error = '';
      loadHome(state.home.tab);
      return;
    }
    case 'home-source': {
      const src = el.dataset.source || '';
      if ((state.home.sourceId || '') === src) return;
      state.home.sourceId = src;
      state.home.items = [];
      state.home.page = 1;
      state.home.noMore = false;
      state.home.error = '';
      loadHome(state.home.tab);
      return;
    }
    case 'home-tab':
      if (state.home.tab === el.dataset.tab) return;
      state.home.tab = el.dataset.tab;
      state.home.items = [];
      state.home.page = 1;
      state.home.noMore = false;
      loadHome(state.home.tab);
      return;
    case 'home-refresh':
      state.home.items = [];
      state.home.page = 1;
      state.home.noMore = false;
      loadHome(state.home.tab);
      return;
    case 'home-more':
      loadHome(state.home.tab, true);
      return;
    case 'search-more':
      loadSearch(true);
      return;
    case 'search-kind': {
      const kind = el.dataset.tab || 'all';
      if ((state.search.kind || 'all') === kind) return;
      const hadSearched = state.search.searched;
      state.search.kind = kind;
      if (state.search.sourceId && !searchSources(kind).some((p) => p.id === state.search.sourceId)) state.search.sourceId = '';
      state.search.items = [];
      state.search.errors = [];
      state.search.page = 1;
      state.search.noMore = false;
      state.search.searched = false;
      state.search.loading = false;
      searchSeq++;
      if (hadSearched && String(state.search.q || '').trim()) loadSearch(false);
      else render();
      return;
    }
    case 'search-source': {
      const src = el.dataset.source || '';
      if ((state.search.sourceId || '') === src) return;
      const hadSearched = state.search.searched;
      state.search.sourceId = src;
      state.search.items = [];
      state.search.errors = [];
      state.search.page = 1;
      state.search.noMore = false;
      state.search.searched = false;
      state.search.loading = false;
      searchSeq++;
      if (hadSearched && String(state.search.q || '').trim()) loadSearch(false);
      else render();
      return;
    }
    case 'search-history': {
      const q = el.dataset.q || '';
      if (!q) return;
      state.search.q = q;
      state.search.items = [];
      state.search.errors = [];
      state.search.searched = false;
      loadSearch(false);
      return;
    }
    case 'zone-search-history': {
      const q = el.dataset.q || '';
      if (!q) return;
      const s = state.zones.search;
      s.q = q;
      s.active = true;
      s.items = [];
      s.errors = [];
      s.searched = false;
      loadZoneSearch(false);
      return;
    }
    case 'del-search-history':
      removeSearchHistory(el.dataset.q || '');
      render();
      return;
    case 'clear-search-history': {
      const ok = await sheetConfirm('清空搜索历史', '<p>会清空全部本地搜索记录。</p>');
      if (!ok) return;
      searchHistory = [];
      saveSearchHistory();
      render();
      return;
    }
    case 'zone-tab':
      if (state.zones.tab === el.dataset.tab) return;
      state.zones.tab = el.dataset.tab;
      state.zones.cat = null;
      state.zones.cats = [];
      state.zones.inited = false;
      state.zones.items = [];
      resetZoneSearch();
      loadZoneCats(true);
      return;
    case 'zone-refresh':
      state.zones.inited = false;
      state.zones.cat = null;
      resetZoneSearch();
      loadZoneCats(true);
      return;
    case 'zone-cat': {
      const cat = state.zones.cats.find((c) => c.sourceId === el.dataset.source && c.id === el.dataset.cat);
      if (cat) loadZoneCat(cat, false);
      return;
    }
    case 'zone-reload':
      if (state.zones.cat) loadZoneCat(state.zones.cat, false);
      return;
    case 'zone-more':
      if (state.zones.cat) loadZoneCat(state.zones.cat, true);
      return;
    case 'zone-search-more':
      loadZoneSearch(true);
      return;
    case 'zone-search-clear':
      resetZoneSearch(true);
      render();
      return;
    case 'kw-search':
      state.search.q = el.dataset.kw || '';
      state.search.kind = 'all';
      searchSeq++;
      state.search.loading = false;
      state.search.searched = false;
      go('search');
      loadSearch(false);
      return;
    case 'shelf-tab':
      state.shelfTab = el.dataset.tab;
      render();
      return;
    case 'shelf-kind':
      state.shelfKind = el.dataset.kind || 'all';
      render();
      return;
    case 'shelf-group-filter':
      state.shelfGroup = el.dataset.group || 'all';
      render();
      return;
    case 'shelf-filter-reset':
      state.shelfKind = 'all';
      state.shelfGroup = 'all';
      render();
      return;
    case 'shelf-pin': {
      const rec = shelf[el.dataset.key];
      if (!rec) return;
      if (rec.pinnedAt) {
        rec.pinnedAt = 0;
        toast('已取消置顶');
      } else {
        rec.pinnedAt = Date.now();
        toast('已置顶');
      }
      saveShelf();
      render();
      return;
    }
    case 'shelf-group-move':
      openShelfGroupPicker(el.dataset.key);
      return;
    case 'shelf-groups':
      openShelfGroupsSheet();
      return;
    case 'shelf-group-new': {
      const key = el.dataset.key || '';
      const name = await sheetInput('新建分组', { placeholder: '例如：追更 / 已完结 / 最爱', okText: '创建' });
      if (name === null) {
        if (key) openShelfGroupPicker(key); else openShelfGroupsSheet();
        return;
      }
      const res = createShelfGroup(name);
      if (!res.ok) {
        toast(res.msg, true);
        if (key) openShelfGroupPicker(key); else openShelfGroupsSheet();
        return;
      }
      if (key) {
        assignShelfGroup(key, res.group.id);
        closeSheet();
        toast('已创建并加入分组：' + res.group.name);
        render();
      } else {
        render();
        openShelfGroupsSheet();
        toast('已创建分组：' + res.group.name);
      }
      return;
    }
    case 'shelf-group-rename': {
      const group = findShelfGroup(el.dataset.id);
      if (!group) return;
      const name = await sheetInput('重命名分组', { value: group.name, okText: '保存' });
      if (name === null) { openShelfGroupsSheet(); return; }
      const res = renameShelfGroup(group.id, name);
      if (!res.ok) {
        toast(res.msg, true);
        openShelfGroupsSheet();
        return;
      }
      toast('已重命名分组');
      render();
      openShelfGroupsSheet();
      return;
    }
    case 'shelf-group-del': {
      const group = findShelfGroup(el.dataset.id);
      if (!group) return;
      const count = Object.values(shelf).filter((rec) => rec && rec.book && rec.groupId === group.id).length;
      const ok = await sheetConfirm('删除分组',
        '<p>删除「' + esc(group.name) + '」后，组内 ' + count + ' 本书只取消归类，仍留在书架。</p>',
        '删除分组', '取消');
      if (!ok) { openShelfGroupsSheet(); return; }
      deleteShelfGroup(group.id);
      toast('已删除分组「' + group.name + '」');
      render();
      openShelfGroupsSheet();
      return;
    }
    case 'shelf-move-set': {
      const key = el.dataset.key;
      const gid = el.dataset.group || '';
      if (assignShelfGroup(key, gid)) {
        closeSheet();
        toast(gid ? '已移到分组：' + shelfGroupName(gid) : '已移出分组');
        render();
      }
      return;
    }
    case 'shelf-toggle':
      if (state.detail.book) {
        toggleShelf(state.detail.book);
        render();
      }
      return;
    case 'unshelf': {
      const k = el.dataset.key;
      delete shelf[k];
      saveShelf();
      toast('已移出书架');
      render();
      return;
    }
    case 'resume': {
      const rec = shelf[el.dataset.key];
      if (rec) await resumeEntry(rec.progress || { key: el.dataset.key, book: rec.book, chapterIndex: 0 });
      return;
    }
    case 'open-history': {
      const h = history.find((x) => x.key === el.dataset.key);
      if (h) await resumeEntry(h);
      return;
    }
    case 'del-history':
      history = history.filter((x) => x.key !== el.dataset.key);
      saveHistory();
      render();
      return;
    case 'clear-history': {
      const ok = await sheetConfirm('清空历史', '<p>会清空全部阅读历史（不影响书架和书签）。</p>');
      if (!ok) return;
      history = [];
      saveHistory();
      render();
      return;
    }
    case 'open-mark': {
      const m = marks.find((x) => x.id === el.dataset.id);
      if (m) await resumeEntry({ ...m, chapterIndex: m.chapterIndex }, m.total ? m.pageIndex : undefined);
      return;
    }
    case 'del-mark':
      marks = marks.filter((x) => x.id !== el.dataset.id);
      saveMarks();
      render();
      return;
    case 'read-start': {
      const d = state.detail;
      if (!d.chapters.length) { toast('目录还没加载好', true); return; }
      const prog = progressEntryOf(d.book);
      if (prog) {
        let idx = d.chapters.findIndex((c) => c.id === prog.chapterId);
        if (idx < 0) idx = Math.max(0, Math.min(prog.chapterIndex || 0, d.chapters.length - 1));
        openReading(d.book, d.chapters, idx, prog.pageIndex || 0, prog.ratio || 0);
      } else {
        openReading(d.book, d.chapters, 0, 0);
      }
      return;
    }
    case 'detail-reload':
      if (state.detail.book) openDetail(state.detail.book, { silent: true });
      return;
    case 'ch-select': {
      const i = Number(el.dataset.idx);
      if (state.detail.sel.has(i)) state.detail.sel.delete(i);
      else state.detail.sel.add(i);
      render();
      return;
    }
    case 'sel-all': {
      const n = state.detail.chapters.length;
      if (state.detail.sel.size === n) state.detail.sel.clear();
      else for (let i = 0; i < n; i++) state.detail.sel.add(i);
      render();
      return;
    }
    case 'ch-read': {
      const i = Number(el.dataset.idx);
      const d = state.detail;
      if (d.chapters[i]) openReading(d.book, d.chapters, i, 0);
      return;
    }
    case 'anime-health':
      go('anime-health');
      return;
    case 'anime-probe-all':
      await runAnimeProbe(null);
      return;
    case 'anime-probe-one':
      await runAnimeProbe([el.dataset.id]);
      return;
    case 'anime-add':
      await addAnimeSite();
      return;
    case 'dl-ch': {
      const i = Number(el.dataset.idx);
      const d = state.detail;
      if (d.chapters[i]) enqueueDownload(d.book, d.chapters[i], { chapterIndex: i });
      return;
    }
    case 'dl-selected': {
      const d = state.detail;
      const idxs = [...d.sel].sort((a, b) => a - b);
      if (!idxs.length) { toast('先勾选章节'); return; }
      for (const i of idxs) if (d.chapters[i]) enqueueDownload(d.book, d.chapters[i], { chapterIndex: i });
      render();
      return;
    }
    case 'dl-whole-txt': {
      const d = state.detail;
      if (!d.book) return;
      await downloadWholeNovelAsTxt(d.book);
      return;
    }
    case 'dl-book-export': {
      const mk = el.dataset.key;
      const recs = (state.downloadRecords || []).filter((r) => (r.mangaKey || (r.sourceId + '\u241f' + r.mangaId)) === mk && r.kind === 'novel');
      if (!recs.length) { toast('还没有可合并的章节', true); return; }
      if (adultAllowed() === false && recs.some((r) => isAdultDownload(r))) {
        toast('成人内容已关闭，请先在「设置」里开启成人内容总开关', true);
        return;
      }
      const book = recs[0].book || { id: recs[0].mangaId, title: recs[0].mangaTitle || '未命名', sourceId: recs[0].sourceId, kind: 'novel', sourceName: '' };
      const orderMap = detailChapterOrder(book);
      const total = orderMap ? orderMap.size : 0;
      const res = await exportNovelBookTxt(book, recs, { total });
      if (!res || res.ok === false) {
        toast('导出失败：' + ((res && res.error) || '没有可合并的章节'), true);
        return;
      }
      if (total && res.count < total) {
        toast('已合并 ' + res.count + '/' + total + ' 章（' + (total - res.count) + ' 章缺失）', true);
      }
      return;
    }
    case 'dl-read':
      await openDownloadedByKey(el.dataset.key);
      return;
    case 'dl-open-folder':
      openExportFolder();
      return;
    case 'dl-export': {
      const rec = (state.downloadRecords || []).find((r) => r.key === el.dataset.key);
      if (rec) {
        if (adultAllowed() === false && isAdultDownload(rec)) {
          toast('成人内容已关闭，请先在「设置」里开启成人内容总开关', true);
          return;
        }
        exportChapterRecord(rec);
      }
      return;
    }
    case 'dl-task-open':
      await openDownloadedByKey(el.dataset.key);
      return;
    case 'dl-task-cancel': {
      const key = el.dataset.key;
      const t = dlTasks.get(key);
      if (!t) return;
      t.canceled = true;
      dlTasks.delete(key);
      settleTask(t, { status: 'canceled' });
      toast('已取消下载：' + (t.chapter && t.chapter.title ? t.chapter.title : ''));
      if (state.view === 'downloads') render();
      else patchDownloadsUI();
      return;
    }
    case 'dl-task-retry': {
      const key = el.dataset.key;
      const t = dlTasks.get(key);
      if (!t) return;
      dlTasks.delete(key);
      enqueueDownload(t.book, t.chapter);
      if (state.view === 'downloads') render();
      return;
    }
    case 'dl-task-del': {
      const key = el.dataset.key;
      if (dlTasks.delete(key)) {
        toast('已删除下载记录');
        if (state.view === 'downloads') render();
        else patchDownloadsUI();
      }
      return;
    }
    case 'dl-task-clear-errors': {
      let n = 0;
      for (const [key, t] of [...dlTasks.entries()]) {
        if (t && t.status === 'error') { dlTasks.delete(key); n++; }
      }
      toast(n ? '已删除 ' + n + ' 条失败记录' : '没有失败记录');
      if (state.view === 'downloads') render();
      else patchDownloadsUI();
      return;
    }
    case 'dl-task-clear-records': {
      // 一键清理记录：只清掉已完成/失败的任务记录，正在下载与排队中的任务保留，已下载内容不受影响
      let n = 0;
      for (const [key, t] of [...dlTasks.entries()]) {
        if (!t) continue;
        if (t.status === 'running' || t.status === 'pending') continue;
        dlTasks.delete(key);
        n++;
      }
      state.dlTaskOpen.clear();
      toast(n ? '已清理 ' + n + ' 条记录' : '没有可清理的记录');
      if (state.view === 'downloads') render();
      else patchDownloadsUI();
      return;
    }
    case 'dl-task-group-toggle': {
      const bk = el.dataset.key || '';
      const open = el.dataset.open !== '1';
      state.dlTaskOpen.set(bk, open);
      const group = el.closest ? el.closest('.dl-task-group') : null;
      if (group) {
        group.classList.toggle('is-collapsed', !open);
        el.dataset.open = open ? '1' : '0';
        const caret = group.querySelector('.dl-task-group-caret');
        if (caret) caret.textContent = open ? '▾' : '▸';
      } else {
        patchDownloadsUI();
      }
      return;
    }
    case 'dl-task-group-clear': {
      const bk = el.dataset.key || '';
      let n = 0;
      for (const [key, t] of [...dlTasks.entries()]) {
        if (!t) continue;
        if (bookKeyOf(t.book || {}) !== bk) continue;
        if (t.status === 'running' || t.status === 'pending') continue;
        dlTasks.delete(key);
        n++;
      }
      state.dlTaskOpen.delete(bk);
      toast(n ? '已清理 ' + n + ' 条记录' : '没有可清理的记录');
      if (state.view === 'downloads') render();
      else patchDownloadsUI();
      return;
    }
    case 'dl-done-group-toggle': {
      const id = el.dataset.key || '';
      const open = el.dataset.open !== '1';
      state.dlDoneOpen.set(id, open);
      const group = el.closest ? el.closest('.dl-group') : null;
      if (group) {
        group.classList.toggle('is-collapsed', !open);
        el.dataset.open = open ? '1' : '0';
        const caret = el.querySelector('.dl-task-group-caret');
        if (caret) caret.textContent = open ? '▾' : '▸';
      } else if (state.view === 'downloads') {
        render();
      }
      return;
    }
    case 'dl-del': {
      try {
        const key = el.dataset.key;
        await Store.deleteChapter(key);
        dlTasks.delete(key);
        await refreshDownloadRecords();
        toast('已删除');
      } catch (e) { toast('删除失败', true); }
      return;
    }
    case 'dl-clear': {
      const ok = await sheetConfirm('清空全部下载', '<p>会删除全部已下载内容（漫画图片、小说文本与动漫离线视频），并清空任务记录。</p>');
      if (!ok) return;
      try {
        await Store.clearAllChapters();
        for (const [k, t] of [...dlTasks.entries()]) {
          if (t) t.canceled = true;
          dlTasks.delete(k);
          settleTask(t, { status: 'canceled' });
        }
        await refreshDownloadRecords();
        loadStorageInfo();
        toast('已清空');
      } catch (e) { toast('清理失败', true); }
      return;
    }
    case 'storage-refresh':
      loadStorageInfo();
      return;
    case 'clear-cache': {
      const ok = await sheetConfirm('清理已下载章节', '<p>会删除全部已下载内容（离线阅读与离线视频），并清空任务记录。</p>');
      if (!ok) return;
      try {
        await Store.clearAllChapters();
        for (const [k, t] of [...dlTasks.entries()]) {
          if (t) t.canceled = true;
          dlTasks.delete(k);
          settleTask(t, { status: 'canceled' });
        }
        await refreshDownloadRecords();
        loadStorageInfo();
        toast('已清理');
      } catch (e) { toast('清理失败', true); }
      return;
    }
    case 'toggle-r18': {
      if (settings.showR18) {
        settings.showR18 = false;
        saveSettings();
        resetAdultContentState();
        toast('已关闭成人内容总开关');
        render();
        return;
      }
      const ok = await sheetConfirm('开启成人内容',
        '<p>开启后，成人内容总开关打开：首页、搜索、专区会出现成人内容与成人来源，并显示 R18 分区。</p><p>继续代表你确认已年满 18 周岁。</p>',
        '我已满 18 岁，开启', '取消');
      if (!ok) return;
      settings.showR18 = true;
      saveSettings();
      resetAdultContentState();
      toast('已开启成人内容总开关');
      render();
      return;
    }
    case 'copy-author': {
      const kind = el.dataset.kind;
      await copyText(kind === 'qq' ? AUTHOR_QQ : AUTHOR_EMAIL);
      return;
    }
    case 'about':
      openSheet({
        title: '关于 ' + APP_NAME,
        html: '<p>版本 ' + VERSION + ' · 开源协议 MIT。</p>'
          + '<p>纯本地应用：书架、历史、书签、设置与已下载章节都存在本机。数据可导出 .nguser 档案换机恢复。</p>'
          + '<p>来源插件为 JSON + JS，可导入 / 导出 / 分享码；内置来源只做接口适配，内容来自第三方站点。</p>'
          + '<p>最低 Android 8.0（API 26），适配荣耀 / 华为等 Android 设备。</p>'
          + '<p>作者联系方式：QQ ' + esc(AUTHOR_QQ) + ' · 邮箱 ' + esc(AUTHOR_EMAIL) + '</p>'
          + '<p>本软件永久免费、无广告、无付费，作者的初衷见「我的 → 关于作者的初衷」。</p>',
        actions: [
          { text: '关于作者的初衷', onClick: () => { closeSheet(); go('author-words'); } },
          { text: '知道了', primary: true, onClick: () => closeSheet() },
        ],
      });
      return;
    case 'src-nsfw': {
      const id = el.dataset.id;
      const p = pm.get(id);
      if (!p) return;
      const list = Array.isArray(settings.adultSourceIds) ? settings.adultSourceIds.slice() : [];
      const marked = list.indexOf(id) >= 0;
      if (marked) {
        settings.adultSourceIds = list.filter((x) => x !== id);
        toast('已取消成人内容标记：' + p.name);
      } else {
        list.push(id);
        settings.adultSourceIds = list;
        toast('已单独屏蔽：' + p.name + '，仅成人内容总开关开启时显示');
      }
      saveSettings();
      resetAdultContentState();
      render();
      return;
    }
    case 'src-toggle': {
      const p = pm.get(el.dataset.id);
      if (!p) return;
      pm.setEnabled(p.id, !p.enabled);
      clearRuntimeCache();
      state.zones.inited = false;
      state.home.items = [];
      render();
      return;
    }
    case 'src-edit': {
      const p = pm.get(el.dataset.id);
      if (p) sourceEditSheet(p);
      return;
    }
    case 'src-share': {
      const p = pm.get(el.dataset.id);
      if (!p) return;
      const code = pm.shareCode(p.id);
      openSheet({
        title: '分享码 · ' + p.name,
        html: '<div class="hint">复制分享码发给别人，对方在「漫画源 → 粘贴导入」即可安装。</div>'
          + '<textarea class="ta mono" rows="6" readonly>' + esc(code) + '</textarea>',
        actions: [{ text: '复制', primary: true, onClick: () => copyText(code) }, { text: '关闭', onClick: () => closeSheet() }],
      });
      return;
    }
    case 'src-export': {
      const p = pm.get(el.dataset.id);
      if (!p) return;
      const json = pm.exportJson(p.id);
      openSheet({
        title: '导出 · ' + p.name,
        html: '<textarea class="ta mono" rows="8" readonly>' + esc(json) + '</textarea>',
        actions: [
          { text: '复制', onClick: () => copyText(json) },
          { text: '保存到手机', primary: true, onClick: () => { saveBytesToPhone(p.id + '.mangahub.json', new TextEncoder().encode(json), 'application/json'); closeSheet(); } },
          { text: '关闭', onClick: () => closeSheet() },
        ],
      });
      return;
    }
    case 'src-del': {
      const p = pm.get(el.dataset.id);
      if (!p) return;
      const ok = await sheetConfirm('删除来源', '<p>删除 ' + esc(p.name) + '？' + (p.builtin ? '内置来源删掉后可用「恢复内置」找回。' : '') + '</p>');
      if (!ok) return;
      pm.remove(p.id);
      clearRuntimeCache();
      state.zones.inited = false;
      state.home.items = [];
      render();
      return;
    }
    case 'src-reset': {
      const ok = await sheetConfirm('恢复内置来源', '<p>会把内置来源恢复成默认脚本与启用状态，外部导入的来源保留。</p>');
      if (!ok) return;
      pm.resetBuiltins();
      clearRuntimeCache();
      state.zones.inited = false;
      state.home.items = [];
      toast('已恢复内置来源');
      render();
      return;
    }
    case 'import-file':
      await importPluginFromFiles();
      return;
    case 'import-paste': {
      const text = await sheetInput('粘贴导入', { multiline: true, placeholder: '把分享码(MH1.xxx) 或插件 JSON 粘贴到这里', okText: '导入' });
      if (text && text.trim()) await importPluginText(text, '粘贴');
      return;
    }
    case 'store-install': {
      const it = (state.storeItems || []).find((x) => x.id === el.dataset.id);
      if (!it) return;
      const r = pm.install(it.plugin);
      if (r.ok) {
        pm.setEnabled(it.id, true);
        clearRuntimeCache();
        state.zones.inited = false;
        state.home.items = [];
        toast('已启用：' + it.name);
      } else {
        toast('安装失败：' + (r.errors && r.errors[0]), true);
      }
      render();
      return;
    }
    case 'migrate-export': {
      await exportProfile();
      return;
    }
    case 'migrate-import':
      await importProfileFromFile();
      return;
    default:
      return;
  }
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (el.tagName === 'BUTTON' || el.classList.contains('card') || el.classList.contains('row') || el.classList.contains('menu-item')) {
    // ok
  }
  if (el.hasAttribute('disabled')) return;
  handleAction(el.dataset.act, el).catch((err) => {
    toast('操作失败：' + ((err && err.message) || err), true);
    console.error(err);
  });
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el) return;
  if (el.id === 'search-input') state.search.q = el.value;
  else if (el.id === 'zone-search-input') state.zones.search.q = el.value;
});

document.addEventListener('submit', (e) => {
  if (e.target && e.target.id === 'search-form') {
    e.preventDefault();
    const inp = document.getElementById('search-input');
    state.search.q = inp ? inp.value : '';
    state.search.searched = false;
    loadSearch(false);
  }
  if (e.target && e.target.id === 'zone-search-form') {
    e.preventDefault();
    const inp = document.getElementById('zone-search-input');
    state.zones.search.q = inp ? inp.value : '';
    loadZoneSearch(false);
  }
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (!el || !el.dataset) return;
  if (el.matches('[data-theme-color]') || el.matches('[data-theme-hex]')) {
    const hex = normalizeThemeHex(el.value);
    if (!hex) {
      toast('颜色格式应为 #RRGGBB', true);
      render();
      return;
    }
    settings.themeAccent = 'custom';
    settings.themeCustom = hex;
    saveSettings();
    applyTheme();
    render();
    return;
  }
  if (el.matches('[data-set]')) {
    const k = el.dataset.set;
    let v = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.type === 'number') v = Number(v);
    if (el.dataset.type === 'percent') v = Number(v) / 100;
    if (k === 'storeUrl') v = String(v).trim();
    settings[k] = v;
    saveSettings();
    if (k === 'concurrency') queue.setConcurrency(settings.concurrency);
    if (k === 'customName') applyBranding();
    if (k.indexOf('volume') === 0) syncReaderVolumeKeys();
    toast('已保存');
    render();
  }
});

document.getElementById('sheet-root').addEventListener('click', (e) => {
  const t = e.target.closest('[data-sheet]');
  if (t) {
    const v = t.dataset.sheet;
    if (v === 'close' || v === 'mask') closeSheet();
    return;
  }
  const b = e.target.closest('[data-sheet-act]');
  if (b) {
    const a = sheetActions[Number(b.dataset.sheetAct)];
    if (a && a.onClick) a.onClick();
  }
});

/* ========================================================================== */
/*                                  启动                                      */
/* ========================================================================== */

function boot() {
  for (const s of Object.values(shelf)) if (s && s.book) rememberBook(s.book);
  for (const h of history) if (h && h.book) rememberBook(h.book);
  for (const m of marks) if (m && m.book) rememberBook(m.book);
  applyTheme();
  applyBranding();
  startClock();
  try {
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => {
        if (settings.themeMode === 'auto') { applyTheme(); render(); }
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  } catch (e) { /* ignore */ }
  render();
  loadHome('hot');
  syncReaderVolumeKeys();
}

boot();
