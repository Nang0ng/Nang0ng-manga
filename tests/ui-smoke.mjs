// 浏览器端 UI 冒烟测试：用无头 Chrome + CDP 驱动真实渲染与关键交互
// 用法：node tests/ui-smoke.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WWW = path.resolve(here, '..', 'android', 'assets', 'www');
const PORT = 8799;
const CDP = 9333;
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
};

const server = http.createServer((req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    let p = decodeURIComponent(u.pathname);
    if (p === '/') p = '/index.html';
    const file = path.join(WWW, p);
    if (!file.startsWith(WWW)) { res.writeHead(403); res.end(); return; }
    const data = fs.readFileSync(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  } catch (e) {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngchrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=' + CDP, '--remote-allow-origins=*',
  '--user-data-dir=' + userDir, '--no-first-run', '--no-default-browser-check',
  '--disable-gpu', '--window-size=420,900', 'about:blank',
], { stdio: 'ignore' });

async function waitCdp() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + CDP + '/json/version');
      if (r.ok) return await r.json();
    } catch (e) { /* retry */ }
    await sleep(250);
  }
  throw new Error('Chrome CDP 未就绪');
}
await waitCdp();

const target = await (await fetch('http://127.0.0.1:' + CDP + '/json/new?url=' + encodeURIComponent('http://127.0.0.1:' + PORT + '/index.html'), { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let seq = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Log.entryAdded') {
    const en = m.params.entry || {};
    if (en.level === 'error') errors.push('LOG: ' + (en.text || '') + ' ' + (en.url || ''));
  } else if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails || {};
    errors.push('EXC: ' + ((d.exception && d.exception.description) || d.text || ''));
  } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    errors.push('CONSOLE: ' + (m.params.args || []).map((a) => a.value !== undefined ? a.value : (a.description || '')).join(' '));
  }
};

function send(method, params = {}) {
  return new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function ev(expression) {
  const m = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (m.result && m.result.exceptionDetails) {
    throw new Error('eval 异常: ' + ((m.result.exceptionDetails.exception && m.result.exceptionDetails.exception.description) || m.result.exceptionDetails.text));
  }
  return m.result && m.result.result ? m.result.result.value : undefined;
}

await send('Runtime.enable');
await send('Page.enable');
await send('Log.enable');
await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html' });
for (let i = 0; i < 40; i++) {
  await sleep(200);
  const ready = await ev("document.readyState === 'complete' && !!document.getElementById('app') && document.getElementById('app').innerHTML.length > 20");
  if (ready) break;
}
await sleep(600);
console.log('url:', await ev('location.href'));
console.log('body html len:', await ev('document.body ? document.body.innerHTML.length : -1'));
if (errors.length) { console.log('early errors:'); errors.slice(0, 8).forEach((e) => console.log('  - ' + e.slice(0, 300))); }
console.log('body text:', String(await text()).slice(0, 200).replace(/\n/g, ' | '));

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    const ok = await fn();
    if (ok) { passed++; console.log('  ok   ' + name); }
    else {
      failed++;
      console.log('  FAIL ' + name);
      try { console.log('       text: ' + String(await text()).replace(/\s+/g, ' ').slice(0, 240)); } catch (e2) { /* ignore */ }
    }
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + ' :: ' + (e && e.message));
  }
}
async function waitFor(expr, ms = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await ev(expr)) return true; } catch (e) { /* retry */ }
    await sleep(250);
  }
  return false;
}
async function click(sel) {
  const ok = await ev(`(function(){var el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.click(); return true;})()`);
  if (!ok) throw new Error('未找到元素: ' + sel);
}
async function text() { return await ev('document.body.innerText'); }

console.log('== 无头 Chrome UI 冒烟 ==');

await check('页面加载并渲染出「南宫漫画」', async () => (await text()).includes('南宫漫画'));
await check('底部 4 个标签', async () => (await ev("document.querySelectorAll('.tab').length")) === 4);

// 首页三个分区：漫画 / 动漫 / 小说
await check('首页提供漫画/动漫/小说三个选项', async () => {
  const labels = await ev("[].slice.call(document.querySelectorAll('[data-act=\"home-kind\"]')).map(function(b){return b.textContent;})");
  return Array.isArray(labels) && labels.join(',') === '漫画,动漫,小说';
});
await click('[data-act="home-kind"][data-tab="anime"]');
await sleep(250);
await check('首页切换到动漫分区', async () => (await ev("document.querySelector('[data-act=\"home-kind\"].on').textContent")) === '动漫');
await click('[data-act="home-kind"][data-tab="novel"]');
await sleep(250);
await check('首页切换到小说分区', async () => (await ev("document.querySelector('[data-act=\"home-kind\"].on').textContent")) === '小说');
await click('[data-act="home-kind"][data-tab="manga"]');
await sleep(250);
await check('首页切回漫画分区', async () => (await ev("document.querySelector('[data-act=\"home-kind\"].on').textContent")) === '漫画');
await check('首页来源条只列非成人来源', async () => {
  const labels = await ev("[].slice.call(document.querySelectorAll('[data-act=\"home-source\"]')).map(function(b){return b.textContent;})");
  return labels.length > 1 && labels[0] === '全部来源'
    && labels.some(function(x){ return x.indexOf('拷贝漫画') >= 0; })
    && !labels.some(function(x){ return /禁漫|绅士|Nhentai|E-Hentai/.test(x); });
});

await click('[data-act="tab"][data-tab="me"]');
await sleep(400);
await check('我的页显示本地用户档案', async () => (await text()).includes('本地用户档案'));
await check('我的页有源商店/漫画源与插件/动漫源测速入口', async () => (await ev("!!document.querySelector('[data-act=\"nav\"][data-view=\"store\"]') && !!document.querySelector('[data-act=\"nav\"][data-view=\"sources\"]') && !!document.querySelector('[data-act=\"nav\"][data-view=\"anime-health\"]')")) === true);
await check('我的页有关于作者的初衷/赞助名单/联系作者入口', async () => (await ev("!!document.querySelector('[data-act=\"nav\"][data-view=\"author-words\"]') && !!document.querySelector('[data-act=\"nav\"][data-view=\"sponsors\"]') && !!document.querySelector('[data-act=\"nav\"][data-view=\"contact\"]')")) === true);
await click('[data-act="nav"][data-view="author-words"]');
await sleep(300);
await check('关于作者的初衷页显示完整声明', async () => {
  const t = await text();
  return t.indexOf('关于作者的初衷') >= 0
    && t.indexOf('本软件由作者个人独立开发并长期维护') >= 0
    && t.indexOf('为所有人服务，是它唯一的出发点') >= 0
    && t.indexOf('做这款软件的缘由其实很朴素') >= 0
    && t.indexOf('旧版本如有问题会持续修复与更新') >= 0
    && t.indexOf('请勿以任何形式倒卖、贩卖、出租') >= 0;
});
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="nav"][data-view="sponsors"]');
await sleep(300);
await check('赞助名单默认展示阿轩与头像', async () => (await ev("(function(){var r=[].slice.call(document.querySelectorAll('.rows .row')); return r.length===1 && r[0].textContent.indexOf('阿轩')>=0 && !!r[0].querySelector('.sponsor-avatar img');})()")) === true);
await check('赞助名单为软件内置只读（无增删入口）', async () => (await ev("!document.querySelector('[data-act=\"sponsor-add\"],[data-act=\"sponsor-del\"],[data-act=\"sponsor-clear\"]')")) === true);
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="nav"][data-view="contact"]');
await sleep(250);
await check('联系作者页显示 QQ 与邮箱', async () => {
  const t = await text();
  return t.indexOf('2239235146') >= 0 && t.indexOf('2239235146@qq.com') >= 0;
});
await click('[data-act="copy-author"][data-kind="qq"]');
await sleep(200);
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="nav"][data-view="store"]');
await sleep(700);
await check('源商店列出内置来源', async () => (await ev("!!document.querySelector('[data-act=\"store-install\"][data-id=\"demo.offline\"]')")) === true);

