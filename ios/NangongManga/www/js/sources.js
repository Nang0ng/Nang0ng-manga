// 南宫漫画 / 额外内置来源（开箱即用，自动内置启用）
// 每个来源脚本是一个自包含函数，导出时序列化为插件 script 字符串。

/* ========================================================================== */
/*                         禁漫天堂 (JM / 18comic 系)                          */
/* ========================================================================== */

function jmSource(ctx) {
  const API_SECRET = '185Hcomic3PAPP7R';
  const CONTENT_SECRET = '18comicAPPContent';
  const APP_VER = '2.1.15';
  const DEF_API = ['www.cdnutc.club', 'www.cdnutc.cc', 'www.cdngwc.net', 'www.cdngwc.club', 'www.cdnutc.me'];
  const DEF_IMG = [
    'cdn-msp.jmapiproxy1.cc', 'cdn-msp.jmapiproxy2.cc', 'cdn-msp.jmapiproxy3.cc', 'cdn-msp2.jmapiproxy3.cc',
    'cdn-msp.jmdanjonproxy.vip', 'cdn-msp2.jmdanjonproxy.vip', 'cdn-msp.jmdanjonproxy.xyz', 'cdn-msp12.jmdanjonproxy.xyz',
  ];
  const cfg = ctx.config || {};
  const cleanHost = function (s) { return String(s || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''); };
  const splitHosts = function (raw, def) {
    const out = [];
    String(raw || '').split(/[\s,]+/).forEach(function (x) {
      const v = cleanHost(x);
      if (v && out.indexOf(v) < 0) out.push(v);
    });
    return out.length ? out : def.slice();
  };
  const apiHosts = splitHosts(cfg.apiHost || cfg.baseUrl, DEF_API);
  const imgHosts = splitHosts(cfg.imgHosts || cfg.imageHost, DEF_IMG);
  const imgHost = imgHosts[0];

  /* ---------- md5 ---------- */
  function md5hex(str) {
    const bytes = new TextEncoder().encode(String(str));
    const len = bytes.length;
    const withPad = (((len + 8) >> 6) + 1) * 64;
    const buf = new Uint8Array(withPad);
    buf.set(bytes);
    buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(withPad - 8, (len * 8) >>> 0, true);
    dv.setUint32(withPad - 4, Math.floor((len * 8) / 4294967296), true);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
    const K = new Uint32Array(64);
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
    for (let off = 0; off < withPad; off += 64) {
      const M = new Uint32Array(16);
      for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true);
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
        else { F = C ^ (B | ~D); g = (7 * i) & 15; }
        F = (F + A + K[i] + M[g]) >>> 0;
        A = D; D = C; C = B;
        B = (B + (((F << S[i]) | (F >>> (32 - S[i]))) >>> 0)) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    const out = new Uint8Array(16);
    const odv = new DataView(out.buffer);
    odv.setUint32(0, a0, true); odv.setUint32(4, b0, true); odv.setUint32(8, c0, true); odv.setUint32(12, d0, true);
    let hex = '';
    for (let i = 0; i < 16; i++) hex += (out[i] < 16 ? '0' : '') + out[i].toString(16);
    return hex;
  }

  /* ---------- AES-256-ECB ---------- */
  function xtime(a) { return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff; }
  function gfMul(a, b) {
    let p = 0;
    for (let i = 0; i < 8; i++) {
      if (b & 1) p ^= a;
      const hi = a & 0x80;
      a = (a << 1) & 0xff;
      if (hi) a ^= 0x1b;
      b >>= 1;
    }
    return p;
  }
  const SBOX = new Uint8Array(256);
  const ISBOX = new Uint8Array(256);
  (function () {
    const rotl8 = function (x, n) { return ((x << n) | (x >> (8 - n))) & 0xff; };
    for (let i = 0; i < 256; i++) {
      let inv = 0;
      if (i !== 0) { let r = 1; for (let k = 0; k < 254; k++) r = gfMul(r, i); inv = r; }
      const b = inv;
      SBOX[i] = (b ^ rotl8(b, 1) ^ rotl8(b, 2) ^ rotl8(b, 3) ^ rotl8(b, 4) ^ 0x63) & 0xff;
    }
    for (let i = 0; i < 256; i++) ISBOX[SBOX[i]] = i;
  })();
  function subWord(w) {
    return (((SBOX[(w >>> 24) & 0xff] << 24) | (SBOX[(w >>> 16) & 0xff] << 16) | (SBOX[(w >>> 8) & 0xff] << 8) | SBOX[w & 0xff]) >>> 0);
  }
  function rotWord(w) { return ((w << 8) | (w >>> 24)) >>> 0; }
  function expand256(key) {
    const Nk = 8, Nr = 14;
    const w = new Uint32Array(4 * (Nr + 1));
    for (let i = 0; i < Nk; i++) w[i] = ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0;
    let rcon = 1;
    for (let i = Nk; i < 4 * (Nr + 1); i++) {
      let t = w[i - 1];
      if (i % Nk === 0) { t = (subWord(rotWord(t)) ^ (rcon << 24)) >>> 0; rcon = xtime(rcon); }
      else if (i % Nk === 4) { t = subWord(t); }
      w[i] = (w[i - Nk] ^ t) >>> 0;
    }
    return w;
  }
  function invMixColumns(s) {
    for (let c = 0; c < 4; c++) {
      const i = c * 4;
      const a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3];
      s[i] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
      s[i + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
      s[i + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
      s[i + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
    }
  }
  function aesDecryptBlock(block, w) {
    const rk = function (round) {
      for (let c = 0; c < 4; c++) {
        const wv = w[round * 4 + c];
        const idx = c * 4;
        block[idx] ^= (wv >>> 24) & 0xff;
        block[idx + 1] ^= (wv >>> 16) & 0xff;
        block[idx + 2] ^= (wv >>> 8) & 0xff;
        block[idx + 3] ^= wv & 0xff;
      }
    };
    rk(14);
    for (let round = 13; round >= 1; round--) {
      const t = new Uint8Array(16);
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) t[c * 4 + r] = block[((c - r + 4) & 3) * 4 + r];
      for (let i = 0; i < 16; i++) block[i] = ISBOX[t[i]];
      rk(round);
      invMixColumns(block);
    }
    const t = new Uint8Array(16);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) t[c * 4 + r] = block[((c - r + 4) & 3) * 4 + r];
    for (let i = 0; i < 16; i++) block[i] = ISBOX[t[i]];
    rk(0);
    return block;
  }
  function aes256Decrypt(key, data) {
    const w = expand256(key);
    const out = new Uint8Array(data.length);
    for (let off = 0; off < data.length; off += 16) {
      const block = new Uint8Array(16);
      for (let i = 0; i < 16; i++) block[i] = data[off + i] || 0;
      aesDecryptBlock(block, w);
      out.set(block, off);
    }
    return out;
  }
  function b64bytes(str) {
    if (typeof atob === 'function') {
      const bin = atob(String(str));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 255;
      return out;
    }
    return new Uint8Array(Buffer.from(String(str), 'base64'));
  }
  function decryptData(b64, ts) {
    const bytes = b64bytes(b64);
    const keyStr = md5hex(String(ts) + API_SECRET);
    const key = new Uint8Array(32);
    for (let i = 0; i < 32; i++) key[i] = keyStr.charCodeAt(i) & 255;
    const out = aes256Decrypt(key, bytes);
    let len = out.length;
    const pad = out[len - 1];
    if (pad >= 1 && pad <= 16) len -= pad;
    const text = new TextDecoder('utf-8').decode(out.subarray(0, len));
    return JSON.parse(text);
  }

  /* ---------- 线路健康 / 竞速 ---------- */
  const ROAD_KEY = 'ng.roads.jm.v1';
  let road = {};
  try { road = JSON.parse((ctx.store && ctx.store.get && ctx.store.get(ROAD_KEY)) || '{}') || {}; } catch (e) { road = {}; }
  if (!road.api || apiHosts.indexOf(road.api) < 0) road.api = '';
  function saveRoad() {
    try { if (ctx.store && ctx.store.set) ctx.store.set(ROAD_KEY, JSON.stringify(road)); } catch (e) { /* ignore */ }
  }
  function orderHosts() {
    if (!road.api) return apiHosts.slice();
    return [road.api].concat(apiHosts.filter(function (h) { return h !== road.api; }));
  }
  async function request(host, path, params, opts) {
    opts = opts || {};
    const t = Math.floor(Date.now() / 1000);
    const headers = {
      token: md5hex(String(t) + (opts.secret || API_SECRET)),
      tokenparam: t + ',' + APP_VER,
      Accept: opts.html ? 'text/html,*/*' : 'application/json',
    };
    const keys = Object.keys(params || {});
    const qs = keys.length ? '?' + keys.map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&') : '';
    const url = 'https://' + host + path + qs;
    const text = await ctx.getText(url, { headers: headers, timeout: opts.timeout || 8000 });
    if (opts.html) return text;
    let raw;
    try { raw = JSON.parse(text); } catch (e) { throw new Error('JM 返回不是 JSON'); }
    if (!raw || raw.code !== 200) {
      const msg = raw && (raw.errorMsg || raw.error_msg || raw.msg || raw.message);
      throw new Error(String(msg || 'JM 接口异常'));
    }
    const data = raw.data;
    if (typeof data === 'string' && data) {
      if (!/^[\x20-\x7e]+$/.test(data)) return data;
      return decryptData(data, t);
    }
    return data;
  }
  async function tryHost(host, path, params, opts) {
    const r = await request(host, path, params, opts);
    if (road.api !== host) { road.api = host; saveRoad(); }
    return r;
  }
  function race(hosts, path, params, opts) {
    return new Promise(function (resolve, reject) {
      let left = hosts.length, done = false, lastErr = null;
      if (!left) { reject(new Error('JM 接口线路异常')); return; }
      hosts.forEach(function (h) {
        tryHost(h, path, params, opts).then(function (v) {
          if (done) return;
          done = true;
          resolve(v);
        }, function (e) {
          lastErr = e || lastErr;
          left--;
          if (left <= 0 && !done) { done = true; reject(lastErr || new Error('JM 接口线路异常')); }
        });
      });
    });
  }
  function hedge(first, rest, path, params, opts) {
    return new Promise(function (resolve, reject) {
      let done = false, timer = null, started = false, firstDone = false, restErr = null;
      const win = function (v) { if (done) return; done = true; if (timer) clearTimeout(timer); resolve(v); };
      const finalFail = function (e) { if (done) return; done = true; if (timer) clearTimeout(timer); reject(e || new Error('JM 接口线路异常')); };
      const startRest = function () {
        if (started || done) return;
        started = true;
        if (timer) { clearTimeout(timer); timer = null; }
        race(rest, path, params, opts).then(win, function (e) { restErr = e; if (firstDone) finalFail(e); });
      };
      timer = setTimeout(function () { if (!done) startRest(); }, 900);
      tryHost(first, path, params, opts).then(win, function (e) {
        firstDone = true;
        if (done) return;
        startRest();
        if (started && restErr) finalFail(restErr);
      });
    });
  }
  function api(path, params, opts) {
    const list = orderHosts();
    if (road.api && list.length > 1) return hedge(list[0], list.slice(1), path, params, opts);
    return race(list, path, params, opts);
  }

  /* ---------- 数据映射 ---------- */
  function coverOf(id) { return 'https://' + imgHost + '/media/albums/' + id + '_3x4.jpg'; }
  function mapComic(c) {
    if (!c) return null;
    const id = String(c.id !== undefined && c.id !== null ? c.id : '');
    if (!id) return null;
    const tags = [];
    if (c.category && c.category.title) tags.push(String(c.category.title));
    const sub = c.category_sub && c.category_sub.title ? String(c.category_sub.title) : '';
    if (sub && tags.indexOf(sub) < 0 && sub !== 'null') tags.push(sub);
    return {
      id: id,
      title: String(c.name || c.title || ('JM' + id)),
      author: String(c.author || ''),
      cover: String(c.image || '') || coverOf(id),
      description: String(c.description || ''),
      tags: tags,
    };
  }
  function toList(d) {
    let arr = [];
    if (Array.isArray(d)) arr = d;
    else if (d && Array.isArray(d.content)) arr = d.content;
    else if (d && Array.isArray(d.list)) arr = d.list;
    return arr.map(mapComic).filter(Boolean);
  }
  function scrambleNum(scrambleId, aid, fname) {
    const sid = parseInt(scrambleId, 10) || 0;
    const id = parseInt(aid, 10) || 0;
    if (id < sid) return 0;
    if (id < 268850) return 10;
    const name = String(fname || '');
    if (/\.gif$/i.test(name)) return 0;
    const base = name.replace(/\.[^.]+$/, '');
    const x = id < 421926 ? 10 : 8;
    const h = md5hex(String(id) + base);
    return (h.charCodeAt(h.length - 1) % x) * 2 + 2;
  }
  async function getScramble(photoId) {
    const list = orderHosts();
    for (let i = 0; i < list.length; i++) {
      try {
        const text = await request(list[i], '/chapter_view_template', {
          id: photoId, mode: 'vertical', page: '0', app_img_shunt: '1', express: 'off', v: String(Date.now()),
        }, { html: true, secret: CONTENT_SECRET });
        const m = /var\s+scramble_id\s*=\s*(\d+)/.exec(String(text || ''));
        if (m) {
          if (road.api !== list[i]) { road.api = list[i]; saveRoad(); }
          return m[1];
        }
      } catch (e) { /* try next */ }
    }
    return '220980';
  }

  return {
    async search(keyword, page) {
      const d = await api('/search', { main_tag: 0, search_query: String(keyword || ''), page: page || 1, o: 'mr', t: 'a' });
      if (d && d.redirect_aid) {
        const id = String(d.redirect_aid);
        return [{ id: id, title: String(keyword || ('JM' + id)), author: '', cover: coverOf(id), description: '', tags: [] }];
      }
      return toList(d);
    },
    async hot(page) {
      const d = await api('/categories/filter', { page: page || 1, order: '', c: '0', o: 'mv' });
      return toList(d);
    },
    async latest(page) {
      const d = await api('/latest', { page: Math.max(0, (Number(page) || 1) - 1) });
      return toList(d);
    },
    async categories() {
      try {
        const d = await api('/categories', {});
        const list = (d && d.categories) || [];
        return list.map(function (c) { return { id: String(c.id), name: String(c.name || c.title || ('分类' + c.id)) }; });
      } catch (e) {
        return [
          { id: '0', name: '最新A漫' }, { id: '1', name: '同人' }, { id: '2', name: '單本' },
          { id: '3', name: '短篇' }, { id: '4', name: '其他類' }, { id: '5', name: '韓漫' },
        ];
      }
    },
    async category(id, page) {
      const d = await api('/categories/filter', { page: page || 1, order: '', c: String(id), o: 'mv' });
      return toList(d);
    },
    async chapters(albumId, manga) {
      let aid = String(albumId);
      let d = await api('/album', { id: aid });
      const sid = d && d.series_id !== undefined && d.series_id !== null ? String(d.series_id) : '';
      if (sid && sid !== '0' && sid !== aid) {
        try {
          const parent = await api('/album', { id: sid });
          if (parent && parent.name) { d = parent; aid = sid; }
        } catch (e) { /* keep */ }
      }
      const series = Array.isArray(d && d.series) ? d.series.slice() : [];
      if (!series.length) {
        return [{ id: String(d && d.id !== undefined ? d.id : aid), title: String((d && d.name) || '第1话'), number: 1 }];
      }
      series.sort(function (a, b) { return Number(a.sort || 0) - Number(b.sort || 0); });
      const seen = {};
      const out = [];
      series.forEach(function (s) {
        const id = String(s && s.id !== undefined ? s.id : '');
        if (!id || seen[id]) return;
        seen[id] = true;
        out.push({ id: id, title: String((s && s.name) || ('第' + (out.length + 1) + '话')), number: out.length + 1 });
      });
      return out;
    },
    async pages(chapterId, chapter) {
      const d = await api('/chapter', { id: String(chapterId) });
      const photoId = String((d && d.id !== undefined && d.id !== null) ? d.id : chapterId);
      const images = Array.isArray(d && d.images) ? d.images : [];
      if (!images.length) throw new Error('JM 章节没有图片（可能需要登录或该章节受限）');
      let scramble = '220980';
      try { scramble = await getScramble(photoId); } catch (e) { /* 用默认 scramble_id */ }
      const v = Math.floor(Date.now() / 1000);
      const referer = 'https://' + apiHosts[0] + '/';
      return images.map(function (f) {
        const fname = String(f || '');
        const url = /^https?:/i.test(fname)
          ? fname
          : ('https://' + imgHost + '/media/photos/' + photoId + '/' + fname + '?v=' + v);
        return {
          url: url,
          headers: { Referer: referer, 'X-Requested-With': 'com.JMComic3.app' },
          decode: { kind: 'jm', num: scrambleNum(scramble, photoId, fname) },
        };
      });
    },
  };
}
export const JM_SCRIPT = 'return (' + jmSource.toString() + ')(ctx);';

