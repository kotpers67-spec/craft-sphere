Get-Process | Where-Object { $_.ProcessName -like "*electron*" -or $_.ProcessName -like "*node*" } | Select-Object Id, ProcessName, MainWindowTitle, MainWindowHandle
