<#
.SYNOPSIS
    Скрипт сборки Rust-ядра и дистрибутива CraftSphere.
#>

[CmdletBinding()]
param(
    [switch]$SkipTests,
    [switch]$Clean
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = (Resolve-Path (Join-Path $ScriptDir "..")).Path

$RustCoreDir  = Join-Path $ProjectRoot "packages\rust-core"
$CargoToml    = Join-Path $RustCoreDir "Cargo.toml"
$BackendDir   = Join-Path $ProjectRoot "packages\backend"
$AssetsBinDir = Join-Path $ProjectRoot "assets\bin"
$RustCoreBin  = Join-Path $RustCoreDir "bin"

Write-Host "`n==================================================" -ForegroundColor Cyan
Write-Host "   CraftSphere: Сборка Rust-компонентов" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan

# ---------------------------------------------------------------------------
# Шаг 1 из 4: Проверка Rust toolchain
# ---------------------------------------------------------------------------
Write-Host "`n[1/4] Проверка окружения Rust..." -ForegroundColor Yellow

$CargoCmd = Get-Command cargo -ErrorAction SilentlyContinue
if (-not $CargoCmd) {
    Write-Host "ОШИБКА: Cargo не найден в системной переменной PATH." -ForegroundColor Red
    exit 1
}

$cargoVersion = & cargo --version 2>&1
$rustcVersion = & rustc --version 2>&1
Write-Host "  ✓ Cargo: $cargoVersion" -ForegroundColor Green
Write-Host "  ✓ Rustc: $rustcVersion" -ForegroundColor Green

if (-not (Test-Path $CargoToml)) {
    Write-Host "ОШИБКА: Файл манифеста не найден: $CargoToml" -ForegroundColor Red
    exit 1
}

if ($Clean) {
    Write-Host "`nОчистка предыдущей сборки (cargo clean)..." -ForegroundColor Yellow
    & cargo clean --manifest-path $CargoToml
}

# ---------------------------------------------------------------------------
# Шаг 2 из 4: Компиляция packages/rust-core
# ---------------------------------------------------------------------------
Write-Host "`n[2/4] Компиляция packages/rust-core (release)..." -ForegroundColor Yellow

$buildStopwatch = [System.Diagnostics.Stopwatch]::StartNew()

& cargo build --release --manifest-path $CargoToml
if ($LASTEXITCODE -ne 0) {
    $buildStopwatch.Stop()
    Write-Host "`nОШИБКА: Сборка завершилась с ошибкой (код возврата: $LASTEXITCODE)." -ForegroundColor Red
    exit $LASTEXITCODE
}

$buildStopwatch.Stop()
$buildTimeSec = [math]::Round($buildStopwatch.Elapsed.TotalSeconds, 2)
Write-Host "  ✓ Компиляция успешно завершена за $buildTimeSec с" -ForegroundColor Green

# ---------------------------------------------------------------------------
# Шаг 3 из 4: Копирование и валидация бинарных артефактов
# ---------------------------------------------------------------------------
Write-Host "`n[3/4] Распределение бинарных артефактов..." -ForegroundColor Yellow

$TargetCandidates = @(
    (Join-Path $ProjectRoot "target\release"),
    (Join-Path $RustCoreDir "target\release")
)

$ReleaseDir = $null
foreach ($dir in $TargetCandidates) {
    if (Test-Path $dir) {
        $ReleaseDir = $dir
        break
    }
}

if (-not $ReleaseDir) {
    Write-Host "ОШИБКА: Каталог target/release не найден." -ForegroundColor Red
    exit 1
}

$DllNames = @("craft-sphere-rust.dll", "craft_sphere_rust.dll")
$FoundDll = $null
foreach ($name in $DllNames) {
    $dllPath = Join-Path $ReleaseDir $name
    if (Test-Path $dllPath) {
        $FoundDll = $dllPath
        break
    }
}

$CliNames = @("craft-sphere-cli.exe", "craft_sphere_cli.exe")
$FoundCli = $null
foreach ($name in $CliNames) {
    $cliPath = Join-Path $ReleaseDir $name
    if (Test-Path $cliPath) {
        $FoundCli = $cliPath
        break
    }
}

$dirsToCreate = @($BackendDir, $RustCoreBin, $AssetsBinDir)
foreach ($d in $dirsToCreate) {
    if (-not (Test-Path $d)) {
        New-Item -ItemType Directory -Path $d -Force | Out-Null
    }
}

if ($FoundDll) {
    $DstNodeCore = Join-Path $RustCoreDir "craft-sphere-rust.node"
    $DstNodeBack = Join-Path $BackendDir  "craft-sphere-rust.node"
    Copy-Item -Path $FoundDll -Destination $DstNodeCore -Force
    Copy-Item -Path $FoundDll -Destination $DstNodeBack -Force
    Write-Host "  ✓ Node-аддон скопирован в packages/rust-core и packages/backend" -ForegroundColor Green
}

if ($FoundCli) {
    $DstCliCore = Join-Path $RustCoreBin  "craft-sphere-cli.exe"
    $DstCliAssets = Join-Path $AssetsBinDir "craft-sphere-cli.exe"
    Copy-Item -Path $FoundCli -Destination $DstCliCore -Force
    Copy-Item -Path $FoundCli -Destination $DstCliAssets -Force
    Write-Host "  ✓ CLI-утилита скопирована в packages/rust-core/bin и assets/bin" -ForegroundColor Green
}

# ---------------------------------------------------------------------------
# Шаг 4 из 4: Юнит-тестирование
# ---------------------------------------------------------------------------
if ($SkipTests) {
    Write-Host "`n[4/4] Запуск юнит-тестов пропущен (-SkipTests)." -ForegroundColor DarkGray
} else {
    Write-Host "`n[4/4] Запуск юнит-тестов (release)..." -ForegroundColor Yellow

    $testStopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    $testOutput = & cargo test --release --manifest-path $CargoToml 2>&1
    $testExitCode = $LASTEXITCODE
    $testStopwatch.Stop()
    $testTimeSec = [math]::Round($testStopwatch.Elapsed.TotalSeconds, 2)

    $summaryLines = $testOutput | Where-Object { $_ -match "test result:" }

    if ($testExitCode -ne 0) {
        Write-Host "`nОШИБКА: Юнит-тесты не пройдены (код: $testExitCode)." -ForegroundColor Red
        exit $testExitCode
    }

    if ($summaryLines) {
        foreach ($line in $summaryLines) {
            Write-Host "  ✓ $line" -ForegroundColor Green
        }
    } else {
        Write-Host "  ✓ Тесты успешно выполнены за $testTimeSec с" -ForegroundColor Green
    }
}

Write-Host "`n--------------------------------------------------" -ForegroundColor Cyan
Write-Host "✓ Полный цикл сборки и тестов CraftSphere завершен!" -ForegroundColor Green
Write-Host "--------------------------------------------------`n" -ForegroundColor Cyan