/* ========================================================================== */
/*                                  漫画柜                                     */
/* ========================================================================== */

function manhuaguiSource(ctx) {
  const cfg = ctx.config || {};
  const BASE = String(cfg.baseUrl || 'https://www.manhuagui.com').replace(/\/+$/, '');
  const HOSTS = String(cfg.imgHosts || 'eu,eu1,eu2,i,us,us1,us2,us3').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  const H = { Referer: BASE + '/', Accept: 'text/html,*/*', Cookie: 'fromMobile=1' };
  const CATS = [
    ['rexue', '热血'], ['maoxian', '冒险'], ['mohuan', '魔幻'], ['shengui', '神鬼'], ['gaoxiao', '搞笑'], ['mengxi', '萌系'],
    ['aiqing', '爱情'], ['kehuan', '科幻'], ['mofa', '魔法'], ['gedou', '格斗'], ['wuxia', '武侠'], ['jizhan', '机战'],
    ['zhanzheng', '战争'], ['jingji', '竞技'], ['tiyu', '体育'], ['xiaoyuan', '校园'], ['shenghuo', '生活'], ['lizhi', '励志'],
    ['lishi', '历史'], ['weiniang', '伪娘'], ['zhainan', '宅男'], ['funv', '腐女'], ['danmei', '耽美'], ['baihe', '百合'],
    ['hougong', '后宫'], ['zhiyu', '治愈'], ['meishi', '美食'], ['tuili', '推理'], ['xuanyi', '悬疑'], ['kongbu', '恐怖'],
    ['sige', '四格'], ['zhichang', '职场'], ['zhentan', '侦探'],
  ];

  /* LZString（漫画柜章节页的字典是 lz-string base64 压缩） */
  var LZString=function(){var r=String.fromCharCode,o="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=",n="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$",e={};function t(r,o){if(!e[r]){e[r]={};for(var n=0;n<r.length;n++)e[r][r.charAt(n)]=n}return e[r][o]}var i={compressToBase64:function(r){if(null==r)return"";var n=i._compress(r,6,function(r){return o.charAt(r)});switch(n.length%4){default:case 0:return n;case 1:return n+"===";case 2:return n+"==";case 3:return n+"="}},decompressFromBase64:function(r){return null==r?"":""==r?null:i._decompress(r.length,32,function(n){return t(o,r.charAt(n))})},compressToUTF16:function(o){return null==o?"":i._compress(o,15,function(o){return r(o+32)})+" "},decompressFromUTF16:function(r){return null==r?"":""==r?null:i._decompress(r.length,16384,function(o){return r.charCodeAt(o)-32})},compressToUint8Array:function(r){for(var o=i.compress(r),n=new Uint8Array(2*o.length),e=0,t=o.length;e<t;e++){var s=o.charCodeAt(e);n[2*e]=s>>>8,n[2*e+1]=s%256}return n},decompressFromUint8Array:function(o){if(null==o)return i.decompress(o);for(var n=new Array(o.length/2),e=0,t=n.length;e<t;e++)n[e]=256*o[2*e]+o[2*e+1];var s=[];return n.forEach(function(o){s.push(r(o))}),i.decompress(s.join(""))},compressToEncodedURIComponent:function(r){return null==r?"":i._compress(r,6,function(r){return n.charAt(r)})},decompressFromEncodedURIComponent:function(r){return null==r?"":""==r?null:(r=r.replace(/ /g,"+"),i._decompress(r.length,32,function(o){return t(n,r.charAt(o))}))},compress:function(o){return i._compress(o,16,function(o){return r(o)})},_compress:function(r,o,n){if(null==r)return"";var e,t,i,s={},u={},a="",p="",c="",l=2,f=3,h=2,d=[],m=0,v=0;for(i=0;i<r.length;i+=1)if(a=r.charAt(i),Object.prototype.hasOwnProperty.call(s,a)||(s[a]=f++,u[a]=!0),p=c+a,Object.prototype.hasOwnProperty.call(s,p))c=p;else{if(Object.prototype.hasOwnProperty.call(u,c)){if(c.charCodeAt(0)<256){for(e=0;e<h;e++)m<<=1,v==o-1?(v=0,d.push(n(m)),m=0):v++;for(t=c.charCodeAt(0),e=0;e<8;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}else{for(t=1,e=0;e<h;e++)m=m<<1|t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t=0;for(t=c.charCodeAt(0),e=0;e<16;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}0==--l&&(l=Math.pow(2,h),h++),delete u[c]}else for(t=s[c],e=0;e<h;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1;0==--l&&(l=Math.pow(2,h),h++),s[p]=f++,c=String(a)}if(""!==c){if(Object.prototype.hasOwnProperty.call(u,c)){if(c.charCodeAt(0)<256){for(e=0;e<h;e++)m<<=1,v==o-1?(v=0,d.push(n(m)),m=0):v++;for(t=c.charCodeAt(0),e=0;e<8;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}else{for(t=1,e=0;e<h;e++)m=m<<1|t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t=0;for(t=c.charCodeAt(0),e=0;e<16;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}0==--l&&(l=Math.pow(2,h),h++),delete u[c]}else for(t=s[c],e=0;e<h;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1;0==--l&&(l=Math.pow(2,h),h++)}for(t=2,e=0;e<h;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1;for(;;){if(m<<=1,v==o-1){d.push(n(m));break}v++}return d.join("")},decompress:function(r){return null==r?"":""==r?null:i._decompress(r.length,32768,function(o){return r.charCodeAt(o)})},_decompress:function(o,n,e){var t,i,s,u,a,p,c,l=[],f=4,h=4,d=3,m="",v=[],g={val:e(0),position:n,index:1};for(t=0;t<3;t+=1)l[t]=t;for(s=0,a=Math.pow(2,2),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;switch(s){case 0:for(s=0,a=Math.pow(2,8),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;c=r(s);break;case 1:for(s=0,a=Math.pow(2,16),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;c=r(s);break;case 2:return""}for(l[3]=c,i=c,v.push(c);;){if(g.index>o)return"";for(s=0,a=Math.pow(2,d),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;switch(c=s){case 0:for(s=0,a=Math.pow(2,8),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;l[h++]=r(s),c=h-1,f--;break;case 1:for(s=0,a=Math.pow(2,16),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;l[h++]=r(s),c=h-1,f--;break;case 2:return v.join("")}if(0==f&&(f=Math.pow(2,d),d++),l[c])m=l[c];else{if(c!==h)return null;m=i+i.charAt(0)}v.push(m),l[h++]=i+m.charAt(0),i=m,0==--f&&(f=Math.pow(2,d),d++)}}};return i}();

  function abs(u) {
    const s = String(u || '');
    if (!s) return '';
    if (s.indexOf('//') === 0) return 'https:' + s;
    if (/^https?:/i.test(s)) return s.replace(/^http:/i, 'https:');
    if (s.charAt(0) === '/') return BASE + s;
    return BASE + '/' + s;
  }
  async function fetchHtml(url, referer) {
    const headers = { Referer: referer || (BASE + '/'), Accept: 'text/html,*/*', Cookie: 'fromMobile=1' };
    return await ctx.getText(url, { headers: headers, timeout: 15000 });
  }
  function parseList(html) {
    const out = [];
    const seen = {};
    const re = /<a[^>]*class="(?:bcover|cover)"[^>]*>/g;
    let m;
    while ((m = re.exec(html))) {
      const tag = m[0];
      const hrefM = /href="([^"]+)"/i.exec(tag);
      if (!hrefM) continue;
      const idM = /\/comic\/(\d+)\//.exec(hrefM[1]);
      if (!idM) continue;
      const id = idM[1];
      if (seen[id]) continue;
      seen[id] = true;
      const rest = html.slice(m.index, m.index + 700);
      const imgM = /<img[^>]*src="([^"]*)"/i.exec(rest);
      const titleM = /title="([^"]*)"/i.exec(tag);
      const title = titleM ? titleM[1] : '';
      out.push({
        id: id,
        title: title || ('漫画 ' + id),
        cover: imgM ? abs(imgM[1]) : ('https://cf.mhgui.com/cpic/b/' + id + '.jpg'),
        author: '', description: '', tags: [],
      });
    }
    return out;
  }
  function decodeChapter(html) {
    const scripts = html.match(/<script[\s\S]*?<\/script>/g) || [];
    let code = '';
    for (let i = 0; i < scripts.length; i++) {
      if (scripts[i].indexOf('function(p,a,c,k,e,d)') >= 0) { code = scripts[i]; break; }
    }
    if (!code) throw new Error('漫画柜章节数据未找到');
    const m = /\}\(([\s\S]*?),(\d+),(\d+),'([A-Za-z0-9+/=]+)'/.exec(code);
    if (!m) throw new Error('漫画柜章节数据解析失败');
    const dictStr = LZString.decompressFromBase64(m[4]);
    const dict = String(dictStr || '').split('|');
    let p = m[1].replace(/\\'/g, "'");
    const a = Number(m[2]);
    let c = Number(m[3]);
    const e = function (n) {
      return (n < a ? '' : e(Math.floor(n / a))) + ((n = n % a) > 35 ? String.fromCharCode(n + 29) : n.toString(36));
    };
    while (c--) {
      if (dict[c]) p = p.replace(new RegExp('\\b' + e(c) + '\\b', 'g'), dict[c]);
    }
    const i = p.indexOf('{');
    const j = p.lastIndexOf('}');
    if (i < 0 || j <= i) throw new Error('漫画柜章节数据为空');
    return JSON.parse(p.slice(i, j + 1));
  }

  return {
    async search(keyword, page) {
      const url = BASE + '/s/' + encodeURIComponent(String(keyword || '')) + '.html';
      return parseList(await fetchHtml(url));
    },
    async hot(page) {
      if ((Number(page) || 1) > 1) return [];
      const html = await fetchHtml(BASE + '/rank/');
      const out = [];
      const re = /<td[^>]*class="rank-title"[^>]*><h5><a href="\/comic\/(\d+)\/">([^<]*)<\/a>/g;
      let m;
      while ((m = re.exec(html))) {
        out.push({ id: m[1], title: m[2].trim(), cover: 'https://cf.mhgui.com/cpic/b/' + m[1] + '.jpg', author: '', description: '', tags: [] });
      }
      return out;
    },
    async latest(page) {
      if ((Number(page) || 1) > 1) return [];
      return parseList(await fetchHtml(BASE + '/update/'));
    },
    async categories() {
      return CATS.map(function (c) { return { id: c[0], name: c[1] }; });
    },
    async category(id, page) {
      const p = Number(page) || 1;
      const url = BASE + '/list/' + encodeURIComponent(String(id)) + '/' + (p > 1 ? 'index_p' + p + '.html' : '');
      return parseList(await fetchHtml(url));
    },
    async chapters(mangaId, manga) {
      const bid = String(mangaId);
      const html = await fetchHtml(BASE + '/comic/' + bid + '/');
      const re = /<a[^>]*href="\/comic\/(\d+)\/(\d+)\.html"[^>]*>/g;
      const map = {};
      let m;
      while ((m = re.exec(html))) {
        if (m[1] !== bid) continue;
        const cid = m[2];
        const tag = m[0];
        const rest = html.slice(m.index, m.index + 500);
        const tm = /title="([^"]*)"/.exec(tag);
        let title = tm ? tm[1] : '';
        if (!title) {
          const inner = /^<a[^>]*>([^<]*)</.exec(rest);
          title = inner ? inner[1].trim() : '';
        }
        if (!map[cid] || (title && title.length > map[cid].length)) map[cid] = title || ('第' + cid + '话');
      }
      const list = Object.keys(map).sort(function (a, b) { return Number(a) - Number(b); }).map(function (cid, i) {
        return { id: cid, title: map[cid], number: i + 1, extra: { bid: bid } };
      });
      if (!list.length) throw new Error('漫画柜章节列表为空');
      return list;
    },
    async pages(chapterId, chapter) {
      const bid = chapter && chapter.extra && chapter.extra.bid;
      if (!bid) throw new Error('缺少书籍编号');
      const pageUrl = BASE + '/comic/' + bid + '/' + chapterId + '.html';
      const html = await fetchHtml(pageUrl);
      const data = decodeChapter(html);
      const files = Array.isArray(data.files) ? data.files : [];
      if (!files.length) throw new Error('漫画柜章节没有图片');
      const path = String(data.path || '');
      const sl = data.sl || {};
      const q = Object.keys(sl).map(function (k) { return k + '=' + encodeURIComponent(sl[k]); }).join('&');
      const host = HOSTS[0] || 'eu';
      const base = 'https://' + host + '.hamreus.com' + encodeURI(path);
      return files.map(function (f) {
        let u = base + encodeURIComponent(String(f));
        if (q) u += '?' + q;
        return { url: u, headers: { Referer: pageUrl } };
      });
    },
  };
}
export const MANHUAGUI_SCRIPT = 'return (' + manhuaguiSource.toString() + ')(ctx);';

/* ========================================================================== */
/*                                  看漫画                                     */
/* ========================================================================== */

function kanmanSource(ctx) {
  const BASE = 'https://m.kanman.com';
  const H = { Referer: BASE + '/', Accept: 'text/html,application/json,*/*' };

  async function fetchText(url) {
    try { return await ctx.getText(url, { headers: H, timeout: 15000 }); }
    catch (e) {
      await new Promise(function (r) { setTimeout(r, 500); });
      return await ctx.getText(url, { headers: H, timeout: 15000 });
    }
  }

  function parseList(html) {
    const out = [];
    const seen = {};
    const re = /<a[^>]*href="\/(\d+)\/?"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(html))) {
      const id = m[1];
      if (seen[id]) continue;
      const tag = m[0];
      const inner = m[2] || '';
      let title = '';
      const tm = /title="([^"]*)"/.exec(tag);
      if (tm) title = tm[1];
      if (!title) {
        const am = /alt="([^"]*)"/.exec(inner);
        if (am) title = am[1];
      }
      if (!title) title = inner.replace(/<[^>]+>/g, '').trim();
      if (!title || /登录|注册|下载|App|书架/i.test(title)) continue;
      const im = /<img[^>]*>/i.exec(inner);
      let cover = '';
      if (im) {
        const sm = /data-src="([^"]*)"/i.exec(im[0]) || /src="([^"]*)"/i.exec(im[0]);
        cover = sm ? sm[1] : '';
      }
      if (cover.indexOf('//') === 0) cover = 'https:' + cover;
      seen[id] = true;
      out.push({ id: id, title: title.trim(), cover: cover || ('https://image.yqmh.com/mh/' + id + '.jpg'), author: '', description: '', tags: [] });
    }
    return out;
  }

  return {
    async search(keyword, page) {
      const p = Number(page) || 1;
      const url = p <= 1 ? (BASE + '/top/all.html') : (BASE + '/top/all.html?page=' + p);
      const html = await fetchText(url);
      const list = parseList(html);
      const kw = String(keyword || '').trim();
      if (!kw) return list;
      return list.filter(function (c) { return String(c.title || '').indexOf(kw) >= 0; });
    },
    async hot(page) {
      const p = Number(page) || 1;
      const url = p <= 1 ? (BASE + '/top/all.html') : (BASE + '/top/all.html?page=' + p);
      return parseList(await fetchText(url));
    },
    async latest(page) { return this.hot(page); },
    async categories() { return [{ id: 'all', name: '排行榜' }]; },
    async category(id, page) { return this.hot(page); },
    async chapters(mangaId, manga) {
      const cid = String(mangaId).replace(/\D/g, '');
      if (!cid) throw new Error('看漫画：缺少漫画编号');
      const url = BASE + '/api/getchapterlist?comic_id=' + cid;
      const json = await ctx.getJSON(url, { headers: { Referer: BASE + '/' + cid + '/', Accept: 'application/json,*/*' }, timeout: 12000 });
      const list = (json && Array.isArray(json.data)) ? json.data.slice() : [];
      if (!list.length) throw new Error('看漫画：章节列表为空');
      list.sort(function (a, b) { return (a.order_num || 0) - (b.order_num || 0); });
      const out = [];
      const seen = {};
      list.forEach(function (ch) {
        const id = String(ch.chapter_newid || ch.chapter_id || '');
        if (!id || seen[id]) return;
        seen[id] = true;
        let name = String(ch.chapter_name || id).trim();
        if (ch.is_vip || (ch.price && Number(ch.price) > 0)) name = '[VIP] ' + name;
        out.push({ id: id, title: name, number: out.length + 1, extra: { comicId: cid } });
      });
      return out;
    },
    async pages(chapterId, chapter) {
      const cid = chapter && chapter.extra && chapter.extra.comicId;
      if (!cid) throw new Error('看漫画：缺少漫画编号');
      const url = BASE + '/api/getchapterinfov2?comic_id=' + encodeURIComponent(cid) + '&chapter_newid=' + encodeURIComponent(String(chapterId));
      const json = await ctx.getJSON(url, { headers: { Referer: BASE + '/' + cid + '/', Accept: 'application/json,*/*' }, timeout: 12000 });
      const cur = (json && json.data && json.data.current_chapter) || {};
      let images = Array.isArray(cur.chapter_img_list) ? cur.chapter_img_list.slice() : [];
      if (!images.length) throw new Error('看漫画：本章节没有图片（可能是 VIP 章节）');
      images = images.map(function (u) {
        let s = String(u || '');
        if (s.indexOf('//') === 0) s = 'https:' + s;
        return s;
      }).filter(function (u) { return /^https?:\/\//i.test(u); });
      if (!images.length) throw new Error('看漫画：本章节没有可用图片');
      return images.map(function (u) { return { url: u, headers: { Referer: BASE + '/' } }; });
    },
  };
}
export const KANMAN_SCRIPT = 'return (' + kanmanSource.toString() + ')(ctx);';

/* ========================================================================== */
/*                                   再漫画                                     */
/* ========================================================================== */

function zaimanhuaSource(ctx) {
  const BASE = 'https://v4api.zaimanhua.com';
  const H = { authorization: 'Bearer ', Accept: 'application/json,*/*' };
  const THEMES = [
    ['0', '全部'], ['4', '冒险'], ['5', '欢乐向'], ['6', '格斗'], ['7', '科幻'], ['8', '爱情'], ['9', '侦探'],
    ['10', '竞技'], ['11', '魔法'], ['12', '神鬼'], ['13', '校园'], ['14', '惊悚'], ['16', '其他'], ['17', '四格'],
    ['3245', '悬疑'], ['3246', '纯爱'], ['3248', '热血'], ['3250', '历史'], ['3251', '战争'], ['3252', '萌系'],
    ['3253', '宅系'], ['3254', '治愈'], ['3255', '励志'], ['3324', '武侠'], ['3325', '机战'], ['3328', '职场'],
    ['5806', '魔幻'], ['5848', '奇幻'], ['7568', '搞笑'], ['23388', '仙侠'],
  ];
  function mapComic(c) {
    if (!c) return null;
    const id = String((c.comic_id && c.comic_id !== '0') ? c.comic_id : (c.id || ''));
    if (!id || id === '0') return null;
    return {
      id: id,
      title: String(c.title || c.name || ('再漫画 ' + id)),
      author: String(c.authors || ''),
      cover: String(c.cover || ''),
      description: String(c.description || c.last_update_chapter_name || c.last_name || ''),
      tags: String(c.types || '').split('/').filter(Boolean),
    };
  }
  function toList(data) {
    const arr = Array.isArray(data) ? data : (data && Array.isArray(data.list) ? data.list : (data && Array.isArray(data.comicList) ? data.comicList : []));
    return arr.map(mapComic).filter(Boolean);
  }

  return {
    async search(keyword, page) {
      const kw = String(keyword || '').trim();
      const p = Number(page) || 1;
      // 官方搜索接口当前返回的多是已下架旧书（详情会报“漫画不存在”），这里改为在更新列表里按标题/作者过滤
      const url = BASE + '/app/v1/comic/update/list/0/' + p;
      const json = await ctx.getJSON(url, { headers: H, timeout: 12000 });
      const list = toList(json && json.data);
      if (!kw) return list;
      return list.filter(function (c) {
        return String(c.title || '').indexOf(kw) >= 0 || String(c.author || '').indexOf(kw) >= 0;
      });
    },
    async hot(page) {
      const p = Number(page) || 1;
      const url = BASE + '/app/v1/comic/rank/list?page=' + p + '&rank_type=0&by_time=0';
      try {
        const json = await ctx.getJSON(url, { headers: H, timeout: 12000 });
        return toList(json && json.data);
      } catch (e) {
        return this.latest(p);
      }
    },
    async latest(page) {
      const p = Number(page) || 1;
      const url = BASE + '/app/v1/comic/update/list/0/' + p;
      const json = await ctx.getJSON(url, { headers: H, timeout: 12000 });
      return toList(json && json.data);
    },
    async categories() {
      return THEMES.map(function (t) { return { id: t[0], name: t[1] }; });
    },
    async category(id, page) {
      const p = Number(page) || 1;
      const url = BASE + '/app/v1/comic/filter/list?status=0&theme=' + encodeURIComponent(String(id || '0')) + '&zone=0&cate=0&sortType=1&page=' + p + '&size=20';
      const json = await ctx.getJSON(url, { headers: H, timeout: 12000 });
      return toList(json && json.data);
    },
    async chapters(mangaId, manga) {
      const id = String(mangaId);
      const url = BASE + '/app/v1/comic/detail/' + encodeURIComponent(id) + '?channel=android';
      const json = await ctx.getJSON(url, { headers: H, timeout: 12000 });
      const data = (json && json.data && json.data.data) || {};
      const groups = Array.isArray(data.chapters) ? data.chapters : [];
      const out = [];
      const seen = {};
      groups.forEach(function (g) {
        const arr = Array.isArray(g && g.data) ? g.data.slice().reverse() : [];
        arr.forEach(function (ch) {
          const cid = String((ch && ch.chapter_id) !== undefined ? ch.chapter_id : '');
          if (!cid || seen[cid]) return;
          seen[cid] = true;
          let title = String((ch && (ch.chapter_title || ch.chapter_name)) || ('第' + (out.length + 1) + '话')).trim();
          if (g && g.title && groups.length > 1) title = String(g.title) + ' · ' + title;
          out.push({ id: cid, title: title, number: out.length + 1, extra: { comicId: id } });
        });
      });
      if (!out.length) throw new Error('再漫画：章节列表为空');
      return out;
    },
    async pages(chapterId, chapter) {
      const cid = chapter && chapter.extra && chapter.extra.comicId;
      if (!cid) throw new Error('再漫画：缺少漫画编号');
      const url = BASE + '/app/v1/comic/chapter/' + encodeURIComponent(cid) + '/' + encodeURIComponent(String(chapterId));
      const json = await ctx.getJSON(url, { headers: H, timeout: 12000 });
      const data = (json && json.data && json.data.data) || {};
      let images = Array.isArray(data.page_url_hd) && data.page_url_hd.length ? data.page_url_hd : (Array.isArray(data.page_url) ? data.page_url : []);
      if (!images.length) throw new Error('再漫画：本章节没有图片');
      return images.filter(Boolean).map(function (u) { return { url: String(u), headers: { Referer: BASE + '/' } }; });
    },
  };
}
export const ZAIMANHUA_SCRIPT = 'return (' + zaimanhuaSource.toString() + ')(ctx);';

/* ========================================================================== */
/*                                   动漫屋                                     */
/* ========================================================================== */

function dm5Source(ctx) {
  const BASE = 'https://m.dm5.com';
  const H = { Referer: BASE + '/', Accept: 'text/html,*/*' };

  function parseList(html) {
    const out = [];
    const seen = {};
    const re = /<a[^>]*href="[^"]*?(manhua-[^"\/]+)[^"]*"[^>]*>/g;
    let m;
    while ((m = re.exec(html))) {
      const id = m[1];
      if (seen[id]) continue;
      const tag = m[0];
      const rest = html.slice(m.index, m.index + 600);
      const imgM = /<img[^>]*>/i.exec(rest);
      let cover = '';
      if (imgM) {
        const sm = /data-src="([^"]*)"/i.exec(imgM[0]) || /src="([^"]*)"/i.exec(imgM[0]);
        cover = sm ? sm[1] : '';
      }
      let title = '';
      const tm = /title="([^"]*)"/.exec(tag);
      if (tm) title = tm[1];
      if (!title && imgM) { const am = /alt="([^"]*)"/i.exec(imgM[0]); if (am) title = am[1]; }
      if (!title) {
        const inner = /^<a[^>]*>([\s\S]*?)<\/a>/.exec(rest);
        if (inner) title = inner[1].replace(/<[^>]+>/g, '').trim();
      }
      if (!title) continue;
      if (cover.indexOf('//') === 0) cover = 'https:' + cover;
      /* 在 m.dm5.com 链接为相对或绝对；用 title 取标题即可 */
      seen[id] = true;
      out.push({ id: id, title: title.trim(), cover: cover, author: '', description: '', tags: [] });
    }
    return out;
  }
  function unpackImgs(html) {
    let m = />eval\(([\s\S]*?)\)\s*<\/script>/.exec(html);
    if (!m) m = /eval\((function\(p,a,c,k,e,d\)\{[\s\S]*?\})\)/.exec(html);
    if (!m) throw new Error('动漫屋章节数据未找到');
    const fn = new Function('var newImgs; var jseval = (' + m[1] + '); eval(jseval); return newImgs;');
    const imgs = fn();
    if (!Array.isArray(imgs) || !imgs.length) throw new Error('动漫屋章节解析失败');
    return imgs.filter(function (u) { return typeof u === 'string' && /^https?:/i.test(u); });
  }

  return {
    async search(keyword, page) {
      const p = Number(page) || 1;
      const url = BASE + '/search?title=' + encodeURIComponent(String(keyword || '')) + '&language=1&page=' + p;
      return parseList(await ctx.getText(url, { headers: H, timeout: 15000 }));
    },
    async hot(page) {
      const p = Number(page) || 1;
      const url = p <= 1 ? (BASE + '/') : (BASE + '/update/?page=' + p);
      return parseList(await ctx.getText(url, { headers: H, timeout: 15000 }));
    },
    async latest(page) { return this.hot(page); },
    async categories() { return [{ id: 'all', name: '动漫屋' }]; },
    async category(id, page) { return this.hot(page); },
    async chapters(mangaId, manga) {
      let id = String(mangaId);
      if (id.indexOf('manhua-') !== 0) id = 'manhua-' + id;
      const html = await ctx.getText(BASE + '/' + id + '/', { headers: H, timeout: 15000 });
      const map = {};
      const re = /<a[^>]*href="[^"]*\/m(\d+)\/?"[^>]*>/g;
      let m;
      while ((m = re.exec(html))) {
        const ep = m[1];
        if (map[ep]) continue;
        const tag = m[0];
        const rest = html.slice(m.index, m.index + 400);
        let title = '';
        const tm = /title="([^"]*)"/.exec(tag);
        if (tm) title = tm[1];
        if (!title) {
          const inner = /^<a[^>]*>([^<]*)</.exec(rest);
          title = inner ? inner[1].trim() : '';
        }
        map[ep] = title || ('第' + ep + '话');
      }
      const list = Object.keys(map).sort(function (a, b) { return Number(a) - Number(b); }).map(function (ep, i) {
        return { id: ep, title: map[ep], number: i + 1 };
      });
      if (!list.length) throw new Error('动漫屋：章节列表为空');
      return list;
    },
    async pages(chapterId, chapter) {
      const url = BASE + '/m' + String(chapterId) + '/';
      const html = await ctx.getText(url, { headers: H, timeout: 15000 });
      const imgs = unpackImgs(html);
      return imgs.map(function (u) { return { url: u, headers: { Referer: BASE + '/' } }; });
    },
  };
}
export const DM5_SCRIPT = 'return (' + dm5Source.toString() + ')(ctx);';

