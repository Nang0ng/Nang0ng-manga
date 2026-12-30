## 南宫漫画 iOS v1.2.0（未签名 IPA）

版本对齐 Android 的 v1.2.0（build 23），iOS 工程版本号（MARKETING_VERSION / CURRENT_PROJECT_VERSION）与构建脚本、GitHub Actions 产物名统一更新为 1.2.0 / 23。共用前端 `android/assets/www` 已同步到 `ios/NangongManga/www`。

本版更新：

- **v1.2.0**：
  - 内置来源扩充：
    - 漫画：极速漫画（`jisu`，m.1kkk.com 移动站）、新新漫画（`xmanhua`，xmanhua.com）、漫画盘（`manhuapan`，manhuapan.com）、腾讯动漫（`qqmanga`，ac.qq.com，国内直连）
    - 动漫：哔哩哔哩番剧（`anime.bilibili`，官方接口，国内直连）
    - 小说：塔读小说（`novel.tadu`，tadu.com，国内直连）
    - R18 专区：漫蛙漫画（`manwa`）、禁漫天堂 · 小说（`novel.jm18`）
  - 搜索草稿保留：搜索框输入后切换筛选、点别处或返回再进入，未提交的关键词不再丢失 —— 重绘时保留草稿、焦点与光标选区，仅「清除搜索」才清空；专区搜索同样保留草稿

未签名 IPA 需自行用 Sideloadly / zsign 配合 Apple 证书签名后安装（免费 Apple ID 签名 7 天有效）。
