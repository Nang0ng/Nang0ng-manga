// 整本下载 + 合并 TXT：详情页一键下完整本后只导出一个 TXT；下载管理也能按整本导出
// 用法：node tests/novel-book-txt.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WWW = path.resolve(here, '..', 'android', 'assets', 'www');
const PORT = 8803;
const CDP = 9335;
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
  if (m.method === 'Runtime.exceptionThrown') {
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

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    const ok = await fn();
    if (ok) { passed++; console.log('  ok   ' + name); }
    else { failed++; console.log('  FAIL ' + name); }
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + ' :: ' + (e && e.message));
  }
}
async function waitFor(expr, ms = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await ev(expr)) return true; } catch (e) { /* retry */ }
    await sleep(200);
  }
  return false;
}
async function click(sel) {
  const ok = await ev(`(function(){var el=document.querySelector(${JSON.stringify(sel)}); if(!el) return false; el.click(); return true;})()`);
  if (!ok) throw new Error('未找到元素: ' + sel);
}
async function text() { return await ev('document.body.innerText'); }

async function bootReady() {
  for (let i = 0; i < 60; i++) {
    await sleep(200);
    const ready = await ev("document.readyState === 'complete' && !!document.getElementById('app') && document.getElementById('app').innerHTML.length > 20");
    if (ready) break;
  }
  await sleep(500);
}

async function hookDownloads() {
  await ev(`(function(){
    if (window.__dlHook) return true;
    window.__dlHook = true;
    window.__savedText = [];
    window.__pendingSaves = [];
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function(){
      const name = this.getAttribute('download');
      if (name && this.href) {
        const href = this.href;
        window.__pendingSaves.push(fetch(href).then(function(r){ return r.text(); }).then(function(t){
          window.__savedText.push({ name: name, text: t });
        }).catch(function(e){ window.__savedText.push({ name: name, error: String(e) }); }));
        return;
      }
      return orig.apply(this, arguments);
    };
    return true;
  })()`);
}

const NOVEL_SCRIPT = [
  'const BOOK = { id: "b1", title: "测试小说", author: "作者甲", cover: "", description: "离线演示小说", tags: ["测试"] };',
  'const CHS = [',
  '  { id: "c1", title: "第一章 开端" },',
  '  { id: "c2", title: "第二章 发展" },',
  '  { id: "c3", title: "第三章 结尾" }',
  '];',
  'return {',
  '  async search(){ return [BOOK]; },',
  '  async hot(){ return [BOOK]; },',
  '  async latest(){ return [BOOK]; },',
  '  async chapters(){ return CHS; },',
  '  async content(id){ const c = CHS.find(function(x){ return x.id === id; }); return { text: "正文-" + (c ? c.title : id) }; }',
  '};',
].join('\n');

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html' });
await bootReady();
console.log('== 整本下载 + 合并 TXT ==');

// 1. 安装一个本地演示小说源并重载，让首页/详情能走真实流程
await check('安装本地演示小说源', async () => await ev(`(async function(){
  const engine = await import('/js/engine.js');
  const storage = {
    get: function(k){ try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function(k, v){ try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  };
  const pm = new engine.PluginManager({ storage });
  const r = pm.install({
    id: 'demo.novel.local', name: '本地演示小说', version: '1.0.0', kind: 'novel', nsfw: false,
    author: '测试', description: '离线条目', tags: ['测试'],
    script: ${JSON.stringify(NOVEL_SCRIPT)}, config: {}, builtin: false, enabled: true,
  });
  return !!(r && r.ok);
})()`));

await ev('location.reload(), true');
await sleep(600);
await bootReady();
await hookDownloads();

await click('[data-act="home-kind"][data-tab="novel"]');
await waitFor("!!document.querySelector('[data-act=\"home-source\"][data-source=\"demo.novel.local\"]')", 15000);
await click('[data-act="home-source"][data-source="demo.novel.local"]');
await waitFor("document.body.innerText.includes('测试小说')", 15000);
await ev("(function(){ var c=[].slice.call(document.querySelectorAll('.card')).find(function(x){ return x.textContent.includes('测试小说'); }); if(c) c.click(); return !!c; })()");
await waitFor("document.querySelectorAll('.ch-row').length === 3", 15000);

