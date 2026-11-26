# Перезапуск бэкенда с обновленным кодом
$nodeProcs = Get-Process -Name "node" -ErrorAction SilentlyContinue
foreach ($p in $nodeProcs) {
    # Завершаем процесс бэкенда, держащий порт 3001
    try {
        $conns = Get-NetTCPConnection -OwningProcess $p.Id -LocalPort 3001 -ErrorAction SilentlyContinue
        if ($conns) {
            Write-Host "Killing old backend PID: $($p.Id)"
            Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        }
    } catch {}
}

Start-Sleep -Seconds 1

# Запуск обновленного бэкенда
Set-Location 'F:\Projects\craft-sphere-rust'
$backendProc = Start-Process -FilePath "node" -ArgumentList "packages/backend/dist/index.js" -PassThru
Write-Host "New Backend started with PID: $($backendProc.Id)"
Start-Sleep -Seconds 3

# Проверяем ответ /api/server/state
try {
    $state = Invoke-RestMethod -Uri "http://127.0.0.1:3001/api/server/state"
    Write-Host "STATE_SOFTWARE: $($state.software)"
    Write-Host "STATE_VERSION: $($state.version)"
} catch {
    Write-Host "Error connecting to backend: $_"
}

# Проверяем код комнаты в /api/tunnel/status
try {
    $tunnel = Invoke-RestMethod -Uri "http://127.0.0.1:3001/api/tunnel/status"
    Write-Host "ROOM_CODE: $($tunnel.p2pRoom.roomCode)"
} catch {
    Write-Host "Error connecting to tunnel status: $_"
}