await click('[data-act="store-install"][data-id="demo.offline"]');
await sleep(300);
await check('安装离线示例后按钮变为已启用', async () => (await ev("(document.querySelector('[data-act=\"store-install\"][data-id=\"demo.offline\"]')||{}).textContent||''")).includes('已启用'));

await click('[data-act="back"]');
await sleep(200);
await click('[data-act="tab"][data-tab="home"]');
await sleep(300);

// 搜索历史：记录、单选删除、清空（离线模式让各来源请求立即失败，避免等待网络）
await send('Network.enable');
await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
await click('[data-act="nav"][data-view="search"]');
await sleep(300);
const submitSearch = async (kw) => {
  await ev(`(function(){var i=document.getElementById('search-input'); i.value=${JSON.stringify(kw)}; var f=document.getElementById('search-form'); f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); return true;})()`);
  await waitFor("document.body.innerText.includes('没有搜到') || document.querySelectorAll('.card').length > 0", 15000);
};
await submitSearch('关键词甲');
await check('搜索后写入搜索历史', async () => {
  const list = await ev("JSON.parse(localStorage.getItem('ng.search.history.v1')||'[]')");
  return Array.isArray(list) && list[0] === '关键词甲';
});
await submitSearch('关键词乙');
await check('搜索历史按最近优先去重排序', async () => {
  const list = await ev("JSON.parse(localStorage.getItem('ng.search.history.v1')||'[]')");
  return list.length === 2 && list[0] === '关键词乙' && list[1] === '关键词甲';
});
await check('搜索页展示历史记录与删除按钮', async () => {
  const items = await ev("document.querySelectorAll('.sh-item').length");
  const del = await ev("!!document.querySelector('[data-act=\"del-search-history\"][data-q=\"关键词甲\"]')");
  return items === 2 && del;
});
await click('[data-act="del-search-history"][data-q="关键词甲"]');
await sleep(200);
await check('单选删除一条搜索历史', async () => {
  const list = await ev("JSON.parse(localStorage.getItem('ng.search.history.v1')||'[]')");
  const ui = await ev("document.querySelectorAll('.sh-item').length");
  return list.length === 1 && list[0] === '关键词乙' && ui === 1;
});
await click('[data-act="clear-search-history"]');
await sleep(200);
await click('[data-sheet-act="1"]');
await sleep(200);
await check('清空搜索历史', async () => {
  const list = await ev("JSON.parse(localStorage.getItem('ng.search.history.v1')||'[]')");
  const ui = await ev("document.querySelectorAll('.sh-item').length");
  return Array.isArray(list) && list.length === 0 && ui === 0;
});
// 搜索草稿：输入后切换筛选 / 返回再进入，都不能把未提交的关键词弄丢
await ev("(function(){var i=document.getElementById('search-input'); i.value='未提交的搜索草稿'; i.dispatchEvent(new Event('input',{bubbles:true})); return true;})()");
await click('[data-act="search-kind"][data-tab="novel"]');
await sleep(400);
await check('切换搜索类型后保留输入框里的草稿', async () => {
  return (await ev("(document.getElementById('search-input')||{}).value||''")) === '未提交的搜索草稿';
});
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="nav"][data-view="search"]');
await sleep(300);
await check('返回后重新进入搜索页仍保留草稿', async () => {
  return (await ev("(document.getElementById('search-input')||{}).value||''")) === '未提交的搜索草稿';
});
await check('搜索页提供 全部/漫画/动漫/小说 类型筛选', async () => {
  const labels = await ev("[].slice.call(document.querySelectorAll('[data-act=\"search-kind\"]')).map(function(b){return b.textContent;}).join(',')");
  return labels === '全部,漫画,动漫,小说';
});
await click('[data-act="search-kind"][data-tab="novel"]');
await sleep(500);
await submitSearch('南宫示例');
await check('小说筛选下只搜小说源（离线示例漫画源不出结果）', async () => {
  const n = await ev("document.querySelectorAll('.card').length");
  const on = await ev("(document.querySelector('[data-act=\"search-kind\"].on')||{}).dataset.tab");
  const ph = await ev("(document.getElementById('search-input')||{}).placeholder||''");
  return on === 'novel' && n === 0 && ph.indexOf('小说') >= 0;
});
await click('[data-act="search-kind"][data-tab="manga"]');
await sleep(500);
await submitSearch('南宫示例');
await check('漫画筛选下只搜漫画源（离线示例命中）', async () => {
  const ok = await waitFor("document.querySelectorAll('.card').length > 0", 15000);
  const badges = await ev("[].slice.call(document.querySelectorAll('.card .badge.src')).map(function(b){return b.textContent;})");
  return ok && badges.length > 0 && badges.every(function(x){ return x === '离线示例'; });
});
await click('[data-act="search-kind"][data-tab="all"]');
await sleep(400);
await check('搜索页有来源选择（全部来源 + 各启用来源）', async () => {
  const labels = await ev("[].slice.call(document.querySelectorAll('[data-act=\"search-source\"]')).map(function(b){return b.textContent;})");
  return labels.length > 1 && labels[0] === '全部来源' && labels.indexOf('离线示例') >= 0;
});
await click('[data-act="search-source"][data-source="demo.offline"]');
await sleep(400);
await check('搜索页选中来源后只搜该来源', async () => {
  const ok = await waitFor("document.querySelectorAll('.card').length > 0", 15000);
  const on = await ev("(document.querySelector('[data-act=\"search-source\"].on')||{}).dataset.source");
  const badges = await ev("[].slice.call(document.querySelectorAll('.card .badge.src')).map(function(b){return b.textContent;})");
  return ok && on === 'demo.offline' && badges.length > 0 && badges.every(function(x){ return x === '离线示例'; });
});
await click('[data-act="search-source"][data-source=""]');
await sleep(300);
await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
await click('[data-act="back"]');
await sleep(200);

