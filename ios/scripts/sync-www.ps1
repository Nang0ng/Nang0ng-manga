# 把共享前端资源 android/assets/www 同步到 iOS 工程的 Bundle 资源目录。
$ErrorActionPreference = 'Stop'

$iosDir = Split-Path -Parent $PSScriptRoot
$src = Join-Path $iosDir '..\android\assets\www'
$dst = Join-Path $iosDir 'NangongManga\www'

if (-not (Test-Path -LiteralPath $src)) {
    throw "找不到共享前端目录: $src"
}

if (Test-Path -LiteralPath $dst) {
    Remove-Item -LiteralPath $dst -Recurse -Force
}
New-Item -ItemType Directory -Path $dst -Force | Out-Null
Copy-Item -Path (Join-Path $src '*') -Destination $dst -Recurse -Force
Write-Output "已同步: $src -> $dst"
