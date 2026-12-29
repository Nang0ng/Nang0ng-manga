// 南宫漫画 / 核心纯函数：插件校验、分享码、路径取值、分类、ZIP 打包
// 浏览器与 Node 双端可用，无依赖

export const PLUGIN_SCHEMA = 'mangahub.plugin/1';
export const PACK_SCHEMA = 'mangahub.pack/1';
export const SHARE_PREFIX = 'MH1.';
export const APP_NAME = '南宫漫画';

const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,63}$/;

export function utf8Encode(str) {
  return new TextEncoder().encode(String(str));
}

export function utf8Decode(bytes) {
  return new TextDecoder('utf-8').decode(bytes);
}

export function toBase64(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  if (typeof btoa === 'function') return btoa(bin);
  return Buffer.from(bin, 'binary').toString('base64');
}

export function fromBase64(text) {
  const s = String(text || '');
  let bin;
  if (typeof atob === 'function') bin = atob(s);
  else bin = Buffer.from(s, 'base64').toString('binary');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 0xff;
  return out;
}

export function toBase64Url(bytes) {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text) {
  let s = String(text).trim().replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return fromBase64(s);
}

/** 点路径取值，支持 a.b[0].c 与通配 a.b[*].c（通配返回数组） */
export function pick(obj, path) {
  if (path === undefined || path === null || path === '' || path === '.') return obj;
  const parts = String(path)
    .replace(/\[(\*|\d+)\]/g, '.$1')
    .split('.')
    .filter((s) => s !== '');
  const out = [];
  const step = (cur, i) => {
    if (i === parts.length) {
      out.push(cur);
      return;
    }
    if (cur === null || cur === undefined) return;
    const p = parts[i];
    if (p === '*') {
      if (Array.isArray(cur)) cur.forEach((v) => step(v, i + 1));
      else if (typeof cur === 'object') Object.values(cur).forEach((v) => step(v, i + 1));
      return;
    }
    step(cur[p], i + 1);
  };
  step(obj, 0);
  if (!out.length) return undefined;
  return out.length === 1 ? out[0] : out;
}

/* ------------------------------ 成人内容自动分类 ------------------------------ */

const NSFW_ASCII = /(^|[^a-z0-9])(r18|r-18|18\+|18x|nsfw|hentai|ecchi|erotic|erotica|eroge|ero|porn|porno|xxx|adult|adults|smut|doujin|doujinshi|lewd|ntr|netorare|netori|ahegao|futanari|oppai|paizuri|milf|incest|rape|sex|sexy|boobs|tits|orgasm|orgy|masturbat\w*|blowjob|handjob|creampie|bdsm|bondage|fetish|uncensored|h-manga|h-anime|bitch(?:es|y)?|whore|slut(?:ty)?|pussy|fuck\w*|gangbang|threesome|lolicon|shotacon|nakadashi|bukkake|gokkun)([^a-z0-9]|$)/i;

