// 南宫漫画 / 主程序
import {
  APP_NAME, escapeHtml, sanitizeFilename, humanSize, nowText,
  serializePlugin, toBase64, NSFW_KEYWORDS,
} from './core.js';
import { PluginManager, builtinCatalog, createRuntime } from './engine.js';
import * as HTTP from './http.js';
import * as Store from './store.js';
import { TaskQueue, fetchChapterImages, cbzBytesFromRecord, triggerDownload } from './downloader.js';
import { MangaReader, NovelReader } from './reader.js';

/* ========================================================================== */
/*                                  基础                                      */
/* ========================================================================== */

const SETTINGS_KEY = 'ng.settings.v1';
const SHELF_KEY = 'ng.shelf.v1';
const HISTORY_KEY = 'ng.history.v1';
const MARKS_KEY = 'ng.marks.v1';
const VERSION = '1.0.3';

const DEFAULT_SETTINGS = {
  readerMode: 'scroll',
  brightness: 1,
  novelFont: 18,
  novelTheme: 'dark',
  showR18: false,
  concurrency: 3,
  storeUrl: '',
};

const storage = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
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
let shelf = loadJSON(SHELF_KEY, {});        // key -> { book, addedAt, progress }
let history = loadJSON(HISTORY_KEY, []);    // [{ key, book, chapterId, chapterTitle, chapterIndex, pageIndex, totalPages, ratio, updatedAt }]
let marks = loadJSON(MARKS_KEY, []);        // [{ id, key, book, chapterId, chapterTitle, chapterIndex, pageIndex, total, createdAt }]

if (!shelf || typeof shelf !== 'object') shelf = {};
if (!Array.isArray(history)) history = [];
if (!Array.isArray(marks)) marks = [];

function saveSettings() { storage.set(SETTINGS_KEY, JSON.stringify(settings)); }
function saveShelf() { storage.set(SHELF_KEY, JSON.stringify(shelf)); }
function saveHistory() { storage.set(HISTORY_KEY, JSON.stringify(history)); }
function saveMarks() { storage.set(MARKS_KEY, JSON.stringify(marks)); }

/* --------------------------- 本地缓存（秒开 / 离线兜底） --------------------------- */

const CHAP_CACHE_KEY = 'ng.cache.chapters.v1';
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

function readHomeCache(tab) {
  try {
    const all = loadCacheObj(HOME_CACHE_KEY);
    const rec = all[tab];
    if (!rec || !Array.isArray(rec.items)) return null;
    if (Date.now() - (rec.ts || 0) > HOME_CACHE_TTL) return null;
    return rec.items;
  } catch (e) { return null; }
}

