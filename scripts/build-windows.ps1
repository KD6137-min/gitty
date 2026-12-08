param([switch]$SkipRuntime, [switch]$SkipTests)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
if (-not $SkipRuntime) { & "$PSScriptRoot\fetch-node.ps1" }
. "$PSScriptRoot\windows-env.ps1"
# Windows PowerShell 5 treats redirected native stderr as ErrorRecords.
$ErrorActionPreference = 'Continue'
if (-not (Test-Path 'node_modules\@tauri-apps\cli\tauri.js')) {
    & npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
}
if (-not $SkipTests) {
    & node.exe --test tests/*.test.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Node tests failed' }
    & cargo.exe test --release --locked --manifest-path src-tauri/Cargo.toml --features tray
    if ($LASTEXITCODE -ne 0) { throw 'Native tests failed' }
}
& npm.cmd run tauri:build -- -- --locked
if ($LASTEXITCODE -ne 0) { throw 'Windows build failed' }
$ErrorActionPreference = 'Stop'
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$out = Join-Path $root "artifacts\windows-$version"
New-Item -ItemType Directory -Force $out | Out-Null
$bundles = @(Get-ChildItem src-tauri\target\release\bundle -Recurse -File | Where-Object {
    $_.Extension -in '.exe','.msi' -and $_.Name -like "Gitty_${version}_*"
})
if ($bundles.Count -lt 2) { throw 'Expected both NSIS and MSI installers' }
foreach ($bundle in $bundles) { Copy-Item -LiteralPath $bundle.FullName -Destination $out -Force }
Copy-Item -LiteralPath "docs\windows-$version.md" -Destination (Join-Path $out 'README-Windows.md') -Force
Get-ChildItem -LiteralPath $out -File | Where-Object { $_.Extension -in '.exe','.msi' } | ForEach-Object {
    '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant(), $_.Name
} | Set-Content (Join-Path $out 'SHA256SUMS.txt') -Encoding ASCII
Write-Output "Windows release artifacts: $out"
