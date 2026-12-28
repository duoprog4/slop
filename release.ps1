param(
  [ValidateSet("", "patch", "minor", "major")]
  [string]$Bump = "",
  [string]$Version = "",
  [string]$KeyPath = "",
  [string]$CrxUrl = "",
  [switch]$UpdateVaft,
  [switch]$SyncLocal
)

$ErrorActionPreference = "Stop"
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path

if ($UpdateVaft) {
  & (Join-Path $dir "update.ps1") -SyncLocal:$SyncLocal
}

$manifestPath = Join-Path $dir "manifest.json"
$manifest = Get-Content -Raw -Path $manifestPath | ConvertFrom-Json

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if ($Version) {
  $manifest.version = $Version
  [System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 10) + "`n", $utf8NoBom)
  Write-Host "Set manifest version to $Version"
} elseif ($Bump) {
  $parts = $manifest.version -split '\.' | ForEach-Object { [int]$_ }
  while ($parts.Count -lt 3) { $parts += 0 }
  switch ($Bump) {
    "major" { $parts[0]++; $parts[1] = 0; $parts[2] = 0 }
    "minor" { $parts[1]++; $parts[2] = 0 }
    "patch" { $parts[2]++ }
  }
  $newVer = "$($parts[0]).$($parts[1]).$($parts[2])"
  $manifest.version = $newVer
  [System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 10) + "`n", $utf8NoBom)
  Write-Host "Bumped manifest version to $newVer"
}

$pyArgs = @((Join-Path $dir "pack-crx.py"), "--src", $dir)
if ($KeyPath) { $pyArgs += @("--key", $KeyPath) }
if ($CrxUrl) { $pyArgs += @("--crx-url", $CrxUrl) }

python @pyArgs
if ($LASTEXITCODE -ne 0) {
  throw "pack-crx.py failed with exit code $LASTEXITCODE"
}

$distXml = Join-Path $dir "dist\updates.xml"
$rootXml = Join-Path $dir "updates.xml"
if (Test-Path $distXml) {
  Copy-Item -Force $distXml $rootXml
  Write-Host "Synced updates.xml to $rootXml"
}