await check('小说详情页出现「下载整本txt」按钮', async () => {
  return (await ev("!!document.getElementById('dl-whole-btn')")) === true
    && (await text()).includes('下载整本txt');
});

// 2. 一键整本下载：自动下完 3 章并只导出一个 TXT
await click('#dl-whole-btn');
await check('整本下载完成后只导出一个 TXT 文件', async () => {
  const ok = await waitFor("Array.isArray(window.__savedText) && window.__savedText.length === 1", 30000);
  if (!ok) return false;
  const s = await ev("Promise.all(window.__pendingSaves).then(function(){ return window.__savedText[0]; })");
  return s && s.name === '测试小说.txt' && typeof s.text === 'string';
});
await check('合并 TXT 按目录顺序包含 3 章正文', async () => {
  const s = await ev("window.__savedText[0]");
  const t = String(s && s.text || '');
  const i1 = t.indexOf('第一章 开端');
  const i2 = t.indexOf('第二章 发展');
  const i3 = t.indexOf('第三章 结尾');
  return i1 >= 0 && i2 > i1 && i3 > i2
    && t.indexOf('正文-第一章 开端') > i1
    && t.indexOf('正文-第二章 发展') > i2
    && t.indexOf('正文-第三章 结尾') > i3
    && t.startsWith('测试小说')
    && t.includes('作者：作者甲');
});

await check('离线记录写入 IndexedDB 且带章节下标', async () => {
  const recs = await ev("(async function(){ var s=await import('/js/store.js'); var l=await s.listChapters(); return l.map(function(r){ return { k: r.kind, idx: r.chapterIndex }; }); })()");
  return Array.isArray(recs) && recs.length === 3 && recs.every((r) => r.k === 'novel' && typeof r.idx === 'number');
});

await check('整本下载完成后详情页每章同步显示「已下」', async () => {
  return await waitFor("[].slice.call(document.querySelectorAll('.ch-row')).filter(function(r){ return r.textContent.indexOf('已下') >= 0; }).length === 3", 10000);
});

await check('下载列表轻量记录不驻留小说正文（仅带字节数）', async () => {
  const rows = await ev("(async function(){ var s=await import('/js/store.js'); var l=await s.listChapterMeta(); return l.map(function(r){ return { kind: r.kind, textLen: (r.text || '').length, size: r.size, hasText: !!r.hasText }; }); })()");
  return Array.isArray(rows) && rows.length === 3
    && rows.every((r) => r.kind === 'novel' && r.textLen === 0 && r.size > 0 && r.hasText === true);
});

await check('按 key 统计已存在章节不读取正文', async () => {
  const n = await ev("(async function(){ var s=await import('/js/store.js'); var l=await s.listChapters(); var keys=l.map(function(r){return r.key;}); keys.push('__missing__'); return await s.countExistingChapters(keys); })()");
  return n === 3;
});

