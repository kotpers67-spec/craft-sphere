Get-Process -Name "*electron*" -ErrorAction SilentlyContinue | Format-List Id, ProcessName, MainWindowHandle, MainWindowTitle, Path