/* ========================================================================== */
/*                                Mangabz 漫画                                 */
/* ========================================================================== */

function mangabzSource(ctx) {
  const BASE = 'https://www.mangabz.com';
  const UA = 'Mozilla/5.0 (Linux; Android 12; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
  function H(ref) {
    return {
      'User-Agent': UA,
      Accept: 'text/html,application/json,*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: ref || (BASE + '/'),
    };
  }
  function unesc(s) {
    return String(s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').trim();
  }
  async function getHtml(url) { return await ctx.getText(url, { headers: H(), timeout: 15000 }); }
  async function postJson(url, body, referer) {
    const headers = H(referer);
    headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    headers['X-Requested-With'] = 'XMLHttpRequest';
    const text = await ctx.getText(url, { method: 'POST', headers: headers, body: body, timeout: 15000 });
    return JSON.parse(text);
  }
  function unpackImgs(html) {
    const scripts = html.match(/<script[^>]*>[\s\S]*?<\/script>/gi) || [];
    for (let i = 0; i < scripts.length; i++) {
      let inner = scripts[i].replace(/^<script[^>]*>/i, '').replace(/<\/script>\s*$/i, '');
      if (inner.indexOf('eval(function(p,a,c,k,e,d)') < 0) continue;
      let expr = inner.trim();
      if (expr.indexOf('eval(') === 0) expr = expr.slice(5);
      expr = expr.replace(/\)\s*;?\s*$/, '');
      try {
        const fn = new Function('var newImgs; var jseval = (' + expr + '); eval(jseval); return newImgs;');
        const arr = fn();
        if (Array.isArray(arr) && arr.length) {
          return arr.filter(function (u) { return typeof u === 'string' && /^https?:/i.test(u); });
        }
      } catch (e) { /* try next */ }
    }
    throw new Error('Mangabz：章节图片解析失败');
  }
  function parseSearch(html) {
    const out = []; const seen = {};
    const re = /<a[^>]*class="manga-item"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(html))) {
      const tag = m[0];
      const hm = /href="([^"]+)"/.exec(tag);
      if (!hm) continue;
      const im = /\/(\d+bz)\//.exec(hm[1]);
      if (!im) continue;
      const id = im[1];
      if (seen[id]) continue; seen[id] = true;
      const inner = m[1];
      const coverM = /<img[^>]*src="([^"]+)"/.exec(inner);
      const titleM = /manga-item-title">([\s\S]*?)<\/p>/.exec(inner);
      const authorM = /manga-item-subtitle">作者：([\s\S]*?)<\/p>/.exec(inner);
      const descM = /manga-item-content">([\s\S]*?)<\/p>/.exec(inner);
      out.push({
        id: id,
        title: unesc(titleM ? titleM[1] : '') || ('漫画 ' + id),
        author: unesc(authorM ? authorM[1] : ''),
        cover: coverM ? coverM[1] : '',
        description: unesc(descM ? descM[1] : ''),
        tags: [],
      });
    }
    return out;
  }
  function parseList(html) {
    const out = []; const seen = {};
    const parts = html.split('<div class="manga-i-list-item"').slice(1);
    parts.forEach(function (b) {
      const hm = /href="\/(\d+bz)\/?"/.exec(b);
      if (!hm) return;
      const id = hm[1];
      if (seen[id]) return; seen[id] = true;
      const im = /<img[^>]*src="([^"]+)"/.exec(b);
      const tm = /manga-i-list-title">([\s\S]*?)<\/p>/.exec(b);
      const dm = /manga-i-list-subtitle">([\s\S]*?)<\/p>/.exec(b);
      out.push({
        id: id, title: unesc(tm ? tm[1] : '') || ('漫画 ' + id), author: '',
        cover: im ? im[1] : '', description: unesc(dm ? dm[1] : ''), tags: [],
      });
    });
    return out;
  }
  function mapJsonItem(it) {
    if (!it) return null;
    let id = String(it.UrlKey || it.Url || it.ID || '');
    const m = /\/(\d+bz)\//.exec(id) || /^(\d+bz)$/.exec(id);
    if (m) id = m[1];
    if (!id) return null;
    return {
      id: id,
      title: unesc(it.Title || '') || ('漫画 ' + id),
      author: Array.isArray(it.Author) ? it.Author.join(' / ') : String(it.Author || ''),
      cover: String(it.ShowPicUrlB || it.BigPic || it.Pic || it.ShowConver || ''),
      description: unesc(it.Content || ''),
      tags: Array.isArray(it.TagList) ? it.TagList.map(String) : [],
    };
  }
  async function listPosts(tagId, sort, page) {
    const p = Number(page) || 1;
    const body = 'action=getclasscomics&pageindex=' + p + '&pagesize=21&tagid=' + encodeURIComponent(String(tagId || 0))
      + '&status=0&sort=' + encodeURIComponent(String(sort || 10));
    const j = await postJson(BASE + '/mangabz.ashx?d=' + Date.now(), body, BASE + '/manga-list/');
    const items = (j && (j.UpdateComicItems || j.items)) || [];
    return items.map(mapJsonItem).filter(Boolean);
  }
  return {
    async search(keyword, page) {
      const kw = String(keyword || '').trim();
      const p = Number(page) || 1;
      if (!kw) return await listPosts('0', '10', p);
      if (p <= 1) return parseSearch(await getHtml(BASE + '/search?title=' + encodeURIComponent(kw)));
      const body = 't=3&pageindex=' + p + '&pagesize=12&f=0&title=' + encodeURIComponent(kw);
      const arr = await postJson(BASE + '/pager.ashx?d=' + Date.now(), body, BASE + '/search?title=' + encodeURIComponent(kw));
      return (Array.isArray(arr) ? arr : []).map(mapJsonItem).filter(Boolean);
    },
    async hot(page) { return await listPosts('0', '10', page); },
    async latest(page) { return await listPosts('0', '2', page); },
    async categories() {
      const html = await getHtml(BASE + '/manga-list/');
      const out = [{ id: '0', name: '全部' }];
      const re = /<a href="\/manga-list-(\d+)-0-10\/"[^>]*>([\s\S]*?)<\/a>/g;
      let m;
      while ((m = re.exec(html))) {
        const id = m[1]; const name = unesc(m[2]);
        if (name && !out.some(function (x) { return x.id === id; })) out.push({ id: id, name: name });
      }
      return out;
    },
    async category(id, page) { return await listPosts(id || '0', '10', page); },
    async chapters(mangaId, manga) {
      let id = String(mangaId || '').replace(/^\/+|\/+$/g, '');
      if (/^\d+$/.test(id)) id = id + 'bz';
      const html = await getHtml(BASE + '/' + id + '/');
      const re = /<a[^>]*href="\/m(\d+)\/"[^>]*>([\s\S]*?)<\/a>/g;
      const map = {}; const order = [];
      let m;
      while ((m = re.exec(html))) {
        const cid = m[1];
        let title = unesc(m[2]);
        if (!title) { const tm = /title="([^"]*)"/.exec(m[0]); if (tm) title = unesc(tm[1]); }
        if (!title) title = '第' + cid + '话';
        if (!map[cid]) { map[cid] = title; order.push(cid); }
      }
      const out = order.map(function (cid, i) { return { id: cid, title: map[cid], number: i + 1, _i: i }; });
      out.sort(function (a, b) {
        const na = parseFloat(String(a.title).replace(/[^\d.]/g, ''));
        const nb = parseFloat(String(b.title).replace(/[^\d.]/g, ''));
        if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
        return a._i - b._i;
      });
      if (!out.length) throw new Error('Mangabz：章节列表为空');
      return out.map(function (c, i) { return { id: c.id, title: c.title, number: i + 1 }; });
    },
    async pages(chapterId, chapter) {
      const html = await getHtml(BASE + '/m' + String(chapterId) + '/');
      const imgs = unpackImgs(html);
      if (!imgs.length) throw new Error('Mangabz：本章节没有图片');
      return imgs.map(function (u) { return { url: u, headers: { Referer: BASE + '/' } }; });
    },
  };
}
export const MANGABZ_SCRIPT = 'return (' + mangabzSource.toString() + ')(ctx);';

