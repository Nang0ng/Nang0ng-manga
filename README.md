# 南宫漫画（Nangong Manga）

安卓 8.0+（API 26+）与 iOS 16.4+ 可用的漫画 / 小说阅读器，**本地优先 + 插件化来源 + MIT 开源**。
一个 WebView 壳（Android 纯 SDK / iOS SwiftUI + WKWebView，均无第三方库）套一个无构建步骤的静态 Web App，所有业务逻辑在 `android/assets/www/js`。

- 仓库：<https://github.com/Nang0ng/Nang0ng-manga>（MIT 开源，欢迎 Issue / PR）
- 安装包：[Nang0ng-manga-v1.0.3.apk](https://github.com/Nang0ng/Nang0ng-manga/releases/download/v1.0.3/Nang0ng-manga-v1.0.3.apk)（Release 附件；仓库内亦存于 `dist/Nang0ng-manga-v1.0.3.apk`）
- 版本历史：
  - **v1.0.3**：新增内置源 Mangabz、漫画人、绅士漫画 (wnacg)、Nhentai、E-Hentai；所有封面左下角标注来源名
  - **v1.0.2**：新增内置源 禁漫天堂 (JM)、漫画柜、看漫画、再漫画、动漫屋；JM 图片阅读/下载自动分片还原
  - **v1.0.1**：修复目录加载不出来 / 加载慢 —— 多线路并发竞速 + 自动切换、空章节不再当成功、章节分页并行；线路对冲换线（粘性线路 0.8 秒没回就并发其它线路）；请求合并与内存缓存；小说整卷正文缓存；阅读器自动预取下一话/下一章（漫画预取图集并预热前两页）
  - **v1.0.0**：初始版本
- 新增内置源（开箱即用、自动启用，无需逐个添加）：禁漫天堂 (JM)、漫画柜、看漫画、再漫画、动漫屋、Mangabz、漫画人、绅士漫画 (wnacg)、Nhentai、E-Hentai；JM 图片在阅读 / 下载时自动分片还原；所有漫画封面左下角都会标注来源名
- iOS 工程：[ios/](ios/README.md)（自带 Xcode 自动签名配置、macOS 构建脚本、GitHub Actions 未签名 / 已签名 IPA 工作流）
- iOS 未签名 IPA：[dist/Nang0ng-manga-ios-v1.0.3-unsigned.ipa](dist/Nang0ng-manga-ios-v1.0.3-unsigned.ipa)（需用 Sideloadly / zsign 配合 Apple 证书签名后安装；CI 每次构建也会同步产出；Release：<https://github.com/Nang0ng/Nang0ng-manga/releases/tag/ios-v1.0.3>）
- 开源协议：[MIT](LICENSE)
- 桌面名称 / 图标：`Nang0ng-manga-v1.0.3`，头像取自 `branding/avatar-source.jpg`（自适应图标 + 各密度 mipmap）
- 兼容性：最低 Android 8.0，targetSdk 34，界面按荣耀 / 华为等国产系统常规 WebView 实现适配，无 Google 服务依赖
- iOS：最低 iOS 16.4，iPhone 竖屏；与 Android 共用 `android/assets/www` 前端，见 [ios/README.md](ios/README.md)

## 功能

| 模块 | 说明 |
|---|---|
| 首页 | 热门 / 最新更新（在线聚合所有已启用来源），封面左下角标注来源名，点封面进详情 |
| 专区 | 漫画 / 小说分区，各大类下按题材分类（分类来自来源插件） |
| R18 专区 | **默认关闭**，需到「我的 → 设置 → 成人内容 → 显示 R18 专区」打开并确认已满 18 岁；之后专区出现 R18 标签，漫画与小说各自分区、各自分类；R18 内容不会出现在首页与普通分区 |
| 搜索 | 合并搜索所有已启用来源（漫画 + 小说），未开成人内容时自动过滤成人条目 |
| 目录预览 | 详情页展示封面、作者、来源、标签、简介，目录可滚动，支持多选章节下载 |
| 阅读器 | 漫画默认**上下滚屏**，可切**单页横滑**；亮度调节；小说滚动阅读（字号 / 深色浅色底） |
| 下载 | 队列下载章节（漫画存图片、小说存正文）到 App 内离线库；支持导出 CBZ（漫画）/ TXT（小说）到手机下载目录 |
| 书架 | 收藏 + 阅读进度，一键继续阅读 |
| 历史 | 最近 200 条阅读记录（按书去重），可单条删除 / 清空 |
| 书签 | 阅读时点右上角「书签」标记当前页（小说为当前进度），可在书架页的书签栏跳转 / 删除 |
| 来源插件 | 内置拷贝漫画、拷贝漫画·小说、禁漫天堂 (JM)、漫画柜、看漫画、再漫画、动漫屋、Mangabz、漫画人、绅士漫画 (wnacg)、Nhentai、E-Hentai、离线示例、漫画 / 小说通用模板；支持启停、编辑、分享码 (MH1.)、JSON 文件导入、粘贴 JSON 导入、导出、删除、恢复内置 |
| 源商店 | 内置来源列表一键安装；可在设置填远程清单地址（JSON 数组或 `{ "plugins": [...] }`） |
| 用户数据迁移 | 书架 / 历史 / 书签 / 设置 / 插件打包为 gzip 压缩的 `.nguser` 文件保存到手机，换机导入即可恢复（本地用户档案，无需联网账号） |
| 设置 | 成人内容开关、阅读模式、亮度、小说字号 / 底色、并发下载数、远程源清单地址、存储用量与清理已下载章节 |

## 目录结构

```
nangong-manga/
├─ android/                       Android 工程（aapt2 + javac + d8 直接构建，无需 Gradle）
│  ├─ AndroidManifest.xml
│  ├─ java/com/nangong/manga/MainActivity.java   WebView 壳 / 代理 / 文件桥
│  ├─ res/                       主题、字符串、自适应图标、网络安全配置
│  └─ assets/www/                前端（index.html / app.css / js / plugins）
├─ ios/                           iOS 工程（SwiftUI + WKWebView，共用同一前端）
│  ├─ NangongManga.xcodeproj/    Xcode 工程（共享 scheme）
│  ├─ NangongManga/              Swift 壳源码 / Info.plist / 图标 / www
│  └─ scripts/                   build-ios.sh、sync-www.ps1、resign-ipa.ps1
├─ .github/workflows/ios.yml      GitHub Actions：macOS 构建未签名 / 签名 IPA
├─ scripts/build-apk.ps1         一键构建并签名 APK
├─ scripts/make-icons.ps1        由 branding/avatar-source.jpg 生成启动图标与网页头像
├─ branding/                     头像源图 / 1024 母版 / 圆形图标预览
├─ tests/
│  ├─ run.mjs                    单元测试（无网络）
│  ├─ live.mjs                   真实接口冒烟测试（需要网络）
│  └─ ui-smoke.mjs               无头 Chrome + CDP 的真实 UI 冒烟测试
├─ tools/export-builtins.mjs     把内置来源导出为可分享 JSON + store.json
├─ keystore/nangong.keystore     本地测试签名密钥（口令见文末）
├─ dist/                         生成的 APK
└─ LICENSE                       MIT
```

## 构建

依赖：

- JDK 17（Temurin 或等价物）
- Android SDK：`platforms;android-34`、`build-tools;34.0.0`
- Node.js 18+（仅跑测试 / 导出内置来源时需要）

```powershell
# 环境变量（可按实际路径修改）
$env:JAVA_HOME = 'C:\AndroidBuild\jdk\jdk-17.0.21.1+2'
$env:ANDROID_HOME = 'C:\AndroidSdk'
# 换头像后先重生成图标（可选）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/make-icons.ps1
# 构建（Windows 自带 PowerShell 5.1 即可）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-apk.ps1
# 产物：dist/Nang0ng-manga-v1.0.3.apk
```

构建脚本做了什么：

1. 把 `android/` 同步到 ASCII 暂存目录（默认 `C:\AndroidBuild\ngstage`，可用环境变量 `NG_STAGE_DIR` 覆盖）——Windows 版 aapt2 对含全角括号的路径支持不好。
2. `aapt2 compile` + `aapt2 link` 生成资源 APK（**不加 `-A`**，避免输出反斜杠资产路径）。
3. `javac`（Java 8 源级）→ `d8` 生成 `classes.dex`。
4. `jar` 以正斜杠路径把 `classes.dex` 和 `assets/` 写进 APK。
5. `zipalign` → `apksigner`（v2/v3 签名）。
6. `apksigner verify` + `aapt2 dump badging` 自检。

签名密钥：`keystore/nangong.keystore`，别名 `nangong`，storepass / keypass 均为 `nangong123`。这是公开的本地测试密钥，用于自用和自行升级覆盖安装；如要发布，请换成自己的私钥。

## iOS 版

iOS 16.4+ 的独立工程在 `ios/`：SwiftUI + WKWebView 壳，`WKURLSchemeHandler` 提供 `ngapp://localhost` 的本地资源与同源网络代理，`window.Native` 注入对应的 JS 桥（支持 `saveFileAsync` 分块保存）。签名与安装有三种路径：

- Xcode 打开工程选 Team 后 Run / Archive（自动签名）
- macOS 命令行：`ios/scripts/build-ios.sh --team <TEAM_ID>`（自动签名）或直接运行产出未签名 IPA
- GitHub Actions `iOS Build`：默认产出未签名 IPA；配置 `IOS_P12_BASE64` / `IOS_P12_PASSWORD` / `IOS_PROFILE_BASE64` 后产出已签名 IPA

Windows 上可用 Sideloadly（Apple ID 签名）或 `ios/scripts/resign-ipa.ps1`（zsign + 自己的 p12 / mobileprovision）重签。完整说明见 [ios/README.md](ios/README.md)，模拟器运行截图见 [ios/docs/simulator-home.png](ios/docs/simulator-home.png)。

## 测试

```powershell
node tests/run.mjs       # 19 项单元测试（纯函数、插件运行时、mock 接口、缓存/去重/对冲/正文缓存）
node tests/live.mjs      # 联网冒烟：拷贝漫画 搜索→热门→分类→章节→图集→图片下载；拷贝小说 搜索→热门→分类→卷章→正文
node tests/ui-smoke.mjs  # 无头 Chrome 驱动真实页面：装源、首页、详情、书架、阅读、历史、设置、R18 专区
```

`ui-smoke.mjs` 需要本机有 Chrome（可用 `CHROME_PATH` 环境变量指定）。

## 插件规范（与「漫画码头」兼容，schema 均为 `mangahub.plugin/1`）

插件是一段 JSON，`script` 是一段返回对象的 JS 工厂函数，**不是闭包捕获外部变量**——只能使用注入的 `ctx`。

```json
{
  "schema": "mangahub.plugin/1",
  "id": "my.source",
  "name": "我的来源",
  "version": "1.0.0",
  "author": "you",
  "description": "说明",
  "kind": "manga",
  "nsfw": false,
  "tags": ["模板"],
  "config": { "baseUrl": "https://example.com" },
  "script": "return { async search(keyword, page){...}, async chapters(id, manga){...}, async pages(chapterId, chapter){...} };"
}
```

- `kind`：`manga`（默认）或 `novel`（小说）
- `nsfw: true`：整个来源归类为成人来源；其分类只出现在 R18 专区

### script 里的 ctx

| 方法 | 说明 |
|---|---|
| `await ctx.get(url, opts)` | 取文本（opts: `{headers, timeout, method, body}`） |
| `await ctx.getJSON(url, opts)` | GET 并 JSON.parse |
| `await ctx.getText(url, {encoding: 'gbk', headers})` | 取文本并按指定编码解码（网络层已走 `ctx.getText` 的编码参数） |
| `await ctx.getText(url, {encoding})` | 同上（小说 GBK 正文用） |
| `ctx.pick(obj, 'a.b[0].c')` | 点路径取值，支持通配 `a.b[*].c` |
| `ctx.encode(str)` | `encodeURIComponent` |
| `ctx.proxy(url, headers)` | 生成可在 `<img src>` 里用的同源代理地址 |
| `ctx.config` | 插件 config 对象 |
| `ctx.settings` | 应用设置 |
| `ctx.log(...)` | 控制台日志 |

### 返回结构

```js
// 漫画
search(keyword, page)      -> [{ id, title, author, cover, description, tags }]
hot(page) / latest(page)   -> 同上（可选）
categories()               -> [{ id, name, nsfw? }]（可选）
category(id, page)         -> 同上（可选）
chapters(mangaId, manga)   -> [{ id, title, number, date, extra? }]
pages(chapterId, chapter)  -> [{ url, headers? }] 或字符串数组

// 小说
search / hot / latest / categories / category 同上
chapters(bookId, book)     -> [{ id, title, number, date, extra? }]（extra 会原样传给 content）
content(chapterId, chapter)-> 字符串 或 { text }
```

### 分享码 / 导入导出

- 单插件分享码：`MH1.` + base64url(插件 JSON)
- 多插件分享码：`MH1.` + base64url(`{ schema: 'mangahub.pack/1', plugins: [...] }`)
- 应用内「漫画源」页：文件导入（`.json` / `.mangahub` / `.cplugin`）、粘贴分享码或 JSON、导出单插件、导出全部
- `android/assets/www/plugins/` 里有内置来源导出的 JSON 以及 `store.json`（可直接作为远程源清单示例）

## 内置拷贝漫画来源说明

`copymanga`（漫画）与 `copymanga.novel`（小说）插件解析拷贝漫画 v3 接口，`config.baseUrl` 可填多个域名（逗号分隔）。线路选择策略：记住上次最快的线路优先用；失败或接口返回空数据时并发竞速其余线路，取最快的有效响应。

- 漫画（网页镜像，章节 / 详情 / 图集有数据）：`https://www.manga2024.com,https://api.2024manga.com,https://www.2024manga.com,https://www.manga2026.xyz,https://api.manga2026.xyz`
- 小说（仅 API 域名提供）：`https://api.copy-manga.com,https://api.copymanga.fun,https://api.copy5000.com,https://api.mangacopy.com,https://mapi.copy20.com,https://api.copy202601.com`
- 注意：`api.copymanga.fun`、`api.copy5000.com`、`api.mangacopy.com`、`api.copy-manga.com` 等 API 聚合站的章节接口返回 `code=200` 但 `total=0`（空列表），不能用来取漫画目录；插件已把「空结果」视为线路不可用并自动换线。

接口详情（已在 `tests/live.mjs` 实测）：

| 功能 | 路径 |
|---|---|
| 搜索漫画 | `/api/v3/search/comic?platform=3&q=&limit=&offset=` |
| 漫画详情 | `/api/v3/comic2/{path_word}?platform=3` |
| 漫画章节 | `/api/v3/comic/{path_word}/group/default/chapters?platform=3&limit=100&offset=` |
| 章节图集 | `/api/v3/comic/{path_word}/chapter/{uuid}?platform=3`（失败回退 `chapter2`） |
| 热门榜 | `/api/v3/ranks?platform=3&date_type=day&type=1&limit=&offset=` |
| 最新 | `/api/v3/comics?platform=3&limit=&offset=&ordering=-datetime_updated` |
| 题材分类 | `/api/v3/theme/comic/count?platform=3&limit=100` |
| 小说搜索 | `/api/v3/search/books?platform=3&q=&limit=21&offset=` |
| 小说详情 / 卷 / 卷内容 | `/api/v3/book/{path_word}?platform=3`、`/volumes`、`/volume/{id}` |
| 小说正文 | 卷详情里的 `txt_addr`（`txt_encoding` 可能是 GBK，`TextDecoder` 自动转码，按 `start_lines/end_lines` 切片） |

请求头：`platform: 3`、`version: 3.0.0`、`Accept: application/json`。站点接口或域名随时可能变动，改插件 `config.baseUrl` 或脚本里的路径即可，无需重装 APK。

## 成人内容自动分类

`js/core.js` 里维护了一份成人关键词表（`NSFW_KEYWORDS`）与 `classifyNsfw()`：

- 书籍标题 / 作者 / 简介 / 标签 任一命中 → 标记 `nsfw`
- 分类名命中关键词 → 该分类归入 R18 专区
- 插件自身 `nsfw: true` → 其所有分类归入 R18 专区

R18 专区展示分类名命中的分类（拷贝漫画的题材列表里命中「無修正」等），其余内容可在开启成人内容后用搜索框按关键词查找。默认 `showR18: false`，开关在「设置 → 成人内容」。

## 用户数据文件 `.nguser`

gzip 压缩的 JSON（若浏览器不支持 `CompressionStream` 则为纯 JSON，文件扩展名不变）：

```json
{
  "format": "nangong.user/1",
  "app": "南宫漫画",
  "version": "1.0.0",
  "exportedAt": 0,
  "settings": { "readerMode": "scroll", "brightness": 1, "novelFont": 18, "novelTheme": "dark", "showR18": false, "concurrency": 3, "storeUrl": "" },
  "shelf": [{ "book": {}, "addedAt": 0, "progress": {} }],
  "history": [{ "key": "", "book": {}, "chapterId": "", "chapterTitle": "", "chapterIndex": 0, "pageIndex": 0, "totalPages": 0, "updatedAt": 0 }],
  "marks": [{ "id": "", "key": "", "book": {}, "chapterId": "", "chapterTitle": "", "chapterIndex": 0, "pageIndex": 0, "total": 0, "createdAt": 0 }],
  "plugins": [{ "plugin": {}, "enabled": true }]
}
```

导出：我的 → 用户数据迁移 → 导出 `.nguser`（保存到 `Download/南宫漫画/`）。
导入：同页 → 选择文件导入 → 确认覆盖（书架 / 历史 / 书签 / 设置覆盖，插件合并）。
已下载章节不入档（体积过大），换机后重新下载。

## 权限

- `INTERNET`、`ACCESS_NETWORK_STATE`：访问来源站点
- `WRITE_EXTERNAL_STORAGE`（仅 Android 8–9，maxSdk 28）：导出 CBZ / TXT / 用户数据到公共下载目录；被拒绝时自动回退到 App 专属目录
- `VIBRATE`：预留触感反馈

## 已知限制

- `.nguser` 导入只覆盖本机用户数据，不包含已下载图片/正文缓存（重新下载即可）。
- 内置拷贝漫画 / 小说依赖第三方站点接口，域名或接口结构变化时需在插件的 `config.baseUrl` / 脚本里改。
- 源商店的远程清单需要你自己提供可访问的 JSON（默认只显示内置来源）。
- 签名用的是公开测试密钥；正式分发请换密钥并重新签名。
- 首次从设备本地导入插件选择文件时由系统文件选择器接管（`WebChromeClient.onShowFileChooser`）。

## 开源协议

MIT，见 [LICENSE](LICENSE)。内置来源插件只做接口适配，作品内容与版权归原站及作者所有。
