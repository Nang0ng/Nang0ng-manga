// 南宫漫画 / 阅读器：漫画（滚屏 / 单页横滑）+ 小说（滚动正文）
import { escapeHtml } from './core.js';
import { decodeJmBlob } from './imgdecode.js';

/* ========================================================================== */
/*                               漫画阅读器                                     */
/* ========================================================================== */

/** 目录抽屉里的章节按钮（漫画「话」/ 小说「章」共用） */
function tocItemsHtml(chapters, unit, currentIndex) {
  return (chapters || []).map((c, i) => {
    const title = (c && (c.title || c.name)) || ('第 ' + (i + 1) + ' ' + unit);
    return '<button class="toc-item' + (i === currentIndex ? ' on' : '') + '" data-r="toc-item" data-idx="' + i + '">'
      + escapeHtml(String(title)) + '</button>';
  }).join('');
}

/** 把当前章滚到目录抽屉的可视中间；列表是独立滚动容器，不动外层页面 */
function scrollTocToActive(listEl) {
  if (!listEl) return;
  const cur = listEl.querySelector('.toc-item.on');
  if (!cur) return;
  listEl.scrollTop = Math.max(0, cur.offsetTop - (listEl.clientHeight - cur.offsetHeight) / 2);
}

export class MangaReader {
  constructor(opts) {
    this.loadChapter = opts.loadChapter;
    this.prefetchChapter = opts.prefetchChapter || null;
    this.getSettings = opts.getSettings || (() => ({}));
    this.saveSettings = opts.saveSettings || (() => {});
    this.onClose = opts.onClose || (() => {});
    this.onProgress = opts.onProgress || (() => {});
    this.onDownload = opts.onDownload || null;
    this.onMark = opts.onMark || null;
    this.isMarked = opts.isMarked || (() => false);
    this.onToast = opts.onToast || (() => {});
    this.onStateChange = opts.onStateChange || (() => {});

    this.isOpen = false;
    this.layer = null;
    this.manga = null;
    this.chapters = [];
    this.index = 0;
    this.pageIndex = 0;
    this.pages = [];
    this.offline = false;
    this.total = 0;
    this.hudVisible = true;
    this._hudTimer = null;
    this._loadingToken = 0;
    this._scrollTimer = null;
    this._decodedUrls = new Set();
    this._decodeIO = null;
  }

  get mode() {
    return this.getSettings().readerMode === 'single' ? 'single' : 'scroll';
  }

  get brightness() {
    const b = Number(this.getSettings().brightness);
    return Number.isFinite(b) && b > 0 ? b : 1;
  }

  open({ manga, chapters, startIndex = 0, startPage = 0 }) {
    if (this.isOpen) this.close(true);
    this.manga = manga;
    this.chapters = chapters || [];
    this.index = Math.max(0, Math.min(startIndex, Math.max(0, this.chapters.length - 1)));
    this.pageIndex = startPage || 0;
    this.build();
    document.body.appendChild(this.layer);
    document.documentElement.classList.add('reader-open');
    this.isOpen = true;
    this.goChapter(this.index, { page: startPage });
    this.onStateChange();
  }

  close(silent = false) {
    if (!this.isOpen) return;
    this.isOpen = false;
    clearTimeout(this._hudTimer);
    clearTimeout(this._scrollTimer);
    if (this._onKey) window.removeEventListener('keydown', this._onKey);
    if (this.layer) {
      this.layer.remove();
      this.layer = null;
    }
    this.revokeDecoded();
    document.documentElement.classList.remove('reader-open');
    this.onStateChange();
    if (!silent) this.onClose();
  }

  build() {
    const layer = document.createElement('div');
    layer.id = 'reader-layer';
    layer.className = 'reader mode-' + this.mode;
    layer.style.setProperty('--reader-brightness', String(this.brightness));
    layer.innerHTML = `
      <div class="reader-pages" data-role="pages"></div>
      <div class="reader-loading" data-role="loading"><span class="spin"></span> 加载中…</div>
      <div class="reader-hud" data-role="hud">
        <div class="r-top">
          <button class="r-btn" data-r="close" aria-label="返回">‹</button>
          <div class="r-title grow ellipsis" data-role="title"></div>
          <button class="r-btn" data-r="toc" data-role="toc">目录</button>
          <button class="r-btn" data-r="mark" data-role="mark">书签</button>
          <button class="r-btn" data-r="mode" data-role="mode"></button>
        </div>
        <div class="r-bottom">
          <button class="r-btn" data-r="prev-ch">上一话</button>
          <div class="r-pagecount" data-role="pageno">0 / 0</div>
          <button class="r-btn" data-r="next-ch">下一话</button>
          <button class="r-btn" data-r="download">下载</button>
        </div>
        <div class="r-bright">
          <span>亮度</span>
          <input type="range" min="40" max="140" value="${Math.round(this.brightness * 100)}" data-r="bright">
        </div>
      </div>
      <div class="reader-toc" data-role="toc-panel" hidden>
        <div class="toc-mask" data-r="toc-close"></div>
        <div class="toc-sheet" role="dialog" aria-label="目录">
          <div class="toc-head">
            <span class="toc-title">目录</span>
            <span class="toc-count" data-role="toc-count"></span>
            <button class="r-btn" data-r="toc-close">关闭</button>
          </div>
          <div class="toc-list" data-role="toc-list"></div>
        </div>
      </div>
    `;
    this.layer = layer;
    this.pagesEl = layer.querySelector('[data-role="pages"]');
    this.loadingEl = layer.querySelector('[data-role="loading"]');
    this.titleEl = layer.querySelector('[data-role="title"]');
    this.pageNoEl = layer.querySelector('[data-role="pageno"]');
    this.hudEl = layer.querySelector('[data-role="hud"]');
    this.markEl = layer.querySelector('[data-role="mark"]');
    this.tocEl = layer.querySelector('[data-role="toc-panel"]');
    this.tocListEl = layer.querySelector('[data-role="toc-list"]');
    this.tocCountEl = layer.querySelector('[data-role="toc-count"]');

    this.bindEvents();
    this.refreshChrome();
  }

