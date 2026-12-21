# สร้างไอคอนโปรแกรม: วงกลมสีฟ้า มีตัวอักษร (ค่าเริ่มต้น OPD-2Hr) อยู่ในวงกลม
# ผลลัพธ์: installer/assets/opd2hr.ico (หลายขนาดในไฟล์เดียว) + opd2hr-256.png ไว้ดู
param(
  [string]$Out = (Join-Path $PSScriptRoot 'assets\opd2hr.ico'),
  [string]$Text = 'OPD-2Hr'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function New-IconPng([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear([System.Drawing.Color]::Transparent)

  $pad = [Math]::Max(1, [int]($size * 0.03))
  $d = $size - 2 * $pad
  $rect = New-Object System.Drawing.RectangleF $pad, $pad, $d, $d

  # วงกลมสีฟ้า (ไล่เฉด) + ขอบฟ้าเข้ม
  $c1 = [System.Drawing.Color]::FromArgb(255, 0x4f, 0xb3, 0xf0)
  $c2 = [System.Drawing.Color]::FromArgb(255, 0x1a, 0x6f, 0xc4)
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, $c1, $c2, 45.0
  $g.FillEllipse($brush, $rect)
  if ($size -ge 32) {
    $penW = [Math]::Max(1.0, $size * 0.035)
    $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 0x12, 0x55, 0x9e)), $penW
    $inset = $penW / 2
    $g.DrawEllipse($pen, $pad + $inset, $pad + $inset, $d - $penW, $d - $penW)
    $pen.Dispose()
  }

  # ตัวอักษรสีขาว กว้างประมาณ 64% ของวงกลม กึ่งกลาง
  $family = New-Object System.Drawing.FontFamily 'Segoe UI'
  $style = [System.Drawing.FontStyle]::Bold
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $fmt = [System.Drawing.StringFormat]::GenericTypographic
  $path.AddString($Text, $family, [int]$style, 100.0, (New-Object System.Drawing.PointF 0, 0), $fmt)
  $b = $path.GetBounds()
  $target = $d * 0.78
  $scale = $target / $b.Width
  $m = New-Object System.Drawing.Drawing2D.Matrix
  $m.Translate(-$b.X, -$b.Y)
  $path.Transform($m)
  $m2 = New-Object System.Drawing.Drawing2D.Matrix
  $m2.Scale($scale, $scale)
  $path.Transform($m2)
  $b2 = $path.GetBounds()
  $m3 = New-Object System.Drawing.Drawing2D.Matrix
  $m3.Translate(($size - $b2.Width) / 2, ($size - $b2.Height) / 2)
  $path.Transform($m3)
  $g.FillPath([System.Drawing.Brushes]::White, $path)

  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  return ,$ms.ToArray()
}

$sizes = 16, 20, 24, 32, 40, 48, 64, 128, 256
$images = @()
foreach ($s in $sizes) { $images += ,(New-IconPng $s) }

# ไฟล์ ICO: header + directory + ภาพ PNG แต่ละขนาด
$ms = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $ms
$w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]; $len = $images[$i].Length
  $dim = if ($s -ge 256) { 0 } else { $s }
  $w.Write([byte]$dim); $w.Write([byte]$dim); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([UInt16]1); $w.Write([UInt16]32); $w.Write([UInt32]$len); $w.Write([UInt32]$offset)
  $offset += $len
}
foreach ($img in $images) { $w.Write($img) }
$w.Flush()
New-Item -ItemType Directory -Force (Split-Path $Out) | Out-Null
[System.IO.File]::WriteAllBytes($Out, $ms.ToArray())

# ภาพตัวอย่าง 256px ไว้ดู
[System.IO.File]::WriteAllBytes((Join-Path (Split-Path $Out) 'opd2hr-256.png'), $images[$images.Count - 1])
Write-Host "icon -> $Out"
