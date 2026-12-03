# مرئي — بناء مثبّت Windows الكامل (يعمل على GitHub Actions windows-latest أو أي جهاز Windows فيه Node 22 وInno Setup 6).
# الناتج: release\mari-<version>-windows-x64-setup.exe — فيه كل ما يلزم للتثبيت دون إنترنت.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Resolve-Path "$PSScriptRoot\..\.."
Set-Location $root

$version = (node -p "require('./package.json').version").Trim()
if ($env:MARI_VERSION) { $version = $env:MARI_VERSION }
$nodeVersion = (node -p "process.versions.node").Trim()   # نفس نسخة Node التي اختُبر عليها البناء
# روابط الأدوات تُستخرج من GitHub API حتى لا تنكسر عند تغيّر أسماء الملفات
function Get-Asset([string]$repo, [string]$tag, [string[]]$patterns) {
    $h = @{ 'User-Agent' = 'mari-build' }
    if ($env:GITHUB_TOKEN) { $h.Authorization = "Bearer $env:GITHUB_TOKEN" }
    $rel = Invoke-RestMethod -Headers $h "https://api.github.com/repos/$repo/releases/$tag"
    foreach ($p in $patterns) {
        $a = $rel.assets | Where-Object { $_.name -match $p } | Sort-Object name -Descending | Select-Object -First 1
        if ($a) { Write-Host "   $repo → $($a.name)"; return $a.browser_download_url }
    }
    throw "no asset in $repo $tag matching $patterns. Found: $($rel.assets.name -join ', ')"
}
$ffmpegUrl = Get-Asset 'BtbN/FFmpeg-Builds' 'latest' @('^ffmpeg-n7\.\d+-latest-win64-gpl-7\.\d+\.zip$', '^ffmpeg-n\d+\.\d+-latest-win64-gpl-\d+\.\d+\.zip$', '^ffmpeg-master-latest-win64-gpl\.zip$')
$packagerUrl = Get-Asset 'shaka-project/shaka-packager' 'tags/v3.9.3' @('^packager-win-x64\.exe$', 'packager.*win.*x64.*\.exe$')
$winswUrl = Get-Asset 'winsw/winsw' 'tags/v2.12.0' @('^WinSW-x64\.exe$', '^WinSW\.NET461\.exe$')

$work = Join-Path $root 'packaging\windows\work'
$stage = Join-Path $root 'packaging\windows\stage'
Remove-Item -Recurse -Force $work, $stage -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $work, $stage, "$stage\bin", "$stage\setup", "$root\release" | Out-Null

Write-Host "== Mari $version (Node $nodeVersion)"

# 1) الواجهة + مكتبات الإنتاج فقط
npm ci --no-audit --no-fund
if ($LASTEXITCODE) { throw 'npm ci failed' }
npm run build
if ($LASTEXITCODE) { throw 'build failed' }
New-Item -ItemType Directory -Force "$stage\app" | Out-Null
Copy-Item -Recurse server, shared, dist "$stage\app\"
Copy-Item package.json, package-lock.json, LICENSE* "$stage\app\" -ErrorAction SilentlyContinue
Push-Location "$stage\app"
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE) { throw 'npm ci (prod) failed' }
Pop-Location

# 2) Node.js المحمول
$nodeZip = "$work\node.zip"
Invoke-WebRequest "https://nodejs.org/dist/v$nodeVersion/node-v$nodeVersion-win-x64.zip" -OutFile $nodeZip
Expand-Archive $nodeZip "$work\node"
$nodeDir = Get-ChildItem "$work\node" -Directory | Select-Object -First 1
New-Item -ItemType Directory -Force "$stage\node" | Out-Null
Copy-Item "$($nodeDir.FullName)\node.exe", "$($nodeDir.FullName)\LICENSE" "$stage\node\"

# 3) ffmpeg / ffprobe (مع دعم NVIDIA NVENC) + Shaka Packager
Invoke-WebRequest $ffmpegUrl -OutFile "$work\ffmpeg.zip"
Expand-Archive "$work\ffmpeg.zip" "$work\ffmpeg"
$ff = Get-ChildItem "$work\ffmpeg" -Recurse -Filter ffmpeg.exe | Select-Object -First 1
Copy-Item $ff.FullName, (Join-Path $ff.DirectoryName 'ffprobe.exe') "$stage\bin\"
Invoke-WebRequest $packagerUrl -OutFile "$stage\bin\packager.exe"

# 4) WinSW لخدمة Windows + سكربت الإعداد
Invoke-WebRequest $winswUrl -OutFile "$stage\mari-service.exe"
Copy-Item "$root\packaging\windows\setup.mjs" "$stage\setup\"

# فحص سريع للأدوات المرفقة
& "$stage\node\node.exe" --version
& "$stage\bin\ffmpeg.exe" -hide_banner -version | Select-Object -First 1
& "$stage\bin\packager.exe" --version

# 5) المثبّت
$iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) {
    choco install innosetup -y --no-progress | Out-Null
    $iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
}
$numVersion = ($version -replace '[-+].*$', '')
& $iscc "/DAppVersion=$version" "/DNumVersion=$numVersion" "/DStageDir=$stage" "/DOutDir=$root\release" "$root\packaging\windows\mari.iss"
if ($LASTEXITCODE) { throw 'ISCC failed' }
Get-ChildItem "$root\release\*.exe" | ForEach-Object { Write-Host "== $($_.Name)  $([math]::Round($_.Length / 1MB)) MB" }
