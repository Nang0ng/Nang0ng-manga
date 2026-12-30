// 南宫漫画 / 内置小说源（HTML 站点适配器）
// 一份自包含脚本，按 config.site 分支解析不同站的 HTML：
//   biquge365  笔趣阁365（biquge365.net）  POST /s.php 搜索，/newbook/<id>/<ul class="info"> 全目录，/chapter/... 正文
//   bqg52      笔趣阁52（52bqg.com）       POST /search.html 搜索，分页目录 read_tz / index_N，正文 base64 脚本
//   quanben    全本小说网（quanben.io）     GET 搜索，/amp/n/<slug>/list.html 完整目录，/n/<slug>/<n>.html 正文
// 站点域名常换，接口地址可在插件的 config.baseUrl 里改。

/* eslint-disable no-useless-concat */

export function htmlNovelSource(ctx) {
  const cfg = ctx.config || {};
  const site = String(cfg.site || '');
  const base = String(cfg.baseUrl || '').replace(/\/+$/, '');
  const HDR = { Referer: base + '/' };

  function enc(s) { return ctx.encode(String(s == null ? '' : s)); }

  function absUrl(u) {
    let s = String(u || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.indexOf('//') === 0) return 'https:' + s;
    return base + (s.charAt(0) === '/' ? s : '/' + s);
  }

  function toText(raw) {
    let s = String(raw == null ? '' : raw);
    s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|dd|dt|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    s = s.replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
      .replace(/&ldquo;/gi, '「').replace(/&rdquo;/gi, '」')
      .replace(/&hellip;/gi, '…').replace(/&mdash;/gi, '—')
      .replace(/&#(\d+);/g, function (m, n) {
        const c = Number(n);
        return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m;
      })
      .replace(/&#x([0-9a-f]+);/gi, function (m, h) {
        const c = parseInt(h, 16);
        return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m;
      });
    return s;
  }

  function tidy(s) {
    return String(s || '').replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function text(raw) { return tidy(toText(raw)); }

  function meta(html, prop) {
    const safe = String(prop).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r1 = new RegExp('<meta[^>]*property=["\']' + safe + '["\'][^>]*content=["\']([^"\']*)["\']', 'i');
    const r2 = new RegExp('<meta[^>]*content=["\']([^"\']*)["\'][^>]*property=["\']' + safe + '["\']', 'i');
    const m = String(html || '').match(r1) || String(html || '').match(r2);
    return m ? m[1] : '';
  }

  function dedupe(list) {
    const out = [];
    const seen = {};
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!it || !it.id || seen[it.id]) continue;
      seen[it.id] = 1;
      out.push(it);
    }
    return out;
  }

  function extractDiv(html, id) {
    const s = String(html || '');
    const re = new RegExp('<div[^>]*id=["\']' + id + '["\'][^>]*>', 'i');
    const m = re.exec(s);
    if (!m) return '';
    const start = m.index + m[0].length;
    const end = s.indexOf('</div>', start);
    return end >= 0 ? s.slice(start, end) : s.slice(start);
  }

  function chapterText(rawHtml) {
    const s = text(rawHtml);
    const bad = /(笔趣阁|biquge|一秒记住|记住首发|首发网站|无弹窗|更新快|最新章节|请记住|手机版|域名|书友最值得收藏)/;
    const lines = s.split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.length <= 90 && bad.test(line)) continue;
      out.push(line);
    }
    return out.join('\n');
  }

  function pageNo(page) {
    const n = Math.floor(Number(page));
    return n > 0 ? n : 1;
  }

  /* ============================== biquge365 ============================== */

  function parse365List(html) {
    const s = String(html || '');
    const covers = {};
    const cre = /<a[^>]*href="\/book\/(\d+)\/"[^>]*>[\s\S]{0,160}?<img[^>]*(?:data-original|src)="([^"]+)"/g;
    let cm;
    while ((cm = cre.exec(s))) { if (!covers[cm[1]]) covers[cm[1]] = absUrl(cm[2]); }
    const out = [];
    const seen = {};
    const re = /<a[^>]*href="\/book\/(\d+)\/"[^>]*>([\s\S]{1,60}?)<\/a>/g;
    let m;
    while ((m = re.exec(s))) {
      const title = text(m[2]);
      if (!title || seen[m[1]]) continue;
      seen[m[1]] = 1;
      out.push({ id: m[1], title: title, author: '', cover: covers[m[1]] || '', description: '', tags: [] });
    }
    return out;
  }

  async function search365(kw) {
    const html = await ctx.get(base + '/s.php', {
      method: 'POST',
      headers: { Referer: base + '/', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'type=articlename&s=' + enc(kw),
      timeout: 25000,
    });
    const s = String(html || '');
    const out = [];
    const re = /<span class="name">\s*<a[^>]*href="(\/book\/(\d+)\/)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<span class="zuo">\s*<a[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(s))) {
      out.push({ id: m[2], title: text(m[3]), author: text(m[4]), cover: '', description: '', tags: [] });
    }
    if (out.length) return dedupe(out);
    const name = meta(s, 'og:novel:book_name');
    if (name) {
      const url = meta(s, 'og:url') || meta(s, 'og:novel:read_url');
      const idm = url.match(/\/book\/(\d+)\//);
      if (idm) {
        return [{ id: idm[1], title: name, author: meta(s, 'og:novel:author'), cover: absUrl(meta(s, 'og:image')), description: meta(s, 'og:description'), tags: [] }];
      }
    }
    return [];
  }

  async function chapters365(bookId) {
    const id = String(bookId || '').replace(/[^0-9]/g, '');
    const html = await ctx.get(base + '/newbook/' + enc(id) + '/', { headers: HDR, timeout: 30000 });
    const s = String(html || '');
    // 全部章节在 <ul class="info"> 里（正序）；上方 xinchapter 是最新九章，不要混进来
    const lm = s.match(/<ul[^>]*class="[^"]*info[^"]*"[^>]*>([\s\S]*?)<\/ul>/i);
    const scope = lm ? lm[1] : s;
    const out = [];
    const seen = {};
    const re = /<a[^>]*href="(\/chapter\/([^"\/]+)\/([^"]+\.html))"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(scope))) {
      if (m[2] !== id) continue;
      if (seen[m[1]]) continue;
      const t = text(m[4]);
      if (!t || t === '开始阅读') continue;
      seen[m[1]] = 1;
      out.push({ id: m[1], title: t, number: out.length + 1, date: '' });
    }
    return out;
  }

  async function content365(chapterId) {
    let path = String(chapterId || '');
    const url = /^https?:/i.test(path) ? path : base + (path.charAt(0) === '/' ? path : '/' + path);
    const html = await ctx.get(url, { headers: HDR, timeout: 30000 });
    return chapterText(extractDiv(html, 'txt') || extractDiv(html, 'content'));
  }

  /* ============================== 52bqg ============================== */

  function parse52List(html) {
    const s = String(html || '');
    const out = [];
    const seen = {};
    const re = /<div class="item">([\s\S]*?)<\/dl>\s*<\/div>/g;
    let m;
    while ((m = re.exec(s))) {
      const b = m[1];
      const idm = b.match(/href="\/book_(\d+)\/"/);
      if (!idm || seen[idm[1]]) continue;
      seen[idm[1]] = 1;
      const im = b.match(/<img[^>]*src="([^"]+)"/);
      const au = b.match(/<dt>\s*<span>([\s\S]*?)<\/span>/);
      const ti = b.match(/<dt>[\s\S]*?<a[^>]*href="\/book_\d+\/"[^>]*>([\s\S]*?)<\/a>/);
      const de = b.match(/<dd>([\s\S]*?)<\/dd>/);
      out.push({
        id: idm[1],
        title: ti ? text(ti[1]) : '',
        author: au ? text(au[1]) : '',
        cover: im ? absUrl(im[1]) : '',
        description: de ? text(de[1]) : '',
        tags: [],
      });
    }
    return dedupe(out);
  }

  async function search52(kw) {
    const html = await ctx.get(base + '/search.html', {
      method: 'POST',
      headers: { Referer: base + '/', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 's=' + enc(kw),
      timeout: 25000,
    });
    const s = String(html || '');
    const out = [];
    const re = /<span class="s1">\s*\[([^\]]*)\][\s\S]*?<span class="s2">\s*<a href="\/book_(\d+)\/"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<span class="s3">\s*<a[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(s))) {
      out.push({ id: m[2], title: text(m[3]), author: text(m[4]), cover: '', description: '', tags: [text(m[1])] });
    }
    if (out.length) return dedupe(out);
    const name = meta(s, 'og:novel:book_name');
    if (name) {
      const url = meta(s, 'og:url') || meta(s, 'og:novel:read_url');
      const idm = url.match(/\/book_(\d+)\//);
      if (idm) {
        return [{ id: idm[1], title: name, author: meta(s, 'og:novel:author'), cover: absUrl(meta(s, 'og:image')), description: meta(s, 'og:description'), tags: [] }];
      }
    }
    return [];
  }

  function b64utf8(s) {
    let bin = '';
    try { bin = atob(String(s)); } catch (e) { return ''; }
    if (typeof TextDecoder !== 'undefined') {
      try {
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder('utf-8').decode(bytes);
      } catch (e) { /* fallthrough */ }
    }
    try { return decodeURIComponent(escape(bin)); } catch (e) { return bin; }
  }

  async function chapters52(bookId) {
    const id = String(bookId || '').replace(/[^0-9]/g, '');
    const map = {};
    const order = [];
    function add(cid, title) {
      const key = String(cid || '');
      if (!key || map[key]) return;
      map[key] = text(title) || ('第 ' + (order.length + 1) + ' 章');
      order.push(key);
    }
    function scan(html) {
      const full = String(html || '');
      // 只从「章节列表」标题之后取章节，避开详情区的「开始阅读 / 最新章节」链接
      const k = full.lastIndexOf('章节列表');
      const s = k >= 0 ? full.slice(k) : full;
      const reHref = new RegExp('<a[^>]*href="\\/book_' + id + '\\/(\\d+)\\.html"[^>]*>([\\s\\S]*?)<\\/a>', 'g');
      let m;
      while ((m = reHref.exec(s))) add(m[1], m[2]);
      const reTz = /<a[^>]*onclick="read_tz\((\d+)\);?"[^>]*>([\s\S]*?)<\/a>/g;
      while ((m = reTz.exec(s))) add(m[1], m[2]);
    }
    function options(html) {
      const arr = [];
      const re = /<option[^>]*value="([^"]+)"[^>]*>/g;
      let m;
      while ((m = re.exec(String(html || '')))) {
        const v = m[1];
        if (new RegExp('^\\/book_' + id + '\\/(?:index_\\d+\\.html)?$').test(v)) arr.push(v);
      }
      return arr;
    }

    const first = await ctx.get(base + '/book_' + id + '/', { headers: HDR, timeout: 30000 });
    scan(first);
    let pages = [];
    try {
      const idx = await ctx.get(base + '/book_' + id + '/index_1.html', { headers: HDR, timeout: 30000 });
      scan(idx);
      pages = options(idx);
    } catch (e) { pages = []; }
    const todo = [];
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      if (p === '/book_' + id + '/' || todo.indexOf(p) >= 0 || p === '/book_' + id + '/index_1.html') continue;
      todo.push(p);
    }
    const batch = 4;
    for (let i = 0; i < todo.length; i += batch) {
      const chunk = todo.slice(i, i + batch);
      const results = await Promise.all(chunk.map(function (p) {
        return ctx.get(base + p, { headers: HDR, timeout: 30000 }).catch(function () { return ''; });
      }));
      for (let k = 0; k < results.length; k++) scan(results[k]);
    }
    const ids = Object.keys(map).sort(function (a, b) { return Number(a) - Number(b); });
    return ids.map(function (cid, i) {
      return { id: '/book_' + id + '/' + cid + '.html', title: map[cid], number: i + 1, date: '' };
    });
  }

  async function content52(chapterId) {
    let path = String(chapterId || '');
    const url = /^https?:/i.test(path) ? path : base + (path.charAt(0) === '/' ? path : '/' + path);
    const html = await ctx.get(url, { headers: HDR, timeout: 30000 });
    const s = String(html || '');
    const parts = [];
    const re = /qsbs\.bb\('([^']+)'\)/g;
    let m;
    while ((m = re.exec(s))) {
      const dec = b64utf8(m[1]);
      if (dec) parts.push(dec);
    }
    if (parts.length) return chapterText(parts.join(''));
    return chapterText(extractDiv(s, 'content') || extractDiv(s, 'chaptercontent'));
  }

  /* ============================== quanben ============================== */

  function parseQuanbenBooks(html) {
    const out = [];
    const parts = String(html || '').split(/<div[^>]*class=["']list2["'][^>]*>/i).slice(1);
    for (let i = 0; i < parts.length; i++) {
      let b = parts[i];
      const end = b.indexOf('</div>');
      if (end >= 0) b = b.slice(0, end);
      const a = b.match(/<h3[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>[\s\S]*?<span[^>]*itemprop="name"[^>]*>([\s\S]*?)<\/span>/);
      if (!a) continue;
      const idm = a[1].match(/^\/n\/([^\/]+)\/?$/);
      if (!idm) continue;
      const au = b.match(/itemprop="author"[^>]*>([\s\S]*?)<\/span>/);
      const de = b.match(/itemprop="description"[^>]*>([\s\S]*?)<\/p>/);
      const im = b.match(/<img[^>]*src="([^"]+)"/);
      out.push({
        id: idm[1],
        title: text(a[2]),
        author: au ? text(au[1]) : '',
        cover: im ? absUrl(im[1]) : '',
        description: de ? text(de[1]) : '',
        tags: [],
      });
    }
    return dedupe(out);
  }

  async function searchQuanben(kw) {
    const html = await ctx.get(base + '/index.php?c=book&a=search&keywords=' + enc(kw), { headers: HDR, timeout: 25000 });
    return parseQuanbenBooks(html);
  }

  async function chaptersQuanben(bookId) {
    const slug = String(bookId || '').replace(/^\/n\//, '').replace(/\/+$/, '');
    // 普通 list.html 只给首尾 47 章，AMP 版才是完整目录（链接带 /amp/ 前缀）
    let html = '';
    try { html = await ctx.get(base + '/amp/n/' + enc(slug) + '/list.html', { headers: HDR, timeout: 30000 }); } catch (e) { html = ''; }
    const out = [];
    const seen = {};
    let m;
    const reAmp = new RegExp('<a[^>]*href="\\/amp\\/n\\/' + slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\/(\\d+)\\.html"[^>]*>([\\s\\S]*?)<\\/a>', 'g');
    const sAmp = String(html || '');
    while ((m = reAmp.exec(sAmp))) {
      const path = '/n/' + slug + '/' + m[1] + '.html';
      if (seen[path]) continue;
      seen[path] = 1;
      out.push({ id: path, title: text(m[2]), number: out.length + 1, date: '' });
    }
    if (!out.length) {
      html = await ctx.get(base + '/n/' + enc(slug) + '/list.html', { headers: HDR, timeout: 30000 });
      const s = String(html || '');
      const re = /<li[^>]*itemprop="itemListElement"[^>]*>[\s\S]*?<a[^>]*href="(\/n\/[^"]+\.html)"[^>]*>[\s\S]*?<span[^>]*itemprop="name"[^>]*>([\s\S]*?)<\/span>/g;
      while ((m = re.exec(s))) {
        const path = m[1];
        if (seen[path]) continue;
        seen[path] = 1;
        out.push({ id: path, title: text(m[2]), number: out.length + 1, date: '' });
      }
    }
    return out;
  }

  async function contentQuanben(chapterId) {
    let path = String(chapterId || '');
    const url = /^https?:/i.test(path) ? path : base + (path.charAt(0) === '/' ? path : '/' + path);
    const html = await ctx.get(url, { headers: HDR, timeout: 30000 });
    return chapterText(extractDiv(html, 'content'));
  }

  /* ============================== ymshuwu ============================== */

  function parseYmList(html) {
    const s = String(html || '');
    const out = [];
    const seen = {};
    function push(o) { if (!o || !o.id || seen[o.id]) return; seen[o.id] = 1; out.push(o); }
    const reTop = /<div class="top">([\s\S]*?)<\/dl>/g;
    let m;
    while ((m = reTop.exec(s))) {
      const b = m[1];
      const idm = b.match(/href="\/(\d+)\/"/);
      if (!idm) continue;
      const im = b.match(/<img[^>]*src="([^"]+)"/);
      const t = b.match(/<dt>[\s\S]*?<a[^>]*href="\/\d+\/"[^>]*>([\s\S]*?)<\/a>/);
      const de = b.match(/<dd>([\s\S]*?)<\/dd>/);
      push({
        id: idm[1],
        title: t ? text(t[1]) : '',
        author: '',
        cover: im ? absUrl(im[1]) : '',
        description: de ? text(de[1]) : '',
        tags: [],
      });
    }
    const reLi = /<li>\s*<a href="\/(\d+)\/"[^>]*title="([^"]*)"[^>]*>[\s\S]*?<\/a>\s*\/\s*<a[^>]*>([\s\S]*?)<\/a>\s*<\/li>/g;
    while ((m = reLi.exec(s))) {
      push({ id: m[1], title: text(m[2]), author: text(m[3]), cover: '', description: '', tags: [] });
    }
    return out;
  }

  async function searchYm(kw) {
    const html = await ctx.get(base + '/search.html', {
      method: 'POST',
      headers: { Referer: base + '/', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'searchtype=novelname&searchkey=' + enc(kw),
      timeout: 25000,
    });
    const out = [];
    const re = /<span class="zi_n">\s*<a href="\/(\d+)\/"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      out.push({ id: m[1], title: text(m[2]), author: '', cover: '', description: '', tags: [] });
    }
    return dedupe(out);
  }

  async function chaptersYm(bookId) {
    const id = String(bookId || '').replace(/[^0-9]/g, '');
    const html = await ctx.get(base + '/' + enc(id) + '/', { headers: HDR, timeout: 30000 });
    const s = String(html || '');
    let start = s.indexOf('章节列表</dt>');
    if (start >= 0) start += 8;
    else {
      const l = s.indexOf('id="list"');
      start = l >= 0 ? l : 0;
    }
    const body = s.slice(start);
    const out = [];
    const seen = {};
    const re = new RegExp('<a[^>]*href="\\/' + id + '\\/(\\d+)\\.html"[^>]*>([\\s\\S]*?)<\\/a>', 'g');
    let m;
    while ((m = re.exec(body))) {
      if (seen[m[1]]) continue;
      seen[m[1]] = 1;
      out.push({ id: '/' + id + '/' + m[1] + '.html', title: text(m[2]), number: out.length + 1, date: '' });
    }
    return out;
  }

  async function contentYm(chapterId) {
    let path = String(chapterId || '');
    const url = /^https?:/i.test(path) ? path : base + (path.charAt(0) === '/' ? path : '/' + path);
    const html = await ctx.get(url, { headers: HDR, timeout: 30000 });
    return chapterText(extractDiv(html, 'content'));
  }

  /* ============================== 2kzw（爱看中文） ============================== */

  function parse2kzwList(html) {
    const out = [];
    const seen = {};
    const s = String(html || '');
    const re = /<div class="item">([\s\S]*?)<\/dl>\s*<\/div>/g;
    let m;
    while ((m = re.exec(s))) {
      const b = m[1];
      const idm = b.match(/href="\/xs\/(\d+)\.html"/);
      if (!idm || seen[idm[1]]) continue;
      seen[idm[1]] = 1;
      const ti = b.match(/<dt>[\s\S]*?<a[^>]*href="\/xs\/\d+\.html"[^>]*>([\s\S]*?)<\/a>/);
      const au = b.match(/<span class="blue">([\s\S]*?)<\/span>/);
      const im = b.match(/<img[^>]*src="([^"]+)"/);
      const de = b.match(/<dd class="info">([\s\S]*?)<\/dd>/);
      out.push({
        id: idm[1],
        title: ti ? text(ti[1]) : '',
        author: au ? text(au[1]) : '',
        cover: im ? absUrl(im[1]) : '',
        description: de ? text(de[1]) : '',
        tags: [],
      });
    }
    const re2 = /<div class="shu_box">([\s\S]*?)<\/p>\s*<\/div>\s*<\/div>/g;
    while ((m = re2.exec(s))) {
      const b = m[1];
      const idm = b.match(/href="\/xs\/(\d+)\.html"/);
      if (!idm || seen[idm[1]]) continue;
      seen[idm[1]] = 1;
      const ti = b.match(/<h4[\s\S]*?<a[^>]*href="\/xs\/\d+\.html"[^>]*>([\s\S]*?)<\/a>/);
      const im = b.match(/<img[^>]*src="([^"]+)"/);
      const de = b.match(/<p>([\s\S]*?)<\/p>/);
      out.push({
        id: idm[1],
        title: ti ? text(ti[1]) : '',
        author: '',
        cover: im ? absUrl(im[1]) : '',
        description: de ? text(de[1]) : '',
        tags: [],
      });
    }
    return dedupe(out);
  }

  async function search2kzw(kw) {
    const html = await ctx.get(base + '/search.html', {
      method: 'POST',
      headers: { Referer: base + '/', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 's=' + enc(kw),
      timeout: 25000,
    });
    const s = String(html || '');
    const out = [];
    const re = /<tr[^>]*>\s*<td[^>]*>\s*<a href="\/xs\/(\d+)\.html">([\s\S]*?)<\/a><\/td>[\s\S]*?<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/g;
    let m;
    while ((m = re.exec(s))) {
      const title = text(m[2]);
      if (!title) continue;
      out.push({ id: m[1], title: title, author: text(m[3]), cover: '', description: '', tags: [] });
    }
    return dedupe(out);
  }

  async function chapters2kzw(bookId) {
    const id = String(bookId || '').replace(/[^0-9]/g, '');
    const map = {};
    const order = [];
    const todo = ['/xs/' + id + '.html'];
    const visited = {};
    function add(cid, title) {
      const key = String(cid || '');
      if (!key || map[key]) return;
      map[key] = text(title) || ('第 ' + (order.length + 1) + ' 章');
      order.push(key);
    }
    function scan(html) {
      const s = String(html || '');
      const re = new RegExp('<a[^>]*href="\\/xs\\/' + id + '\\/(\\d+)\\.html"[^>]*>([\\s\\S]*?)<\\/a>', 'g');
      let m;
      while ((m = re.exec(s))) add(m[1], m[2]);
      const rp = new RegExp('href="(\\/xs\\/' + id + '\\/index_\\d+\\.html)"', 'g');
      while ((m = rp.exec(s))) {
        const p = m[1];
        if (!visited[p] && todo.indexOf(p) < 0) todo.push(p);
      }
    }
    while (todo.length) {
      const path = todo.shift();
      if (visited[path] || Object.keys(visited).length > 60) continue;
      visited[path] = 1;
      try {
        scan(await ctx.get(base + path, { headers: HDR, timeout: 30000 }));
      } catch (e) { /* 单页失败不阻塞 */ }
    }
    const ids = Object.keys(map).sort(function (a, b) { return Number(a) - Number(b); });
    return ids.map(function (cid, i) {
      return { id: '/xs/' + id + '/' + cid + '.html', title: map[cid], number: i + 1, date: '' };
    });
  }

  async function content2kzw(chapterId) {
    let path = String(chapterId || '');
    const url = /^https?:/i.test(path) ? path : base + (path.charAt(0) === '/' ? path : '/' + path);
    const html = await ctx.get(url, { headers: HDR, timeout: 30000 });
    const s = String(html || '');
    const parts = [];
    const re = /qsbs\.bb\('([^']+)'\)/g;
    let m;
    while ((m = re.exec(s))) {
      const dec = b64utf8(m[1]);
      if (dec) parts.push(dec);
    }
    if (parts.length) return chapterText(parts.join(''));
    return chapterText(extractDiv(s, 'content'));
  }

  /* ============================== 9bqg（笔趣阁） ============================== */

  function parse9bqgList(html) {
    const out = [];
    const seen = {};
    const re = /<div class="item">([\s\S]*?)<\/dl>\s*<\/div>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const b = m[1];
      const idm = b.match(/href="\/book\/(\d+)\/"/);
      if (!idm || seen[idm[1]]) continue;
      seen[idm[1]] = 1;
      const ti = b.match(/<dt>[\s\S]*?<a[^>]*href="\/book\/\d+\/"[^>]*>([\s\S]*?)<\/a>/);
      const au = b.match(/<dt>\s*<span>([\s\S]*?)<\/span>/);
      const im = b.match(/<img[^>]*src="([^"]+)"/);
      const de = b.match(/<dd>([\s\S]*?)<\/dd>/);
      out.push({
        id: idm[1],
        title: ti ? text(ti[1]) : '',
        author: au ? text(au[1]) : '',
        cover: im ? absUrl(im[1]) : '',
        description: de ? text(de[1]) : '',
        tags: [],
      });
    }
    return dedupe(out);
  }

  async function search9bqg(kw) {
    const html = await ctx.get(base + '/search.html', {
      method: 'POST',
      headers: { Referer: base + '/', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 's=' + enc(kw),
      timeout: 25000,
    });
    const s = String(html || '');
    const out = [];
    const re = /<span class="s1">\[([^\]]*)\]<\/span>[\s\S]*?<span class="s2">\s*<a href="\/book\/(\d+)\/"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<span class="s3">\s*<a[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(s))) {
      const title = text(m[3]);
      if (!title) continue;
      out.push({ id: m[2], title: title, author: text(m[4]), cover: '', description: '', tags: [text(m[1])] });
    }
    return dedupe(out);
  }

  async function chapters9bqg(bookId) {
    const id = String(bookId || '').replace(/[^0-9]/g, '');
    const map = {};
    const order = [];
    function add(cid, title) {
      const key = String(cid || '');
      if (!key || map[key]) return;
      map[key] = text(title) || ('第 ' + (order.length + 1) + ' 章');
      order.push(key);
    }
    function scan(html) {
      const s = String(html || '');
      const re = /onclick="read_tz\((\d+)\)[^>]*>([\s\S]*?)<\/a>/g;
      let m;
      while ((m = re.exec(s))) add(m[1], m[2]);
      const rh = new RegExp('<a[^>]*href="\\/book\\/' + id + '\\/(\\d+)\\.html"[^>]*>([\\s\\S]*?)<\\/a>', 'g');
      while ((m = rh.exec(s))) {
        const label = text(m[2]);
        if (!label || label === '开始阅读') continue;
        add(m[1], m[2]);
      }
    }
    function opts(html) {
      const arr = [];
      const re = /<option[^>]*value="([^"]+)"[^>]*>/g;
      let m;
      const pat = new RegExp('^/book/' + id + '/(?:index_\\d+\\.html)?$');
      while ((m = re.exec(String(html || '')))) {
        const v = m[1];
        if (pat.test(v) && arr.indexOf(v) < 0) arr.push(v);
      }
      return arr;
    }
    async function fetchPage(path, tries) {
      for (let i = 0; i < (tries || 1); i++) {
        try {
          return await ctx.get(base + path, { headers: HDR, timeout: 30000 });
        } catch (e) {
          if (i + 1 >= (tries || 1)) throw e;
        }
      }
      return '';
    }
    const first = await fetchPage('/book/' + id + '/', 2);
    scan(first);
    let pages = opts(first);
    if (!pages.length) {
      try {
        const idx = await fetchPage('/book/' + id + '/index_1.html', 2);
        scan(idx);
        pages = opts(idx);
      } catch (e) { pages = []; }
    }
    const todo = pages.filter(function (p) { return p !== '/book/' + id + '/'; });
    for (let i = 0; i < todo.length; i += 3) {
      const chunk = todo.slice(i, i + 3);
      const results = await Promise.all(chunk.map(function (p) {
        return fetchPage(p, 3).catch(function () { return ''; });
      }));
      for (let k = 0; k < results.length; k++) scan(results[k]);
    }
    const ids = Object.keys(map).sort(function (a, b) { return Number(a) - Number(b); });
    return ids.map(function (cid, i) {
      return { id: '/book/' + id + '/' + cid + '.html', title: map[cid], number: i + 1, date: '' };
    });
  }

  async function content9bqg(chapterId) {
    let path = String(chapterId || '');
    const url = /^https?:/i.test(path) ? path : base + (path.charAt(0) === '/' ? path : '/' + path);
    const html = await ctx.get(url, { headers: HDR, timeout: 30000 });
    const s = String(html || '');
    const parts = [];
    const re = /qsbs\.bb\('([^']+)'\)/g;
    let m;
    while ((m = re.exec(s))) {
      const dec = b64utf8(m[1]);
      if (dec) parts.push(dec);
    }
    if (parts.length) return chapterText(parts.join(''));
    return chapterText(extractDiv(s, 'content') || extractDiv(s, 'chaptercontent'));
  }

  /* ============================== biquge8（新笔趣阁） ============================== */

  function parseBq8List(html) {
    const out = [];
    const seen = {};
    const re = /<div class="item">([\s\S]*?)<\/dl>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const b = m[1];
      const idm = b.match(/href="\/biquge\/(\d+)\.html"/);
      if (!idm || seen[idm[1]]) continue;
      seen[idm[1]] = 1;
      const ti = b.match(/<dt>[\s\S]*?<a[^>]*href="\/biquge\/\d+\.html"[^>]*>([\s\S]*?)<\/a>/);
      const au = b.match(/<div class="btm">\s*([^<]+)/);
      const im = b.match(/<img[^>]*data-original="([^"]+)"/) || b.match(/<img[^>]*src="([^"]+)"/);
      const de = b.match(/<dd>([\s\S]*?)<\/dd>/);
      out.push({
        id: idm[1],
        title: ti ? text(ti[1]) : '',
        author: au ? text(au[1]) : '',
        cover: im ? absUrl(im[1]) : '',
        description: de ? text(de[1]) : '',
        tags: [],
      });
    }
    return dedupe(out);
  }

  async function searchBq8(kw) {
    const html = await ctx.get(base + '/search.html', {
      method: 'POST',
      headers: { Referer: base + '/', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 's=' + enc(kw),
      timeout: 25000,
    });
    return parseBq8List(html);
  }

  async function chaptersBq8(bookId) {
    const id = String(bookId || '').replace(/[^0-9]/g, '');
    const bookHtml = await ctx.get(base + '/biquge/' + id + '.html', { headers: HDR, timeout: 30000 });
    const bm = String(bookHtml || '').match(/href="\/info\/(\d+)\.html"/);
    const bid = bm ? bm[1] : id;
    const map = {};
    const order = [];
    function add(cid, title) {
      const key = String(cid || '');
      if (!key || map[key]) return;
      map[key] = text(title) || ('第 ' + (order.length + 1) + ' 章');
      order.push(key);
    }
    function scan(html) {
      const re = new RegExp('<a[^>]*href="\\/info\\/' + bid + '\\/(\\d+)\\.html"[^>]*>([\\s\\S]*?)<\\/a>', 'g');
      let m;
      while ((m = re.exec(String(html || '')))) {
        const inner = m[2];
        const dd = inner.match(/<dd[^>]*>([\s\S]*?)<\/dd>/);
        const label = text(dd ? dd[1] : inner);
        if (!label || label === '开始阅读') continue;
        add(m[1], label);
      }
    }
    const first = await ctx.get(base + '/info/' + bid + '.html', { headers: HDR, timeout: 30000 });
    scan(first);
    const todo = [];
    const seenPages = {};
    const rePage = new RegExp('href="(\\/info\\/' + bid + '\\/list_\\d+\\.html)"', 'g');
    let pm;
    while ((pm = rePage.exec(String(first || '')))) {
      const p = pm[1];
      if (!seenPages[p] && todo.indexOf(p) < 0) todo.push(p);
    }
    for (let i = 0; i < todo.length;) {
      const chunk = todo.slice(i, i + 4);
      i += chunk.length;
      const results = await Promise.all(chunk.map(function (p) {
        return ctx.get(base + p, { headers: HDR, timeout: 30000 }).catch(function () { return ''; });
      }));
      for (let k = 0; k < results.length; k++) {
        const html = results[k];
        scan(html);
        let m2;
        const rp = new RegExp('href="(\\/info\\/' + bid + '\\/list_\\d+\\.html)"', 'g');
        while ((m2 = rp.exec(String(html || '')))) {
          const p = m2[1];
          if (!seenPages[p] && todo.indexOf(p) < 0) todo.push(p);
        }
      }
    }
    const ids = Object.keys(map).sort(function (a, b) { return Number(a) - Number(b); });
    return ids.map(function (cid, i) {
      return { id: '/info/' + bid + '/' + cid + '.html', title: map[cid], number: i + 1, date: '' };
    });
  }

  async function contentBq8(chapterId) {
    let path = String(chapterId || '');
    const url = /^https?:/i.test(path) ? path : base + (path.charAt(0) === '/' ? path : '/' + path);
    const html = await ctx.get(url, { headers: HDR, timeout: 30000 });
    const s = String(html || '');
    const m = s.match(/<div[^>]*id="booktxt"[^>]*>([\s\S]*?)<\/div>/i) || s.match(/<div[^>]*id="content"[^>]*>([\s\S]*?)<\/div>/i);
    return chapterText(m ? m[1] : '');
  }

  /* ============================== 调度 ============================== */

  let catsCache = null;

  async function search(keyword, page) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    if (site === 'biquge365') return search365(kw);
    if (site === 'bqg52') return search52(kw);
    if (site === 'quanben') return searchQuanben(kw);
    if (site === 'ymshuwu') return searchYm(kw);
    if (site === '2kzw') return search2kzw(kw);
    if (site === '9bqg') return search9bqg(kw);
    if (site === 'biquge8') return searchBq8(kw);
    throw new Error('未知的小说站点：' + site);
  }

  async function hot(page) {
    const p = pageNo(page);
    if (p > 1) return [];
    if (site === 'biquge365') return parse365List(await ctx.get(base + '/', { headers: HDR, timeout: 25000 }));
    if (site === 'bqg52') return parse52List(await ctx.get(base + '/', { headers: HDR, timeout: 25000 }));
    if (site === 'quanben') return parseQuanbenBooks(await ctx.get(base + '/', { headers: HDR, timeout: 25000 }));
    if (site === 'ymshuwu') return parseYmList(await ctx.get(base + '/', { headers: HDR, timeout: 25000 }));
    if (site === '2kzw') return parse2kzwList(await ctx.get(base + '/', { headers: HDR, timeout: 30000 }));
    if (site === '9bqg') return parse9bqgList(await ctx.get(base + '/', { headers: HDR, timeout: 25000 }));
    if (site === 'biquge8') return parseBq8List(await ctx.get(base + '/', { headers: HDR, timeout: 25000 }));
    return [];
  }

  async function latest(page) { return hot(page); }

  async function categories() {
    if (catsCache) return catsCache;
    if (site === 'biquge365') {
      catsCache = [
        { id: '1', name: '玄幻魔法' }, { id: '2', name: '仙侠修真' }, { id: '3', name: '都市言情' }, { id: '4', name: '网游动漫' },
        { id: '5', name: '科幻小说' }, { id: '6', name: '恐怖灵异' }, { id: '7', name: '历史军事' }, { id: '8', name: '其他小说' },
      ];
      return catsCache;
    }
    if (site === 'bqg52') {
      catsCache = [
        { id: '1', name: '玄幻小说' }, { id: '2', name: '修真小说' }, { id: '3', name: '都市小说' }, { id: '4', name: '历史小说' },
        { id: '5', name: '网游小说' }, { id: '6', name: '科幻小说' }, { id: '7', name: '其他小说' },
      ];
      return catsCache;
    }
    if (site === 'quanben') {
      try {
        const html = await ctx.get(base + '/', { headers: HDR, timeout: 25000 });
        const out = [];
        const seen = {};
        const re = /<a[^>]*href="\/c\/([a-z0-9_-]+)\.html"[^>]*>([\s\S]*?)<\/a>/g;
        let m;
        while ((m = re.exec(String(html || '')))) {
          if (seen[m[1]]) continue;
          seen[m[1]] = 1;
          out.push({ id: m[1], name: text(m[2]) });
        }
        if (out.length) { catsCache = out; return catsCache; }
      } catch (e) { /* ignore */ }
      catsCache = [
        { id: 'xuanhuan', name: '玄幻' }, { id: 'dushi', name: '都市' }, { id: 'yanqing', name: '言情' },
        { id: 'chuanyue', name: '穿越' }, { id: 'xianxia', name: '仙侠' }, { id: 'kehuan', name: '科幻' }, { id: 'qita', name: '其他' },
      ];
      return catsCache;
    }
    if (site === 'ymshuwu') {
      try {
        const html = await ctx.get(base + '/', { headers: HDR, timeout: 25000 });
        const out = [];
        const seen = {};
        const re = /<a[^>]*href="\/([A-Za-z]+)\/"[^>]*>([^<]*(?:小说|动漫))<\/a>/g;
        let m;
        while ((m = re.exec(String(html || '')))) {
          const slug = m[1];
          if (/^(top|quanben)$/i.test(slug) || seen[slug]) continue;
          seen[slug] = 1;
          out.push({ id: slug, name: text(m[2]) });
        }
        if (out.length) { catsCache = out; return catsCache; }
      } catch (e) { /* ignore */ }
      catsCache = [
        { id: 'XuanHuan', name: '玄幻魔法' }, { id: 'WuXia', name: '武侠修真' }, { id: 'DuShi', name: '都市言情' },
        { id: 'LiShi', name: '历史军事' }, { id: 'XuanYi', name: '侦探推理' }, { id: 'YouXi', name: '网游动漫' },
      ];
      return catsCache;
    }
    if (site === '2kzw' || site === '9bqg') {
      catsCache = [
        { id: '1', name: '玄幻小说' }, { id: '2', name: '修真小说' }, { id: '3', name: '都市小说' }, { id: '4', name: '历史小说' },
        { id: '5', name: '网游小说' }, { id: '6', name: '科幻小说' }, { id: '7', name: '其他小说' },
      ];
      return catsCache;
    }
    if (site === 'biquge8') {
      catsCache = [
        { id: '1', name: '玄幻小说' }, { id: '2', name: '修真小说' }, { id: '3', name: '都市小说' }, { id: '4', name: '历史小说' },
        { id: '5', name: '网游小说' }, { id: '6', name: '科幻小说' }, { id: '7', name: '恐怖小说' }, { id: '8', name: '其他小说' },
      ];
      return catsCache;
    }
    return [];
  }

  async function category(id, page) {
    const p = pageNo(page);
    if (site === 'biquge365') {
      const html = await ctx.get(base + '/sort/' + enc(id) + '_' + p + '/', { headers: HDR, timeout: 25000 });
      return parse365List(html);
    }
    if (site === 'bqg52') {
      const html = await ctx.get(base + '/list/' + enc(id) + '/' + p + '.html', { headers: HDR, timeout: 25000 });
      return parse52List(html);
    }
    if (site === 'quanben') {
      if (p > 1) return [];
      const html = await ctx.get(base + '/c/' + enc(id) + '.html', { headers: HDR, timeout: 25000 });
      return parseQuanbenBooks(html);
    }
    if (site === 'ymshuwu') {
      if (p > 1) return [];
      const html = await ctx.get(base + '/' + enc(id) + '/', { headers: HDR, timeout: 25000 });
      return parseYmList(html);
    }
    if (site === '2kzw') {
      const html = await ctx.get(base + '/list/' + enc(id) + '/' + p + '.html', { headers: HDR, timeout: 25000 });
      return parse2kzwList(html);
    }
    if (site === '9bqg') {
      const html = await ctx.get(base + '/list/' + enc(id) + '/' + p + '.html', { headers: HDR, timeout: 25000 });
      return parse9bqgList(html);
    }
    if (site === 'biquge8') {
      const html = await ctx.get(base + '/fenlei/' + enc(id) + '/' + p + '.html', { headers: HDR, timeout: 25000 });
      return parseBq8List(html);
    }
    return [];
  }

  async function chapters(bookId, book) {
    if (site === 'biquge365') return chapters365(bookId);
    if (site === 'bqg52') return chapters52(bookId);
    if (site === 'quanben') return chaptersQuanben(bookId);
    if (site === 'ymshuwu') return chaptersYm(bookId);
    if (site === '2kzw') return chapters2kzw(bookId);
    if (site === '9bqg') return chapters9bqg(bookId);
    if (site === 'biquge8') return chaptersBq8(bookId);
    throw new Error('未知的小说站点：' + site);
  }

  async function content(chapterId, chapter) {
    if (site === 'biquge365') return content365(chapterId);
    if (site === 'bqg52') return content52(chapterId);
    if (site === 'quanben') return contentQuanben(chapterId);
    if (site === 'ymshuwu') return contentYm(chapterId);
    if (site === '2kzw') return content2kzw(chapterId);
    if (site === '9bqg') return content9bqg(chapterId);
    if (site === 'biquge8') return contentBq8(chapterId);
    throw new Error('未知的小说站点：' + site);
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    content: content,
  };
}

