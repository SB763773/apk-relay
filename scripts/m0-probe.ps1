# ============================================================================
#  M0 底座验证 - 主控脚本
#
#  作用：检查 VT -> 准备 JDK -> 装 SDK 依赖 -> 建 AVD -> 拉起 emulator
#        -> 调 Node 基准 -> 出报告，判断这条路到底走不走得通
#
#  用法：
#    powershell -ExecutionPolicy Bypass -File .\m0-probe.ps1
#    powershell -ExecutionPolicy Bypass -File .\m0-probe.ps1 -SdkRoot D:\android-sdk -Force
#
#  说明：
#    - 全程英文输出，避免 PowerShell 5.1 读 UTF-8 无 BOM 脚本时中文乱码
#    - 幂等：重复运行会跳过已下载/已安装的部分
#    - 非管理员也能跑，但 AEHD 装不了，会自动降级为软件加速（TCG），
#      届时帧率仅供参考，GPU 转发是否打通仍然有效
# ============================================================================
[CmdletBinding()]
param(
    [string]$SdkRoot     = 'D:\android-sdk',
    [string]$AvdName     = 'relay',
    [string]$SystemImage = 'system-images;android-34;default;x86_64',
    [int]$RamMB          = 4096,
    [int]$BootTimeoutSec = 300,
    [ValidateSet('Auto', 'AEHD', 'WHPX', 'TCG')]
    [string]$AccelMode   = 'Auto',
    [switch]$Force,
    [switch]$SkipDownload,
    [switch]$KeepEmulator,
    [switch]$ProvisionOnly
)

# NOTE: must stay 'Continue'. java -version / adb / emulator all write to stderr,
# and PowerShell 5.1 turns a redirected native stderr into a terminating error
# under 'Stop'. Every failure below is verified via $LASTEXITCODE / Test-Path.
$ErrorActionPreference = 'Continue'
$ProgressPreference    = 'SilentlyContinue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
chcp 65001 > $null 2>&1

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ReportJson = Join-Path $SdkRoot 'M0-REPORT.json'
$EmuLog     = Join-Path $SdkRoot 'm0-emulator.log'
$EmuErrLog  = Join-Path $SdkRoot 'm0-emulator.err.log'

function Write-Step([int]$n, [string]$msg) {
    Write-Host ""
    Write-Host ("=== [{0}/7] {1}" -f $n, $msg) -ForegroundColor Cyan
}
function Write-Ok([string]$m)   { Write-Host ("  [OK]  " + $m) -ForegroundColor Green }
function Write-Warn([string]$m) { Write-Host ("  [!!]  " + $m) -ForegroundColor Yellow }
function Write-Bad([string]$m)  { Write-Host ("  [XX]  " + $m) -ForegroundColor Red }
function Write-Info([string]$m) { Write-Host ("        " + $m) -ForegroundColor DarkGray }

