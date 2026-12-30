// 南宫漫画 / 核心与插件运行时测试（不依赖浏览器）
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  pick, zipStore, decodeAny, encodeShareCode, normalizePlugin, serializePlugin,
  classifyNsfw, isNsfwText, isNsfwLabel, sanitizeFilename, humanSize, crc32, toBase64, fromBase64,
  validatePlugin, NSFW_KEYWORDS, savedLocationText, exportLocationText,
} from '../android/assets/www/js/core.js';
import {
  builtinPlugins, builtinCatalog, createRuntime, PluginManager, normalizeChapters, normalizeSearch, normalizePages, normalizePlay, STORAGE_KEY,
} from '../android/assets/www/js/engine.js';
import { jmSegments } from '../android/assets/www/js/imgdecode.js';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + ' :: ' + (e && e.message));
  }
}
async function testAsync(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + ' :: ' + (e && e.message));
  }
}

console.log('== core ==');

test('pick 点路径与通配', () => {
  const o = { a: { b: [{ c: 1 }, { c: 2 }] } };
  assert.equal(pick(o, 'a.b[0].c'), 1);
  assert.deepEqual(pick(o, 'a.b[*].c'), [1, 2]);
  assert.equal(pick(o, 'a.x.y'), undefined);
});

test('导出保存位置文案', () => {
  assert.equal(savedLocationText('Download/南宫漫画/书名.txt'), '我的手机 > Download > 南宫漫画 > 书名.txt');
  assert.equal(savedLocationText('/storage/emulated/0/Download/南宫漫画/书.cbz'), '我的手机 > Download > 南宫漫画 > 书.cbz');
  assert.equal(savedLocationText('/storage/emulated/0/Android/data/com.nangong.manga/files/Download/a.txt'),
    '应用专属目录（Android/data/com.nangong.manga/files/Download） > a.txt');
  assert.equal(savedLocationText('/var/mobile/Containers/Data/Application/ABC/Documents/Downloads/书.txt'),
    '文件 App > 我的 iPhone > 南宫漫画 > Downloads > 书.txt');
  assert.equal(savedLocationText('', 'file.txt'), 'file.txt');
  assert.equal(savedLocationText('C:\\tmp\\x.txt'), 'C:/tmp/x.txt');
  assert.equal(exportLocationText('android'), '我的手机 > Download > 南宫漫画');
  assert.equal(exportLocationText('ios'), '文件 App > 我的 iPhone > 南宫漫画 > Downloads');
  assert.equal(exportLocationText(''), '浏览器下载目录');
});

test('插件规范化与分享码往返', () => {
  const p = {
    id: 'demo.one', name: '演示一', version: '1.0.0', kind: 'novel', nsfw: false,
    script: 'return { async search(){ return []; } };', config: { baseUrl: 'https://x' },
  };
  const r = normalizePlugin(p);
  assert.equal(r.ok, true);
  assert.equal(r.plugin.kind, 'novel');
  const code = encodeShareCode(r.plugin);
  assert.ok(code.startsWith('MH1.'));
  const back = decodeAny(code);
  assert.equal(back.ok, true);
  assert.equal(back.plugins[0].id, 'demo.one');
  assert.equal(back.plugins[0].kind, 'novel');
  const json = serializePlugin(back.plugins[0]);
  assert.ok(json.includes('"schema": "mangahub.plugin/1"'));
});

test('非法插件被拒绝', () => {
  assert.equal(validatePlugin('not json').ok, false);
  assert.equal(validatePlugin({ id: 'x', name: 'x', script: '' }).ok, false);
  assert.equal(validatePlugin({ id: 'bad id', name: 'x', script: 'return {};' }).ok, false);
});

