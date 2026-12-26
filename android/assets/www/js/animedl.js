// 南宫漫画 / 动漫离线下载：HLS 解析、分片抓取、离线播放清单、合并导出
// 只依赖网络层与 anime.js 的纯解析函数，方便在浏览器外做单元测试。
import * as HTTP from './http.js';
import { absUrl, isMasterPlaylist, parseMaster } from './anime.js';
import { sleep } from './core.js';

const PLAYLIST_TIMEOUT = 30000;
const ASSET_TIMEOUT = 45000;
const ASSET_CONCURRENCY = 3;

/** 解析 HLS 属性列表：KEY=VALUE,KEY="VALUE, WITH COMMA" */
export function parseAttrList(raw) {
  const out = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/gi;
  let m;
  while ((m = re.exec(String(raw || '')))) {
    let v = String(m[2] || '').trim();
    if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') v = v.slice(1, -1);
    out[String(m[1]).toUpperCase()] = v;
  }
  return out;
}

/**
 * 解析 HLS 媒体播放列表。
 * 返回分片顺序、每段继承的 AES-128 密钥 / 初始化分片（fMP4）、媒体序号与总时长。
 * 不支持 BYTERANGE 与 SAMPLE-AES，遇到时明确报错，避免下载出损坏的离线文件。
 */
export function parseMediaPlaylist(text, baseUrl) {
  const lines = String(text || '').split(/\r?\n/);
  let currentKey = null;
  let currentMap = null;
  let mediaSequence = 0;
  let pendingDuration = 0;
  let pendingByteRange = false;
  let endList = false;
  let targetDuration = 0;
  const segments = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line[0] === '#') {
      if (/^#EXT-X-MEDIA-SEQUENCE:/i.test(line)) {
        const m = /^#EXT-X-MEDIA-SEQUENCE:\s*(\d+)/i.exec(line);
        if (m) mediaSequence = Number(m[1]) || 0;
      } else if (/^#EXT-X-TARGETDURATION:/i.test(line)) {
        const m = /^#EXT-X-TARGETDURATION:\s*([\d.]+)/i.exec(line);
        if (m) targetDuration = Number(m[1]) || 0;
      } else if (/^#EXT-X-KEY:/i.test(line)) {
        const attrs = parseAttrList(line.slice(line.indexOf(':') + 1));
        const method = String(attrs.METHOD || 'NONE').toUpperCase();
        if (method === 'NONE') {
          currentKey = null;
        } else if (method === 'AES-128') {
          if (!attrs.URI) throw new Error('HLS 加密缺少密钥地址（URI）');
          currentKey = { method: 'AES-128', uri: absUrl(attrs.URI, baseUrl), iv: attrs.IV || '' };
        } else {
          throw new Error('暂不支持该 HLS 加密方式：' + method);
        }
      } else if (/^#EXT-X-MAP:/i.test(line)) {
        const attrs = parseAttrList(line.slice(line.indexOf(':') + 1));
        if (attrs.BYTERANGE) throw new Error('暂不支持 BYTERANGE 初始化分片');
        if (!attrs.URI) throw new Error('EXT-X-MAP 缺少初始化分片地址');
        currentMap = { url: absUrl(attrs.URI, baseUrl) };
      } else if (/^#EXT-X-BYTERANGE:/i.test(line)) {
        pendingByteRange = true;
      } else if (/^#EXTINF:/i.test(line)) {
        const m = /^#EXTINF:\s*([\d.]+)/i.exec(line);
        pendingDuration = m ? Number(m[1]) || 0 : 0;
      } else if (/^#EXT-X-ENDLIST/i.test(line)) {
        endList = true;
      }
      continue;
    }
    if (pendingByteRange) throw new Error('暂不支持 BYTERANGE 分片');
    const url = absUrl(line, baseUrl);
    if (!/^https?:|^blob:|^data:/i.test(url)) throw new Error('分片地址无效：' + line.slice(0, 80));
    segments.push({
      url,
      duration: pendingDuration,
      sequence: mediaSequence + segments.length,
      key: currentKey ? { ...currentKey } : null,
      map: currentMap ? { ...currentMap } : null,
    });
    pendingDuration = 0;
  }

  return {
    segments,
    mediaSequence,
    targetDuration,
    endList,
    duration: segments.reduce((n, s) => n + (s.duration || 0), 0),
  };
}

