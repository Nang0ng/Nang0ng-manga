// 新内置源连网冒烟测试：搜索 → 章节 → 图集 → 首图可下载
// 用法：node tests/live-extra.mjs
import { pick } from '../android/assets/www/js/core.js';
import { builtinPlugins, createRuntime } from '../android/assets/www/js/engine.js';
import { jmSegments } from '../android/assets/www/js/imgdecode.js';

function decode(bytes, ct) {
  const m = /charset\s*=\s*"?([\w-]+)"?/i.exec(String(ct || ''));
  try {
    return new TextDecoder(m ? (m[1] === 'gb2312' ? 'gbk' : m[1].toLowerCase()) : 'utf-8').decode(bytes);
  } catch (e) {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

const APP_UA = 'Mozilla/5.0 (Linux; Android 12; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

function makeCtx(plugin) {
  const getText = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const init = { method, headers: { 'User-Agent': APP_UA, ...(opts.headers || {}) }, redirect: 'follow' };
    if (opts.body !== undefined && method !== 'GET') init.body = opts.body;
    const res = await fetch(url, init);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + url);
    if (opts.encoding) {
      try { return new TextDecoder(opts.encoding).decode(buf); } catch (e) { /* fallthrough */ }
    }
    return decode(buf, res.headers.get('content-type'));
  };
  const getJSON = async (url, opts = {}) => JSON.parse(await getText(url, opts));
  return {
    config: plugin.config || {},
    settings: {},
    encode: encodeURIComponent,
    pick,
    get: getText,
    getText,
    getJSON,
    proxy: (u) => u,
    log: () => {},
  };
}

let failed = 0;
function check(name, cond, extra = '') {
  if (cond) console.log('  ok   ' + name + (extra ? '  ' + extra : ''));
  else { failed++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); }
}

const SEARCH_TERMS = {
  jm: '海贼',
  manhuagui: '海贼王',
  kanman: '',
  zaimanhua: '',
  dm5: '海贼',
  mangabz: '海贼',
  manhuaren: '海贼',
  wnacg: '海贼',
  nhentai: 'test',
  ehentai: 'test',
  jisu: '海贼',
  xmanhua: '鬼滅',
  manhuapan: '海贼',
};

async function testSource(plugin) {
  console.log('== ' + plugin.name + ' (' + plugin.id + ') ==');
  const rt = createRuntime(plugin, makeCtx(plugin));
  let list = [];
  try {
    list = await rt.hot(1);
    check('热门/首页', list.length > 0, list[0] ? list[0].title : '');
  } catch (e) {
    check('热门/首页', false, String(e.message || e));
  }
  if (!list.length) {
    try { list = await rt.latest(1); check('最新', list.length > 0, list[0] ? list[0].title : ''); }
    catch (e) { check('最新', false, String(e.message || e)); }
  }
  const kw = SEARCH_TERMS[plugin.id] || '';
  try {
    const found = await rt.search(kw, 1);
    check('搜索(' + (kw || '空)'), found.length > 0, found[0] ? found[0].title : '0 条');
    if (found.length) list = found;
  } catch (e) {
    check('搜索', false, String(e.message || e));
  }
  if (!list.length) return;
  let book = list[0];
  let chapters = [];
  let lastErr = '';
  for (const cand of list.slice(0, 6)) {
    try {
      chapters = await rt.chapters(cand.id, cand);
      if (chapters.length) { book = cand; break; }
    } catch (e) { lastErr = String(e.message || e); }
  }
  check('章节', chapters.length > 0, chapters.length ? ('共 ' + chapters.length + ' 章 · 首章 ' + (chapters[0] ? chapters[0].title : '')) : lastErr);
  if (!chapters.length) return;
  try {
    const pages = await rt.pages(chapters[0].id, chapters[0]);
    check('图集', pages.length > 0, '共 ' + pages.length + ' 页');
    if (!pages.length) return;
    if (plugin.id === 'jm') {
      check('禁漫分片信息', pages[0].decode && typeof pages[0].decode.num === 'number', 'num=' + (pages[0].decode && pages[0].decode.num));
      const segs = jmSegments(1000, 6);
      check('禁漫分片布局', segs.length === 6 && segs[0].h === 170 && segs[5].yDst === 834, JSON.stringify(segs[0]));
    }
    const res = await fetch(pages[0].url, { headers: { 'User-Agent': APP_UA, ...(pages[0].headers || {}) } });
    const blob = await res.blob();
    check('首图可下载', res.ok && blob.size > 500, 'HTTP ' + res.status + ' · ' + blob.size + ' bytes · ' + blob.type);
  } catch (e) {
    check('图集/首图', false, String(e.message || e));
  }
}

async function main() {
  const plugins = builtinPlugins();
  for (const id of ['jm', 'manhuagui', 'kanman', 'zaimanhua', 'dm5', 'mangabz', 'manhuaren', 'wnacg', 'nhentai', 'ehentai', 'jisu', 'xmanhua', 'manhuapan']) {
    const plugin = plugins.find((p) => p.id === id);
    if (!plugin) { check('内置源 ' + id, false, '未找到'); continue; }
    try { await testSource(plugin); } catch (e) { check(id, false, String(e && e.message || e)); }
  }
  console.log(failed ? ('\n有 ' + failed + ' 项失败') : '\n全部通过');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('测试异常', e); process.exit(1); });
