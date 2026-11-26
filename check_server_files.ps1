Get-ChildItem 'F:\Projects\craft-sphere-rust\server' | Select-Object Name, Length, LastWriteTime
Get-Content 'F:\Projects\craft-sphere-rust\server\craftsphere-server.json' -ErrorAction SilentlyContinue
Get-Content 'F:\Projects\craft-sphere-rust\server\version_history.json' -ErrorAction SilentlyContinue
