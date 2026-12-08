param([string]$Version = '24.23.0')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path $PSScriptRoot -Parent
$cache = Join-Path $root 'downloads\runtime'
$dest = Join-Path $root 'src-tauri\binaries'
New-Item -ItemType Directory -Force $cache,$dest | Out-Null
$archive = "node-v$Version-win-x64.zip"
$base = "https://nodejs.org/dist/v$Version"
$hashFile = Join-Path $cache "SHASUMS256-v$Version.txt"
Invoke-WebRequest -UseBasicParsing "$base/SHASUMS256.txt" -OutFile $hashFile
$entry = Get-Content $hashFile | Where-Object { $_ -match ('\s+' + [regex]::Escape($archive) + '$') }
if (-not $entry) { throw "No official SHA256 for $archive" }
$expected = ($entry -split '\s+')[0]
$zip = Join-Path $cache $archive
if (-not (Test-Path -LiteralPath $zip) -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $expected) {
    Invoke-WebRequest -UseBasicParsing "$base/$archive" -OutFile $zip
}
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $expected) { throw 'Node archive checksum mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath $cache -Force
$nodeDir = Join-Path $cache "node-v$Version-win-x64"
Copy-Item -LiteralPath (Join-Path $nodeDir 'node.exe') -Destination (Join-Path $dest 'gitty-node-x86_64-pc-windows-msvc.exe') -Force
Copy-Item -LiteralPath (Join-Path $nodeDir 'LICENSE') -Destination (Join-Path $dest 'NODE-LICENSE.txt') -Force
& (Join-Path $dest 'gitty-node-x86_64-pc-windows-msvc.exe') --version
if ($LASTEXITCODE -ne 0) { throw 'Node sidecar verification failed' }
Write-Output "Verified official Node archive SHA256: $expected"
