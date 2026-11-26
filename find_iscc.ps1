$isccCandidates = @(
    "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
    "C:\Program Files\Inno Setup 6\ISCC.exe",
    "C:\Program Files (x86)\Inno Setup 5\ISCC.exe",
    (Get-Command iscc.exe -ErrorAction SilentlyContinue).Source
)
foreach ($c in $isccCandidates) {
    if ($c -and (Test-Path $c)) {
        Write-Host "FOUND_ISCC: $c"
    }
}
