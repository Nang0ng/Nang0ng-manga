// 连网冒烟测试：遍历内置番剧源，跑「分类 → 列表 → 剧集 → m3u8 → 首片测速」
// 用法：node tests/live-anime.mjs
import { pick } from '../android/assets/www/js/core.js';
import { builtinPlugins, createRuntime } from '../android/assets/www/js/engine.js';
import { isMasterPlaylist, parseMaster, parseSegments } from '../android/assets/www/js/anime.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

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
    const res = await fetch(url, { headers: { 'User-Agent': UA, ...(opts.headers || {}) }, redirect: 'follow' });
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

function nowMs() { return Number(process.hrtime.bigint() / 1000000n); }

async function testOne(plugin) {
  const out = { id: plugin.id, name: plugin.name, ok: false, latency: 0, cats: 0, testTitle: '', eps: 0, speed: 0, msg: '' };
  const rt = createRuntime(plugin, makeCtx(plugin));
  try {
    const t0 = nowMs();
    const cats = await rt.categories();
    out.latency = nowMs() - t0;
    out.cats = cats.length;
    if (!cats.length) throw new Error('没有动漫分类');
    let items = [];
    for (const c of cats.slice(0, 3)) {
      items = await rt.category(c.id, 1);
      if (items && items.length) break;
    }
    if (!items.length) throw new Error('分类下没有内容');
    const item = items[0];
    out.testTitle = item.title;
    const chs = await rt.chapters(item.id, item);
    out.eps = chs.length;
    if (!chs.length) throw new Error('没有剧集');
    const play = await rt.play(chs[0].id, chs[0]);
    let url = play.url;
    const isHls = play.type === 'hls' || /\.m3u8(\?|#|$)/i.test(url);
    if (!isHls) { out.ok = true; out.msg = 'mp4'; return out; }
    let text = await (await fetch(url, { headers: { 'User-Agent': UA } })).text();
    if (isMasterPlaylist(text)) {
      const vars = parseMaster(text, url).sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
      if (!vars.length) throw new Error('主播放列表为空');
      url = vars[0].url;
      text = await (await fetch(url, { headers: { 'User-Agent': UA } })).text();
    }
    const segs = parseSegments(text, url);
    if (!segs.length) throw new Error('没有分片');
    const s0 = nowMs();
    const res = await fetch(segs[0], { headers: { 'User-Agent': UA } });
    const buf = new Uint8Array(await res.arrayBuffer());
    const dt = Math.max(0.001, (nowMs() - s0) / 1000);
    if (!res.ok) throw new Error('分片 HTTP ' + res.status);
    out.speed = Math.round((buf.length / 1024) / dt);
    out.ok = true;
  } catch (e) {
    out.msg = (e && e.message) || String(e);
  }
  return out;
}

async function main() {
  const list = builtinPlugins().filter((p) => p.kind === 'anime');
  const results = [];
  for (const p of list) {
    const r = await testOne(p);
    results.push(r);
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name.padEnd(22)} 延迟 ${String(r.latency).padStart(4)}ms 分类 ${String(r.cats).padStart(2)} 集数 ${String(r.eps).padStart(4)} 速度 ${String(r.speed).padStart(5)}KB/s  ${r.testTitle}${r.ok ? '' : ' :: ' + r.msg}`);
  }
  const bad = results.filter((r) => !r.ok).length;
  console.log('\n' + (results.length - bad) + '/' + results.length + ' 可用');
  process.exit(bad ? 1 : 0);
}

main().catch((e) => { console.error('测试异常：', e); process.exit(1); });