export const NOVEL_HTML_SCRIPT = 'return (' + htmlNovelSource.toString() + ')(ctx);';

function novelSite(id, name, site, baseUrl, homepage, description, tags) {
  return {
    id: 'novel.' + id,
    name: name,
    version: '1.0.0',
    author: '南宫漫画',
    description: description,
    homepage: homepage,
    language: 'zh',
    kind: 'novel',
    nsfw: false,
    tags: tags || ['小说', '内置'],
    script: NOVEL_HTML_SCRIPT,
    config: { site: site, baseUrl: baseUrl },
    builtin: true,
    enabled: true,
  };
}

/** 公开中文小说站（2026-12 实测可返回搜索/目录/正文） */
export const NOVEL_BUILTINS = [
  novelSite('biquge365', '笔趣阁365 · 小说', 'biquge365', 'https://www.biquge365.net', 'https://www.biquge365.net',
    '内置笔趣阁365（biquge365.net）小说源：搜索、分类浏览、完整章节目录与正文。域名可在插件 config.baseUrl 修改。', ['小说', '内置', '笔趣阁']),
  novelSite('bqg52', '笔趣阁52 · 小说', 'bqg52', 'https://www.52bqg.com', 'https://www.52bqg.com',
    '内置 52bqg 笔趣阁小说源：搜索、分类、分页章节目录、正文（自动解码站点脚本加密）。', ['小说', '内置', '笔趣阁']),
  novelSite('quanben', '全本小说网 · 小说', 'quanben', 'https://www.quanben.io', 'https://www.quanben.io',
    '内置全本小说网（quanben.io）小说源：搜索、分类、章节目录与正文。', ['小说', '内置', '全本']),
  novelSite('2kzw', '爱看中文 · 小说', '2kzw', 'https://www.2kzw.com', 'https://www.2kzw.com',
    '内置爱看中文（2kzw.com）小说源：搜索、分类、分页章节目录与正文（自动解码站点脚本加密）。', ['小说', '内置', '爱看中文']),
  novelSite('9bqg', '笔趣阁 · 小说', '9bqg', 'https://www.9bqg.com', 'https://www.9bqg.com',
    '内置笔趣阁（9bqg.com）小说源：搜索、分类、分页章节目录与正文（自动解码站点脚本加密）。', ['小说', '内置', '笔趣阁']),
  novelSite('biquge8', '新笔趣阁 · 小说', 'biquge8', 'https://www.biquge8.net', 'https://www.biquge8.net',
    '内置新笔趣阁（biquge8.net）小说源：搜索、分类、完整章节目录与正文。', ['小说', '内置', '笔趣阁']),
];

