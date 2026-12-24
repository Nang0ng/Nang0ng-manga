// 南宫漫画 / 阅读器：漫画（滚屏 / 单页横滑）+ 小说（滚动正文）
import { escapeHtml } from './core.js';
import { decodeJmBlob } from './imgdecode.js';

/* ========================================================================== */
/*                               漫画阅读器                                     */
/* ========================================================================== */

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
    `;
    this.layer = layer;
    this.pagesEl = layer.querySelector('[data-role="pages"]');
    this.loadingEl = layer.querySelector('[data-role="loading"]');
    this.titleEl = layer.querySelector('[data-role="title"]');
    this.pageNoEl = layer.querySelector('[data-role="pageno"]');
    this.hudEl = layer.querySelector('[data-role="hud"]');
    this.markEl = layer.querySelector('[data-role="mark"]');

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
      if (e.key === 'Escape') this.close();
      else if (e.key === 'AudioVolumeUp') { e.preventDefault(); this.volumeNav('up'); }
      else if (e.key === 'AudioVolumeDown') { e.preventDefault(); this.volumeNav('down'); }
      else if (e.key === 'ArrowRight' || e.key === 'PageDown') this.turn(1);
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') this.turn(-1);
    };
    window.addEventListener('keydown', this._onKey);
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
    this._onKey = null;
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

  open({ book, chapters, startIndex = 0 }) {
    if (this.isOpen) this.close(true);
    this.book = book;
    this.chapters = chapters || [];
    this.index = Math.max(0, Math.min(startIndex, Math.max(0, this.chapters.length - 1)));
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
    if (this._onKey) { window.removeEventListener('keydown', this._onKey); this._onKey = null; }
    if (this.layer) { this.layer.remove(); this.layer = null; }
    document.documentElement.classList.remove('reader-open');
    this.onStateChange();
    if (!silent) this.onClose();
  }

  build() {
    const layer = document.createElement('div');
    layer.id = 'novel-layer';
    layer.className = 'novel-reader theme-' + this.theme;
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
          <button class="r-btn" data-r="mark" data-role="mark">书签</button>
          <button class="r-btn" data-r="theme">底色</button>
        </div>
        <div class="r-bottom">
          <button class="r-btn" data-r="font-">A-</button>
          <button class="r-btn" data-r="prev-ch">上一章</button>
          <button class="r-btn" data-r="next-ch">下一章</button>
          <button class="r-btn" data-r="font+">A+</button>
        </div>
      </div>
    `;
    this.layer = layer;
    this.bodyEl = layer.querySelector('[data-role="body"]');
    this.textEl = layer.querySelector('[data-role="text"]');
    this.titleEl = layer.querySelector('[data-role="title"]');
    this.htitleEl = layer.querySelector('[data-role="htitle"]');
    this.loadingEl = layer.querySelector('[data-role="loading"]');
    this.hudEl = layer.querySelector('[data-role="hud"]');
    this.markEl = layer.querySelector('[data-role="mark"]');

    layer.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-r]');
      if (!btn) {
        if (e.target === this.bodyEl || e.target === this.textEl || (e.target.closest && e.target.closest('.n-inner'))) {
          this.hudEl.classList.toggle('hidden');
        }
        return;
      }
      const act = btn.getAttribute('data-r');
      if (act === 'close') this.close();
      else if (act === 'prev-ch') this.goChapter(this.index - 1);
      else if (act === 'next-ch') this.goChapter(this.index + 1);
      else if (act === 'font+') { this.saveSettings({ novelFont: Math.min(40, this.fontSize + 2) }); layer.style.setProperty('--novel-font', this.fontSize + 'px'); }
      else if (act === 'font-') { this.saveSettings({ novelFont: Math.max(12, this.fontSize - 2) }); layer.style.setProperty('--novel-font', this.fontSize + 'px'); }
      else if (act === 'theme') {
        const next = this.theme === 'dark' ? 'light' : 'dark';
        this.saveSettings({ novelTheme: next });
        layer.className = 'novel-reader theme-' + next;
      } else if (act === 'mark') {
        const ch = this.chapters[this.index];
        if (ch && this.onMark) this.onMark(this.book, ch, this.index, this.scrollRatio());
        this.refreshChrome();
      }
    });

    this.bodyEl.addEventListener('scroll', () => {
      clearTimeout(this._scrollTimer);
      this._scrollTimer = setTimeout(() => this.reportProgress(), 120);
    }, { passive: true });

    this._onKey = (e) => {
      if (!this.isOpen) return;
      if (e.key === 'Escape') this.close();
      else if (e.key === 'AudioVolumeUp') { e.preventDefault(); this.volumeNav('up'); }
      else if (e.key === 'AudioVolumeDown') { e.preventDefault(); this.volumeNav('down'); }
    };
    window.addEventListener('keydown', this._onKey);

    this.refreshChrome();
  }

  /** 音量键：上下滚动一屏；翻页模式滚到章首/章尾时自动换章 */
  volumeNav(dir) {
    if (!this.isOpen || !this.bodyEl) return;
    const delta = dir === 'up' ? -1 : 1;
    const s = this.getSettings() || {};
    const mode = s.volumeKeyMode === 'page' ? 'page' : 'scroll';
    const el = this.bodyEl;
    const h = Math.max(120, el.clientHeight * 0.88);
    if (mode === 'page') {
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
    el.scrollBy({ top: delta * h, behavior: 'smooth' });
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
    this._pendingBottom = false;
    const token = ++this._token;
    this.index = i;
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
      this.bodyEl.scrollTop = jumpBottom ? this.bodyEl.scrollHeight : 0;
      this.loadingEl.style.display = 'none';
      this.refreshChrome();
      this.reportProgress();
      // 预取下一章正文，点「下一章」不再等网络
      if (this.prefetchChapter) {
        const next = this.chapters[i + 1];
        if (next) {
          try { this.prefetchChapter(this.book, next); } catch (e) { /* 预取失败不影响阅读 */ }
        }
      }
    } catch (e) {
      if (token !== this._token) return;
      this.loadingEl.innerHTML = '加载失败：' + escapeHtml((e && e.message) || String(e))
        + '<br><button class="r-btn" data-r="close">返回</button>';
    }
  }

  refreshChrome() {
    if (!this.layer) return;
    const ch = this.chapters[this.index];
    this.htitleEl.textContent = ch ? (ch.title || '') : '';
    const prev = this.layer.querySelector('[data-r="prev-ch"]');
    const next = this.layer.querySelector('[data-r="next-ch"]');
    if (prev) prev.disabled = this.index <= 0;
    if (next) next.disabled = this.index >= this.chapters.length - 1;
    if (this.markEl) {
      const marked = ch ? this.isMarked(this.book, ch, this.scrollRatio()) : false;
      this.markEl.textContent = marked ? '已书签' : '书签';
      this.markEl.classList.toggle('active', !!marked);
    }
  }

  reportProgress() {
    const ch = this.chapters[this.index];
    if (!ch) return;
    this.onProgress({
      manga: this.book,
      chapter: ch,
      chapterIndex: this.index,
      pageIndex: 0,
      ratio: this.scrollRatio(),
      total: this.chapters.length,
      chapterTotal: this.chapters.length,
    });
  }
}