  bindEvents() {
    const L = this.layer;

    L.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-r]');
      if (!btn) return;
      const act = btn.getAttribute('data-r');
      if (act === 'close') this.close();
      else if (act === 'toc') this.toggleToc();
      else if (act === 'toc-close') this.closeToc();
      else if (act === 'toc-item') {
        const idx = Number(btn.getAttribute('data-idx'));
        this.closeToc();
        if (Number.isFinite(idx) && idx >= 0 && idx < this.chapters.length && idx !== this.index) this.goChapter(idx);
      }
      else if (act === 'mode') this.toggleMode();
      else if (act === 'prev-ch') this.goChapter(this.index - 1);
      else if (act === 'next-ch') this.goChapter(this.index + 1);
      else if (act === 'download') {
        const ch = this.chapters[this.index];
        if (ch && this.onDownload) this.onDownload(this.manga, ch);
      } else if (act === 'mark') {
        const ch = this.chapters[this.index];
        if (ch && this.onMark) this.onMark(this.manga, ch, this.index, this.pageIndex, this.total);
        this.refreshChrome();
      } else if (act === 'retry') {
        const wrap = btn.closest('.r-page');
        if (wrap) this.reloadPage(wrap, Number(wrap.dataset.page));
      }
    });

    L.addEventListener('input', (e) => {
      const el = e.target;
      if (el && el.getAttribute && el.getAttribute('data-r') === 'bright') {
        const b = Number(el.value) / 100;
        this.saveSettings({ brightness: b });
        L.style.setProperty('--reader-brightness', String(b));
      }
    });

    let down = null;
    this.pagesEl.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, t: Date.now() };
    });
    this.pagesEl.addEventListener('pointerup', (e) => {
      if (!down) return;
      const dx = e.clientX - down.x;
      const dy = e.clientY - down.y;
      const quick = Date.now() - down.t < 500;
      down = null;
      if (e.target.closest && e.target.closest('[data-r]')) return;
      if (Math.abs(dx) > 30 || Math.abs(dy) > 30 || !quick) return;
      const w = this.pagesEl.clientWidth;
      const x = e.clientX;
      if (this.mode === 'single') {
        if (x < w / 3) this.turn(-1);
        else if (x > (w * 2) / 3) this.turn(1);
        else this.toggleHud();
      } else {
        this.toggleHud();
      }
    });

    this.pagesEl.addEventListener('scroll', () => {
      clearTimeout(this._scrollTimer);
      this._scrollTimer = setTimeout(() => this.syncPageFromScroll(), 80);
    }, { passive: true });

    this._onKey = (e) => {
      if (!this.isOpen) return;
      if (e.key === 'Escape') { if (this.isTocOpen()) this.closeToc(); else this.close(); return; }
      if (this.isTocOpen()) return;
      if (e.key === 'AudioVolumeUp') { e.preventDefault(); this.volumeNav('up'); }
      else if (e.key === 'AudioVolumeDown') { e.preventDefault(); this.volumeNav('down'); }
      else if (e.key === 'ArrowRight' || e.key === 'PageDown') this.turn(1);
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') this.turn(-1);
    };
    window.addEventListener('keydown', this._onKey);
  }

  isTocOpen() {
    return !!(this.tocEl && !this.tocEl.hidden);
  }

  openToc() {
    if (!this.tocEl) return;
    this.renderToc();
    this.tocEl.hidden = false;
    requestAnimationFrame(() => scrollTocToActive(this.tocListEl));
  }

  closeToc() {
    if (this.tocEl) this.tocEl.hidden = true;
  }

  toggleToc() {
    if (!this.tocEl) return;
    if (this.isTocOpen()) this.closeToc(); else this.openToc();
  }

  /** 打开目录时按当前章节重建列表（章节数/顺序以打开时的 this.chapters 为准） */
  renderToc() {
    if (!this.tocListEl) return;
    if (this.tocCountEl) this.tocCountEl.textContent = '共 ' + this.chapters.length + ' 话';
    this.tocListEl.innerHTML = tocItemsHtml(this.chapters, '话', this.index);
  }

  /** 当前章变化时只切高亮，不重建列表 */
  syncTocActive() {
    if (!this.tocListEl || this.tocListEl.children.length !== this.chapters.length) return;
    Array.prototype.forEach.call(this.tocListEl.children, (el, i) => {
      el.classList.toggle('on', i === this.index);
    });
  }

  async goChapter(i, { page } = {}) {
    if (i < 0 || i >= this.chapters.length) {
      this.onToast(i < 0 ? '已经是第一话' : '已经是最后一话');
      return;
    }
    const token = ++this._loadingToken;
    this.index = i;
    this.pageIndex = page || 0;
    this.pages = [];
    this.total = 0;
    this.renderPages([]);
    this.loadingEl.style.display = 'flex';
    this.loadingEl.innerHTML = '<span class="spin"></span> 加载中…';
    this.refreshChrome();

    try {
      const chapter = this.chapters[i];
      const res = await this.loadChapter(this.manga, chapter);
      if (token !== this._loadingToken) return;
      this.pages = (res && res.pages) || [];
      this.offline = !!(res && res.offline);
      this.total = this.pages.length;
      if (!this.pages.length) throw new Error('这个章节没有可显示的页面');
      this.renderPages(this.pages);
      this.loadingEl.style.display = 'none';
      this.pageIndex = Math.max(0, Math.min(this.pageIndex, this.total - 1));
      this.refreshChrome();
      requestAnimationFrame(() => this.scrollToPage(this.pageIndex, false));
      this.reportProgress();
      // 预取下一话的图集（内容缓存 + 首图预热），点「下一话」秒开
      if (this.prefetchChapter) {
        const next = this.chapters[i + 1];
        if (next) {
          try { this.prefetchChapter(this.manga, next); } catch (e) { /* 预取失败不影响阅读 */ }
        }
      }
    } catch (e) {
      if (token !== this._loadingToken) return;
      this.loadingEl.innerHTML = '加载失败：' + escapeHtml((e && e.message) || String(e))
        + '<br><button class="r-btn" data-r="close">返回</button>';
    }
  }

  revokeDecoded() {
    if (this._decodeIO) {
      try { this._decodeIO.disconnect(); } catch (e) { /* ignore */ }
      this._decodeIO = null;
    }
    this._decodedUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
    this._decodedUrls.clear();
  }

  markPageError(wrap, i) {
    wrap.classList.add('errored');
    wrap.innerHTML = '<div class="r-err">第 ' + (i + 1) + ' 页加载失败<br><button class="r-btn" data-r="retry">重试</button></div>';
  }

  async fillDecodedPage(wrap, img, page, index, token) {
    try {
      const res = await fetch(page.src);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const raw = await res.blob();
      const out = await decodeJmBlob(raw, page.decode && page.decode.num);
      if (token !== this._loadingToken) return;
      const url = URL.createObjectURL(out);
      this._decodedUrls.add(url);
      img.src = url;
    } catch (e) {
      if (token !== this._loadingToken) return;
      this.markPageError(wrap, index);
    }
  }

  renderPages(pages) {
    this.revokeDecoded();
    const token = this._loadingToken;
    const frag = document.createDocumentFragment();
    const lazyWraps = [];
    const hasIO = typeof IntersectionObserver !== 'undefined';
    const io = hasIO ? new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const el = en.target;
        io.unobserve(el);
        const idx = Number(el.dataset.page);
        const page = this.pages[idx];
        const img = el.querySelector('img');
        if (page && img) this.fillDecodedPage(el, img, page, idx, token);
      });
    }, { root: this.pagesEl, rootMargin: '400px 0px' }) : null;
    this._decodeIO = io;
    pages.forEach((p, i) => {
      const wrap = document.createElement('div');
      wrap.className = 'r-page';
      wrap.dataset.page = String(i);
      const img = document.createElement('img');
      img.alt = '第 ' + (i + 1) + ' 页';
      img.loading = i < 3 ? 'eager' : 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.draggable = false;
      img.addEventListener('error', () => this.markPageError(wrap, i));
      wrap.appendChild(img);
      if (p.decode) {
        if (io) lazyWraps.push(wrap);
        else this.fillDecodedPage(wrap, img, p, i, token);
      } else {
        img.src = p.src;
      }
      frag.appendChild(wrap);
    });
    this.pagesEl.innerHTML = '';
    this.pagesEl.appendChild(frag);
    this.pagesEl.scrollTop = 0;
    this.pagesEl.scrollLeft = 0;
    if (io) lazyWraps.forEach((el) => io.observe(el));
  }

  reloadPage(wrap, idx) {
    const page = this.pages[idx];
    if (!page) return;
    wrap.classList.remove('errored');
    wrap.innerHTML = '';
    const img = document.createElement('img');
    img.alt = '';
    img.className = 'r-img';
    img.referrerPolicy = 'no-referrer';
    wrap.appendChild(img);
    if (page.decode) {
      img.addEventListener('error', () => this.markPageError(wrap, idx));
      this.fillDecodedPage(wrap, img, page, idx, this._loadingToken);
    } else {
      const src = page.src;
      const bust = /^https?:/i.test(src);
      img.src = bust ? src + (src.includes('?') ? '&' : '?') + '_r=' + Date.now() : src;
    }
  }

  turn(delta) {
    if (this.mode === 'single') {
      const next = this.pageIndex + delta;
      if (next < 0) this.goChapter(this.index - 1, { page: 9999 });
      else if (next >= this.total) this.goChapter(this.index + 1, { page: 0 });
      else this.scrollToPage(next, true);
    } else {
      const h = this.pagesEl.clientHeight * 0.88;
      this.pagesEl.scrollBy({ top: delta * h, behavior: 'smooth' });
    }
  }

  /** 音量键：按设置决定「上下滚动」还是「左右翻页」；单页模式只能是翻页 */
  volumeNav(dir) {
    if (!this.isOpen || !this.pagesEl) return;
    if (this.isTocOpen()) return;
    const delta = dir === 'up' ? -1 : 1;
    const s = this.getSettings() || {};
    const pref = s.volumeKeyMode;
    let mode = (pref === 'scroll' || pref === 'page') ? pref : (this.mode === 'single' ? 'page' : 'scroll');
    if (this.mode === 'single') mode = 'page';
    if (mode === 'page') {
      if (this.mode === 'single') {
        this.turn(delta);
      } else {
        const next = this.pageIndex + delta;
        if (next < 0) this.goChapter(this.index - 1, { page: 9999 });
        else if (next >= this.total) this.goChapter(this.index + 1, { page: 0 });
        else this.scrollToPage(next, true);
      }
    } else {
      const h = this.pagesEl.clientHeight * 0.88;
      this.pagesEl.scrollBy({ top: delta * h, behavior: 'smooth' });
    }
  }

  scrollToPage(i, smooth = true) {
    if (!this.total) return;
    const idx = Math.max(0, Math.min(i, this.total - 1));
    this.pageIndex = idx;
    const w = this.pagesEl.clientWidth;
    if (this.mode === 'single') {
      this.pagesEl.scrollTo({ left: idx * w, behavior: smooth ? 'smooth' : 'auto' });
    } else {
      const el = this.pagesEl.querySelector('.r-page[data-page="' + idx + '"]');
      if (el) this.pagesEl.scrollTo({ top: el.offsetTop, behavior: smooth ? 'smooth' : 'auto' });
    }
    this.refreshChrome();
    this.reportProgress();
  }

  syncPageFromScroll() {
    if (!this.total) return;
    if (this.mode === 'single') {
      const w = this.pagesEl.clientWidth || 1;
      const idx = Math.round(this.pagesEl.scrollLeft / w);
      if (idx !== this.pageIndex) {
        this.pageIndex = Math.max(0, Math.min(idx, this.total - 1));
        this.refreshChrome();
        this.reportProgress();
      }
    } else {
      const mid = this.pagesEl.scrollTop + this.pagesEl.clientHeight / 2;
      let best = this.pageIndex;
      let bestDist = Infinity;
      this.pagesEl.querySelectorAll('.r-page').forEach((el) => {
        const c = el.offsetTop + el.offsetHeight / 2;
        const d = Math.abs(c - mid);
        if (d < bestDist) { bestDist = d; best = Number(el.dataset.page); }
      });
      if (best !== this.pageIndex) {
        this.pageIndex = best;
        this.refreshChrome();
        this.reportProgress();
      }
    }
  }

  toggleMode() {
    const next = this.mode === 'single' ? 'scroll' : 'single';
    this.saveSettings({ readerMode: next });
    this.layer.className = 'reader mode-' + next;
    this.refreshChrome();
    const idx = this.pageIndex;
    requestAnimationFrame(() => this.scrollToPage(idx, false));
  }

  toggleHud() {
    this.hudVisible = !this.hudVisible;
    this.hudEl.classList.toggle('hidden', !this.hudVisible);
  }

  refreshChrome() {
    if (!this.layer) return;
    const chapter = this.chapters[this.index];
    this.titleEl.textContent = chapter ? chapter.title : '';
    const modeBtn = this.layer.querySelector('[data-role="mode"]');
    if (modeBtn) modeBtn.textContent = this.mode === 'single' ? '单页' : '滚屏';
    this.pageNoEl.textContent = (this.total ? Math.min(this.pageIndex + 1, this.total) : 0) + ' / ' + this.total;
    const dl = this.layer.querySelector('[data-r="download"]');
    if (dl) dl.style.display = this.offline ? 'none' : '';
    const prev = this.layer.querySelector('[data-r="prev-ch"]');
    const next = this.layer.querySelector('[data-r="next-ch"]');
    if (prev) prev.disabled = this.index <= 0;
    if (next) next.disabled = this.index >= this.chapters.length - 1;
    if (this.markEl) {
      const marked = chapter ? this.isMarked(this.manga, chapter, this.pageIndex) : false;
      this.markEl.textContent = marked ? '已书签' : '书签';
      this.markEl.classList.toggle('active', !!marked);
    }
    this.syncTocActive();
  }

  reportProgress() {
    const chapter = this.chapters[this.index];
    if (!chapter) return;
    this.onProgress({
      manga: this.manga,
      chapter,
      chapterIndex: this.index,
      pageIndex: this.pageIndex,
      total: this.total,
      chapterTotal: this.chapters.length,
    });
  }
}

