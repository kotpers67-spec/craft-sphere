Get-ChildItem -Path 'F:\Projects\craft-sphere-rust\packages' -Recurse -Include *.ts,*.tsx -Exclude dist | Select-String 'MINE-' | Select-Object Path, LineNumber, Line