// 3. 下载管理里按整本导出同样只生成一个 TXT
await click('[data-act="back"]');
await sleep(300);
await click('[data-act="tab"][data-tab="me"]');
await sleep(300);
await click('[data-act="nav"][data-view="downloads"]');
await sleep(700);
await check('下载管理的小说分组有「导出整本 TXT」按钮', async () => {
  return (await ev("!!document.querySelector('[data-act=\"dl-book-export\"]')")) === true;
});
await check('下载管理章节按 1→2→3 顺序显示（任务列表同样有序）', async () => {
  const rows = await ev("[].slice.call(document.querySelectorAll('.dl-group .row-title')).map(function(x){ return x.textContent.trim(); })");
  const taskText = await ev("[].slice.call(document.querySelectorAll('#dl-task-list .task')).map(function(x){ return x.textContent; }).join('\\n')");
  const a = taskText.indexOf('第一章 开端');
  const b = taskText.indexOf('第二章 发展');
  const c = taskText.indexOf('第三章 结尾');
  return Array.isArray(rows) && rows[0] === '第一章 开端' && rows[1] === '第二章 发展' && rows[2] === '第三章 结尾'
    && a >= 0 && b > a && c > b;
});
await click('[data-act="dl-book-export"]');
await check('下载管理导出整本只生成一个 TXT', async () => {
  const ok = await waitFor("window.__savedText.length === 2", 15000);
  if (!ok) return false;
  const s = await ev("Promise.all(window.__pendingSaves).then(function(){ return window.__savedText[1]; })");
  const t = String(s && s.text || '');
  return s.name === '测试小说.txt' && t.indexOf('第一章 开端') < t.indexOf('第三章 结尾')
    && (t.match(/共 3 章/) || []).length === 1;
});

// 4. 乱序下载（第 3 → 1 → 2 章）后整本导出依然按目录顺序排
await ev("(async function(){ var s=await import('/js/store.js'); var l=await s.listChapters(); for (var i=0;i<l.length;i++) await s.deleteChapter(l[i].key); return true; })()");
await ev('location.reload(), true');
await sleep(600);
await bootReady();
await hookDownloads();
await click('[data-act="home-kind"][data-tab="novel"]');
await waitFor("!!document.querySelector('[data-act=\"home-source\"][data-source=\"demo.novel.local\"]')", 15000);
await click('[data-act="home-source"][data-source="demo.novel.local"]');
await waitFor("document.body.innerText.includes('测试小说')", 15000);
await ev("(function(){ var c=[].slice.call(document.querySelectorAll('.card')).find(function(x){ return x.textContent.includes('测试小说'); }); if(c) c.click(); return !!c; })()");
await waitFor("document.querySelectorAll('.ch-row').length === 3", 15000);
await ev("document.querySelectorAll('.ch-row')[2].querySelector('[data-act=\"dl-ch\"]').click(), true");
await waitFor("(async function(){ var s=await import('/js/store.js'); var l=await s.listChapters(); return l.length === 1; })()", 15000);
await ev("document.querySelectorAll('.ch-row')[0].querySelector('[data-act=\"dl-ch\"]').click(), true");
await waitFor("(async function(){ var s=await import('/js/store.js'); var l=await s.listChapters(); return l.length === 2; })()", 15000);
await ev("document.querySelectorAll('.ch-row')[1].querySelector('[data-act=\"dl-ch\"]').click(), true");
await waitFor("(async function(){ var s=await import('/js/store.js'); var l=await s.listChapters(); return l.length === 3; })()", 15000);
await click('[data-act="back"]');
await sleep(300);
await click('[data-act="tab"][data-tab="me"]');
await sleep(300);
await click('[data-act="nav"][data-view="downloads"]');
await sleep(700);
await click('[data-act="dl-book-export"]');
await check('乱序下载后整本导出仍按目录顺序', async () => {
  const ok = await waitFor("Array.isArray(window.__savedText) && window.__savedText.length === 1", 15000);
  if (!ok) return false;
  const s = await ev("Promise.all(window.__pendingSaves).then(function(){ return window.__savedText[0]; })");
  const t = String(s && s.text || '');
  const i1 = t.indexOf('第一章 开端');
  const i2 = t.indexOf('第二章 发展');
  const i3 = t.indexOf('第三章 结尾');
  return i1 >= 0 && i2 > i1 && i3 > i2;
});