/** 明确指向成人内容的词：标题 / 作者 / 简介 / 标签任意命中即算成人 */
const NSFW_TERMS = [
  '18禁', '成人向', '成人内容', '成人漫画', '成人漫畫', '成人动漫', '成人動漫', '成人动画', '成人動畫',
  '成人视频', '成人視頻', '成人影片', '成人小说', '成人小說', '成人文学', '成人文學', '成人游戏', '成人遊戲',
  '成人用品', '成人玩具', '成人网站', '成人網站', '成人频道', '成人頻道', '成人直播', '成人电影', '成人電影',
  '工口', 'エロ', 'エッチ', '色情', '澀情', '涩情', '情色', '里番', '裏番', '里番动漫', '裏番動漫',
  '里番动画', '裏番動畫', '肉番', '肉番动漫', '肉番動漫', '無修正', '无修正', '無修', '无修', '同人誌', '同人志', '同人本',
  '肉便器', '肉欲', '肉體', '肉体', '爆乳', '巨乳', '乳房', '性爱', '性愛', '做爱', '做愛', '性交',
  '强奸', '強姦', '强姦', '轮奸', '輪姦', '乱伦', '亂倫', '強暴', '强暴', '迷奸', '迷姦', '奸淫', '姦淫',
  '痴汉', '痴漢', '痴女', '自慰', '中出', '中出し', '射精', '榨精', '搾精', '精液', '精子', '吞精', '潮吹', '潮吹き', '颜射', '顏射',
  '榨乳', '乳榨', '榨奶', '榨牛奶', '被榨', '扶她', '扶他', '口交', '肛交', '深喉', '口爆', '足交', '性奴', '性器',
  '骚货', '騷貨', '骚妇', '騷婦', '骚逼', '騷逼', '阿黑颜', '阿黑顏', '淫', '肏', '屄',
  '阴茎', '陰莖', '阴道', '陰道', '乳头', '乳頭', '乳首', '乳交', '肉棒', '肉穴', '蜜穴', '小穴', '阴蒂', '陰蒂', '龟头', '龜頭',
  '淫乱', '淫亂', '淫荡', '淫蕩', '淫魔', '淫靡', '淫叫', '淫水', '淫穴', '淫娃', '淫妇', '淫婦', '淫汁', '淫欲', '淫夢', '淫梦', '淫秽', '淫穢',
  '亂交', '乱交', '兽交', '獸交', '约炮', '約炮', '人妻', '母狗', '婊子', '荡妇', '蕩婦', '眠奸',
  '调教', '調教', '凌辱', '捆绑', '綑绑', '无码', '無碼', '有码', '有碼', '里站', '大尺度', '触手', '觸手', '触手怪', '猎奇', '獵奇',
  '恶堕', '惡墮', '恶辱', '惡辱', '鬼畜', '媚药', '媚藥', '春药', '春藥', '催情', '近親相姦', '近亲相奸',
  '禁漫', '肉漫', '黄漫', '黃漫', 'h漫', 'h动漫', 'h動漫', 'h动画', 'h動畫',
  'ロリ', 'ショタ', 'おっぱい', 'ちんこ', 'ちんぽ', 'まんこ', 'おまんこ', 'オナニー', '手コキ', 'フェラ', 'パイズリ',
  'アナル', 'バイブ', 'ディルド', '絶頂', 'イカセ', '種付け', '种付', '孕ませ',
  // 成人分类名 / 擦边标签（部分视频站把成人片放在“伦理片 / 三级 / 写真 / 福利”这类分类）
  '三级片', '三級片', '倫理片', '伦理片', '理论片', '理論片', '港台三级', '港台三級', '韩国伦理', '韓國倫理',
  '日本伦理', '日本倫理', '西方伦理', '西方倫理', '两性课堂', '兩性課堂', '写真热舞', '寫真熱舞', '写真集', '寫真集',
  '写真合集', '寫真合集', '擦边短剧', '擦邊短劇', '福利片', '福利视频', '福利視頻', '福利姬', '激情片', '激情视频',
  '激情視頻', '激情小说', '激情小說', '女优', '女優', 'av女优', 'av女優', '偷拍', '自拍', '援交', '嫖娼', '卖淫', '賣淫',
  '换妻', '換妻', '群交',
  // 日文常见成人词（输入会转小写，拉丁字母词条一律小写）
  'えっち', 'えろ', 'えっちな', 'エロ漫画', 'エロアニメ', 'エロ動画', 'エロ画像', 'エロサイト',
  'hな', 'hする', 'hしよ', 'hシーン', 'h漫画', 'hマンガ', 'hアニメ', 'h動画',
  'セックス', 'せっくす', '処女', '處女', 'フェチ', '変態', 'へんたい', '卑猥', 'わいせつ', '猥褻',
  'おちんちん', 'ちんちん', 'おめこ', 'ヌード', '全裸', '裸体', '裸體', '裸照', '裸舞', '裸聊',
  '生ハメ', 'ハメ撮り', '即ハメ', 'ロリコン', 'ショタコン', 'パパ活', 'セフレ', 'ラブホテル', '風俗店',
  '犯す', '犯され', 'レイプ'
];

/** 擦边 / 语境歧义词：只在标题、标签命中时算成人，避免简介里的普通词误伤 */
const NSFW_TITLE_TERMS = [
  '丰满', '豐滿', '催眠', '童贞', '童貞', '处男', '處男', '破处', '破處', '性福', '性癖', '性欲', '性慾',
  '性生活', '大奶', '丰臀', '豐臀', '露点', '露點', '走光', '失禁', '寢取', '寝取', '寝取り',
  '伦理', '倫理', '三级', '三級', '写真', '寫真', '两性', '兩性', '擦边', '擦邊', '激情', '福利', '露出',
  '节操', '節操', '初体験', '初體驗', '快感'
];

export const NSFW_KEYWORDS = NSFW_TERMS.slice();

/** 判断一段文本是否属于成人内容 */
export function isNsfwText(text) {
  const s = String(text || '').toLowerCase();
  if (!s) return false;
  if (NSFW_ASCII.test(s)) return true;
  for (const t of NSFW_TERMS) {
    if (s.includes(t)) return true;
  }
  return false;
}