function Test-IsAdmin {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $pr = New-Object Security.Principal.WindowsPrincipal($id)
    return $pr.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-Remote([string]$url, [string]$dest, [string]$label) {
    if (Test-Path $dest) { Write-Ok "$label cached"; return }
    if ($SkipDownload) { throw "$label missing and -SkipDownload was set" }
    Write-Info "downloading $label"
    $curl = (Get-Command curl.exe -ErrorAction SilentlyContinue).Source
    if ($curl) {
        & $curl -L --fail --retry 3 --connect-timeout 20 --no-progress-meter -o $dest $url 2>$null
        if ($LASTEXITCODE -ne 0) { throw "curl failed ($LASTEXITCODE) for $url" }
    } else {
        Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing -MaximumRedirection 5 -TimeoutSec 600
    }
    Write-Ok "$label downloaded"
}

# ---------------------------------------------------------------- 0. banner
Write-Host @"
+--------------------------------------------------------------+
|  APK Relay - M0 baseline verification                        |
|  goal: prove gfxstream + multi-display work on this machine  |
+--------------------------------------------------------------+
"@ -ForegroundColor Cyan

$isAdmin = Test-IsAdmin
if ($isAdmin) { Write-Ok "running as Administrator" } else { Write-Warn "not Administrator - AEHD cannot be installed this run" }

if (-not (Test-Path $SdkRoot)) {
    New-Item -ItemType Directory -Path $SdkRoot -Force | Out-Null
    Write-Ok "created $SdkRoot"
}
$freeGB = [math]::Round((Get-PSDrive -Name ($SdkRoot.Substring(0,1)) -ErrorAction SilentlyContinue).Free / 1GB, 1)
if ($freeGB -lt 10) {
    Write-Bad "only $freeGB GB free on that drive, need >= 10 GB"
    exit 1
}
Write-Ok "free space on target drive: $freeGB GB"

# ------------------------------------------------- 1. VT / hypervisor gate
Write-Step 1 "VT / hypervisor gate"

$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$cs  = Get-CimInstance Win32_ComputerSystem
$dg  = Get-CimInstance -Namespace root\Microsoft\Windows\DeviceGuard -ClassName Win32_DeviceGuard -ErrorAction SilentlyContinue

$hyp  = [bool]$cs.HypervisorPresent
$vbs  = 0
if ($dg) { $vbs = [int]$dg.VirtualizationBasedSecurityStatus }
$vtFw = [bool]$cpu.VirtualizationFirmwareEnabled

$whpxState = 0
$whpxFeat  = Get-CimInstance Win32_OptionalFeature -Filter "Name='HypervisorPlatform'" -ErrorAction SilentlyContinue
if ($whpxFeat) { $whpxState = [int]$whpxFeat.InstallState }
$whpxEnabled = ($whpxState -eq 1)

# Win32_OptionalFeature is unreliable here: it reports InstallState=2 on this
# build while WHPX is in fact usable. Trust the emulator's own probe whenever
# it is already installed, and prefer AEHD if both are present.
$accelProbe   = ''
$emuProbeExe  = Join-Path $SdkRoot 'emulator\emulator.exe'
$aehdUsable   = $false
if (Test-Path $emuProbeExe) {
    try { $accelProbe = (& $emuProbeExe -accel-check 2>&1 | Out-String) } catch { $accelProbe = '' }
    if ($accelProbe -match 'AEHD.*installed and usable') { $aehdUsable = $true; $whpxEnabled = $true }
    elseif ($accelProbe -match 'WHPX.*installed and usable') { $whpxEnabled = $true }
}

Write-Info ("HypervisorPresent   = {0}" -f $hyp)
Write-Info ("VBS_Status          = {0}   (0=off 1=enabled 2=running)" -f $vbs)
Write-Info ("VTfirmwareEnabled   = {0}   (false while a hypervisor owns VT)" -f $vtFw)
Write-Info ("HypervisorPlatform  = {0}   (1=enabled 2=disabled 3=absent)" -f $whpxState)

$planned = 'unknown'
if ($whpxEnabled) {
    if ($aehdUsable) {
        Write-Ok "AEHD usable -> hardware acceleration WITHOUT touching VBS"
        $planned = 'AEHD'
    } else {
        Write-Ok "WHPX usable -> hardware acceleration WITHOUT releasing VT from VBS"
        $planned = 'WHPX'
    }
    Write-Info "note: memory integrity stays on, nothing needs to be disabled"
} elseif ($hyp) {
    Write-Warn "hypervisor running but no accelerator reachable (VBS owns VT-x)"
    Write-Host ""
    Write-Host "  pick ONE path (both need one reboot):" -ForegroundColor Yellow
    Write-Host "  (a) WHPX - keep memory integrity, a bit slower" -ForegroundColor White
    Write-Host "      dism /online /enable-feature /featurename:HypervisorPlatform /all /norestart" -ForegroundColor Gray
    Write-Host "  (b) AEHD - release VT from VBS, fastest" -ForegroundColor White
    Write-Host "      bcdedit /set hypervisorlaunchtype off" -ForegroundColor Gray
    Write-Host '      reg add "HKLM\SYSTEM\CurrentControlSet\Control\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity" /v Enabled /t REG_DWORD /d 0 /f' -ForegroundColor Gray
    Write-Host ""
    if (-not $Force) {
        Write-Bad "aborting. do (a) or (b), reboot, then run this script again."
        exit 2
    }
    Write-Warn "-Force set: continuing with TCG. frame rates will be meaningless."
    $planned = 'TCG'
} else {
    if ($vtFw) {
        Write-Ok "no hypervisor and VT-x is free -> AEHD path"
        $planned = 'AEHD'
    } else {
        Write-Warn "no hypervisor but VTfirmwareEnabled=False -> enable Intel VT-x in BIOS"
        if (-not $Force) { Write-Bad "aborting. -Force to continue on TCG."; exit 2 }
        $planned = 'TCG'
    }
}
if ($AccelMode -ne 'Auto') {
    $planned = $AccelMode
    Write-Info "accelerator forced to $AccelMode by parameter"
}

# ------------------------------------------------------------- 2. JDK 17
Write-Step 2 "JDK 17 (required by sdkmanager / avdmanager)"

$jdkHome = Join-Path $SdkRoot 'jdk'
$javaExe = $null
if (Test-Path (Join-Path $jdkHome 'bin\java.exe')) {
    $javaExe = Join-Path $jdkHome 'bin\java.exe'
    Write-Ok "using bundled JDK at $jdkHome"
} else {
    $sysJava = (Get-Command java -ErrorAction SilentlyContinue).Source
    if ($sysJava) {
        $javaExe = $sysJava
        Write-Ok "using system java: $sysJava"
    } else {
        Write-Warn "no java found, fetching portable OpenJDK 17"
        $zip = Join-Path $SdkRoot 'jdk17.zip'
        # GitHub release assets are throttled to ~20 KB/s here; huaweicloud mirror does ~5 MB/s
        $jdkSources = @(
            'https://mirrors.huaweicloud.com/openjdk/17.0.2/openjdk-17.0.2_windows-x64_bin.zip',
            'https://mirrors.tuna.tsinghua.edu.cn/Adoptium/17/jdk/x64/windows/OpenJDK17U-jdk_x64_windows_hotspot_17.0.9_9.zip',
            'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse'
        )
        $got = $false
        foreach ($src in $jdkSources) {
            try {
                Write-Info "trying $src"
                Get-Remote $src $zip 'JDK 17'
                $got = $true; break
            } catch {
                Write-Warn "source failed: $($_.Exception.Message)"
                if (Test-Path $zip) { Remove-Item $zip -Force -ErrorAction SilentlyContinue }
            }
        }
        if (-not $got) { throw "all JDK sources failed" }
        $tmp = Join-Path $SdkRoot '_jdk_tmp'
        if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
        Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
        $inner = Get-ChildItem $tmp -Directory | Select-Object -First 1
        if (Test-Path $jdkHome) { Remove-Item $jdkHome -Recurse -Force }
        Move-Item $inner.FullName $jdkHome
        Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item $zip -Force -ErrorAction SilentlyContinue
        $javaExe = Join-Path $jdkHome 'bin\java.exe'
        Write-Ok "JDK 17 extracted to $jdkHome"
    }
}
$env:JAVA_HOME = Split-Path -Parent (Split-Path -Parent $javaExe)
$env:PATH = (Join-Path $env:JAVA_HOME 'bin') + ';' + $env:PATH
Write-Info "JAVA_HOME = $env:JAVA_HOME"
$jv = (cmd /c "`"$javaExe`" -version 2>&1" | Select-Object -First 1)
Write-Ok "java reports: $jv"

# ------------------------------------------------ 3. commandline-tools
Write-Step 3 "Android commandline-tools"

$sdkManager = Join-Path $SdkRoot 'cmdline-tools\latest\bin\sdkmanager.bat'
if (-not (Test-Path $sdkManager)) {
    $zip = Join-Path $SdkRoot 'cmdline-tools.zip'
    Get-Remote 'https://dl.google.com/android/repository/commandlinetools-win-13114758_latest.zip' $zip 'commandline-tools'
    $tmp = Join-Path $SdkRoot '_clt_tmp'
    if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
    Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
    $latest = Join-Path $SdkRoot 'cmdline-tools\latest'
    if (Test-Path $latest) { Remove-Item $latest -Recurse -Force }
    New-Item -ItemType Directory -Path (Split-Path -Parent $latest) -Force | Out-Null
    Move-Item (Join-Path $tmp 'cmdline-tools') $latest
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item $zip -Force -ErrorAction SilentlyContinue
    Write-Ok "commandline-tools installed"
} else {
    Write-Ok "commandline-tools already present"
}

# -------------------------------------------------- 4. SDK packages + AVD
Write-Step 4 "SDK packages (platform-tools / emulator / system image)"

$licFile = Join-Path $SdkRoot '_licenses.txt'
Set-Content -LiteralPath $licFile -Value (("y`r`n") * 80) -Encoding ASCII

Write-Info "accepting licenses"
$licLog = Join-Path $SdkRoot 'sdk-licenses.log'
cmd /c "`"$sdkManager`" --sdk_root=`"$SdkRoot`" --licenses < `"$licFile`" > `"$licLog`" 2>&1"
if (Test-Path $licLog) {
    $lc = Get-Content $licLog -ErrorAction SilentlyContinue
    $bad = $lc | Select-String -Pattern 'Warning:|Error:|Failed to' | Select-Object -First 3
    if ($bad) { $bad | ForEach-Object { Write-Info $_.Line.Trim() } }
}

Write-Info "installing platform-tools / emulator / system image (~1.3 GB)"
$instLog = Join-Path $SdkRoot 'sdk-install.log'
$coreList = @('platform-tools', 'emulator', $SystemImage)
$pkgArgs  = ($coreList | ForEach-Object { '"' + $_ + '"' }) -join ' '
cmd /c "`"$sdkManager`" --sdk_root=`"$SdkRoot`" $pkgArgs < `"$licFile`" > `"$instLog`" 2>&1"
$sdkExit = $LASTEXITCODE
if ($sdkExit -ne 0) {
    Get-Content $instLog -ErrorAction SilentlyContinue | Select-String -Pattern 'Failed to|Error:|Warning:' | Select-Object -First 5 | ForEach-Object { Write-Warn $_.Line.Trim() }
    Write-Bad "sdkmanager failed (exit $sdkExit), see $instLog"; exit 3
}
Write-Ok "core packages installed"

# AEHD driver: Google removed it from the SDK repository, so try the package
# first and fall back to the standalone zip.
Write-Info "AEHD hypervisor driver (optional, needs Administrator to install)"
$aehdDir = Join-Path $SdkRoot 'extras\google\Android_Emulator_Hypervisor_Driver'
$aehdBat = Join-Path $aehdDir 'silent_install.bat'
if (Test-Path $aehdBat) {
    Write-Ok "AEHD already present"
} else {
    $aehdLog = Join-Path $SdkRoot 'sdk-aehd.log'
    cmd /c "`"$sdkManager`" --sdk_root=`"$SdkRoot`" `"extras;google;Android_Emulator_Hypervisor_Driver`" < `"$licFile`" > `"$aehdLog`" 2>&1"
    if ($LASTEXITCODE -eq 0 -and (Test-Path $aehdBat)) {
        Write-Ok "AEHD package installed"
    } else {
        Write-Warn "AEHD not in SDK repo (removed upstream) - fetching standalone zip"
        $aehdZip = Join-Path $SdkRoot 'aehd.zip'
        $gotAehd = $false
        foreach ($u in @(
            'https://dl.google.com/android/repository/aehd-windows_v2.2.zip',
            'https://dl.google.com/android/repository/gvm-windows_v2.2.zip',
            'https://dl.google.com/android/repository/aehd-windows_v2.3.zip'
        )) {
            try { Get-Remote $u $aehdZip 'AEHD driver'; $gotAehd = $true; break }
            catch {
                if (Test-Path $aehdZip) { Remove-Item $aehdZip -Force -ErrorAction SilentlyContinue }
            }
        }
        if ($gotAehd) {
            $t = Join-Path $SdkRoot '_aehd_tmp'
            if (Test-Path $t) { Remove-Item $t -Recurse -Force }
            Expand-Archive -LiteralPath $aehdZip -DestinationPath $t -Force
            New-Item -ItemType Directory -Path $aehdDir -Force | Out-Null
            Copy-Item (Join-Path $t '*') $aehdDir -Recurse -Force
            Remove-Item $t -Recurse -Force -ErrorAction SilentlyContinue
            Remove-Item $aehdZip -Force -ErrorAction SilentlyContinue
            if (Test-Path $aehdBat) { Write-Ok "AEHD extracted to $aehdDir" }
            else { Write-Warn "AEHD zip layout unexpected, check $aehdDir" }
        } else {
            Write-Warn "AEHD unavailable; WHPX path does not need it, so this is not fatal"
        }
    }
}
Write-Ok "packages installed"

$adb  = Join-Path $SdkRoot 'platform-tools\adb.exe'
$emu  = Join-Path $SdkRoot 'emulator\emulator.exe'
if (-not (Test-Path $adb)) { Write-Bad "adb missing at $adb";  exit 3 }
if (-not (Test-Path $emu)) { Write-Bad "emulator missing at $emu"; exit 3 }

$avdManager = Join-Path $SdkRoot 'cmdline-tools\latest\bin\avdmanager.bat'
$avdHome    = Join-Path $env:USERPROFILE ".android\avd\$AvdName.avd"
$avdIni     = Join-Path $env:USERPROFILE ".android\avd\$AvdName.ini"

Write-Info "creating AVD '$AvdName'"
& $avdManager create avd -n $AvdName -k $SystemImage --device 'pixel_6' --force 2>&1 | ForEach-Object {
    if ($_ -match 'Do you wish|\[no\]') { } else { Write-Host "        $_" -ForegroundColor DarkGray }
}
if (-not (Test-Path $avdHome)) { Write-Bad "AVD creation failed, expected $avdHome"; exit 3 }

$cfg = Join-Path $avdHome 'config.ini'
$pairs = [ordered]@{
    'hw.ramSize'              = $RamMB
    'hw.gpu.enabled'          = 'yes'
    'hw.gpu.mode'             = 'host'
    'hw.keyboard'             = 'yes'
    'hw.lcd.density'          = 320
    'hw.lcd.width'            = 1280
    'hw.lcd.height'           = 720
    'disk.dataPartition.size' = '6144M'
    'showDeviceFrame'         = 'no'
}
$lines = Get-Content -LiteralPath $cfg
foreach ($k in $pairs.Keys) {
    $val = [string]$pairs[$k]
    $found = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match ('^\s*' + [regex]::Escape($k) + '\s*=')) {
            $lines[$i] = "$k=$val"; $found = $true; break
        }
    }
    if (-not $found) { $lines += "$k=$val" }
}
Set-Content -LiteralPath $cfg -Value $lines -Encoding ASCII
Write-Ok "AVD configured (RAM ${RamMB}MB, gpu=host)"

