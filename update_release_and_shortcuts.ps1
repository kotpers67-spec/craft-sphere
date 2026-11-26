# 1. Синхронизируем собранный фронтенд, бэкенд и электрон в папку release
$appDir = 'F:\Projects\craft-sphere-rust\release\CraftSphere-win32-x64\resources\app'

Write-Host "Обновление файлов в релизной сборке: $appDir"
Copy-Item -Path 'F:\Projects\craft-sphere-rust\packages\frontend\dist\*' -Destination "$appDir\frontend\dist" -Recurse -Force
Copy-Item -Path 'F:\Projects\craft-sphere-rust\packages\backend\dist\*' -Destination "$appDir\backend\dist" -Recurse -Force
Copy-Item -Path 'F:\Projects\craft-sphere-rust\packages\electron\dist\*' -Destination "$appDir\electron\dist" -Recurse -Force

# Синхронизируем server конфиг
Copy-Item -Path 'F:\Projects\craft-sphere-rust\server\craftsphere-server.json' -Destination 'F:\Projects\craft-sphere-rust\release\CraftSphere-win32-x64\server\craftsphere-server.json' -Force

# 2. Копируем установщик в папку release rust-проекта
if (Test-Path 'F:\Projects\craft-sphere\release\CraftSphere-Setup-1.2.0.exe') {
    Copy-Item 'F:\Projects\craft-sphere\release\CraftSphere-Setup-1.2.0.exe' 'F:\Projects\craft-sphere-rust\release\CraftSphere-Setup-1.2.0.exe' -Force
    Write-Host "Установщик скопирован в: F:\Projects\craft-sphere-rust\release\CraftSphere-Setup-1.2.0.exe"
}

# 3. Создаем и обновляем ярлыки на рабочем столе
$wsh = New-Object -ComObject WScript.Shell
$desktopDirs = @('C:\Users\kotpe\Desktop', 'C:\Users\kotpe\OneDrive\Desktop')

$targetExe = 'F:\Projects\craft-sphere-rust\release\CraftSphere-win32-x64\CraftSphere.exe'
$installerExe = 'F:\Projects\craft-sphere-rust\release\CraftSphere-Setup-1.2.0.exe'
$iconPath = 'F:\Projects\craft-sphere-rust\assets\icon.ico'

foreach ($desk in $desktopDirs) {
    if (Test-Path $desk) {
        # Ярлык приложения
        $appLnk = Join-Path $desk "CraftSphere.lnk"
        $s1 = $wsh.CreateShortcut($appLnk)
        $s1.TargetPath = $targetExe
        $s1.WorkingDirectory = (Split-Path -Parent $targetExe)
        $s1.IconLocation = "$iconPath,0"
        $s1.Description = "CraftSphere 2.0 — Minecraft Server Studio (Rust & Paper 1.20.4)"
        $s1.Save()
        Write-Host "Ярлык приложения сохранен: $appLnk"

        # Ярлык установщика
        $instLnk = Join-Path $desk "Установщик CraftSphere.lnk"
        $s2 = $wsh.CreateShortcut($instLnk)
        $s2.TargetPath = $installerExe
        $s2.WorkingDirectory = (Split-Path -Parent $installerExe)
        $s2.IconLocation = "$iconPath,0"
        $s2.Description = "Установщик CraftSphere (Setup 1.2.0)"
        $s2.Save()
        Write-Host "Ярлык установщика сохранен: $instLnk"
    }
}
