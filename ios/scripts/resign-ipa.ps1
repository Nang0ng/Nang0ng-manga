# Windows 上用 zsign 重签未签名 IPA（需要自己的 .p12 证书 + .mobileprovision 描述文件）。
# 例：
#   .\resign-ipa.ps1 -Ipa .\Nang0ng-manga-ios-v1.0.0-unsigned.ipa `
#       -P12 .\AppleDevelopment.p12 -P12Password 'your-password' `
#       -MobileProvision .\dev.mobileprovision
param(
    [Parameter(Mandatory = $true)][string]$Ipa,
    [Parameter(Mandatory = $true)][string]$P12,
    [Parameter(Mandatory = $true)][string]$P12Password,
    [Parameter(Mandatory = $true)][string]$MobileProvision,
    [string]$Out,
    [string]$Zsign = 'zsign.exe'
)

$ErrorActionPreference = 'Stop'

foreach ($p in @($Ipa, $P12, $MobileProvision)) {
    if (-not (Test-Path -LiteralPath $p)) { throw "找不到文件: $p" }
}

$ipaFull = (Resolve-Path -LiteralPath $Ipa).Path
$p12Full = (Resolve-Path -LiteralPath $P12).Path
$profileFull = (Resolve-Path -LiteralPath $MobileProvision).Path

if (-not $Out) {
    $dir = Split-Path -Parent $ipaFull
    $name = [IO.Path]::GetFileNameWithoutExtension($ipaFull)
    $Out = Join-Path $dir "$name-signed.ipa"
}

$cmd = Get-Command $Zsign -ErrorAction SilentlyContinue
if ($cmd) {
    $zsignPath = $cmd.Source
} elseif (Test-Path -LiteralPath $Zsign) {
    $zsignPath = (Resolve-Path -LiteralPath $Zsign).Path
} else {
    throw "找不到 zsign。请把 zsign.exe 加入 PATH，或用 -Zsign 指定路径（项目：https://github.com/zhlynn/zsign）"
}

& $zsignPath -k $p12Full -p $P12Password -m $profileFull -o $Out -z 9 $ipaFull
if ($LASTEXITCODE -ne 0) {
    throw "zsign 失败，退出码: $LASTEXITCODE"
}
Write-Output "已重签: $Out"