if ($ProvisionOnly) {
    Write-Host ""
    Write-Host "=== [5/7] provision only - stopping before boot ===" -ForegroundColor Cyan
    Write-Ok "SDK ready at $SdkRoot"
    Write-Ok "AVD '$AvdName' created ($avdHome)"
    Write-Info "adb  = $adb"
    Write-Info "emu  = $emu"
    Write-Host ""
    Write-Info "next step needs hardware acceleration. run again without -ProvisionOnly"
    Write-Info "after enabling WHPX (HypervisorPlatform) or releasing VT for AEHD."
    exit 0
}

# --------------------------------------------------- 5. accel check + boot
Write-Step 5 "accelerator probe and emulator boot"

$accelOut = ''
try { $accelOut = (& $emu -accel-check 2>&1 | Out-String) } catch { $accelOut = $_.Exception.Message }
$accelFlag = 'off'
$accelName = 'TCG (software)'
if ($accelOut -match 'AEHD.*installed and usable') {
    $accelFlag = 'on'; $accelName = 'AEHD'
} elseif ($accelOut -match 'WHPX.*installed and usable') {
    $accelFlag = 'on'; $accelName = 'WHPX'
} else {
    Write-Warn "emulator reports no hardware accelerator"
    $tail = ($accelOut -split "`n" | Where-Object { $_.Trim() } | Select-Object -First 6) -join ' / '
    Write-Info "accel-check: $tail"

    if ($planned -eq 'AEHD' -and $isAdmin) {
        $aehdDir = Join-Path $SdkRoot 'extras\google\Android_Emulator_Hypervisor_Driver'
        $aehdBat = Join-Path $aehdDir 'silent_install.bat'
        if (Test-Path $aehdBat) {
            Write-Info "installing AEHD driver (Administrator present)"
            Push-Location $aehdDir
            try { & $aehdBat 2>&1 | ForEach-Object { Write-Host "        $_" -ForegroundColor DarkGray } }
            finally { Pop-Location }
            Start-Sleep -Seconds 3
            $accelOut = (& $emu -accel-check 2>&1 | Out-String)
            if ($accelOut -match 'AEHD.*installed and usable') {
                $accelFlag = 'on'; $accelName = 'AEHD'
                Write-Ok "AEHD installed and usable"
            } else {
                Write-Bad "AEHD install did not take effect, falling back to TCG"
                $errTail = (($accelOut -split "`n") | Where-Object { $_.Trim() } | Select-Object -First 4) -join ' / '
                Write-Info $errTail
            }
        } else {
            Write-Warn "AEHD installer not found at $aehdDir"
        }
    } elseif ($planned -eq 'AEHD' -and -not $isAdmin) {
        Write-Warn "AEHD needs Administrator - re-run this script elevated for real numbers"
    }
}
Write-Ok "accel mode = $accelFlag ($accelName)"

