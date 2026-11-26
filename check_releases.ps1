if (Test-Path 'F:\Projects\craft-sphere\release') {
    Get-ChildItem 'F:\Projects\craft-sphere\release' -Recurse -Depth 2 | Select-Object FullName
}
if (Test-Path 'F:\Projects\craft-sphere-rust\release') {
    Get-ChildItem 'F:\Projects\craft-sphere-rust\release' -Recurse -Depth 2 | Select-Object FullName
}
