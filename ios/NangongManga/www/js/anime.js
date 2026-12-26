// 南宫漫画 / 番剧播放器 + 流媒体测速
// Android 壳：m3u8 交给 hls.js（MSE），播放列表改写成同源流式代理地址
// iOS / 支持原生 HLS 的内核：直接交给 <video> 播放 m3u8
import * as HTTP from './http.js';
import { escapeHtml } from './core.js';

const esc = escapeHtml;
const HLS_SRC = 'js/vendor/hls.min.js';
const POS_KEY = 'ng.play.pos.v1';
const SPEED_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SEEK_STEP = 10;

/** 秒 → mm:ss / h:mm:ss */
export function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return (h > 0 ? h + ':' + p(m) : p(m)) + ':' + p(ss);
}

function speedLabel(rate) {
  const r = Math.round((Number(rate) || 1) * 100) / 100;
  return String(r) + 'x';
}

/* --------------------------- 播放位置记忆（每集） --------------------------- */

function loadPosMap() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(POS_KEY);
    const v = raw ? JSON.parse(raw) : {};
    return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
  } catch (e) { return {}; }
}

function savePosMap(map) {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys = Object.keys(map);
    if (keys.length > 300) {
      keys.sort((a, b) => ((map[a] && map[a].ts) || 0) - ((map[b] && map[b].ts) || 0));
      for (let i = 0; i < keys.length - 300; i++) delete map[keys[i]];
    }
    localStorage.setItem(POS_KEY, JSON.stringify(map));
  } catch (e) { /* ignore */ }
}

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
  constructor({ getRuntime, getOfflinePlay, onClose, onProgress, onToast, getSettings, saveSettings } = {}) {
    this.getRuntime = getRuntime || (() => { throw new Error('没有接入播放来源'); });
    this.getOfflinePlay = getOfflinePlay || null;
    this.onClose = onClose || (() => {});
    this.onProgress = onProgress || (() => {});
    this.onToast = onToast || (() => {});
    this.getSettings = getSettings || (() => ({}));
    this.saveSettings = saveSettings || (() => {});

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
    this.preferOffline = false;
    this._offline = false;
    this._lastSave = 0;
    this._ratio = 0;
    this.fullscreen = false;
    this._webFsActive = false;
    this._msgClearedByPlay = false;

    // 播放优化：续播位置 / 倍速 / 亮度 / 重试计数 / 手势状态
    this._pendingSeek = 0;
    this._resumeSeekFlag = false;
    this._rate = 1;
    this._brightness = 1;
    this._hlsRetry = 0;
    this._stage = null;
    this._g = null;
    this._pdrag = null;
    this._lastTap = null;
    this._tapTimer = null;
    this._longTimer = null;
    this._hideTimer = null;
    this._tipTimer = null;
    this._wakeLock = null;

    this._onFsChange = () => {
      if (!this.root || !this._webFsActive) return;
      if (!document.fullscreenElement && this.fullscreen) this.setFullscreen(false);
    };
    this._onClick = (e) => this.handleClick(e);
    this._onTime = () => { this.saveProgress(false); this._updateTimeUI(); };
    this._onEnded = () => {
      this._ratio = 1;
      this.saveProgress(true);
      this._clearPos();
      this._setKeepAwake(false);
      this._setPlayIcon(false);
      const canNext = this.index < this.chapters.length - 1;
      if (canNext && this._autoNextEnabled()) { this.loadEpisode(this.index + 1, true); return; }
      this.setMsg(canNext ? '本集播放完毕，可点「下一集」继续' : '已播放完全部剧集', false, false);
    };
    this._onLoadedMetadata = () => { this._applyPendingSeek(); this._updateTimeUI(); };
    this._onDurationChange = () => this._updateTimeUI();
    this._onProgress = () => this._updateTimeUI();
    this._onPlay = () => { this._setPlayIcon(true); this._setKeepAwake(true); this._showUI(); };
    this._onPause = () => { this._setPlayIcon(false); this._setKeepAwake(false); this._showUI(); };
    this._onRateChange = () => this._updateSpeedBtn();
    this._onPlaying = () => { if (this._msgClearedByPlay) this.setMsg(''); };
    this._onWaiting = () => { if (this.video && !this.video.ended) this.setMsg('缓冲中…', true); };
    this._onStalledEvent = () => { if (this.video) this.setMsg('网络卡顿，正在缓冲…', true); };
    this._onCanPlay = () => { this._msgClearedByPlay = true; };
    this._onVideoError = () => {
      const er = this.video && this.video.error;
      const names = { 1: '加载被中止', 2: '网络错误', 3: '解码失败', 4: '源格式不支持' };
      const code = er ? (er.message || ('错误码 ' + er.code + (names[er.code] ? '（' + names[er.code] + '）' : ''))) : '未知错误';
      this.setMsg('播放器报错：' + code + '，可换线路重试', false, true);
    };
    this._onStageDown = (e) => this._stageDown(e);
    this._onStageMove = (e) => this._stageMove(e);
    this._onStageUp = (e) => this._stageUp(e);
    this._onProgDown = (e) => this._progressDown(e);
    this._onProgMove = (e) => { if (this._pdrag) this._progressUpdate(e.clientX); };
    this._onProgUp = (e) => this._progressUp(e);
  }

  get isOpen() { return !!this.root; }
  get isFullscreen() { return !!this.fullscreen; }

  open({ book, chapters, index = 0, offline = false }) {
    if (!book || !chapters || !chapters.length) return;
    this.close(true);
    this.book = book;
    this.chapters = chapters;
    this.index = Math.max(0, Math.min(chapters.length - 1, Number(index) || 0));
    this.preferOffline = !!offline;
    this._offline = false;
    this._releasePlayInfo();
    this.variants = [];
    this.variantIndex = 0;
    this.lineIndex = 0;
    this._ratio = 0;
    this._pendingSeek = 0;
    this._resumeSeekFlag = false;
    this._brightness = 1;
    this.build();
    this.loadEpisode(this.index, true);
  }

  close(silent) {
    if (!this.root) return;
    this.saveProgress(true);
    if (this.fullscreen) this.setFullscreen(false);
    this._setKeepAwake(false);
    this._clearTimers();
    this._pdrag = null;
    this._g = null;
    this.destroyMedia();
    this._releasePlayInfo();
    this.preferOffline = false;
    this._offline = false;
    try {
      this.root.removeEventListener('click', this._onClick);
      const v = this.video;
      if (v) {
        v.removeEventListener('timeupdate', this._onTime);
        v.removeEventListener('ended', this._onEnded);
        v.removeEventListener('loadedmetadata', this._onLoadedMetadata);
        v.removeEventListener('durationchange', this._onDurationChange);
        v.removeEventListener('progress', this._onProgress);
        v.removeEventListener('play', this._onPlay);
        v.removeEventListener('pause', this._onPause);
        v.removeEventListener('ratechange', this._onRateChange);
        v.removeEventListener('playing', this._onPlaying);
        v.removeEventListener('waiting', this._onWaiting);
        v.removeEventListener('stalled', this._onStalledEvent);
        v.removeEventListener('canplay', this._onCanPlay);
        v.removeEventListener('error', this._onVideoError);
      }
      document.removeEventListener('fullscreenchange', this._onFsChange);
    } catch (e) { /* ignore */ }
    this._unbindStageEvents();
    try { this.root.remove(); } catch (e) { /* ignore */ }
    this.root = null;
    this.video = null;
    this._stage = null;
    document.body.classList.remove('reader-open');
    if (!silent) { try { this.onClose(); } catch (e) { /* ignore */ } }
  }

  _clearTimers() {
    clearTimeout(this._tapTimer); this._tapTimer = null;
    clearTimeout(this._longTimer); this._longTimer = null;
    clearTimeout(this._hideTimer); this._hideTimer = null;
    clearTimeout(this._tipTimer); this._tipTimer = null;
  }

  _bindStageEvents() {
    const stage = this.root && this.root.querySelector('#ap-stage');
    if (!stage) return;
    this._stage = stage;
    stage.addEventListener('pointerdown', this._onStageDown);
    window.addEventListener('pointermove', this._onStageMove);
    window.addEventListener('pointerup', this._onStageUp);
    window.addEventListener('pointercancel', this._onStageUp);
  }

  _unbindStageEvents() {
    try { if (this._stage) this._stage.removeEventListener('pointerdown', this._onStageDown); } catch (e) { /* ignore */ }
    try {
      window.removeEventListener('pointermove', this._onStageMove);
      window.removeEventListener('pointerup', this._onStageUp);
      window.removeEventListener('pointercancel', this._onStageUp);
    } catch (e) { /* ignore */ }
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
      this._showUI();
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
      + '<div class="anime-stage" id="ap-stage">'
      + '<video id="ap-video" playsinline webkit-playsinline preload="metadata"></video>'
      + '<div class="ap-tip" id="ap-tip"></div>'
      + '<div class="anime-msg" id="ap-msg"></div>'
      + '<div class="ap-overlay" id="ap-overlay"><div class="ap-bottom">'
      + '<div class="ap-progress" id="ap-progress"><div class="ap-progress-track">'
      + '<div class="ap-progress-buffer" id="ap-buffer"></div><div class="ap-progress-played" id="ap-played"></div>'
      + '</div><div class="ap-progress-thumb" id="ap-thumb"></div></div>'
      + '<div class="ap-ctrl-row">'
      + '<button class="ap-btn" data-ap="toggle" id="ap-toggle" aria-label="播放/暂停">▶</button>'
      + '<span class="ap-time" id="ap-time">00:00 / 00:00</span>'
      + '<span class="ap-spacer"></span>'
      + '<button class="ap-btn" data-ap="back10" aria-label="后退10秒">-10s</button>'
      + '<button class="ap-btn" data-ap="fwd10" aria-label="前进10秒">+10s</button>'
      + '<button class="ap-btn" data-ap="speed" id="ap-speed-btn" aria-label="播放倍速">1x</button>'
      + '<button class="ap-btn" data-ap="pip" id="ap-pip-btn" aria-label="画中画">画中画</button>'
      + '<button class="ap-btn" data-ap="fs" aria-label="全屏">⛶</button>'
      + '</div></div></div></div>'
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

    const v = this.video;
    v.addEventListener('timeupdate', this._onTime);
    v.addEventListener('ended', this._onEnded);
    v.addEventListener('loadedmetadata', this._onLoadedMetadata);
    v.addEventListener('durationchange', this._onDurationChange);
    v.addEventListener('progress', this._onProgress);
    v.addEventListener('play', this._onPlay);
    v.addEventListener('pause', this._onPause);
    v.addEventListener('ratechange', this._onRateChange);
    v.addEventListener('playing', this._onPlaying);
    v.addEventListener('waiting', this._onWaiting);
    v.addEventListener('stalled', this._onStalledEvent);
    v.addEventListener('canplay', this._onCanPlay);
    v.addEventListener('error', this._onVideoError);
    try { v.playbackRate = this._getRate(); } catch (e) { /* ignore */ }

    const pipBtn = root.querySelector('#ap-pip-btn');
    if (pipBtn && !(document.pictureInPictureEnabled && typeof v.requestPictureInPicture === 'function')) {
      pipBtn.hidden = true;
    }
    this._bindStageEvents();
    const prog = root.querySelector('#ap-progress');
    if (prog) {
      prog.addEventListener('pointerdown', this._onProgDown);
      prog.addEventListener('pointermove', this._onProgMove);
      prog.addEventListener('pointerup', this._onProgUp);
      prog.addEventListener('pointercancel', this._onProgUp);
    }
    this._updateSpeedBtn();
    this._updateTimeUI();
    document.body.classList.add('reader-open');
  }

  handleClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-ap]') : null;
    if (!btn) return;
    const act = btn.getAttribute('data-ap');
    if (act === 'close') { this.close(); return; }
    if (act === 'prev') { this._showUI(); this.step(-1); return; }
    if (act === 'next') { this._showUI(); this.step(1); return; }
    if (act === 'fs') { this.setFullscreen(!this.fullscreen); return; }
    if (act === 'panel-close') { this.hidePanel(); return; }
    if (act === 'eps' || act === 'lines' || act === 'quality' || act === 'speed') { this.showPanel(act); this._showUI(); return; }
    if (act === 'ep') { this.hidePanel(); this.loadEpisode(Number(btn.dataset.idx), true); return; }
    if (act === 'line') { this.hidePanel(); this.selectLine(Number(btn.dataset.idx)); return; }
    if (act === 'q') { this.hidePanel(); this.selectVariant(Number(btn.dataset.idx)); return; }
    if (act === 'sp') { this.hidePanel(); this.setSpeed(Number(btn.dataset.val)); return; }
    if (act === 'toggle') { this.togglePlay(); this._showUI(); return; }
    if (act === 'back10') { this.seekBy(-SEEK_STEP); return; }
    if (act === 'fwd10') { this.seekBy(SEEK_STEP); return; }
    if (act === 'pip') { this._togglePip(); return; }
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
        + (this._offline ? ' · 离线缓存' : '')
        + (b && b.sourceName ? ' · ' + b.sourceName : '');
    }
  }

  step(delta) {
    const next = this.index + delta;
    if (next < 0) { this.onToast('已经是第一集'); return; }
    if (next >= this.chapters.length) { this.onToast('已经是最后一集'); return; }
    this.loadEpisode(next, true);
  }

  /** 释放上一集离线播放创建的 blob URL */
  _releasePlayInfo() {
    if (this.playInfo && typeof this.playInfo.revoke === 'function') {
      try { this.playInfo.revoke(); } catch (e) { /* ignore */ }
    }
    this.playInfo = null;
  }

  async loadEpisode(idx, autoPlay) {
    if (!this.chapters.length) return;
    idx = Math.max(0, Math.min(this.chapters.length - 1, Number(idx) || 0));
    this.saveProgress(true);
    this.index = idx;
    this._ratio = 0;
    this._releasePlayInfo();
    this.variants = [];
    this.variantIndex = 0;
    this._pendingSeek = 0;
    this._resumeSeekFlag = false;
    this._offline = false;
    if (this._resumeEnabled()) {
      const saved = this._readPos();
      if (saved > 5) { this._pendingSeek = saved; this._resumeSeekFlag = true; }
    }
    this.updateHeader();
    this.hidePanel();
    this.setMsg('正在解析播放地址…', true);
    const myIdx = idx;
    try {
      const ch = this.chapters[idx];
      let play = null;
      if (this.preferOffline && typeof this.getOfflinePlay === 'function') {
        try { play = await this.getOfflinePlay(this.book, ch); } catch (e) { play = null; }
      }
      if (!play) {
        const rt = this.getRuntime(this.book.sourceId);
        play = await rt.play(ch.id, ch);
      }
      if (!this.root || this.index !== myIdx) {
        if (play && typeof play.revoke === 'function') { try { play.revoke(); } catch (e) { /* ignore */ } }
        return;
      }
      this.playInfo = play;
      this._offline = !!play.offline;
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
    // 切换线路保留当前播放进度
    this._pendingSeek = this._currentTime();
    this._resumeSeekFlag = false;
    this.startLine(i, true);
  }

  async playUrl(url, headers, autoPlay, info) {
    const video = this.video;
    if (!video) return;
    this.mediaHeaders = headers || {};
    // 离线缓存：本地清单里的分片 / 密钥 / 初始化分片全部是 blob URL，直接交给 hls.js
    if (info && info.offlineText) {
      this.setMsg('正在加载离线缓存…', true);
      const Hls = await loadHls();
      if (!this.root) return;
      if (!Hls || !Hls.isSupported()) {
        this.setMsg('当前内核不支持离线 HLS 播放', false, true);
        return;
      }
      this.startHls(info.offlineText, info.offlineBase || 'blob:offline/', headers, autoPlay, true);
      return;
    }
    if (info && info.offline && info.type === 'mp4') {
      this.setMsg('正在加载离线视频…', true);
      video.src = url;
      if (autoPlay) this.tryPlay();
      return;
    }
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

  startHls(text, baseUrl, headers, autoPlay, offline = false) {
    const Hls = window.Hls;
    if (!Hls) return;
    this.destroyHlsOnly();
    this._hlsRetry = 0;
    const rewritten = rewriteMediaPlaylist(text, baseUrl, headers);
    this.blobUrl = URL.createObjectURL(new Blob([rewritten], { type: 'application/vnd.apple.mpegurl' }));
    const hls = new Hls({
      enableWorker: !offline,
      maxBufferLength: 60,
      maxMaxBufferLength: 120,
      backBufferLength: 45,
      lowLatencyMode: false,
    });
    this.hls = hls;
    const self = this;
    hls.on(Hls.Events.ERROR, function (ev, data) {
      if (!data || !data.fatal) return;
      if (self.hls !== hls) return;
      const networkType = Hls.ErrorTypes && Hls.ErrorTypes.NETWORK_ERROR;
      const mediaType = Hls.ErrorTypes && Hls.ErrorTypes.MEDIA_ERROR;
      if (data.type === networkType && self._hlsRetry < 2) {
        self._hlsRetry++;
        self.setMsg('网络波动，正在重连（' + self._hlsRetry + '/2）…', true);
        try { hls.startLoad(); return; } catch (e) { /* fall through */ }
      }
      if (data.type === mediaType && self._hlsRetry < 2) {
        self._hlsRetry++;
        self.setMsg('解码异常，正在恢复（' + self._hlsRetry + '/2）…', true);
        try { hls.recoverMediaError(); return; } catch (e) { /* fall through */ }
      }
      const httpCode = data.response && data.response.code ? ' HTTP ' + data.response.code : '';
      self.setMsg('播放出错：' + (data.details || 'HLS error') + httpCode + '，可换线路重试', false, true);
    });
    hls.on(Hls.Events.FRAG_BUFFERED, function () { self._hlsRetry = 0; });
    hls.on(Hls.Events.MANIFEST_PARSED, function () {
      self._applyPendingSeek();
      if (autoPlay) self.tryPlay();
      self._updateTimeUI();
    });
    hls.loadSource(this.blobUrl);
    hls.attachMedia(this.video);
    this.setMsg('缓冲中…', true);
  }

  async selectVariant(i) {
    if (!this.variants.length) { this.onToast('这条线路只有一个清晰度'); return; }
    const idx = Math.max(0, Math.min(this.variants.length - 1, Number(i) || 0));
    const v = this.variants[idx];
    this.variantIndex = idx;
    // 切换清晰度保留当前播放进度
    this._pendingSeek = this._currentTime();
    this._resumeSeekFlag = false;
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

  /* ------------------------------ 续播位置 ------------------------------ */

  _autoNextEnabled() {
    try { const s = this.getSettings() || {}; return s.autoNext !== false; } catch (e) { return true; }
  }

  _resumeEnabled() {
    try { const s = this.getSettings() || {}; return s.resumePlay !== false; } catch (e) { return true; }
  }

  _posKey() {
    const b = this.book;
    const ch = this.chapters[this.index];
    if (!b || !ch) return '';
    return [b.sourceId || '', b.id || '', ch.id || ch.title || ''].join('|');
  }

  _readPos() {
    const key = this._posKey();
    if (!key) return 0;
    const rec = loadPosMap()[key];
    const t = rec && typeof rec === 'object' ? Number(rec.t) : Number(rec);
    return isFinite(t) && t > 0 ? t : 0;
  }

  _savePos(t) {
    const key = this._posKey();
    if (!key || !isFinite(t) || t < 3) return;
    const dur = this.video ? Number(this.video.duration) : NaN;
    if (isFinite(dur) && dur > 0 && t >= dur - 2) { this._clearPos(); return; }
    const map = loadPosMap();
    map[key] = { t: Math.round(t), ts: Date.now() };
    savePosMap(map);
  }

  _clearPos() {
    const key = this._posKey();
    if (!key) return;
    const map = loadPosMap();
    if (map[key] !== undefined) {
      delete map[key];
      savePosMap(map);
    }
  }

  _currentTime() {
    try {
      const t = this.video ? Number(this.video.currentTime) : 0;
      return isFinite(t) && t > 0 ? t : 0;
    } catch (e) { return 0; }
  }

  _applyPendingSeek() {
    const v = this.video;
    if (!v) return;
    const seek = Number(this._pendingSeek) || 0;
    if (seek <= 0.5) return;
    this._pendingSeek = 0;
    let d = 0;
    try { d = Number(v.duration); } catch (e) { d = 0; }
    if (isFinite(d) && d > 0 && seek >= d - 3) return; // 已接近结尾，不续播
    const target = isFinite(d) && d > 0 ? Math.min(seek, d - 1) : seek;
    try { v.currentTime = target; } catch (e) { return; }
    if (this._resumeSeekFlag) {
      this._resumeSeekFlag = false;
      this.onToast('已从 ' + fmtTime(target) + ' 继续播放');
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
    if (isFinite(t) && t > 0) this._savePos(t);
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

  /* ------------------------------ 播放控制 ------------------------------ */

  togglePlay() {
    const v = this.video;
    if (!v) return;
    if (v.paused || v.ended) this.tryPlay();
    else { try { v.pause(); } catch (e) { /* ignore */ } }
  }

  seekBy(delta) {
    const v = this.video;
    if (!v) return;
    const d = Number(v.duration);
    let t = (Number(v.currentTime) || 0) + Number(delta || 0);
    t = Math.max(0, t);
    if (isFinite(d) && d > 0) t = Math.min(d - 0.2, t);
    try { v.currentTime = t; } catch (e) { /* ignore */ }
    this._showTip((delta >= 0 ? '快进 +' : '快退 -') + Math.abs(delta) + ' 秒', 800);
    this._updateTimeUI();
    this._showUI();
  }

  _getRate() {
    let r = 0;
    try {
      const s = this.getSettings() || {};
      r = Number(s.playbackRate);
    } catch (e) { r = 0; }
    if (!isFinite(r) || r <= 0) r = Number(this._rate) || 1;
    return Math.max(0.25, Math.min(4, r));
  }

  setSpeed(rate) {
    let r = Number(rate);
    if (!isFinite(r) || r <= 0) r = 1;
    r = Math.max(0.25, Math.min(4, r));
    this._rate = r;
    try { this.saveSettings({ playbackRate: r }); } catch (e) { /* ignore */ }
    if (this.video) { try { this.video.playbackRate = r; } catch (e) { /* ignore */ } }
    this._updateSpeedBtn();
    this._showTip('倍速 ' + speedLabel(r), 800);
    this._showUI();
  }

  _updateSpeedBtn() {
    if (!this.root) return;
    const el = this.root.querySelector('#ap-speed-btn');
    if (el) el.textContent = speedLabel(this._getRate());
  }

  _setPlayIcon(playing) {
    if (!this.root) return;
    const btn = this.root.querySelector('#ap-toggle');
    if (btn) btn.textContent = playing ? '⏸' : '▶';
  }

  _setKeepAwake(on) {
    try {
      if (typeof window !== 'undefined' && window.Native && typeof window.Native.setKeepScreenOn === 'function') {
        window.Native.setKeepScreenOn(!!on);
      }
    } catch (e) { /* ignore */ }
    try {
      if (on) {
        if (!this._wakeLock && typeof navigator !== 'undefined' && navigator.wakeLock && navigator.wakeLock.request) {
          navigator.wakeLock.request('screen').then((lock) => {
            if (!this.root || !this.video || this.video.paused) {
              try { lock.release(); } catch (e) { /* ignore */ }
              return;
            }
            this._wakeLock = lock;
            try {
              lock.addEventListener('release', () => {
                if (this._wakeLock === lock) this._wakeLock = null;
              });
            } catch (e) { /* ignore */ }
          }).catch(() => {});
        }
      } else if (this._wakeLock) {
        try { this._wakeLock.release(); } catch (e) { /* ignore */ }
        this._wakeLock = null;
      }
    } catch (e) { /* ignore */ }
  }

  async _togglePip() {
    const v = this.video;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        this.onToast('已退出画中画');
        return;
      }
      if (document.pictureInPictureEnabled && typeof v.requestPictureInPicture === 'function') {
        await v.requestPictureInPicture();
        this.onToast('已进入画中画');
        return;
      }
    } catch (e) { /* fallthrough */ }
    this.onToast('当前环境不支持画中画');
  }

  /* ------------------------------ 界面更新 ------------------------------ */

  _updateTimeUI() {
    if (!this.root || !this.video) return;
    if (this._pdrag) return;
    const v = this.video;
    const cur = isFinite(v.currentTime) ? v.currentTime : 0;
    const dur = isFinite(v.duration) ? v.duration : 0;
    const pct = dur > 0 ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;
    const tm = this.root.querySelector('#ap-time');
    if (tm) tm.textContent = fmtTime(cur) + ' / ' + fmtTime(dur);
    const played = this.root.querySelector('#ap-played');
    if (played) played.style.width = pct + '%';
    const thumb = this.root.querySelector('#ap-thumb');
    if (thumb) thumb.style.left = pct + '%';
    const buf = this.root.querySelector('#ap-buffer');
    if (buf) {
      let end = 0;
      try {
        for (let i = 0; i < v.buffered.length; i++) {
          const s = v.buffered.start(i);
          const e = v.buffered.end(i);
          if (s <= cur + 0.6 && e > end) end = e;
        }
        if (!end && v.buffered.length) end = v.buffered.end(v.buffered.length - 1);
      } catch (e) { end = 0; }
      buf.style.width = dur > 0 ? Math.min(100, (end / dur) * 100) + '%' : '0%';
    }
  }

  _previewProgress(target, dur) {
    if (!this.root) return;
    const d = Number(dur) || 0;
    const pct = d > 0 ? Math.max(0, Math.min(100, (Number(target) / d) * 100)) : 0;
    const played = this.root.querySelector('#ap-played');
    if (played) played.style.width = pct + '%';
    const thumb = this.root.querySelector('#ap-thumb');
    if (thumb) thumb.style.left = pct + '%';
    const tm = this.root.querySelector('#ap-time');
    if (tm) tm.textContent = fmtTime(target) + ' / ' + fmtTime(d);
  }

  _showTip(text, ms = 900) {
    if (!this.root) return;
    const el = this.root.querySelector('#ap-tip');
    if (!el) return;
    el.textContent = String(text || '');
    el.classList.add('show');
    clearTimeout(this._tipTimer);
    this._tipTimer = null;
    if (ms > 0) {
      this._tipTimer = setTimeout(() => {
        this._tipTimer = null;
        if (!this.root) return;
        const t = this.root.querySelector('#ap-tip');
        if (t) t.classList.remove('show');
      }, ms);
    }
  }

  _showUI() {
    if (!this.root) return;
    this.root.classList.remove('ui-hidden');
    clearTimeout(this._hideTimer);
    this._hideTimer = null;
    if (this.video && !this.video.paused) {
      this._hideTimer = setTimeout(() => {
        this._hideTimer = null;
        if (!this.root || !this.video) return;
        if (this.video.paused || this._g || this._pdrag) return;
        this.root.classList.add('ui-hidden');
      }, 3500);
    }
  }

  _toggleUI() {
    if (!this.root) return;
    if (!this.video || this.video.paused) { this._showUI(); return; }
    if (this.root.classList.contains('ui-hidden')) this._showUI();
    else {
      clearTimeout(this._hideTimer);
      this._hideTimer = null;
      this.root.classList.add('ui-hidden');
    }
  }

  /* ------------------------------ 手势 ------------------------------ */

  _stageDown(e) {
    if (!this.video || !this._stage || this._g) return;
    const t = e.target;
    if (t && t.closest && (t.closest('[data-ap]') || t.closest('.ap-progress'))) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this._g = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      t0: Date.now(),
      mode: 'pending',
      startTime: Number(this.video.currentTime) || 0,
      startVol: typeof this.video.volume === 'number' ? this.video.volume : 1,
      startBright: this._brightness || 1,
      moved: false,
      previewTime: null,
    };
    clearTimeout(this._longTimer);
    this._longTimer = setTimeout(() => {
      const g = this._g;
      if (!g || g.mode !== 'pending' || !this.video) return;
      g.mode = 'long';
      g.rateBefore = this.video.playbackRate;
      try { this.video.playbackRate = 2; } catch (err) { /* ignore */ }
      this._showTip('长按快进 2x', 0);
    }, 500);
  }

  _stageMove(e) {
    const g = this._g;
    if (!g || !this.video || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0;
    const dy = e.clientY - g.y0;
    if (g.mode === 'pending' && Math.max(Math.abs(dx), Math.abs(dy)) > 14) {
      clearTimeout(this._longTimer);
      const rect = this._stage.getBoundingClientRect();
      if (Math.abs(dx) >= Math.abs(dy)) {
        g.mode = 'seek';
        g.rectW = Math.max(1, rect.width);
        const d = Number(this.video.duration);
        g.dur = isFinite(d) && d > 0 ? d : 0;
        g.span = g.dur ? Math.min(g.dur * 0.9, 180) : 120;
      } else {
        g.mode = (g.x0 < rect.left + rect.width / 2) ? 'bright' : 'vol';
        g.rectH = Math.max(1, rect.height);
      }
      g.moved = true;
      try { this._stage.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
    if (g.mode === 'seek') {
      const delta = (dx / g.rectW) * (g.span || 120);
      let target = g.startTime + delta;
      target = Math.max(0, target);
      if (g.dur > 0) target = Math.min(g.dur - 0.2, target);
      g.previewTime = target;
      this._showTip((delta >= 0 ? '快进 → ' : '← 快退 ') + fmtTime(target) + (g.dur > 0 ? ' / ' + fmtTime(g.dur) : ''), 0);
      this._previewProgress(target, g.dur);
    } else if (g.mode === 'bright') {
      const next = Math.max(0.3, Math.min(1.6, g.startBright - dy / g.rectH));
      g.bright = next;
      try { this.video.style.filter = 'brightness(' + next.toFixed(2) + ')'; } catch (err) { /* ignore */ }
      this._showTip('亮度 ' + Math.round(next * 100) + '%', 0);
    } else if (g.mode === 'vol') {
      const next = Math.max(0, Math.min(1, g.startVol - dy / g.rectH));
      g.vol = next;
      try { this.video.volume = next; } catch (err) { /* ignore */ }
      this._showTip('音量 ' + Math.round(next * 100) + '%', 0);
    }
  }

  _stageUp(e) {
    const g = this._g;
    if (!g || e.pointerId !== g.id) return;
    this._g = null;
    clearTimeout(this._longTimer);
    if (e.type === 'pointercancel') {
      try { if (this.video) this.video.playbackRate = this._getRate(); } catch (err) { /* ignore */ }
      this._showTip('', 1);
      return;
    }
    if (g.mode === 'seek') {
      if (typeof g.previewTime === 'number' && this.video) {
        try { this.video.currentTime = g.previewTime; } catch (err) { /* ignore */ }
        this._showTip('已跳转到 ' + fmtTime(g.previewTime), 900);
        this._updateTimeUI();
      }
      this._showUI();
      return;
    }
    if (g.mode === 'long') {
      try { if (this.video) this.video.playbackRate = g.rateBefore || this._getRate(); } catch (err) { /* ignore */ }
      this._showTip('快进结束', 600);
      return;
    }
    if (g.mode === 'bright') {
      if (typeof g.bright === 'number') this._brightness = g.bright;
      this._showTip('亮度 ' + Math.round((g.bright || this._brightness) * 100) + '%', 600);
      return;
    }
    if (g.mode === 'vol') {
      this._showTip('音量 ' + Math.round((g.vol === undefined ? g.startVol : g.vol) * 100) + '%', 600);
      return;
    }
    // pending：单击 / 双击
    const moved = Math.max(Math.abs(e.clientX - g.x0), Math.abs(e.clientY - g.y0)) > 12;
    if (moved) return;
    const now = Date.now();
    const rect = this._stage.getBoundingClientRect();
    const leftHalf = e.clientX < rect.left + rect.width / 2;
    const last = this._lastTap;
    if (last && now - last.t < 320 && Math.abs(e.clientX - last.x) < 140) {
      this._lastTap = null;
      clearTimeout(this._tapTimer);
      this._tapTimer = null;
      this.seekBy(leftHalf ? -SEEK_STEP : SEEK_STEP);
      return;
    }
    this._lastTap = { t: now, x: e.clientX };
    clearTimeout(this._tapTimer);
    this._tapTimer = setTimeout(() => {
      this._tapTimer = null;
      this._lastTap = null;
      if (!this.root) return;
      this._toggleUI();
    }, 280);
  }

  /* ------------------------------ 进度条拖动 ------------------------------ */

  _progressDown(e) {
    if (!this.video || !this.root || this._pdrag) return;
    const prog = this.root.querySelector('#ap-progress');
    if (!prog) return;
    const rect = prog.getBoundingClientRect();
    this._pdrag = { id: e.pointerId, rect, target: null };
    try { prog.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    this._progressUpdate(e.clientX);
    this._showUI();
    if (e.preventDefault) e.preventDefault();
    if (e.stopPropagation) e.stopPropagation();
  }

  _progressUpdate(clientX) {
    const d = this._pdrag;
    if (!d || !this.video || !this.root) return;
    const ratio = Math.max(0, Math.min(1, (clientX - d.rect.left) / Math.max(1, d.rect.width)));
    const dur = isFinite(this.video.duration) ? this.video.duration : 0;
    d.ratio = ratio;
    d.target = dur > 0 ? ratio * dur : 0;
    const pct = ratio * 100;
    const played = this.root.querySelector('#ap-played');
    if (played) played.style.width = pct + '%';
    const thumb = this.root.querySelector('#ap-thumb');
    if (thumb) thumb.style.left = pct + '%';
    const tm = this.root.querySelector('#ap-time');
    if (tm) tm.textContent = fmtTime(d.target) + ' / ' + fmtTime(dur);
  }

  _progressUp(e) {
    const d = this._pdrag;
    if (!d || (e && e.pointerId !== undefined && e.pointerId !== d.id)) return;
    this._pdrag = null;
    if (e && e.type === 'pointercancel') { this._updateTimeUI(); return; }
    if (this.video && typeof d.target === 'number' && isFinite(d.target)) {
      try { this.video.currentTime = d.target; } catch (err) { /* ignore */ }
    }
    this._updateTimeUI();
    this._showUI();
  }

  /* ------------------------------ 选集 / 线路 / 清晰度面板 ------------------------------ */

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
    } else if (kind === 'speed') {
      title = '播放倍速';
      const cur = this._getRate();
      html = SPEED_STEPS.map((r) => '<button class="ap-item' + (Math.abs(r - cur) < 0.001 ? ' on' : '') + '" data-ap="sp" data-val="' + r + '">' + esc(speedLabel(r)) + '</button>').join('');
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
