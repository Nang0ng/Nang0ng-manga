# 南宫漫画 iOS

独立的 iOS 工程（SwiftUI + WKWebView），与 Android 版共用同一套静态前端（`android/assets/www`，构建前同步到 `ios/NangongManga/www` 并作为文件夹资源打进 App Bundle）。

- 最低系统：**iOS 16.4**（前端用户数据导出用到 `CompressionStream` / `DecompressionStream`，Safari 16.4 起可用）
- 设备：iPhone，竖屏
- Bundle ID：默认 `com.nangong.manga.ios`（可在 Xcode 或命令行改成自己的）
- 版本：1.1.6（build 18），显示名「南宫漫画」，图标沿用品牌头像

![iOS 模拟器截图](docs/simulator-home.png)

> 上图为 GitHub Actions 在 iOS 模拟器上启动 App 后的截图（首页、远端封面经 `ngapp://localhost/__proxy` 成功加载）。

## 壳的实现（对照 Android）

| 能力 | Android | iOS |
|---|---|---|
| 页面装载 | `WebView` 加载 `https://ngapp.local/index.html`，请求拦截读 assets | `WKWebView` 加载 `ngapp://localhost/index.html`，`WKURLSchemeHandler` 读 Bundle 里的 `www` |
| 静态资源 MIME | `mimeOf()` | `AppSchemeHandler.mimeType()`（ES Module 使用 `application/javascript`） |
| 网络代理 | `/__proxy` 用 `HttpURLConnection` 转发 | `/__proxy` 用 `URLSession` 转发（Cookie、缓存、重定向、自动解压由系统处理） |
| 探活 | `/__ping` | `/__ping` → `{"native":true,"platform":"ios"}` |
| JS 桥 | `addJavascriptInterface("Native")` | 注入 `window.Native`：同步命令走 `window.prompt` 拦截，保存文件走 `WKScriptMessageHandlerWithReply` 分块传输 |
| 保存文件 | MediaStore / 外部目录 | 写入 App 的 `Documents/Downloads/`（Files App → 南宫漫画 可见） |
| 返回键 | 系统返回键 + `window.__onBack` | 页面内返回按钮（iOS 无硬件返回键） |
| 安全区 | CSS `env(safe-area-inset-*)` | 全屏 + `viewport-fit=cover`，CSS 处理刘海与 Home 条 |
| 进程回收 | — | `webViewWebContentProcessDidTerminate` 后自动重新加载 |

`window.Native` 提供的方法与 Android 保持一致，并新增 `origin`：

- `origin`：`ngapp://localhost`，`http.js` 的 `ORIGIN` 由此动态读取（Android 端保持 `https://ngapp.local`）
- `isNative()`、`getInfo()`
- `saveFile(name, base64, mime)`：同步返回 JSON 字符串（prompt 桥）
- `saveFileAsync(name, base64, mime)`：返回 Promise，分块（每块 240000 个 base64 字符）写入，`app.js` 优先使用；没有该方法的平台仍走 `saveFile`
- `toast(msg)`、`openUrl(url)`、`shareText(text)`、`vibrate(ms)`

其它：

- `NSAppTransportSecurity` 允许任意加载（第三方来源可能有 `http://` 接口或图片，对应 Android 的 `usesCleartextTraffic` + mixed content 允许）
- `UIFileSharingEnabled` + `LSSupportsOpeningDocumentsInPlace`：导出的 CBZ / TXT / `.nguser` 可在 Files App 里查看、拷出
- 数据存储使用默认 `WKWebsiteDataStore`：`localStorage`、IndexedDB 离线库、Cookie 都会持久化在 App 沙盒
- 外部链接（`http(s)`、`mailto`、`tel`、`target=_blank`）交给系统浏览器 / 对应 App 打开
- 仅在 Debug 构建打开 Safari Web Inspector（`isInspectable`）

## 目录

```
ios/
├─ NangongManga.xcodeproj/          Xcode 工程（含共享 scheme）
│  └─ project.pbxproj
├─ NangongManga/
│  ├─ NangongMangaApp.swift         @main SwiftUI App
│  ├─ ContentView.swift             根视图（全屏、深色）
│  ├─ WebViewContainer.swift        WKWebView 容器 + 导航 / UI 代理
│  ├─ AppSchemeHandler.swift        ngapp:// 静态资源 + URLSession 代理
│  ├─ NativeBridge.swift            注入 window.Native + 保存文件
│  ├─ Info.plist
│  ├─ Assets.xcassets/              AppIcon 1024、AccentColor、LaunchBackground
│  └─ www/                          共享前端的同步副本（由 android/assets/www 生成）
└─ scripts/
   ├─ build-ios.sh                  macOS 构建脚本（未签名 / 自动签名）
   ├─ sync-www.ps1                  Windows 上同步共享前端
   └─ resign-ipa.ps1                Windows 上用 zsign 重签未签名 IPA
```

## 构建与签名

### 方式 A：Xcode 自动签名（有 Mac 时最直接）