await click('[data-act="tab"][data-tab="home"]');
await sleep(400);
// 刚装的离线示例源要重新拉一次首页才会出现
await ev("(function(){var b=document.querySelector('[data-act=\"home-tab\"][data-tab=\"latest\"]'); if(b) b.click(); return !!b;})()");
await sleep(400);
await check('安装后首页来源条出现离线示例', async () => {
  return await ev("!!document.querySelector('[data-act=\"home-source\"][data-source=\"demo.offline\"]')");
});
await click('[data-act="home-source"][data-source="demo.offline"]');
await sleep(300);
await check('首页可单独选择一个来源', async () => {
  const on = await ev("(document.querySelector('[data-act=\"home-source\"].on')||{}).dataset.source");
  return on === 'demo.offline';
});
await check('首页出现卡片（仅所选来源）', async () => {
  const ok = await waitFor("document.querySelectorAll('.card').length > 0 && document.body.innerText.includes('南宫示例')", 20000);
  const badges = await ev("[].slice.call(document.querySelectorAll('.card .badge.src')).map(function(b){return b.textContent;})");
  return ok && badges.length > 0 && badges.every(function(x){ return x === '离线示例'; });
});

// 点击带「南宫示例」的卡片进入详情
await ev(`(function(){var cards=[].slice.call(document.querySelectorAll('.card')); var c=cards.find(function(x){return x.textContent.includes('南宫示例');}); if(!c) return false; c.click(); return true;})()`);
await sleep(600);
await check('详情页显示目录', async () => {
  await waitFor("document.querySelectorAll('.ch-row').length >= 3", 8000);
  return (await ev("document.querySelectorAll('.ch-row').length")) >= 3;
});

await click('[data-act="shelf-toggle"]');
await sleep(200);
await check('加入书架写入本地存储', async () => {
  const n = await ev("Object.keys(JSON.parse(localStorage.getItem('ng.shelf.v1')||'{}')).length");
  return n === 1;
});

await ev("window.Native = { setVolumeKeyNav: function(on){ window.__volNav = on; } };");
await click('[data-act="ch-read"]');
await sleep(900);
await check('阅读器打开并渲染页面', async () => {
  const has = await ev("!!document.getElementById('reader-layer')");
  const pages = await ev("document.querySelectorAll('.r-page').length");
  return has && pages === 4;
});
await check('打开漫画阅读器时通知 Android 壳接管音量键', async () => (await ev('window.__volNav === true')) === true);
await check('音量键入口返回已处理并触发滚动/翻页', async () => {
  const before = await ev("(document.querySelector('#reader-layer .reader-pages')||{}).scrollTop || 0");
  const r = await ev("window.__onVolumeKey ? window.__onVolumeKey('down') : 'x'");
  await sleep(800);
  const after = await ev("(document.querySelector('#reader-layer .reader-pages')||{}).scrollTop || 0");
  return r === '1' && after >= before;
});
await check('阅读器底部操作栏贴底（下一话按钮不浮在屏幕中间）', async () => {
  return await ev(`(function(){
    var b = document.querySelector('#reader-layer .r-bottom');
    var t = document.querySelector('#reader-layer .r-top');
    var br = document.querySelector('#reader-layer .r-bright');
    if (!b || !t || !br) return false;
    var vb = b.getBoundingClientRect();
    var vt = t.getBoundingClientRect();
    var vr = br.getBoundingClientRect();
    return vt.top < window.innerHeight / 4
      && vb.top > window.innerHeight * 0.6
      && vr.bottom <= window.innerHeight + 1;
  })()`);
});
await check('漫画阅读器有目录按钮，打开后列出全部章节并高亮当前话', async () => {
  const hasBtn = await ev("!!document.querySelector('#reader-layer [data-r=\"toc\"]')");
  if (!hasBtn) return false;
  await click('#reader-layer [data-r="toc"]');
  await sleep(200);
  return await ev(`(function(){
    var t = document.querySelector('#reader-layer [data-role="toc-panel"]');
    if (!t || t.hidden) return false;
    var items = t.querySelectorAll('.toc-item');
    var on = t.querySelector('.toc-item.on');
    var count = (t.querySelector('[data-role="toc-count"]') || {}).textContent || '';
    return items.length === 3 && !!on && on.getAttribute('data-idx') === '0' && count.indexOf('3') >= 0;
  })()`);
});
await check('目录里点别的章节直接跳转，不用回详情页', async () => {
  await ev("document.querySelector('#reader-layer .toc-item[data-idx=\"1\"]').click()");
  await sleep(800);
  return await ev(`(function(){
    var title = (document.querySelector('#reader-layer [data-role="title"]') || {}).textContent;
    var t = document.querySelector('#reader-layer [data-role="toc-panel"]');
    return title === '第 2 话' && !!t && t.hidden && document.querySelectorAll('#reader-layer .r-page').length === 4;
  })()`);
});
await check('目录里点当前章只关闭目录，不重复加载', async () => {
  await click('#reader-layer [data-r="toc"]');
  await sleep(200);
  const ok = await ev(`(function(){
    var t = document.querySelector('#reader-layer [data-role="toc-panel"]');
    if (!t || t.hidden) return false;
    var on = t.querySelector('.toc-item.on');
    if (!on || on.getAttribute('data-idx') !== '1') return false;
    on.click();
    return t.hidden;
  })()`);
  const title = await ev("(document.querySelector('#reader-layer [data-role=\"title\"]') || {}).textContent");
  return ok && title === '第 2 话';
});
await check('阅读器里按 Esc 先关目录（不直接退出阅读器）', async () => {
  await click('#reader-layer [data-r="toc"]');
  await sleep(150);
  return await ev(`(function(){
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    var layer = document.getElementById('reader-layer');
    var t = layer ? layer.querySelector('[data-role="toc-panel"]') : null;
    return !!layer && !!t && t.hidden;
  })()`);
});
// 从目录切回第 1 话，让后续依赖「第 1 话」的用例保持原状态
await click('#reader-layer [data-r="toc"]');
await sleep(150);
await ev("document.querySelector('#reader-layer .toc-item[data-idx=\"0\"]').click()");
await sleep(800);
await click('#reader-layer [data-r="close"]');
await sleep(300);
await check('关闭漫画阅读器后释放音量键接管', async () => (await ev('window.__volNav === false')) === true);

await click('[data-act="back"]');
await sleep(200);
await click('[data-act="tab"][data-tab="shelf"]');
await sleep(300);
await check('书架页有收藏项', async () => (await text()).includes('南宫示例'));

