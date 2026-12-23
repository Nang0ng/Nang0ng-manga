// 南宫漫画 / 番剧播放器 + 流媒体测速
// Android 壳：m3u8 交给 hls.js（MSE），播放列表改写成同源流式代理地址
// iOS / 支持原生 HLS 的内核：直接交给 <video> 播放 m3u8
import * as HTTP from './http.js';
import { escapeHtml } from './core.js';

const esc = escapeHtml;
const HLS_SRC = 'js/vendor/hls.min.js';

/* ========================================================================== */
/*                               hls.js 动态加载                                */
/* ========================================================================== */

let hlsLoading = null;

function loadHls() {
  if (typeof window !== 'undefined' && window.Hls) return Promise.resolve(window.Hls);
  if (hlsLoading) return hlsLoading;
  hlsLoading = new Promise((resolve, reject) => {
    try {
      const s = document.createElement('script');
      s.src = HLS_SRC;
      s.onload = () => {
        if (window.Hls) resolve(window.Hls);
        else { hlsLoading = null; reject(new Error('hls.js 载入后不可用')); }
      };
      s.onerror = () => { hlsLoading = null; reject(new Error('hls.js 加载失败')); };
      document.head.appendChild(s);
    } catch (e) {
      hlsLoading = null;
      reject(e);
    }
  });
  return hlsLoading;
}

/* ========================================================================== */
/*                                m3u8 工具                                     */
/* ========================================================================== */

export function absUrl(uri, base) {
  try { return new URL(String(uri), base).href; } catch (e) { return String(uri); }
}

export function isMasterPlaylist(text) {
  return /^#EXT-X-STREAM-INF/mi.test(String(text || ''));
}

export function parseMaster(text, baseUrl) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!/^#EXT-X-STREAM-INF/i.test(line)) continue;
    const attr = line.slice(line.indexOf(':') + 1);
    const bw = Number((/BANDWIDTH=(\d+)/i.exec(attr) || [])[1] || 0);
    const res = (/RESOLUTION=(\d+x\d+)/i.exec(attr) || [])[1] || '';
    const name = (/NAME="([^"]+)"/i.exec(attr) || [])[1] || '';
    let j = i + 1;
    while (j < lines.length && (!lines[j].trim() || lines[j].trim().startsWith('#'))) j++;
    if (j < lines.length) {
      out.push({
        url: absUrl(lines[j].trim(), baseUrl),
        bandwidth: bw,
        resolution: res,
        name: name || res || (bw ? Math.round(bw / 1000) + 'k' : ''),
      });
    }
  }
  return out;
}

function streamAbs(uri, baseUrl, headers) {
  const abs = absUrl(uri, baseUrl);
  if (/^data:/i.test(abs)) return abs;
  return HTTP.streamUrl(abs, headers || {});
}

/** 媒体播放列表：把分片、key、init 分片的 URI 全部换成同源流式代理地址 */
export function rewriteMediaPlaylist(text, baseUrl, headers) {
  const out = [];
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (t[0] === '#') {
      out.push(t.replace(/URI="([^"]*)"/gi, (m, uri) => 'URI="' + streamAbs(uri, baseUrl, headers) + '"'));
    } else {
      out.push(streamAbs(t, baseUrl, headers));
    }
  }
  return out.join('\n');
}

/** 媒体播放列表里的分片地址（绝对） */
export function parseSegments(text, baseUrl) {
  const out = [];
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || t[0] === '#') continue;
    out.push(absUrl(t, baseUrl));
  }
  return out;
}

function nativeHls(video) {
  try {
    return typeof video.canPlayType === 'function' && !!video.canPlayType('application/vnd.apple.mpegurl');
  } catch (e) { return false; }
}

async function fetchPlaylistText(url, headers) {
  return HTTP.requestText(url, { headers: headers || {}, timeout: 20000 });
}

/* ========================================================================== */
/*                                  播放器                                     */
/* ========================================================================== */