1. 用 Xcode 15+ 打开 `ios/NangongManga.xcodeproj`
2. 选中 Target `NangongManga` → `Signing & Capabilities` → 勾选 `Automatically manage signing`，选择 Team
   - 免费 Apple ID：先在 `Xcode → Settings → Accounts` 添加 Apple ID，Team 选 `个人团队 (Personal Team)`
   - 如 Bundle ID 已被占用 / 不属于该账号，把 `Bundle Identifier` 改成自己的（例如 `com.你的名字.nangong`）
3. 数据线连接 iPhone，顶部选择设备，点 Run
   - 首次安装后 iPhone 需要：`设置 → 通用 → VPN 与设备管理` 信任开发者证书；iOS 16+ 还需打开 `设置 → 隐私与安全性 → 开发者模式`
   - 免费 Apple ID 签名有效期 7 天，到期需重新签名
4. 导出签名 IPA：`Product → Archive` → `Distribute App` → 选择 `Development`、`Ad Hoc` 或 `App Store Connect`

### 方式 B：命令行（macOS）

```bash
cd ios
chmod +x scripts/build-ios.sh
./scripts/build-ios.sh                                   # 未签名 IPA
./scripts/build-ios.sh --team ABCDE12345                 # Xcode 自动签名，默认 development
./scripts/build-ios.sh --team ABCDE12345 --bundle-id com.example.nangong --method development
```

- 产物在 `ios/build/`：`Nang0ng-manga-ios-1.1.6-unsigned.ipa` 或 `Nang0ng-manga-ios-1.1.6-signed.ipa`
- 自动签名要求 Xcode 已登录 Apple ID / 开发者账号，且 `--bundle-id` 对应的 Bundle ID 可被该 Team 使用
- 脚本每次会先把 `android/assets/www` 同步到 `ios/NangongManga/www`

### 方式 C：GitHub Actions（Windows 上也能出包）

仓库 `Actions → iOS Build → Run workflow`。工作流在 `macos-15-intel` 上运行：

- **未配置 Secrets**：自动构建并上传未签名 IPA（artifact 名 `NangongManga-iOS-unsigned`），可直接配合 Sideloadly / zsign 等签名工具使用
- **配置了 Secrets**：自动导入证书与描述文件并产出已签名 IPA（artifact 名 `NangongManga-iOS-signed`）

签名相关 Secrets（Settings → Secrets and variables → Actions）：

| Secret | 内容 |
|---|---|
| `IOS_P12_BASE64` | 签名证书 `.p12`（含私钥）的 Base64 |
| `IOS_P12_PASSWORD` | `.p12` 的导出密码 |
| `IOS_PROFILE_BASE64` | `.mobileprovision` 描述文件的 Base64 |

- 工作流每次还会在 iOS 模拟器上编译、安装、启动 App，15 秒后截图并上传 `simulator-home-screenshot` 产物，作为壳与同源代理的冒烟检查
- 工作流会从描述文件里读取 UUID、Team ID 和 `application-identifier`；Bundle ID 取 `application-identifier` 去掉 Team 前缀后的部分，通配符描述文件则回退到默认 `com.nangong.manga.ios`
- 手动触发时的 `export_method` 可选 `development` / `ad-hoc` / `app-store-connect`，需与描述文件类型匹配
- `.p12` 需为 Apple Development 或 Apple Distribution 证书（含私钥）；描述文件的设备列表里要包含目标 iPhone（development / ad-hoc 时）

在 Windows 上生成 Base64：

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes('cert.p12')) | Set-Clipboard
[Convert]::ToBase64String([IO.File]::ReadAllBytes('dev.mobileprovision')) | Set-Clipboard
```

### 方式 D：Windows 本地重签（有 p12 + 描述文件时）

1. 先用方式 C 下载未签名 IPA
2. 安装 [zsign](https://github.com/zhlynn/zsign)（把 `zsign.exe` 加入 PATH，或用 `-Zsign` 指定路径）
3. 执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ios/scripts/resign-ipa.ps1 `
  -Ipa .\Nang0ng-manga-ios-v1.1.6-unsigned.ipa `
  -P12 .\cert.p12 -P12Password '你的密码' `
  -MobileProvision .\dev.mobileprovision
```

没有自己的 `.p12` 时，可以用 Sideloadly 配合 Apple ID 在 Windows 上完成签名并安装到 iPhone（免费 Apple ID 为 7 天签名），或用 AltStore / SideStore 续签。

## 修改前端后同步

前端源码在 `android/assets/www`（两端共用）。改完后同步到 iOS 工程：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ios/scripts/sync-www.ps1
```

macOS 下 `scripts/build-ios.sh` 会自动同步；GitHub Actions 工作流也会在构建前同步。

## 已知限制

- 最低 iOS 16.4；更低系统未适配（`TextDecoder` 的 GBK 支持、压缩流等前端依赖按 16.4 基线）
- 自定义 scheme 的 `ngapp://localhost` 是 App 内部方案，不是可注册的外部 URL Scheme
- 内置来源与 Android 同为插件化，网站改版时改插件即可，无需重新发版
- 上架 App Store 需要自己的开发者账号并遵守 Apple 的内容审核规则（本工程默认按自签名 / 自用分发配置）