// 书架：漫画 / 动漫 / 小说分类、置顶、自定义分组
await check('书架提供全部/漫画/动漫/小说筛选和新建分组入口', async () => {
  const kinds = await ev("[].slice.call(document.querySelectorAll('[data-act=\"shelf-kind\"]')).map(function(b){return b.dataset.kind;})");
  return Array.isArray(kinds) && kinds.join(',') === 'all,manga,anime,novel'
    && (await ev("!!document.querySelector('[data-act=\"shelf-group-new\"]')"))
    && (await ev("!!document.querySelector('[data-act=\"shelf-groups\"]')"));
});
await click('[data-act="shelf-kind"][data-kind="anime"]');
await sleep(200);
await check('切到动漫分类后不显示漫画书', async () => (await ev("document.querySelectorAll('.shelf-item').length")) === 0 && (await text()).includes('当前分类 / 分组下还没有书'));
await click('[data-act="shelf-filter-reset"]');
await sleep(200);
await click('[data-act="shelf-pin"]');
await sleep(200);
await check('书架置顶写入 pinnedAt 并显示取消置顶', async () => {
  const rec = await ev("(function(){var r=Object.values(JSON.parse(localStorage.getItem('ng.shelf.v1')||'{}'))[0]; return r ? {pinnedAt:r.pinnedAt} : null;})()");
  const label = await ev("(document.querySelector('[data-act=\"shelf-pin\"]')||{}).textContent || ''");
  return !!(rec && rec.pinnedAt > 0) && label === '取消置顶';
});
await click('[data-act="shelf-group-new"]');
await sleep(200);
await ev("(function(){var i=document.getElementById('sheet-input'); if(i) i.value='追更'; return !!i;})()");
await sleep(50);
await click('.sheet-actions [data-sheet-act="1"]');
await sleep(250);
await check('新建自定义分组并写入本地存储', async () => {
  const gs = await ev("JSON.parse(localStorage.getItem('ng.shelf.groups.v1')||'[]')");
  return Array.isArray(gs) && gs.length === 1 && gs[0].name === '追更';
});
await click('.sheet-actions [data-sheet-act="0"]');
await sleep(150);
await click('[data-act="shelf-group-move"]');
await sleep(200);
const gid = await ev("JSON.parse(localStorage.getItem('ng.shelf.groups.v1')||'[]')[0].id");
await click('[data-act="shelf-move-set"][data-group="' + gid + '"]');
await sleep(250);
await check('把书移动到自定义分组并显示分组标签', async () => {
  const rec = await ev("(function(){var r=Object.values(JSON.parse(localStorage.getItem('ng.shelf.v1')||'{}'))[0]; return r ? {groupId:r.groupId} : null;})()");
  return !!rec && rec.groupId === gid && (await text()).includes('追更')
    && !!(await ev("document.querySelector('[data-act=\"shelf-group-filter\"][data-group=\"" + gid + "\"]')"));
});
await check('分组筛选栏不出现「未分组」伪分组', async () => {
  const chips = await ev("[].map.call(document.querySelectorAll('[data-act=\"shelf-group-filter\"]'), function(b){ return b.textContent; })");
  return Array.isArray(chips) && chips.every(function(t){ return String(t).indexOf('未分组') < 0; })
    && !(await ev("!!document.querySelector('[data-act=\"shelf-group-filter\"][data-group=\"none\"]')"));
});
await click('[data-act="shelf-group-filter"][data-group="all"]');
await sleep(150);

await click('[data-act="shelf-tab"][data-tab="history"]');
await sleep(200);
await check('历史页记录了阅读', async () => (await text()).includes('第 1 话'));

await click('[data-act="tab"][data-tab="me"]');
await sleep(300);
await click('[data-act="nav"][data-view="settings"]');
await sleep(400);
await check('设置页渲染成人内容总开关', async () => (await text()).includes('成人内容总开关'));
await check('设置页不再放源商店/漫画源与插件/动漫源测速入口', async () => (await ev("!document.querySelector('[data-act=\"nav\"][data-view=\"store\"],[data-act=\"nav\"][data-view=\"sources\"],[data-act=\"nav\"][data-view=\"anime-health\"]')")) === true);
await check('设置页不再放关于作者的初衷/赞助名单/联系作者入口', async () => (await ev("!document.querySelector('[data-act=\"nav\"][data-view=\"author-words\"],[data-act=\"nav\"][data-view=\"sponsors\"],[data-act=\"nav\"][data-view=\"contact\"]')")) === true);
await check('设置页渲染音量键控制选项（含漫画/小说单独开关）', async () => {
  const t = await text();
  return t.includes('音量键控制') && t.includes('漫画启用音量键') && t.includes('小说启用音量键')
    && (await ev("!!document.querySelector('[data-set=\"volumeKeys\"]')"))
    && (await ev("!!document.querySelector('[data-set=\"volumeKeyMode\"]')"))
    && (await ev("!!document.querySelector('[data-set=\"volumeKeyManga\"]')"))
    && (await ev("!!document.querySelector('[data-set=\"volumeKeyNovel\"]')"));
});

// 外观主题：黑 / 白 / 透明玻璃 + 玻璃背景图 + 主题色自定义
await check('设置页渲染外观选项', async () => {
  const t = await text();
  return t.includes('透明玻璃') && t.includes('玻璃背景图') && t.includes('主题色')
    && (await ev("!!document.querySelector('[data-act=\"theme-mode\"][data-mode=\"light\"]')"))
    && (await ev("!!document.querySelector('[data-act=\"pick-theme-bg\"]')"));
});
await click('[data-act="theme-mode"][data-mode="light"]');
await sleep(250);
await check('浅色（白）主题生效', async () => {
  const theme = await ev("document.documentElement.getAttribute('data-theme')");
  const bg = await ev("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()");
  const saved = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}').themeMode");
  return theme === 'light' && bg === '#f5f5f7' && saved === 'light';
});
await click('[data-act="theme-accent"][data-accent="violet"]');
await sleep(250);
await check('主题色预设（原版炫彩）生效', async () => {
  const acc = await ev("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()");
  const saved = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}').themeAccent");
  return acc === '#7c5cff' && saved === 'violet';
});
await click('[data-act="theme-accent"][data-accent="custom"]');
await sleep(250);
await check('自定义主题色显示取色器与十六进制输入', async () => {
  return (await ev("!!document.querySelector('[data-theme-color]')")) && (await ev("!!document.querySelector('[data-theme-hex]')"));
});
await ev("(function(){var el=document.querySelector('[data-theme-color]'); if(!el) return false; el.value='#123456'; el.dispatchEvent(new Event('change',{bubbles:true})); return true;})()");
await sleep(300);
await check('自定义主题色生效并写入设置', async () => {
  const acc = await ev("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()");
  const saved = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}').themeCustom");
  return acc === '#123456' && saved === '#123456';
});
await click('[data-act="theme-accent"][data-accent="mono"]');
await sleep(200);
await click('[data-act="theme-mode"][data-mode="dark"]');
await sleep(250);
await check('切回深色 + 黑白单色', async () => {
  const theme = await ev("document.documentElement.getAttribute('data-theme')");
  const acc = await ev("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()");
  return theme === 'dark' && acc === '#e6e6e6';
});

