// 南宫漫画 / IndexedDB：已下载章节（漫画图片 Blob / 小说文本）
const DB_NAME = 'nangong_manga';
const DB_VERSION = 1;
const STORE = 'chapters';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex('byManga', 'mangaKey', { unique: false });
        store.createIndex('byCreated', 'created', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('打开数据库失败'));
  });
  return dbPromise;
}

export function chapterKey(pluginId, mangaId, chapterId) {
  return `${pluginId}\u241f${mangaId}\u241f${chapterId}`;
}

export function mangaKey(pluginId, mangaId) {
  return `${pluginId}\u241f${mangaId}`;
}

export async function putChapter(record) {
  const db = await openDB();
  const rec = { ...record, updated: Date.now() };
  await new Promise((resolve, reject) => {
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).put(rec);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error || new Error('写入失败'));
    t.onabort = () => reject(t.error || new Error('写入中止'));
  });
  return rec;
}

export async function listChapters() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
    req.onsuccess = () => resolve((req.result || []).sort((a, b) => (b.created || 0) - (a.created || 0)));
    req.onerror = () => reject(req.error);
  });
}

/**
 * 只取下载管理列表所需的轻量记录：小说正文不留在内存里，只带字节数。
 * 导出/阅读时再用 getChapter(key) 按章读取，避免整本书同时压在 JS 堆上。
 */
export async function listChapterMeta() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const out = [];
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) {
        out.sort((a, b) => (b.created || 0) - (a.created || 0));
        resolve(out);
        return;
      }
      const rec = cur.value;
      if (rec && rec.kind === 'novel') {
        const text = String(rec.text == null ? '' : rec.text);
        const meta = { ...rec, text: '', hasText: !!text };
        if (!(Number(meta.size) > 0)) {
          let size = 0;
          try { size = new TextEncoder().encode(text).length; } catch (e) { size = text.length; }
          meta.size = size;
        }
        out.push(meta);
      } else {
        out.push(rec);
      }
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getChapter(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/** 按漫画/书籍 key 取已下载章节的 key 列表（不读取正文与图片 Blob） */
export async function listKeysByManga(mangaKey) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const idx = db.transaction(STORE, 'readonly').objectStore(STORE).index('byManga');
    const req = idx.getAllKeys(mangaKey);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

/** 只统计这些 key 里已存在的记录数，不读取正文（用于整本导出的书头章数） */
export async function countExistingChapters(keys) {
  const list = Array.isArray(keys) ? keys.filter((k) => k !== undefined && k !== null) : [];
  if (!list.length) return 0;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const store = db.transaction(STORE, 'readonly').objectStore(STORE);
    let left = list.length;
    let count = 0;
    let done = false;
    for (const key of list) {
      const req = store.getKey(key);
      req.onsuccess = () => {
        if (done) return;
        if (req.result !== undefined) count++;
        left--;
        if (left === 0) { done = true; resolve(count); }
      };
      req.onerror = () => {
        if (done) return;
        done = true;
        reject(req.error);
      };
    }
  });
}

export async function deleteChapter(key) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).delete(key);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export async function deleteManga(pluginId, mangaId) {
  const chapters = await listChapters();
  const mk = mangaKey(pluginId, mangaId);
  const hits = chapters.filter((c) => c.mangaKey === mk);
  for (const c of hits) await deleteChapter(c.key);
  return hits.length;
}

export async function clearAllChapters() {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const t = db.transaction(STORE, 'readwrite');
    t.objectStore(STORE).clear();
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export async function countChapters() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).count();
    req.onsuccess = () => resolve(req.result || 0);
    req.onerror = () => reject(req.error);
  });
}

export async function storageEstimate() {
  if (navigator.storage && navigator.storage.estimate) {
    try {
      return await navigator.storage.estimate();
    } catch (e) {
      return null;
    }
  }
  return null;
}
