<#
.SYNOPSIS
  apk-relay clean-machine installer (M4). Bootstraps Node 22 + setup.mjs, then provisions all dependencies.
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 --status
#>
[CmdletBinding()]
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$SetupArgs)

$ErrorActionPreference = 'Stop'
$InstallScriptDir = $PSScriptRoot
$Local = Join-Path $env:LOCALAPPDATA 'apk-relay'
$Vendor = Join-Path $Local 'vendor'
$Downloads = Join-Path $Local 'downloads'
$Bootstrap = Join-Path $Local 'bootstrap'
$NodeHome = Join-Path $Vendor 'node\node-v22.14.0-win-x64'
$NodeExe = Join-Path $NodeHome 'node.exe'
$RepoZipUrl = 'https://github.com/SB763773/apk-relay/archive/refs/heads/main.zip'

function Ensure-Dir([string]$p) { if (-not (Test-Path -LiteralPath $p)) { New-Item -ItemType Directory -Path $p -Force | Out-Null } }
function Get-Sha256([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() }

function Get-Node {
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($cmd) {
    try {
      $v = [version]((& $cmd.Source --version) -replace '^v', '')
      if ($v.Major -ge 20) { Write-Host "[install] using system Node $($cmd.Source)"; return $cmd.Source }
    } catch {}
  }
  if (Test-Path -LiteralPath $NodeExe) { Write-Host "[install] using bundled Node $NodeExe"; return $NodeExe }

  Ensure-Dir $Downloads
  Ensure-Dir (Split-Path -Parent $NodeHome)
  $zip = Join-Path $Downloads 'node-v22.14.0-win-x64.zip'
  $want = '55b639295920b219bb2acbcfa00f90393a2789095b7323f79475c9f34795f217'
  if (-not (Test-Path -LiteralPath $zip) -or (Get-Sha256 $zip) -ne $want) {
    Write-Host '[install] downloading portable Node 22.14.0 ...'
    Invoke-WebRequest -Uri 'https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip' -OutFile $zip -UseBasicParsing
    if ((Get-Sha256 $zip) -ne $want) { throw 'Node archive SHA256 mismatch' }
  }
  Write-Host '[install] extracting Node ...'
  $stage = Join-Path $Downloads '.node-stage'
  if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
  Expand-Archive -LiteralPath $zip -DestinationPath $stage -Force
  if (Test-Path -LiteralPath $NodeHome) { Remove-Item -LiteralPath $NodeHome -Recurse -Force }
  Move-Item -LiteralPath (Join-Path $stage 'node-v22.14.0-win-x64') -Destination $NodeHome
  Remove-Item -LiteralPath $stage -Recurse -Force
  return $NodeExe
}

function Get-SetupScript {
  $repoSetup = Join-Path (Split-Path -Parent $InstallScriptDir) 'src\main\provisioner\setup.mjs'
  if (Test-Path -LiteralPath $repoSetup) { return $repoSetup }

  # Standalone install.ps1: fetch the matching src/ tree from GitHub so all local imports resolve.
  Ensure-Dir $Bootstrap
  $zip = Join-Path $Downloads 'apk-relay-main.zip'
  $stage = Join-Path $Bootstrap 'repo'
  $setup = Join-Path $stage 'apk-relay-main\src\main\provisioner\setup.mjs'
  if (-not (Test-Path -LiteralPath $setup)) {
    Write-Host '[install] fetching apk-relay installer source ...'
    Invoke-WebRequest -Uri $RepoZipUrl -OutFile $zip -UseBasicParsing
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
    Expand-Archive -LiteralPath $zip -DestinationPath $stage -Force
  }
  return $setup
}

try {
  Write-Host '=== apk-relay installer (M4) ==='
  $node = Get-Node
  $setup = Get-SetupScript
  Write-Host "[install] setup: $setup"
  & $node $setup @SetupArgs
  if ($LASTEXITCODE -ne 0) { throw "setup.mjs 退出码 $LASTEXITCODE" }
} catch {
  Write-Host "[FAIL] $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
