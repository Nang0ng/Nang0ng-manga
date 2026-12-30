# 南宫漫画（Nangong Manga）

安卓 8.0+（API 26+）与 iOS 16.4+ 可用的漫画 / 小说阅读器，**本地优先 + 插件化来源 + MIT 开源**。
一个 WebView 壳（Android 纯 SDK / iOS SwiftUI + WKWebView，均无第三方库）套一个无构建步骤的静态 Web App，所有业务逻辑在 `android/assets/www/js`。

- 仓库：<https://github.com/Nang0ng/Nang0ng-manga>（MIT 开源，欢迎 Issue / PR）
- 安装包：[南宫漫画-v1.2.0.apk](https://github.com/Nang0ng/Nang0ng-manga/releases/download/v1.2.0/Nang0ng-manga-v1.2.0.apk)（Release 附件，中文显示名；实际文件名 `Nang0ng-manga-v1.2.0.apk`，仓库内亦存于 `dist/Nang0ng-manga-v1.2.0.apk`）
- 版本历史：
  - **v1.2.0**：内置来源扩充 —— 新增 哔哩哔哩番剧（`anime.bilibili`，官方接口，国内直连）、腾讯动漫（`qqmanga`，ac.qq.com）、塔读小说（`novel.tadu`，tadu.com）、极速漫画（`jisu`，m.1kkk.com）、新新漫画（`xmanhua`，xmanhua.com）、漫画盘（`manhuapan`，manhuapan.com）；R18 专区新增 漫蛙漫画（`manwa`）与禁漫天堂小说（`novel.jm18`）；修复搜索框输入后点别处或返回内容丢失的问题 —— 重绘时保留搜索草稿、焦点与光标选区，仅「清除搜索」才清空；同步 iOS 共享前端
  - **v1.1.9**：下载管理新增导出文件保存位置提示与「打开文件夹」按钮 —— Android 直接跳到系统文件管理里的 `Download/南宫漫画`，iOS 打开系统「文件」App；导出完成后提示完整保存路径（我的手机 > Download > 南宫漫画 > 文件名），用户数据迁移页也显示保存位置；同步 iOS 共享前端
  - **v1.1.8**：漫画 / 小说阅读器新增「目录」按钮与全部章节抽屉（当前章高亮并自动滚到视野中间，点一章直接跳转）
  - **v1.1.7**：小说详情页整本下载按钮改名为「下载整本txt」，整本导出始终写入同一个「书名.txt」——不再按 3MB / 250 章自动分卷；Android / iOS 统一走原生分块流式保存（32KB 原始字节一块，Android 走 saveStart / saveChunk / saveFinish 会话，iOS 桥补齐 saveStart / saveChunk / saveFinish / saveAbort），修复大 TXT 整本导出与单章保存时报 `Java exception was raised during method invocation` 的问题，保存失败时错误提示带上出错阶段（打开保存会话 / 写入第 N 块 / 结束保存），浏览器端改用 Blob 分片缓冲后一次性下载单个 TXT；整本 TXT 改为原样导出 —— 不再添加书名 / 作者 / 来源 / 章节数头部与额外标题、分隔符，不改写原文空白；拷贝漫画小说源新增 `bookText` 整本原文接口，按卷原样拼接原始 TXT（跳过 `start_lines=end_lines=0` 的插图条目，整卷正文不再重复，目录未覆盖的原书内容也完整保留）；同步 iOS 共享前端
  - **v1.1.6**：书架分类与整理 —— 书架顶部按「全部 / 漫画 / 动漫 / 小说」分开放并显示数量；书籍可置顶（取消置顶）；新建、重命名、删除自定义分组，并把书移动到分组 / 移出分组，分组可筛选并随 `.nguser` 档案导出导入；动漫离线下载 —— 详情页剧集可勾选 / 全选下载，HLS 流自动选择最高清晰度并抓取密钥、初始化分片与媒体分片（支持 AES-128 加密流），直链 MP4 直接保存，下载完成后在 App 内离线播放（hls.js + IndexedDB），可合并导出 `.ts` / `.mp4`，线路失败自动切换下一条；下载管理优化 —— 任务可取消 / 重试 / 打开 / 删除失败记录、清除失败记录，已完成任务可直接点开离线内容，任务完成后自动刷新离线列表；下载时显示预计所需空间与已下载大小（HLS 分片动态估算、直链 HEAD 探测、漫画按页估算），下载管理显示离线文件占用和剩余可用空间；同步 iOS 共享前端
  - **v1.1.5**：小说阅读器新增「左右单页」模式 —— 点击屏幕左右两侧翻页，支持左右横滑、方向键、滚轮、音量键与底栏翻页按钮，自动分页并显示页码（设置里可选默认阅读模式，阅读器工具栏也能随时切换）；成人内容过滤加强 —— 补齐「榨乳 / 扶她 / 口交 / 深喉 / 淫」等关键词，拷贝漫画搜索接口不带标签时的标题也能拦截；同步 iOS 共享前端
  - **v1.1.4**：内置来源扩充 —— 漫画新增 漫画狗、风之动漫，小说新增 爱看中文、笔趣阁 (9bqg)、新笔趣阁，动漫新增 天涯 / 如意 / 速播 / 虎牙 / 金鹰 5 个 MacCMS V10 源（全部实测通过，id 不重复）；搜索页新增来源选择（全部来源 / 单个来源），首页搜索与专区搜索共用同一份搜索历史并在两处展示；新增音量键控制 —— 阅读漫画 / 小说时用音量加、减键上下滚动或左右翻页（动漫播放不接管），设置里可总开关、方向模式（跟随阅读模式 / 上下滚动 / 左右翻页）以及漫画 / 小说分别启用；同步 iOS 前端与内置来源 JSON
  - **v1.1.3**：新增「透明玻璃」外观主题 —— 半透明毛玻璃面板 + 背景模糊，可自定义背景图片（自动压缩到最长边 1600px / 约 900KB 内，留空用默认极光渐变，刷新与重启后自动恢复）；黑白单色强调色在玻璃模式下自动取亮色文字；同步 iOS 前端，新增玻璃主题 UI 回归断言
  - **v1.1.2**：修复阅读器底部操作栏（上一话 / 下一话）浮在屏幕中间的问题 —— 底栏改为固定贴底（`.reader-hud` 顶对齐 + `.r-bottom` `margin-top: auto`），同步 iOS 前端，新增「底栏贴底」UI 回归断言
  - **v1.1.1**：播放器优化 —— 自定义控制条（进度拖动、缓冲显示、时间、±10 秒、播放 / 暂停、倍速 0.5x~2x、画中画按钮）、手势（左右滑快进快退、左半屏上下滑调亮度、右半屏上下滑调音量、双击左右快退 / 快进 10 秒、长按 2x 快进、单击显示 / 隐藏控制条）、每集续播位置记忆、自动连播与倍速设置、切换清晰度 / 线路保留进度、HLS 网络 / 解码错误自动重试、播放时屏幕常亮；定制化 —— 设置里可更换软件图片（首页标题、我的头像、应用图标同步更换，支持相册图片自动压缩），可自定义软件名称；首页顶栏实时显示当前日期与时间（每秒刷新）；成人内容过滤加强 —— 扩充中英文 / 日文成人关键词与分类名识别（寫真集、無修正、港片三级、两性课堂、节操等），成人分类下的条目整体按成人内容过滤，成人来源即使旧插件记录丢了 nsfw 标记也强制按成人来源处理，总开关关闭时成人关键词搜索直接拦截，并可在「漫画源与插件」里把任意来源单独标记为含成人内容（仅总开关开启时显示）；内置动漫源脚本升级到 1.0.2
  - **v1.1.0**：成人内容总开关 —— 关闭时首页 / 搜索 / 专区 / 书架 / 历史 / 书签 / 下载 / 详情全部不显示成人内容，旧缓存条目自动过滤，切换开关后残留结果清空；成人内容自动分类（条目标记、来源标记或标题 / 作者 / 简介 / 标签关键词任一命中即判定）；专区支持搜索 —— 分类页只搜当前来源并带入当前分类，分区页搜当前分区的来源
  - **v1.0.9**：搜索支持按类型筛选 —— 搜索页新增「全部 / 漫画 / 动漫 / 小说」切换，切到某一类只搜该类型已启用的来源；搜索中切换类型自动用当前关键词重搜（旧请求结果自动作废）；输入框提示与来源数量随类型变化
  - **v1.0.8**：里番动漫源从 2 个增加到 9 个 —— 新增 爱奇艺资源（里番动漫）、玉兔资源（卡通动漫）、星夜资源（动漫激情）、红楼资源（成人动漫）、杏吧资源（成人动漫）、搜AV资源（动漫-里番中字）、嘿嘿资源（成人动漫）七个 R18 动漫专源，均实测可播 m3u8 分片；搜索接口关闭的资源站（如红楼）自动按无结果处理；普通动漫源保持 15 个
  - **v1.0.7**：修复 Android 番剧播放「错误码 4」—— WebView 谎报原生 HLS 支持导致直连上游失败，现强制走 hls.js + 同源流式代理；播放器错误提示细化到错误码含义与 HTTP 状态
  - **v1.0.6**：小说新增 3 个内置源（笔趣阁365 / 笔趣阁52 / 全本小说网）；动漫新增 2 个 R18 里番动漫专源（魔都资源 / iKun资源，只收「里番动漫」分类，分离线可播 m3u8）
  - **v1.0.5**：桌面名称改为中文「南宫漫画」；首页新增来源选择条（全部来源 / 单个来源）；修复未开启成人内容时普通分区仍出现成人分类、旧缓存条目漏出成人内容的问题
  - **v1.0.4**：新增外观主题 —— 黑（深色）/ 白（浅色）/ 跟随系统一键切换，主题色默认黑白单色、支持预设与自定义颜色；小说底色可跟随外观；修复专区返回：分类页左上角返回改为回专区分类列表（不再跳首页），重新进入专区不停留在上一次打开的分类
  - **v1.0.3**：新增内置源 Mangabz、漫画人、绅士漫画 (wnacg)、Nhentai、E-Hentai；所有封面左下角标注来源名
  - **v1.0.2**：新增内置源 禁漫天堂 (JM)、漫画柜、看漫画、再漫画、动漫屋；JM 图片阅读/下载自动分片还原
  - **v1.0.1**：修复目录加载不出来 / 加载慢 —— 多线路并发竞速 + 自动切换、空章节不再当成功、章节分页并行；线路对冲换线（粘性线路 0.8 秒没回就并发其它线路）；请求合并与内存缓存；小说整卷正文缓存；阅读器自动预取下一话/下一章（漫画预取图集并预热前两页）
  - **v1.0.0**：初始版本
- 新增内置源（开箱即用、自动启用，无需逐个添加）：禁漫天堂 (JM)、漫画柜、看漫画、再漫画、动漫屋、Mangabz、漫画人、绅士漫画 (wnacg)、Nhentai、E-Hentai；JM 图片在阅读 / 下载时自动分片还原；所有漫画封面左下角都会标注来源名
- 2026-12 新增内置源：哔哩哔哩番剧（`anime.bilibili`，官方接口，国内直连）、腾讯动漫（`qqmanga`，ac.qq.com，国内直连）、塔读小说（`novel.tadu`，tadu.com，国内直连）、极速漫画（`jisu`，m.1kkk.com）、新新漫画（`xmanhua`，xmanhua.com）、漫画盘（`manhuapan`，manhuapan.com）；R18 专区新增漫蛙漫画（`manwa`）与禁漫天堂小说（`novel.jm18`）
- iOS 工程：[ios/](ios/README.md)（自带 Xcode 自动签名配置、macOS 构建脚本、GitHub Actions 未签名 / 已签名 IPA 工作流）
- iOS 未签名 IPA：[dist/Nang0ng-manga-ios-v1.1.9-unsigned.ipa](dist/Nang0ng-manga-ios-v1.1.9-unsigned.ipa)（需用 Sideloadly / zsign 配合 Apple 证书签名后安装；CI 每次构建也会同步产出；Release：<https://github.com/Nang0ng/Nang0ng-manga/releases/tag/ios-v1.1.9>）
- 开源协议：[MIT](LICENSE)
- 桌面名称 / 图标：`南宫漫画`（预览版显示「南宫漫画·预览」），头像取自 `branding/avatar-source.jpg`（自适应图标 + 各密度 mipmap）
- 兼容性：最低 Android 8.0，targetSdk 34，界面按荣耀 / 华为等国产系统常规 WebView 实现适配，无 Google 服务依赖
- iOS：最低 iOS 16.4，iPhone 竖屏；与 Android 共用 `android/assets/www` 前端，见 [ios/README.md](ios/README.md)

## 功能

| 模块 | 说明 |
|---|---|
| 首页 | 漫画 / 动漫 / 小说 三个分区，各分区可在「全部来源 / 单个来源」间切换，并可切换热门 / 最新更新；封面左下角标注来源名，点封面进详情；成人源与成人条目不会进入首页 |
| 专区 | 漫画 / 小说 / 动漫分区，各大类下按题材分类（分类来自来源插件）；分类页返回回到专区分类列表 |
| 动漫 | 内置 20 个公开 MacCMS V10 番剧采集源（非凡 / 量子 / 无尽 / 暴风 / 极速 / 电影天堂 / 光速 / 樱花 / 红牛 / 闪电 / 豪华 / 索尼 / 百度 / 360 / 魔都 / 天涯 / 如意 / 速播 / 虎牙 / 金鹰），另有 9 个 R18 里番动漫专源（魔都资源 / iKun资源 / 爱奇艺资源 / 玉兔资源 / 星夜资源 / 红楼资源 / 杏吧资源 / 搜AV资源 / 嘿嘿资源，开启成人内容后进入 R18 专区），按站点分类聚合；详情页看剧集，点一集即播（Android 用 hls.js + MSE，iOS 用原生 HLS）；播放器支持选集、换线路、切清晰度、横屏全屏（Android 端锁定横屏并隐藏系统栏）；剧集可勾选下载离线观看（HLS 最高清晰度 + AES-128，直链 MP4 直接保存）；「动漫源测速」测每个源的接口延迟、首片下载速度（流畅度）与可用性，也支持手动添加采集站 |
| 外观 | 黑（深色）/ 白（浅色）/ 透明玻璃 / 跟随系统一键切换；透明玻璃主题使用半透明毛玻璃面板与背景模糊，可自定义背景图片（自动压缩到 1600px 以内，留空为默认极光渐变）；主题色可选黑白（单色，默认）、原版、海蓝、森绿、落日，或自定义 `#RRGGBB` |
| R18 专区 | **默认关闭**，需到「我的 → 设置 → 成人内容 → 显示 R18 专区」打开并确认已满 18 岁；之后专区出现 R18 标签，漫画与小说各自分区、各自分类；R18 内容不会出现在首页与普通分区 |
| 搜索 | 可按「全部 / 漫画 / 动漫 / 小说」筛选搜索范围：全部为合并搜索所有已启用来源，切到某一类只搜该类来源；未开成人内容时自动过滤成人条目；自动保存搜索历史（最多 20 条，最近优先去重），支持点词重搜、单条删除与一键清空 |
| 目录预览 | 详情页展示封面、作者、来源、标签、简介，目录可滚动，支持多选章节下载 |
| 阅读器 | 漫画默认**上下滚屏**，可切**单页横滑**；亮度调节；小说支持**上下滚动 / 左右单页**（点击屏幕两侧、左右横滑、方向键、滚轮、音量键与底栏按钮翻页，字号 / 深色浅色底 / 跟随外观）；漫画 / 小说阅读页右上角的「目录」按钮可随时打开全部章节抽屉，当前章高亮并自动滚到视野中间，点一章直接跳转，不用返回详情页 |
| 下载 | 队列下载（漫画存图片、小说存正文、动漫存离线视频）到 App 内离线库；任务支持取消 / 重试 / 打开 / 清除记录 / 删除失败记录 / 一键清除失败记录；下载中显示预计所需空间与已下载大小，完成后显示占用空间，下载管理显示离线文件总占用与剩余可用空间；支持导出 CBZ（漫画）/ TXT（小说）/ TS 或 MP4（动漫）到手机下载目录；小说详情页可一键「下载整本txt」——自动排队下完所有章节，完成后按目录顺序把原书文本原样导出为单个 TXT（不额外加书名 / 作者头部与分隔符、不删原书标题；拷贝漫画小说源直接按卷拼接原始 TXT，跳过无正文行范围的插图条目），下载管理里可对已下载小说点「导出整本 TXT」随时重新导出 |
| 书架 | 收藏 + 阅读进度，一键继续阅读；按「全部 / 漫画 / 动漫 / 小说」分类筛选并显示数量；书籍可置顶 / 取消置顶；自定义分组：新建、重命名、删除分组，把书移动到分组或移出分组，按分组筛选 |
| 历史 | 最近 200 条阅读记录（按书去重），可单条删除 / 清空 |
| 书签 | 阅读时点右上角「书签」标记当前页（小说为当前进度），可在书架页的书签栏跳转 / 删除 |
| 来源插件 | 内置拷贝漫画、拷贝漫画·小说、漫画狗、风之动漫、笔趣阁365 / 笔趣阁52 / 全本小说网 / 爱看中文 / 笔趣阁 (9bqg) / 新笔趣阁（小说）、禁漫天堂 (JM)、漫画柜、看漫画、再漫画、动漫屋、Mangabz、漫画人、绅士漫画 (wnacg)、Nhentai、E-Hentai、离线示例、漫画 / 小说通用模板；支持启停、编辑、分享码 (MH1.)、JSON 文件导入、粘贴 JSON 导入、导出、删除、恢复内置 |
| 源商店 | 内置来源列表一键安装；可在设置填远程清单地址（JSON 数组或 `{ "plugins": [...] }`） |
| 用户数据迁移 | 书架（含置顶 / 自定义分组）/ 历史 / 书签 / 设置 / 插件打包为 gzip 压缩的 `.nguser` 文件保存到手机，换机导入即可恢复（本地用户档案，无需联网账号） |
| 设置 | 外观（黑 / 白 / 透明玻璃 / 跟随系统、玻璃背景图片、主题色与自定义）、成人内容开关、阅读模式、亮度、小说字号 / 底色、并发下载数、远程源清单地址、存储用量与清理已下载章节 |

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
│  ├─ animedl.mjs                动漫离线下载单测（HLS 解析 / AES-128 / 合并导出）
│  ├─ animedl-browser.mjs        离线 HLS 在浏览器里的播放链路测试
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
# 产物：dist/南宫漫画-v1.1.9.apk
# 共存预览版（不同包名，可与正式版同时安装）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-apk.ps1 -Variant preview
# 产物：dist/南宫漫画-v1.1.9-preview.apk
```

共存预览版说明：`-Variant preview` 产出包名 `com.nangong.manga.preview`、应用名「南宫漫画·预览」、版本名 `1.1.9-preview` 的 APK，暂存目录用 `C:\AndroidBuild\ngstage-preview`。包名不同，Android 视为两个应用：不会覆盖正式版，WebView 的 localStorage / IndexedDB / 缓存也各自独立（首次打开是全新书库，需要自己导入源或备份）。仅写入公共下载目录 `Download/南宫漫画` 的导出文件是两边共享的。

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
node tests/run.mjs       # 单元测试（纯函数、插件运行时、mock 接口、缓存/去重/对冲/正文缓存）
node tests/live.mjs      # 联网冒烟：拷贝漫画 搜索→热门→分类→章节→图集→图片下载；拷贝小说 搜索→热门→分类→卷章→正文
node tests/live-novel.mjs # 联网冒烟：新增小说源（笔趣阁365 / 笔趣阁52 / 全本）与里番动漫专源 搜索→目录→正文 / 播放地址
node tests/ui-smoke.mjs  # 无头 Chrome 驱动真实页面：装源、首页、详情、书架、阅读、历史、设置、R18 专区
node tests/novel-book-txt.mjs # 无头 Chrome：小说整本下载并合并成一个 TXT（顺序、乱序下载后重排、下载管理整本导出、超 3MB / 超 250 章仍单文件）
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
bookText(bookId)           -> 整本原文字符串（可选；实现了就整本 TXT 直接用它原样导出，不再逐章拼装）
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
- 动漫 / 剧集目前只有在线播放，未做离线下载；可切换的清晰度取决于该采集站主播放列表给出的变体（手动选）；只认 m3u8 / mp4 直链线路，需要网页解析的分享页线路会被跳过。
- 「动漫源测速」是对每个源的一次抽样（接口延迟 + 首片下载速度），不代表每部剧集、每条线路都稳定；采集站域名常换，失效时在源编辑里改 `config.baseUrl` 或在「动漫源测速 → 添加采集站」里换一个域名。
- Android 端 HLS 走 WebView 的 MSE + hls.js，视频流通过 `ngapp.local/__stream` 流式转发（透传 Range）；旧版系统 WebView 若 Mse 不可用会回退直连。

## 开源协议

MIT，见 [LICENSE](LICENSE)。内置来源插件只做接口适配，作品内容与版权归原站及作者所有。