/* ========================================================================== */
/*                                  漫画人                                     */
/* ========================================================================== */

function manhuarenSource(ctx) {
  const BASE = 'https://www.manhuaren.com';
  const UA = 'Mozilla/5.0 (Linux; Android 12; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
  function H(ref) {
    return {
      'User-Agent': UA,
      Accept: 'text/html,application/json,*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: ref || (BASE + '/'),
    };
  }
  function unesc(s) {
    return String(s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').trim();
  }
  async function getHtml(url) { return await ctx.getText(url, { headers: H(), timeout: 15000 }); }
  async function postJson(url, body, referer) {
    const headers = H(referer);
    headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    headers['X-Requested-With'] = 'XMLHttpRequest';
    const text = await ctx.getText(url, { method: 'POST', headers: headers, body: body, timeout: 15000 });
    return JSON.parse(text);
  }
  function unpackImgs(html) {
    const scripts = html.match(/<script[^>]*>[\s\S]*?<\/script>/gi) || [];
    for (let i = 0; i < scripts.length; i++) {
      let inner = scripts[i].replace(/^<script[^>]*>/i, '').replace(/<\/script>\s*$/i, '');
      if (inner.indexOf('eval(function(p,a,c,k,e,d)') < 0) continue;
      let expr = inner.trim();
      if (expr.indexOf('eval(') === 0) expr = expr.slice(5);
      expr = expr.replace(/\)\s*;?\s*$/, '');
      try {
        const fn = new Function('var newImgs; var jseval = (' + expr + '); eval(jseval); return newImgs;');
        const arr = fn();
        if (Array.isArray(arr) && arr.length) {
          return arr.filter(function (u) { return typeof u === 'string' && /^https?:/i.test(u); });
        }
      } catch (e) { /* try next */ }
    }
    throw new Error('漫画人：章节图片解析失败');
  }
  function normalizeId(href) {
    return String(href || '').split('?')[0].split('#')[0].replace(/^\/+|\/+$/g, '');
  }
  function parseSearch(html) {
    const out = []; const seen = {};
    const re = /<div class="book-list-cover">[\s\S]*?<a href="([^"]+)"[^>]*>[\s\S]*?<img[^>]*src="([^"]+)"[\s\S]*?<p class="book-list-info-title">([\s\S]*?)<\/p>/g;
    let m;
    while ((m = re.exec(html))) {
      const id = normalizeId(m[1]);
      if (!id || seen[id]) continue; seen[id] = true;
      out.push({ id: id, title: unesc(m[3]) || id, author: '', cover: m[2], description: '', tags: [] });
    }
    return out;
  }
  function parseList(html) {
    const out = []; const seen = {};
    const re = /<div class="manga-list-2-cover">\s*<a href="([^"]+)"[^>]*>[\s\S]*?<img[^>]*src="([^"]+)"[\s\S]*?<p class="manga-list-2-title">[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(html))) {
      const id = normalizeId(m[1]);
      if (!id || seen[id]) continue; seen[id] = true;
      out.push({ id: id, title: unesc(m[3]) || id, author: '', cover: m[2], description: '', tags: [] });
    }
    return out;
  }
  async function listPage(id, page) {
    const p = Number(page) || 1;
    let path = '/manhua-list';
    if (id && id !== 'all') path += '-' + id;
    if (p > 1) path += '-p' + p;
    try {
      return parseList(await getHtml(BASE + path + '/'));
    } catch (e) {
      return [];
    }
  }
  return {
    async search(keyword, page) {
      const kw = String(keyword || '').trim();
      const p = Number(page) || 1;
      if (!kw) return await listPage('all', p);
      if (p <= 1) return parseSearch(await getHtml(BASE + '/search?title=' + encodeURIComponent(kw) + '&language=1'));
      const body = 't=7&pageindex=' + p + '&f=0&title=' + encodeURIComponent(kw);
      const arr = await postJson(BASE + '/pagerdata.ashx?d=' + Date.now(), body, BASE + '/search?title=' + encodeURIComponent(kw) + '&language=1');
      const out = []; const seen = {};
      (Array.isArray(arr) ? arr : []).forEach(function (it) {
        if (!it) return;
        const id = normalizeId(it.Url || '');
        if (!id || seen[id]) return; seen[id] = true;
        out.push({ id: id, title: unesc(it.Title || '') || id, author: '', cover: String(it.Pic || ''), description: unesc(it.Content || ''), tags: [] });
      });
      return out;
    },
    async hot(page) { return await listPage('all', page); },
    async latest(page) { return await listPage('s2', page); },
    async categories() {
      return [
        { id: 'all', name: '最热门' }, { id: 's2', name: '最近更新' },
        { id: 'st1', name: '连载中' }, { id: 'st2', name: '已完结' },
      ];
    },
    async category(id, page) { return await listPage(id || 'all', page); },
    async chapters(mangaId, manga) {
      const id = normalizeId(mangaId);
      const html = await getHtml(BASE + '/' + id + '/');
      const map = {}; const order = [];
      let re = /<a[^>]*href="\/m(\d+)\/"[^>]*class="chapteritem[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
      let m;
      while ((m = re.exec(html))) {
        const cid = m[1];
        let title = unesc(m[2]);
        if (!title) { const tm = /title="([^"]*)"/.exec(m[0]); if (tm) title = unesc(tm[1]); }
        if (!title) title = '第' + cid + '话';
        if (!map[cid]) { map[cid] = title; order.push(cid); }
      }
      if (!order.length) {
        re = /<a[^>]*href="\/m(\d+)\/"[^>]*>([\s\S]*?)<\/a>/g;
        while ((m = re.exec(html))) {
          const cid = m[1];
          const title = unesc(m[2]) || ('第' + cid + '话');
          if (!map[cid]) { map[cid] = title; order.push(cid); }
        }
      }
      if (!order.length) throw new Error('漫画人：章节列表为空');
      const rev = order.slice().reverse();
      return rev.map(function (cid, i) { return { id: cid, title: map[cid], number: i + 1 }; });
    },
    async pages(chapterId, chapter) {
      const html = await getHtml(BASE + '/m' + String(chapterId) + '/');
      const imgs = unpackImgs(html);
      if (!imgs.length) throw new Error('漫画人：本章节没有图片');
      return imgs.map(function (u) { return { url: u, headers: { Referer: BASE + '/' } }; });
    },
  };
}
export const MANHUAREN_SCRIPT = 'return (' + manhuarenSource.toString() + ')(ctx);';

/* ========================================================================== */
/*                                 绅士漫画                                    */
/* ========================================================================== */

function wnacgSource(ctx) {
  const BASE = 'https://www.wnacg.com';
  const UA = 'Mozilla/5.0 (Linux; Android 12; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
  function H(ref) {
    return {
      'User-Agent': UA,
      Accept: 'text/html,application/json,*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: ref || (BASE + '/'),
    };
  }
  function unesc(s) {
    return String(s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').trim();
  }
  function abs(u) {
    const s = String(u || '');
    if (!s) return '';
    if (s.indexOf('//') === 0) return 'https:' + s;
    if (/^https?:/i.test(s)) return s;
    if (s.charAt(0) === '/') return BASE + s;
    return BASE + '/' + s;
  }
  async function getHtml(url) { return await ctx.getText(url, { headers: H(), timeout: 15000 }); }
  function parseList(html) {
    const out = []; const seen = {};
    const parts = html.split('<a class="ImgA').slice(1);
    parts.forEach(function (b) {
      const hm = /href="\/photos-index-aid-(\d+)\.html"/.exec(b);
      if (!hm) return;
      const id = hm[1];
      if (seen[id]) return; seen[id] = true;
      const im = /<img[^>]*src="([^"]+)"/.exec(b);
      let title = '';
      const inside = b.slice(0, Math.max(0, b.indexOf('</a>')));
      const sm = /<span[^>]*>([\s\S]*?)<\/span>/.exec(inside);
      if (sm) title = unesc(sm[1]);
      if (!title) { const tm = /class="txtA"[^>]*>([\s\S]*?)<\/a>/.exec(b); if (tm) title = unesc(tm[1]); }
      out.push({ id: id, title: title || ('绅士漫画 ' + id), author: '', cover: im ? abs(im[1]) : '', description: '', tags: [] });
    });
    return out;
  }
  return {
    async search(keyword, page) {
      const p = Number(page) || 1;
      const kw = String(keyword || '').trim();
      if (!kw) return parseList(await getHtml(BASE + '/'));
      const url = BASE + '/search/?q=' + encodeURIComponent(kw) + (p > 1 ? '&p=' + p : '');
      return parseList(await getHtml(url));
    },
    async hot(page) {
      const p = Number(page) || 1;
      const url = p <= 1 ? BASE + '/' : (BASE + '/albums-index-page-' + p + '.html');
      try { return parseList(await getHtml(url)); } catch (e) { return []; }
    },
    async latest(page) {
      const p = Number(page) || 1;
      const url = p <= 1 ? BASE + '/albums.html' : (BASE + '/albums-index-page-' + p + '.html');
      try { return parseList(await getHtml(url)); } catch (e) { return []; }
    },
    async categories() {
      try {
        const html = await getHtml(BASE + '/');
        const out = []; const seen = {};
        const re = /href="\/albums-index-cate-(\d+)\.html"[^>]*title="([^"]*)"/g;
        let m;
        while ((m = re.exec(html))) {
          const id = m[1]; const name = unesc(m[2]);
          if (name && !seen[id]) { seen[id] = true; out.push({ id: id, name: name }); }
        }
        if (out.length) return out;
      } catch (e) { /* fallback */ }
      return [{ id: '5', name: '同人志' }, { id: '6', name: '單行本' }, { id: '7', name: '雜誌·短篇' }];
    },
    async category(id, page) {
      const p = Number(page) || 1;
      const url = BASE + '/albums-index-cate-' + encodeURIComponent(String(id)) + '.html' + (p > 1 ? '?page=' + p : '');
      try { return parseList(await getHtml(url)); } catch (e) { return []; }
    },
    async chapters(mangaId, manga) {
      const aid = String(mangaId || '').replace(/\D/g, '');
      if (!aid) throw new Error('绅士漫画：缺少画廊编号');
      return [{ id: aid, title: '全本', number: 1 }];
    },
    async pages(chapterId, chapter) {
      const aid = String(chapterId || '').replace(/\D/g, '');
      if (!aid) throw new Error('绅士漫画：缺少画廊编号');
      const html = await getHtml(BASE + '/photos-item-aid-' + aid + '.html');
      const m = /mReader\.initData\(\s*(\{[\s\S]*?\})\s*\)/.exec(html);
      if (!m) throw new Error('绅士漫画：章节图片解析失败');
      const raw = m[1].replace(/,\s*([\]}])/g, '$1');
      let data;
      try { data = JSON.parse(raw); } catch (e) { throw new Error('绅士漫画：章节数据不是合法 JSON'); }
      const urls = Array.isArray(data && data.page_url) ? data.page_url : [];
      if (!urls.length) throw new Error('绅士漫画：本章节没有图片');
      return urls.filter(Boolean).map(function (u) { return { url: abs(u), headers: { Referer: BASE + '/' } }; });
    },
  };
}
export const WNACG_SCRIPT = 'return (' + wnacgSource.toString() + ')(ctx);';

