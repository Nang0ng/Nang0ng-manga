# 南宫漫画 / 图标生成：从 branding\avatar-source.jpg 生成各密度启动图标、自适应图标前景与网页头像
# 用法：powershell -ExecutionPolicy Bypass -File scripts\make-icons.ps1
param(
    [string]$Source = (Join-Path (Split-Path -Parent $PSScriptRoot) 'branding\avatar-source.jpg')
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$proj = Split-Path -Parent $PSScriptRoot
$res  = Join-Path $proj 'android\res'
$www  = Join-Path $proj 'android\assets\www'
if (-not (Test-Path $Source)) { throw "找不到头像源图：$Source" }

$img = [System.Drawing.Image]::FromFile($Source)
try {
    $side = [Math]::Min($img.Width, $img.Height)
    $sx = [int](($img.Width - $side) / 2)
    $sy = [int](($img.Height - $side) / 2)
    $srcRect = New-Object System.Drawing.Rectangle($sx, $sy, $side, $side)

    # 1024 母版（正方形裁剪，居中）
    $master = New-Object System.Drawing.Bitmap(1024, 1024, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $mg = [System.Drawing.Graphics]::FromImage($master)
    $mg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $mg.PixelOffsetMode   = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $mg.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $mg.DrawImage($img, (New-Object System.Drawing.Rectangle(0, 0, 1024, 1024)), $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
    $mg.Dispose()

    function New-Graphics([System.Drawing.Bitmap]$bmp) {
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.PixelOffsetMode   = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
        $g.SmoothingMode     = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        return $g
    }
    function Get-ImageAttrs {
        $ia = New-Object System.Drawing.Imaging.ImageAttributes
        $ia.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
        return $ia
    }
    # 母版 1024x1024 -> 绘制到 destRect
    function Draw-Master([System.Drawing.Graphics]$g, [System.Drawing.Rectangle]$dest) {
        $attrs = Get-ImageAttrs
        $g.DrawImage($master, $dest, [single]0, [single]0, [single]1024, [single]1024, [System.Drawing.GraphicsUnit]::Pixel, $attrs)
        $attrs.Dispose()
    }
    function Round-RectPath([int]$size, [int]$r) {
        $p = New-Object System.Drawing.Drawing2D.GraphicsPath
        $d = $r * 2
        $p.AddArc(0, 0, $d, $d, 180, 90)
        $p.AddArc($size - $d, 0, $d, $d, 270, 90)
        $p.AddArc($size - $d, $size - $d, $d, $d, 0, 90)
        $p.AddArc(0, $size - $d, $d, $d, 90, 90)
        $p.CloseFigure()
        return $p
    }

    # 1) 旧式方形图标（圆角）：mipmap-*/ic_launcher.png
    $sizes = @{ 'mdpi' = 48; 'hdpi' = 72; 'xhdpi' = 96; 'xxhdpi' = 144; 'xxxhdpi' = 192 }
    foreach ($k in $sizes.Keys) {
        $size = $sizes[$k]
        $dir = Join-Path $res ("mipmap-$k")
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $g = New-Graphics $bmp
        $r = [int][Math]::Round($size * 0.22)
        $path = Round-RectPath $size $r
        $g.SetClip($path)
        Draw-Master $g (New-Object System.Drawing.Rectangle(0, 0, $size, $size))
        $g.Dispose(); $path.Dispose()
        $bmp.Save((Join-Path $dir 'ic_launcher.png'), [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
    }

    # 2) 自适应图标前景：108dp 画布，图片居中占 72dp 安全区（2/3），其余透明，背景为白色
    $fgSizes = @{ 'mdpi' = 108; 'hdpi' = 162; 'xhdpi' = 216; 'xxhdpi' = 324; 'xxxhdpi' = 432 }
    foreach ($k in $fgSizes.Keys) {
        $size = $fgSizes[$k]
        $dir = Join-Path $res ("mipmap-$k")
        $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $g = New-Graphics $bmp
        $g.Clear([System.Drawing.Color]::Transparent)
        $pad = [int][Math]::Round($size / 6.0)
        $inner = $size - $pad * 2
        Draw-Master $g (New-Object System.Drawing.Rectangle($pad, $pad, $inner, $inner))
        $g.Dispose()
        $bmp.Save((Join-Path $dir 'ic_launcher_fg.png'), [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
    }

    # 3) 网页头像 / favicon：256px 方形
    $imgDir = Join-Path $www 'img'
    New-Item -ItemType Directory -Force -Path $imgDir | Out-Null
    $ab = New-Object System.Drawing.Bitmap(256, 256, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $ag = New-Graphics $ab
    Draw-Master $ag (New-Object System.Drawing.Rectangle(0, 0, 256, 256))
    $ag.Dispose()
    $ab.Save((Join-Path $imgDir 'avatar.png'), [System.Drawing.Imaging.ImageFormat]::Png)
    $ab.Dispose()

    $master.Save((Join-Path $proj 'branding\avatar-master.png'), [System.Drawing.Imaging.ImageFormat]::Png)
    $master.Dispose()
    Write-Host "icons generated: $((Get-ChildItem $res -Recurse -Filter ic_launcher*.png).Count) launcher pngs + www\img\avatar.png"
} finally {
    $img.Dispose()
}