test('成人内容自动分类', () => {
  assert.equal(classifyNsfw({ title: 'R18 特辑', tags: [], description: '' }), true);
  assert.equal(classifyNsfw({ title: '普通冒险故事', tags: ['冒险'], description: '少年热血' }), false);
  assert.equal(isNsfwText('Bleach 死神'), false, 'bleach 不应误判');
  assert.equal(isNsfwText('Avatar 阿凡达'), false, 'avatar 不应误判');
  assert.equal(isNsfwText('海贼王'), false);
  assert.equal(isNsfwText('18禁 同人本'), true);
  assert.equal(isNsfwText('異世界Green hat man～用最強技能讓基友的女人惡墮'), true, '恶堕应识别');
  assert.equal(isNsfwText('鬼畜英雄'), true, '鬼畜应识别');
  assert.equal(classifyNsfw({ title: '星期一的豐滿', tags: [], description: '' }), true, '擦边标题应识别');
  assert.equal(classifyNsfw({ title: '花咲家的性福生活', tags: [], description: '' }), true, '性福标题应识别');
  assert.equal(classifyNsfw({ title: '普通冒险故事', tags: [], description: '人物塑造丰满，剧情热血' }), false, '简介里普通词不误伤');
  // 普通源（如拷贝漫画）里常见的日文成人标题 / 英文字成人标题也要能识别
  assert.equal(isNsfwText('処女の微熱'), true, '日文 処女 应识别');
  assert.equal(isNsfwText('えっちーみっくす!!'), true, '日文 えっち 应识别');
  assert.equal(isNsfwText('発情セックスDays'), true, '日文 セックス 应识别');
  assert.equal(isNsfwText('Bitch Trap'), true, '英文 Bitch 应识别');
  assert.equal(classifyNsfw({ title: '伊織もえ寫真合集', tags: [], description: '' }), true, '寫真合集应识别');
  assert.equal(classifyNsfw({ title: '來購買成人用品的優等生', tags: [], description: '' }), true, '成人用品应识别');
  assert.equal(classifyNsfw({ title: '黑色四叶草', tags: ['日韩动漫'], description: '' }), false, '普通动漫不误判');
  assert.equal(classifyNsfw({ title: '我的青春恋爱物语果然有问题', tags: ['恋爱'], description: '' }), false, '恋爱标签不误判');
  assert.equal(isNsfwLabel('雜誌附贈寫真集'), true, '写真分类应识别');
  assert.equal(isNsfwLabel('無修正'), true, '無修正分类应识别');
  assert.equal(isNsfwLabel('港台三级'), true, '三级分类应识别');
  assert.equal(isNsfwLabel('两性课堂'), true, '两性课堂分类应识别');
  assert.equal(isNsfwLabel('有声动漫'), false, '有声动漫不是成人分类');
  assert.equal(isNsfwLabel('校园'), false, '校园不是成人分类');
  // 拷贝漫画搜索接口不带标签：靠标题也要兜住常见的榨乳 / 扶她 / 口交类条目
  assert.equal(classifyNsfw({ title: '乳榨', tags: [], description: '' }), true, '乳榨应识别');
  assert.equal(classifyNsfw({ title: '榨乳獵人的異世界榨乳紀', tags: [], description: '' }), true, '榨乳应识别');
  assert.equal(classifyNsfw({ title: '扶她榨乳挑战', tags: [], description: '' }), true, '扶她应识别');
  assert.equal(classifyNsfw({ title: '口榨舰16型的深喉口交训练', tags: [], description: '' }), true, '口交/深喉应识别');
  assert.equal(classifyNsfw({ title: '海贼淫传', tags: [], description: '' }), true, '淫字标题应识别');
  assert.equal(classifyNsfw({ title: '不是怎么老被榨啊', tags: [], description: '' }), true, '被榨应识别');
  assert.equal(classifyNsfw({ title: '海贼王', tags: [], description: '' }), false, '普通海贼王不误判');
  assert.ok(NSFW_KEYWORDS.length > 10);
});

test('ZIP store 基本结构', () => {
  const bytes = zipStore([{ name: 'a.txt', data: 'hello' }, { name: '中文.txt', data: '世界' }]);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);
  assert.ok(bytes.length > 60);
  // EOCD 入口数量
  const dv = new DataView(bytes.buffer, bytes.length - 22, 22);
  assert.equal(dv.getUint32(0, true), 0x06054b50);
  assert.equal(dv.getUint16(10, true), 2);
});

test('CRC32 与 base64', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const b = new TextEncoder().encode('南宫漫画');
  assert.deepEqual(fromBase64(toBase64(b)), b);
});

test('sanitizeFilename 与 humanSize', () => {
  assert.equal(sanitizeFilename('a/b/c:d?.jpg'), 'a_b_c_d_.jpg');
  assert.equal(humanSize(2048), '2.0 KB');
});

console.log('== plugins ==');

test('内置插件全部通过校验', () => {
  const list = builtinPlugins();
  assert.ok(list.length >= 5);
  for (const p of list) {
    assert.ok(p.id && p.name && p.script.length > 10);
    assert.ok(p.kind === 'manga' || p.kind === 'novel' || p.kind === 'anime');
  }
  const cat = builtinCatalog();
  assert.ok(cat.find((x) => x.id === 'copymanga'));
  assert.ok(cat.find((x) => x.id === 'copymanga.novel'));
});

test('PluginManager 安装 / 停用 / 分享码', () => {
  const mem = {};
  const storage = { get: (k) => mem[k], set: (k, v) => { mem[k] = v; } };
  const pm = new PluginManager({ storage });
  assert.ok(pm.get('copymanga'));
  assert.equal(pm.setEnabled('copymanga', false), true);
  assert.equal(pm.get('copymanga').enabled, false);
  const code = pm.shareCode('copymanga');
  const res = pm.importText(code);
  assert.equal(res.ok, true);
  assert.ok(res.replaced.includes('copymanga'));
});

test('normalizeChapters 保留 extra', () => {
  const list = normalizeChapters([{ id: 'c1', title: 't', number: 1, extra: { start: 0, end: 10 } }]);
  assert.deepEqual(list[0].extra, { start: 0, end: 10 });
});

test('normalizeSearch 计算 nsfw 与来源', () => {
  const out = normalizeSearch([{ id: '1', title: 'R18 合集' }], { id: 's', name: 'S', kind: 'manga' });
  assert.equal(out[0].nsfw, true);
  assert.equal(out[0].sourceId, 's');
});

const ctxFactory = (routes) => {
  const calls = [];
  const getJSON = async (url, opts) => {
    calls.push(url);
    const key = Object.keys(routes).find((r) => url.includes(r));
    if (!key) throw new Error('未 mock 的请求：' + url);
    const v = routes[key];
    return typeof v === 'function' ? v(url, opts) : v;
  };
  const getText = async (url, opts) => {
    calls.push(url);
    const key = Object.keys(routes).find((r) => url.includes(r));
    if (!key) throw new Error('未 mock 的请求：' + url);
    const v = routes[key];
    return typeof v === 'function' ? v(url, opts) : v;
  };
  return {
    calls,
    ctx: {
      config: { baseUrl: 'https://mock.test' },
      settings: {},
      encode: encodeURIComponent,
      pick: (o, p) => pick(o, p),
      getJSON,
      getText,
      get: async (url, opts) => getText(url, opts),
      log: () => {},
    },
  };
};

