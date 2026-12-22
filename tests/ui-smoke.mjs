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
await sleep(400);
await check('首页出现卡片（含离线示例）', async () => {
  const ok = await waitFor("document.querySelectorAll('.card').length > 0 && document.body.innerText.includes('南宫示例')", 40000);
  return ok;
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
