$ErrorActionPreference = 'Stop'
Set-Location 'F:\Projects\craft-sphere-rust'

function Assert-LastExitCode($StepName) {
  if ($LASTEXITCODE -ne 0) {
    throw "Ошибка на этапе: $StepName (exit code $LASTEXITCODE)"
  }
}

Write-Host "== 0. Сборка shared =="
Set-Location 'F:\Projects\craft-sphere-rust\packages\shared'
& npm run build
Assert-LastExitCode "shared build"

Write-Host "== 1. Сборка backend =="
Set-Location 'F:\Projects\craft-sphere-rust\packages\backend'
& npx tsc
Assert-LastExitCode "backend tsc"

Write-Host "== 2. Сборка frontend =="
Set-Location 'F:\Projects\craft-sphere-rust\packages\frontend'
& npm run build
Assert-LastExitCode "frontend build"

Write-Host "== 3. Сборка electron =="
Set-Location 'F:\Projects\craft-sphere-rust\packages\electron'
& npx tsc
Assert-LastExitCode "electron tsc"

Write-Host "== 4. Синхронизация файлов в release\CraftSphere-win32-x64 =="
$releaseDir = 'F:\Projects\craft-sphere-rust\release\CraftSphere-win32-x64'
$appDir = "$releaseDir\resources\app"

Copy-Item -Path 'F:\Projects\craft-sphere-rust\packages\shared\dist\*' -Destination "$appDir\node_modules\@craft-sphere\shared\dist" -Recurse -Force
Copy-Item -Path 'F:\Projects\craft-sphere-rust\packages\frontend\dist\*' -Destination "$appDir\frontend\dist" -Recurse -Force
Copy-Item -Path 'F:\Projects\craft-sphere-rust\packages\backend\dist\*' -Destination "$appDir\backend\dist" -Recurse -Force
Copy-Item -Path 'F:\Projects\craft-sphere-rust\packages\electron\dist\*' -Destination "$appDir\electron\dist" -Recurse -Force

Write-Host "== 5. Синхронизация нативных бинарников и утилит =="
$rustNode = 'F:\Projects\craft-sphere-rust\packages\rust-core\craft-sphere-rust.node'
if (Test-Path $rustNode) {
  Copy-Item -Path $rustNode -Destination "$appDir\backend\dist\craft-sphere-rust.node" -Force
  Copy-Item -Path $rustNode -Destination 'F:\Projects\craft-sphere-rust\packages\backend\craft-sphere-rust.node' -Force
}

$rustCli = 'F:\Projects\craft-sphere-rust\packages\rust-core\target\release\craft-sphere-cli.exe'
if (Test-Path $rustCli) {
  Copy-Item -Path $rustCli -Destination "$appDir\backend\dist\craft-sphere-cli.exe" -Force
  Copy-Item -Path $rustCli -Destination "$appDir\assets\bin\craft-sphere-cli.exe" -Force
  Copy-Item -Path $rustCli -Destination 'F:\Projects\craft-sphere-rust\packages\backend\bin\craft-sphere-cli.exe' -Force
}

$playitExe = "$appDir\assets\bin\playit.exe"
if (Test-Path $playitExe) {
  New-Item -ItemType Directory -Path "$releaseDir\assets\bin" -Force | Out-Null
  Copy-Item -Path $playitExe -Destination "$releaseDir\assets\bin\playit.exe" -Force
}

Write-Host "== 6. Обновление серверного конфига =="
Copy-Item -Path 'F:\Projects\craft-sphere-rust\server\craftsphere-server.json' -Destination "$releaseDir\server\craftsphere-server.json" -Force
Copy-Item -Path 'F:\Projects\craft-sphere-rust\server\version_history.json' -Destination "$releaseDir\server\version_history.json" -Force

Write-Host "== Сборка и синхронизация завершена успешно! =="