& $adb kill-server 2>&1 | Out-Null
& $adb start-server 2>&1 | Out-Null
Write-Info "adb server up"

if (Test-Path $EmuLog)    { Remove-Item $EmuLog -Force -ErrorAction SilentlyContinue }
if (Test-Path $EmuErrLog) { Remove-Item $EmuErrLog -Force -ErrorAction SilentlyContinue }

$emuArgs = @(
    '-avd', $AvdName,
    '-no-window', '-no-audio', '-no-snapshot', '-no-boot-anim',
    '-gpu', 'host',
    '-accel', $accelFlag,
    '-verbose'
)
Write-Info ("starting: emulator " + ($emuArgs -join ' '))
$emuProc = Start-Process -FilePath $emu -ArgumentList $emuArgs -PassThru `
    -RedirectStandardOutput $EmuLog -RedirectStandardError $EmuErrLog -WindowStyle Hidden

$serial   = $null
$deadline = (Get-Date).AddSeconds($BootTimeoutSec)
$booted   = $false
$waited   = 0
while ((Get-Date) -lt $deadline) {
    if ($emuProc.HasExited) { break }
    # Discover the serial instead of assuming emulator-5554: passing -port N
    # changes the serial to emulator-N, which silently breaks a hardcoded one.
    if (-not $serial) {
        $devOut = (& $adb devices 2>&1 | Out-String)
        $m = [regex]::Match($devOut, '(emulator-\d+)\s+device')
        if ($m.Success) { $serial = $m.Groups[1].Value; Write-Info "serial = $serial" }
    }
    if ($serial) {
        try {
            $v = (& $adb -s $serial shell getprop sys.boot_completed 2>$null | Out-String).Trim()
            if ($v -eq '1') { $booted = $true; break }
        } catch { }
    }
    Start-Sleep -Seconds 3
    $waited += 3
    if ($waited % 30 -eq 0) { Write-Info "booting... ${waited}s" }
}

if (-not $booted) {
    Write-Bad "emulator did not boot within ${BootTimeoutSec}s"
    if ($emuProc.HasExited) { Write-Bad "emulator process exited with code $($emuProc.ExitCode)" }
    $gpuHint = ''
    if (Test-Path $EmuErrLog) {
        $errTail = Get-Content $EmuErrLog -Tail 40
        $gpuHint = ($errTail | Select-String -Pattern 'gpu|gfxstream|vulkan|angle|swiftshader|error' -SimpleMatch:$false | Select-Object -First 10) -join "`n"
        Write-Host ""
        Write-Host "  --- emulator stderr (tail) ---" -ForegroundColor DarkGray
        $errTail | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
    }
    if ($gpuHint) { Write-Host ""; Write-Warn "GPU-related lines: $gpuHint" }
    Write-Info "full logs: $EmuLog / $EmuErrLog"
    exit 4
}
Write-Ok "booted in ${waited}s (accel=$accelName)"

