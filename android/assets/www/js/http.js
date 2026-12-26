// 南宫漫画 / 网络层
// App 内用同源代理 https://ngapp.local/__proxy?...（原生 HttpURLConnection 转发，绕开 CORS/防盗链/Referer）
// 浏览器开发模式：直连，或经 manga-hub 的 /proxy?url=

import { toBase64 } from './core.js';

function nativeOrigin() {
  try {
    if (typeof window !== 'undefined' && window.Native
      && typeof window.Native.origin === 'string' && window.Native.origin) {
      return window.Native.origin;
    }
  } catch (e) { /* ignore */ }
  return 'https://ngapp.local';
}

// Android 壳为 https://ngapp.local；iOS 壳为自定义 scheme（ngapp://localhost）
export const ORIGIN = nativeOrigin();

export const NATIVE = typeof window !== 'undefined'
  && !!window.Native
  && typeof window.Native.isNative === 'function'
  && window.Native.isNative();

export const DEV_PROXY = typeof location !== 'undefined'
  && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname)
  && location.port === '8899';

function buildProxyUrl(url, { headers, method = 'GET', body, timeout } = {}) {
  let u = ORIGIN + '/__proxy?u=' + encodeURIComponent(url);
  if (headers && Object.keys(headers).length) {
    u += '&h=' + encodeURIComponent(JSON.stringify(headers));
  }
  if (method && method.toUpperCase() !== 'GET') {
    u += '&m=' + encodeURIComponent(method.toUpperCase());
  }
  if (body !== undefined && body !== null) {
    const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body);
    u += '&b=' + encodeURIComponent(toBase64(bytes));
  }
  if (timeout) u += '&t=' + encodeURIComponent(String(Math.round(timeout)));
  return u;
}

/** 图片/资源地址 → 可直接放进 <img src> / fetch 的地址 */
export function proxyUrl(url, headers) {
  const u = String(url || '');
  if (!u) return '';
  if (u.startsWith('data:') || u.startsWith('blob:')) return u;
  if (!/^https?:/i.test(u)) return u;
  if (NATIVE) return buildProxyUrl(u, { headers });
  if (DEV_PROXY) return '/proxy?url=' + encodeURIComponent(u);
  return u;
}

/** 视频流地址（HLS 分片 / MP4）：原生壳走流式代理，边收边放，支持 Range */
export function streamUrl(url, headers) {
  const u = String(url || '');
  if (!u) return '';
  if (u.startsWith('data:') || u.startsWith('blob:')) return u;
  if (!/^https?:/i.test(u)) return u;
  if (NATIVE) {
    let s = ORIGIN + '/__stream?u=' + encodeURIComponent(u);
    if (headers && Object.keys(headers).length) {
      s += '&h=' + encodeURIComponent(JSON.stringify(headers));
    }
    return s;
  }
  if (DEV_PROXY) return '/stream?url=' + encodeURIComponent(u);
  return u;
}

function charsetOf(contentType) {
  const m = /charset\s*=\s*"?([\w-]+)"?/i.exec(String(contentType || ''));
  return m ? m[1].toLowerCase() : '';
}

function decodeBytes(buffer, contentType) {
  const cs = charsetOf(contentType);
  const tryDecode = (label) => {
    try { return new TextDecoder(label).decode(buffer); } catch (e) { return null; }
  };
  if (cs) {
    const fix = cs === 'gb2312' ? 'gbk' : cs;
    const text = tryDecode(fix);
    if (text !== null) return text;
  }
  const utf8 = tryDecode('utf-8');
  if (utf8 !== null && !utf8.includes('\ufffd')) return utf8;
  // 可能是 GBK 页面但没声明
  const gbk = tryDecode('gb18030');
  return gbk !== null ? gbk : (utf8 || '');
}

function makeAbortController() {
  try {
    if (typeof AbortController !== 'undefined') return new AbortController();
  } catch (e) { /* ignore */ }
  return null;
}

function withTimeout(promise, ms, ctl) {
  if (!ms) return promise;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { if (ctl) ctl.abort(); } catch (e) { /* ignore */ }
      reject(new Error('请求超时'));
    }, ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

async function rawFetch(url, opts = {}, signal) {
  const method = (opts.method || 'GET').toUpperCase();
  const init = { method, headers: opts.headers || {}, redirect: 'follow' };
  if (signal) init.signal = signal;
  if (opts.body !== undefined && method !== 'GET' && method !== 'HEAD') init.body = opts.body;

  if (NATIVE) {
    const proxyInit = { method: 'GET' };
    if (signal) proxyInit.signal = signal;
    return fetch(buildProxyUrl(url, { headers: opts.headers, method, body: opts.body, timeout: opts.timeout }), proxyInit);
  }
  if (DEV_PROXY) {
    const u = '/proxy?url=' + encodeURIComponent(url);
    return fetch(u, init);
  }
  try {
    return await fetch(url, init);
  } catch (e) {
    throw new Error('网络请求失败：' + (e && e.message ? e.message : e));
  }
}

export async function requestText(url, opts = {}) {
  const timeout = opts.timeout || 25000;
  const ctl = makeAbortController();
  const run = (async () => {
    const res = await rawFetch(url, opts, ctl ? ctl.signal : undefined);
    const buf = await res.arrayBuffer();
    if (!res.ok) {
      const txt = decodeBytes(buf, res.headers.get('content-type')).slice(0, 200);
      throw new Error(`HTTP ${res.status} ${txt ? '：' + txt : ''}`.trim());
    }
    return decodeBytes(buf, res.headers.get('content-type'));
  })();
  return withTimeout(run, timeout, ctl);
}

export async function requestBytes(url, opts = {}) {
  const timeout = opts.timeout || 40000;
  const ctl = makeAbortController();
  const run = (async () => {
    const res = await rawFetch(url, opts, ctl ? ctl.signal : undefined);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  })();
  return withTimeout(run, timeout, ctl);
}

export async function requestJSON(url, opts = {}) {
  const text = await requestText(url, opts);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error('返回不是合法 JSON：' + text.slice(0, 80));
  }
}

export async function fetchBlob(url, opts = {}) {
  const headers = opts.headers || {};
  if (NATIVE || DEV_PROXY) {
    const res = await fetch(proxyUrl(url, headers));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.blob();
  }
  const res = await fetch(url, { headers, redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.blob();
}

/** 探测远程文件大小（Content-Length，字节）；拿不到时返回 0。用于下载前显示预计所需空间 */
export async function probeSize(url, opts = {}) {
  const headers = opts.headers || {};
  if (!/^https?:/i.test(String(url || ''))) return 0;
  try {
    let res;
    if (NATIVE) {
      // 目前只有 Android 壳的 /__proxy 支持 HEAD；iOS 代理会按 GET 下载整段视频，这里直接跳过探测
      if (ORIGIN !== 'https://ngapp.local') return 0;
      res = await fetch(buildProxyUrl(url, { headers, method: 'HEAD', timeout: opts.timeout || 12000 }));
    } else if (DEV_PROXY) {
      // manga-hub 的 /proxy 只支持 GET/POST，取不到长度时由下载过程动态估算
      return 0;
    } else {
      res = await fetch(url, { method: 'HEAD', headers, redirect: 'follow' });
    }
    if (!res || !res.ok) return 0;
    const n = Number(res.headers.get('x-ng-length') || res.headers.get('content-length') || 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch (e) {
    return 0;
  }
}