/* ========================================================================== */
/*                               小说阅读器                                     */
/* ========================================================================== */

export class NovelReader {
  constructor(opts) {
    this.book = null;
    this.loadContent = opts.loadContent;
    this.prefetchChapter = opts.prefetchChapter || null;
    this.getSettings = opts.getSettings || (() => ({}));
    this.saveSettings = opts.saveSettings || (() => {});
    this.onClose = opts.onClose || (() => {});
    this.onProgress = opts.onProgress || (() => {});
    this.onMark = opts.onMark || null;
    this.isMarked = opts.isMarked || (() => false);
    this.onToast = opts.onToast || (() => {});
    this.onStateChange = opts.onStateChange || (() => {});
    this.isOpen = false;
    this.layer = null;
    this.chapters = [];
    this.index = 0;
    this.text = '';
    this._token = 0;
    this._scrollTimer = null;
    this._pendingBottom = false;
    this._pendingLast = false;
    this._onKey = null;
    this._onWheel = null;
    this._onResize = null;
    this._relayoutTimer = null;
    this._wheelTs = 0;
    this._busy = false;
    this.pageIndex = 0;
    this.totalPages = 1;
    this._pageW = 0;
    this._startPage = 0;
    this._startRatio = 0;
  }

  /** 小说阅读模式：scroll 上下滚动 / page 左右单页 */
  get mode() {
    const s = this.getSettings() || {};
    return s.novelMode === 'page' ? 'page' : 'scroll';
  }