/** 分类 / 标签这类短标签：成人词与擦边词都算 */
export function isNsfwLabel(text) {
  const s = String(text || '').toLowerCase();
  if (!s) return false;
  if (isNsfwText(s)) return true;
  return NSFW_TITLE_TERMS.some((t) => s.includes(t));
}

/** 整本书的分类：标题/作者/简介/标签任一命中成人词，或标题/标签命中擦边词，即成人 */
export function classifyNsfw(item) {
  if (!item) return false;
  if (item.nsfw) return true;
  const chunks = [
    item.title, item.author, item.description,
    Array.isArray(item.tags) ? item.tags.join(' ') : item.tags,
  ];
  if (chunks.some((x) => isNsfwText(x))) return true;
  const titleOrTags = String(item.title || '') + '\n'
    + (Array.isArray(item.tags) ? item.tags.join(' ') : String(item.tags || ''));
  const soft = titleOrTags.toLowerCase();
  return NSFW_TITLE_TERMS.some((t) => soft.includes(t));
}

/* ------------------------------ 插件规范化 ------------------------------ */

function normalizeKind(kind) {
  const k = String(kind || '').toLowerCase();
  if (k === 'novel' || k === 'book' || k === 'text') return 'novel';
  if (k === 'anime' || k === 'video' || k === 'bangumi') return 'anime';
  return 'manga';
}

/** 插件原始数据 → 统一结构 */
export function normalizePlugin(input) {
  const errors = [];
  let raw = input;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch (e) {
      return { ok: false, errors: ['不是合法的 JSON 插件文件：' + e.message] };
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['插件内容必须是一个 JSON 对象'] };
  }
  if (raw.schema && raw.schema !== PLUGIN_SCHEMA) {
    errors.push(`schema 需为 ${PLUGIN_SCHEMA}，当前为 ${raw.schema}`);
  }

  const plugin = {
    schema: PLUGIN_SCHEMA,
    id: typeof raw.id === 'string' ? raw.id.trim() : '',
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    version: typeof raw.version === 'string' ? raw.version.trim() : '1.0.0',
    author: typeof raw.author === 'string' ? raw.author.trim() : '',
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    homepage: typeof raw.homepage === 'string' ? raw.homepage.trim() : '',
    language: typeof raw.language === 'string' ? raw.language.trim() : 'zh',
    kind: normalizeKind(raw.kind),
    nsfw: !!raw.nsfw,
    tags: Array.isArray(raw.tags) ? raw.tags.filter((t) => typeof t === 'string') : [],
    script: typeof raw.script === 'string' ? raw.script : '',
    config: raw.config && typeof raw.config === 'object' ? raw.config : {},
    builtin: false,
  };

  if (!plugin.id) errors.push('缺少 id');
  else if (!ID_RE.test(plugin.id)) errors.push('id 仅允许字母数字与 _ . -，长度 2~64，且以字母数字开头');
  if (!plugin.name) errors.push('缺少 name');
  if (!plugin.script.trim()) errors.push('缺少 script（插件逻辑代码）');

  if (errors.length) return { ok: false, errors };
  return { ok: true, plugin, errors: [] };
}

export function validatePlugin(input) {
  return normalizePlugin(input);
}

export function serializePlugin(plugin) {
  const out = {
    schema: PLUGIN_SCHEMA,
    id: plugin.id,
    name: plugin.name,
    version: plugin.version,
    author: plugin.author || '',
    description: plugin.description || '',
    homepage: plugin.homepage || '',
    language: plugin.language || 'zh',
    kind: normalizeKind(plugin.kind),
    nsfw: !!plugin.nsfw,
    tags: plugin.tags || [],
    script: plugin.script,
    config: plugin.config || {},
  };
  return JSON.stringify(out, null, 2);
}

export function encodeShareCode(plugin) {
  return SHARE_PREFIX + toBase64Url(utf8Encode(serializePlugin(plugin)));
}

export function encodePackShareCode(plugins) {
  const pack = {
    schema: PACK_SCHEMA,
    plugins: plugins.map((p) => JSON.parse(serializePlugin(p))),
  };
  return SHARE_PREFIX + toBase64Url(utf8Encode(JSON.stringify(pack)));
}