function writeHomeCache(tab, items) {
  try {
    const all = loadCacheObj(HOME_CACHE_KEY);
    all[tab] = { ts: Date.now(), items: (items || []).slice(0, CACHE_MAX_HOME) };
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

/* ========================================================================== */
/*                                  状态                                      */
/* ========================================================================== */

const state = {
  view: 'home',
  params: {},
  nav: [],
  home: { tab: 'hot', items: [], page: 1, loading: false, error: '' },
  search: { q: '', items: [], page: 1, loading: false, errors: [], searched: false, focus: false },
  detail: { book: null, chapters: [], loading: false, error: '', sel: new Set() },
  zones: { tab: 'manga', cats: [], loadingCats: false, catError: '', cat: null, items: [], page: 1, loading: false, error: '', inited: false },
  shelfTab: 'shelf',
  downloadRecords: null,
  storageInfo: null,
  storeItems: null,
  storeLoading: false,
  storeError: '',
};

const BOOKS = new Map();

function bookKeyOf(b) { return String(b.sourceId || '') + '\u241f' + String(b.id || ''); }

function rememberBook(b) {
  if (!b || b.id === undefined || b.id === null) return null;
  BOOKS.set(bookKeyOf(b), b);
  return b;
}

/* ========================================================================== */
/*                                  小工具                                    */
/* ========================================================================== */

const esc = escapeHtml;

function toast(msg, isErr = false) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = String(msg);
  root.appendChild(el);
  setTimeout(() => el.remove(), 2200);
}

function placeholderCover(text) {
  const label = esc(String(text || '南宫漫画').slice(0, 12));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="300" height="420" fill="#23243a"/>'
    + '<rect x="24" y="24" width="252" height="372" rx="14" fill="#2c2e4c"/>'
    + '<text x="150" y="215" font-size="22" fill="#aab0d8" text-anchor="middle" font-family="sans-serif">' + label + '</text>'
    + '<text x="150" y="250" font-size="14" fill="#7e84ab" text-anchor="middle" font-family="sans-serif">南宫漫画</text></svg>';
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

/* ------------------------------ 保存文件到手机 ------------------------------ */

async function saveBytesToPhone(filename, bytes, mime) {
  const safeName = sanitizeFilename(filename, 'file.bin');
  if (HTTP.NATIVE && window.Native && (window.Native.saveFileAsync || window.Native.saveFile)) {
    try {
      const b64 = toBase64(bytes);
      const raw = window.Native.saveFileAsync
        ? await window.Native.saveFileAsync(safeName, b64, mime)
        : window.Native.saveFile(safeName, b64, mime);
      const res = typeof raw === 'string' ? JSON.parse(raw || '{}') : (raw || {});
      if (res.ok) {
        toast('已保存：' + res.path);
      } else {
        toast('保存失败：' + (res.error || ''), true);
      }
      return res;
    } catch (e) {
      toast('保存失败：' + ((e && e.message) || e), true);
      return { ok: false, error: String(e) };
    }
  }
  try {
    triggerDownload(new Blob([bytes], { type: mime }), safeName);
    toast('已开始下载文件');
    return { ok: true };
  } catch (e) {
    toast('保存失败', true);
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
}

function enqueueDownload(book, chapter) {
  const key = Store.chapterKey(book.sourceId, book.id, chapter.id);
  const prev = dlTasks.get(key);
  if (prev && (prev.status === 'pending' || prev.status === 'running' || prev.status === 'done')) {
    toast('已在下载队列：' + chapter.title);
    return;
  }
  const task = { key, book: { ...book }, chapter: { ...chapter }, status: 'pending', done: 0, total: 0, error: '', startedAt: Date.now() };
  dlTasks.set(key, task);
  toast('加入下载：' + chapter.title);
  queue.add(async () => {
    task.status = 'running';
    patchDownloadsUI();
    try {
      const rt = getRuntime(book.sourceId);
      const mangaKey = Store.mangaKey(book.sourceId, book.id);
      if ((book.kind || 'manga') === 'novel') {
        const text = await rt.content(chapter.id, chapter);
        if (!text) throw new Error('没有正文');
        await Store.putChapter({
          key, mangaKey, sourceId: book.sourceId, mangaId: book.id, mangaTitle: book.title,
          kind: 'novel', book: { ...book }, chapter: { ...chapter }, text, created: Date.now(),
        });
        task.done = 1;
        task.total = 1;
      } else {
        const images = await fetchChapterImages(rt, chapter, (p) => {
          task.done = p.index;
          task.total = p.total;
          patchDownloadsUI();
        });
        await Store.putChapter({
          key, mangaKey, sourceId: book.sourceId, mangaId: book.id, mangaTitle: book.title,
          kind: 'manga', book: { ...book }, chapter: { ...chapter }, images, created: Date.now(),
        });
        task.done = images.length;
        task.total = images.length;
      }
      task.status = 'done';
      toast('下载完成：' + chapter.title);
    } catch (e) {
      task.status = 'error';
      task.error = (e && e.message) || String(e);
      toast('下载失败：' + task.error, true);
    }
    patchDownloadsUI();
    if (state.view === 'downloads') refreshDownloadRecords();
  });
}

async function refreshDownloadRecords() {
  try {
    state.downloadRecords = await Store.listChapters();
  } catch (e) {
    state.downloadRecords = [];
  }
  if (state.view === 'downloads') render();
}

async function exportChapterRecord(rec) {
  try {
    if (rec.kind === 'novel') {
      const text = String(rec.text || '');
      const name = sanitizeFilename(rec.mangaTitle + ' - ' + rec.chapter.title) + '.txt';
      await saveBytesToPhone(name, new TextEncoder().encode(text), 'text/plain');
    } else {
      const bytes = await cbzBytesFromRecord(rec);
      const name = sanitizeFilename(rec.mangaTitle + ' - ' + rec.chapter.title) + '.cbz';
      await saveBytesToPhone(name, bytes, 'application/vnd.comicbook+zip');
    }
  } catch (e) {
    toast('导出失败：' + ((e && e.message) || e), true);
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
});

function openReading(book, chapters, startIndex = 0, startPage = 0) {
  if (!chapters || !chapters.length) {
    toast('章节列表还没加载好', true);
    return;
  }
  if ((book.kind || 'manga') === 'novel') {
    novelReader.open({ book, chapters, startIndex });
  } else {
    mangaReader.open({ manga: book, chapters, startIndex, startPage });
  }
}

async function resumeEntry(entry, pageOverride) {
  if (!entry || !entry.book) return;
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
  openReading(entry.book, chapters, idx, page);
}

/* ========================================================================== */
/*                                 数据加载                                    */
/* ========================================================================== */

let homeSeq = 0;

async function loadHome(tab, more = false) {
  const h = state.home;
  if (more && h.loading) return;
  if (tab) h.tab = tab;
  if (more && h.noMore) { toast('没有更多了'); return; }
  const seq = ++homeSeq;
  const tabNow = h.tab;
  const page = more ? h.page + 1 : 1;
  if (!more) {
    // 先秒开上次的首页缓存（已有列表就保留旧内容，等刷新完成再替换）
    if (!h.items.length) {
      const cached = readHomeCache(h.tab);
      if (cached && cached.length) h.items = cached;
    }
    h.noMore = false;
  }
  h.loading = true;
  h.error = '';
  render();
  const sources = activeSources();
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
        if (it.nsfw) continue; // 成人内容只进 R18 专区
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
  if (!more && h.items.length) writeHomeCache(h.tab, h.items);
  render();
}

async function loadSearch(more = false) {
  const s = state.search;
  const q = String(s.q || '').trim();
  if (!q) { toast('请输入搜索关键词'); return; }
  if (s.loading) return;
  const page = more ? s.page + 1 : 1;
  if (!more) { s.items = []; s.page = 1; s.noMore = false; }
  if (more && s.noMore) { toast('没有更多了'); return; }
  s.loading = true;
  s.errors = [];
  s.searched = true;
  render();
  const sources = activeSources();
  const seen = new Set(s.items.map(bookKeyOf));
  const errs = [];
  let added = 0;
  await Promise.all(sources.map(async (p) => {
    try {
      const rt = getRuntime(p.id);
      const items = await rt.search(q, page);
      let n = 0;
      for (const it of (items || [])) {
        if (it.nsfw && !settings.showR18) continue;
        const k = bookKeyOf(it);
        if (seen.has(k)) continue;
        seen.add(k);
        rememberBook(it);
        s.items.push(it);
        n++;
      }
      if (n > 0) { added += n; render(); }
    } catch (e) {
      errs.push(p.name + '：' + ((e && e.message) || String(e)));
    }
  }));
  s.errors = errs;
  s.page = page;
  s.loading = false;
  if (more && added === 0) s.noMore = true;
  if (more && added === 0 && !s.errors.length) toast('没有更多了');
  render();
}

async function openDetail(book, { silent = false } = {}) {
  rememberBook(book);
  const key = bookKeyOf(book);
  const cached = readChapterCache(key);
  state.detail = { book, chapters: cached || [], loading: true, error: '', sel: new Set() };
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
    if (chapters && chapters.length) writeChapterCache(key, chapters);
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
  if (z.loadingCats) return;
  if (z.inited && !force) return;
  z.loadingCats = true;
  z.catError = '';
  z.cat = null;
  z.items = [];
  render();
  const sources = activeSources().filter((p) => (z.tab === 'r18' ? true : (p.kind || 'manga') === z.tab));
  const out = [];
  const errs = [];
  await Promise.all(sources.map(async (p) => {
    try {
      const rt = getRuntime(p.id);
      const cats = await rt.categories();
      for (const c of cats) {
        const item = { ...c, kind: p.kind || 'manga', sourceName: p.name };
        if (z.tab === 'r18') {
          if (item.nsfw) out.push(item);
        } else {
          out.push(item);
        }
      }
    } catch (e) {
      errs.push(p.name + '：' + (e && e.message ? e.message : e));
    }
  }));
  z.cats = out;
  z.loadingCats = false;
  z.inited = true;
  z.catError = errs.length ? errs[0] : '';
  render();
}

async function loadZoneCat(cat, more = false) {
  const z = state.zones;
  if (!more) {
    z.cat = cat;
    z.items = [];
    z.page = 1;
    z.noMore = false;
    z.error = '';
  }
  if (z.loading) return;
  if (more && z.noMore) { toast('没有更多了'); return; }
  const page = more ? z.page + 1 : 1;
  z.loading = true;
  render();
  try {
    const rt = getRuntime(cat.sourceId);
    let items = await rt.category(cat.id, page);
    items = (items || []).filter((it) => {
      const nsfw = !!it.nsfw;
      return z.tab === 'r18' ? true : !nsfw;
    });
    if (z.tab === 'r18' && !z.cat.nsfw) items = items.filter((it) => it.nsfw);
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
    z.error = (e && e.message) || String(e);
  }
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
  shelf[key] = { book, addedAt: Date.now(), progress: prog || null };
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
    history,
    marks,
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
    saveSettings();
    queue.setConcurrency(settings.concurrency);
  }
  shelf = {};
  for (const s of (Array.isArray(data.shelf) ? data.shelf : [])) {
    if (s && s.book) {
      rememberBook(s.book);
      shelf[bookKeyOf(s.book)] = s;
    }
  }
  saveShelf();
  history = Array.isArray(data.history) ? data.history : [];
  for (const h of history) if (h && h.book) rememberBook(h.book);
  saveHistory();
  marks = Array.isArray(data.marks) ? data.marks : [];
  saveMarks();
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
  state.home.items = [];
  state.zones.inited = false;
  state.zones.cat = null;
  state.zones.cats = [];
  state.downloadRecords = null;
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
      '<p>将覆盖本机书架、历史、书签与设置，并合并来源插件。</p>'
      + '<p>书架 ' + (Array.isArray(data.shelf) ? data.shelf.length : 0) + ' 本 · 历史 '
      + (Array.isArray(data.history) ? data.history.length : 0) + ' 条 · 书签 '
      + (Array.isArray(data.marks) ? data.marks.length : 0) + ' 个</p>',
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

function switchTab(tab) {
  state.nav = [];
  state.view = tab;
  state.params = {};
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
    if (state.view === 'downloads') refreshDownloadRecords();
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

function topbar({ title = '', back: hasBack = false, right = '' } = {}) {
  return '<header class="topbar">'
    + (hasBack ? '<button class="icon-btn" data-act="back">‹</button>' : '')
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
  const kindTag = (b.kind || 'manga') === 'novel' ? '<span class="badge kind-novel">小说</span>' : '';
  const nsfwTag = b.nsfw ? '<span class="badge kind-r18">R18</span>' : '';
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
  let body;
  if (!h.items.length && h.loading) {
    body = skeleton('正在加载' + (h.tab === 'latest' ? '最新更新' : '热门') + '…');
  } else if (!h.items.length && h.error) {
    body = emptyHtml(h.error, '<button class="btn" data-act="home-refresh">重试</button>');
  } else if (!h.items.length) {
    body = emptyHtml('没有拿到内容，检查一下网络或启用更多来源。',
      '<button class="btn" data-act="home-refresh">刷新</button>'
      + '<button class="btn" data-act="nav" data-view="store">看看源商店</button>');
  } else {
    body = (h.error ? '<div class="hint err">' + esc(h.error) + '</div>' : '')
      + gridHtml(h.items)
      + (h.loading ? skeleton('加载中…') : '<button class="btn wide" data-act="home-more">加载更多</button>');
  }
  return '<header class="topbar"><div class="brand">' + esc(APP_NAME) + '</div></header>'
    + '<div class="searchbar" data-act="nav" data-view="search"><span class="sb-icon">⌕</span> 搜索漫画 / 小说…</div>'
    + segRow([['hot', '热门'], ['latest', '最新更新']], h.tab, 'home-tab')
    + body;
}

/* ------------------------------ 搜索 ------------------------------ */

function viewSearch() {
  const s = state.search;
  const errors = s.errors.length ? '<div class="hint err">' + esc(s.errors.join('；')) + '</div>' : '';
  let body;
  if (s.loading && !s.items.length) body = skeleton('搜索中…');
  else if (!s.searched) body = emptyHtml('输入关键词，在所有启用的来源里一起搜。');
  else if (!s.items.length) body = emptyHtml(errors ? '没有搜到结果。部分来源报错，见上方。' : '没有搜到相关结果。', '');
  else body = errors + gridHtml(s.items) + (s.loading ? skeleton('加载中…') : '<button class="btn wide" data-act="search-more">加载更多</button>');
  return '<header class="topbar"><button class="icon-btn" data-act="back">‹</button>'
    + '<form id="search-form" class="search-form"><input id="search-input" class="search-input" type="search" placeholder="漫画 / 小说关键词" value="' + esc(s.q) + '">'
    + '<button class="btn primary" type="submit">搜索</button></form></header>'
    + '<div class="hint">当前启用 ' + activeSources().length + ' 个来源，合并搜索。</div>'
    + body;
}

/* ------------------------------ 专区 ------------------------------ */

function viewZones() {
  const z = state.zones;
  const tabs = [['manga', '漫画'], ['novel', '小说']];
  if (settings.showR18) tabs.push(['r18', 'R18 专区']);
  const seg = segRow(tabs, z.tab, 'zone-tab');

  if (z.cat) {
    let body;
    if (z.loading && !z.items.length) body = skeleton('加载中…');
    else if (z.error && !z.items.length) body = emptyHtml('加载失败：' + z.error, '<button class="btn" data-act="zone-reload">重试</button>');
    else if (!z.items.length) body = emptyHtml('这个分类暂时没有内容。');
    else {
      body = gridHtml(z.items) + (z.loading ? skeleton('加载中…') : '<button class="btn wide" data-act="zone-more">加载更多</button>');
    }
    return topbar({ title: z.cat.name, back: true, right: '<span class="badge src">' + esc(z.cat.sourceName || '') + '</span>' })
      + '<div class="hint">' + (z.tab === 'r18' ? 'R18 专区 · ' : '') + '共 ' + z.items.length + ' 本</div>'
      + body;
  }

  let body = '';
  if (z.loadingCats && !z.cats.length) body = skeleton('正在加载分类…');
  else if (!z.cats.length) {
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
    for (const c of z.cats) {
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
    + '<div class="topbar-right"><button class="icon-btn" data-act="zone-refresh" title="刷新分类">↻</button></div></header>'
    + seg + body;
}

/* ------------------------------ 书架 / 历史 / 书签 ------------------------------ */

function viewShelf() {
  const seg = segRow([['shelf', '书架 ' + Object.keys(shelf).length], ['history', '历史 ' + history.length], ['marks', '书签 ' + marks.length]], state.shelfTab, 'shelf-tab');
  let body = '';
  if (state.shelfTab === 'shelf') {
    const list = Object.values(shelf).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    if (!list.length) body = emptyHtml('书架还是空的，去首页或专区找一本加进来。');
    else {
      body = '<div class="shelf-list">' + list.map((rec) => {
        const b = rec.book;
        rememberBook(b);
        const p = rec.progress;
        const progText = p ? (p.chapterTitle || '') + (p.totalPages ? ' · 第 ' + (Math.min(p.pageIndex + 1, p.totalPages)) + '/' + p.totalPages + ' 页' : '') : '还没开始读';
        return '<div class="shelf-item">'
          + '<div class="shelf-cover" data-act="book" data-key="' + esc(bookKeyOf(b)) + '"><img loading="lazy" src="' + esc(coverUrl(b)) + '" alt="">' + sourceBadge(b, true) + '</div>'
          + '<div class="shelf-info" data-act="book" data-key="' + esc(bookKeyOf(b)) + '">'
          + '<div class="shelf-title ellipsis">' + esc(b.title) + '</div>'
          + '<div class="shelf-sub ellipsis">' + esc(b.author || '') + ' · ' + esc(b.sourceName || '') + '</div>'
          + '<div class="shelf-prog ellipsis">' + esc(progText) + '</div>'
          + '</div>'
          + '<div class="shelf-actions">'
          + '<button class="btn small primary" data-act="resume" data-key="' + esc(bookKeyOf(b)) + '">' + (p ? '继续' : '阅读') + '</button>'
          + '<button class="btn small" data-act="unshelf" data-key="' + esc(bookKeyOf(b)) + '">移除</button>'
          + '</div></div>';
      }).join('') + '</div>';
    }
  } else if (state.shelfTab === 'history') {
    if (!history.length) body = emptyHtml('还没有阅读历史。');
    else {
      body = '<div class="rows">' + history.map((h) => {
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
    if (!marks.length) body = emptyHtml('还没有书签。阅读时点右上角「书签」就能标记。');
    else {
      body = '<div class="rows">' + marks.map((m) => {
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
  return '<header class="topbar"><div class="brand">我的书架</div></header>' + seg + body;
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
    ['store', '源商店', '浏览并安装可选来源'],
    ['sources', '漫画源与插件', '启停 / 编辑 / 导入导出 / 分享码'],
    ['settings', '设置', '成人内容 · 阅读 · 存储'],
    ['migrate', '用户数据迁移', '导出 / 导入 本地用户档案'],
  ];
  return '<header class="topbar"><div class="brand">我的</div></header>'
    + '<div class="card-block">'
    + '<div class="profile"><div class="avatar"><img src="img/avatar.png" alt=""></div><div class="profile-info"><div class="profile-name">本地用户档案</div>'
    + '<div class="profile-sub">书架 ' + Object.keys(shelf).length + ' · 历史 ' + history.length + ' · 书签 ' + marks.length + '</div>'
    + '<div class="profile-sub">存储 ' + esc(storageText) + '</div></div></div>'
    + '</div>'
    + '<div class="menu">' + items.map(([v, t, s]) =>
      '<button class="menu-item" data-act="nav" data-view="' + v + '"><span class="mi-main"><b>' + esc(t) + '</b><small>' + esc(s) + '</small></span><span class="mi-arrow">›</span></button>').join('')
    + '</div>'
    + '<div class="about-line">' + esc(APP_NAME) + ' v' + VERSION + ' · MIT 开源 · 本地优先</div>'
    + '<button class="btn wide" data-act="about">关于与开源协议</button>';
}

/* ------------------------------ 详情 ------------------------------ */

function viewDetail() {
  const d = state.detail;
  const b = d.book;
  if (!b) return topbar({ title: '详情', back: true }) + emptyHtml('没有书');
  rememberBook(b);
  const key = bookKeyOf(b);
  const onShelf = !!shelf[key];
  const prog = progressEntryOf(b);
  const isNovel = (b.kind || 'manga') === 'novel';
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
      return '<div class="ch-row' + (sel ? ' sel' : '') + '">'
        + '<button class="ch-box" data-act="ch-select" data-idx="' + i + '">' + (sel ? '✓' : '') + '</button>'
        + '<button class="ch-title" data-act="ch-read" data-idx="' + i + '">' + esc(c.title) + '</button>'
        + '<span class="ch-date">' + esc(c.date || '') + '</span>'
        + '<button class="ch-dl" data-act="dl-ch" data-idx="' + i + '">↓</button>'
        + '</div>';
    }).join('');
  }

  const selCount = d.sel.size;
  const actions = '<div class="action-row">'
    + '<button class="btn primary grow" data-act="read-start">' + (prog ? '继续阅读' : (isNovel ? '开始阅读' : '从头阅读')) + '</button>'
    + '<button class="btn' + (onShelf ? ' on' : '') + '" data-act="shelf-toggle">' + (onShelf ? '已收藏' : '加书架') + '</button>'
    + '</div>';

  const selectBar = d.chapters.length
    ? '<div class="select-bar"><button class="btn small" data-act="sel-all">' + (selCount === d.chapters.length ? '取消全选' : '全选') + '</button>'
      + '<span class="grow">已选 ' + selCount + ' 话</span>'
      + '<button class="btn small primary" data-act="dl-selected"' + (selCount ? '' : ' disabled') + '>下载选中</button></div>'
    : '';

  return '<header class="topbar"><button class="icon-btn" data-act="back">‹</button>'
    + '<div class="topbar-title ellipsis">' + esc(b.title) + '</div>'
    + '<div class="topbar-right"><span class="badge ' + (isNovel ? 'kind-novel' : '') + '">' + (isNovel ? '小说' : '漫画') + '</span></div></header>'
    + '<div class="detail-hero">'
    + '<div class="detail-cover"><img src="' + esc(coverUrl(b)) + '" alt="">' + sourceBadge(b, true) + '</div>'
    + '<div class="detail-meta">'
    + '<div class="d-title">' + esc(b.title) + '</div>'
    + '<div class="d-sub">' + esc(b.author || '佚名') + '</div>'
    + '<div class="d-sub">来源：' + esc(b.sourceName || '') + '</div>'
    + (b.tags && b.tags.length ? '<div class="tags">' + b.tags.slice(0, 12).map((t) => '<span class="tag">' + esc(t) + '</span>').join('') + '</div>' : '')
    + '</div></div>'
    + (b.description ? '<div class="desc">' + esc(b.description) + '</div>' : '')
    + (progText ? '<div class="hint">上次读到：' + esc(progText) + '</div>' : '')
    + actions
    + '<div class="hint" id="detail-task-summary">' + esc(taskSummary()) + '</div>'
    + selectBar
    + '<div class="chapter-list">' + chHtml + '</div>';
}

/* ------------------------------ 下载管理 ------------------------------ */

function dlTaskListHtml() {
  const tasks = [...dlTasks.values()].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  if (!tasks.length) return '<div class="hint">没有下载任务。</div>';
  return tasks.map((t) => {
    const total = t.total || 0;
    const done = Math.min(t.done || 0, total || Infinity);
    const pct = total ? Math.round((done / total) * 100) : 0;
    const label = t.status === 'done' ? '完成' : t.status === 'error' ? '失败：' + (t.error || '') : t.status === 'running' ? '下载中 ' + done + '/' + (total || '?') : '等待中';
    return '<div class="task"><div class="task-head"><span class="ellipsis">' + esc(t.book.title) + ' · ' + esc(t.chapter.title) + '</span><span class="task-state s-' + t.status + '">' + esc(label) + '</span></div>'
      + (t.status === 'running' && total ? '<div class="bar"><i style="width:' + pct + '%"></i></div>' : '')
      + '</div>';
  }).join('');
}

function viewDownloads() {
  if (state.downloadRecords === null) {
    refreshDownloadRecords();
    return topbar({ title: '下载管理', back: true }) + skeleton('读取已下载章节…');
  }
  const recs = state.downloadRecords;
  const groups = new Map();
  for (const r of recs) {
    const g = r.mangaKey || (r.sourceId + '\u241f' + r.mangaId);
    if (!groups.has(g)) groups.set(g, { title: r.mangaTitle || '未命名', kind: r.kind || 'manga', list: [] });
    groups.get(g).list.push(r);
  }
  const doneHtml = groups.size
    ? [...groups.values()].map((g) =>
      '<div class="dl-group"><div class="dl-group-title">' + esc(g.title) + ' <span class="badge">' + (g.kind === 'novel' ? '小说' : '漫画') + ' · ' + g.list.length + ' 章</span></div>'
      + g.list.map((r) =>
        '<div class="row" data-act="dl-read" data-key="' + esc(r.key) + '">'
        + '<div class="row-main"><div class="row-title ellipsis">' + esc(r.chapter ? r.chapter.title : r.chapterId) + '</div>'
        + '<div class="row-sub ellipsis">' + esc(nowText(r.created)) + '</div></div>'
        + '<div class="row-actions">'
        + '<button class="btn small" data-act="dl-export" data-key="' + esc(r.key) + '">导出</button>'
        + '<button class="btn small danger" data-act="dl-del" data-key="' + esc(r.key) + '">删</button>'
        + '</div></div>').join('')
      + '</div>').join('')
    : emptyHtml('还没有已下载的章节。在详情页勾选章节后点「下载选中」。');

  return topbar({ title: '下载管理', back: true })
    + '<div class="block"><div class="block-title">任务 <span id="task-summary" class="hint">' + esc(taskSummary()) + '</span></div>'
    + '<div id="dl-task-list">' + dlTaskListHtml() + '</div></div>'
    + '<div class="block"><div class="block-title">已下载章节</div>' + doneHtml + '</div>'
    + (recs.length ? '<button class="btn wide danger" data-act="dl-clear">清空全部下载</button>' : '');
}

/* ------------------------------ 漫画源 ------------------------------ */

function viewSources() {
  const list = pm.list();
  const html = list.map((p) => {
    const kindLabel = (p.kind === 'novel' ? '小说' : '漫画') + (p.builtin ? ' · 内置' : '');
    return '<div class="src-item">'
      + '<div class="src-head"><b class="ellipsis">' + esc(p.name) + '</b>'
      + '<button class="switch' + (p.enabled ? ' on' : '') + '" data-act="src-toggle" data-id="' + esc(p.id) + '" aria-label="启用"><i></i></button></div>'
      + '<div class="src-meta">' + esc(kindLabel) + ' · v' + esc(p.version || '') + (p.nsfw ? ' · NSFW' : '') + (p.author ? ' · ' + esc(p.author) : '') + '</div>'
      + (p.description ? '<div class="src-desc">' + esc(p.description) + '</div>' : '')
      + '<div class="src-actions">'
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
    body = (state.storeError ? '<div class="hint err">' + esc(state.storeError) + '</div>' : '')
      + state.storeItems.map((it) => {
        const installed = !!pm.get(it.id);
        const on = active.has(it.id);
        return '<div class="src-item">'
          + '<div class="src-head"><b class="ellipsis">' + esc(it.name) + '</b>'
          + '<button class="btn small ' + (on ? 'on' : 'primary') + '" data-act="store-install" data-id="' + esc(it.id) + '">' + (on ? '已启用' : installed ? '启用' : '安装') + '</button></div>'
          + '<div class="src-meta">' + (it.kind === 'novel' ? '小说' : '漫画') + ' · v' + esc(it.version || '') + (it.nsfw ? ' · NSFW' : '') + (it.remote ? ' · 远程' : ' · 内置') + '</div>'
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
  return topbar({ title: '设置', back: true })
    + '<div class="block">'
    + '<div class="block-title">成人内容</div>'
    + '<div class="set-row"><div><b>显示 R18 专区</b><small>开启后「专区」出现漫画 / 小说 R18 分区</small></div>'
    + '<button class="switch' + (settings.showR18 ? ' on' : '') + '" data-act="toggle-r18" aria-label="成人内容"><i></i></button></div>'
    + '</div>'

    + '<div class="block"><div class="block-title">阅读</div>'
    + '<div class="set-row"><div><b>漫画默认阅读模式</b><small>阅读器里也能随时切换</small></div>'
    + '<select class="sel" data-set="readerMode">' + readerModes.map(([v, t]) => '<option value="' + v + '"' + (settings.readerMode === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></div>'
    + '<div class="set-row"><div><b>阅读亮度</b><small>' + Math.round((Number(settings.brightness) || 1) * 100) + '%</small></div>'
    + '<input class="rg" type="range" min="40" max="140" value="' + Math.round((Number(settings.brightness) || 1) * 100) + '" data-set="brightness" data-type="percent"></div>'
    + '<div class="set-row"><div><b>小说字号</b><small>' + settings.novelFont + 'px</small></div>'
    + '<input class="rg" type="range" min="12" max="40" step="2" value="' + settings.novelFont + '" data-set="novelFont" data-type="number"></div>'
    + '<div class="set-row"><div><b>小说底色</b><small>深色 / 浅色</small></div>'
    + '<select class="sel" data-set="novelTheme"><option value="dark"' + (settings.novelTheme !== 'light' ? ' selected' : '') + '>深色</option><option value="light"' + (settings.novelTheme === 'light' ? ' selected' : '') + '>浅色</option></select></div>'
    + '<div class="set-row"><div><b>同时下载章节数</b><small>1~6</small></div>'
    + '<input class="num" type="number" min="1" max="6" value="' + (Number(settings.concurrency) || 3) + '" data-set="concurrency" data-type="number"></div>'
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
    + '<div class="hint">把书架（含阅读进度）、阅读历史、书签、设置和来源插件压缩成一个 <b>.nguser</b> 文件，保存到手机下载目录。换手机时把它拷过去导入即可复原。</div>'
    + '<button class="btn wide primary" data-act="migrate-export">导出 .nguser 文件</button></div>'
    + '<div class="block"><div class="block-title">导入用户档案</div>'
    + '<div class="hint">选择 .nguser（或同格式 .json），确认后覆盖本机书架 / 历史 / 书签 / 设置，并合并插件。建议先导出备份当前数据。</div>'
    + '<button class="btn wide" data-act="migrate-import">选择文件导入</button></div>'
    + '<div class="hint">当前本地数据：书架 ' + Object.keys(shelf).length + ' 本 · 历史 ' + history.length + ' 条 · 书签 ' + marks.length + ' 个 · 插件 ' + pm.list().length + ' 个</div>';
}

/* ------------------------------ 总渲染 ------------------------------ */

function render() {
  const app = document.getElementById('app');
  if (!app) return;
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
    case 'migrate': body = viewMigrate(); break;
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
      if (v === 'downloads') refreshDownloadRecords();
      if (v === 'settings' || v === 'me') loadStorageInfo();
      return;
    }
    case 'back':
      back();
      return;
    case 'book': {
      const b = BOOKS.get(el.dataset.key);
      if (b) openDetail(b);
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
    case 'zone-tab':
      if (state.zones.tab === el.dataset.tab) return;
      state.zones.tab = el.dataset.tab;
      state.zones.cat = null;
      state.zones.cats = [];
      state.zones.inited = false;
      state.zones.items = [];
      loadZoneCats(true);
      return;
    case 'zone-refresh':
      state.zones.inited = false;
      state.zones.cat = null;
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
    case 'kw-search':
      state.search.q = el.dataset.kw || '';
      state.search.searched = false;
      go('search');
      loadSearch(false);
      return;
    case 'shelf-tab':
      state.shelfTab = el.dataset.tab;
      render();
      return;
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
        openReading(d.book, d.chapters, idx, prog.pageIndex || 0);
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
    case 'dl-ch': {
      const i = Number(el.dataset.idx);
      const d = state.detail;
      if (d.chapters[i]) enqueueDownload(d.book, d.chapters[i]);
      return;
    }
    case 'dl-selected': {
      const d = state.detail;
      const idxs = [...d.sel].sort((a, b) => a - b);
      if (!idxs.length) { toast('先勾选章节'); return; }
      for (const i of idxs) if (d.chapters[i]) enqueueDownload(d.book, d.chapters[i]);
      render();
      return;
    }
    case 'dl-read': {
      const recs = state.downloadRecords || [];
      const rec = recs.find((r) => r.key === el.dataset.key);
      if (!rec) return;
      const book = rec.book || { id: rec.mangaId, title: rec.mangaTitle, sourceId: rec.sourceId, kind: rec.kind || 'manga', sourceName: '' };
      rememberBook(book);
      openReading(book, [rec.chapter], 0, 0);
      return;
    }
    case 'dl-export': {
      const rec = (state.downloadRecords || []).find((r) => r.key === el.dataset.key);
      if (rec) exportChapterRecord(rec);
      return;
    }
    case 'dl-del': {
      try {
        await Store.deleteChapter(el.dataset.key);
        await refreshDownloadRecords();
        toast('已删除');
      } catch (e) { toast('删除失败', true); }
      return;
    }
    case 'dl-clear': {
      const ok = await sheetConfirm('清空全部下载', '<p>会删除全部已下载章节（漫画图片与小说文本）。</p>');
      if (!ok) return;
      try {
        await Store.clearAllChapters();
        for (const t of dlTasks.keys()) dlTasks.delete(t);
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
      const ok = await sheetConfirm('清理已下载章节', '<p>会删除全部已下载章节（离线阅读内容）。</p>');
      if (!ok) return;
      try {
        await Store.clearAllChapters();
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
        state.zones.inited = false;
        toast('已关闭成人内容');
        render();
        return;
      }
      const ok = await sheetConfirm('开启成人内容',
        '<p>开启后，「专区」会出现 R18 分区（漫画 / 小说各自按题材分类）。</p><p>继续代表你确认已年满 18 周岁。</p>',
        '我已满 18 岁，开启', '取消');
      if (!ok) return;
      settings.showR18 = true;
      saveSettings();
      state.zones.inited = false;
      toast('已开启 R18 专区');
      render();
      return;
    }
    case 'about':
      openSheet({
        title: '关于 ' + APP_NAME,
        html: '<p>版本 ' + VERSION + ' · 开源协议 MIT。</p>'
          + '<p>纯本地应用：书架、历史、书签、设置与已下载章节都存在本机。数据可导出 .nguser 档案换机恢复。</p>'
          + '<p>来源插件为 JSON + JS，可导入 / 导出 / 分享码；内置来源只做接口适配，内容来自第三方站点。</p>'
          + '<p>最低 Android 8.0（API 26），适配荣耀 / 华为等 Android 设备。</p>',
        actions: [{ text: '知道了', primary: true, onClick: () => closeSheet() }],
      });
      return;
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

document.addEventListener('submit', (e) => {
  if (e.target && e.target.id === 'search-form') {
    e.preventDefault();
    const inp = document.getElementById('search-input');
    state.search.q = inp ? inp.value : '';
    state.search.searched = false;
    loadSearch(false);
  }
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (!el || !el.dataset) return;
  if (el.matches('[data-set]')) {
    const k = el.dataset.set;
    let v = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.type === 'number') v = Number(v);
    if (el.dataset.type === 'percent') v = Number(v) / 100;
    if (k === 'storeUrl') v = String(v).trim();
    settings[k] = v;
    saveSettings();
    if (k === 'concurrency') queue.setConcurrency(settings.concurrency);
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
  render();
  loadHome('hot');
}

boot();
