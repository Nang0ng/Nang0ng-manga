#!/bin/bash
# 南宫漫画 iOS —— 在 macOS 上构建 IPA
#
# 用法：
#   ./scripts/build-ios.sh                                   # 未签名 IPA（可用 Sideloadly / zsign 重签）
#   ./scripts/build-ios.sh --team ABCDE12345                 # Xcode 自动签名（需 Xcode 已登录 Apple ID）
#   ./scripts/build-ios.sh --team ABCDE12345 --method ad-hoc # 指定导出方式
#   ./scripts/build-ios.sh --team ABCDE12345 --bundle-id com.example.nangong
#
# 依赖：Xcode 15+，命令行工具。自动签名需要 Xcode → Settings → Accounts 里已登录开发者 / Apple ID。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
IOS_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_DIR="$(cd "$IOS_DIR/.." && pwd)"
PROJECT="$IOS_DIR/NangongManga.xcodeproj"
SCHEME="NangongManga"

VERSION="1.1.4"
BUILD_DIR="$IOS_DIR/build"
TEAM_ID=""
BUNDLE_ID="com.nangong.manga.ios"
METHOD="development"
SIGNED=0

usage() {
  sed -n '2,12p' "$0"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --team)
      TEAM_ID="$2"; SIGNED=1; shift 2 ;;
    --bundle-id)
      BUNDLE_ID="$2"; shift 2 ;;
    --method)
      METHOD="$2"; shift 2 ;;
    --version)
      VERSION="$2"; shift 2 ;;
    --unsigned)
      SIGNED=0; shift ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "未知参数: $1" >&2
      usage >&2
      exit 2 ;;
  esac
done

# 同步共享 Web 资源（以 android/assets/www 为源）
if [ -d "$REPO_DIR/android/assets/www" ]; then
  rsync -a --delete "$REPO_DIR/android/assets/www/" "$IOS_DIR/NangongManga/www/"
fi

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"

if [ "$SIGNED" -eq 0 ] || [ -z "$TEAM_ID" ]; then
  echo "== 构建未签名 IPA =="
  xcodebuild \
    -project "$PROJECT" \
    -scheme "$SCHEME" \
    -configuration Release \
    -sdk iphoneos \
    -derivedDataPath "$BUILD_DIR/DerivedData" \
    CODE_SIGNING_ALLOWED=NO \
    CODE_SIGNING_REQUIRED=NO \
    CODE_SIGN_IDENTITY="" \
    build

  mkdir -p "$BUILD_DIR/ipa/Payload"
  cp -R "$BUILD_DIR/DerivedData/Build/Products/Release-iphoneos/NangongManga.app" "$BUILD_DIR/ipa/Payload/"
  (cd "$BUILD_DIR/ipa" && zip -qry "$BUILD_DIR/Nang0ng-manga-ios-${VERSION}-unsigned.ipa" Payload)
  echo "产物: $BUILD_DIR/Nang0ng-manga-ios-${VERSION}-unsigned.ipa"
  exit 0
fi

echo "== 构建已签名 IPA（Team $TEAM_ID，方式 $METHOD）=="
xcodebuild \
  -project "$PROJECT" \
  -scheme "$SCHEME" \
  -configuration Release \
  -destination "generic/platform=iOS" \
  -archivePath "$BUILD_DIR/NangongManga.xcarchive" \
  -allowProvisioningUpdates \
  DEVELOPMENT_TEAM="$TEAM_ID" \
  PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID" \
  MARKETING_VERSION="$VERSION" \
  archive

python3 - "$BUILD_DIR/ExportOptions.plist" "$TEAM_ID" "$METHOD" <<'PY'
import plistlib
import sys

path, team, method = sys.argv[1:4]
with open(path, "wb") as f:
    plistlib.dump({
        "method": method,
        "teamID": team,
        "signingStyle": "automatic",
        "compileBitcode": False,
        "stripSwiftSymbols": True,
    }, f)
PY

xcodebuild -exportArchive \
  -archivePath "$BUILD_DIR/NangongManga.xcarchive" \
  -exportPath "$BUILD_DIR/export" \
  -exportOptionsPlist "$BUILD_DIR/ExportOptions.plist" \
  -allowProvisioningUpdates

IPA="$(ls "$BUILD_DIR"/export/*.ipa | head -n 1)"
cp "$IPA" "$BUILD_DIR/Nang0ng-manga-ios-${VERSION}-signed.ipa"
echo "产物: $BUILD_DIR/Nang0ng-manga-ios-${VERSION}-signed.ipa"
