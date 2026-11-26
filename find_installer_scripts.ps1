Get-ChildItem 'F:\Projects\craft-sphere', 'F:\Projects\craft-sphere-rust' -Filter "*setup*" -Recurse -Depth 3 -ErrorAction SilentlyContinue | Select-Object FullName
Get-ChildItem 'F:\Projects\craft-sphere', 'F:\Projects\craft-sphere-rust' -Filter "*iss" -Recurse -Depth 3 -ErrorAction SilentlyContinue | Select-Object FullName
Get-ChildItem 'F:\Projects\craft-sphere', 'F:\Projects\craft-sphere-rust' -Filter "*installer*" -Recurse -Depth 3 -ErrorAction SilentlyContinue | Select-Object FullName
Get-ChildItem 'F:\Projects\craft-sphere', 'F:\Projects\craft-sphere-rust' -Filter "*packag*" -Recurse -Depth 3 -ErrorAction SilentlyContinue | Select-Object FullName