/* ========================================================================== */
/*                             Nhentai (镜像站)                                */
/* ========================================================================== */

function nhentaiSource(ctx) {
  const BASE = 'https://nhentai.xxx';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  function H(ref) {
    return {
      'User-Agent': UA,
      Accept: 'text/html,application/json,*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      Referer: ref || (BASE + '/'),
    };
  }
  function unesc(s) {
    return String(s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').trim();
  }
  async function getHtml(url) { return await ctx.getText(url, { headers: H(), timeout: 20000 }); }
  function parseList(html) {
    const out = []; const seen = {};
    const parts = html.split('<div class="gallery_item"').slice(1);
    parts.forEach(function (b) {
      const hm = /<a href="\/g\/(\d+)\/?"/.exec(b);
      if (!hm) return;
      const id = hm[1];
      if (seen[id]) return; seen[id] = true;
      let cover = '';
      const im = /<img[^>]*>/.exec(b);
      if (im) {
        const dm = /data-src="([^"]+)"/.exec(im[0]);
        const sm = /src="([^"]+)"/.exec(im[0]);
        cover = dm ? dm[1] : (sm && !/^data:/.test(sm[1]) ? sm[1] : '');
      }
      const cm = /<div class="caption">([\s\S]*?)<\/div>/.exec(b);
      let title = unesc(cm ? cm[1] : '');
      if (!title) { const tm = /title="([^"]*)"/.exec(hm[0]); if (tm) title = unesc(tm[1]); }
      out.push({ id: id, title: title || ('Nhentai ' + id), author: '', cover: cover, description: '', tags: [] });
    });
    return out;
  }
  async function listed(page) {
    const p = Number(page) || 1;
    const url = p <= 1 ? (BASE + '/') : (BASE + '/search/?key=&page=' + p);
    return parseList(await getHtml(url));
  }
  return {
    async search(keyword, page) {
      const kw = String(keyword || '').trim();
      const p = Number(page) || 1;
      if (!kw) return await listed(p);
      const url = BASE + '/search/?key=' + encodeURIComponent(kw) + (p > 1 ? '&page=' + p : '');
      return parseList(await getHtml(url));
    },
    async hot(page) { return await listed(page); },
    async latest(page) { return await listed(page); },
    async categories() { return [{ id: 'all', name: '全部' }]; },
    async category(id, page) { return await listed(page); },
    async chapters(mangaId, manga) {
      const id = String(mangaId || '').replace(/\D/g, '');
      if (!id) throw new Error('Nhentai：缺少画廊编号');
      return [{ id: id, title: '全本', number: 1 }];
    },
    async pages(chapterId, chapter) {
      const id = String(chapterId || '').replace(/\D/g, '');
      const gal = await getHtml(BASE + '/g/' + id + '/');
      const re = /<a href="\/g\/(\d+)\/(\d+)\/"[^>]*>\s*<img[^>]*>/g;
      const thumbs = {}; const nums = [];
      let m;
      while ((m = re.exec(gal))) {
        const n = Number(m[2]);
        const tag = m[0];
        const dm = /data-src="([^"]+)"/.exec(tag);
        const sm = /src="([^"]+)"/.exec(tag);
        const thumb = dm ? dm[1] : (sm && !/^data:/.test(sm[1]) ? sm[1] : '');
        if (!thumb || !n || thumbs[n]) continue;
        thumbs[n] = thumb; nums.push(n);
      }
      if (!nums.length) throw new Error('Nhentai：画廊没有图片');
      nums.sort(function (a, b) { return a - b; });
      let ext = 'webp';
      try {
        const p1 = await getHtml(BASE + '/g/' + id + '/1/');
        const im = /<img[^>]*id="fimg"[^>]*>/i.exec(p1);
        if (im) {
          const u = (/data-src="([^"]+)"/.exec(im[0]) || /src="([^"]+)"/.exec(im[0]) || [])[1] || '';
          const em = /\.([a-z0-9]+)(?:\?|$)/i.exec(u);
          if (em) ext = em[1].toLowerCase();
        }
      } catch (e) { /* default webp */ }
      const pages = [];
      nums.forEach(function (n) {
        const t = thumbs[n];
        const full = t.replace(/(\d+)t\.[a-z0-9]+(\?.*)?$/i, '$1.' + ext);
        if (full && !/^data:/.test(full)) pages.push({ url: full, headers: { Referer: BASE + '/' } });
      });
      if (!pages.length) throw new Error('Nhentai：图片地址解析失败');
      return pages;
    },
  };
}
export const NHENTAI_SCRIPT = 'return (' + nhentaiSource.toString() + ')(ctx);';

/* ========================================================================== */
/*                                 E-Hentai                                    */
/* ========================================================================== */

function ehentaiSource(ctx) {
  const BASE = 'https://e-hentai.org';
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  function H(ref) {
    return {
      'User-Agent': UA,
      Accept: 'text/html,*/*',
      'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
      Referer: ref || (BASE + '/'),
    };
  }
  function unesc(s) {
    return String(s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').trim();
  }
  async function getHtml(url) { return await ctx.getText(url, { headers: H(), timeout: 20000 }); }
  function parseList(html) {
    const out = []; const seen = {};
    const rows = html.split('<tr').slice(1);
    rows.forEach(function (row) {
      const gm = /<a href="https:\/\/e-hentai\.org\/g\/(\d+)\/([0-9a-f]+)\/"[^>]*>\s*<div class="glink">([\s\S]*?)<\/div>/.exec(row);
      if (!gm) return;
      const id = 'g/' + gm[1] + '/' + gm[2];
      if (seen[id]) return; seen[id] = true;
      const im = /<img[^>]*src="([^"]+)"/.exec(row);
      out.push({ id: id, title: unesc(gm[3]) || ('E-Hentai ' + gm[1]), author: '', cover: im ? im[1] : '', description: '', tags: [] });
    });
    return out;
  }
  async function listPage(page, kw) {
    const p = Number(page) || 1;
    let url = BASE + '/';
    if (kw) {
      url += '?f_search=' + encodeURIComponent(kw) + (p > 1 ? '&page=' + (p - 1) : '');
    } else if (p > 1) {
      url += '?page=' + (p - 1);
    }
    return parseList(await getHtml(url));
  }
  function pageLinksOf(html, out) {
    const re = /href="(https:\/\/e-hentai\.org\/s\/[^"]+)"/g;
    let m;
    while ((m = re.exec(html))) {
      const u = m[1].replace(/&amp;/g, '&');
      if (out.indexOf(u) < 0) out.push(u);
    }
  }
  return {
    async search(keyword, page) { return await listPage(page, String(keyword || '').trim()); },
    async hot(page) { return await listPage(page, ''); },
    async latest(page) { return await listPage(page, ''); },
    async categories() { return [{ id: 'all', name: '全部' }]; },
    async category(id, page) { return await listPage(page, ''); },
    async chapters(mangaId, manga) {
      const gid = String(mangaId || '').replace(/^\/+|\/+$/g, '');
      if (!/^g\/\d+\/[0-9a-f]+\/?$/.test(gid + '/')) throw new Error('E-Hentai：画廊地址无效');
      let total = 0;
      try {
        const html = await getHtml(BASE + '/' + gid + '/');
        const m = /Showing\s+\d+\s*-\s*\d+\s+of\s+(\d+)\s+images/.exec(html);
        if (m) total = Number(m[1]);
      } catch (e) { /* ignore */ }
      const title = total ? ('全本 · ' + total + ' 页') : '全本';
      return [{ id: gid, title: title, number: 1 }];
    },
    async pages(chapterId, chapter) {
      const gid = String(chapterId || '').replace(/^\/+|\/+$/g, '');
      const galUrl = BASE + '/' + gid + '/';
      const html = await getHtml(galUrl);
      const links = [];
      pageLinksOf(html, links);
      let total = 0;
      const tm = /Showing\s+\d+\s*-\s*\d+\s+of\s+(\d+)\s+images/.exec(html);
      if (tm) total = Number(tm[1]);
      if (total > 20) {
        const pageCount = Math.ceil(total / 20);
        for (let i = 1; i < pageCount; i++) {
          try {
            const h = await getHtml(galUrl + '?p=' + i);
            pageLinksOf(h, links);
          } catch (e) { /* skip page */ }
        }
      }
      if (!links.length) throw new Error('E-Hentai：没有找到图片页');
      const resolved = new Array(links.length);
      let cursor = 0;
      async function worker() {
        while (cursor < links.length) {
          const idx = cursor++;
          const u = links[idx];
          try {
            const h = await getHtml(u);
            const m = /<img[^>]*id="img"[^>]*src="([^"]+)"/.exec(h) || /<img[^>]*src="([^"]+)"[^>]*id="img"/.exec(h);
            if (m) resolved[idx] = { url: m[1].replace(/&amp;/g, '&'), headers: { Referer: u } };
          } catch (e) { /* skip */ }
        }
      }
      const workers = [];
      for (let w = 0; w < Math.min(4, links.length); w++) workers.push(worker());
      await Promise.all(workers);
      const pages = resolved.filter(Boolean);
      if (!pages.length) throw new Error('E-Hentai：图片地址解析失败');
      return pages;
    },
  };
}
export const EHENTAI_SCRIPT = 'return (' + ehentaiSource.toString() + ')(ctx);';

/* ========================================================================== */
/*                         漫画狗（dogemanga.com）                             */
/* ========================================================================== */

function dogemangaSource(ctx) {
  const cfg = ctx.config || {};
  const base = String(cfg.baseUrl || 'https://dogemanga.com').replace(/\/+$/, '');
  const HDR = { Referer: base + '/', 'Accept-Language': 'zh-CN,zh;q=0.9' };

  function abs(u) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.indexOf('//') === 0) return 'https:' + s;
    return base + (s.charAt(0) === '/' ? s : '/' + s);
  }

  function text(html) {
    return String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/\s+/g, ' ').trim();
  }

  function pageNo(page) {
    const n = Math.floor(Number(page));
    return n > 0 ? n : 1;
  }

  function parseCards(html) {
    const out = [];
    const seen = {};
    const parts = String(html || '').split('data-manga-id="');
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i];
      const q = part.indexOf('"');
      const id = q > 0 ? part.slice(0, q) : '';
      if (!id || seen[id]) continue;
      const tm = part.match(/<a[^>]*class="site-card__manga-title[^"]*"[^>]*>([\s\S]*?)<\/a>/);
      const im = part.match(/<img[^>]*class="card-img-top"[^>]*src="([^"]+)"/) || part.match(/<img[^>]*src="([^"]+)"/);
      const au = part.match(/<h6[^>]*class="card-subtitle[^"]*"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/);
      const de = part.match(/<p[^>]*class="card-text[^"]*"[^>]*>([\s\S]*?)<\/p>/);
      const title = tm ? text(tm[1]) : '';
      if (!title) continue;
      seen[id] = 1;
      out.push({
        id: id,
        title: title,
        author: au ? text(au[1]) : '',
        cover: im ? abs(im[1]) : '',
        description: de ? text(de[1]) : '',
        tags: [],
      });
    }
    return out;
  }

  async function search(keyword, page) {
    if (pageNo(page) > 1) return [];
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    const html = await ctx.get(base + '/?q=' + encodeURIComponent(kw), { headers: HDR, timeout: 30000 });
    return parseCards(html);
  }

  async function hot(page) {
    if (pageNo(page) > 1) return [];
    return parseCards(await ctx.get(base + '/', { headers: HDR, timeout: 30000 }));
  }

  async function latest(page) {
    if (pageNo(page) > 1) return [];
    return parseCards(await ctx.get(base + '/?s=1', { headers: HDR, timeout: 30000 }));
  }

  async function categories() {
    return [{ id: 'hot', name: '熱門排行' }, { id: 'latest', name: '最新連載' }];
  }

  async function category(id, page) {
    if (String(id) === 'latest') return latest(page);
    return hot(page);
  }

  async function chapters(mangaId) {
    const slug = String(mangaId || '');
    const html = await ctx.get(base + '/m/' + encodeURIComponent(slug), { headers: HDR, timeout: 30000 });
    const out = [];
    const seen = {};
    const re = /<option[^>]*value="(https?:\/\/[^"]*\/p\/([^"#?]+)[^"]*)"[^>]*>([\s\S]*?)<\/option>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const cid = String(m[2] || '').replace(/\/+$/, '');
      if (!cid || seen[cid]) continue;
      seen[cid] = 1;
      const title = text(m[3]) || ('第 ' + (out.length + 1) + ' 话');
      out.push({ id: cid, title: title });
    }
    out.reverse();
    if (!out.length) throw new Error('漫画狗：没有取到章节列表');
    return out.map(function (c, i) { return { id: c.id, title: c.title, number: i + 1, date: '' }; });
  }

  async function pages(chapterId) {
    const cid = String(chapterId || '').replace(/^\/+/, '');
    const html = await ctx.get(base + '/p/' + encodeURIComponent(cid), { headers: HDR, timeout: 30000 });
    const s = String(html || '');
    const out = [];
    const seen = {};
    const re = /\/images\/pages\/[^"'\s<>]+/g;
    let m;
    while ((m = re.exec(s))) {
      const u = abs(m[0]);
      if (seen[u]) continue;
      seen[u] = 1;
      out.push({ url: u, headers: { Referer: base + '/' } });
    }
    if (!out.length) throw new Error('漫画狗：本章节没有图片');
    return out;
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    pages: pages,
  };
}
export const DOGEMANGA_SCRIPT = 'return (' + dogemangaSource.toString() + ')(ctx);';

