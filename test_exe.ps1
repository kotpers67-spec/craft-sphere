$exe = 'F:\Projects\craft-sphere-rust\release\CraftSphere-win32-x64\CraftSphere.exe'
Write-Host "Target: $exe"
if (Test-Path $exe) {
    Write-Host "Executable exists and ready for launch."
}
