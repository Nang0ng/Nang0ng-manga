## 南宫漫画 iOS v1.1.7（未签名 IPA）

版本对齐 Android 的 v1.1.7（build 19），iOS 工程版本号（MARKETING_VERSION / CURRENT_PROJECT_VERSION）与构建脚本、GitHub Actions 产物名统一更新为 1.1.7 / 19。共用前端 `android/assets/www` 已同步到 `ios/NangongManga/www`。

本版更新：

- **v1.1.7**：
  - 小说详情页「下载整本txt」：一键按目录顺序排队下载全书，完成后合并导出单个 TXT（含书名 / 作者 / 来源与章节标题）
  - 下载管理里可对已下载小说点「导出整本 TXT」随时重新合并
  - 章节列表、下载任务与导出统一按目录顺序（1 2 3…）排列，乱序下载后仍按目录序合并
  - 保存失败时错误提示带上出错阶段（打开保存会话 / 写入第 N 块 / 结束保存）
  - 下载列表轻量记录（不驻留正文，仅带字节数），按 key 统计已存在章节时不读取正文

> 注：Android 端的原生分块保存（saveStart / saveChunk / saveFinish）为 Android 原生桥专属，iOS 端沿用原有 Web 保存流程。

未签名 IPA 需自行用 Sideloadly / zsign 配合 Apple 证书签名后安装（免费 Apple ID 签名 7 天有效）。
