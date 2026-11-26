$backendUp = try { (Invoke-WebRequest -Uri 'http://127.0.0.1:3001/api/server/state' -TimeoutSec 2).StatusCode -eq 200 } catch { $false }
$electronProcs = @(Get-Process -Name 'electron' -ErrorAction SilentlyContinue).Count
Write-Host "BACKEND_UP: $backendUp"
Write-Host "ELECTRON_COUNT: $electronProcs"

if (-not $backendUp) {
    Write-Host "Starting backend..."
    Start-Process -FilePath "node" -ArgumentList "packages/backend/dist/index.js" -WorkingDirectory "F:\Projects\craft-sphere-rust"
    Start-Sleep -Seconds 2
}