/** 主播放列表选最高码率；兼容主列表里再套主列表（最多 3 层） */
export async function resolveHlsMedia(url, headers = {}) {
  let mediaUrl = url;
  let text = await HTTP.requestText(url, { headers, timeout: PLAYLIST_TIMEOUT });
  for (let depth = 0; depth < 3 && isMasterPlaylist(text); depth++) {
    const variants = parseMaster(text, mediaUrl).sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
    if (!variants.length) throw new Error('主播放列表里没有可用的清晰度');
    mediaUrl = variants[0].url;
    text = await HTTP.requestText(mediaUrl, { headers, timeout: PLAYLIST_TIMEOUT });
  }
  if (!/^#EXTM3U/i.test(String(text || '').trim())) throw new Error('播放地址返回的不是 m3u8 播放列表');
  const parsed = parseMediaPlaylist(text, mediaUrl);
  if (!parsed.segments.length) throw new Error('播放列表里没有可用分片');
  return { mediaUrl, text, parsed };
}

/** 收集播放列表需要下载的全部远程资源（密钥 / fMP4 初始化分片 / 媒体分片） */
export function collectAssetUrls(parsed) {
  const list = [];
  const seen = new Set();
  const add = (u) => {
    if (u && !seen.has(u)) { seen.add(u); list.push(u); }
  };
  for (const seg of parsed.segments) {
    if (seg.key && seg.key.uri) add(seg.key.uri);
    if (seg.map && seg.map.url) add(seg.map.url);
    add(seg.url);
  }
  return list;
}

async function mapLimit(items, limit, worker) {
  const list = Array.from(items || []);
  if (!list.length) return [];
  const results = new Array(list.length);
  let next = 0;
  let stopped = false;
  let firstError = null;
  async function run() {
    while (!stopped) {
      const i = next++;
      if (i >= list.length) return;
      try {
        results[i] = await worker(list[i], i);
      } catch (e) {
        if (!firstError) firstError = e;
        stopped = true;
        return;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), list.length) }, run));
  if (firstError) throw firstError;
  return results;
}

function cancelledError() {
  const e = new Error('已取消下载');
  e.cancelled = true;
  return e;
}

async function fetchAssetWithRetry(url, headers, shouldCancel) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (typeof shouldCancel === 'function' && shouldCancel()) throw cancelledError();
    try {
      const blob = await HTTP.fetchBlob(url, { headers });
      if (!blob || blob.size <= 0) throw new Error('内容为空');
      return blob;
    } catch (e) {
      if (e && e.cancelled) throw e;
      lastErr = e;
      if (attempt < 2) await sleep(350 * (attempt + 1));
    }
  }
  let name = url;
  try { name = decodeURIComponent(url.split('/').pop() || url).slice(0, 48); } catch (e) { /* ignore */ }
  throw new Error('资源下载失败（' + name + '）：' + ((lastErr && lastErr.message) || lastErr || '未知错误'));
}