  get fontSize() {
    const f = Number(this.getSettings().novelFont);
    return Number.isFinite(f) && f >= 12 && f <= 40 ? f : 18;
  }

  get theme() {
    const s = this.getSettings() || {};
    const t = s.novelTheme;
    if (t === 'light') return 'light';
    if (t === 'dark') return 'dark';
    // auto：跟随应用外观
    if (s.themeMode === 'light') return 'light';
    if (s.themeMode === 'dark') return 'dark';
    if (s.themeMode === 'glass') return 'dark';
    try {
      return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    } catch (e) {
      return 'dark';
    }
  }

  open({ book, chapters, startIndex = 0, startPage = 0, startRatio = 0 }) {
    if (this.isOpen) this.close(true);
    this.book = book;
    this.chapters = chapters || [];
    this.index = Math.max(0, Math.min(startIndex, Math.max(0, this.chapters.length - 1)));
    this._startPage = Math.max(0, Number(startPage) || 0);
    this._startRatio = Math.max(0, Math.min(1, Number(startRatio) || 0));
    this.pageIndex = 0;
    this.totalPages = 1;
    this.build();
    document.body.appendChild(this.layer);
    document.documentElement.classList.add('reader-open');
    this.isOpen = true;
    this.goChapter(this.index);
    this.onStateChange();
  }

