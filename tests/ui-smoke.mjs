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

await click('[data-act="ch-read"]');
await sleep(900);
await check('阅读器打开并渲染页面', async () => {
  const has = await ev("!!document.getElementById('reader-layer')");
  const pages = await ev("document.querySelectorAll('.r-page').length");
  return has && pages === 4;
});
await click('#reader-layer [data-r="close"]');
await sleep(300);

await click('[data-act="back"]');
await sleep(200);
await click('[data-act="tab"][data-tab="shelf"]');
await sleep(300);
await check('书架页有收藏项', async () => (await text()).includes('南宫示例'));

await click('[data-act="shelf-tab"][data-tab="history"]');
await sleep(200);
await check('历史页记录了阅读', async () => (await text()).includes('第 1 话'));

await click('[data-act="tab"][data-tab="me"]');
await sleep(300);
await click('[data-act="nav"][data-view="settings"]');
await sleep(400);
await check('设置页渲染成人内容开关', async () => (await text()).includes('显示 R18 专区'));

// 外观主题：黑白切换 + 主题色自定义
await check('设置页渲染外观选项', async () => {
  const t = await text();
  return t.includes('黑白切换') && t.includes('主题色') && (await ev("!!document.querySelector('[data-act=\"theme-mode\"][data-mode=\"light\"]')"));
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

// 首页来源选择可切回「全部来源」
await click('[data-act="tab"][data-tab="home"]');
await sleep(300);
await click('[data-act="home-source"][data-source=""]');
await sleep(250);
await check('首页可切回全部来源', async () => {
  const on = await ev("(document.querySelector('[data-act=\"home-source\"].on')||{}).dataset.source");
  return on === '';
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