await testAsync('拷贝漫画源：搜索 → 章节 → 图集', async () => {
  const { ctx, calls } = ctxFactory({
    '/api/v3/search/comic': { code: 200, results: { list: [
      { name: '海贼王', path_word: 'p1', cover: 'https://img/c.jpg', author: [{ name: '尾田' }], theme: [{ name: '冒险' }] },
    ] } },
    '/group/default/chapters': { code: 200, results: { list: [
      { uuid: 'u1', name: '第1话' }, { uuid: 'u2', name: '第2话' }, { uuid: 'u10', name: '第10话' },
    ], total: 3 } },
    '/chapter2/u1': { code: 200, results: { chapter: { contents: [{ url: 'https://img/1.jpg' }, { url: 'https://img/2.jpg' }] } } },
    '/comic/p1/chapter/u1': { code: 200, results: { chapter: { contents: [{ url: 'https://img/1.jpg' }, { url: 'https://img/2.jpg' }] } } },
    '/h5/filterIndex/comic/tags': { code: 200, results: { theme: [{ name: '冒险', path_word: 'maoxian' }, { name: 'R18 精选', path_word: 'r18' }] } },
    '/theme/comic/count': { code: 200, results: { list: [{ name: '冒险', path_word: 'maoxian' }, { name: 'R18 精选', path_word: 'r18' }] } },
    '/ranks': { code: 200, results: { list: [{ comic: { name: '热门一本', path_word: 'hot1', cover: '', author: [] } }] } },
    '/comics': { code: 200, results: { list: [{ name: '最新一本', path_word: 'new1', cover: '', author: [] }] } },
  });
  const plugin = builtinPlugins().find((p) => p.id === 'copymanga');
  const rt = createRuntime(plugin, ctx);
  const list = await rt.search('海贼', 1);
  assert.equal(list.length, 1);
  assert.equal(list[0].title, '海贼王');
  assert.equal(list[0].author, '尾田');
  assert.deepEqual(list[0].tags, ['冒险']);
  assert.equal(list[0].kind, 'manga');
  const chs = await rt.chapters('p1', list[0]);
  assert.equal(chs.length, 3);
  assert.equal(chs[0].title, '第1话');
  assert.ok(chs[0].id.startsWith('p1::'));
  const pages = await rt.pages(chs[0].id, chs[0]);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].url, 'https://img/1.jpg');
  assert.ok(pages[0].headers.platform === '3');
  assert.ok(calls.some((u) => u.includes('/api/v3/comic/p1/chapter/u1')));
  const cats = await rt.categories();
  assert.equal(cats.length, 2);
  assert.equal(cats[1].nsfw, true, 'R18 标签自动归入成人分类');
  const hot = await rt.hot(1);
  assert.equal(hot[0].title, '热门一本');
  const latest = await rt.latest(1);
  assert.equal(latest[0].title, '最新一本');
  const catList = await rt.category('maoxian', 1);
  assert.equal(catList[0].title, '最新一本');
});

await testAsync('拷贝漫画源：空壳线路不拦路（章节为空自动换线）', async () => {
  const routes = {
    'https://a.test': {
      '/group/default/chapters': { code: 200, results: { list: [], total: 0, limit: 100, offset: 0 } },
    },
    'https://b.test': {
      '/group/default/chapters': { code: 200, results: { list: [{ uuid: 'x1', name: '第1话' }], total: 1, limit: 100, offset: 0 } },
    },
  };
  const ctx = {
    config: { baseUrl: 'https://a.test,https://b.test' },
    settings: {},
    encode: encodeURIComponent,
    pick: (o, p) => pick(o, p),
    getJSON: async (url) => {
      const host = Object.keys(routes).find((h) => url.startsWith(h + '/'));
      if (!host) throw new Error('unexpected ' + url);
      const path = Object.keys(routes[host]).find((p) => url.includes(p));
      if (!path) throw new Error('unexpected ' + url);
      return routes[host][path];
    },
    getText: async () => '',
    log: () => {},
  };
  const plugin = builtinPlugins().find((p) => p.id === 'copymanga');
  const rt = createRuntime(plugin, ctx);
  const chs = await rt.chapters('p1', {});
  assert.equal(chs.length, 1);
  assert.equal(chs[0].title, '第1话');
});

await testAsync('拷贝漫画源：同名请求合并 + 短缓存命中', async () => {
  let hits = 0;
  const { ctx } = ctxFactory({
    '/api/v3/search/comic': async () => {
      hits++;
      await new Promise((r) => setTimeout(r, 30));
      return { code: 200, results: { list: [{ name: '缓存本', path_word: 'c1' }] } };
    },
  });
  ctx.config.baseUrl = 'https://mock.test,https://www.manga2024.com,https://api.2024manga.com,https://www.2024manga.com,https://www.manga2026.xyz,https://api.manga2026.xyz';
  const plugin = builtinPlugins().find((p) => p.id === 'copymanga');
  const rt = createRuntime(plugin, ctx);
  const [a, b] = await Promise.all([rt.search('缓存', 1), rt.search('缓存', 1)]);
  assert.equal(a[0].title, '缓存本');
  assert.equal(b[0].title, '缓存本');
  const c = await rt.search('缓存', 1);
  assert.equal(c.length, 1);
  // 每条线路各打一次，但并发两次 + 后续一次都命中合并/缓存，不再多发请求
  assert.equal(hits, 6, '并发合并后请求数应为线路数（6），实际 ' + hits);
});

