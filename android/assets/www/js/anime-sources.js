// 南宫漫画 / 内置番剧（动漫）源
// 通用 MacCMS V10（苹果 CMS）采集接口适配器：一份自包含脚本 + 每站一份 config.baseUrl。
// 只有 type_name 命中动漫/动画/番剧的分类会进入结果；伦理类分类默认排除。
// 站点域名常换，接口地址可在插件的 config.baseUrl 里改（多个用逗号分隔，自动换线重试）。

/* eslint-disable no-useless-concat */

function maccmsAnimeSource(ctx) {
  const cfg = ctx.config || {};
  const cleanBase = function (s) {
    return String(s || '').trim().replace(/\/+$/, '');
  };
  const splitBases = function (raw) {
    const out = [];
    String(raw || '').split(/[\s,]+/).forEach(function (x) {
      const v = cleanBase(x);
      if (v && out.indexOf(v) < 0) out.push(v);
    });
    return out;
  };
  const bases = splitBases(cfg.baseUrl || cfg.api);
  if (!bases.length) bases.push('https://example.invalid');
  let goodBase = bases[0];

  function endpoint(base, query) {
    return cleanBase(base) + '/api.php/provide/vod/?' + query;
  }

  async function api(query) {
    const order = [goodBase].concat(bases.filter(function (b) { return b !== goodBase; }));
    let lastErr = null;
    for (let i = 0; i < order.length; i++) {
      const base = order[i];
      try {
        const j = await ctx.getJSON(endpoint(base, query), { timeout: 15000 });
        if (!j || typeof j !== 'object') throw new Error('接口没有返回 JSON');
        if (j.code !== undefined && Number(j.code) !== 1) {
          throw new Error(String(j.msg || j.message || ('接口错误 code=' + j.code)));
        }
        goodBase = base;
        return j;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('接口不可用');
  }

  const ANIME_RE = /动漫|动画|番剧|動畫|動漫|漫剧|漫劇/;
  const ADULT_RE = /伦理|倫理|理论|理論|三級|三级|写真|寫真|兩性|两性|成人|里番|裏番|情色|色情|激情|福利|擦边|擦邊|无修|無修|无码|無碼|有码|有碼|[Hh]漫|[Hh]動/;
  // config.typeRegex：只收命中该正则的分类（用于「里番动漫」这类成人动漫专源）
  const TYPE_RE = cfg.typeRegex ? new RegExp(String(cfg.typeRegex), 'i') : null;
  const ALLOW_ADULT = cfg.allowAdult === true;
  function isAnimeType(name) {
    const s = String(name || '').trim();
    if (!s) return false;
    if (TYPE_RE) return TYPE_RE.test(s);
    if (!ALLOW_ADULT && ADULT_RE.test(s)) return false;
    return ANIME_RE.test(s);
  }

  function stripHtml(s) {
    return String(s || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .trim();
  }

  function toItem(v) {
    if (!v) return null;
    const id = v.vod_id !== undefined ? String(v.vod_id) : String(v.id || '');
    if (!id) return null;
    const remarks = String(v.vod_remarks || '').trim();
    const year = String(v.vod_year || '').trim();
    const tags = [];
    if (v.type_name) tags.push(String(v.type_name));
    if (year && year !== '0' && year !== '0000') tags.push(year);
    if (remarks) tags.push(remarks);
    return {
      id: id,
      title: String(v.vod_name || v.vod_title || '未命名番剧'),
      author: String(v.vod_director || v.vod_actor || ''),
      cover: String(v.vod_pic || ''),
      description: stripHtml(v.vod_content || v.vod_blurb || v.vod_des || ''),
      tags: tags,
      kind: 'anime',
    };
  }

  function itemList(j) {
    const list = (j && Array.isArray(j.list)) ? j.list : [];
    const out = [];
    const seen = {};
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v) continue;
      if (v.type_name !== undefined && !isAnimeType(v.type_name)) continue;
      const it = toItem(v);
      if (!it || seen[it.id]) continue;
      seen[it.id] = 1;
      out.push(it);
    }
    return out;
  }

  let classCache = null;

  async function animeClasses() {
    if (classCache) return classCache;
    const j = await api('ac=list');
    const cls = Array.isArray(j && j.class) ? j.class : [];
    const out = [];
    const seen = {};
    for (let i = 0; i < cls.length; i++) {
      const c = cls[i];
      if (!isAnimeType(c && c.type_name)) continue;
      const id = String(c.type_id);
      if (seen[id]) continue;
      seen[id] = 1;
      out.push({ id: id, name: String(c.type_name) });
    }
    classCache = out;
    return out;
  }

  function pageNo(page) {
    const n = Math.floor(Number(page));
    return n > 0 ? n : 1;
  }

  async function search(keyword, page, opts) {
    const p = pageNo(page);
    const kw = encodeURIComponent(String(keyword || '').trim());
    const t = opts && opts.categoryId ? ('&t=' + encodeURIComponent(String(opts.categoryId))) : '';
    let j;
    try {
      j = await api('ac=detail&pg=' + p + '&wd=' + kw + t);
    } catch (e) {
      // 部分资源站关闭了搜索（直接返回「禁止搜索」等文字而非 JSON），按无结果处理，避免整次搜索报错
      if (/非 JSON|不是合法 JSON|禁止搜索|暂不支持搜索/i.test(String((e && e.message) || e))) return [];
      throw e;
    }
    return itemList(j);
  }

  async function byCategories(page) {
    const p = pageNo(page);
    const cats = await animeClasses();
    if (!cats.length) {
      const j = await api('ac=detail&pg=' + p);
      return itemList(j);
    }
    const results = await Promise.all(cats.map(async function (c, idx) {
      // 避免同一页同时打爆接口：按分类序号错开一点
      if (idx > 0) await new Promise(function (r) { setTimeout(r, idx * 30); });
      try {
        const j = await api('ac=detail&pg=' + p + '&t=' + encodeURIComponent(c.id));
        return itemList(j);
      } catch (e) {
        return [];
      }
    }));
    const out = [];
    const seen = {};
    for (let k = 0; k < results.length; k++) {
      const arr = results[k] || [];
      for (let i = 0; i < arr.length; i++) {
        const it = arr[i];
        if (seen[it.id]) continue;
        seen[it.id] = 1;
        out.push(it);
      }
    }
    return out;
  }

  async function hot(page) { return byCategories(page); }
  async function latest(page) { return byCategories(page); }

  async function categories() {
    return animeClasses();
  }

  async function category(id, page) {
    const p = pageNo(page);
    const j = await api('ac=detail&pg=' + p + '&t=' + encodeURIComponent(String(id)));
    return itemList(j);
  }

  /* ------------------------------ 详情与剧集 ------------------------------ */

  const detailCache = {};
  const DETAIL_TTL = 10 * 60 * 1000;

  async function getDetail(vodId) {
    const key = String(vodId);
    const now = Date.now();
    const cached = detailCache[key];
    if (cached && now - cached.t < DETAIL_TTL) return cached.v;
    const j = await api('ac=detail&ids=' + encodeURIComponent(key));
    const list = (j && Array.isArray(j.list)) ? j.list : [];
    if (!list.length) throw new Error('没有取到这部番剧的详情');
    detailCache[key] = { t: now, v: list[0] };
    return list[0];
  }

  function splitEpisodes(raw) {
    const segs = String(raw || '').split('#');
    const eps = [];
    for (let i = 0; i < segs.length; i++) {
      const seg = String(segs[i] || '').trim();
      if (!seg) continue;
      const cut = seg.indexOf('$');
      let title = '';
      let url = '';
      if (cut >= 0) {
        title = seg.slice(0, cut).trim();
        url = seg.slice(cut + 1).trim();
      } else {
        url = seg;
      }
      if (!/^https?:\/\//i.test(url)) continue;
      eps.push({ title: title || ('第' + (eps.length + 1) + '集'), url: url });
    }
    return eps;
  }

  function parseLines(v) {
    const fromRaw = String((v && v.vod_play_from) || '');
    const urlRaw = String((v && v.vod_play_url) || '');
    if (!urlRaw) return [];
    const fromArr = fromRaw ? fromRaw.split('$$$') : [];
    const urlArr = urlRaw.split('$$$');
    const lines = [];
    for (let i = 0; i < urlArr.length; i++) {
      const name = String(fromArr[i] || ('线路' + (i + 1))).trim() || ('线路' + (i + 1));
      const eps = splitEpisodes(urlArr[i]);
      if (eps.length) lines.push({ name: name, episodes: eps });
    }
    return lines;
  }

  function isPlayableUrl(url) {
    const u = String(url || '');
    if (!u || !/^https?:\/\//i.test(u)) return false;
    if (/\.m3u8(\?|#|$)/i.test(u)) return true;
    if (/\.mp4(\?|#|$)/i.test(u)) return true;
    if (/\/index\.m3u8/i.test(u)) return true;
    return false;
  }

  function playableLines(lines) {
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      let playable = false;
      for (let k = 0; k < l.episodes.length; k++) {
        if (isPlayableUrl(l.episodes[k].url)) { playable = true; break; }
      }
      if (playable) out.push(l);
    }
    return out;
  }

  async function chapters(mangaId) {
    const v = await getDetail(mangaId);
    const lines = playableLines(parseLines(v));
    if (!lines.length) {
      const raw = parseLines(v);
      if (raw.length) throw new Error('只有需要网页解析的播放线路（未支持）：' + raw[0].name);
      throw new Error('这部番剧没有可播放的线路');
    }
    const count = lines[0].episodes.length;
    const out = [];
    for (let i = 0; i < count; i++) {
      const epLines = [];
      for (let k = 0; k < lines.length; k++) {
        const ep = lines[k].episodes[i];
        if (ep && isPlayableUrl(ep.url)) {
          epLines.push({ name: lines[k].name, url: ep.url });
        }
      }
      const title = (lines[0].episodes[i] && lines[0].episodes[i].title) || ('第' + (i + 1) + '集');
      out.push({
        id: String(mangaId) + '|' + i,
        title: title,
        number: i + 1,
        extra: { lines: epLines, vodId: String(mangaId), ep: i },
      });
    }
    return out;
  }

  async function play(chapterId, chapter) {
    const parts = String(chapterId || '').split('|');
    const vodId = parts[0];
    const ep = Math.max(0, Math.floor(Number(parts[1] || 0)) || 0);
    let lines = [];
    // 优先用章节自带线路（避免重复请求详情）
    if (chapter && chapter.extra && Array.isArray(chapter.extra.lines) && chapter.extra.lines.length) {
      lines = chapter.extra.lines;
    } else {
      const v = await getDetail(vodId);
      const all = playableLines(parseLines(v));
      for (let k = 0; k < all.length; k++) {
        const e = all[k].episodes[ep];
        if (e && isPlayableUrl(e.url)) lines.push({ name: all[k].name, url: e.url });
      }
    }
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      if (isPlayableUrl(lines[i].url)) {
        out.push({ name: String(lines[i].name || ''), url: String(lines[i].url) });
      }
    }
    if (!out.length) throw new Error('这一集没有找到可播放地址');
    const first = out[0];
    const type = /m3u8/i.test(first.name) || /\.m3u8(\?|#|$)/i.test(first.url) ? 'hls' : 'mp4';
    return {
      url: first.url,
      type: type,
      headers: {},
      lines: out.map(function (l) { return { name: l.name, url: l.url, headers: {} }; }),
    };
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    play: play,
  };
}

export const ANIME_MACCM_SCRIPT = 'return (' + maccmsAnimeSource.toString() + ')(ctx);';

function site(id, name, baseUrl, homepage, description) {
  return {
    id: 'anime.' + id,
    name: name,
    version: '1.0.2',
    author: '南宫漫画',
    description: description,
    homepage: homepage,
    language: 'zh',
    kind: 'anime',
    nsfw: false,
    tags: ['动漫', '番剧', '内置', 'MacCMS'],
    script: ANIME_MACCM_SCRIPT,
    config: { baseUrl: baseUrl },
    builtin: true,
    enabled: true,
  };
}

/** 公开 MacCMS V10 采集接口（2026-12 实测可返回动漫数据） */
export const ANIME_BUILTINS = [
  site('ffzy', '非凡资源 · 动漫', 'https://api.ffzyapi.com,https://cj.ffzyapi.com', 'https://www.ffzyapi.com',
    '内置非凡资源（MacCMS V10 接口）：动漫分类搜索、日韩/国产/欧美动漫列表、剧集与 m3u8 播放线路。'),
  site('lzi', '量子资源 · 动漫', 'https://cj.lziapi.com', 'https://www.lziapi.com',
    '内置量子资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('wujin', '无尽资源 · 动漫', 'https://api.wujinapi.com,https://api.wujinapi.me', 'https://www.wujinzy.com',
    '内置无尽资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('bfzy', '暴风资源 · 动漫', 'https://bfzyapi.com', 'https://www.bfzyapi.com',
    '内置暴风资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('jszy', '极速资源 · 动漫', 'https://jszyapi.com', 'https://www.jszyapi.com',
    '内置极速资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('dytt', '电影天堂资源 · 动漫', 'https://caiji.dyttzyapi.com', 'https://www.dyttzyapi.com',
    '内置电影天堂资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('guangsu', '光速资源 · 动漫', 'https://api.guangsuapi.com', 'https://www.guangsuapi.com',
    '内置光速资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('yhzy', '樱花资源 · 动漫', 'https://m3u8.apiyhzy.com', 'https://help.apiyhzy.com',
    '内置樱花资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('hongniu', '红牛资源 · 动漫', 'https://www.hongniuzy2.com', 'https://www.hongniuzy2.com',
    '内置红牛资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('sdzy', '闪电资源 · 动漫', 'https://sdzyapi.com', 'https://www.sdzyapi.com',
    '内置闪电资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('hhzy', '豪华资源 · 动漫', 'https://hhzyapi.com', 'https://www.hhzyapi.com',
    '内置豪华资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('suoni', '索尼资源 · 动漫', 'https://suoniapi.com', 'https://www.suoniapi.com',
    '内置索尼资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('bdzy', '百度资源 · 动漫', 'https://api.apibdzy.com', 'https://www.apibdzy.com',
    '内置百度资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('zy360', '360 资源 · 动漫', 'https://360zy.com', 'https://www.360zy.com',
    '内置 360 资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('modu', '魔都资源 · 动漫', 'https://caiji.moduapi.cc', 'https://www.moduapi.cc',
    '内置魔都资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('tyyszy', '天涯资源 · 动漫', 'https://tyyszy.com', 'https://tyyszy.com',
    '内置天涯资源（MacCMS V10 接口）：动漫分类列表、剧集与 m3u8 播放线路（该站未开放关键词搜索）。'),
  site('rycjapi', '如意资源 · 动漫', 'https://cj.rycjapi.com', 'https://www.ryzyw.com',
    '内置如意资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('subocaiji', '速播资源 · 动漫', 'https://subocaiji.com', 'https://subocaiji.com',
    '内置速播资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('huyaapi', '虎牙资源 · 动漫', 'https://www.huyaapi.com', 'https://www.huyaapi.com',
    '内置虎牙资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
  site('jyzyapi', '金鹰资源 · 动漫', 'https://jyzyapi.com', 'https://jinyingzy.net',
    '内置金鹰资源（MacCMS V10 接口）：动漫分类搜索、列表、剧集与 m3u8 播放线路。'),
];

/** 成人动漫（里番）专源：只收 type_name 命中 typeRegex 的分类，nsfw 标记由 App 的 R18 专区统一管理 */
function adultSite(id, name, baseUrl, homepage, description, typeRegex) {
  return {
    id: 'anime.' + id,
    name: name,
    version: '1.0.2',
    author: '南宫漫画',
    description: description,
    homepage: homepage,
    language: 'zh',
    kind: 'anime',
    nsfw: true,
    tags: ['动漫', '里番', '成人', '内置', 'MacCMS'],
    script: ANIME_MACCM_SCRIPT,
    config: { baseUrl: baseUrl, typeRegex: typeRegex || '里番|成人动漫|成人动画' },
    builtin: true,
    enabled: true,
  };
}

/** 公开 MacCMS V10 采集接口（2026-12 实测含「里番动漫」分类，可拿到 m3u8 直链） */
export const ADULT_ANIME_BUILTINS = [
  adultSite('modu.lifan', '魔都资源 · 里番动漫', 'https://caiji.moduapi.cc,https://www.mdzyapi.com', 'https://moduzy.com',
    '内置魔都资源「里番动漫」分类：搜索、分类列表、剧集与 m3u8 播放线路（nsfw）。', '里番|成人动漫|成人动画'),
  adultSite('ikun.lifan', 'iKun资源 · 里番动漫', 'https://ikunzyapi.com', 'https://ikunzyapi.com',
    '内置 iKun资源「里番动漫」分类：搜索、分类列表、剧集与 m3u8 播放线路（nsfw）。', '里番|成人动漫|成人动画'),
  adultSite('iqiyi.lifan', '爱奇艺资源 · 里番动漫', 'https://www.iqiyizyapi.com', 'https://www.iqiyizyapi.com',
    '内置爱奇艺资源「里番动漫」分类（约 1600 部）：搜索、分类列表、剧集与 m3u8 播放线路（nsfw）。', '里番|成人动漫|成人动画'),
  adultSite('yutu.lifan', '玉兔资源 · 里番动漫', 'https://apiyutu.com', 'https://apiyutu.com',
    '内置玉兔资源「卡通动漫」分类（上万部里番/3D 合集）：搜索、分类列表、剧集与 m3u8 播放线路（nsfw）。', '里番|卡通动漫|成人动漫|成人动画'),
  adultSite('xingye.lifan', '星夜资源 · 里番动漫', 'https://xyezy.com,https://www.xyezy.com', 'https://xyezy.com',
    '内置星夜资源「动漫激情」分类（里番/3D 同人动画）：搜索、分类列表、剧集与 m3u8 播放线路（nsfw）。', '里番|动漫激情|成人动漫|成人动画'),
  adultSite('honglou.lifan', '红楼资源 · 里番动漫', 'https://www.hlzyapi.vip', 'https://www.hlzyapi.vip',
    '内置红楼资源「成人动漫」分类（无修正里番）：分类列表、剧集与 m3u8 播放线路（nsfw；该站关闭了关键词搜索）。', '里番|成人动漫|成人动画'),
  adultSite('xingba.lifan', '杏吧资源 · 里番动漫', 'https://api.xgbbk8.com', 'https://www.sex8zy.com',
    '内置杏吧资源「成人动漫」分类（3D 同人里番为主）：搜索、分类列表、剧集与 m3u8 播放线路（nsfw）。', '里番|成人动漫|成人动画'),
  adultSite('souav.lifan', '搜AV资源 · 里番动漫', 'https://api.souavzyw.cc', 'https://api.souavzyw.cc',
    '内置搜AV资源「动漫-里番中字」分类：搜索、分类列表、剧集与 m3u8 播放线路（nsfw）。', '里番|成人动漫|成人动画'),
  adultSite('hei.lifan', '嘿嘿资源 · 里番动漫', 'https://api.heiapi.cc', 'https://api.heiapi.cc',
    '内置嘿嘿资源「成人动漫」分类（无修正里番）：搜索、分类列表、剧集与 m3u8 播放线路（nsfw）。', '里番|成人动漫|成人动画'),
];

ANIME_BUILTINS.push.apply(ANIME_BUILTINS, ADULT_ANIME_BUILTINS);

/* ========================================================================== */
/*                     哔哩哔哩番剧（官方接口 · 国内直连）                      */
/* ========================================================================== */

function bilibiliBangumiSource(ctx) {
  const cfg = ctx.config || {};
  const API = String(cfg.baseUrl || 'https://api.bilibili.com').replace(/\/+$/, '');
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

  function pageNo(page) {
    const n = Math.floor(Number(page));
    return n > 0 ? n : 1;
  }

  function strip(s) {
    return String(s || '')
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ').trim();
  }

  function absUrl(u) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (s.indexOf('//') === 0) return 'https:' + s;
    return s;
  }

  let cookie = '';
  let cookieAt = 0;
  let cookieJob = null;

  function baseHeaders() {
    return {
      'User-Agent': UA,
      Referer: 'https://www.bilibili.com/',
      Origin: 'https://www.bilibili.com',
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
    };
  }

  async function ensureCookie() {
    if (cookie && Date.now() - cookieAt < 30 * 60 * 1000) return cookie;
    if (cookieJob) return cookieJob;
    cookieJob = (async function () {
      try {
        const j = await ctx.getJSON(API + '/x/frontend/finger/spi', { headers: baseHeaders(), timeout: 8000 });
        const d = (j && j.data) || {};
        if (d.b_3) {
          cookie = 'buvid3=' + d.b_3 + (d.b_4 ? '; buvid4=' + d.b_4 : '');
          cookieAt = Date.now();
        }
      } catch (e) { /* 取不到 Cookie 就按匿名请求，接口可能返回 -412 */ }
      cookieJob = null;
      return cookie;
    })();
    return cookieJob;
  }

  async function api(path) {
    let ck = await ensureCookie();
    let h = baseHeaders();
    if (ck) h.Cookie = ck;
    try {
      return await ctx.getJSON(API + path, { headers: h, timeout: 12000 });
    } catch (e) {
      // -412 风控常见于 Cookie 缺失/过期：清掉重取一次再试
      cookie = ''; cookieAt = 0;
      ck = await ensureCookie();
      h = baseHeaders();
      if (ck) h.Cookie = ck;
      return await ctx.getJSON(API + path, { headers: h, timeout: 12000 });
    }
  }

  function toItem(v) {
    if (!v) return null;
    const id = String(v.season_id || v.seasonId || v.media_id || '');
    if (!id || id === '0' || id === 'undefined') return null;
    const tags = [];
    const areas = String(v.areas || '').split(/[,，、\/]/);
    for (let i = 0; i < areas.length; i++) {
      const a = String(areas[i] || '').trim();
      if (a && tags.indexOf(a) < 0) tags.push(a);
    }
    const show = strip(v.index_show || v.new_ep || '');
    if (show) tags.push(show);
    const badge = strip(v.badge || '');
    if (badge) tags.push(badge);
    return {
      id: id,
      title: strip(v.title || v.name || '未命名番剧'),
      author: '',
      cover: absUrl(v.cover || ''),
      description: strip(v.desc || v.evaluate || ''),
      tags: tags,
      kind: 'anime',
    };
  }

  function uniqItems(list) {
    const out = [];
    const seen = {};
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!it || seen[it.id]) continue;
      seen[it.id] = 1;
      out.push(it);
    }
    return out;
  }

  async function search(keyword, page) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];
    const j = await api('/x/web-interface/search/type?search_type=media_bangumi&keyword='
      + ctx.encode(kw) + '&page=' + pageNo(page));
    const arr = (j && j.data && Array.isArray(j.data.result)) ? j.data.result : [];
    return uniqItems(arr.map(toItem));
  }

  async function rank(seasonType, page) {
    if (pageNo(page) > 1) return [];
    const j = await api('/pgc/season/rank/web/list?day=3&season_type=' + encodeURIComponent(String(seasonType)));
    const arr = (j && j.data && Array.isArray(j.data.list)) ? j.data.list : [];
    return uniqItems(arr.map(toItem));
  }

  async function hot(page) { return rank(1, page); }
  async function latest(page) { return rank(1, page); }

  async function categories() {
    return [
      { id: '1', name: '番剧排行' },
      { id: '4', name: '国创排行' },
    ];
  }

  async function category(id, page) {
    return rank(String(id) === '4' ? 4 : 1, page);
  }

  const detailCache = {};
  const DETAIL_TTL = 10 * 60 * 1000;

  async function season(seasonId) {
    const key = String(seasonId || '');
    const now = Date.now();
    const c = detailCache[key];
    if (c && now - c.t < DETAIL_TTL) return c.v;
    const j = await api('/pgc/view/web/season?season_id=' + ctx.encode(key));
    const r = (j && j.result) || null;
    if (!r) throw new Error(String((j && j.message) || '没有取到这部番剧的详情'));
    detailCache[key] = { t: now, v: r };
    return r;
  }

  async function chapters(seasonId) {
    const r = await season(seasonId);
    const eps = Array.isArray(r.episodes) ? r.episodes : [];
    const out = [];
    for (let i = 0; i < eps.length; i++) {
      const e = eps[i];
      if (!e || e.ep_id === undefined || e.ep_id === null) continue;
      const epTitle = String(e.title || '').trim();
      const epLong = String(e.long_title || '').trim();
      const epName = epLong ? (epTitle && epLong.indexOf(epTitle) !== 0 ? (epTitle + ' ' + epLong) : epLong)
        : (epTitle || ('第' + (i + 1) + '集'));
      out.push({
        id: String(seasonId) + '|' + e.ep_id + '|' + (e.cid || '') + '|' + (e.bvid || ''),
        title: epName,
        number: i + 1,
        date: '',
        extra: { epId: e.ep_id, cid: e.cid, bvid: e.bvid },
      });
    }
    if (!out.length) throw new Error('这部番剧没有可播放的剧集');
    return out;
  }

  async function play(chapterId) {
    const parts = String(chapterId || '').split('|');
    const epId = parts[1] || '';
    const cid = parts[2] || '';
    const bvid = parts[3] || '';
    if (!epId) throw new Error('剧集 ID 无效');
    const query = 'fnval=1&qn=80&ep_id=' + encodeURIComponent(epId)
      + (cid ? '&cid=' + encodeURIComponent(cid) : '')
      + (bvid ? '&bvid=' + encodeURIComponent(bvid) : '');
    const j = await api('/pgc/player/web/playurl?' + query);
    const r = (j && j.result) || null;
    const durl = (r && Array.isArray(r.durl)) ? r.durl : [];
    if (!j || j.code !== 0 || !durl.length) {
      throw new Error(String((j && j.message) || '没有取到可播放地址（该集可能需要大会员）'));
    }
    const headers = { Referer: 'https://www.bilibili.com/', 'User-Agent': UA };
    const lines = [];
    for (let i = 0; i < durl.length; i++) {
      const d = durl[i];
      if (!d || !d.url) continue;
      lines.push({ name: '线路' + (lines.length + 1), url: String(d.url), headers: headers });
    }
    if (!lines.length) throw new Error('这一集没有找到可播放地址');
    return { url: lines[0].url, type: 'mp4', headers: headers, lines: lines };
  }

  return {
    search: search,
    hot: hot,
    latest: latest,
    categories: categories,
    category: category,
    chapters: chapters,
    play: play,
  };
}

export const BILIBILI_BANGUMI_SCRIPT = 'return (' + bilibiliBangumiSource.toString() + ')(ctx);';

ANIME_BUILTINS.push({
  id: 'anime.bilibili',
  name: '哔哩哔哩番剧 · 国内直连',
  version: '1.0.0',
  author: '南宫漫画',
  description: '内置哔哩哔哩官方番剧接口（国内直连）：搜索、番剧/国创排行榜、剧集与 mp4 播放。未登录最高 360P，大会员剧集按官方权限提示。',
  homepage: 'https://www.bilibili.com',
  language: 'zh',
  kind: 'anime',
  nsfw: false,
  tags: ['动漫', '番剧', '内置', '国内直连'],
  script: BILIBILI_BANGUMI_SCRIPT,
  config: { baseUrl: 'https://api.bilibili.com' },
  builtin: true,
  enabled: true,
});