/* ========================================================================== */
/*                         风之动漫（manhua.fffdm.com）                        */
/* ========================================================================== */

function fffdmSource(ctx) {
  const cfg = ctx.config || {};
  const base = String(cfg.baseUrl || 'https://manhua.fffdm.com').replace(/\/+$/, '');
  const imgBase = String(cfg.imageHost || 'https://img.fzacg.com').replace(/\/+$/, '');
  const HDR = { Referer: base + '/' };

  function abs(u) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.indexOf('//') === 0) return 'https:' + s;
    return base + (s.charAt(0) === '/' ? s : '/' + s);
  }

  function imgUrl(p) {
    const s = String(p || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.indexOf('//') === 0) return 'https:' + s;
    return imgBase + '/' + s.replace(/^\/+/, '');
  }

  function text(html) {
    return String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/\s+/g, ' ').trim();
  }

  function pageNo(page) {
    const n = Math.floor(Number(page));
    return n > 0 ? n : 1;
  }

  let catalogCache = null;
  let catalogAt = 0;
  async function catalog() {
    const now = Date.now();
    if (catalogCache && now - catalogAt < 5 * 60 * 1000) return catalogCache;
    const html = await ctx.get(base + '/', { headers: HDR, timeout: 30000 });
    const out = [];
    const seen = {};
    const re = /<a[^>]*href="(\d+)\/"[^>]*title="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const id = m[1];
      if (seen[id]) continue;
      const title = text(m[2]) || text(m[3]);
      if (!title) continue;
      const im = m[0].match(/<img[^>]*src="([^"]+)"/);
      seen[id] = 1;
      out.push({ id: id, title: title, author: '', cover: im ? abs(im[1]) : '', description: '', tags: [] });
    }
    catalogCache = out;
    catalogAt = now;
    return out;
  }

  async function search(keyword, page) {
    const p = pageNo(page);
    if (p > 1) return [];
    const kw = String(keyword || '').trim().toLowerCase();
    if (!kw) return [];
    const list = await catalog();
    return list.filter(function (c) { return String(c.title || '').toLowerCase().indexOf(kw) >= 0; });
  }

  async function hot(page) {
    if (pageNo(page) > 1) return [];
    return catalog();
  }

  async function latest(page) {
    if (pageNo(page) > 1) return [];
    return catalog();
  }

  async function categories() {
    return [{ id: 'all', name: '全部漫画' }];
  }

  async function category(id, page) {
    if (pageNo(page) > 1) return [];
    return catalog();
  }

  async function chapters(mangaId) {
    const id = String(mangaId || '').replace(/[^0-9]/g, '');
    if (!id) throw new Error('风之动漫：漫画编号无效');
    const html = await ctx.get(base + '/' + id + '/', { headers: HDR, timeout: 30000 });
    const s = String(html || '');
    const out = [];
    const seen = {};
    const re = new RegExp('<a[^>]*href="(?:\\.\\.\\/)?' + id + '\\/([^\\/"]+)\\/"[^>]*title="([^"]*)"[^>]*>', 'g');
    let m;
    while ((m = re.exec(s))) {
      const cid = String(m[1] || '');
      if (!cid || seen[cid]) continue;
      seen[cid] = 1;
      const title = text(m[2]) || cid;
      out.push({ id: id + '/' + cid, title: title });
    }
    out.reverse();
    if (!out.length) throw new Error('风之动漫：没有取到章节列表');
    return out.map(function (c, i) { return { id: c.id, title: c.title, number: i + 1, date: '' }; });
  }

  async function pages(chapterId) {
    const path = String(chapterId || '').replace(/^\/+/, '').replace(/\/+$/, '');
    if (!path) throw new Error('风之动漫：章节编号无效');
    const html = await ctx.get(base + '/' + path + '/', { headers: HDR, timeout: 30000 });
    const s = String(html || '');
    const out = [];
    const seen = {};
    const cm = s.match(/cont:\s*\[([\s\S]*?)\]\s*,\s*mhLength/);
    if (cm) {
      const re = /"([^"]+)"/g;
      let m;
      while ((m = re.exec(cm[1]))) {
        const u = imgUrl(m[1]);
        if (!u || seen[u]) continue;
        seen[u] = 1;
        out.push({ url: u, headers: { Referer: base + '/' } });
      }
    }
    if (!out.length) {
      const im = s.match(/<img[^>]*id="mhpic"[^>]*src="([^"]+)"/) || s.match(/<img[^>]*src="([^"]+)"[^>]*id="mhpic"/);
      if (im && im[1]) out.push({ url: imgUrl(im[1]), headers: { Referer: base + '/' } });
    }
    if (!out.length) throw new Error('风之动漫：本章节没有图片');
    return out;
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    pages: pages,
  };
}
export const FFFDM_SCRIPT = 'return (' + fffdmSource.toString() + ')(ctx);';

/* ========================================================================== */
/*                             内置目录元数据                                  */
/* ========================================================================== */

export const EXTRA_BUILTINS = [
  {
    id: 'jm',
    name: '禁漫天堂 (JM)',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置禁漫天堂 App API 源：搜索、最新、分类、章节与图集，多线路自动切换；图片按分片自动还原。接口线路可在 config.apiHost 里改（逗号分隔），图片线路在 config.imgHosts（逗号分隔）。',
    homepage: 'https://18comic.vip',
    language: 'zh',
    kind: 'manga',
    nsfw: true,
    tags: ['漫画', '内置', 'JM'],
    script: JM_SCRIPT,
    config: {
      apiHost: 'www.cdnutc.club,www.cdnutc.cc,www.cdngwc.net,www.cdngwc.club,www.cdnutc.me',
      imgHosts: 'cdn-msp.jmapiproxy1.cc,cdn-msp.jmapiproxy2.cc,cdn-msp.jmapiproxy3.cc,cdn-msp2.jmapiproxy3.cc,cdn-msp.jmdanjonproxy.vip,cdn-msp2.jmdanjonproxy.vip,cdn-msp.jmdanjonproxy.xyz,cdn-msp12.jmdanjonproxy.xyz',
    },
    builtin: true,
    enabled: true,
  },
  {
    id: 'manhuagui',
    name: '漫画柜',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置漫画柜（manhuagui.com）源：搜索、排行榜、最新更新、分类列表、章节与图集。章节数据用 lz-string 解包；图片线路可在 config.imgHosts 里改（逗号分隔）。',
    homepage: 'https://www.manhuagui.com',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['漫画', '内置'],
    script: MANHUAGUI_SCRIPT,
    config: { baseUrl: 'https://www.manhuagui.com', imgHosts: 'eu,eu1,eu2,i,us,us1,us2,us3' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'kanman',
    name: '看漫画',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置看漫画（m.kanman.com）源：排行榜、最新、章节与图集，轻量接口直连。',
    homepage: 'https://m.kanman.com',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['漫画', '内置'],
    script: KANMAN_SCRIPT,
    config: { baseUrl: 'https://m.kanman.com' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'zaimanhua',
    name: '再漫画',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置再漫画 App 接口源：搜索、最新更新、主题分类、章节与图集，接口直连。',
    homepage: 'https://www.zaimanhua.com',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['漫画', '内置'],
    script: ZAIMANHUA_SCRIPT,
    config: { baseUrl: 'https://v4api.zaimanhua.com' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'dm5',
    name: '动漫屋',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置动漫屋（m.dm5.com）源：搜索、更新列表、章节与图集，章节数据自动解包。',
    homepage: 'https://m.dm5.com',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['漫画', '内置'],
    script: DM5_SCRIPT,
    config: { baseUrl: 'https://m.dm5.com' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'mangabz',
    name: 'Mangabz',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置 Mangabz 漫画源：搜索、人气榜、最新更新、题材分类、章节与图集，章节图片自动解包。',
    homepage: 'https://www.mangabz.com',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['漫画', '内置'],
    script: MANGABZ_SCRIPT,
    config: { baseUrl: 'https://www.mangabz.com' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'manhuaren',
    name: '漫画人',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置漫画人（manhuaren.com）源：搜索、最热门、最近更新、连载/完结分类、章节与图集，章节图片自动解包。',
    homepage: 'https://www.manhuaren.com',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['漫画', '内置'],
    script: MANHUAREN_SCRIPT,
    config: { baseUrl: 'https://www.manhuaren.com' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'wnacg',
    name: '绅士漫画',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置绅士漫画（wnacg.com）源：搜索、推荐、更新、分类画廊与图集。',
    homepage: 'https://www.wnacg.com',
    language: 'zh',
    kind: 'manga',
    nsfw: true,
    tags: ['漫画', '内置', '绅士漫画'],
    script: WNACG_SCRIPT,
    config: { baseUrl: 'https://www.wnacg.com' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'nhentai',
    name: 'Nhentai',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置 Nhentai 镜像源（nhentai.xxx）：搜索、最新、画廊与图集。',
    homepage: 'https://nhentai.xxx',
    language: 'zh',
    kind: 'manga',
    nsfw: true,
    tags: ['漫画', '内置', 'Nhentai'],
    script: NHENTAI_SCRIPT,
    config: { baseUrl: 'https://nhentai.xxx' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'ehentai',
    name: 'E-Hentai',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置 E-Hentai（e-hentai.org）源：搜索、首页画廊、章节与图集（逐页解析原图地址）。',
    homepage: 'https://e-hentai.org',
    language: 'zh',
    kind: 'manga',
    nsfw: true,
    tags: ['漫画', '内置', 'E-Hentai'],
    script: EHENTAI_SCRIPT,
    config: { baseUrl: 'https://e-hentai.org' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'dogemanga',
    name: '漫画狗',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置漫画狗（dogemanga.com）漫画源：搜索、热门排行、最新连载、章节与图集。',
    homepage: 'https://dogemanga.com',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['漫画', '内置'],
    script: DOGEMANGA_SCRIPT,
    config: { baseUrl: 'https://dogemanga.com' },
    builtin: true,
    enabled: true,
  },
  {
    id: 'fffdm',
    name: '风之动漫',
    version: '1.0.0',
    author: '南宫漫画',
    description: '内置风之动漫（manhua.fffdm.com）漫画源：搜索、热门目录、章节与图集（阅读页多图自动解析）。',
    homepage: 'https://manhua.fffdm.com',
    language: 'zh',
    kind: 'manga',
    nsfw: false,
    tags: ['漫画', '内置'],
    script: FFFDM_SCRIPT,
    config: { baseUrl: 'https://manhua.fffdm.com', imageHost: 'https://img.fzacg.com' },
    builtin: true,
    enabled: true,
  },
];

/* ========================================================================== */
/*                     漫蛙漫画（成人内容，页面直连解析）                      */
/* ========================================================================== */

function manwaSource(ctx) {
  const cfg = ctx.config || {};
  const BASE = String(cfg.baseUrl || 'https://manwa.me').replace(/\/+$/, '');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

  function pageNo(page) { const n = Math.floor(Number(page)); return n > 0 ? n : 1; }
  function enc(s) { return ctx.encode(String(s == null ? '' : s)); }

  function text(html) {
    return String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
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

  function headers() {
    return { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: BASE + '/' };
  }

  function parseSearch(html) {
    const out = [];
    const seen = {};
    const re = /<li[^>]*>([\s\S]*?)<\/li>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const b = m[1];
      const hm = /href="\/book\/(\d+)"/.exec(b);
      if (!hm) continue;
      const id = hm[1];
      if (seen[id]) continue;
      const tm = /class="book-list-info-title"[^>]*>([\s\S]*?)<\/p>/.exec(b);
      if (!tm) continue;
      const im = /<img[^>]*data-original="([^"]+)"/.exec(b) || /<img[^>]*data-src="([^"]+)"/.exec(b) || /<img[^>]*src="([^"]+)"/.exec(b);
      const dm = /class="book-list-info-desc"[^>]*>([\s\S]*?)<\/p>/.exec(b);
      seen[id] = 1;
      out.push({
        id: id,
        title: text(tm[1]),
        author: '',
        cover: im ? absUrl(im[1]) : '',
        description: dm ? text(dm[1]) : '',
        tags: [],
      });
    }
    return out;
  }

  function parseHome(html) {
    const out = [];
    const seen = {};
    const re = /<a[^>]*href="\/book\/(\d+)"[^>]*title="([^"]*)"[^>]*>[\s\S]{0,400}?<img[^>]*(?:data-home-src|data-original|data-src|src)="([^"]+)"/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const id = m[1];
      if (seen[id]) continue;
      seen[id] = 1;
      out.push({
        id: id,
        title: text(m[2]) || ('漫画 ' + id),
        author: '',
        cover: absUrl(m[3]),
        description: '',
        tags: [],
      });
    }
    return out;
  }

  async function search(keyword, page) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    const html = await ctx.get(BASE + '/search?keyword=' + enc(kw) + '&page=' + pageNo(page), {
      headers: headers(),
      timeout: 20000,
    });
    return parseSearch(html);
  }

  async function hot(page) {
    if (pageNo(page) > 1) return [];
    const html = await ctx.get(BASE + '/', { headers: headers(), timeout: 20000 });
    return parseHome(html);
  }

  async function latest(page) { return hot(page); }
  async function categories() { return []; }
  async function category() { return []; }

  async function chapters(bookId) {
    const id = String(bookId || '').replace(/[^0-9]/g, '');
    if (!id) throw new Error('漫画 ID 无效');
    const html = await ctx.get(BASE + '/book/' + enc(id), { headers: headers(), timeout: 25000 });
    const out = [];
    const seen = {};
    const re = /<a[^>]*href="\/chapter\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const cid = m[1];
      if (seen[cid]) continue;
      let title = '';
      const tm = /title="([^"]*)"/.exec(m[0]);
      if (tm) title = text(tm[1]);
      if (!title) title = text(m[2]);
      if (!title) continue;
      seen[cid] = 1;
      out.push({ id: cid, title: title, number: out.length + 1, date: '' });
    }
    if (!out.length) throw new Error('没有取到章节列表');
    return out;
  }

  async function pages(chapterId) {
    const id = String(chapterId || '').replace(/[^0-9]/g, '');
    if (!id) throw new Error('章节 ID 无效');
    const html = await ctx.get(BASE + '/chapter/' + enc(id), { headers: headers(), timeout: 25000 });
    const out = [];
    const seen = {};
    const re = /data-r-src="([^"]+)"/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const u = absUrl(m[1]);
      if (!u || seen[u]) continue;
      seen[u] = 1;
      out.push({ url: u, headers: { Referer: BASE + '/', 'User-Agent': UA } });
    }
    if (!out.length) throw new Error('没有取到章节图片');
    return out;
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    pages: pages,
  };
}

export const MANWA_SCRIPT = 'return (' + manwaSource.toString() + ')(ctx);';

EXTRA_BUILTINS.push({
  id: 'manwa',
  name: '漫蛙漫画',
  version: '1.0.0',
  author: '南宫漫画',
  description: '内置漫蛙漫画（manwa.me）成人漫画源：搜索、首页推荐、章节目录与图集（nsfw）。',
  homepage: 'https://manwa.me',
  language: 'zh',
  kind: 'manga',
  nsfw: true,
  tags: ['漫画', '内置', '成人', '漫蛙'],
  script: MANWA_SCRIPT,
  config: { baseUrl: 'https://manwa.me' },
  builtin: true,
  enabled: true,
});

/* ========================================================================== */
/*                  腾讯动漫（国内直连）：搜索 / 分类 / 目录 / 图集               */
/* ========================================================================== */

