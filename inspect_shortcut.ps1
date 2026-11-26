$wsh = New-Object -ComObject WScript.Shell
$lnkPath = 'C:\Users\kotpe\Desktop\CraftSphere.lnk'
if (-not (Test-Path $lnkPath)) {
    $lnkPath = 'C:\Users\kotpe\OneDrive\Desktop\CraftSphere.lnk'
}

if (Test-Path $lnkPath) {
    $shortcut = $wsh.CreateShortcut($lnkPath)
    Write-Host "Shortcut Path: $lnkPath"
    Write-Host "Target: $($shortcut.TargetPath)"
    Write-Host "Arguments: $($shortcut.Arguments)"
    Write-Host "WorkingDirectory: $($shortcut.WorkingDirectory)"
    Write-Host "IconLocation: $($shortcut.IconLocation)"
} else {
    Write-Host "LNK NOT FOUND"
}