await click('[data-act="theme-mode"][data-mode="glass"]');
await sleep(300);
await check('透明玻璃主题生效（背景层 + 半透明面板 + 背景模糊）', async () => {
  const theme = await ev("document.documentElement.getAttribute('data-theme')");
  const saved = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}').themeMode");
  const layer = await ev("getComputedStyle(document.getElementById('theme-bg')).display");
  const surface = await ev("(function(){var el=document.querySelector('.btn'); return el ? getComputedStyle(el).backgroundColor : '';})()");
  const blur = await ev("(function(){var el=document.querySelector('.btn'); if(!el) return ''; var cs=getComputedStyle(el); return cs.backdropFilter || cs.webkitBackdropFilter || '';})()");
  return theme === 'glass' && saved === 'glass' && layer !== 'none' && surface.startsWith('rgba(') && !!blur && blur !== 'none';
});
await check('透明玻璃下黑白单色强调色保持浅色', async () => {
  const acc = await ev("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()");
  return acc === '#e6e6e6';
});
await click('[data-act="theme-mode"][data-mode="dark"]');
await sleep(200);
await click('[data-act="pick-theme-bg"]');
await sleep(200);
await ev(`(function(){
  const bin = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
  const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const f = new File([arr], 'bg.png', { type: 'image/png' });
  const dt = new DataTransfer(); dt.items.add(f);
  const inp = document.getElementById('file-picker');
  inp.files = dt.files;
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);
await sleep(1200);
await check('选择背景图后自动启用透明玻璃并渲染', async () => {
  const saved = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}')");
  const theme = await ev("document.documentElement.getAttribute('data-theme')");
  const layerBg = await ev("getComputedStyle(document.getElementById('theme-bg')).backgroundImage");
  const customVar = await ev("document.documentElement.style.getPropertyValue('--theme-bg-custom')");
  return theme === 'glass' && saved.themeMode === 'glass'
    && String(saved.themeBackground || '').startsWith('data:image/')
    && layerBg.includes('data:image/') && customVar.includes('data:image/');
});
await check('设置页出现恢复默认玻璃背景按钮', async () => (await ev("!!document.querySelector('[data-act=\"reset-theme-bg\"]')")) === true);
await click('[data-act="reset-theme-bg"]');
await sleep(300);
await check('恢复默认玻璃背景', async () => {
  const saved = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}')");
  const customVar = await ev("document.documentElement.style.getPropertyValue('--theme-bg-custom')");
  return saved.themeBackground === '' && customVar === '';
});
await click('[data-act="theme-mode"][data-mode="dark"]');
await sleep(200);

await click('[data-act="toggle-r18"]');
await sleep(300);
await check('开启成人内容弹出确认', async () => (await text()).includes('已满 18 岁'));
await click('[data-sheet-act="1"]');
await sleep(300);
await check('确认后 showR18 写入设置', async () => {
  const s = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}').showR18");
  return s === true;
});

await click('[data-act="back"]');
await sleep(200);
await click('[data-act="tab"][data-tab="zones"]');
await sleep(400);
await check('专区出现 R18 分区标签', async () => (await text()).includes('R18 专区'));
await click('[data-act="zone-tab"][data-tab="r18"]');
await sleep(1200);
await check('R18 专区可打开（分类或提示）', async () => {
  const t = await text();
  return t.includes('R18 专区') && (t.includes('常用关键词') || t.includes('专区') || t.includes('分类'));
});

// 专区返回：分类页 → 专区分类列表（不跳首页）；重进专区不停留在上一个分类
await click('[data-act="zone-tab"][data-tab="manga"]');
await sleep(300);
await check('专区漫画分类出现离线示例分类', async () => {
  return await waitFor("document.querySelector('[data-act=\"zone-cat\"][data-source=\"demo.offline\"][data-cat=\"demo\"]') !== null", 20000);
});
await click('[data-act="zone-cat"][data-source="demo.offline"][data-cat="demo"]');
await sleep(600);
await check('分类页左上角是专区返回', async () => {
  return await ev("!!document.querySelector('[data-act=\"zone-back\"]')");
});
await click('[data-act="zone-back"]');
await sleep(300);
await check('左上角返回回到专区分类列表，不跳首页', async () => {
  const t = await text();
  const stillZones = await ev("!!document.querySelector('[data-act=\"tab\"][data-tab=\"zones\"].on')");
  const noCat = !(await ev("!!document.querySelector('[data-act=\"zone-back\"]')"));
  return t.includes('示例分类') && noCat && stillZones;
});
await click('[data-act="zone-cat"][data-source="demo.offline"][data-cat="demo"]');
await sleep(600);
await click('[data-act="tab"][data-tab="zones"]');
await sleep(300);
await check('重新点专区标签回到分类列表（不停留在上一个分类）', async () => {
  const t = await text();
  const noCat = !(await ev("!!document.querySelector('[data-act=\"zone-back\"]')"));
  return t.includes('示例分类') && noCat;
});

// 专区搜索：分区内搜索 → 清除 → 分类内搜索
await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
await check('专区页有搜索框', async () => (await ev("!!document.getElementById('zone-search-input')")) === true);
const submitZoneSearch = async (kw) => {
  await ev(`(function(){var i=document.getElementById('zone-search-input'); if(!i) return false; i.value=${JSON.stringify(kw)}; var f=document.getElementById('zone-search-form'); f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); return true;})()`);
  await waitFor("document.body.innerText.includes('专区搜索「') || document.body.innerText.includes('中搜索「')", 10000);
};
await submitZoneSearch('南宫');
await check('专区搜索命中离线示例并显示搜索范围', async () => {
  const ok = await waitFor("!!document.querySelector('.card') && document.body.innerText.includes('南宫示例')", 15000);
  const t = await text();
  return ok && t.includes('在漫画专区搜索「南宫」');
});
await check('专区搜索写入并显示与首页相同的搜索历史', async () => {
  const list = await ev("JSON.parse(localStorage.getItem('ng.search.history.v1')||'[]')");
  const has = await ev("!!document.querySelector('[data-act=\"zone-search-history\"]')");
  return Array.isArray(list) && list.indexOf('南宫') >= 0 && has;
});
await click('[data-act="zone-search-clear"]');
await sleep(300);
await check('清除专区搜索回到分类列表', async () => {
  const t = await text();
  const val = await ev("(document.getElementById('zone-search-input')||{}).value||''");
  return !t.includes('在漫画专区搜索「') && t.includes('示例分类') && val === '';
});
await click('[data-act="zone-cat"][data-source="demo.offline"][data-cat="demo"]');
await sleep(600);
await check('分类页有当前分类的搜索框', async () => {
  const ph = await ev("(document.getElementById('zone-search-input')||{}).placeholder||''");
  return ph.includes('示例分类');
});
await submitZoneSearch('南宫');
await check('分类内搜索可用并提示来源不支持限定分类', async () => {
  const ok = await waitFor("!!document.querySelector('.card') && document.body.innerText.includes('在分类「示例分类」中搜索「南宫」')", 15000);
  const t = await text();
  return ok && t.includes('当前来源不支持按分类限定搜索') && t.includes('南宫示例');
});
await ev("(function(){var i=document.getElementById('zone-search-input'); i.value='分类内未提交草稿'; i.dispatchEvent(new Event('input',{bubbles:true})); return true;})()");
await click('[data-act="zone-back"]');
await sleep(300);
await check('返回分类列表后保留专区搜索草稿', async () => {
  return (await ev("(document.getElementById('zone-search-input')||{}).value||''")) === '分类内未提交草稿';
});
await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

// 首页来源选择可切回「全部来源」
await click('[data-act="tab"][data-tab="home"]');
await sleep(300);
await click('[data-act="home-source"][data-source=""]');
await sleep(250);
await check('首页可切回全部来源', async () => {
  const on = await ev("(document.querySelector('[data-act=\"home-source\"].on')||{}).dataset.source");
  return on === '';
});

// 成人内容总开关：开启时成人来源可出现在首页；关闭后首页 / 搜索 / 专区全部隐藏
await click('[data-act="tab"][data-tab="home"]');
await sleep(300);
await check('总开关开启时首页来源条出现成人类来源', async () => {
  return await ev("!!document.querySelector('[data-act=\"home-source\"][data-source=\"jm\"]')");
});
await click('[data-act="tab"][data-tab="me"]');
await sleep(250);
await click('[data-act="nav"][data-view="settings"]');
await sleep(350);
await click('[data-act="toggle-r18"]');
await sleep(350);
await check('关闭成人内容总开关写入设置', async () => {
  const s = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}').showR18");
  return s === false;
});
await click('[data-act="back"]');
await sleep(200);
await click('[data-act="tab"][data-tab="home"]');
await sleep(350);
await check('总开关关闭时首页不再出现成人类来源', async () => {
  const has = await ev("!!document.querySelector('[data-act=\"home-source\"][data-source=\"jm\"]')");
  const labels = await ev("[].slice.call(document.querySelectorAll('[data-act=\"home-source\"]')).map(function(b){return b.textContent;})");
  return !has && !labels.some(function(x){ return /禁漫|绅士|Nhentai|E-Hentai/.test(x); });
});
await click('[data-act="tab"][data-tab="zones"]');
await sleep(350);
await check('总开关关闭时专区不显示 R18 分区', async () => {
  const tabs = await ev("[].slice.call(document.querySelectorAll('[data-act=\"zone-tab\"]')).map(function(b){return b.textContent;})");
  return Array.isArray(tabs) && tabs.indexOf('R18 专区') < 0;
});
await click('[data-act="tab"][data-tab="home"]');
await sleep(300);
await click('[data-act="nav"][data-view="search"]');
await sleep(350);
await check('总开关关闭时搜索范围排除成人来源', async () => {
  const t = await text();
  const expect = await ev("(function(){var m=JSON.parse(localStorage.getItem('ng.plugins.v1')||'{}');return Object.values(m).filter(function(r){var p=r.plugin;if(typeof p==='string'){try{p=JSON.parse(p);}catch(e){p={};}}return r.enabled!==false && !(p&&p.nsfw);}).length;})()");
  return t.includes('当前启用 ' + expect + ' 个来源');
});
await ev(`(function(){var i=document.getElementById('search-input'); if(!i) return false; i.value='R18'; var f=document.getElementById('search-form'); f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); return true;})()`);
await sleep(300);
await check('总开关关闭时成人关键词搜索被拦截', async () => {
  const t = await text();
  const cards = await ev("document.querySelectorAll('.card').length");
  return t.includes('成人内容已关闭') && cards === 0;
});

// 播放器横屏全屏按钮：CSS 全屏 class + 原生桥调用
await ev(`(async function(){
  const mod = await import('/js/anime.js');
  window.__fsCalls = [];
  window.Native = Object.assign({}, window.Native || {}, { setFullscreen: function(on){ window.__fsCalls.push(!!on); } });
  const p = new mod.AnimePlayer({ getRuntime: function(){ return { play: function(){ return new Promise(function(){}); } }; } });
  p.open({ book: { id: 'fs1', title: '测试番剧', sourceId: 'test', kind: 'anime' }, chapters: [{ id: 'e1', title: '第1集' }], index: 0 });
  p.root.requestFullscreen = null;
  window.__testPlayer = p;
  return !!document.getElementById('anime-player');
})()`);
await sleep(300);
await check('播放器有横屏全屏按钮', async () => (await ev("!!document.getElementById('ap-fs-btn')")) === true);
await check('播放器自带自定义控制条与手势层', async () => {
  return (await ev("!!document.getElementById('ap-progress') && !!document.getElementById('ap-toggle') && !!document.getElementById('ap-speed-btn') && !!document.getElementById('ap-tip')")) === true;
});
await click('[data-ap="speed"]');
await sleep(150);
await check('播放器倍数面板可切换并写入 video 速率', async () => {
  const panel = await ev("!(document.getElementById('ap-panel')||{}).hidden");
  const item = await ev("!!document.querySelector('[data-ap=\"sp\"][data-val=\"1.5\"]')");
  if (!panel || !item) return false;
  await click('[data-ap="sp"][data-val="1.5"]');
  await sleep(150);
  return (await ev("document.getElementById('ap-video').playbackRate")) === 1.5;
});
await ev("document.getElementById('ap-fs-btn').click()");
await sleep(300);
await check('点击全屏后播放器铺满并通知原生横屏', async () => {
  const cls = await ev("document.getElementById('anime-player').classList.contains('fs')");
  const label = await ev("document.getElementById('ap-fs-btn').textContent");
  const calls = await ev("window.__fsCalls.slice()");
  return cls && label === '退出全屏' && calls[0] === true;
});
await ev("document.getElementById('ap-fs-btn').click()");
await sleep(300);
await check('退出全屏恢复竖屏布局', async () => {
  const cls = await ev("document.getElementById('anime-player').classList.contains('fs')");
  const calls = await ev("window.__fsCalls.slice()");
  return !cls && calls.includes(false);
});
await ev("(function(){ if(window.__testPlayer) window.__testPlayer.close(); delete window.__testPlayer; delete window.Native; return true; })()");
await sleep(200);

// 首页时钟 / 定制图片 / 单独屏蔽来源
if (!(await ev("!!document.querySelector('[data-act=\"tab\"][data-tab=\"home\"]')"))) {
  await click('[data-act="back"]');
  await sleep(300);
}
await click('[data-act="tab"][data-tab="home"]');
await sleep(300);
await check('首页顶栏显示当前时间', async () => {
  const tx = await ev("(document.getElementById('home-clock')||{}).textContent||''");
  return /\d{2}:\d{2}:\d{2}/.test(tx);
});
await check('首页时钟每秒更新', async () => {
  const a = await ev("(document.getElementById('home-clock')||{}).textContent||''");
  await sleep(2100);
  const b = await ev("(document.getElementById('home-clock')||{}).textContent||''");
  return !!a && a !== b;
});
await click('[data-act="tab"][data-tab="me"]');
await sleep(250);
await click('[data-act="nav"][data-view="settings"]');
await sleep(350);
await check('设置页有定制图片与软件名称', async () => {
  return (await ev("!!document.querySelector('[data-act=\"pick-logo\"]')")) && (await ev("!!document.querySelector('[data-set=\"customName\"]')"));
});
await click('[data-act="pick-logo"]');
await sleep(200);
await ev(`(function(){
  const bin = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
  const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const f = new File([arr], 'logo.png', { type: 'image/png' });
  const dt = new DataTransfer(); dt.items.add(f);
  const inp = document.getElementById('file-picker');
  inp.files = dt.files;
  inp.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);
await sleep(1200);
await check('更换软件图片写入设置', async () => {
  const saved = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}').customLogo||''");
  return saved.startsWith('data:image/');
});
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="tab"][data-tab="home"]');
await sleep(300);
await check('更换后的软件图片显示在首页', async () => {
  const saved = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}').customLogo||''");
  const src = await ev("(function(){var el=document.querySelector('.home-brand .brand-logo'); return el ? el.getAttribute('src') : '';})()");
  return saved.startsWith('data:image/') && src === saved;
});
await click('[data-act="tab"][data-tab="me"]');
await sleep(250);
await click('[data-act="nav"][data-view="settings"]');
await sleep(300);
await ev(`(function(){var el=document.querySelector('[data-set="customName"]'); if(!el) return false; el.value='测试改名'; el.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`);
await sleep(350);
await check('自定义软件名称写入设置并更新标题', async () => {
  const saved = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}').customName");
  const title = await ev("document.title");
  return saved === '测试改名' && title === '测试改名';
});
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="tab"][data-tab="home"]');
await sleep(300);
await check('自定义软件名称显示在首页', async () => {
  return (await ev("(document.querySelector('.home-brand .brand-name')||{}).textContent")) === '测试改名';
});
await click('[data-act="tab"][data-tab="me"]');
await sleep(250);
await click('[data-act="nav"][data-view="sources"]');
await sleep(300);
await check('来源管理提供单独屏蔽按钮', async () => (await ev("!!document.querySelector('[data-act=\"src-nsfw\"][data-id=\"manhuagui\"]')")) === true);
await click('[data-act="src-nsfw"][data-id="manhuagui"]');
await sleep(350);
await check('单独屏蔽来源后写入设置且从列表隐藏', async () => {
  const list = await ev("JSON.parse(localStorage.getItem('ng.settings.v1')||'{}').adultSourceIds||[]");
  const still = await ev("!!document.querySelector('.src-item [data-act=\"src-nsfw\"][data-id=\"manhuagui\"]')");
  return Array.isArray(list) && list.indexOf('manhuagui') >= 0 && !still;
});
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="tab"][data-tab="home"]');
await sleep(300);
await check('被单独屏蔽的来源不出现在首页来源条', async () => {
  return !(await ev("!!document.querySelector('[data-act=\"home-source\"][data-source=\"manhuagui\"]')"));
});

