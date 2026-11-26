. 'C:\Users\kotpe\.gemini\config\plugins\computer-use\bin\computer-use.ps1'

Show-CuaOverlay -Status 'Проверка обновленного интерфейса CraftSphere 2.0'

# 1. Завершаем старые процессы electron
Get-Process -Name "electron" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 800

# 2. Запускаем нативное приложение CraftSphere на рабочем столе пользователя
$electronExe = 'F:\Projects\craft-sphere\packages\electron\node_modules\electron\dist\electron.exe'
$mainJs = 'F:\Projects\craft-sphere-rust\packages\electron\dist\main.js'

$appCmd = "`"$electronExe`" `"$mainJs`""
$appPid = [Antigravity.ComputerUse.DesktopProcessLauncher]::LaunchApp($appCmd)
Write-Host "APP_LAUNCHED: PID=$appPid"

Start-Sleep -Seconds 4

# 3. Делаем снимок рабочего стола
$outPng = 'C:\Users\kotpe\.gemini\antigravity\brain\5ab16674-0f98-4423-b48a-8daa8958d50a\craftsphere_header_and_version_fixed.png'
$takeShotScript = 'C:\Users\kotpe\.gemini\antigravity\brain\5ab16674-0f98-4423-b48a-8daa8958d50a\take_shot.ps1'

$shotCmd = "powershell.exe -ExecutionPolicy Bypass -File `"$takeShotScript`" -OutFile `"$outPng`""
$shotPid = [Antigravity.ComputerUse.DesktopProcessLauncher]::LaunchApp($shotCmd)

Start-Sleep -Seconds 3
Hide-CuaOverlay

if (Test-Path $outPng) {
    $item = Get-Item $outPng
    Write-Host "SCREENSHOT_VERIFIED: $($item.FullName) ($($item.Length) bytes)"
} else {
    Write-Host "SCREENSHOT_FAILED"
}