// 5. 原生桥分块保存：模拟 Android window.Native（页面加载前注入），整本大 TXT 必须走
//    saveStart / saveChunk / saveFinish，而不是旧的把整本 base64 一次性塞给 saveFile
console.log('== 原生桥分块保存（Android 大 TXT） ==');
const MOCK_NATIVE = `(function(){
  var sessions = {};
  var nextId = 1;
  window.__nativeChunks = [];
  window.__nativeVolumes = [];
  window.__nativeSaved = null;
  window.__nativeLegacyCalled = false;
  window.__nativeAborted = false;
  window.__nativeRenamed = [];
  window.__nativeName = '';
  window.Native = {
    isNative: function(){ return true; },
    getInfo: function(){ return JSON.stringify({ native: true, platform: 'android', version: '1.1.7' }); },
    setTheme: function(){}, setFullscreen: function(){}, setKeepScreenOn: function(){}, setVolumeKeyNav: function(){},
    toast: function(){}, openUrl: function(){}, shareText: function(){}, vibrate: function(){},
    saveFile: function(){ window.__nativeLegacyCalled = true; throw new Error('legacy saveFile should not be called'); },
    saveStart: function(name, mime){
      var sid = 'mock-' + (nextId++);
      var nm = String(name || '');
      sessions[sid] = { name: nm, path: '/mock/' + nm, parts: [], bytes: 0 };
      window.__nativeName = nm;
      return JSON.stringify({ ok: true, session: sid, path: '/mock/' + nm });
    },
    saveChunk: function(sid, b64){
      var s = sessions[sid];
      if (!s) return JSON.stringify({ ok: false, error: 'bad session' });
      window.__nativeChunks.push(String(b64 || '').length);
      var bin = atob(String(b64 || ''));
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      s.parts.push(arr);
      s.bytes += arr.length;
      return JSON.stringify({ ok: true });
    },
    saveFinish: function(sid){
      var s = sessions[sid];
      if (!s) return JSON.stringify({ ok: false, error: 'bad session' });
      delete sessions[sid];
      var all = new Uint8Array(s.bytes);
      var off = 0;
      for (var j = 0; j < s.parts.length; j++) { all.set(s.parts[j], off); off += s.parts[j].length; }
      var vol = { name: s.name, path: s.path, bytes: s.bytes, text: new TextDecoder('utf-8').decode(all) };
      window.__nativeVolumes.push(vol);
      window.__nativeSaved = vol;
      return JSON.stringify({ ok: true, path: s.path });
    },
    saveAbort: function(sid){ window.__nativeAborted = true; delete sessions[sid]; return JSON.stringify({ ok: true }); },
    saveRename: function(path, newName){
      var nm = String(newName || '');
      for (var i = 0; i < window.__nativeVolumes.length; i++) {
        var v = window.__nativeVolumes[i];
        if (v.path !== path) continue;
        var slash = path.lastIndexOf('/');
        var newPath = (slash >= 0 ? path.slice(0, slash + 1) : '') + nm;
        window.__nativeRenamed.push({ from: path, to: newPath });
        v.name = nm;
        v.path = newPath;
        return JSON.stringify({ ok: true, path: newPath, name: nm });
      }
      return JSON.stringify({ ok: false, error: 'not found' });
    }
  };
})();`;
await send('Page.addScriptToEvaluateOnNewDocument', { source: MOCK_NATIVE });
await ev('location.reload(), true');
await sleep(600);
await bootReady();

const BIG_SCRIPT = [
  'const BOOK = { id: "big1", title: "大本小说", author: "作者乙", cover: "", description: "大文件演示", tags: ["测试"] };',
  'const CHS = [',
  '  { id: "c1", title: "第一章 长文" },',
  '  { id: "c2", title: "第二章 长文" },',
  '  { id: "c3", title: "第三章 长文" }',
  '];',
  'function body(n){ return "正文-" + n + "。" + "测试内容".repeat(20000); }',
  'return {',
  '  async search(){ return [BOOK]; },',
  '  async hot(){ return [BOOK]; },',
  '  async latest(){ return [BOOK]; },',
  '  async chapters(){ return CHS; },',
  '  async content(id){ var c = CHS.find(function(x){ return x.id === id; }); return { text: body(c ? c.title : id) }; }',
  '};',
].join('\n');