function guessMimeFromUrl(url) {
  const u = String(url || '').split(/[?#]/)[0].toLowerCase();
  if (u.endsWith('.ts')) return 'video/mp2t';
  if (u.endsWith('.m4s') || u.endsWith('.mp4') || u.endsWith('.m4v')) return 'video/mp4';
  if (u.endsWith('.m4a') || u.endsWith('.aac')) return 'audio/mp4';
  if (u.endsWith('.key')) return 'application/octet-stream';
  return 'application/octet-stream';
}

function refineBlobType(blob, url) {
  const type = String(blob.type || '').toLowerCase();
  if (!type || type === 'application/octet-stream') {
    const guessed = guessMimeFromUrl(url);
    if (guessed !== 'application/octet-stream') {
      try { return blob.slice(0, blob.size, guessed); } catch (e) { return blob; }
    }
  }
  return blob;
}

function extForMime(mime, fallback = 'mp4') {
  const m = String(mime || '').toLowerCase();
  if (m.includes('webm')) return 'webm';
  if (m.includes('matroska')) return 'mkv';
  if (m.includes('quicktime')) return 'mov';
  if (m.includes('mp2t')) return 'ts';
  if (m.includes('mp4')) return 'mp4';
  return fallback;
}

/** 下载一条 HLS 流（自动选最高清晰度），全部资源落在内存 Blob 中，交给 IndexedDB 持久化 */
export async function downloadHlsSource(source, opts = {}) {
  const headers = source.headers || {};
  const progress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  const shouldCancel = typeof opts.shouldCancel === 'function' ? opts.shouldCancel : () => false;
  const { mediaUrl, text, parsed } = await resolveHlsMedia(source.url, headers);
  const urls = collectAssetUrls(parsed);
  const segmentUrls = new Set(parsed.segments.map((s) => s.url));
  const segmentTotal = parsed.segments.length;
  const blobs = {};
  let done = 0;
  let bytesDone = 0;
  let segmentDone = 0;
  let segmentBytes = 0;
  progress({ done: 0, total: urls.length, bytes: 0, estimatedTotal: 0, segmentDone: 0, segmentTotal, stage: 'segments' });
  await mapLimit(urls, Math.max(1, Math.min(6, Number(opts.concurrency) || ASSET_CONCURRENCY)), async (u) => {
    if (shouldCancel()) throw cancelledError();
    const blob = await fetchAssetWithRetry(u, headers, shouldCancel);
    if (shouldCancel()) throw cancelledError();
    const refined = refineBlobType(blob, u);
    blobs[u] = refined;
    done++;
    bytesDone += refined.size || 0;
    if (segmentUrls.has(u)) {
      segmentDone++;
      segmentBytes += refined.size || 0;
    }
    const extra = Math.max(0, bytesDone - segmentBytes);
    // 密钥 / 初始化分片很小，不能拿它们估算整集体积；至少完成一个媒体分片后再给出预计大小
    const estimatedTotal = segmentDone > 0
      ? Math.round((segmentBytes / segmentDone) * segmentTotal + extra)
      : 0;
    progress({
      done, total: urls.length, bytes: bytesDone, estimatedTotal,
      segmentDone, segmentTotal, stage: 'segments',
    });
  });
  let size = 0;
  for (const key of Object.keys(blobs)) size += blobs[key].size || 0;
  return {
    type: 'hls',
    rawText: text,
    baseUrl: mediaUrl,
    blobs,
    segmentCount: parsed.segments.length,
    assetCount: urls.length,
    duration: parsed.duration || 0,
    size,
  };
}

/** 下载一条 mp4 / webm 直链 */
export async function downloadDirectVideoSource(source, opts = {}) {
  const headers = source.headers || {};
  const progress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  const shouldCancel = typeof opts.shouldCancel === 'function' ? opts.shouldCancel : () => false;
  // 直链先 HEAD 探测大小；Android 壳代理与支持 CORS 的站点都能拿到，拿不到返回 0
  const declaredSize = await HTTP.probeSize(source.url, { headers }).catch(() => 0);
  progress({ done: 0, total: 1, bytes: 0, estimatedTotal: declaredSize || 0, stage: 'video' });
  if (shouldCancel()) throw cancelledError();
  const blob = await fetchAssetWithRetry(source.url, headers, shouldCancel);
  if (shouldCancel()) throw cancelledError();
  const type = String(blob.type || '').toLowerCase();
  if (type.includes('text/html') || type.includes('application/json') || type.includes('text/plain')) {
    throw new Error('播放地址返回的不是视频文件（' + type + '）');
  }
  const mime = type && type !== 'application/octet-stream'
    ? type
    : (/\.webm(\?|#|$)/i.test(source.url) ? 'video/webm' : 'video/mp4');
  const refined = blob.type === mime ? blob : blob.slice(0, blob.size, mime);
  progress({ done: 1, total: 1, bytes: refined.size || 0, estimatedTotal: refined.size || 0, stage: 'video' });
  return {
    type: 'mp4',
    blob: refined,
    mime,
    size: refined.size || 0,
    segmentCount: 1,
    assetCount: 1,
    duration: 0,
    declaredSize,
  };
}

/** 根据一条线路地址下载整集（HLS 或直链） */
export async function downloadAnimeSource(source, opts = {}) {
  const url = String(source && source.url || '');
  if (!/^https?:\/\//i.test(url)) throw new Error('播放地址无效');
  const hint = String(source.typeHint || '').toLowerCase();
  const isHls = hint === 'hls' || /\.m3u8(\?|#|$)/i.test(url);
  if (isHls) return downloadHlsSource({ ...source, url }, opts);
  return downloadDirectVideoSource({ ...source, url }, opts);
}

/**
 * 从播放信息中依次尝试各条线路；一条失败自动切下一条，全部失败抛出最后一条的错误。
 * 返回的 data 可直接作为 chapter 记录的 anime 字段写入 IndexedDB。
 */
export async function downloadAnimeEpisode(rt, chapter, opts = {}) {
  const play = await rt.play(chapter.id, chapter);
  const baseHeaders = play.headers && typeof play.headers === 'object' ? play.headers : {};
  const lines = (play.lines && play.lines.length)
    ? play.lines
    : [{ name: '默认线路', url: play.url, headers: baseHeaders }];
  let lastErr = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] || {};
    const headers = { ...baseHeaders, ...(line.headers && typeof line.headers === 'object' ? line.headers : {}) };
    const hint = /\.m3u8(\?|#|$)/i.test(line.url)
      ? 'hls'
      : (/\.(?:mp4|m4v|webm|mkv|mov)(\?|#|$)/i.test(line.url) ? 'mp4' : play.type);
    try {
      return await downloadAnimeSource({ url: line.url, headers, typeHint: hint }, opts);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('没有可用的播放线路');
}

/** 生成可以交给 hls.js / <video> 的离线播放信息；用完调用 revoke() 释放 blob URL */
export function buildOfflineAnimePlay(record) {
  const a = record && record.anime;
  if (!a) throw new Error('离线视频数据缺失');
  const urlList = [];
  const makeUrl = (blob) => {
    const u = URL.createObjectURL(blob);
    urlList.push(u);
    return u;
  };
  const revoke = () => {
    while (urlList.length) {
      try { URL.revokeObjectURL(urlList.pop()); } catch (e) { /* ignore */ }
    }
  };
  try {
    if (a.type === 'mp4') {
      if (!a.blob) throw new Error('离线视频文件缺失');
      return {
        url: makeUrl(a.blob),
        type: 'mp4',
        headers: {},
        offline: true,
        lines: [],
        revoke,
      };
    }
    if (a.type !== 'hls') throw new Error('未知的离线视频类型：' + a.type);
    const urlMap = new Map();
    for (const orig of Object.keys(a.blobs || {})) {
      urlMap.set(orig, makeUrl(a.blobs[orig]));
    }
    const out = [];
    let segmentCount = 0;
    for (const raw of String(a.rawText || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line[0] === '#') {
        const replaced = line.replace(/URI="([^"]*)"/gi, (m, uri) => {
          const absolute = absUrl(uri, a.baseUrl);
          const local = urlMap.get(absolute);
          if (!local) throw new Error('离线缓存缺少播放资源：' + uri.slice(0, 64));
          return 'URI="' + local + '"';
        });
        out.push(replaced);
      } else {
        const absolute = absUrl(line, a.baseUrl);
        const local = urlMap.get(absolute);
        if (!local) throw new Error('离线缓存缺少视频分片：' + line.slice(0, 64));
        out.push(local);
        segmentCount++;
      }
    }
    if (!segmentCount) throw new Error('离线播放列表为空');
    return {
      url: 'offline://hls',
      type: 'hls',
      headers: {},
      offline: true,
      offlineText: out.join('\n'),
      offlineBase: 'blob:offline/',
      lines: [],
      revoke,
    };
  } catch (e) {
    revoke();
    throw e;
  }
}

/** 把 HLS 记录里的加密分片用 AES-128-CBC 解密（导出合并文件时使用） */
async function decryptAes128Segment(bytes, keyBlob, ivHex, sequence) {
  if (!keyBlob) throw new Error('离线缓存缺少解密密钥');
  const subtle = typeof crypto !== 'undefined' && crypto.subtle ? crypto.subtle : null;
  if (!subtle) throw new Error('当前环境不支持 AES-128 解密导出');
  const keyBytes = new Uint8Array(await keyBlob.arrayBuffer());
  const key = await subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['decrypt']);
  let iv;
  const hex = String(ivHex || '').replace(/^0x/i, '');
  if (hex) {
    const padded = hex.padStart(32, '0').slice(-32);
    iv = new Uint8Array(16);
    for (let i = 0; i < 16; i++) iv[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16) || 0;
  } else {
    iv = new Uint8Array(16);
    let n = Number(sequence) || 0;
    for (let i = 15; i >= 0; i--) {
      iv[i] = n % 256;
      n = Math.floor(n / 256);
    }
  }
  const plain = await subtle.decrypt({ name: 'AES-CBC', iv }, key, bytes);
  return new Uint8Array(plain);
}

/**
 * 导出离线动漫记录：
 *  - HLS → 依次拼接分片为 .ts（fMP4 流为 .mp4；AES-128 自动解密）
 *  - 直链 → .mp4 / .webm 等原始字节
 */
export async function exportAnimeRecord(record) {
  const a = record && record.anime;
  if (!a) throw new Error('离线视频数据缺失');
  if (a.type === 'mp4') {
    if (!a.blob) throw new Error('离线视频文件缺失');
    const bytes = new Uint8Array(await a.blob.arrayBuffer());
    const ext = extForMime(a.mime, 'mp4');
    return { bytes, ext, mime: a.mime || 'video/mp4' };
  }
  if (a.type !== 'hls') throw new Error('未知的离线视频类型：' + a.type);
  const parsed = parseMediaPlaylist(a.rawText, a.baseUrl);
  if (!parsed.segments.length) throw new Error('离线播放列表为空');
  const chunks = [];
  let total = 0;
  let lastMapUrl = '';
  let hasMap = false;
  const push = (u8) => {
    if (u8 && u8.length) { chunks.push(u8); total += u8.length; }
  };
  for (const seg of parsed.segments) {
    if (seg.map && seg.map.url) {
      hasMap = true;
      if (seg.map.url !== lastMapUrl) {
        const initBlob = a.blobs && a.blobs[seg.map.url];
        if (!initBlob) throw new Error('离线缓存缺少初始化分片');
        push(new Uint8Array(await initBlob.arrayBuffer()));
        lastMapUrl = seg.map.url;
      }
    }
    const blob = a.blobs && a.blobs[seg.url];
    if (!blob) throw new Error('离线缓存缺少视频分片');
    let bytes = new Uint8Array(await blob.arrayBuffer());
    if (seg.key && seg.key.method === 'AES-128') {
      bytes = await decryptAes128Segment(bytes, a.blobs[seg.key.uri], seg.key.iv, seg.sequence);
    }
    push(bytes);
  }
  if (!total) throw new Error('没有可导出的视频内容');
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return hasMap
    ? { bytes: out, ext: 'mp4', mime: 'video/mp4' }
    : { bytes: out, ext: 'ts', mime: 'video/mp2t' };
}
