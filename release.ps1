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

if ($Version) {
  $manifest.version = $Version
  $manifest | ConvertTo-Json -Depth 10 | Set-Content -Path $manifestPath -Encoding UTF8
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
  $manifest | ConvertTo-Json -Depth 10 | Set-Content -Path $manifestPath -Encoding UTF8
  Write-Host "Bumped manifest version to $newVer"
}

$pyArgs = @((Join-Path $dir "pack-crx.py"), "--src", $dir)
if ($KeyPath) { $pyArgs += @("--key", $KeyPath) }
if ($CrxUrl) { $pyArgs += @("--crx-url", $CrxUrl) }

python @pyArgs
if ($LASTEXITCODE -ne 0) {
  throw "pack-crx.py failed with exit code $LASTEXITCODE"
}
