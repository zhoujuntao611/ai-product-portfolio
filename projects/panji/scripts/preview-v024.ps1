[CmdletBinding()]
param([switch]$DeployCloud, [switch]$SkipChecks)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Set-Location -LiteralPath $projectRoot
$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new()
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss_fff'
$outDir = Join-Path $projectRoot "artifacts\private\release-v024\$stamp"
New-Item -ItemType Directory -Path $outDir -Force | Out-Null
$receipt = [ordered]@{ startedAt = (Get-Date).ToString('o'); version = '0.2.4'; checksPassed = $false; cloudDeployed = $false; previewGenerated = $false; phoneVerified = $false; error = $null }
function Invoke-Checked([string]$Program, [string[]]$Arguments, [string]$LogName) {
    $lines = & $Program @Arguments 2>&1
    $code = $LASTEXITCODE
    $text = ($lines | Out-String)
    $text | Set-Content -LiteralPath (Join-Path $outDir $LogName) -Encoding utf8
    Write-Host $text
    if ($code -ne 0 -or $text -match '(?im)(^\s*(ERROR:|Error:|Access is denied)|Cannot find Electron|"?success"?\s*:\s*false|\bfalse\b|部署失败|预览失败)') {
        throw "步骤失败：$LogName，请查看对应日志。"
    }
}
try {
    $package = Get-Content -LiteralPath 'package.json' -Raw -Encoding utf8 | ConvertFrom-Json
    if ($package.version -ne '0.2.4') { throw '此入口只接受 0.2.4，请先核对版本。' }
    if (!$SkipChecks) {
        Invoke-Checked 'npm.cmd' @('run', 'verify') 'verify.log'
        Invoke-Checked 'npm.cmd' @('run', 'verify:wechat') 'native-compile.log'
        $receipt.checksPassed = $true
    } else { Invoke-Checked 'npm.cmd' @('run', 'build') 'build.log' }
    $release = Get-Content -LiteralPath 'artifacts/build-release.json' -Raw -Encoding utf8 | ConvertFrom-Json
    $receipt.build = $release.build
    $receipt.cloudCodeSha256 = (Get-FileHash -LiteralPath 'cloudfunctions/panjiV2/index.js' -Algorithm SHA256).Hash
    $local = Get-Content -LiteralPath 'panji.local.json' -Raw -Encoding utf8 | ConvertFrom-Json
    $config = Get-Content -LiteralPath 'project.config.json' -Raw -Encoding utf8 | ConvertFrom-Json
    if (!$local.cloudEnv -or $config.appid -eq 'touristappid' -or $config.appid -ne $local.appid) { throw '请核对真实 AppID 和既有云环境，脚本不会创建新环境。' }
    $receipt.environment = $local.cloudEnv
    $cliCandidates = @($env:WECHAT_DEVTOOLS_CLI, 'D:\Codex\tools\wechat-devtools-stable\cli.bat', 'D:\Codex\tools\wechat-devtools\cli.bat') | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
    if (!$cliCandidates) { throw '未找到微信开发者工具 CLI，可通过 WECHAT_DEVTOOLS_CLI 指定。' }
    $cli = @($cliCandidates)[0]
    # A read-only command proves the CLI can start before any deployment.
    Invoke-Checked $cli @('cloud', 'functions', 'list', '--env', $local.cloudEnv, '--project', $projectRoot) 'cloud-functions-before.log'
    if ($DeployCloud) {
        $backup = Join-Path $outDir 'cloud-before\panjiV2'
        New-Item -ItemType Directory -Path $backup -Force | Out-Null
        Invoke-Checked $cli @('cloud', 'functions', 'download', '--env', $local.cloudEnv, '--name', 'panjiV2', '--path', $backup, '--project', $projectRoot) 'cloud-backup.log'
        if (!(Get-ChildItem -LiteralPath $backup -Recurse -File)) { throw '未取得旧云函数备份，停止更新。' }
        Invoke-Checked $cli @('cloud', 'functions', 'deploy', '--env', $local.cloudEnv, '--names', 'panjiV2', '--remote-npm-install', '--project', $projectRoot) 'cloud-deploy.log'
        $receipt.cloudDeployed = $true
        # Do not change billing, environment variables, databases, old functions or user records.
    }
    $qr = Join-Path $outDir 'panji-v024-preview.png'
    Invoke-Checked $cli @('preview', '--project', $projectRoot, '--qr-format', 'image', '--qr-output', $qr, '--info-output', (Join-Path $outDir 'preview-info.json')) 'preview.log'
    if (!(Test-Path -LiteralPath $qr)) { throw '未找到本次预览二维码，不能标记成功。' }
    $receipt.previewGenerated = $true
    Write-Host "预览码：$qr"
    Write-Host "手机核对 我的 → 版本：0.2.4 · $($release.build)，再按 docs/0.2.4_真实训练验收与截图.md 验收。"
} catch {
    $receipt.error = $_.Exception.Message
    Write-Host "未完成：$($receipt.error)"
} finally {
    $receipt.finishedAt = (Get-Date).ToString('o')
    $receipt | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $outDir 'receipt.json') -Encoding utf8
    Write-Host "结果记录：$(Join-Path $outDir 'receipt.json')"
}
if (!$receipt.previewGenerated) { exit 1 }