await testAsync('拷贝漫画源：粘性线路变慢时对冲换线（≈800ms 而不是等满超时）', async () => {
  let slowCalls = 0;
  let fastCalls = 0;
  const okSlow = { code: 200, results: { list: [{ name: '慢线路', path_word: 's1' }] } };
  const okFast = { code: 200, results: { list: [{ name: '快线路', path_word: 'f1' }] } };
  const ctx = {
    config: { baseUrl: 'https://slow.test,https://fast.test' },
    settings: {},
    encode: encodeURIComponent,
    pick: (o, p) => pick(o, p),
    getJSON: async (url) => {
      if (url.startsWith('https://slow.test/')) {
        slowCalls++;
        if (slowCalls === 1) return okSlow;
        await new Promise((r) => setTimeout(r, 5000));
        return okSlow;
      }
      if (url.startsWith('https://fast.test/')) {
        fastCalls++;
        if (fastCalls === 1) throw new Error('首次故障');
        await new Promise((r) => setTimeout(r, 20));
        return okFast;
      }
      throw new Error('unexpected ' + url);
    },
    getText: async () => '',
    log: () => {},
  };
  const plugin = builtinPlugins().find((p) => p.id === 'copymanga');
  const rt = createRuntime(plugin, ctx);
  const first = await rt.search('对冲', 1);
  assert.equal(first[0].title, '慢线路');
  const t0 = Date.now();
  const second = await rt.search('换线', 1);
  const cost = Date.now() - t0;
  assert.equal(second[0].title, '快线路');
  assert.ok(cost < 3000, '对冲换线耗时 ' + cost + 'ms，应远小于 5s 超时');
});

test('内置源升级：旧默认线路替换，启用状态保留', () => {
  const mem = {};
  const storage = { get: (k) => mem[k], set: (k, v) => { mem[k] = v; } };
  const oldPlugin = {
    id: 'copymanga', name: '拷贝漫画', version: '1.3.0',
    script: 'return { async chapters(){ return []; } };',
    config: { baseUrl: 'https://www.manga2024.com,https://api.copymanga.fun,https://api.copy5000.com' },
  };
  storage.set(STORAGE_KEY, JSON.stringify({ copymanga: { plugin: oldPlugin, enabled: false, builtin: true } }));
  const pm = new PluginManager({ storage });
  const p = pm.get('copymanga');
  assert.equal(p.version, '1.5.0');
  assert.equal(p.enabled, false);
  assert.ok(!String(p.config.baseUrl).includes('api.copymanga.fun'), '旧默认 baseUrl 应替换');
  assert.ok(p.script.includes('2024manga.com'));
});

test('内置源旧记录缺成人标记时自动纠正', () => {
  const mem = {};
  const storage = { get: (k) => mem[k], set: (k, v) => { mem[k] = v; } };
  // 模拟旧版本保存的内置源记录：没有 nsfw 字段、脚本也没变，不会走版本升级分支
  const oldPlugin = {
    id: 'jm', name: '禁漫天堂 (JM)', version: '1.0.0',
    script: 'return { async chapters(){ return []; } };',
    config: { apiHost: 'x' },
  };
  storage.set(STORAGE_KEY, JSON.stringify({ jm: { plugin: oldPlugin, enabled: true, builtin: true } }));
  const pm = new PluginManager({ storage });
  const p = pm.get('jm');
  assert.equal(p.nsfw, true, '旧的禁漫内置记录应被重新标记为成人源');
  assert.equal(p.enabled, true, '启用状态不应被改动');
});

await testAsync('拷贝小说源：搜索 → 卷章 → 正文切片', async () => {
  const txt = ['第一卷 开始', '第一章 序', '内容一', '第二章 续', '内容二', '内容三'].join('\n');
  const { ctx } = ctxFactory({
    '/api/v3/search/books': { code: 200, results: { list: [
      { name: '测试小说', path_word: 'b1', cover: 'https://img/b.jpg', author: [{ name: '作者' }], theme: [{ name: '奇幻' }] },
    ] } },
    '/api/v3/book/b1/volumes': { code: 200, results: { list: [{ id: 'v1', name: '第一卷' }] } },
    '/api/v3/book/b1/volume/v1': { code: 200, results: { volume: {
      name: '第一卷', txt_addr: 'https://txt/b1.txt', txt_encoding: 'GBK',
      contents: [
        { name: ' 第一章 序 ', start_lines: 1, end_lines: 3 },
        { name: ' 第二章 续 ', start_lines: 3, end_lines: 6 },
      ],
    } } },
    'https://txt/b1.txt': txt,
  });
  const plugin = builtinPlugins().find((p) => p.id === 'copymanga.novel');
  const rt = createRuntime(plugin, ctx);
  const list = await rt.search('测试', 1);
  assert.equal(list[0].kind, 'novel');
  const chs = await rt.chapters('b1', list[0]);
  assert.equal(chs.length, 2);
  assert.ok(chs[0].title.includes('第一卷'));
  assert.deepEqual(chs[0].extra, { txt: 'https://txt/b1.txt', enc: 'GBK', start: 1, end: 3, vid: 'v1' });
  const content = await rt.content(chs[0].id, chs[0]);
  assert.equal(content, '第一章 序\n内容一');
  const content2 = await rt.content(chs[1].id, chs[1]);
  assert.equal(content2, '第二章 续\n内容二\n内容三');
});