export class AnimePlayer {
  constructor({ getRuntime, onClose, onProgress, onToast } = {}) {
    this.getRuntime = getRuntime || (() => { throw new Error('没有接入播放来源'); });
    this.onClose = onClose || (() => {});
    this.onProgress = onProgress || (() => {});
    this.onToast = onToast || (() => {});

    this.root = null;
    this.video = null;
    this.hls = null;
    this.blobUrl = null;
    this.book = null;
    this.chapters = [];
    this.index = 0;
    this.playInfo = null;
    this.lineIndex = 0;
    this.variants = [];
    this.variantIndex = 0;
    this.mediaUrl = '';
    this.mediaHeaders = {};
    this._lastSave = 0;
    this._ratio = 0;
    this.fullscreen = false;
    this._webFsActive = false;
    this._onFsChange = () => {
      if (!this.root || !this._webFsActive) return;
      if (!document.fullscreenElement && this.fullscreen) {
        this.setFullscreen(false);
      }
    };
    this._onClick = (e) => this.handleClick(e);
    this._onTime = () => this.saveProgress(false);
    this._onEnded = () => {
      this._ratio = 1;
      this.saveProgress(true);
      if (this.index < this.chapters.length - 1) this.loadEpisode(this.index + 1, true);
    };
  }

  get isOpen() { return !!this.root; }
  get isFullscreen() { return !!this.fullscreen; }

  open({ book, chapters, index = 0 }) {
    if (!book || !chapters || !chapters.length) return;
    this.close(true);
    this.book = book;
    this.chapters = chapters;
    this.index = Math.max(0, Math.min(chapters.length - 1, Number(index) || 0));
    this.playInfo = null;
    this.variants = [];
    this.variantIndex = 0;
    this.lineIndex = 0;
    this._ratio = 0;
    this.build();
    this.loadEpisode(this.index, true);
  }

  close(silent) {
    if (!this.root) return;
    this.saveProgress(true);
    if (this.fullscreen) this.setFullscreen(false);
    this.destroyMedia();
    try {
      this.root.removeEventListener('click', this._onClick);
      this.video.removeEventListener('timeupdate', this._onTime);
      this.video.removeEventListener('ended', this._onEnded);
      document.removeEventListener('fullscreenchange', this._onFsChange);
    } catch (e) { /* ignore */ }
    try { this.root.remove(); } catch (e) { /* ignore */ }
    this.root = null;
    this.video = null;
    document.body.classList.remove('reader-open');
    if (!silent) { try { this.onClose(); } catch (e) { /* ignore */ } }
  }

  /** 切换全屏：CSS 铺满 + 原生横屏锁定 + 浏览器 Fullscreen API（若可用） */
  async setFullscreen(on) {
    if (!this.root) return;
    on = !!on;
    if (this.fullscreen === on) return;
    this.fullscreen = on;
    this.root.classList.toggle('fs', on);
    const fsBtn = this.root.querySelector('#ap-fs-btn');
    if (fsBtn) fsBtn.textContent = on ? '退出全屏' : '横屏全屏';
    try {
      if (window.Native && typeof window.Native.setFullscreen === 'function') {
        window.Native.setFullscreen(on);
      }
    } catch (e) { /* ignore */ }
    if (on) {
      try {
        document.addEventListener('fullscreenchange', this._onFsChange);
        if (this.root.requestFullscreen && !document.fullscreenElement) {
          await this.root.requestFullscreen();
          this._webFsActive = true;
        }
      } catch (e) { /* WebView 无 Fullscreen API 时依赖 CSS + 原生横屏 */ }
      try {
        if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape');
      } catch (e) { /* ignore */ }
    } else {
      this._webFsActive = false;
      try { document.removeEventListener('fullscreenchange', this._onFsChange); } catch (e) { /* ignore */ }
      try {
        if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
      } catch (e) { /* ignore */ }
      try {
        if (document.fullscreenElement && document.exitFullscreen) await document.exitFullscreen();
      } catch (e) { /* ignore */ }
    }
  }

