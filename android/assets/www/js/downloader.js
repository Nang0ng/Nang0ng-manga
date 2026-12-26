// 南宫漫画 / 下载器：抓图、CBZ 打包、并发队列、导出
import { zipStore, extFromContentType, sanitizeFilename, sleep, toBase64 } from './core.js';
import { fetchBlob } from './http.js';
import { decodeJmBlob } from './imgdecode.js';

export async function fetchChapterImages(runtime, chapter, onProgress, opts = {}) {
  const shouldCancel = typeof opts.shouldCancel === 'function' ? opts.shouldCancel : () => false;
  const pages = await runtime.pages(chapter.id, chapter);
  if (!pages.length) throw new Error('该章节没有可用图片');
  const images = [];
  let bytesDone = 0;
  if (onProgress) onProgress({ stage: 'page', index: 0, total: pages.length, bytes: 0, estimatedTotal: 0 });
  for (let i = 0; i < pages.length; i++) {
    if (shouldCancel()) { const e = new Error('已取消下载'); e.cancelled = true; throw e; }
    let lastErr = null;
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      if (shouldCancel()) { const e = new Error('已取消下载'); e.cancelled = true; throw e; }
      try {
        let blob = await fetchBlob(pages[i].url, { headers: pages[i].headers || {} });
        if (pages[i].decode) blob = await decodeJmBlob(blob, pages[i].decode.num || 0);
        const type = blob.type || 'image/jpeg';
        const ext = extFromContentType(type);
        images.push({ name: String(i + 1).padStart(3, '0') + '.' + ext, type, blob });
        bytesDone += blob.size || 0;
        ok = true;
      } catch (e) {
        lastErr = e;
        if (attempt < 2) await sleep(500 * (attempt + 1));
      }
    }
    if (!ok) throw new Error('第 ' + (i + 1) + ' 页下载失败：' + (lastErr && lastErr.message ? lastErr.message : lastErr));
    if (onProgress) {
      onProgress({
        stage: 'page',
        index: i + 1,
        total: pages.length,
        bytes: bytesDone,
        estimatedTotal: Math.round((bytesDone / (i + 1)) * pages.length),
      });
    }
  }
  return images;
}

export async function buildCbz(images, mtime) {
  const files = [];
  for (const img of images) {
    const buf = img.blob ? new Uint8Array(await img.blob.arrayBuffer()) : img.data;
    files.push({ name: sanitizeFilename(img.name || 'page.jpg', 'page.jpg'), data: buf });
  }
  if (!files.length) throw new Error('没有图片可打包');
  return zipStore(files, mtime);
}

/** 图片数组 → CBZ 字节 */
export async function cbzBytesFromRecord(record) {
  return buildCbz(record.images || []);
}

export function bytesToBase64(bytes) {
  return toBase64(bytes);
}

export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export class TaskQueue {
  constructor({ concurrency = 3 } = {}) {
    this.concurrency = Math.max(1, concurrency);
    this.pending = [];
    this.running = 0;
    this.listeners = new Set();
  }

  setConcurrency(n) {
    this.concurrency = Math.max(1, Number(n) || 1);
    this.pump();
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(state) {
    for (const fn of this.listeners) {
      try { fn(state); } catch (e) { /* ignore */ }
    }
  }

  get size() {
    return this.pending.length;
  }

  add(executor) {
    return new Promise((resolve, reject) => {
      this.pending.push({ executor, resolve, reject });
      this.pump();
    });
  }

  pump() {
    while (this.running < this.concurrency && this.pending.length) {
      const job = this.pending.shift();
      this.running++;
      this.emit({ pending: this.pending.length, running: this.running });
      Promise.resolve()
        .then(job.executor)
        .then((v) => job.resolve(v), (e) => job.reject(e))
        .finally(() => {
          this.running--;
          this.emit({ pending: this.pending.length, running: this.running });
          this.pump();
        });
    }
  }

  async drain() {
    while (this.running > 0 || this.pending.length > 0) await sleep(60);
  }
}