await testAsync('拷贝小说源：同一卷正文只下载一次（正文缓存）', async () => {
  const txt = ['第一章 序', '内容一', '第二章 续', '内容二'].join('\n');
  const { ctx, calls } = ctxFactory({
    '/api/v3/search/books': { code: 200, results: { list: [{ name: '缓存小说', path_word: 'b2' }] } },
    '/api/v3/book/b2/volumes': { code: 200, results: { list: [{ id: 'v1', name: '第一卷' }] } },
    '/api/v3/book/b2/volume/v1': { code: 200, results: { volume: {
      name: '第一卷', txt_addr: 'https://txt/b2.txt', txt_encoding: 'utf-8',
      contents: [
        { name: '第一章', start_lines: 0, end_lines: 2 },
        { name: '第二章', start_lines: 2, end_lines: 4 },
      ],
    } } },
    'https://txt/b2.txt': txt,
  });
  const plugin = builtinPlugins().find((p) => p.id === 'copymanga.novel');
  const rt = createRuntime(plugin, ctx);
  const list = await rt.search('缓存', 1);
  const chs = await rt.chapters('b2', list[0]);
  const c1 = await rt.content(chs[0].id, chs[0]);
  const c2 = await rt.content(chs[1].id, chs[1]);
  assert.equal(c1, '第一章 序\n内容一');
  assert.equal(c2, '第二章 续\n内容二');
  const txtCalls = calls.filter((u) => u === 'https://txt/b2.txt').length;
  assert.equal(txtCalls, 1, '同一卷正文只应下载一次，实际 ' + txtCalls);
  // 同一运行时直接调用整本原文：应复用已缓存的卷正文，不再下载一遍
  const whole = await rt.bookText('b2');
  assert.equal(whole, txt);
  const txtCallsAfter = calls.filter((u) => u === 'https://txt/b2.txt').length;
  assert.equal(txtCallsAfter, 1, '整本原文应复用卷正文缓存，实际下载次数 ' + txtCallsAfter);
});

await testAsync('拷贝小说源：插图条目（无正文行范围）跳过，不把整卷正文当一章', async () => {
  const txt = ['第一卷 序', '内容一', '内容二', '两张插图'].join('\n');
  const { ctx } = ctxFactory({
    '/api/v3/search/books': { code: 200, results: { list: [{ name: '插图小说', path_word: 'b3' }] } },
    '/api/v3/book/b3/volumes': { code: 200, results: { list: [{ id: 'v1', name: '第一卷' }] } },
    '/api/v3/book/b3/volume/v1': { code: 200, results: { volume: {
      name: '第一卷', txt_addr: 'https://txt/b3.txt', txt_encoding: 'utf-8',
      contents: [
        { name: '第一章 序', start_lines: 0, end_lines: 2 },
        { name: '插图01', start_lines: 0, end_lines: 0 },
        { name: '插图02', start_lines: 0, end_lines: 0 },
        { name: '第二章 续', start_lines: 2, end_lines: 4 },
      ],
    } } },
    'https://txt/b3.txt': txt,
  });
  const plugin = builtinPlugins().find((p) => p.id === 'copymanga.novel');
  const rt = createRuntime(plugin, ctx);
  const list = await rt.search('插图', 1);
  const chs = await rt.chapters('b3', list[0]);
  assert.equal(chs.length, 2, '插图条目应被跳过');
  assert.ok(chs.every((c) => !String(c.title).includes('插图')));
  assert.equal(await rt.content(chs[0].id, chs[0]), '第一卷 序\n内容一');
  assert.equal(await rt.content(chs[1].id, chs[1]), '内容二\n两张插图');
});

await testAsync('拷贝小说源：整本原文按卷原样拼接（去重卷、保留目录未覆盖的原文）', async () => {
  const txt1 = '第一卷 开篇\r\n正文一\r\n\r\n插图占位\r\n';
  const txt2 = '第二卷 后记\n正文二\n未进目录的原文……';
  const { ctx, calls } = ctxFactory({
    '/api/v3/book/b4/volumes': { code: 200, results: { list: [
      { id: 'v1', name: '第一卷' },
      { id: 'v2', name: '第二卷' },
      { id: 'v2', name: '第二卷重复条目' },
    ] } },
    '/api/v3/book/b4/volume/v1': { code: 200, results: { volume: {
      name: '第一卷', txt_addr: 'https://txt/b4-1.txt', txt_encoding: 'utf-8',
      contents: [
        { name: '第一章 开篇', start_lines: 0, end_lines: 2 },
        { name: '插图01', start_lines: 0, end_lines: 0 },
        { name: '插图02', start_lines: 0, end_lines: 0 },
      ],
    } } },
    '/api/v3/book/b4/volume/v2': { code: 200, results: { volume: {
      name: '第二卷', txt_addr: 'https://txt/b4-2.txt', txt_encoding: 'utf-8',
      contents: [],
    } } },
    'https://txt/b4-1.txt': txt1,
    'https://txt/b4-2.txt': txt2,
  });
  const plugin = builtinPlugins().find((p) => p.id === 'copymanga.novel');
  const rt = createRuntime(plugin, ctx);
  const whole = await rt.bookText('b4');
  assert.equal(whole, txt1 + txt2, '整本原文应逐卷原样拼接（不按章节切片、重复卷去重）');
  const calls2 = calls.filter((u) => u === 'https://txt/b4-2.txt').length;
  assert.equal(calls2, 1, '重复卷只应取一次，实际 ' + calls2);
});

