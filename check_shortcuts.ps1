$desktops = @('C:\Users\kotpe\Desktop', 'C:\Users\kotpe\OneDrive\Desktop')
foreach ($d in $desktops) {
    if (Test-Path $d) {
        Write-Host "--- Scanning $d ---"
        Get-ChildItem -Path $d -Filter '*CraftSphere*' -ErrorAction SilentlyContinue | Select-Object Name, FullName
    }
}