/* ========================================================================== */
/*                    塔读小说（国内直连）：搜索 / 目录 / 正文                  */
/* ========================================================================== */

function taduNovelSource(ctx) {
  const cfg = ctx.config || {};
  const BASE = String(cfg.baseUrl || 'https://www.tadu.com').replace(/\/+$/, '');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  const HDR = { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: BASE + '/' };

  function pageNo(page) { const n = Math.floor(Number(page)); return n > 0 ? n : 1; }
  function enc(s) { return ctx.encode(String(s == null ? '' : s)); }

  function text(html) {
    let s = String(html == null ? '' : html);
    s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|dd|dt|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    s = s.replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
      .replace(/&ldquo;/gi, '「').replace(/&rdquo;/gi, '」')
      .replace(/&hellip;/gi, '…').replace(/&mdash;/gi, '—')
      .replace(/&#(\d+);/g, function (m, n) {
        const c = Number(n);
        return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m;
      });
    return s.replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function absUrl(u) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.indexOf('//') === 0) return 'https:' + s;
    return BASE + (s.charAt(0) === '/' ? s : '/' + s);
  }

  function parseList(html) {
    const out = [];
    const seen = {};
    const parts = String(html || '').split(/<li[\s>]/i).slice(1);
    for (let i = 0; i < parts.length; i++) {
      const b = parts[i];
      const hm = /href="\s*\/book\/(\d+)\/?"/.exec(b);
      if (!hm) continue;
      const id = hm[1];
      if (seen[id]) continue;
      const nm = /class="bookNm"[^>]*>([\s\S]*?)<\/a>/.exec(b);
      if (!nm) continue;
      const intro = /class="bookIntro"[^>]*>([\s\S]*?)<\/a>/.exec(b);
      const author = /class="authorNm"[^>]*>([\s\S]*?)<\/a>/.exec(b);
      const im = /<img[^>]*data-src="([^"]+)"/.exec(b) || /<img[^>]*src="([^"]+)"/.exec(b);
      const cat = /class="condition"[\s\S]*?<\/a>\s*<span>([^<]+)<\/span>/.exec(b);
      seen[id] = 1;
      out.push({
        id: id,
        title: text(nm[1]),
        author: author ? text(author[1]) : '',
        cover: im ? absUrl(im[1]) : '',
        description: intro ? text(intro[1]) : '',
        tags: cat ? [text(cat[1])].filter(Boolean) : [],
      });
    }
    return out;
  }

  async function search(keyword, page) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    const p = pageNo(page);
    let body = 'query=' + enc(kw);
    if (p > 1) body += '&page=' + p;
    const html = await ctx.get(BASE + '/search', {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9', 'Content-Type': 'application/x-www-form-urlencoded', Referer: BASE + '/' },
      body: body,
      timeout: 20000,
    });
    return parseList(html);
  }

  async function hot(page) {
    if (pageNo(page) > 1) return [];
    const html = await ctx.get(BASE + '/store', { headers: HDR, timeout: 20000 });
    return parseList(html);
  }

  async function latest(page) { return hot(page); }

  async function categories() { return []; }
  async function category() { return []; }

  function parseChapters(html, bookId) {
    const out = [];
    const seen = {};
    const re = new RegExp('<a[^>]*href="\\s*\\/book\\/' + bookId + '\\/(\\d+)\\/?\\s*"[^>]*>([\\s\\S]*?)<\\/a>', 'g');
    let m;
    while ((m = re.exec(String(html || '')))) {
      const cid = m[1];
      if (seen[cid]) continue;
      const title = text(m[2]);
      if (!title) continue;
      seen[cid] = 1;
      out.push({ cid: cid, title: title });
    }
    return out;
  }

  async function chapters(bookId) {
    const id = String(bookId || '').replace(/[^0-9]/g, '');
    if (!id) throw new Error('书籍 ID 无效');
    const html = await ctx.get(BASE + '/book/catalogue/' + enc(id), { headers: HDR, timeout: 25000 });
    const list = parseChapters(html, id);
    return list.map(function (c, i) {
      return {
        id: id + '|' + (i + 1),
        title: c.title,
        number: i + 1,
        date: '',
      };
    });
  }

  async function content(chapterId) {
    const parts = String(chapterId || '').split('|');
    const bookId = String(parts[0] || '').replace(/[^0-9]/g, '');
    const ord = String(parts[1] || '').replace(/[^0-9]/g, '');
    if (!bookId || !ord) throw new Error('章节 ID 无效');
    const j = await ctx.getJSON(BASE + '/getPartContentByCodeTable/' + enc(bookId) + '/' + enc(ord), {
      headers: HDR,
      timeout: 20000,
    });
    const html = (j && j.data && j.data.content) || '';
    return text(html);
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    content: content,
  };
}