await testAsync('运行时：未实现 bookText 的插件返回 null', async () => {
  const plugin = builtinPlugins().find((p) => p.id === 'demo.offline');
  const rt = createRuntime(plugin, { config: {}, settings: {}, encode: encodeURIComponent, pick, getJSON: async () => ({}), getText: async () => '' });
  assert.equal(await rt.bookText('demo-1'), null);
});

await testAsync('离线示例源可用', async () => {
  const plugin = builtinPlugins().find((p) => p.id === 'demo.offline');
  const rt = createRuntime(plugin, { config: {}, settings: {}, encode: encodeURIComponent, pick, getJSON: async () => ({}), getText: async () => '' });
  const list = await rt.search('', 1);
  assert.equal(list.length, 2);
  const chs = await rt.chapters(list[0].id, list[0]);
  assert.equal(chs.length, 3);
  const pages = await rt.pages(chs[0].id, chs[0]);
  assert.equal(pages.length, 4);
  assert.ok(pages[0].url.startsWith('data:image/svg+xml'));
});

test('新内置源已注册并默认启用', () => {
  const list = builtinPlugins();
  for (const id of ['jm', 'manhuagui', 'kanman', 'zaimanhua', 'dm5', 'mangabz', 'manhuaren', 'wnacg', 'nhentai', 'ehentai']) {
    const p = list.find((x) => x.id === id);
    assert.ok(p, '缺少内置源 ' + id);
    assert.equal(p.builtin, true);
    assert.equal(p.enabled, true);
  }
  const jm = list.find((x) => x.id === 'jm');
  assert.equal(jm.nsfw, true);
  assert.ok(jm.config.apiHost.includes('cdnutc'));
  for (const id of ['wnacg', 'nhentai', 'ehentai']) {
    assert.equal(list.find((x) => x.id === id).nsfw, true, id + ' 应标记 nsfw');
  }
  for (const id of ['mangabz', 'manhuaren']) {
    assert.equal(list.find((x) => x.id === id).nsfw, false, id + ' 应标记非 nsfw');
  }
});

test('normalizePages 保留 decode 信息', () => {
  const out = normalizePages([{ url: 'https://img/1.webp', headers: { Referer: 'x' }, decode: { kind: 'jm', num: 6 } }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].decode.num, 6);
  assert.equal(normalizePages(['https://img/2.jpg'])[0].decode, undefined);
});

test('禁漫分片布局', () => {
  const segs = jmSegments(1000, 6);
  assert.equal(segs.length, 6);
  assert.equal(segs[0].h, 170);
  assert.equal(segs[0].ySrc, 830);
  assert.equal(segs[0].yDst, 0);
  assert.equal(segs[5].h, 166);
  assert.equal(segs[5].yDst, 834);
  let cov = 0;
  for (const s of segs) cov += s.h;
  assert.equal(cov, 1000);
});

await testAsync('禁漫源：加密响应解密与图集拼装', async () => {
  const SECRET = '185Hcomic3PAPP7R';
  const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
  const enc = (body, ts) => {
    const key = md5(String(ts) + SECRET);
    const cipher = crypto.createCipheriv('aes-256-ecb', Buffer.from(key, 'utf8'), null);
    const out = Buffer.concat([cipher.update(JSON.stringify(body), 'utf8'), cipher.final()]);
    return out.toString('base64');
  };
  const ctx = {
    config: { apiHost: 'mock.jm', imgHosts: 'img.jm' },
    settings: {},
    encode: encodeURIComponent,
    pick,
    log: () => {},
    get: async () => '',
    getJSON: async () => ({}),
    getText: async (url, opts) => {
      if (url.includes('/chapter_view_template')) return 'var scramble_id = 220980;';
      const headers = (opts && opts.headers) || {};
      const ts = Number(String(headers.tokenparam || '').split(',')[0]) || 0;
      if (headers.token !== md5(String(ts) + SECRET)) throw new Error('token 不对：' + url);
      if (url.includes('/search')) return JSON.stringify({ code: 200, data: enc({ search_query: '测', total: 1, content: [{ id: '1500898', name: '测试本', author: 'A', image: '' }] }, ts) });
      if (url.includes('/album')) return JSON.stringify({ code: 200, data: enc({ id: '1500898', name: '测试本', series: [], series_id: '0', images: [] }, ts) });
      if (url.includes('/chapter?')) return JSON.stringify({ code: 200, data: enc({ id: 1500898, name: '测试本', images: ['00001.webp'], series_id: '0' }, ts) });
      if (url.includes('/categories/filter')) return JSON.stringify({ code: 200, data: enc({ content: [{ id: '1500898', name: '热门本' }], total: 1 }, ts) });
      throw new Error('unexpected ' + url);
    },
  };
  const plugin = builtinPlugins().find((p) => p.id === 'jm');
  const rt = createRuntime(plugin, ctx);
  const list = await rt.search('测', 1);
  assert.equal(list[0].title, '测试本');
  const hot = await rt.hot(1);
  assert.equal(hot[0].title, '热门本');
  const chs = await rt.chapters('1500898', list[0]);
  assert.equal(chs.length, 1);
  assert.equal(chs[0].id, '1500898');
  const pages = await rt.pages('1500898', chs[0]);
  assert.equal(pages.length, 1);
  assert.ok(pages[0].url.startsWith('https://img.jm/media/photos/1500898/00001.webp'));
  assert.equal(pages[0].decode.kind, 'jm');
  assert.equal(pages[0].decode.num, 6);
});