await check('安装大份演示小说源（加载前注入 Native 桥）', async () => await ev(`(async function(){
  if (!window.Native || !window.Native.isNative()) return false;
  const engine = await import('/js/engine.js');
  const storage = {
    get: function(k){ try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function(k, v){ try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  };
  const pm = new engine.PluginManager({ storage });
  const r = pm.install({
    id: 'demo.novel.big', name: '大本演示小说', version: '1.0.0', kind: 'novel', nsfw: false,
    author: '测试', description: '大文件条目', tags: ['测试'],
    script: ${JSON.stringify(BIG_SCRIPT)}, config: {}, builtin: false, enabled: true,
  });
  return !!(r && r.ok);
})()`));
await ev('location.reload(), true');
await sleep(600);
await bootReady();

await click('[data-act="home-kind"][data-tab="novel"]');
await waitFor("!!document.querySelector('[data-act=\"home-source\"][data-source=\"demo.novel.big\"]')", 15000);
await click('[data-act="home-source"][data-source="demo.novel.big"]');
await waitFor("document.body.innerText.includes('大本小说')", 15000);
await ev("(function(){ var c=[].slice.call(document.querySelectorAll('.card')).find(function(x){ return x.textContent.includes('大本小说'); }); if(c) c.click(); return !!c; })()");
await waitFor("document.querySelectorAll('.ch-row').length === 3", 15000);
await click('#dl-whole-btn');

await check('大 TXT 走分块保存且不调用旧 saveFile', async () => {
  const ok = await waitFor('!!window.__nativeSaved', 60000);
  if (!ok) return false;
  const s = await ev("(function(){ var s=window.__nativeSaved; return { name:s.name, bytes:s.bytes, chunks:window.__nativeChunks.length, maxChunk:Math.max.apply(null, window.__nativeChunks.concat([0])), legacy: window.__nativeLegacyCalled, aborted: window.__nativeAborted }; })()");
  return !!s && s.name === '大本小说.txt' && s.bytes > 192 * 1024 && s.chunks >= 2
    && s.maxChunk <= 262144 + 8 && !s.legacy && !s.aborted;
});

await check('分块保存内容完整且按目录顺序', async () => await ev("(function(){ var t=window.__nativeSaved.text; var a=t.indexOf('第一章 长文'), b=t.indexOf('第二章 长文'), c=t.indexOf('第三章 长文'); return a>=0 && b>a && c>b && t.indexOf('正文-第一章 长文')>a && t.indexOf('正文-第三章 长文')>c && (t.match(/测试内容/g)||[]).length >= 60000; })()"));

await check('整本导出完成状态正常显示', async () => (await ev("document.getElementById('whole-book-hint') ? document.getElementById('whole-book-hint').textContent : ''")).indexOf('已合并导出') >= 0);

// 6. 流式分卷：单卷超 3MB 自动拆成 书名_01.txt、书名_02.txt
console.log('== 分卷 TXT（逐章流式写入 + 自动分卷） ==');
const SPLIT_SCRIPT = [
  'const BOOK = { id: "split1", title: "分卷演示小说", author: "作者丙", cover: "", description: "分卷演示", tags: ["测试"] };',
  'const CHS = [',
  '  { id: "s1", title: "第一章 卷首" },',
  '  { id: "s2", title: "第二章 卷中" },',
  '  { id: "s3", title: "第三章 卷续" },',
  '  { id: "s4", title: "第四章 卷尾" }',
  '];',
  'function body(n){ return "卷正文-" + n + "。" + "卷内容".repeat(120000); }',
  'return {',
  '  async search(){ return [BOOK]; },',
  '  async hot(){ return [BOOK]; },',
  '  async latest(){ return [BOOK]; },',
  '  async chapters(){ return CHS; },',
  '  async content(id){ var c = CHS.find(function(x){ return x.id === id; }); return { text: body(c ? c.title : id) }; }',
  '};',
].join('\n');

