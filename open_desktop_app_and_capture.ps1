. 'C:\Users\kotpe\.gemini\config\plugins\computer-use\bin\computer-use.ps1'
Show-CuaOverlay -Message 'Развертывание десктопного приложения CraftSphere'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# 1. Сворачиваем или закрываем Chrome, который показывал localhost:3001
Get-Process -Name "chrome" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "*CraftSphere*" -or $_.MainWindowTitle -like "*3001*" } | Stop-Process -Force -ErrorAction SilentlyContinue

# 2. Перезапускаем electron в интерактивном режиме с чистым окном
Get-Process -Name "electron" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

$electronExe = 'F:\Projects\craft-sphere\packages\electron\node_modules\electron\dist\electron.exe'
$mainJs = 'F:\Projects\craft-sphere-rust\packages\electron\dist\main.js'

$proc = Start-Process -FilePath $electronExe -ArgumentList "`"$mainJs`"" -PassThru
Write-Host "Запущен Electron PID: $($proc.Id)"

# Ждем отрисовки окна
Start-Sleep -Seconds 4

# 3. Делаем снимок полного экрана
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bitmap = New-Object System.Drawing.Bitmap($screen.Width, $screen.Height)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.CopyFromScreen($screen.Location, [System.Drawing.Point]::Empty, $screen.Size)

$artifactPath = 'C:\Users\kotpe\.gemini\antigravity\brain\5ab16674-0f98-4423-b48a-8daa8958d50a\craftsphere_desktop_screen.png'
$bitmap.Save($artifactPath, [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose()
$bitmap.Dispose()

Hide-CuaOverlay
Write-Host "SCREENSHOT_SAVED: $artifactPath"