/* ------------------------------ 番剧（动漫） ------------------------------ */

test('anime 类型插件可规范化', () => {
  const r = normalizePlugin({ id: 'anime.demo', name: '测试番剧', kind: 'anime', script: 'return {};' });
  assert.equal(r.ok, true);
  assert.equal(r.plugin.kind, 'anime');
});

test('动漫内置源已注册并默认启用', () => {
  const list = builtinPlugins().filter((p) => p.kind === 'anime');
  assert.ok(list.length >= 10, '内置动漫源数量不足：' + list.length);
  for (const p of list) {
    assert.equal(p.builtin, true, p.id);
    assert.equal(p.enabled, true, p.id);
    assert.ok(p.config && p.config.baseUrl, p.id + ' 缺少 baseUrl');
  }
  assert.ok(builtinCatalog().find((x) => x.id === 'anime.ffzy'));
});

test('normalizePlay 规范化播放信息', () => {
  const hls = normalizePlay({ url: 'https://x/a/index.m3u8', headers: { Referer: 'https://x/' } });
  assert.equal(hls.type, 'hls');
  assert.equal(hls.lines.length, 1);
  const mp4 = normalizePlay({ url: 'https://x/v.mp4', lines: [{ name: '线路1', url: 'https://x/v.mp4' }, { name: '坏', url: '' }] });
  assert.equal(mp4.type, 'mp4');
  assert.equal(mp4.lines.length, 1);
  assert.equal(normalizePlay({ url: 'https://x/b.m3u8', url2: '' }, { name: 'P' }).type, 'hls');
  assert.throws(() => normalizePlay({ url: 'ftp://x' }), /播放地址无效/);
});

await testAsync('MacCMS 动漫源：分类 → 搜索 → 剧集 → 播放', async () => {
  const plugin = builtinPlugins().find((p) => p.id === 'anime.ffzy');
  const detail = {
    vod_id: 49329, vod_name: '新宝可梦', type_name: '日韩动漫',
    vod_play_from: 'feifan$$$ffm3u8',
    vod_play_url: '第01集$https://share/x$$$第01集$https://cdn/1/index.m3u8#第02集$https://cdn/1/index2.m3u8',
  };
  const urls = [];
  const ctx = {
    config: { baseUrl: plugin.config.baseUrl },
    settings: {}, encode: encodeURIComponent, pick,
    getJSON: async (url) => {
      urls.push(url);
      if (url.includes('ac=list')) {
        return {
          code: 1, list: [],
          class: [
            { type_id: 30, type_name: '日韩动漫' },
            { type_id: 29, type_name: '国产动漫' },
            { type_id: 1, type_name: '电影片' },
            { type_id: 34, type_name: '伦理片' },
          ],
        };
      }
      return { code: 1, list: [detail] };
    },
  };
  const rt = createRuntime(plugin, ctx);
  const cats = await rt.categories();
  assert.equal(cats.length, 2);
  assert.ok(cats.every((c) => /动漫/.test(c.name)));
  await rt.search('宝可梦', 1, { categoryId: '30' });
  assert.ok(urls.some((u) => u.includes('ac=detail') && u.includes('wd=') && u.includes('t=30')),
    '传入 categoryId 时搜索请求应带 t= 分类参数');
  const beforePlain = urls.length;
  await rt.search('宝可梦', 1);
  assert.ok(urls.slice(beforePlain).some((u) => u.includes('ac=detail') && u.includes('wd=') && !u.includes('&t=')),
    '未传分类时搜索请求不带 t=');
  const items = await rt.category('30', 1);
  assert.equal(items[0].kind, 'anime');
  assert.equal(items[0].sourceId, plugin.id);
  const chs = await rt.chapters('49329', items[0]);
  assert.equal(chs.length, 2);
  assert.equal(chs[0].title, '第01集');
  assert.equal(chs[0].extra.lines.length, 1, '分享页线路应被过滤掉');
  const play = await rt.play(chs[0].id, chs[0]);
  assert.equal(play.type, 'hls');
  assert.ok(play.url.endsWith('index.m3u8'));
  assert.equal(play.lines.length, 1);
  const play2 = await rt.play(chs[1].id);
  assert.ok(play2.url.endsWith('index2.m3u8'));
});

/* ------------------------------ 新增小说源 / 成人动漫源 ------------------------------ */

test('小说内置源已注册并默认启用', () => {
  const list = builtinPlugins();
  for (const id of ['novel.biquge365', 'novel.bqg52', 'novel.quanben']) {
    const p = list.find((x) => x.id === id);
    assert.ok(p, '缺少内置小说源 ' + id);
    assert.equal(p.kind, 'novel', id);
    assert.equal(p.builtin, true, id);
    assert.equal(p.enabled, true, id);
    assert.ok(p.config && p.config.site && p.config.baseUrl, id + ' 缺少 site/baseUrl');
  }
});

