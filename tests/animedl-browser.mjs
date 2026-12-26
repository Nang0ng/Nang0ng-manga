// 浏览器端验证：hls.js 能从 IndexedDB 风格的离线记录（blob 分片 + blob 密钥）加载
// 用法：node tests/animedl-browser.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WWW = path.resolve(here, '..', 'android', 'assets', 'www');
const PORT = 8801;
const CDP = 9334;
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };

const KEY = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
const IV = Buffer.from('0a0b0c0d0e0f10111213141516171819', 'hex');
const PLAIN = [Buffer.from('FAKE-TS-SEGMENT-0001-AAAAAAAA'), Buffer.from('FAKE-TS-SEGMENT-0002-BBBBBBBB'), Buffer.from('FAKE-TS-SEGMENT-0003-CCCCCCCC')];
const ENC = PLAIN.map((p) => { const c = crypto.createCipheriv('aes-128-cbc', KEY, IV); return Buffer.concat([c.update(p), c.final()]); });

const staticServer = http.createServer((req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    let p = decodeURIComponent(u.pathname);
    if (p === '/') p = '/index.html';
    const file = path.join(WWW, p);
    if (!file.startsWith(WWW)) { res.writeHead(403); res.end(); return; }
    const data = fs.readFileSync(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  } catch (e) { res.writeHead(404); res.end('not found'); }
});
const hlsServer = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'access-control-allow-origin': '*' }); res.end(body); };
  if (p === '/master.m3u8') return send(200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=120000\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=900000\nhigh.m3u8\n');
  if (p === '/low.m3u8') return send(200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nlow0.ts\n#EXT-X-ENDLIST\n');
  if (p === '/low0.ts') return send(200, 'video/mp2t', Buffer.from('LOW'));
  if (p === '/high.m3u8') return send(200, 'application/vnd.apple.mpegurl',
    '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:7\n'
    + '#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x0a0b0c0d0e0f10111213141516171819\n'
    + '#EXTINF:4.0,\nseg0.ts\n#EXTINF:4.0,\nseg1.ts\n#EXTINF:3.5,\nseg2.ts\n#EXT-X-ENDLIST\n');
  if (p === '/key.bin') return send(200, 'application/octet-stream', KEY);
  const m = /^\/seg(\d)\.ts$/.exec(p);
  if (m) return send(200, 'video/mp2t', ENC[Number(m[1])]);
  return send(404, 'text/plain', 'not found');
});
await new Promise((r) => staticServer.listen(PORT, '127.0.0.1', r));
await new Promise((r) => hlsServer.listen(0, '127.0.0.1', r));
const hlsBase = 'http://127.0.0.1:' + hlsServer.address().port;

const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nganimedl-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=' + CDP, '--remote-allow-origins=*',
  '--user-data-dir=' + userDir, '--no-first-run', '--no-default-browser-check',
  '--disable-gpu', '--window-size=420,900', 'about:blank',
], { stdio: 'ignore' });
for (let i = 0; i < 80; i++) {
  try { if ((await fetch('http://127.0.0.1:' + CDP + '/json/version')).ok) break; } catch (e) { /* retry */ }
  await sleep(250);
}
const target = await (await fetch('http://127.0.0.1:' + CDP + '/json/new?url=' + encodeURIComponent('http://127.0.0.1:' + PORT + '/index.html'), { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
function send(method, params = {}) { return new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); }); }
async function ev(expression) {
  const m = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (m.result && m.result.exceptionDetails) throw new Error('eval 异常: ' + ((m.result.exceptionDetails.exception && m.result.exceptionDetails.exception.description) || m.result.exceptionDetails.text));
  return m.result && m.result.result ? m.result.result.value : undefined;
}
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html' });
for (let i = 0; i < 40; i++) { await sleep(200); if (await ev("document.readyState==='complete' && document.getElementById('app').innerHTML.length>20")) break; }
await ev("localStorage.setItem('ng.settings.v1', JSON.stringify({showR18:false}))");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { const ok = await fn(); if (ok) { passed++; console.log('  ok   ' + name); } else { failed++; console.log('  FAIL ' + name); } }
  catch (e) { failed++; console.log('  FAIL ' + name + ' :: ' + e.message); }
}

const prep = await ev(`(async function(){
  window.__blobFetches = [];
  const of = window.fetch;
  window.fetch = function(input, init){
    try { const u = String((input && input.url) || input); if (u.indexOf('blob:') === 0) window.__blobFetches.push('fetch:' + u); } catch(e){}
    return of.apply(this, arguments);
  };
  const xo = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url){
    try { if (String(url).indexOf('blob:') === 0) window.__blobFetches.push('xhr:' + url); } catch(e){}
    return xo.apply(this, arguments);
  };
  const ad = await import('/js/animedl.js');
  const an = await import('/js/anime.js');
  window.__ad = ad; window.__an = an;
  const anime = await ad.downloadAnimeSource({ url: ${JSON.stringify(hlsBase + '/master.m3u8')}, typeHint: 'hls', headers: {} });
  window.__offlinePlay = ad.buildOfflineAnimePlay({ anime });
  return { type: anime.type, segments: anime.segmentCount, assets: anime.assetCount, hasText: !!window.__offlinePlay.offlineText };
})()`);
console.log('准备：', JSON.stringify(prep));

await ev(`(function(){
  const p = new window.__an.AnimePlayer({
    getRuntime: function(){ return { play: function(){ throw new Error('离线测试不应访问网络来源'); } }; },
    getOfflinePlay: function(){ return Promise.resolve(window.__offlinePlay); }
  });
  window.__offlinePlayer = p;
  p.open({ book: { id: 'off1', sourceId: 'demo.offline', title: '离线番剧', kind: 'anime' }, chapters: [{ id: 'e1', title: '第1集' }], index: 0, offline: true });
  return true;
})()`);
await sleep(4000);
const state = await ev(`({
  title: (document.getElementById('ap-sub')||{}).textContent || '',
  msg: (document.getElementById('ap-msg')||{}).textContent || '',
  offline: !!(window.__offlinePlayer && window.__offlinePlayer._offline),
  blobs: window.__blobFetches.slice(),
  hls: !!(window.__offlinePlayer && window.__offlinePlayer.hls),
})`);
console.log('状态：', JSON.stringify({ title: state.title, msg: state.msg.slice(0, 80), offline: state.offline, hls: state.hls, blobFetches: state.blobs.length }));

await check('离线播放器进入 HLS 模式并标记离线缓存', async () => state.offline && state.hls && state.title.includes('离线缓存'));
await check('hls.js 成功 fetch 离线清单 / 分片 / 密钥（blob URL）', async () => state.blobs.length >= 3);
await check('hls.js 没有报解析失败（离线清单可读取）', async () => !state.msg.includes('解析失败') && state.msg !== '');
await check('离线播放器关闭时释放资源且不报错', async () => await ev("(function(){ try { window.__offlinePlayer.close(); return !document.getElementById('anime-player'); } catch(e){ return false; } })()"));

console.log('');
console.log('结果：' + passed + ' 通过，' + failed + ' 失败');
try { ws.close(); } catch (e) { /* ignore */ }
try { chrome.kill(); } catch (e) { /* ignore */ }
staticServer.close(); hlsServer.close();
try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
process.exit(failed ? 1 : 0);
