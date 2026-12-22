# 南宫漫画 / APK 构建脚本（不依赖 Gradle，直接用 Android SDK 命令行工具）
# 用法：powershell -ExecutionPolicy Bypass -File scripts\build-apk.ps1
# 说明：aapt2 在 Windows 下对含全角括号等非 ASCII 的路径支持不好，
#       因此先把 android/ 同步到 ASCII 暂存目录（默认 C:\AndroidBuild\ngstage）再构建。
$ErrorActionPreference = 'Stop'

$proj = Split-Path -Parent $PSScriptRoot
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { 'C:\AndroidSdk' }
$jdk = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { 'C:\AndroidBuild\jdk\jdk-17.0.21.1+2' }
$env:JAVA_HOME = $jdk
$env:ANDROID_HOME = $sdk

$aj = Join-Path $sdk 'platforms\android-34\android.jar'
$bt = Join-Path $sdk 'build-tools\34.0.0'
$aapt2 = Join-Path $bt 'aapt2.exe'
$d8 = Join-Path $bt 'd8.bat'
$zipalign = Join-Path $bt 'zipalign.exe'
$apksigner = Join-Path $bt 'apksigner.bat'
$javac = Join-Path $jdk 'bin\javac.exe'
$jar = Join-Path $jdk 'bin\jar.exe'
$keytool = Join-Path $jdk 'bin\keytool.exe'

foreach ($p in @($aj, $aapt2, $d8, $zipalign, $apksigner, $javac, $jar, $keytool)) {
    if (-not (Test-Path $p)) { throw "缺少构建工具：$p" }
}

$androidSrc = Join-Path $proj 'android'
$stage = if ($env:NG_STAGE_DIR) { $env:NG_STAGE_DIR } else { 'C:\AndroidBuild\ngstage' }
$dist = Join-Path $proj 'dist'
$keystoreDir = Join-Path $proj 'keystore'
$keystore = Join-Path $keystoreDir 'nangong.keystore'
$ksPass = 'nangong123'
$ksAlias = 'nangong'
$versionName = '1.0.0'
$versionCode = 1

Write-Host "=== staging -> $stage ==="
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Copy-Item (Join-Path $androidSrc '*') $stage -Recurse -Force

$build = Join-Path $stage 'build'
New-Item -ItemType Directory -Force -Path $build, (Join-Path $build 'gen'), (Join-Path $build 'classes'), (Join-Path $build 'dex'), (Join-Path $build 'keystore') | Out-Null
New-Item -ItemType Directory -Force -Path $dist, $keystoreDir | Out-Null

# 密钥库：项目里的（ASCII 暂存副本）参与签名
$stageKs = Join-Path $build 'keystore\nangong.keystore'
if (Test-Path $keystore) { Copy-Item $keystore $stageKs -Force }

$res = Join-Path $stage 'res'
$assets = Join-Path $stage 'assets'
$manifest = Join-Path $stage 'AndroidManifest.xml'
$javaSrc = Join-Path $stage 'java'
$resZip = Join-Path $build 'res.zip'
$baseApk = Join-Path $build 'base.apk'

Write-Host '[1/7] aapt2 compile ...'
& $aapt2 compile --dir $res -o $resZip
if ($LASTEXITCODE -ne 0) { throw 'aapt2 compile failed' }

Write-Host '[2/7] aapt2 link ...'
$genDir = Join-Path $build 'gen'
# 注意：这里不用 aapt2 的 -A，因为 Windows 版 aapt2 会把资产条目名写成反斜杠(assets\www\...)，WebView 找不到；
# 资产改由下面的 jar 以正斜杠路径写入 APK。
& $aapt2 link -o $baseApk -I $aj --manifest $manifest -R $resZip --java $genDir `
    --min-sdk-version 26 --target-sdk-version 34 --version-code $versionCode --version-name $versionName --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw 'aapt2 link failed' }

Write-Host '[3/7] javac ...'
$sources = @()
$sources += (Get-ChildItem (Join-Path $javaSrc 'com\nangong\manga') -Filter *.java | ForEach-Object { $_.FullName })
$sources += (Get-ChildItem $genDir -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$classesDir = Join-Path $build 'classes'
& $javac -encoding UTF-8 -source 8 -target 8 -bootclasspath $aj -nowarn -d $classesDir @sources
if ($LASTEXITCODE -ne 0) { throw 'javac failed' }

Write-Host '[4/7] d8 ...'
$dexDir = Join-Path $build 'dex'
$classes = Get-ChildItem $classesDir -Recurse -Filter *.class | ForEach-Object { $_.FullName }
& $d8 --min-api 26 --lib $aj --output $dexDir @classes
if ($LASTEXITCODE -ne 0) { throw 'd8 failed' }

Write-Host '[5/7] add dex + assets + zipalign ...'
$unaligned = Join-Path $build 'unaligned.apk'
Copy-Item $baseApk $unaligned -Force
& $jar --update --file $unaligned -C $dexDir classes.dex
if ($LASTEXITCODE -ne 0) { throw 'jar update (dex) failed' }
& $jar --update --file $unaligned -C $stage assets
if ($LASTEXITCODE -ne 0) { throw 'jar update (assets) failed' }
$aligned = Join-Path $build 'aligned.apk'
& $zipalign -f -p 4 $unaligned $aligned
if ($LASTEXITCODE -ne 0) { throw 'zipalign failed' }

Write-Host '[6/7] sign ...'
if (-not (Test-Path $stageKs)) {
    & $keytool -genkeypair -keystore $stageKs -storepass $ksPass -keypass $ksPass -alias $ksAlias `
        -keyalg RSA -keysize 2048 -validity 10000 `
        -dname 'CN=Nangong Manga, OU=OpenSource, O=Nangong, L=CN, ST=CN, C=CN'
    if ($LASTEXITCODE -ne 0) { throw 'keytool failed' }
    Copy-Item $stageKs $keystore -Force
}
$outApk = Join-Path $dist "Nang0ng-manga-v$versionName.apk"
& $apksigner sign --ks $stageKs --ks-pass "pass:$ksPass" --key-pass "pass:$ksPass" --ks-key-alias $ksAlias --out $outApk $aligned
if ($LASTEXITCODE -ne 0) { throw 'apksigner sign failed' }

Write-Host '[7/7] verify ...'
& $apksigner verify --verbose $outApk | Select-Object -First 10
& $aapt2 dump badging $outApk 2>&1 | Select-String -Pattern '^package:|^sdkVersion|^targetSdkVersion|^application-label|^launchable-activity' | ForEach-Object { $_.Line }
$size = [math]::Round((Get-Item $outApk).Length / 1KB, 1)
Write-Host "APK OK: $outApk ($size KB)"
