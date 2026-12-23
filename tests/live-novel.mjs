// 连网冒烟测试：新增内置小说源与成人动漫源（搜索 → 目录 → 正文 / 播放地址）
// 用法：node tests/live-novel.mjs
import { pick } from '../android/assets/www/js/core.js';
import { builtinPlugins, createRuntime } from '../android/assets/www/js/engine.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

function decode(bytes, ct) {
  const m = /charset\s*=\s*"?([\w-]+)"?/i.exec(String(ct || ''));
  try {
    return new TextDecoder(m ? (m[1] === 'gb2312' ? 'gbk' : m[1].toLowerCase()) : 'utf-8').decode(bytes);
  } catch (e) {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function makeCtx(plugin) {
  const getText = async (url, opts = {}) => {
    const init = { method: opts.method || 'GET', headers: opts.headers || {}, redirect: 'follow' };
    if (opts.body !== undefined && init.method !== 'GET') init.body = opts.body;
    const res = await fetch(url, init);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + url + ' :: ' + decode(buf, res.headers.get('content-type')).slice(0, 120));
    return decode(buf, res.headers.get('content-type'));
  };
  const getJSON = async (url, opts = {}) => {
    const text = await getText(url, opts);
    try { return JSON.parse(text); } catch (e) { throw new Error('非 JSON(' + url + ')：' + text.slice(0, 80)); }
  };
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

const NOVEL_KW = { 'novel.biquge365': '斗破苍穹', 'novel.bqg52': '斗破苍穹', 'novel.quanben': '斗破苍穹' };

async function testNovel(p) {
  console.log('== ' + p.name + ' (' + p.id + ') ==');
  const rt = createRuntime(p, makeCtx(p));
  const cats = await rt.categories().catch(() => []);
  check('分类', cats.length > 0, '共 ' + cats.length + ' 个');
  const hot = await rt.hot(1).catch((e) => { console.log('    hot err:', e.message); return []; });
  check('首页列表', hot.length > 0, hot[0] ? hot[0].title : '');
  if (cats[0]) {
    const cl = await rt.category(cats[0].id, 1).catch((e) => { console.log('    cat err:', e.message); return []; });
    check('分类列表', cl.length > 0, cl[0] ? cl[0].title : '');
  }
  const kw = NOVEL_KW[p.id] || '斗破苍穹';
  const found = await rt.search(kw, 1).catch((e) => { console.log('    search err:', e.message); return []; });
  check('搜索', found.length > 0, (found[0] ? found[0].title + ' / ' + found[0].author + ' / id=' + found[0].id : '') + ' 结果数=' + found.length);
  const book = found[0] || hot[0];
  if (!book) return;
  const chapters = await rt.chapters(book.id, book).catch((e) => { console.log('    chapters err:', e.message); return []; });
  check('章节', chapters.length > 0, '共 ' + chapters.length + ' 章；首章=' + (chapters[0] ? chapters[0].title : '') + '；末章=' + (chapters[chapters.length - 1] ? chapters[chapters.length - 1].title : ''));
  const pickIdx = chapters.length > 3 ? 2 : 0;
  const ch = chapters[pickIdx];
  if (ch) {
    const content = await rt.content(ch.id, ch).catch((e) => { console.log('    content err:', e.message); return ''; });
    check('正文', content.length > 80, 'len=' + content.length + ' 片段=' + content.slice(0, 40).replace(/\n/g, ' '));
  }
}

async function testAnime(p) {
  console.log('== ' + p.name + ' (' + p.id + ') ==');
  const rt = createRuntime(p, makeCtx(p));
  const cats = await rt.categories().catch(() => []);
  check('分类', cats.length > 0, cats.map((c) => c.name).join(' / '));
  const hot = await rt.hot(1).catch((e) => { console.log('    hot err:', e.message); return []; });
  check('首页列表', hot.length > 0, hot[0] ? hot[0].title : '');
  const found = await rt.search('人妻', 1).catch((e) => { console.log('    search err:', e.message); return []; });
  check('搜索', found.length > 0, (found[0] ? found[0].title + ' / id=' + found[0].id : '') + ' 结果数=' + found.length);
  const book = found[0] || hot[0];
  if (!book) return;
  const chapters = await rt.chapters(book.id, book).catch((e) => { console.log('    chapters err:', e.message); return []; });
  check('剧集', chapters.length > 0, '共 ' + chapters.length + ' 集' + (chapters[0] ? '；首集=' + chapters[0].title : ''));
  const ch = chapters[0];
  if (ch) {
    const play = await rt.play(ch.id, ch).catch((e) => { console.log('    play err:', e.message); return null; });
    check('播放地址', !!(play && play.url), play ? (play.type + ' ' + play.url.slice(0, 70) + ' lines=' + play.lines.length) : '');
  }
}

async function main() {
  const plugins = builtinPlugins();
  for (const id of ['novel.biquge365', 'novel.bqg52', 'novel.quanben']) {
    const p = plugins.find((x) => x.id === id);
    if (!p) { failed++; console.log('MISSING ' + id); continue; }
    try { await testNovel(p); } catch (e) { failed++; console.log('  FAIL 异常 ' + (e && e.stack || e)); }
  }
  for (const id of ['anime.modu.lifan', 'anime.ikun.lifan', 'anime.iqiyi.lifan', 'anime.yutu.lifan', 'anime.xingye.lifan',
    'anime.honglou.lifan', 'anime.xingba.lifan', 'anime.souav.lifan', 'anime.hei.lifan']) {
    const p = plugins.find((x) => x.id === id);
    if (!p) { failed++; console.log('MISSING ' + id); continue; }
    try { await testAnime(p); } catch (e) { failed++; console.log('  FAIL 异常 ' + (e && e.stack || e)); }
  }
  console.log(failed ? ('\n共 ' + failed + ' 项失败') : '\n全部通过');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