export function decodeAny(input) {
  if (typeof input !== 'string') return { ok: false, errors: ['分享码必须是文本'] };
  let body = input.trim();
  if (!body) return { ok: false, errors: ['内容为空'] };

  const m = body.match(/MH1\.[A-Za-z0-9_-]+/);
  if (m) body = m[0];

  let jsonText = body;
  if (body.startsWith(SHARE_PREFIX)) {
    try {
      jsonText = utf8Decode(fromBase64Url(body.slice(SHARE_PREFIX.length)));
    } catch (e) {
      return { ok: false, errors: ['分享码解码失败：' + e.message] };
    }
  }

  let data;
  try {
    data = JSON.parse(jsonText);
  } catch (e) {
    return { ok: false, errors: ['内容既不是分享码，也不是合法 JSON：' + e.message] };
  }

  const list = Array.isArray(data) ? data : Array.isArray(data.plugins) ? data.plugins : [data];
  if (!list.length) return { ok: false, errors: ['没有可导入的插件'] };

  const plugins = [];
  const errors = [];
  for (const item of list) {
    const r = normalizePlugin(item);
    if (r.ok) plugins.push(r.plugin);
    else errors.push(`${(item && item.name) || (item && item.id) || '未命名插件'}：${r.errors.join('；')}`);
  }
  if (!plugins.length) return { ok: false, errors };
  return { ok: true, plugins, errors };
}

/* ------------------------------ CRC32 / ZIP ------------------------------ */

let CRC_TABLE = null;
function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  CRC_TABLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLE[n] = c >>> 0;
  }
  return CRC_TABLE;
}

export function crc32(bytes) {
  const table = crcTable();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const d = new Date(date || Date.now());
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const day = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time: time & 0xffff, date: day & 0xffff };
}

/** STORE(不压缩) 方式生成 ZIP 字节流，支持中文名 */
export function zipStore(files, mtime = Date.now()) {
  const { time, date } = dosDateTime(mtime);
  const entries = [];
  const localParts = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = utf8Encode(f.name);
    const data = typeof f.data === 'string' ? utf8Encode(f.data) : f.data;
    const crc = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    localParts.push(local, data);
    entries.push({ nameBytes, crc, size: data.length, offset });
    offset += local.length + data.length;
  }

  const centralParts = [];
  let centralSize = 0;
  for (const e of entries) {
    const central = new Uint8Array(46 + e.nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, e.crc, true);
    cv.setUint32(20, e.size, true);
    cv.setUint32(24, e.size, true);
    cv.setUint16(28, e.nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, e.offset, true);
    central.set(e.nameBytes, 46);
    centralParts.push(central);
    centralSize += central.length;
  }

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of localParts) { out.set(part, p); p += part.length; }
  for (const part of centralParts) { out.set(part, p); p += part.length; }
  out.set(eocd, p);
  return out;
}

/* ------------------------------ 小工具 ------------------------------ */

export function sanitizeFilename(name, fallback = 'untitled') {
  const s = String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return s || fallback;
}

/**
 * 把保存文件返回的原生路径转成用户看得懂的存放位置文案（用于导出完成提示）：
 * - Android 公共下载目录：Download/南宫漫画/文件名 → 我的手机 > Download > 南宫漫画 > 文件名
 * - Android 应用专属目录（回退）：/.../Android/data/<包名>/files/Download/文件名
 * - iOS：/.../Documents/Downloads/文件名 → 文件 App > 我的 iPhone > 南宫漫画 > Downloads > 文件名
 */
export function savedLocationText(path, fallbackName = '') {
  const raw = String(path == null ? '' : path).replace(/\\/g, '/').trim();
  const fallback = String(fallbackName == null ? '' : fallbackName).trim();
  if (!raw) return fallback;
  const join = (head, tail) => (tail ? head + ' > ' + tail : head);
  let m = raw.match(/(?:^|\/)Download\/南宫漫画(?:\/(.+))?$/);
  if (m) return join('我的手机 > Download > 南宫漫画', m[1]);
  m = raw.match(/(?:^|\/)(Android\/data\/[^/]+\/files\/Download)(?:\/(.+))?$/);
  if (m) return join('应用专属目录（' + m[1] + '）', m[2]);
  m = raw.match(/\/Documents\/Downloads(?:\/(.+))?$/);
  if (m) return join('文件 App > 我的 iPhone > 南宫漫画 > Downloads', m[1]);
  return raw;
}

/** 导出文件默认存放位置（页面固定提示用）：platform 取 android / ios，其它按浏览器下载目录处理 */
export function exportLocationText(platform = '') {
  if (platform === 'android') return '我的手机 > Download > 南宫漫画';
  if (platform === 'ios') return '文件 App > 我的 iPhone > 南宫漫画 > Downloads';
  return '浏览器下载目录';
}

export function extFromContentType(ct) {
  const map = {
    'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/svg+xml': 'svg',
  };
  const k = String(ct || '').split(';')[0].trim().toLowerCase();
  return map[k] || 'jpg';
}

export function humanSize(n) {
  if (!Number.isFinite(n)) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function nowText(ts = Date.now()) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 转义正则 */
export function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