test('成人动漫专源已注册（nsfw）', () => {
  const list = builtinPlugins();
  for (const id of ['anime.modu.lifan', 'anime.ikun.lifan', 'anime.iqiyi.lifan', 'anime.yutu.lifan', 'anime.xingye.lifan',
    'anime.honglou.lifan', 'anime.xingba.lifan', 'anime.souav.lifan', 'anime.hei.lifan']) {
    const p = list.find((x) => x.id === id);
    assert.ok(p, '缺少里番动漫源 ' + id);
    assert.equal(p.kind, 'anime', id);
    assert.equal(p.nsfw, true, id + ' 应标记 nsfw');
    assert.equal(p.enabled, true, id);
    assert.ok(p.config.typeRegex, id + ' 缺少 typeRegex');
  }
});

await testAsync('成人动漫源只收里番分类（排除伦理/普通动漫）', async () => {
  const plugin = builtinPlugins().find((p) => p.id === 'anime.modu.lifan');
  const ctx = {
    config: { baseUrl: plugin.config.baseUrl, typeRegex: plugin.config.typeRegex },
    settings: {}, encode: encodeURIComponent, pick,
    getJSON: async (url) => {
      if (url.includes('ac=list')) {
        return {
          code: 1, list: [],
          class: [
            { type_id: 6, type_name: '里番动漫' },
            { type_id: 39, type_name: '伦理片' },
            { type_id: 2, type_name: '日韩动漫' },
          ],
        };
      }
      return {
        code: 1,
        list: [{ vod_id: 1, vod_name: '里番一', type_name: '里番动漫', vod_play_from: 'modum3u8', vod_play_url: '第01集$https://x/a.m3u8' }],
      };
    },
  };
  const rt = createRuntime(plugin, ctx);
  const cats = await rt.categories();
  assert.equal(cats.length, 1);
  assert.equal(cats[0].name, '里番动漫');
  const items = await rt.category('6', 1);
  assert.equal(items.length, 1);
  assert.equal(items[0].nsfw, true);
  assert.equal(items[0].kind, 'anime');
});

test('新增内置源已注册、不重复且默认启用', () => {
  const list = builtinPlugins();
  const ids = list.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, '内置来源 id 应唯一');
  const expect = {
    manga: ['dogemanga', 'fffdm', 'jisu', 'xmanhua', 'manhuapan'],
    anime: ['anime.tyyszy', 'anime.rycjapi', 'anime.subocaiji', 'anime.huyaapi', 'anime.jyzyapi'],
    novel: ['novel.2kzw', 'novel.9bqg', 'novel.biquge8'],
  };
  for (const [kind, arr] of Object.entries(expect)) {
    for (const id of arr) {
      const p = list.find((x) => x.id === id);
      assert.ok(p, '缺少内置源 ' + id);
      assert.equal(p.kind, kind, id + ' 类型不对');
      assert.equal(p.builtin, true, id);
      assert.equal(p.enabled, true, id);
      assert.ok(p.config && p.config.baseUrl, id + ' 缺少 baseUrl');
    }
  }
});

await testAsync('小说源解析：2kzw 搜索 / 9bqg 列表 / biquge8 列表', async () => {
  const plugins = builtinPlugins();
  const p2 = plugins.find((x) => x.id === 'novel.2kzw');
  const ctx2 = {
    config: p2.config, settings: {}, encode: encodeURIComponent, pick,
    get: async () => '<table><tr><td class="odd"><a href="/xs/21545.html">斗破苍穹之大世界</a></td><td class="even"><a href="/xs/21545/1.html">第一章</a></td><td class="odd">醉百川</td><td>08-24</td></tr></table>',
    getJSON: async () => ({}), log: () => {},
  };
  const rt2 = createRuntime(p2, ctx2);
  const s2 = await rt2.search('斗破', 1);
  assert.equal(s2.length, 1);
  assert.equal(s2[0].id, '21545');
  assert.equal(s2[0].author, '醉百川');

  const p9 = plugins.find((x) => x.id === 'novel.9bqg');
  const ctx9 = {
    config: p9.config, settings: {}, encode: encodeURIComponent, pick,
    get: async () => '<div class="item"><div class="image"><a href="/book/15508/"><img src="/img/15508.jpg" alt="第九特区"></a></div><dl><dt><span>伪戒</span><a href="/book/15508/">第九特区</a></dt><dd>简介</dd></dl></div>',
    getJSON: async () => ({}), log: () => {},
  };
  const rt9 = createRuntime(p9, ctx9);
  const s9 = await rt9.hot(1);
  assert.equal(s9.length, 1);
  assert.equal(s9[0].title, '第九特区');
  assert.equal(s9[0].author, '伪戒');

  const pb = plugins.find((x) => x.id === 'novel.biquge8');
  const ctxb = {
    config: pb.config, settings: {}, encode: encodeURIComponent, pick,
    get: async () => '<div class="item"><div class="image"><a href="/biquge/154.html"><img data-original="/img/154.jpg" alt="抢错人了怎么办"></a></div><dl><dt><a href="/biquge/154.html">抢错人了怎么办</a></dt><dd>简介</dd><div class="btm">云山有意<em>12万</em></div></dl><div class="clear"></div></div>',
    getJSON: async () => ({}), log: () => {},
  };
  const rtb = createRuntime(pb, ctxb);
  const sb = await rtb.hot(1);
  assert.equal(sb.length, 1);
  assert.equal(sb[0].id, '154');
  assert.equal(sb[0].author, '云山有意');
});

console.log('');
console.log(`结果：${passed} 通过，${failed} 失败`);
process.exit(failed ? 1 : 0);