function qqMangaSource(ctx) {
  const cfg = ctx.config || {};
  const BASE = String(cfg.baseUrl || 'https://ac.qq.com').replace(/\/+$/, '');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

  function pageNo(page) { const n = Math.floor(Number(page)); return n > 0 ? n : 1; }
  function enc(s) { return ctx.encode(String(s == null ? '' : s)); }

  function text(html) {
    return String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  function absUrl(u) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.indexOf('//') === 0) return 'https:' + s;
    return BASE + (s.charAt(0) === '/' ? s : '/' + s);
  }

  function headers(extra) {
    const h = { 'User-Agent': UA, Referer: BASE + '/', Accept: 'text/html,*/*', 'Accept-Language': 'zh-CN,zh;q=0.9' };
    if (extra) Object.assign(h, extra);
    return h;
  }

  function parseItems(html) {
    const out = [];
    const seen = {};
    const parts = String(html || '').split(/<li[\s>]/).slice(1);
    for (let i = 0; i < parts.length; i++) {
      const b = parts[i];
      const hm = /\/Comic\/comicInfo\/id\/(\d+)/i.exec(b);
      if (!hm) continue;
      const id = hm[1];
      if (seen[id]) continue;
      const tm = /<a[^>]*href="[^"]*\/Comic\/comicInfo\/id\/\d+"[^>]*title="([^"]*)"/i.exec(b)
        || /<a[^>]*title="([^"]*)"[^>]*href="[^"]*\/Comic\/comicInfo\/id\/\d+"/i.exec(b)
        || /class="mod_book_name"[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i.exec(b);
      if (!tm) continue;
      const im = /<img[^>]*data-original=["']([^"']+)["']/i.exec(b)
        || /<img[^>]*data-src=["']([^"']+)["']/i.exec(b)
        || /<img[^>]*src=["']([^"']+)["']/i.exec(b);
      let cover = im ? im[1] : '';
      if (/blank\.gif/i.test(cover)) cover = '';
      seen[id] = 1;
      out.push({
        id: id,
        title: text(tm[1]),
        author: '',
        cover: absUrl(cover),
        description: '',
        tags: [],
      });
    }
    return out;
  }

  function baseHeaders() { return headers(); }

  async function search(keyword, page) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    const p = pageNo(page);
    let url = BASE + '/Comic/searchList/search/' + enc(kw);
    if (p > 1) url += '/page/' + p;
    const html = await ctx.get(url, { headers: baseHeaders(), timeout: 20000 });
    return parseItems(html);
  }

  async function all(page) {
    const html = await ctx.get(BASE + '/Comic/all?page=' + pageNo(page), { headers: baseHeaders(), timeout: 20000 });
    return parseItems(html);
  }

  async function hot(page) { return all(page); }
  async function latest(page) { return all(page); }

  let cats = null;
  async function categories() {
    if (cats) return cats;
    try {
      const html = await ctx.get(BASE + '/Comic/all?page=1', { headers: baseHeaders(), timeout: 20000 });
      const out = [];
      const seen = {};
      const re = /<a[^>]*href="\/Comic\/all\/theme\/(\d+)"[^>]*>([^<]{1,12})<\/a>/g;
      let m;
      while ((m = re.exec(String(html || '')))) {
        const id = m[1];
        const name = text(m[2]);
        if (!name || seen[id]) continue;
        seen[id] = 1;
        out.push({ id: id, name: name });
      }
      if (out.length) { cats = out; return cats; }
    } catch (e) { /* ignore */ }
    cats = [];
    return cats;
  }

  async function category(id, page) {
    const cid = String(id || '').replace(/[^0-9]/g, '');
    const url = (cid ? BASE + '/Comic/all/theme/' + cid : BASE + '/Comic/all') + '?page=' + pageNo(page);
    const html = await ctx.get(url, { headers: baseHeaders(), timeout: 20000 });
    return parseItems(html);
  }

  async function chapters(comicId) {
    const cid = String(comicId || '').replace(/[^0-9]/g, '');
    if (!cid) throw new Error('漫画 ID 无效');
    const html = await ctx.get(BASE + '/Comic/ComicInfo/id/' + enc(cid), { headers: baseHeaders(), timeout: 25000 });
    const out = [];
    const seen = {};
    const re = new RegExp('<span[^>]*class=[\'"]works-chapter-item[\'"][^>]*>[\\s\\S]*?<a[^>]*href="[^"]*\\/ComicView\\/index\\/id\\/\\d+\\/cid\\/(\\d+)"[^>]*>([\\s\\S]*?)<\\/a>', 'g');
    let m;
    while ((m = re.exec(String(html || '')))) {
      const id = m[1];
      if (seen[id]) continue;
      const title = text(m[2]);
      if (!title) continue;
      seen[id] = 1;
      out.push({
        id: cid + '|' + id,
        title: title,
        number: out.length + 1,
        date: '',
      });
    }
    if (!out.length) throw new Error('没有取到章节列表（该作品可能受版权/地区限制）');
    return out;
  }

  function b64utf8(s) {
    let bin = '';
    try { bin = atob(String(s || '')); } catch (e) { return ''; }
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    try { return new TextDecoder('utf-8').decode(bytes); } catch (e) {
      try { return decodeURIComponent(escape(bin)); } catch (e2) { return bin; }
    }
  }

  function decodeData(html) {
    const dm = /var DATA\s*=\s*'([^']+)'/.exec(html);
    if (!dm) throw new Error('章节数据未解密脚本');
    let T = dm[1].split('');
    const nm = /window\["n"\+"once"\]\s*=\s*([^;]+);/.exec(html);
    if (nm) {
      let nonce = '';
      try { nonce = String((0, eval)(nm[1])); } catch (e) { nonce = ''; }
      const N = nonce.match(/\d+[a-zA-Z]+/g) || [];
      let len = N.length;
      while (len--) {
        const locate = parseInt(N[len], 10) & 255;
        const str = N[len].replace(/\d+/g, '');
        T.splice(locate, str.length);
      }
    }
    const b64 = T.join('').replace(/[^A-Za-z0-9+/=]/g, '');
    const txt = b64utf8(b64);
    try {
      return JSON.parse(txt);
    } catch (e) {
      throw new Error('章节数据解密失败');
    }
  }

  async function pages(chapterId) {
    const parts = String(chapterId || '').split('|');
    const comicId = String(parts[0] || '').replace(/[^0-9]/g, '');
    const cid = String(parts[1] || '').replace(/[^0-9]/g, '');
    if (!comicId || !cid) throw new Error('章节 ID 无效');
    const url = BASE + '/ComicView/index/id/' + comicId + '/cid/' + cid;
    let html = '';
    let data = null;
    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        html = await ctx.get(url, { headers: baseHeaders(), timeout: 25000 });
        data = decodeData(html);
        if (data && Array.isArray(data.picture) && data.picture.length) break;
      } catch (e) {
        lastErr = e;
        data = null;
      }
    }
    if (!data || !Array.isArray(data.picture) || !data.picture.length) {
      throw new Error((lastErr && lastErr.message) || '没有取到章节图片');
    }
    const out = [];
    const seen = {};
    for (let i = 0; i < data.picture.length; i++) {
      const p = data.picture[i];
      if (!p || !p.url) continue;
      const u = absUrl(p.url);
      if (!u || seen[u]) continue;
      seen[u] = 1;
      out.push({
        url: u,
        headers: { Referer: BASE + '/', 'User-Agent': UA },
      });
    }
    if (!out.length) throw new Error('没有取到章节图片');
    return out;
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    pages: pages,
  };
}

export const QQMANGA_SCRIPT = 'return (' + qqMangaSource.toString() + ')(ctx);';

EXTRA_BUILTINS.push({
  id: 'qqmanga',
  name: '腾讯动漫 · 国内直连',
  version: '1.0.0',
  author: '南宫漫画',
  description: '内置腾讯动漫官方站（ac.qq.com，国内直连）：搜索、题材分类、漫画大全、章节目录与图集（免费章节按官方权限）。',
  homepage: 'https://ac.qq.com',
  language: 'zh',
  kind: 'manga',
  nsfw: false,
  tags: ['漫画', '内置', '国内直连'],
  script: QQMANGA_SCRIPT,
  config: { baseUrl: 'https://ac.qq.com' },
  builtin: true,
  enabled: true,
});

/* ========================================================================== */
/*                          极速漫画（1kkk，移动站）                          */
/* ========================================================================== */

function jisuSource(ctx) {
  const cfg = ctx.config || {};
  const BASE = String(cfg.baseUrl || 'https://m.1kkk.com').replace(/\/+$/, '');
  const UA = 'Mozilla/5.0 (Linux; Android 12; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
  const CATS = [
    ['rexue', '热血'], ['maoxian', '冒险'], ['gaoxiao', '搞笑'], ['mengxi', '萌系'], ['aiqing', '爱情'],
    ['kehuan', '科幻'], ['mofa', '魔法'], ['jizhan', '机战'], ['zhanzheng', '战争'], ['jingji', '竞技'],
    ['xiaoyuan', '校园'], ['lizhi', '励志'], ['lishi', '历史'], ['weiniang', '伪娘'], ['baihe', '百合'],
    ['hougong', '后宫'], ['zhiyu', '治愈'], ['meishi', '美食'], ['xuanyi', '悬疑'], ['kongbu', '恐怖'],
    ['zhichang', '职场'], ['zhentan', '侦探'],
  ];

  function pageNo(page) { const n = Math.floor(Number(page)); return n > 0 ? n : 1; }
  function enc(s) { return ctx.encode(String(s == null ? '' : s)); }
  function text(html) {
    return String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }
  function abs(u) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.indexOf('//') === 0) return 'https:' + s;
    return 'https://m.1kkk.com' + (s.charAt(0) === '/' ? s : '/' + s);
  }
  function headers(ref) {
    return { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: ref || (BASE + '/') };
  }
  async function getHtml(url, ref) {
    return await ctx.getText(url, { headers: headers(ref), timeout: 15000 });
  }

  function parseSearch(html) {
    const out = [];
    const seen = {};
    const re = /<li[^>]*>([\s\S]*?)<\/li>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const b = m[1];
      const hm = /href="\/manhua(\d+)\/?(?:\?[^"]*)?"/.exec(b);
      if (!hm) continue;
      const id = hm[1];
      if (seen[id]) continue;
      const tm = /class="book-list-info-title"[^>]*>([\s\S]*?)<\/p>/.exec(b) || /title="([^"]+)"/.exec(b);
      const im = /book-list-cover-img"[^>]*src="([^"]+)"/.exec(b) || /<img[^>]*src="([^"]+)"/.exec(b);
      const dm = /class="book-list-info-desc"[^>]*>([\s\S]*?)<\/p>/.exec(b);
      seen[id] = 1;
      out.push({
        id: id,
        title: tm ? text(tm[1]) : ('漫画 ' + id),
        author: '',
        cover: im ? abs(im[1]) : '',
        description: dm ? text(dm[1]) : '',
        tags: [],
      });
    }
    return out;
  }

  function parseList(html) {
    const out = [];
    const seen = {};
    const re = /<li[^>]*>([\s\S]*?)<\/li>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const b = m[1];
      const hm = /href="\/manhua(\d+)\/?(?:\?[^"]*)?"/.exec(b);
      if (!hm) continue;
      const id = hm[1];
      if (seen[id]) continue;
      const tm = /class="manga-list-2-title"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/.exec(b);
      const im = /manga-list-2-cover-img"[^>]*src="([^"]+)"/.exec(b) || /<img[^>]*src="([^"]+)"/.exec(b);
      seen[id] = 1;
      out.push({
        id: id,
        title: tm ? text(tm[1]) : ('漫画 ' + id),
        author: '',
        cover: im ? abs(im[1]) : '',
        description: '',
        tags: [],
      });
    }
    return out;
  }

  function parseRank(html) {
    const out = [];
    const seen = {};
    const re = /<a[^>]*href="\/manhua(\d+)\/?"[^>]*title="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const id = m[1];
      if (seen[id]) continue;
      const im = /<img[^>]*src="([^"]+)"/.exec(m[3] || '');
      seen[id] = 1;
      out.push({
        id: id,
        title: text(m[2]) || ('漫画 ' + id),
        author: '',
        cover: im ? abs(im[1]) : '',
        description: '',
        tags: [],
      });
    }
    return out;
  }

  async function search(keyword, page) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    const p = pageNo(page);
    const url = BASE + '/search?title=' + enc(kw) + (p > 1 ? '&page=' + p : '');
    return parseSearch(await getHtml(url));
  }

  async function hot(page) {
    if (pageNo(page) > 1) return [];
    return parseRank(await getHtml(BASE + '/manhua-rank/'));
  }

  async function latest(page) {
    const p = pageNo(page);
    const url = BASE + '/manhua-list-tag31-s2/' + (p > 1 ? '?page=' + p : '');
    return parseList(await getHtml(url));
  }

  async function categories() {
    return CATS.map(function (c) { return { id: c[0], name: c[1] }; });
  }

  async function category(id, page) {
    const cid = String(id || '').replace(/[^a-z0-9-]/gi, '');
    if (!cid) return [];
    const p = pageNo(page);
    const url = BASE + '/manhua-' + cid + '/' + (p > 1 ? '?page=' + p : '');
    return parseList(await getHtml(url));
  }

  async function chapters(mangaId) {
    const id = String(mangaId || '').replace(/[^0-9]/g, '');
    if (!id) throw new Error('漫画 ID 无效');
    const html = await getHtml(BASE + '/manhua' + id + '/');
    const map = {};
    const re = /<a[^>]*href="\/ch(\d+-\d+)\/"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const cid = m[1];
      let title = text(m[2]).replace(/^最新\s*/, '');
      if (!title) {
        const tm = /title="([^"]*)"/.exec(m[0]);
        title = tm ? text(tm[1]).replace(/^最新\s*/, '') : '';
      }
      if (!title) title = '第' + cid + '话';
      if (!map[cid] || title.length < map[cid].length) map[cid] = title;
    }
    const ids = Object.keys(map);
    if (!ids.length) throw new Error('极速漫画：没有取到章节列表');
    const out = ids.map(function (cid) {
      const n = Number(String(cid).split('-')[0].replace(/[^0-9]/g, '')) || 0;
      return { id: 'ch' + cid, title: map[cid], number: n, date: '' };
    });
    out.sort(function (a, b) { return (a.number - b.number) || (a.id < b.id ? -1 : 1); });
    out.forEach(function (c, i) { if (!c.number) c.number = i + 1; });
    return out;
  }

  function unpackImgs(html) {
    let m = />\s*eval\(([\s\S]*?)\)\s*<\/script>/.exec(html);
    if (!m) m = /eval\((function\(p,a,c,k,e,d\)\{[\s\S]*?\})\)/.exec(html);
    if (!m) throw new Error('极速漫画：章节数据解析失败');
    try {
      const fn = new Function('var newImgs; var jseval = (' + m[1] + '); eval(jseval); return newImgs;');
      const arr = fn();
      if (Array.isArray(arr) && arr.length) return arr;
    } catch (e) { /* 尝试下一个脚本 */ }
    throw new Error('极速漫画：章节图片解析失败');
  }

  async function pages(chapterId) {
    let id = String(chapterId || '').trim();
    if (/^ch/i.test(id)) id = id.slice(2);
    if (!/^\d+-\d+$/.test(id)) throw new Error('章节 ID 无效');
    const pageUrl = BASE + '/ch' + id + '/';
    const html = await getHtml(pageUrl);
    const arr = unpackImgs(html);
    const out = [];
    const seen = {};
    for (let i = 0; i < arr.length; i++) {
      const u = abs(arr[i]);
      if (!/^https?:\/\//i.test(u) || seen[u]) continue;
      seen[u] = 1;
      out.push({ url: u, headers: { Referer: pageUrl, 'User-Agent': UA } });
    }
    if (!out.length) throw new Error('极速漫画：没有取到章节图片');
    return out;
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    pages: pages,
  };
}