// 小说左右单页：真实排版 + 多种翻页方式
await ev(`(async function(){
  const m = await import('/js/reader.js');
  const settings = { novelMode: 'page', novelFont: 18, novelTheme: 'dark', themeMode: 'dark', volumeKeyMode: 'follow', volumeKeys: true, volumeKeyManga: true, volumeKeyNovel: true };
  const paras = [];
  for (let i = 0; i < 60; i++) paras.push('第' + (i + 1) + '段。' + '这是一段用于测试左右单页排版的正文内容，包含足够多的文字来跨越多页显示。'.repeat(6));
  const chapters = [{ id: 'c1', title: '第一章 测试' }, { id: 'c2', title: '第二章 测试' }];
  window.__novelSettings = settings;
  window.__novel = new m.NovelReader({
    loadContent: async () => ({ text: paras.join('\\n') }),
    getSettings: () => settings,
    saveSettings: (patch) => Object.assign(settings, patch),
    onProgress: () => {}, onToast: () => {}, onStateChange: () => {},
  });
  window.__novel.open({ book: { id: 'b1', sourceId: 'demo.offline', kind: 'novel', title: '测试小说' }, chapters, startIndex: 0 });
  await new Promise((r) => setTimeout(r, 250));
  return !!document.getElementById('novel-layer');
})()`);
await sleep(300);
await check('小说左右单页：分页成功并显示页码与翻页按钮', async () => {
  const r = await ev(`(function(){
    const n = window.__novel;
    return { cls: document.getElementById('novel-layer').className, total: n.totalPages, page: n.pageIndex,
      pageno: document.querySelector('#novel-layer [data-role="pageno"]').textContent,
      turnVisible: getComputedStyle(document.querySelector('#novel-layer .n-turn')).display !== 'none' };
  })()`);
  return r.cls.indexOf('mode-page') >= 0 && r.total > 1 && r.page === 0
    && r.pageno === '1 / ' + r.total && r.turnVisible;
});
await check('小说左右单页：点击右侧 / 左侧热区翻页', async () => {
  const r = await ev(`(function(){
    const n = window.__novel; const el = n.bodyEl; const rect = el.getBoundingClientRect();
    const fire = (t, x, y) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: x, clientY: y, pointerType: 'touch', pointerId: 91, isPrimary: true }));
    const y = rect.top + rect.height / 2;
    fire('pointerdown', rect.left + rect.width * 0.9, y); fire('pointerup', rect.left + rect.width * 0.9, y);
    const after = n.pageIndex;
    fire('pointerdown', rect.left + rect.width * 0.1, y); fire('pointerup', rect.left + rect.width * 0.1, y);
    return { after, back: n.pageIndex };
  })()`);
  return r.after === 1 && r.back === 0;
});
await check('小说左右单页：方向键 / 滚轮 / 音量键 / 底栏按钮都能翻页', async () => {
  const r = await ev(`(function(){
    const n = window.__novel;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const a = n.pageIndex;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    const b = n.pageIndex;
    n.bodyEl.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }));
    const c = n.pageIndex;
    n.volumeNav('down');
    const d = n.pageIndex;
    document.querySelector('#novel-layer [data-r="next-page"]').click();
    const e = n.pageIndex;
    document.querySelector('#novel-layer [data-r="prev-page"]').click();
    return { a, b, c, d, e, f: n.pageIndex };
  })()`);
  return r.a === 1 && r.b === 0 && r.c === 1 && r.d === 2 && r.e === 3 && r.f === 2;
});
await check('小说阅读器有目录按钮，打开后列出章节并可切章', async () => {
  const r = await ev(`(async function(){
    const n = window.__novel;
    document.querySelector('#novel-layer [data-r="toc"]').click();
    const t = document.querySelector('#novel-layer [data-role="toc-panel"]');
    const open = !!t && !t.hidden;
    const items = t ? t.querySelectorAll('.toc-item') : [];
    const on = t ? t.querySelector('.toc-item.on') : null;
    const onIdx = on ? on.getAttribute('data-idx') : null;
    if (items[1]) items[1].click();
    await new Promise((res) => setTimeout(res, 500));
    const title = (document.querySelector('#novel-layer [data-role="htitle"]') || {}).textContent;
    return { open, n: items.length, onIdx, title, hidden: t ? t.hidden : null,
      count: (t && t.querySelector('[data-role="toc-count"]') || {}).textContent || '' };
  })()`);
  return r.open && r.n === 2 && r.onIdx === '0' && r.title === '第二章 测试' && r.hidden === true && r.count.indexOf('2') >= 0;
});
await check('小说左右单页：工具栏可切回滚屏并保持模式设置', async () => {
  const r = await ev(`(function(){
    const btn = document.querySelector('#novel-layer [data-r="mode"]');
    btn.click();
    const after = { mode: window.__novel.mode, saved: window.__novelSettings.novelMode,
      cls: document.getElementById('novel-layer').className,
      turnDisplay: getComputedStyle(document.querySelector('#novel-layer .n-turn')).display };
    document.querySelector('#novel-layer [data-r="mode"]').click();
    const back = { mode: window.__novel.mode, total: window.__novel.totalPages };
    window.__novel.close();
    return { after, back, removed: !document.getElementById('novel-layer') };
  })()`);
  return r.after.mode === 'scroll' && r.after.saved === 'scroll' && r.after.cls.indexOf('mode-scroll') >= 0
    && r.after.turnDisplay === 'none' && r.back.mode === 'page' && r.back.total > 1 && r.removed;
});

