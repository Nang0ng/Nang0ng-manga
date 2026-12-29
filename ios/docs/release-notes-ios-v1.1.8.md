## 南宫漫画 iOS v1.1.8（未签名 IPA）

版本对齐 Android 的 v1.1.8（build 21），iOS 工程版本号（MARKETING_VERSION / CURRENT_PROJECT_VERSION）与构建脚本、GitHub Actions 产物名统一更新为 1.1.8 / 21。共用前端 `android/assets/www` 已同步到 `ios/NangongManga/www`。

本版更新：

- **v1.1.8**：
  - 漫画 / 小说阅读页新增「目录」按钮：从底部弹出全部章节抽屉（漫画按「话」、小说按「章」），当前章高亮并自动滚到视野中间，点任意一章直接跳转，不用退回详情页
  - 目录打开时 Esc 先关目录，音量键 / 方向键不会误翻页；支持深色 / 浅色配色

未签名 IPA 需自行用 Sideloadly / zsign 配合 Apple 证书签名后安装（免费 Apple ID 签名 7 天有效）。
