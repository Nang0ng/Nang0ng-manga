南宫漫画 iOS 1.0.0 未签名 IPA（iOS 16.4+，iPhone 竖屏）。

**这是未签名包**，安装前需要用你自己的 Apple 签名材料签名：

- 免费 Apple ID：Windows 上用 Sideloadly 拖入本 IPA，填 Apple ID 签名安装（7 天有效），或用 AltStore / SideStore 续签。
- 有 .p12 + .mobileprovision：用 `ios/scripts/resign-ipa.ps1`（zsign）重签，或直接使用仓库的 GitHub Actions 签名流程。
- 有 Mac：打开 `ios/NangongManga.xcodeproj`，在 Signing & Capabilities 选 Team 后 Run / Archive；或运行 `ios/scripts/build-ios.sh --team <TEAM_ID>`。
- GitHub Actions 已支持配置 `IOS_P12_BASE64` / `IOS_P12_PASSWORD` / `IOS_PROFILE_BASE64` 后直接产出已签名 IPA。

细节与签名说明：https://github.com/Nang0ng/Nang0ng-manga/blob/main/ios/README.md

模拟器运行截图：https://github.com/Nang0ng/Nang0ng-manga/blob/main/ios/docs/simulator-home.png

功能与 Android 版一致（同一份 `android/assets/www` 前端）：漫画 / 小说阅读、插件化来源、书架、历史、书签、下载、CBZ / TXT 导出、`.nguser` 用户数据迁移、R18 专区开关等。
