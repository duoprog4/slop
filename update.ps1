param(
  [switch]$SyncLocal
)

$ErrorActionPreference = "Stop"
$dst = Split-Path -Parent $MyInvocation.MyCommand.Path
$vaftPath = Join-Path $dst "twitch-vaft.js"
$vaftUrl = "https://raw.githubusercontent.com/xBandaku/TwitchAdSolutions/master/vaft/vaft.user.js"

function Get-UserscriptVersion {
  param([string]$Text)
  $m = [regex]::Match($Text.Substring(0, [Math]::Min($Text.Length, 4096)), '//\s*@version\s+(\S+)')
  if ($m.Success) { return $m.Groups[1].Value }
  return $null
}

$oldVersion = if (Test-Path $vaftPath) {
  Get-UserscriptVersion (Get-Content -Raw -Path $vaftPath)
} else {
  $null
}

Write-Host "Checking Twitch vaft update from $vaftUrl ..."
$tmp = Join-Path $dst "twitch-vaft.js.tmp"
try {
  Invoke-WebRequest -Uri $vaftUrl -OutFile $tmp -UseBasicParsing
  $newText = Get-Content -Raw -Path $tmp
  if ($newText -notmatch '//\s*==UserScript==') {
    throw "Downloaded file does not look like a valid userscript."
  }
  $newVersion = Get-UserscriptVersion $newText
  if (-not $newVersion) {
    throw "Could not read @version from downloaded vaft.user.js."
  }

  Move-Item -Force $tmp $vaftPath
  if ($oldVersion -and $oldVersion -eq $newVersion) {
    Write-Host "twitch-vaft.js is already up to date (v$newVersion)."
  } else {
    $fromLabel = if ($oldVersion) { "v$oldVersion" } else { "unknown" }
    Write-Host "Updated twitch-vaft.js: $fromLabel -> v$newVersion"
  }
} finally {
  if (Test-Path $tmp) {
    Remove-Item -Force $tmp -ErrorAction SilentlyContinue
  }
}

if ($SyncLocal) {
  $tb = Join-Path $env:LOCALAPPDATA "terminalbrowser\userscripts"
  $ytSrc = Join-Path $tb "youtube-json-prune.js"
  if (Test-Path $ytSrc) {
    Copy-Item -Force $ytSrc (Join-Path $dst "youtube-json-prune.js")
    Write-Host "Synced youtube-json-prune.js from terminal-browse."
  } else {
    Write-Host "Local terminal-browse youtube-json-prune.js not found; skipped."
  }
}

Write-Host "Reload the extension in helium://extensions to apply changes."
