// 动漫离线下载：HLS 解析 / AES-128 / 合并导出 / 离线播放清单单元测试
// 用法：node tests/animedl.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import {
  parseMediaPlaylist, parseAttrList, resolveHlsMedia, downloadAnimeSource,
  downloadAnimeEpisode, buildOfflineAnimePlay, exportAnimeRecord,
} from '../android/assets/www/js/animedl.js';

const KEY = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
const IV = Buffer.from('0a0b0c0d0e0f10111213141516171819', 'hex');
const PLAIN = [Buffer.from('FAKE-TS-SEGMENT-0001-AAAAAAAA'), Buffer.from('FAKE-TS-SEGMENT-0002-BBBBBBBB'), Buffer.from('FAKE-TS-SEGMENT-0003-CCCCCCCC')];
function encrypt(plain, key, iv) {
  const c = crypto.createCipheriv('aes-128-cbc', key, iv);
  return Buffer.concat([c.update(plain), c.final()]);
}
const ENC = PLAIN.map((p) => encrypt(p, KEY, IV));
const MP4 = Buffer.from('FAKE-MP4-BYTES-0123456789');
const FMP4_INIT = Buffer.from('INIT-MOOV');
const FMP4_SEGS = [Buffer.from('MOOF-MDAT-1'), Buffer.from('MOOF-MDAT-2')];

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  const send = (code, type, body) => {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    res.writeHead(code, { 'content-type': type, 'content-length': buf.length, 'access-control-expose-headers': 'content-length' });
    res.end(req.method === 'HEAD' ? undefined : buf);
  };
  if (p === '/master.m3u8') return send(200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=120000,RESOLUTION=640x360\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=1280x720\nhigh/index.m3u8\n');
  if (p === '/low/index.m3u8') return send(200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nlow0.ts\n#EXT-X-ENDLIST\n');
  if (p === '/low0.ts') return send(200, 'video/mp2t', Buffer.from('LOW'));
  if (p === '/high/index.m3u8') return send(200, 'application/vnd.apple.mpegurl',
    '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:7\n'
    + '#EXT-X-KEY:METHOD=AES-128,URI="../key.bin",IV=0x0a0b0c0d0e0f10111213141516171819\n'
    + '#EXTINF:4.0,\nseg0.ts\n#EXTINF:4.0,\nseg1.ts\n#EXTINF:3.5,\nseg2.ts\n#EXT-X-ENDLIST\n');
  if (p === '/key.bin') return send(200, 'application/octet-stream', KEY);
  const m = /^\/high\/seg(\d)\.ts$/.exec(p);
  if (m) return send(200, 'video/mp2t', ENC[Number(m[1])]);
  if (p === '/plain/index.m3u8') return send(200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n/plain/a.ts\n#EXT-X-ENDLIST\n');
  if (p === '/plain/a.ts') return send(200, 'video/mp2t', Buffer.from('PLAIN-SEGMENT'));
  if (p === '/fmp4/index.m3u8') return send(200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4,\nf1.m4s\n#EXTINF:4,\nf2.m4s\n#EXT-X-ENDLIST\n');
  if (p === '/fmp4/init.mp4') return send(200, 'video/mp4', FMP4_INIT);
  if (p === '/fmp4/f1.m4s') return send(200, 'video/mp4', FMP4_SEGS[0]);
  if (p === '/fmp4/f2.m4s') return send(200, 'video/mp4', FMP4_SEGS[1]);
  if (p === '/video.mp4') return send(200, 'video/mp4', MP4);
  if (p === '/bad.m3u8') return send(404, 'text/plain', 'no');
  if (p === '/html.mp4') return send(200, 'text/html', '<html>not a video</html>');
  return send(404, 'text/plain', 'not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + ' :: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
  }
}

console.log('== 动漫离线下载 ==');

await test('HLS 属性解析支持引号与逗号', () => {
  const a = parseAttrList('METHOD=AES-128,URI="key,with,comma.bin",IV=0x10');
  assert.equal(a.METHOD, 'AES-128');
  assert.equal(a.URI, 'key,with,comma.bin');
  assert.equal(a.IV, '0x10');
});

await test('媒体播放列表解析：继承 KEY / 序号 / 时长', () => {
  const p = parseMediaPlaylist('#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:7\n#EXT-X-KEY:METHOD=AES-128,URI="k.bin",IV=0x01\n#EXTINF:4,\na.ts\n#EXTINF:3,\nb.ts\n#EXT-X-ENDLIST', base + '/x/index.m3u8');
  assert.equal(p.segments.length, 2);
  assert.equal(p.segments[0].sequence, 7);
  assert.equal(p.segments[1].sequence, 8);
  assert.equal(p.segments[0].key.uri, base + '/x/k.bin');
  assert.equal(p.duration, 7);
  assert.equal(p.endList, true);
});

await test('媒体播放列表遇到不支持的加密方式会报错', () => {
  assert.throws(() => parseMediaPlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="k"\n#EXTINF:1,\na.ts', base), /加密方式/);
});

await test('主播放列表自动选择最高码率清晰度', async () => {
  const r = await resolveHlsMedia(base + '/master.m3u8');
  assert.ok(r.mediaUrl.endsWith('/high/index.m3u8'));
  assert.equal(r.parsed.segments.length, 3);
});

await test('HLS 下载：抓取密钥与全部分片，离线清单改写为 blob URL', async () => {
  const progress = [];
  const anime = await downloadAnimeSource({ url: base + '/master.m3u8', typeHint: 'hls', headers: {} }, { onProgress: (p) => progress.push(p) });
  assert.equal(anime.type, 'hls');
  assert.equal(anime.segmentCount, 3);
  assert.equal(anime.assetCount, 4);
  assert.equal(Object.keys(anime.blobs).length, 4);
  assert.equal(progress[progress.length - 1].done, 4);
  assert.equal(progress[progress.length - 1].bytes, anime.size);
  assert.ok(progress[progress.length - 1].estimatedTotal >= anime.size * 0.8, '完成后预计大小应接近实际大小');
  assert.ok(progress.some((p) => p.segmentDone > 0 && p.estimatedTotal > 0), '下载过程中应给出预计总大小');
  const rec = { anime };
  const play = buildOfflineAnimePlay(rec);
  assert.equal(play.type, 'hls');
  assert.equal(play.offline, true);
  assert.ok(!play.offlineText.includes('/high/seg'), '离线清单里不应残留远程分片地址');
  assert.ok(play.offlineText.includes('URI="blob:'), '密钥 URI 应改写为 blob URL');
  assert.equal((play.offlineText.match(/blob:/g) || []).length >= 4, true);
  play.revoke();
});

await test('HLS 加密分片导出：AES-128 解密后拼接为 TS', async () => {
  const anime = await downloadAnimeSource({ url: base + '/master.m3u8', typeHint: 'hls', headers: {} });
  const out = await exportAnimeRecord({ anime });
  assert.equal(out.ext, 'ts');
  assert.equal(out.mime, 'video/mp2t');
  assert.deepEqual(Buffer.from(out.bytes), Buffer.concat(PLAIN));
});

await test('HLS 明文分片与 fMP4 初始化分片导出', async () => {
  const plain = await downloadAnimeSource({ url: base + '/plain/index.m3u8', typeHint: 'hls', headers: {} });
  const out1 = await exportAnimeRecord({ anime: plain });
  assert.equal(out1.ext, 'ts');
  assert.equal(Buffer.from(out1.bytes).toString(), 'PLAIN-SEGMENT');
  const fmp4 = await downloadAnimeSource({ url: base + '/fmp4/index.m3u8', typeHint: 'hls', headers: {} });
  const out2 = await exportAnimeRecord({ anime: fmp4 });
  assert.equal(out2.ext, 'mp4');
  assert.deepEqual(Buffer.from(out2.bytes), Buffer.concat([FMP4_INIT, ...FMP4_SEGS]));
});

await test('直链 MP4 下载、离线播放与导出', async () => {
  const progress = [];
  const anime = await downloadAnimeSource({ url: base + '/video.mp4', typeHint: 'mp4', headers: {} }, { onProgress: (p) => progress.push(p) });
  assert.equal(anime.type, 'mp4');
  assert.equal(anime.mime, 'video/mp4');
  assert.equal(progress[0].estimatedTotal, MP4.length, '下载前应探测到直链文件大小');
  const play = buildOfflineAnimePlay({ anime });
  assert.equal(play.type, 'mp4');
  assert.ok(play.url.startsWith('blob:'));
  play.revoke();
  const out = await exportAnimeRecord({ anime });
  assert.equal(out.ext, 'mp4');
  assert.deepEqual(Buffer.from(out.bytes), MP4);
});

await test('播放线路失败自动切换下一条', async () => {
  let calls = 0;
  const rt = {
    async play() {
      calls++;
      return {
        url: base + '/bad.m3u8', type: 'hls', headers: {},
        lines: [
          { name: '坏线路', url: base + '/bad.m3u8', headers: {} },
          { name: '好线路', url: base + '/plain/index.m3u8', headers: {} },
        ],
      };
    },
  };
  const anime = await downloadAnimeEpisode(rt, { id: 'e1', title: '第1集' }, {});
  assert.equal(calls, 1);
  assert.equal(anime.type, 'hls');
  assert.equal(anime.segmentCount, 1);
});

await test('直链返回 HTML 时判定失败', async () => {
  await assert.rejects(() => downloadAnimeSource({ url: base + '/html.mp4', typeHint: 'mp4', headers: {} }), /不是视频/);
});

await test('加密视频在支持 WebCrypto 的环境可解密导出', async () => {
  assert.ok(crypto.subtle || (globalThis.crypto && globalThis.crypto.subtle), 'Node 需要 WebCrypto');
  const anime = await downloadAnimeSource({ url: base + '/master.m3u8', typeHint: 'hls', headers: {} });
  const out = await exportAnimeRecord({ anime });
  assert.equal(out.bytes.length, Buffer.concat(PLAIN).length);
});

console.log('');
console.log('结果：' + passed + ' 通过，' + failed + ' 失败');
server.close();
process.exit(failed ? 1 : 0);
