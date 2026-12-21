# สร้างตัวติดตั้ง dist\Service-OPD-2Hr.exe
#   1) ดึงซอร์สจาก GitHub (หรือ -Local = ใช้โฟลเดอร์นี้)
#   2) ติดตั้ง node_modules (เฉพาะที่ใช้งานจริง) มาเก็บไว้ในตัวติดตั้ง
#   3) ดาวน์โหลด Node.js runtime (ตรวจ SHA256) มาเก็บไว้ในตัวติดตั้ง -> ติดตั้งแบบ offline ได้
#   4) คอมไพล์ตัวเปิดโปรแกรม ServiceOPD2Hr.exe (ไม่มีหน้าต่าง command prompt)
#   5) คอมไพล์ตัวติดตั้งด้วย Inno Setup 6
# ใช้: powershell -ExecutionPolicy Bypass -File installer\build.ps1 [-Local]
param(
  [string]$Repo = 'https://github.com/tannamnaja-ui/Service-OPD-2Hr..git',
  [string]$Branch = 'main',
  [string]$NodeVersion = '24.14.0',
  [switch]$Local
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root  = Split-Path $PSScriptRoot -Parent
$Build = Join-Path $Root 'build'
$Cache = Join-Path $Build 'cache'
$Src   = Join-Path $Build 'src'
$Stage = Join-Path $Build 'stage'
$Dist  = Join-Path $Root 'dist'

function Step($msg) { Write-Host "==> $msg" -ForegroundColor Green }
function Find-Tool($candidates) { foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { return $c } }; return $null }

$iscc = Find-Tool @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe", "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe")
if (-not $iscc) { throw 'ไม่พบ Inno Setup 6 (ISCC.exe) — ติดตั้งจาก https://jrsoftware.org/isdl.php' }
$csc = Find-Tool @("$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe", "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe")
if (-not $csc) { throw 'ไม่พบ csc.exe ของ .NET Framework 4' }

# ---------- 1) ซอร์ส ----------
foreach ($d in @($Src, $Stage)) { if (Test-Path $d) { Remove-Item $d -Recurse -Force } }
New-Item -ItemType Directory -Force $Cache, $Stage, $Dist | Out-Null
if ($Local) {
  Step "ใช้ซอร์สในเครื่อง: $Root"
  $From = $Root
} else {
  Step "ดึงซอร์สจาก $Repo ($Branch)"
  git clone --depth 1 --branch $Branch $Repo $Src
  if ($LASTEXITCODE -ne 0) { throw 'git clone ไม่สำเร็จ' }
  $From = $Src
}
$AppStage = Join-Path $Stage 'app'
New-Item -ItemType Directory -Force $AppStage | Out-Null
foreach ($item in 'server.js', 'package.json', 'package-lock.json', 'server', 'public') {
  Copy-Item (Join-Path $From $item) $AppStage -Recurse -Force
}
$version = (Get-Content (Join-Path $AppStage 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version

# ---------- 2) node_modules ----------
Step 'ติดตั้ง node_modules (production)'
Push-Location $AppStage
try {
  & npm.cmd ci --omit=dev --no-audit --no-fund --loglevel=error
  if ($LASTEXITCODE -ne 0) { throw 'npm ci ไม่สำเร็จ' }
} finally { Pop-Location }

# ---------- 3) Node.js runtime (offline) ----------
$zipName = "node-v$NodeVersion-win-x64.zip"
$zip = Join-Path $Cache $zipName
$base = "https://nodejs.org/dist/v$NodeVersion"
$sums = Join-Path $Cache "SHASUMS256-v$NodeVersion.txt"
if (-not (Test-Path $sums)) { Step 'ดาวน์โหลด SHASUMS256.txt'; Invoke-WebRequest "$base/SHASUMS256.txt" -OutFile $sums -UseBasicParsing }
$expected = ((Get-Content $sums) | Where-Object { $_ -match "\s$([regex]::Escape($zipName))$" } | Select-Object -First 1) -split '\s+' | Select-Object -First 1
if (-not $expected) { throw "ไม่พบ checksum ของ $zipName" }
if (-not (Test-Path $zip) -or (Get-FileHash $zip -Algorithm SHA256).Hash -ne $expected.ToUpper()) {
  Step "ดาวน์โหลด Node.js v$NodeVersion"
  Invoke-WebRequest "$base/$zipName" -OutFile $zip -UseBasicParsing
}
if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $expected.ToUpper()) { throw 'Node.js zip checksum ไม่ตรง' }
$nodeDir = Join-Path $Cache "node-v$NodeVersion-win-x64"
if (-not (Test-Path (Join-Path $nodeDir 'node.exe'))) {
  Step 'แตกไฟล์ Node.js'
  Expand-Archive $zip -DestinationPath $Cache -Force
}
$rt = Join-Path $Stage 'runtime'
New-Item -ItemType Directory -Force $rt | Out-Null
Copy-Item (Join-Path $nodeDir 'node.exe') (Join-Path $rt 'opd2hr-node.exe') -Force
Copy-Item (Join-Path $nodeDir 'LICENSE') (Join-Path $rt 'NODE-LICENSE.txt') -Force

# ---------- 4) ไอคอน + ตัวเปิดโปรแกรม ----------
$ico = Join-Path $PSScriptRoot 'assets\opd2hr.ico'
if (-not (Test-Path $ico)) { Step 'สร้างไอคอน'; & (Join-Path $PSScriptRoot 'make-icon.ps1') -Out $ico }
Step 'คอมไพล์ ServiceOPD2Hr.exe'
& $csc /nologo /codepage:65001 /target:winexe /optimize+ "/win32icon:$ico" "/out:$(Join-Path $Stage 'ServiceOPD2Hr.exe')" `
  /r:System.Windows.Forms.dll /r:System.Drawing.dll (Join-Path $PSScriptRoot 'launcher\ServiceOPD.cs')
if ($LASTEXITCODE -ne 0) { throw 'คอมไพล์ ServiceOPD2Hr.exe ไม่สำเร็จ' }

# ---------- 5) ตัวติดตั้ง (ลบตัวเดิมก่อน) ----------
$out = Join-Path $Dist 'Service-OPD-2Hr.exe'
foreach ($old in @($out)) { if (Test-Path $old) { Step "ลบตัวติดตั้งเดิม $(Split-Path $old -Leaf)"; Remove-Item $old -Force } }
Step "คอมไพล์ตัวติดตั้ง v$version"
& $iscc /Q "/DAppVersion=$version" "/DStageDir=$Stage" "/DDistDir=$Dist" (Join-Path $PSScriptRoot 'service_opd.iss')
if ($LASTEXITCODE -ne 0) { throw 'Inno Setup คอมไพล์ไม่สำเร็จ' }
$size = [Math]::Round((Get-Item $out).Length / 1MB, 1)
Step "เสร็จ: $out ($size MB)"
