# Скрипт гарантированного запуска нативного десктопного окна CraftSphere
$ErrorActionPreference = 'Continue'

Write-Host "== Запуск десктопного приложения CraftSphere =="

# 1. Проверяем / компилируем electron если нужно
Set-Location 'F:\Projects\craft-sphere-rust\packages\electron'
& npx tsc

# 2. Ищем исполняемый файл electron.exe
$electronExe = 'F:\Projects\craft-sphere\packages\electron\node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electronExe)) {
    $electronExe = 'F:\Projects\craft-sphere-rust\packages\electron\node_modules\electron\dist\electron.exe'
}
if (-not (Test-Path $electronExe)) {
    $electronExe = 'F:\Projects\craft-sphere\node_modules\electron\dist\electron.exe'
}

$mainJs = 'F:\Projects\craft-sphere-rust\packages\electron\dist\main.js'

Write-Host "Electron: $electronExe"
Write-Host "Main JS: $mainJs"

# Завершаем старые процессы electron, если висят без окна
Get-Process -Name 'electron' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 800

# Запускаем десктопное приложение
$proc = Start-Process -FilePath $electronExe -ArgumentList "`"$mainJs`"" -PassThru

Write-Host "Процесс запущен с PID: $($proc.Id)"
Start-Sleep -Seconds 3

# Проверяем окно
$foundProc = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
Write-Host "PID: $($foundProc.Id), WindowHandle: $($foundProc.MainWindowHandle), WindowTitle: $($foundProc.MainWindowTitle)"
