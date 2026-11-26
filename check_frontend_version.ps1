Get-ChildItem -Path 'F:\Projects\craft-sphere-rust\packages\frontend\src' -Recurse -Include *.tsx,*.ts | Select-String '1.20.4' | Select-Object Path, LineNumber, Line
