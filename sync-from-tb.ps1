$ErrorActionPreference = "Stop"
$dst = Split-Path -Parent $MyInvocation.MyCommand.Path
$tb  = Join-Path $env:LOCALAPPDATA "terminalbrowser\userscripts"

Copy-Item -Force (Join-Path $tb "twitch-vaft.js")         (Join-Path $dst "twitch-vaft.js")
Copy-Item -Force (Join-Path $tb "youtube-json-prune.js")  (Join-Path $dst "youtube-json-prune.js")

Write-Host "Synced twitch-vaft.js and youtube-json-prune.js into $dst"
Write-Host "Reload the extension in helium://extensions to pick up changes."
