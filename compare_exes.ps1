$exe1 = 'F:\Projects\craft-sphere-rust\release\CraftSphere-win32-x64\CraftSphere.exe'
$exe2 = 'F:\Projects\craft-sphere\release\CraftSphere-win32-x64\CraftSphere.exe'

Write-Host "EXE1 (rust): $(Test-Path $exe1)"
if (Test-Path $exe1) {
    Get-Item $exe1 | Select-Object FullName, Length, LastWriteTime
}
Write-Host "EXE2 (orig): $(Test-Path $exe2)"
if (Test-Path $exe2) {
    Get-Item $exe2 | Select-Object FullName, Length, LastWriteTime
}
