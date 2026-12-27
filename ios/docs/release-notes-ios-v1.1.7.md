## 南宫漫画 iOS v1.1.7（未签名 IPA）

版本对齐 Android 的 v1.1.7（build 20），iOS 工程版本号（MARKETING_VERSION / CURRENT_PROJECT_VERSION）与构建脚本、GitHub Actions 产物名统一更新为 1.1.7 / 20。共用前端 `android/assets/www` 已同步到 `ios/NangongManga/www`。

本版更新：

- **v1.1.7**：
  - 小说详情页「下载整本txt」：一键按目录顺序排队下载全书，完成后原样导出单个「书名.txt」（不加书名 / 作者 / 来源 / 章节数头部、不加额外标题与分隔符、不改原文空白，整本始终一个文件）
  - 整本导出支持 `bookText` 整本原文接口：拷贝漫画小说源按卷原样拼接原始 TXT，跳过 `start_lines=end_lines=0` 的插图条目，整卷正文不重复，目录未覆盖的原书内容也保留
  - iOS 原生桥补齐 `saveStart / saveChunk / saveFinish / saveAbort` 分块会话保存（32KB 原始字节一块），与 Android 共用同一套整本 TXT 流式导出
  - 下载管理里可对已下载小说点「导出整本 TXT」随时重新导出
  - 章节列表、下载任务与导出统一按目录顺序（1 2 3…）排列，乱序下载后仍按目录序合并
  - 保存失败时错误提示带上出错阶段（打开保存会话 / 写入第 N 块 / 结束保存）
  - 下载列表轻量记录（不驻留正文，仅带字节数），按 key 统计已存在章节时不读取正文

未签名 IPA 需自行用 Sideloadly / zsign 配合 Apple 证书签名后安装（免费 Apple ID 签名 7 天有效）。