await check('安装分卷演示小说源', async () => await ev(`(async function(){
  if (!window.Native || !window.Native.isNative()) return false;
  const engine = await import('/js/engine.js');
  const storage = {
    get: function(k){ try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function(k, v){ try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  };
  const pm = new engine.PluginManager({ storage });
  const r = pm.install({
    id: 'demo.novel.split', name: '分卷演示小说', version: '1.0.0', kind: 'novel', nsfw: false,
    author: '测试', description: '分卷条目', tags: ['测试'],
    script: ${JSON.stringify(SPLIT_SCRIPT)}, config: {}, builtin: false, enabled: true,
  });
  return !!(r && r.ok);
})()`));
await ev('location.reload(), true');
await sleep(600);
await bootReady();
await click('[data-act="home-kind"][data-tab="novel"]');
await waitFor("!!document.querySelector('[data-act=\"home-source\"][data-source=\"demo.novel.split\"]')", 15000);
await click('[data-act="home-source"][data-source="demo.novel.split"]');
await waitFor("document.body.innerText.includes('分卷演示小说')", 15000);
await ev("(function(){ var c=[].slice.call(document.querySelectorAll('.card')).find(function(x){ return x.textContent.includes('分卷演示小说'); }); if(c) c.click(); return !!c; })()");
await waitFor("document.querySelectorAll('.ch-row').length === 4", 15000);
await click('#dl-whole-btn');

await check('超过 3MB 自动拆成 2 卷并按 书名_01 / 书名_02 命名', async () => {
  const ok = await waitFor('window.__nativeVolumes && window.__nativeVolumes.length === 2', 120000);
  if (!ok) return false;
  const info = await ev(`(function(){
    var titles = ['第一章 卷首','第二章 卷中','第三章 卷续','第四章 卷尾'];
    return {
      volumes: window.__nativeVolumes.map(function(v){
        return {
          name: v.name, bytes: v.bytes, head: v.text.slice(0, 120),
          has: titles.map(function(t){ return v.text.indexOf(t) >= 0; }),
          order: titles.map(function(t){ return v.text.indexOf(t); }).filter(function(i){ return i >= 0; }),
          headerCount: (v.text.match(/共 4 章/g) || []).length
        };
      }),
      renamed: window.__nativeRenamed.slice()
    };
  })()`);
  if (!info || !Array.isArray(info.volumes) || info.volumes.length !== 2) return false;
  const a = info.volumes[0];
  const b = info.volumes[1];
  if (a.name !== '分卷演示小说_01.txt' || b.name !== '分卷演示小说_02.txt') return false;
  if (a.has.join(',') !== 'true,true,false,false') return false;
  if (b.has.join(',') !== 'false,false,true,true') return false;
  if (a.headerCount !== 1 || b.headerCount !== 1) return false;
  if (!a.head.startsWith('分卷演示小说') || a.head.indexOf('作者：作者丙') < 0) return false;
  if (!b.head.startsWith('分卷演示小说') || b.head.indexOf('作者：作者丙') < 0) return false;
  if (a.bytes > 3 * 1024 * 1024 + 4096 || b.bytes > 3 * 1024 * 1024 + 4096) return false;
  if (!info.renamed.some((x) => x.from === '/mock/分卷演示小说.txt' && x.to === '/mock/分卷演示小说_01.txt')) return false;
  return [a, b].every((v) => v.order.every((pos, i, arr) => i === 0 || pos > arr[i - 1]));
});

await check('分卷完成后状态提示卷数', async () => (await ev("document.getElementById('whole-book-hint') ? document.getElementById('whole-book-hint').textContent : ''")).indexOf('等 2 卷') >= 0);

await check('无 JS 运行时异常', async () => errors.filter((e) => e.startsWith('EXC')).length === 0);

console.log('');
if (errors.length) {
  console.log('运行时错误：');
  for (const e of errors.slice(0, 8)) console.log('  - ' + e.slice(0, 300));
}
console.log('结果：' + passed + ' 通过，' + failed + ' 失败');

try { ws.close(); } catch (e) { /* ignore */ }
try { chrome.kill(); } catch (e) { /* ignore */ }
server.close();
try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
process.exit(failed ? 1 : 0);