  close(silent = false) {
    if (!this.isOpen) return;
    this.isOpen = false;
    clearTimeout(this._scrollTimer);
    clearTimeout(this._relayoutTimer);
    if (this._onKey) { window.removeEventListener('keydown', this._onKey); this._onKey = null; }
    if (this._onResize) {
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('orientationchange', this._onResize);
      this._onResize = null;
    }
    if (this.layer) { this.layer.remove(); this.layer = null; }
    document.documentElement.classList.remove('reader-open');
    this.onStateChange();
    if (!silent) this.onClose();
  }

  build() {
    const layer = document.createElement('div');
    layer.id = 'novel-layer';
    layer.className = 'novel-reader theme-' + this.theme + ' mode-' + this.mode;
    layer.style.setProperty('--novel-font', this.fontSize + 'px');
    layer.innerHTML = `
      <div class="n-body" data-role="body">
        <div class="n-inner">
          <h2 class="n-title" data-role="title"></h2>
          <div class="n-text" data-role="text"></div>
          <div class="n-end" data-role="end">本章完</div>
        </div>
      </div>
      <div class="reader-loading" data-role="loading"><span class="spin"></span> 加载中…</div>
      <div class="reader-hud" data-role="hud">
        <div class="r-top">
          <button class="r-btn" data-r="close">‹</button>
          <div class="r-title grow ellipsis" data-role="htitle"></div>
          <button class="r-btn" data-r="toc" data-role="toc">目录</button>
          <button class="r-btn" data-r="mark" data-role="mark">书签</button>
          <button class="r-btn" data-r="theme">底色</button>
          <button class="r-btn" data-r="mode" data-role="mode">滚屏</button>
        </div>
        <div class="r-bottom">
          <button class="r-btn" data-r="font-">A-</button>
          <button class="r-btn" data-r="prev-ch">上一章</button>
          <button class="r-btn n-turn" data-r="prev-page" aria-label="上一页">‹</button>
          <div class="n-pageno" data-role="pageno"></div>
          <button class="r-btn n-turn" data-r="next-page" aria-label="下一页">›</button>
          <button class="r-btn" data-r="next-ch">下一章</button>
          <button class="r-btn" data-r="font+">A+</button>
        </div>
      </div>
      <div class="reader-toc" data-role="toc-panel" hidden>
        <div class="toc-mask" data-r="toc-close"></div>
        <div class="toc-sheet" role="dialog" aria-label="目录">
          <div class="toc-head">
            <span class="toc-title">目录</span>
            <span class="toc-count" data-role="toc-count"></span>
            <button class="r-btn" data-r="toc-close">关闭</button>
          </div>
          <div class="toc-list" data-role="toc-list"></div>
        </div>
      </div>
    `;
    this.layer = layer;
    this.bodyEl = layer.querySelector('[data-role="body"]');
    this.innerEl = layer.querySelector('.n-inner');
    this.textEl = layer.querySelector('[data-role="text"]');
    this.titleEl = layer.querySelector('[data-role="title"]');
    this.htitleEl = layer.querySelector('[data-role="htitle"]');
    this.loadingEl = layer.querySelector('[data-role="loading"]');
    this.hudEl = layer.querySelector('[data-role="hud"]');
    this.markEl = layer.querySelector('[data-role="mark"]');
    this.pageNoEl = layer.querySelector('[data-role="pageno"]');
    this.tocEl = layer.querySelector('[data-role="toc-panel"]');
    this.tocListEl = layer.querySelector('[data-role="toc-list"]');
    this.tocCountEl = layer.querySelector('[data-role="toc-count"]');

    layer.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-r]');
      if (!btn) return;
      const act = btn.getAttribute('data-r');
      if (act === 'close') this.close();
      else if (act === 'toc') this.toggleToc();
      else if (act === 'toc-close') this.closeToc();
      else if (act === 'toc-item') {
        const idx = Number(btn.getAttribute('data-idx'));
        this.closeToc();
        if (Number.isFinite(idx) && idx >= 0 && idx < this.chapters.length && idx !== this.index) this.goChapter(idx);
      }
      else if (act === 'mode') this.toggleMode();
      else if (act === 'prev-ch') this.goChapter(this.index - 1);
      else if (act === 'next-ch') this.goChapter(this.index + 1);
      else if (act === 'prev-page') this.turn(-1);
      else if (act === 'next-page') this.turn(1);
      else if (act === 'font+') this.setFontSize(2);
      else if (act === 'font-') this.setFontSize(-2);
      else if (act === 'theme') {
        const next = this.theme === 'dark' ? 'light' : 'dark';
        this.saveSettings({ novelTheme: next });
        layer.className = 'novel-reader theme-' + next + ' mode-' + this.mode;
      } else if (act === 'mark') {
        const ch = this.chapters[this.index];
        if (ch && this.onMark) this.onMark(this.book, ch, this.index, this.readingRatio());
        this.refreshChrome();
      }
    });

    // 点击热区 / 触屏横滑翻页（左右单页）；上下滚动模式点击只切换工具栏
    let down = null;
    this.bodyEl.addEventListener('pointerdown', (e) => {
      if (e.target && e.target.closest && e.target.closest('[data-r]')) { down = null; return; }
      down = { x: e.clientX, y: e.clientY, t: Date.now(), type: e.pointerType || '' };
    });
    const endPointer = (e) => {
      if (!down) return;
      const dx = e.clientX - down.x;
      const dy = e.clientY - down.y;
      const dt = Date.now() - down.t;
      const type = down.type;
      down = null;
      if (e.target && e.target.closest && e.target.closest('[data-r]')) return;
      if (this.mode === 'page') {
        // 横滑：左滑下一页，右滑上一页
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          this.turn(dx < 0 ? 1 : -1);
          return;
        }
        if (Math.abs(dx) > 30 || Math.abs(dy) > 30 || dt > 650) return;
        const w = this.bodyEl.clientWidth || 1;
        if (e.clientX < w / 3) this.turn(-1);
        else if (e.clientX > (w * 2) / 3) this.turn(1);
        else this.toggleHud();
      } else {
        if (Math.abs(dx) > 30 || Math.abs(dy) > 30 || dt > 500) return;
        this.toggleHud();
      }
    };
    this.bodyEl.addEventListener('pointerup', endPointer);
    this.bodyEl.addEventListener('pointercancel', () => { down = null; });

    // 左右单页：滚轮/触控板也能翻页（节流，避免惯性一次翻多页）
    this._onWheel = (e) => {
      if (!this.isOpen || this.mode !== 'page') return;
      if (e.target && e.target.closest && e.target.closest('[data-r]')) return;
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!d) return;
      e.preventDefault();
      const now = Date.now();
      if (now - this._wheelTs < 240) return;
      this._wheelTs = now;
      this.turn(d > 0 ? 1 : -1);
    };
    this.bodyEl.addEventListener('wheel', this._onWheel, { passive: false });

    this.bodyEl.addEventListener('scroll', () => {
      if (this.mode === 'page') return;
      clearTimeout(this._scrollTimer);
      this._scrollTimer = setTimeout(() => this.reportProgress(), 120);
    }, { passive: true });

    this._onKey = (e) => {
      if (!this.isOpen) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') { if (this.isTocOpen()) this.closeToc(); else this.close(); return; }
      if (this.isTocOpen()) return;
      if (e.key === 'AudioVolumeUp') { e.preventDefault(); this.volumeNav('up'); return; }
      if (e.key === 'AudioVolumeDown') { e.preventDefault(); this.volumeNav('down'); return; }
      if (this.mode !== 'page') return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        this.turn(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        this.turn(-1);
      }
    };
    window.addEventListener('keydown', this._onKey);

    this._onResize = () => {
      if (!this.isOpen) return;
      clearTimeout(this._relayoutTimer);
      this._relayoutTimer = setTimeout(() => this.relayout({ preserve: true }), 120);
    };
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onResize);

    this.refreshChrome();
  }

  setFontSize(delta) {
    const next = Math.max(12, Math.min(40, this.fontSize + delta));
    this.saveSettings({ novelFont: next });
    if (this.layer) this.layer.style.setProperty('--novel-font', next + 'px');
    if (this.mode === 'page') this.relayout({ preserve: true });
  }

  toggleHud() {
    if (this.hudEl) this.hudEl.classList.toggle('hidden');
  }

  isTocOpen() {
    return !!(this.tocEl && !this.tocEl.hidden);
  }

  openToc() {
    if (!this.tocEl) return;
    this.renderToc();
    this.tocEl.hidden = false;
    requestAnimationFrame(() => scrollTocToActive(this.tocListEl));
  }

  closeToc() {
    if (this.tocEl) this.tocEl.hidden = true;
  }

  toggleToc() {
    if (!this.tocEl) return;
    if (this.isTocOpen()) this.closeToc(); else this.openToc();
  }

  renderToc() {
    if (!this.tocListEl) return;
    if (this.tocCountEl) this.tocCountEl.textContent = '共 ' + this.chapters.length + ' 章';
    this.tocListEl.innerHTML = tocItemsHtml(this.chapters, '章', this.index);
  }

  syncTocActive() {
    if (!this.tocListEl || this.tocListEl.children.length !== this.chapters.length) return;
    Array.prototype.forEach.call(this.tocListEl.children, (el, i) => {
      el.classList.toggle('on', i === this.index);
    });
  }

  /** 当前阅读位置比例 0~1（滚动模式按滚动条，单页模式按页序） */
  readingRatio() {
    if (!this.bodyEl) return 0;
    if (this.mode === 'page') return this.totalPages > 1 ? this.pageIndex / (this.totalPages - 1) : 0;
    return this.scrollRatio();
  }

  /**
   * 左右单页排版：把正文按当前视口高度分栏，横向排列成一页页；用 translate3d 翻页。
   * 视口尺寸、字号变化后重新分页，默认保持原来的阅读位置比例。
   */
  relayout({ preserve = true, ratio = null, page = null } = {}) {
    if (!this.isOpen || !this.bodyEl || !this.innerEl) return;
    if (this.mode !== 'page') {
      this.totalPages = 1;
      this.pageIndex = 0;
      this._pageW = 0;
      this.innerEl.style.width = '';
      this.innerEl.style.height = '';
      this.innerEl.style.transform = '';
      this.innerEl.style.transition = '';
      this.bodyEl.style.removeProperty('--n-page-w');
      this.bodyEl.style.removeProperty('--n-page-gap');
      this.refreshChrome();
      return;
    }
    const prevRatio = preserve ? this.readingRatio() : null;
    const W = this.bodyEl.clientWidth || 1;
    const H = this.bodyEl.clientHeight || 1;
    const PW = Math.max(200, Math.min(760, W));
    this._pageW = PW;
    this.innerEl.style.width = PW + 'px';
    this.innerEl.style.height = H + 'px';
    const cs = window.getComputedStyle(this.innerEl);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const colW = Math.max(120, PW - padL - padR);
    this.bodyEl.style.setProperty('--n-page-w', colW + 'px');
    this.bodyEl.style.setProperty('--n-page-gap', (padL + padR) + 'px');
    // 读取实际分栏宽度（强制浏览器完成分栏排版）；scrollWidth 不含容器右内边距，补上才是整页宽度
    const sw = this.innerEl.scrollWidth || PW;
    this.totalPages = Math.max(1, Math.round((sw + padR) / PW));
    let target = this.pageIndex;
    if (page !== null && page !== undefined) target = Number(page) || 0;
    else if (ratio !== null && ratio !== undefined) target = Math.round((Number(ratio) || 0) * (this.totalPages - 1));
    else if (prevRatio !== null) target = Math.round(prevRatio * (this.totalPages - 1));
    this.showPage(target, false);
  }

  showPage(i, smooth = true) {
    if (!this.bodyEl || !this.innerEl || this.mode !== 'page') return;
    const idx = Math.max(0, Math.min(Number(i) || 0, Math.max(0, this.totalPages - 1)));
    this.pageIndex = idx;
    const stride = this._pageW || this.bodyEl.clientWidth || 1;
    this.innerEl.style.transition = smooth ? 'transform .22s ease-out' : 'none';
    this.innerEl.style.transform = 'translate3d(' + (-idx * stride) + 'px, 0, 0)';
    this.refreshChrome();
    this.reportProgress();
  }

  turn(delta) {
    if (!this.isOpen || !this.bodyEl || this._busy) return;
    if (this.mode !== 'page') {
      const h = Math.max(120, this.bodyEl.clientHeight * 0.88);
      this.bodyEl.scrollBy({ top: delta * h, behavior: 'smooth' });
      return;
    }
    const next = this.pageIndex + delta;
    if (next < 0) {
      if (this.index > 0) { this._pendingLast = true; this.goChapter(this.index - 1); }
      else this.onToast('已经是第一章');
    } else if (next >= this.totalPages) {
      if (this.index < this.chapters.length - 1) this.goChapter(this.index + 1);
      else this.onToast('已经是最后一章');
    } else {
      this.showPage(next, true);
    }
  }

  toggleMode() {
    if (!this.isOpen || !this.bodyEl) return;
    const prevMode = this.mode;
    const ratio = this.readingRatio();
    const next = prevMode === 'page' ? 'scroll' : 'page';
    this.saveSettings({ novelMode: next });
    this.layer.className = 'novel-reader theme-' + this.theme + ' mode-' + next;
    if (next === 'page') {
      this.relayout({ preserve: false, ratio });
    } else {
      this.relayout({ preserve: false });
      const max = Math.max(0, this.bodyEl.scrollHeight - this.bodyEl.clientHeight);
      this.bodyEl.scrollTop = Math.round(ratio * max);
      this.refreshChrome();
      this.reportProgress();
    }
  }

  /** 音量键：滚动模式上下滚动一屏（按设置可整屏翻页）；左右单页模式固定翻页，章首/章尾自动换章 */
  volumeNav(dir) {
    if (!this.isOpen || !this.bodyEl) return;
    if (this.isTocOpen()) return;
    const delta = dir === 'up' ? -1 : 1;
    const s = this.getSettings() || {};
    const pref = s.volumeKeyMode;
    let mode = (pref === 'scroll' || pref === 'page') ? pref : (this.mode === 'page' ? 'page' : 'scroll');
    if (this.mode === 'page') mode = 'page';
    if (mode === 'page') {
      if (this.mode === 'page') {
        this.turn(delta);
        return;
      }
      const el = this.bodyEl;
      const max = el.scrollHeight - el.clientHeight;
      if (delta > 0 && el.scrollTop >= max - 4) {
        if (this.index < this.chapters.length - 1) this.goChapter(this.index + 1);
        else this.onToast('已经是最后一章');
        return;
      }
      if (delta < 0 && el.scrollTop <= 4) {
        if (this.index > 0) { this._pendingBottom = true; this.goChapter(this.index - 1); }
        else this.onToast('已经是第一章');
        return;
      }
    }
    const h = Math.max(120, this.bodyEl.clientHeight * 0.88);
    this.bodyEl.scrollBy({ top: delta * h, behavior: 'smooth' });
  }

  scrollRatio() {
    const el = this.bodyEl;
    if (!el) return 0;
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 0) return 0;
    return Math.max(0, Math.min(1, el.scrollTop / max));
  }

  async goChapter(i) {
    if (i < 0 || i >= this.chapters.length) {
      this.onToast(i < 0 ? '已经是第一章' : '已经是最后一章');
      return;
    }
    const jumpBottom = !!this._pendingBottom;
    const jumpLast = !!this._pendingLast;
    this._pendingBottom = false;
    this._pendingLast = false;
    const startPage = this._startPage || 0;
    const startRatio = this._startRatio || 0;
    this._startPage = 0;
    this._startRatio = 0;
    const token = ++this._token;
    this.index = i;
    this._busy = true;
    this.pageIndex = 0;
    this.totalPages = 1;
    this.loadingEl.style.display = 'flex';
    this.loadingEl.innerHTML = '<span class="spin"></span> 加载中…';
    this.textEl.innerHTML = '';
    this.titleEl.textContent = '';
    this.refreshChrome();
    try {
      const ch = this.chapters[i];
      const res = await this.loadContent(this.book, ch);
      if (token !== this._token) return;
      this.text = res.text || '';
      if (!this.text.trim()) throw new Error('本章没有正文');
      this.titleEl.textContent = ch.title || '';
      this.htitleEl.textContent = ch.title || '';
      this.textEl.innerHTML = this.text
        .split(/\n+/)
        .map((p) => '<p>' + escapeHtml(p.trim()) + '</p>')
        .join('');
      if (this.mode === 'page') {
        this.relayout({ preserve: false });
        let target = startPage;
        if (jumpLast) target = this.totalPages - 1;
        else if (startRatio > 0 && !(startPage > 0)) target = Math.round(startRatio * (this.totalPages - 1));
        this.showPage(target, false);
      } else {
        this.totalPages = 1;
        this.pageIndex = 0;
        this.innerEl.style.width = '';
        this.innerEl.style.height = '';
        this.innerEl.style.transform = '';
        this.innerEl.style.transition = '';
        this.bodyEl.style.removeProperty('--n-page-w');
        this.bodyEl.style.removeProperty('--n-page-gap');
        this.bodyEl.scrollTop = 0;
        if (jumpBottom) this.bodyEl.scrollTop = this.bodyEl.scrollHeight;
        else if (startRatio > 0) {
          const max = Math.max(0, this.bodyEl.scrollHeight - this.bodyEl.clientHeight);
          this.bodyEl.scrollTop = Math.round(startRatio * max);
        }
        this.refreshChrome();
        this.reportProgress();
      }
      this.loadingEl.style.display = 'none';
      this._busy = false;
      // 预取下一章正文，点「下一章」不再等网络
      if (this.prefetchChapter) {
        const next = this.chapters[i + 1];
        if (next) {
          try { this.prefetchChapter(this.book, next); } catch (e) { /* 预取失败不影响阅读 */ }
        }
      }
    } catch (e) {
      if (token !== this._token) return;
      this._busy = false;
      this.loadingEl.innerHTML = '加载失败：' + escapeHtml((e && e.message) || String(e))
        + '<br><button class="r-btn" data-r="close">返回</button>';
    }
  }

  refreshChrome() {
    if (!this.layer) return;
    const ch = this.chapters[this.index];
    this.htitleEl.textContent = ch ? (ch.title || '') : '';
    const modeBtn = this.layer.querySelector('[data-role="mode"]');
    if (modeBtn) modeBtn.textContent = this.mode === 'page' ? '单页' : '滚屏';
    if (this.pageNoEl) this.pageNoEl.textContent = this.mode === 'page' ? (this.pageIndex + 1) + ' / ' + this.totalPages : '';
    const prev = this.layer.querySelector('[data-r="prev-ch"]');
    const next = this.layer.querySelector('[data-r="next-ch"]');
    if (prev) prev.disabled = this.index <= 0;
    if (next) next.disabled = this.index >= this.chapters.length - 1;
    const prevPage = this.layer.querySelector('[data-r="prev-page"]');
    const nextPage = this.layer.querySelector('[data-r="next-page"]');
    if (prevPage) prevPage.disabled = this.mode === 'page' && this.pageIndex <= 0 && this.index <= 0;
    if (nextPage) nextPage.disabled = this.mode === 'page' && this.pageIndex >= this.totalPages - 1 && this.index >= this.chapters.length - 1;
    if (this.markEl) {
      const marked = ch ? this.isMarked(this.book, ch, this.scrollRatio()) : false;
      this.markEl.textContent = marked ? '已书签' : '书签';
      this.markEl.classList.toggle('active', !!marked);
    }
    this.syncTocActive();
  }

  reportProgress() {
    const ch = this.chapters[this.index];
    if (!ch) return;
    const pageMode = this.mode === 'page';
    this.onProgress({
      manga: this.book,
      chapter: ch,
      chapterIndex: this.index,
      pageIndex: pageMode ? this.pageIndex : 0,
      total: pageMode ? this.totalPages : 0,
      ratio: pageMode ? (this.totalPages > 1 ? this.pageIndex / (this.totalPages - 1) : 0) : this.scrollRatio(),
      chapterTotal: this.chapters.length,
    });
  }
}
