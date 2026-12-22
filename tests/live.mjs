// 连网冒烟测试：用真实拷贝漫画接口跑一遍「搜索 → 章节 → 图片」「搜索 → 卷章 → 正文」
// 用法：node tests/live.mjs
import { pick } from '../android/assets/www/js/core.js';
import { builtinPlugins, createRuntime } from '../android/assets/www/js/engine.js';

const UA = 'Mozilla/5.0 (Linux; Android 12; HUAWEI) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';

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
    const res = await fetch(url, { headers: opts.headers || {}, redirect: 'follow' });
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + url + ' :: ' + decode(buf, res.headers.get('content-type')).slice(0, 120));
    if (opts.encoding) {
      try { return new TextDecoder(opts.encoding).decode(buf); } catch (e) { /* fallthrough */ }
    }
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

async function main() {
  const plugins = builtinPlugins();
  const manga = plugins.find((p) => p.id === 'copymanga');
  const novel = plugins.find((p) => p.id === 'copymanga.novel');

  console.log('== 拷贝漫画（真实接口）==');
  const rt = createRuntime(manga, makeCtx(manga));
  const hot = await rt.hot(1);
  check('热门', hot.length > 0, hot[0] ? hot[0].title : '');
  const latest = await rt.latest(1);
  check('最新', latest.length > 0, latest[0] ? latest[0].title : '');
  const found = await rt.search('海贼', 1);
  check('搜索', found.length > 0, found[0] ? found[0].title : '');
  const cats = await rt.categories();
  check('分类', cats.length > 0, '共 ' + cats.length + ' 个');
  const catList = await rt.category(cats[0].id, 1);
  check('分类内容', catList.length > 0, catList[0] ? catList[0].title : '');
  const detailBook = found[0] || hot[0];
  const chapters = await rt.chapters(detailBook.id, detailBook);
  check('章节', chapters.length > 0, '共 ' + chapters.length + ' 话');
  const pages = await rt.pages(chapters[0].id, chapters[0]);
  check('图集', pages.length > 0, '共 ' + pages.length + ' 页');
  if (pages.length) {
    const res = await fetch(pages[0].url, { headers: pages[0].headers });
    const blob = await res.blob();
    check('第一页图片可下载', res.ok && blob.size > 500, 'HTTP ' + res.status + ' · ' + blob.size + ' bytes · ' + blob.type);
  }

  console.log('== 拷贝漫画·小说（真实接口）==');
  const nrt = createRuntime(novel, makeCtx(novel));
  const novels = await nrt.search('神', 1);
  check('小说搜索', novels.length > 0, novels[0] ? novels[0].title : '');
  const nhot = await nrt.hot(1);
  check('小说热门', nhot.length > 0, nhot[0] ? nhot[0].title : '');
  const ncats = await nrt.categories();
  check('小说分类', ncats.length > 0, '共 ' + ncats.length + ' 个');
  const nb = novels[0] || nhot[0];
  const nch = await nrt.chapters(nb.id, nb);
  check('小说卷章', nch.length > 0, '共 ' + nch.length + ' 章');
  if (nch.length) {
    const text = await nrt.content(nch[0].id, nch[0]);
    check('小说正文', text.length > 100, text.length + ' 字 · ' + text.slice(0, 30).replace(/\n/g, ' '));
  }

  console.log(failed ? ('\n有 ' + failed + ' 项失败') : '\n全部通过');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('测试异常：', e); process.exit(1); });
