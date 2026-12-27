# 推送设计文档到 GitHub（只需运行一次）
# 前置：在 https://github.com/new 创建一个空仓库 apk-relay（不要勾选 README / .gitignore / License）

$ErrorActionPreference = 'Continue'

$gitExe = 'D:\2026-12-06-16-08-01\.tools\mingit\cmd\git.exe'
$gitBin = 'D:\2026-12-06-16-08-01\.tools\mingit\mingw64\bin'
$gitExec = 'D:\2026-12-06-16-08-01\.tools\mingit\mingw64\libexec\git-core'
$repo = 'https://github.com/SB763773/apk-relay.git'
$work = 'D:\2026-12-06-16-08-01'

if (-not (Test-Path -LiteralPath $gitExe)) { Write-Host "找不到便携版 Git: $gitExe" -ForegroundColor Red; exit 1 }

$env:PATH = "$([System.IO.Path]::GetDirectoryName($gitExe));$gitBin;$env:PATH"
$env:GIT_EXEC_PATH = $gitExec
$env:GIT_TERMINAL_PROMPT = '0'

Push-Location -LiteralPath $work
try {
    $origin = (& $gitExe remote get-url origin 2>$null)
    if (-not $origin) {
        & $gitExe remote add origin $repo
        Write-Host "已添加远端: $repo" -ForegroundColor Green
    } else {
        Write-Host "已有远端: $origin" -ForegroundColor DarkGray
    }

    Write-Host "推送 main 分支..." -ForegroundColor Yellow
    & $gitExe -c credential.helper=wincred push -u origin main 2>&1

    if ($LASTEXITCODE -eq 0) {
        Write-Host ""
        Write-Host "完成: https://github.com/SB763773/apk-relay/blob/main/docs/DESIGN.md" -ForegroundColor Green
    } else {
        Write-Host ""
        Write-Host "推送失败（exit $LASTEXITCODE）。常见原因：" -ForegroundColor Red
        Write-Host "  1. 仓库还没建，或名字不是 apk-relay"
        Write-Host "  2. Windows 凭据里的令牌已过期：控制面板 -> 凭据管理器 -> Windows 凭据 -> git:https://github.com 更新"
    }
} finally {
    Pop-Location
}