# ------------------------------------------------------------ 6. benchmark
Write-Step 6 "graphics + multi-display benchmark (node)"

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Bad "node not found in PATH"; exit 5 }
$bench = Join-Path $ScriptDir 'm0-bench.mjs'
if (-not (Test-Path $bench)) { Write-Bad "missing $bench"; exit 5 }

& $node $bench --adb $adb --serial $serial --out $ReportJson --accel $accelName --seconds 8
$benchExit = $LASTEXITCODE

# ------------------------------------------------------------- 7. teardown
Write-Step 7 "teardown"

if ($KeepEmulator) {
    Write-Info "-KeepEmulator set, emulator left running on $serial"
} else {
    try { & $adb -s $serial emu kill 2>&1 | Out-Null } catch { }
    Start-Sleep -Seconds 2
    if (-not $emuProc.HasExited) { Stop-Process -Id $emuProc.Id -Force -ErrorAction SilentlyContinue }
    Write-Ok "emulator stopped"
}

Write-Host ""
Write-Host "==============================================================" -ForegroundColor Cyan
if (Test-Path $ReportJson) {
    Write-Host "  report : $ReportJson" -ForegroundColor Green
} else {
    Write-Host "  report : NOT PRODUCED (bench exit $benchExit)" -ForegroundColor Red
}
Write-Host "  logs   : $EmuLog" -ForegroundColor DarkGray
Write-Host "==============================================================" -ForegroundColor Cyan
exit $benchExit
