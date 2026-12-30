## 南宫漫画 iOS v1.1.9（未签名 IPA）

版本对齐 Android 的 v1.1.9（build 22），iOS 工程版本号（MARKETING_VERSION / CURRENT_PROJECT_VERSION）与构建脚本、GitHub Actions 产物名统一更新为 1.1.9 / 22。共用前端 `android/assets/www` 已同步到 `ios/NangongManga/www`。

本版更新：

- **v1.1.9**：
  - 搜索草稿保留：搜索框输入后切换筛选、返回或重绘，不丢未提交的关键词与光标位置
  - 导出文件保存位置提示：下载管理顶部显示默认保存位置（文件 App > 我的 iPhone > 南宫漫画 > Downloads），导出完成提示完整保存路径，停留 4.6 秒
  - 一键打开导出文件夹：下载管理新增「打开文件夹」按钮，点击打开系统「文件」App（应用 Documents 目录在「我的 iPhone > 南宫漫画」下）
  - 用户数据迁移页也显示导出保存位置

> 本版在 v1.1.9 基础上只保留搜索草稿保留修复；v1.2.0 新增的来源与插件已回退。

未签名 IPA 需自行用 Sideloadly / zsign 配合 Apple 证书签名后安装（免费 Apple ID 签名 7 天有效）。