// 下载失败记录可删除（模拟断网，让离线示例源的四页图片全部抓取失败）
await click('[data-act="tab"][data-tab="home"]');
await sleep(250);
if (await ev("!!document.querySelector('[data-act=\"home-source\"][data-source=\"demo.offline\"]')")) {
  await click('[data-act="home-source"][data-source="demo.offline"]');
  await sleep(350);
}
await waitFor("(function(){return [].slice.call(document.querySelectorAll('.card')).some(function(c){return c.textContent.includes('南宫示例');});})()", 15000);
await ev(`(function(){
  window.__origFetchForDL = window.fetch;
  window.fetch = function(input, init){
    var u = typeof input === 'string' ? input : ((input && input.url) || '');
    if (u.indexOf('data:') === 0) return Promise.reject(new Error('模拟断网'));
    return window.__origFetchForDL.apply(this, arguments);
  };
  var cards = [].slice.call(document.querySelectorAll('.card'));
  var c = cards.find(function(x){ return x.textContent.includes('南宫示例'); });
  if (c) c.click();
  return !!c;
})()`);
await sleep(400);
await waitFor("document.querySelectorAll('.ch-row').length >= 3", 10000);
await click('[data-act="dl-ch"]');
await sleep(3200);
await check('下载失败后详情页出现失败任务提示', async () => {
  const t = await ev("(document.getElementById('detail-task-summary')||{}).textContent || ''");
  return t.includes('失败');
});
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="tab"][data-tab="me"]');
await sleep(250);
await click('[data-act="nav"][data-view="downloads"]');
await sleep(500);
await check('下载管理列出失败记录、失败原因与重试/删除按钮', async () => {
  const t = await text();
  return (await ev("!!document.querySelector('.task-state.s-error')"))
    && t.includes('删除失败记录')
    && t.includes('不占用空间')
    && (await ev("!!document.querySelector('[data-act=\"dl-task-retry\"]')"))
    && (await ev("!!document.querySelector('[data-act=\"dl-task-clear-errors\"]')"));
});
await click('[data-act="dl-task-del"]');
await sleep(250);
await check('删除失败记录后任务列表清空', async () => {
  return (await ev("document.querySelectorAll('.task').length")) === 0
    && (await text()).includes('没有下载任务')
    && !(await text()).includes('删除失败记录');
});
await ev("(function(){ if(window.__origFetchForDL){ window.fetch = window.__origFetchForDL; delete window.__origFetchForDL; } return true; })()");

