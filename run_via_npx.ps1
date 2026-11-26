Set-Location 'F:\Projects\craft-sphere-rust\packages\electron'
$env:ELECTRON_ENABLE_LOGGING = "1"
$env:ELECTRON_ENABLE_STACK_DUMPING = "1"
npx electron . --enable-logging 2>&1