  build() {
    const root = document.createElement('div');
    root.className = 'anime-player';
    root.id = 'anime-player';
    root.innerHTML = '<div class="anime-top">'
      + '<button class="icon-btn" data-ap="close" aria-label="关闭">‹</button>'
      + '<div class="anime-head-main"><div class="anime-title ellipsis" id="ap-title"></div>'
      + '<div class="anime-sub ellipsis" id="ap-sub"></div></div>'
      + '<button class="icon-btn ap-fs-icon" data-ap="fs" aria-label="切换全屏" title="横屏全屏">⛶</button></div>'
      + '<div class="anime-stage"><video id="ap-video" controls playsinline webkit-playsinline preload="metadata"></video>'
      + '<div class="anime-msg" id="ap-msg"></div></div>'
      + '<div class="anime-ctrls">'
      + '<button class="btn small" data-ap="prev">上一集</button>'
      + '<button class="btn small" data-ap="eps">选集</button>'
      + '<button class="btn small" data-ap="lines">线路</button>'
      + '<button class="btn small" data-ap="quality">清晰度</button>'
      + '<button class="btn small" data-ap="next">下一集</button>'
      + '<button class="btn small" data-ap="fs" id="ap-fs-btn">横屏全屏</button>'
      + '</div>'
      + '<div class="anime-panel" id="ap-panel" hidden>'
      + '<div class="anime-panel-head"><b id="ap-panel-title"></b>'
      + '<button class="icon-btn" data-ap="panel-close">✕</button></div>'
      + '<div class="anime-panel-body" id="ap-panel-body"></div></div>';
    document.body.appendChild(root);
    this.root = root;
    this.video = root.querySelector('#ap-video');
    root.addEventListener('click', this._onClick);
    this.video.addEventListener('timeupdate', this._onTime);
    this.video.addEventListener('ended', this._onEnded);
    this.video.addEventListener('playing', () => { if (this._msgClearedByPlay) this.setMsg(''); });
    this.video.addEventListener('waiting', () => { if (this.video && !this.video.ended) this.setMsg('缓冲中…', true); });
    this.video.addEventListener('stalled', () => { if (this.video) this.setMsg('网络卡顿，正在缓冲…', true); });
    this.video.addEventListener('canplay', () => { this._msgClearedByPlay = true; });
    this.video.addEventListener('error', () => {
      const er = this.video && this.video.error;
      const names = { 1: '加载被中止', 2: '网络错误', 3: '解码失败', 4: '源格式不支持' };
      const code = er ? (er.message || ('错误码 ' + er.code + (names[er.code] ? '（' + names[er.code] + '）' : ''))) : '未知错误';
      this.setMsg('播放器报错：' + code + '，可换线路重试', false, true);
    });
    document.body.classList.add('reader-open');
  }

  handleClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-ap]') : null;
    if (!btn) return;
    const act = btn.getAttribute('data-ap');
    if (act === 'close') { this.close(); return; }
    if (act === 'prev') { this.step(-1); return; }
    if (act === 'next') { this.step(1); return; }
    if (act === 'fs') { this.setFullscreen(!this.fullscreen); return; }
    if (act === 'panel-close') { this.hidePanel(); return; }
    if (act === 'eps' || act === 'lines' || act === 'quality') { this.showPanel(act); return; }
    if (act === 'ep') { this.hidePanel(); this.loadEpisode(Number(btn.dataset.idx)); return; }
    if (act === 'line') { this.hidePanel(); this.selectLine(Number(btn.dataset.idx)); return; }
    if (act === 'q') { this.hidePanel(); this.selectVariant(Number(btn.dataset.idx)); return; }
  }

  setMsg(text, spinning, isErr) {
    if (!this.root) return;
    const el = this.root.querySelector('#ap-msg');
    if (!el) return;
    this._msgClearedByPlay = false;
    if (!text) { el.innerHTML = ''; el.style.display = 'none'; return; }
    el.style.display = '';
    el.className = 'anime-msg' + (isErr ? ' err' : '');
    el.innerHTML = (spinning ? '<span class="spin"></span> ' : '') + esc(text);
  }

  updateHeader() {
    if (!this.root) return;
    const b = this.book;
    const ch = this.chapters[this.index];
    const t = this.root.querySelector('#ap-title');
    const s = this.root.querySelector('#ap-sub');
    if (t) t.textContent = (b && b.title) || '';
    if (s) {
      s.textContent = (ch ? ch.title : '') + ' · 共 ' + this.chapters.length + ' 集'
        + (b && b.sourceName ? ' · ' + b.sourceName : '');
    }
  }

  step(delta) {
    const next = this.index + delta;
    if (next < 0) { this.onToast('已经是第一集'); return; }
    if (next >= this.chapters.length) { this.onToast('已经是最后一集'); return; }
    this.loadEpisode(next, true);
  }

  async loadEpisode(idx, autoPlay) {
    if (!this.chapters.length) return;
    idx = Math.max(0, Math.min(this.chapters.length - 1, Number(idx) || 0));
    this.saveProgress(true);
    this.index = idx;
    this._ratio = 0;
    this.playInfo = null;
    this.variants = [];
    this.variantIndex = 0;
    this.updateHeader();
    this.hidePanel();
    this.setMsg('正在解析播放地址…', true);
    const myIdx = idx;
    try {
      const rt = this.getRuntime(this.book.sourceId);
      const ch = this.chapters[idx];
      const play = await rt.play(ch.id, ch);
      if (!this.root || this.index !== myIdx) return;
      this.playInfo = play;
      this.lineIndex = 0;
      await this.startLine(0, autoPlay);
    } catch (e) {
      if (!this.root || this.index !== myIdx) return;
      this.setMsg('解析失败：' + ((e && e.message) || e), false, true);
    }
  }

  async startLine(lineIdx, autoPlay) {
    const info = this.playInfo;
    if (!info) return;
    const lines = (info.lines && info.lines.length) ? info.lines : [{ name: '默认线路', url: info.url, headers: info.headers }];
    const i = Math.max(0, Math.min(lines.length - 1, Number(lineIdx) || 0));
    const line = lines[i];
    this.lineIndex = i;
    this.variants = [];
    this.variantIndex = 0;
    this.destroyMedia();
    this.updateHeader();
    this.setMsg('正在连接线路：' + (line.name || ('线路 ' + (i + 1))) + '…', true);
    try {
      await this.playUrl(line.url, line.headers || info.headers || {}, autoPlay, info);
    } catch (e) {
      this.setMsg('线路失败：' + ((e && e.message) || e), false, true);
    }
  }

  selectLine(i) {
    this.startLine(i, true);
  }

  async playUrl(url, headers, autoPlay, info) {
    const video = this.video;
    if (!video) return;
    this.mediaHeaders = headers || {};
    const isHls = (info && info.type === 'hls') || /\.m3u8(\?|#|$)/i.test(url);
    if (!isHls) {
      this.setMsg('加载视频…', true);
      video.src = HTTP.streamUrl(url, headers);
      if (autoPlay) this.tryPlay();
      return;
    }
    // Android 壳 / 本地 hub 代理：HLS 一律走 hls.js(MSE) + 同源流式代理
    // WebView 的 canPlayType 会谎报支持 HLS，实际直连上游经常报 MEDIA_ERR_SRC_NOT_SUPPORTED(4)
    const preferMse = HTTP.NATIVE || HTTP.DEV_PROXY;
    if (!preferMse && nativeHls(video)) {
      this.setMsg('加载原生 HLS…', true);
      video.src = url;
      if (autoPlay) this.tryPlay();
      return;
    }
    const Hls = await loadHls();
    if (!Hls || !Hls.isSupported()) {
      this.setMsg('当前内核不支持 MSE，已尝试直连 HLS；播不了可换线路。', false, true);
      video.src = url;
      if (autoPlay) this.tryPlay();
      return;
    }
    const firstText = await fetchPlaylistText(url, headers);
    let mediaUrl = url;
    let mediaText = firstText;
    if (isMasterPlaylist(firstText)) {
      const vars = parseMaster(firstText, url).sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
      if (!vars.length) throw new Error('主播放列表里没有可用的清晰度');
      this.variants = vars;
      this.variantIndex = 0;
      mediaUrl = vars[0].url;
      mediaText = await fetchPlaylistText(mediaUrl, headers);
    }
    this.mediaUrl = mediaUrl;
    this.startHls(mediaText, mediaUrl, headers, autoPlay);
  }

  startHls(text, baseUrl, headers, autoPlay) {
    const Hls = window.Hls;
    if (!Hls) return;
    this.destroyHlsOnly();
    const rewritten = rewriteMediaPlaylist(text, baseUrl, headers);
    this.blobUrl = URL.createObjectURL(new Blob([rewritten], { type: 'application/vnd.apple.mpegurl' }));
    const hls = new Hls({ enableWorker: true, maxBufferLength: 30, backBufferLength: 30, lowLatencyMode: false });
    this.hls = hls;
    const self = this;
    hls.on(Hls.Events.ERROR, function (ev, data) {
      if (!data || !data.fatal) return;
      if (self.hls !== hls) return;
      const httpCode = data.response && data.response.code ? ' HTTP ' + data.response.code : '';
      self.setMsg('播放出错：' + (data.details || 'HLS error') + httpCode + '，可换线路重试', false, true);
    });
    hls.on(Hls.Events.MANIFEST_PARSED, function () { if (autoPlay) self.tryPlay(); });
    hls.loadSource(this.blobUrl);
    hls.attachMedia(this.video);
    this.setMsg('缓冲中…', true);
  }

  async selectVariant(i) {
    if (!this.variants.length) { this.onToast('这条线路只有一个清晰度'); return; }
    const idx = Math.max(0, Math.min(this.variants.length - 1, Number(i) || 0));
    const v = this.variants[idx];
    this.variantIndex = idx;
    this.setMsg('切换清晰度：' + (v.name || v.resolution || ('清晰度 ' + (idx + 1))) + '…', true);
    try {
      const text = await fetchPlaylistText(v.url, this.mediaHeaders || {});
      if (!this.root) return;
      this.mediaUrl = v.url;
      this.startHls(text, v.url, this.mediaHeaders || {}, true);
    } catch (e) {
      this.setMsg('清晰度切换失败：' + ((e && e.message) || e), false, true);
    }
  }

  tryPlay() {
    try {
      const p = this.video.play();
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* ignore */ }
  }

  destroyHlsOnly() {
    if (this.hls) {
      try { this.hls.destroy(); } catch (e) { /* ignore */ }
      this.hls = null;
    }
    if (this.blobUrl) {
      try { URL.revokeObjectURL(this.blobUrl); } catch (e) { /* ignore */ }
      this.blobUrl = null;
    }
  }

  destroyMedia() {
    this.destroyHlsOnly();
    if (this.video) {
      try { this.video.pause(); } catch (e) { /* ignore */ }
      try { this.video.removeAttribute('src'); this.video.load(); } catch (e) { /* ignore */ }
    }
  }

  saveProgress(force) {
    if (!this.book || !this.chapters.length || !this.video) return;
    const ch = this.chapters[this.index];
    if (!ch) return;
    const now = Date.now();
    if (!force && now - this._lastSave < 4000) return;
    this._lastSave = now;
    const d = Number(this.video.duration);
    const t = Number(this.video.currentTime);
    if (isFinite(d) && d > 0 && isFinite(t)) {
      this._ratio = Math.max(0, Math.min(1, t / d));
    }
    try {
      this.onProgress({
        manga: this.book,
        chapter: ch,
        chapterIndex: this.index,
        pageIndex: 0,
        total: 0,
        ratio: this._ratio || 0,
        chapterTotal: this.chapters.length,
      });
    } catch (e) { /* ignore */ }
  }

  showPanel(kind) {
    if (!this.root) return;
    const panel = this.root.querySelector('#ap-panel');
    const titleEl = this.root.querySelector('#ap-panel-title');
    const body = this.root.querySelector('#ap-panel-body');
    if (!panel || !titleEl || !body) return;
    let html = '';
    let title = '';
    if (kind === 'eps') {
      title = '选集（' + this.chapters.length + '）';
      html = this.chapters.map((c, i) => '<button class="ap-item' + (i === this.index ? ' on' : '') + '" data-ap="ep" data-idx="' + i + '">' + esc(c.title) + '</button>').join('');
    } else if (kind === 'lines') {
      const lines = (this.playInfo && this.playInfo.lines) || [];
      title = '线路（' + lines.length + '）';
      html = lines.length
        ? lines.map((l, i) => '<button class="ap-item' + (i === this.lineIndex ? ' on' : '') + '" data-ap="line" data-idx="' + i + '">' + esc(l.name || ('线路 ' + (i + 1))) + '</button>').join('')
        : '<div class="hint">这条线路没有备用线路</div>';
    } else if (kind === 'quality') {
      title = '清晰度';
      html = this.variants.length
        ? this.variants.map((v, i) => '<button class="ap-item' + (i === this.variantIndex ? ' on' : '') + '" data-ap="q" data-idx="' + i + '">' + esc(v.name || v.resolution || ('清晰度 ' + (i + 1))) + '</button>').join('')
        : '<div class="hint">这条线路只有一个清晰度</div>';
    } else {
      return;
    }
    titleEl.textContent = title;
    body.innerHTML = html;
    panel.hidden = false;
  }

  hidePanel() {
    if (!this.root) return;
    const p = this.root.querySelector('#ap-panel');
    if (p) p.hidden = true;
  }
}