export const TADU_SCRIPT = 'return (' + taduNovelSource.toString() + ')(ctx);';

NOVEL_BUILTINS.push({
  id: 'novel.tadu',
  name: '塔读小说 · 国内直连',
  version: '1.0.0',
  author: '南宫漫画',
  description: '内置塔读小说（tadu.com，国内直连）：搜索结果、书库列表、完整章节目录与正文。',
  homepage: 'https://www.tadu.com',
  language: 'zh',
  kind: 'novel',
  nsfw: false,
  tags: ['小说', '内置', '国内直连'],
  script: TADU_SCRIPT,
  config: { baseUrl: 'https://www.tadu.com' },
  builtin: true,
  enabled: true,
});

/* ========================================================================== */
/*               禁漫天堂 · 小说（成人内容，页面直连解析）                      */
/* ========================================================================== */

function jmNovelSource(ctx) {
  const cfg = ctx.config || {};
  const BASE = String(cfg.baseUrl || 'https://18mh.net').replace(/\/+$/, '');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  const HDR = { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: BASE + '/' };

  function pageNo(page) { const n = Math.floor(Number(page)); return n > 0 ? n : 1; }
  function enc(s) { return ctx.encode(String(s == null ? '' : s)); }

  function text(html) {
    let s = String(html == null ? '' : html);
    s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|dd|dt|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    s = s.replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
      .replace(/&ldquo;/gi, '「').replace(/&rdquo;/gi, '」')
      .replace(/&hellip;/gi, '…').replace(/&mdash;/gi, '—')
      .replace(/&#(\d+);/g, function (m, n) {
        const c = Number(n);
        return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m;
      });
    return s.replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function absUrl(u) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.indexOf('//') === 0) return 'https:' + s;
    return BASE + (s.charAt(0) === '/' ? s : '/' + s);
  }

  function parseCards(html) {
    const out = [];
    const seen = {};
    const re = /<li[^>]*class="[^"]*jm-card[^"]*"[^>]*>([\s\S]*?)<\/li>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const b = m[1];
      const lm = /href="\/novel\/detail\/(\d+)"/.exec(b);
      if (!lm) continue;
      const id = lm[1];
      if (seen[id]) continue;
      const tm = /class="jm-card__title"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/.exec(b)
        || /class="jm-card__link"[^>]*>([\s\S]*?)<\/a>/.exec(b);
      if (!tm) continue;
      const im = /<img[^>]*data-src="([^"]+)"/.exec(b) || /<img[^>]*src="([^"]+)"/.exec(b);
      const am = /href="\/novel\/all\/author\/[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(b);
      const dm = /class="jm-card__desc"[^>]*>([\s\S]*?)<\/(?:p|div)>/.exec(b);
      seen[id] = 1;
      out.push({
        id: id,
        title: text(tm[1]),
        author: am ? text(am[1]) : '',
        cover: im ? absUrl(im[1]) : '',
        description: dm ? text(dm[1]) : '',
        tags: [],
      });
    }
    return out;
  }

  async function search(keyword, page) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    const html = await ctx.get(BASE + '/novel/all?key_word=' + enc(kw) + '&page=' + pageNo(page), {
      headers: HDR,
      timeout: 25000,
    });
    return parseCards(html);
  }

  async function hot(page) {
    const p = pageNo(page);
    const url = p <= 1 ? (BASE + '/novel') : (BASE + '/novel/all?page=' + p);
    const html = await ctx.get(url, { headers: HDR, timeout: 25000 });
    return parseCards(html);
  }

  async function latest(page) { return hot(page); }

  async function categories() {
    try {
      const html = await ctx.get(BASE + '/novel', { headers: HDR, timeout: 25000 });
      const out = [];
      const seen = {};
      const re = /href="\/novel\/all\/([a-z0-9]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m;
      while ((m = re.exec(String(html || '')))) {
        const id = m[1];
        const name = text(m[2]);
        if (!name || seen[id]) continue;
        seen[id] = 1;
        out.push({ id: id, name: name });
      }
      return out;
    } catch (e) { return []; }
  }

  async function category(id, page) {
    const html = await ctx.get(BASE + '/novel/all/' + enc(String(id || '')) + '?page=' + pageNo(page), {
      headers: HDR,
      timeout: 25000,
    });
    return parseCards(html);
  }

  async function chapters(bookId) {
    const id = String(bookId || '').replace(/[^0-9]/g, '');
    if (!id) throw new Error('书籍 ID 无效');
    const html = await ctx.get(BASE + '/novel/detail/' + enc(id), { headers: HDR, timeout: 25000 });
    const out = [];
    const seen = {};
    const re = new RegExp('<a[^>]*href="\\/novel_chapter\\/' + id + '\\/(\\d+)\\.html"[^>]*>([\\s\\S]*?)<\\/a>', 'g');
    let m;
    while ((m = re.exec(String(html || '')))) {
      const no = m[1];
      if (seen[no]) continue;
      const inner = m[2] || '';
      const tm = /class="jm-dt-ch__t"[^>]*>([\s\S]*?)<\/span>/.exec(inner)
        || /class="jm-dt-ch__no"[^>]*>([\s\S]*?)<\/span>/.exec(inner);
      const title = tm ? text(tm[1]) : text(inner);
      seen[no] = 1;
      out.push({
        no: Number(no),
        id: id + '_' + no,
        title: title || ('第 ' + no + ' 章'),
        number: 1,
        date: '',
      });
    }
    out.sort(function (a, b) { return a.no - b.no; });
    return out.map(function (c, i) {
      return { id: c.id, title: c.title, number: i + 1, date: '' };
    });
  }

  async function content(chapterId) {
    const parts = String(chapterId || '').split('_');
    const bookId = String(parts[0] || '').replace(/[^0-9]/g, '');
    const no = String(parts[1] || '').replace(/[^0-9]/g, '');
    if (!bookId || !no) throw new Error('章节 ID 无效');
    const html = await ctx.get(BASE + '/novel_chapter/' + enc(bookId) + '/' + enc(no) + '.html', {
      headers: HDR,
      timeout: 25000,
    });
    const s = String(html || '');
    const m = /<div[^>]*class="[^"]*jm-rd-text[^"]*"[^>]*>/.exec(s);
    if (!m) return '';
    let rest = s.slice(m.index + m[0].length);
    const end = rest.indexOf('</div>');
    if (end >= 0) rest = rest.slice(0, end);
    return text(rest);
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    content: content,
  };
}

export const JM18_NOVEL_SCRIPT = 'return (' + jmNovelSource.toString() + ')(ctx);';

NOVEL_BUILTINS.push({
  id: 'novel.jm18',
  name: '禁漫天堂 · 小说',
  version: '1.0.0',
  author: '南宫漫画',
  description: '内置禁漫天堂小说站（18mh.net）成人小说源：搜索、小说列表、完整章节目录与正文（nsfw）。',
  homepage: 'https://18mh.net/novel',
  language: 'zh',
  kind: 'novel',
  nsfw: true,
  tags: ['小说', '内置', '成人', 'H'],
  script: JM18_NOVEL_SCRIPT,
  config: { baseUrl: 'https://18mh.net' },
  builtin: true,
  enabled: true,
});
