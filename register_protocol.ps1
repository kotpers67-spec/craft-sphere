$protocol = 'craft-sphere'
$exePath = 'F:\Projects\craft-sphere-rust\release\CraftSphere-win32-x64\CraftSphere.exe'
if (-not (Test-Path $exePath)) {
    $exePath = 'F:\Projects\craft-sphere\packages\electron\node_modules\electron\dist\electron.exe'
}

$regPath = "HKCU:\Software\Classes\$protocol"
New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name '(default)' -Value "URL:$protocol"
Set-ItemProperty -Path $regPath -Name 'URL Protocol' -Value ''

$cmdPath = "$regPath\shell\open\command"
New-Item -Path $cmdPath -Force | Out-Null

if ($exePath.EndsWith('CraftSphere.exe')) {
    $cmd = "`"$exePath`" `"%1`""
} else {
    $mainJs = 'F:\Projects\craft-sphere-rust\packages\electron\dist\main.js'
    $cmd = "`"$exePath`" `"$mainJs`" `"%1`""
}

Set-ItemProperty -Path $cmdPath -Name '(default)' -Value $cmd
Write-Host "REGISTRY_PROTOCOL_UPDATED: $cmd"