/* ========================================================================== */
/*                                流媒体测速                                   */
/* ========================================================================== */

function nowMs() {
  if (typeof performance !== 'undefined' && performance.now) return performance.now();
  return Date.now();
}

function errText(e) { return String((e && e.message) || e || '未知错误'); }

export function rateSpeed(kbps) {
  if (!kbps || kbps <= 0) return '不可用';
  if (kbps >= 500) return '流畅';
  if (kbps >= 200) return '一般';
  if (kbps >= 60) return '卡顿';
  return '很慢';
}

/** 测一个动漫源：接口延迟 + 首片下载速度（流畅度） */
export async function probeAnimeSource(rt) {
  const out = { ok: false, latency: 0, speedKBps: 0, quality: '不可用', message: '', testedAt: Date.now(), sample: '' };
  const t0 = nowMs();
  let cats = [];
  try {
    cats = await rt.categories();
  } catch (e) {
    out.latency = Math.round(nowMs() - t0);
    out.message = '分类接口失败：' + errText(e);
    return out;
  }
  out.latency = Math.round(nowMs() - t0);
  try {
    let items = [];
    const catList = (cats || []).slice(0, 3);
    for (const c of catList) {
      items = await rt.category(c.id, 1);
      if (items && items.length) break;
    }
    if (!items || !items.length) items = await rt.hot(1);
    const item = (items || [])[0];
    if (!item) throw new Error('没有拿到番剧条目');
    out.sample = item.title;
    const chapters = await rt.chapters(item.id, item);
    if (!chapters || !chapters.length) throw new Error('没有剧集');
    const play = await rt.play(chapters[0].id, chapters[0]);
    let url = play.url;
    let headers = play.headers || {};
    const isHls = play.type === 'hls' || /\.m3u8(\?|#|$)/i.test(url);
    if (!isHls) {
      out.ok = true;
      out.quality = '可播放';
      out.message = 'mp4 直链（未测速）';
      return out;
    }
    let text = await HTTP.requestText(url, { headers, timeout: 20000 });
    if (isMasterPlaylist(text)) {
      const vars = parseMaster(text, url).sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
      if (!vars.length) throw new Error('主播放列表没有可用的清晰度');
      url = vars[0].url;
      text = await HTTP.requestText(url, { headers, timeout: 20000 });
    }
    const segs = parseSegments(text, url);
    if (!segs.length) throw new Error('播放列表里没有分片');
    const s0 = nowMs();
    const bytes = await HTTP.requestBytes(segs[0], { headers, timeout: 30000 });
    const dt = Math.max(0.001, (nowMs() - s0) / 1000);
    const kb = ((bytes && bytes.length) || 0) / 1024;
    out.speedKBps = Math.round(kb / dt);
    out.ok = true;
    out.quality = rateSpeed(out.speedKBps);
    out.message = '首片 ' + Math.round(kb) + ' KB / ' + dt.toFixed(2) + ' 秒';
  } catch (e) {
    out.ok = false;
    out.quality = '不可用';
    out.message = errText(e);
  }
  return out;
}