export const JISU_SCRIPT = 'return (' + jisuSource.toString() + ')(ctx);';

EXTRA_BUILTINS.push({
  id: 'jisu',
  name: '极速漫画',
  version: '1.0.0',
  author: '南宫漫画',
  description: '内置极速漫画（1kkk.com，移动站直连）漫画源：搜索、排行榜、最近更新、分类、章节与图集。',
  homepage: 'https://m.1kkk.com',
  language: 'zh',
  kind: 'manga',
  nsfw: false,
  tags: ['漫画', '内置'],
  script: JISU_SCRIPT,
  config: { baseUrl: 'https://m.1kkk.com' },
  builtin: true,
  enabled: true,
});

/* ========================================================================== */
/*                            新新漫画（xmanhua）                             */
/* ========================================================================== */

function xmanhuaSource(ctx) {
  const cfg = ctx.config || {};
  const BASE = String(cfg.baseUrl || 'https://www.xmanhua.com').replace(/\/+$/, '');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

  function pageNo(page) { const n = Math.floor(Number(page)); return n > 0 ? n : 1; }
  function enc(s) { return ctx.encode(String(s == null ? '' : s)); }
  function text(html) {
    return String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }
  function abs(u) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.indexOf('//') === 0) return 'https:' + s;
    return BASE + (s.charAt(0) === '/' ? s : '/' + s);
  }
  function headers(ref) {
    return { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: ref || (BASE + '/') };
  }
  async function getHtml(url, ref) {
    return await ctx.getText(url, { headers: headers(ref), timeout: 15000 });
  }

  function parseList(html) {
    const out = [];
    const seen = {};
    const re = /<li[^>]*>([\s\S]*?)<\/li>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const b = m[1];
      if (b.indexOf('mh-item') < 0) continue;
      const hm = /<a[^>]*href="\/([^"\/]+)\/"[^>]*>\s*<img[^>]*class="mh-cover"/.exec(b) || /href="\/(\d+xm)\/"/i.exec(b);
      if (!hm) continue;
      const id = hm[1];
      if (seen[id] || id === 'login' || id === 'register') continue;
      const tm = /<h2[^>]*class="title"[^>]*>[\s\S]*?<a[^>]*title="([^"]*)"/.exec(b)
        || /<h2[^>]*class="title"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/.exec(b)
        || /title="([^"]*)"/.exec(b);
      const im = /class="mh-cover"[^>]*src="([^"]+)"/.exec(b) || /<img[^>]*src="([^"]+)"/.exec(b);
      seen[id] = 1;
      out.push({
        id: id,
        title: tm ? text(tm[1]) : ('漫画 ' + id),
        author: '',
        cover: im ? abs(im[1]) : '',
        description: '',
        tags: [],
      });
    }
    return out;
  }

  async function search(keyword, page) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    const p = pageNo(page);
    const url = BASE + '/search?title=' + enc(kw) + (p > 1 ? '&page=' + p : '');
    return parseList(await getHtml(url));
  }

  async function hot(page) {
    const p = pageNo(page);
    const url = BASE + '/manga-list/' + (p > 1 ? 'p' + p + '/' : '');
    return parseList(await getHtml(url));
  }

  async function latest(page) {
    if (pageNo(page) > 1) return [];
    return parseList(await getHtml(BASE + '/manga-list-0-0-2/'));
  }

  async function categories() {
    return [];
  }
  async function category() {
    return [];
  }

  async function chapters(mangaId) {
    const id = String(mangaId || '').trim();
    if (!/^[a-z0-9]+$/i.test(id)) throw new Error('漫画 ID 无效');
    const html = await getHtml(BASE + '/' + id + '/');
    const map = {};
    const re = /<a[^>]*href="\/m(\d+)\/"[^>]*class="detail-list-form-item[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const cid = m[1];
      if (map[cid]) continue;
      const title = text(m[2]).replace(/[（(]\s*\d+\s*P\s*[)）]\s*$/i, '').trim();
      map[cid] = title || ('第' + cid + '话');
    }
    if (!Object.keys(map).length) {
      const re2 = /<a[^>]*href="\/m(\d+)\/"[^>]*>([\s\S]*?)<\/a>/g;
      while ((m = re2.exec(String(html || '')))) {
        const cid = m[1];
        if (map[cid]) continue;
        const title = text(m[2]).replace(/[（(]\s*\d+\s*P\s*[)）]\s*$/i, '').trim();
        if (title) map[cid] = title;
      }
    }
    const ids = Object.keys(map);
    if (!ids.length) throw new Error('新新漫画：没有取到章节列表');
    const out = ids.map(function (cid) {
      const t = map[cid];
      const nm = /(\d+(?:\.\d+)?)/.exec(t);
      return { id: cid, title: t, number: nm ? Number(nm[1]) : 0, date: '' };
    });
    out.sort(function (a, b) { return ((a.number || 1e9) - (b.number || 1e9)) || (a.id < b.id ? -1 : 1); });
    out.forEach(function (c, i) { if (!c.number) c.number = i + 1; });
    return out;
  }

  async function pages(chapterId) {
    const cid = String(chapterId || '').replace(/[^0-9]/g, '');
    if (!cid) throw new Error('章节 ID 无效');
    const pageUrl = BASE + '/m' + cid + '/';
    const html = await getHtml(pageUrl);
    const pick = function (re, d) { const m = re.exec(html); return m ? m[1] : d; };
    const count = parseInt(pick(/XMANHUA_IMAGE_COUNT\s*=\s*(\d+)/, '0'), 10) || 0;
    const sign = pick(/XMANHUA_VIEWSIGN="([^"]+)"/, '');
    const dt = pick(/XMANHUA_VIEWSIGN_DT="([^"]+)"/, '');
    const mid = pick(/XMANHUA_MID\s*=\s*"?(\d+)/, '');
    const realCid = pick(/XMANHUA_CID\s*=\s*"?(\d+)/, cid);
    if (!count || !sign || !dt || !mid) throw new Error('新新漫画：章节数据解析失败');

    async function fetchPage(p) {
      const url = BASE + '/chapterimage.ashx?cid=' + realCid + '&page=' + p + '&key=&_cid=' + realCid + '&_mid=' + mid + '&_dt=' + encodeURIComponent(dt) + '&_sign=' + sign;
      const txt = await ctx.getText(url, { headers: headers(pageUrl), timeout: 15000 });
      let expr = String(txt || '').trim();
      const i = expr.indexOf('eval(');
      if (i >= 0) expr = expr.slice(i + 5).trim();
      expr = expr.replace(/\)\s*;?\s*$/, '');
      const fn = new Function('var d; var jseval = (' + expr + '); eval(jseval); return d;');
      const arr = fn();
      return Array.isArray(arr) ? arr : [];
    }

    const byIdx = {};
    function addUrls(arr) {
      for (let i = 0; i < (arr || []).length; i++) {
        const u = arr[i];
        if (typeof u !== 'string' || !/^https?:\/\//i.test(u)) continue;
        const mm = /\/(\d+)_[^/]+$/.exec(u.split('?')[0]);
        if (mm) byIdx[Number(mm[1])] = u;
      }
    }

    const jobs = [];
    for (let p = 1; p <= count; p += 2) jobs.push(p);
    let next = 0;
    async function worker() {
      while (next < jobs.length) {
        const p = jobs[next++];
        let arr = [];
        try { arr = await fetchPage(p); } catch (e) {
          try { arr = await fetchPage(p); } catch (e2) { arr = []; }
        }
        addUrls(arr);
      }
    }
    const ws = [];
    for (let i = 0; i < Math.min(8, jobs.length); i++) ws.push(worker());
    await Promise.all(ws);

    const missing = [];
    for (let i = 1; i <= count; i++) if (!byIdx[i]) missing.push(i);
    if (missing.length) {
      let n2 = 0;
      async function worker2() {
        while (n2 < missing.length) {
          const p = missing[n2++];
          try { addUrls(await fetchPage(p)); } catch (e) { /* ignore */ }
        }
      }
      const ws2 = [];
      for (let i = 0; i < Math.min(8, missing.length); i++) ws2.push(worker2());
      await Promise.all(ws2);
    }

    const out = [];
    for (let i = 1; i <= count; i++) {
      const u = byIdx[i];
      if (!u) continue;
      out.push({ url: u, headers: { Referer: pageUrl, 'User-Agent': UA } });
    }
    if (!out.length) throw new Error('新新漫画：没有取到章节图片');
    return out;
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    pages: pages,
  };
}

export const XMANHUA_SCRIPT = 'return (' + xmanhuaSource.toString() + ')(ctx);';

EXTRA_BUILTINS.push({
  id: 'xmanhua',
  name: '新新漫画',
  version: '1.0.0',
  author: '南宫漫画',
  description: '内置新新漫画（xmanhua.com）漫画源：搜索、人气列表、最近更新、章节与图集。',
  homepage: 'https://www.xmanhua.com',
  language: 'zh',
  kind: 'manga',
  nsfw: false,
  tags: ['漫画', '内置'],
  script: XMANHUA_SCRIPT,
  config: { baseUrl: 'https://www.xmanhua.com' },
  builtin: true,
  enabled: true,
});

/* ========================================================================== */
/*                             漫画盘（manhuapan）                            */
/* ========================================================================== */

function manhuapanSource(ctx) {
  const cfg = ctx.config || {};
  const BASE = String(cfg.baseUrl || 'https://www.manhuapan.com').replace(/\/+$/, '');
  const IMG = String(cfg.imageHost || 'https://img.fzacg.com').replace(/\/+$/, '');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  const PAGE_SIZE = 30;

  function pageNo(page) { const n = Math.floor(Number(page)); return n > 0 ? n : 1; }
  function enc(s) { return ctx.encode(String(s == null ? '' : s)); }
  function text(html) {
    return String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }
  function abs(u) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.indexOf('//') === 0) return 'https:' + s;
    return BASE + (s.charAt(0) === '/' ? s : '/' + s);
  }
  function headers(ref) {
    return { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: ref || (BASE + '/manhua/') };
  }
  async function getHtml(url, ref) {
    return await ctx.getText(url, { headers: headers(ref), timeout: 20000 });
  }

  function parseCatalogue(html) {
    const out = [];
    const seen = {};
    const re = /<article[^>]*>([\s\S]*?)<\/article>/g;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const b = m[1];
      const hm = /<a[^>]*href="\/([a-z0-9-]+)\/"[^>]*>/.exec(b);
      if (!hm) continue;
      const id = hm[1];
      if (seen[id] || id === 'manhua' || id === 'news' || id === 'about' || id === 'login') continue;
      let title = '';
      const tm = /title="([^"]*)"/.exec(b);
      if (tm) title = text(tm[1]).replace(/漫画$/, '');
      if (!title) {
        const tm2 = /class="[^"]*"[^>]*href="\/[a-z0-9-]+\/"[^>]*>([^<]+)<\/a>/.exec(b);
        if (tm2) title = text(tm2[1]);
      }
      const im = /<img[^>]*src="([^"]+)"/.exec(b);
      seen[id] = 1;
      out.push({
        id: id,
        title: title || ('漫画 ' + id),
        author: '',
        cover: im ? abs(im[1]) : '',
        description: '',
        tags: [],
      });
    }
    return out;
  }

  let catalogueCache = null;
  let catalogueAt = 0;
  async function catalogue() {
    if (catalogueCache && Date.now() - catalogueAt < 60000) return catalogueCache;
    const html = await getHtml(BASE + '/manhua/');
    catalogueCache = parseCatalogue(html);
    catalogueAt = Date.now();
    return catalogueCache;
  }

  async function search(keyword, page) {
    const kw = String(keyword || '').trim().toLowerCase();
    if (!kw) return [];
    const all = await catalogue();
    const hit = all.filter(function (it) { return String(it.title || '').toLowerCase().indexOf(kw) >= 0; });
    const p = pageNo(page);
    return hit.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE);
  }

  async function hot(page) {
    const all = await catalogue();
    const p = pageNo(page);
    return all.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE);
  }

  async function latest(page) { return hot(page); }
  async function categories() { return []; }
  async function category() { return []; }

  async function chapters(mangaId) {
    const slug = String(mangaId || '').trim();
    if (!/^[a-z0-9-]+$/i.test(slug)) throw new Error('漫画 ID 无效');
    const html = await getHtml(BASE + '/' + slug + '/');
    const map = {};
    const seen = {};
    const re = new RegExp('<a[^>]*href="/' + slug + '/(\\d+)/"[^>]*>([\\s\\S]*?)</a>', 'g');
    let m;
    while ((m = re.exec(String(html || '')))) {
      const cid = m[1];
      if (seen[cid]) continue;
      let t = text(m[2]).replace(/[→\s]+$/g, '').trim();
      if (!t || /开始阅读|查看章节/.test(t)) continue;
      seen[cid] = 1;
      map[cid] = t;
    }
    const ids = Object.keys(map);
    if (!ids.length) throw new Error('漫画盘：没有取到章节列表');
    const out = ids.map(function (cid) {
      return { id: cid, title: map[cid], number: Number(cid) || 0, date: '', extra: { slug: slug } };
    });
    out.sort(function (a, b) { return (a.number - b.number); });
    return out;
  }

  async function pages(chapterId, chapter) {
    const cid = String(chapterId || '').replace(/[^0-9]/g, '');
    const slug = (chapter && chapter.extra && chapter.extra.slug) || '';
    if (!cid || !slug) throw new Error('章节 ID 无效');
    const pageUrl = BASE + '/' + slug + '/' + cid + '/';
    const html = await getHtml(pageUrl);
    const m = /cont:\s*\[([\s\S]*?)\]/.exec(html);
    if (!m) throw new Error('漫画盘：章节数据解析失败');
    let arr = [];
    try { arr = JSON.parse('[' + m[1] + ']'); } catch (e) { arr = []; }
    const out = [];
    const seen = {};
    for (let i = 0; i < arr.length; i++) {
      const p = String(arr[i] || '').trim();
      if (!p) continue;
      const u = /^https?:\/\//i.test(p) ? p : (IMG + '/' + p.replace(/^\/+/, ''));
      if (seen[u]) continue;
      seen[u] = 1;
      out.push({ url: u, headers: { Referer: pageUrl, 'User-Agent': UA } });
    }
    if (!out.length) throw new Error('漫画盘：没有取到章节图片');
    return out;
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    pages: pages,
  };
}

export const MANHUAPAN_SCRIPT = 'return (' + manhuapanSource.toString() + ')(ctx);';

EXTRA_BUILTINS.push({
  id: 'manhuapan',
  name: '漫画盘',
  version: '1.0.0',
  author: '南宫漫画',
  description: '内置漫画盘（manhuapan.com）漫画源：搜索、漫画库、章节目录与图集（章节图片内嵌于页面数据）。',
  homepage: 'https://www.manhuapan.com',
  language: 'zh',
  kind: 'manga',
  nsfw: false,
  tags: ['漫画', '内置'],
  script: MANHUAPAN_SCRIPT,
  config: { baseUrl: 'https://www.manhuapan.com', imageHost: 'https://img.fzacg.com' },
  builtin: true,
  enabled: true,
});