// 正常下载：显示占用空间、完成后可直接从任务打开，已下载列表同步刷新
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="tab"][data-tab="home"]');
await sleep(250);
if (await ev("!!document.querySelector('[data-act=\"home-source\"][data-source=\"demo.offline\"]')")) {
  await click('[data-act="home-source"][data-source="demo.offline"]');
  await sleep(350);
}
await waitFor("(function(){return [].slice.call(document.querySelectorAll('.card')).some(function(c){return c.textContent.includes('南宫示例');});})()", 15000);
await ev("(function(){var cards=[].slice.call(document.querySelectorAll('.card')); var c=cards.find(function(x){return x.textContent.includes('南宫示例');}); if(c) c.click(); return !!c;})()");
await sleep(400);
await waitFor("document.querySelectorAll('.ch-row').length >= 3", 10000);
await click('[data-act="dl-ch"]');
await check('正常下载完成后离线记录写入 IndexedDB', async () => {
  return await waitFor("(async function(){ var s=await import('/js/store.js'); var l=await s.listChapters(); return l.length > 0; })()", 12000);
});
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="tab"][data-tab="me"]');
await sleep(250);
await click('[data-act="nav"][data-view="downloads"]');
await sleep(700);
await check('下载任务显示预计/占用空间与可点击的打开/清除按钮', async () => {
  const t = await text();
  return (await ev("!!document.querySelector('.task-state.s-done')"))
    && t.includes('占用空间约')
    && (await ev("!!document.querySelector('[data-act=\"dl-task-open\"]')"))
    && (await ev("!!document.querySelector('[data-act=\"dl-read\"]')"))
    && t.includes('离线文件约')
    && t.includes('剩余可用约');
});
await click('.task [data-act="dl-task-open"]');
await sleep(500);
await check('点击已完成任务可直接打开离线阅读', async () => {
  return (await ev("!!document.getElementById('reader-layer')")) === true;
});
await ev("(function(){ var b=document.querySelector('#reader-layer [data-r=\"close\"]'); if(b) b.click(); return true; })()");
await sleep(250);

// 一键打开导出文件夹：原生壳里显示按钮并调用桥，浏览器里不显示
await ev("window.Native = { getInfo: function(){ return JSON.stringify({ platform: 'android' }); }, openExportFolder: function(){ window.__folderCalls = (window.__folderCalls || 0) + 1; return JSON.stringify({ ok: true }); } };");
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="tab"][data-tab="me"]');
await sleep(250);
await click('[data-act="nav"][data-view="downloads"]');
await sleep(500);
await check('下载管理在原生壳里显示「打开文件夹」按钮与 Android 保存位置', async () => {
  const t = await text();
  return t.includes('导出文件保存位置：我的手机 > Download > 南宫漫画')
    && (await ev("!!document.querySelector('[data-act=\"dl-open-folder\"]')"));
});
await click('[data-act="dl-open-folder"]');
await check('点击「打开文件夹」调用原生桥', async () => {
  return (await ev("window.__folderCalls")) === 1;
});
await ev("delete window.Native; true");
await click('[data-act="back"]');
await sleep(250);
await click('[data-act="tab"][data-tab="me"]');
await sleep(250);
await click('[data-act="nav"][data-view="downloads"]');
await sleep(500);
await check('浏览器环境隐藏「打开文件夹」按钮', async () => {
  return (await ev("!!document.querySelector('[data-act=\"dl-open-folder\"]')")) === false
    && (await text()).includes('导出文件保存位置：浏览器下载目录');
});

await check('无 JS 运行时异常', async () => errors.filter((e) => e.startsWith('EXC')).length === 0);

console.log('');
console.log('运行时错误收集：');
for (const e of errors.slice(0, 12)) console.log('  - ' + e.slice(0, 300));
console.log('');
console.log('结果：' + passed + ' 通过，' + failed + ' 失败');

try { ws.close(); } catch (e) { /* ignore */ }
try { chrome.kill(); } catch (e) { /* ignore */ }
server.close();
try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
process.exit(failed ? 1 : 0);
