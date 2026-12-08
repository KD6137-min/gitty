# Dot-source this file from the repository root to use the local Windows toolchain.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
    $node = Join-Path $root 'downloads\runtime\node-v24.23.0-win-x64'
    if (Test-Path -LiteralPath (Join-Path $node 'node.exe')) { $env:PATH = "$node;$env:PATH" }
}
if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw 'Install Node.js 24 LTS, or run scripts/fetch-node.ps1 first.' }
if (Test-Path -LiteralPath (Join-Path $root '.tools\cargo\bin\cargo.exe')) {
    $env:CARGO_HOME = Join-Path $root '.tools\cargo'
    $env:RUSTUP_HOME = Join-Path $root '.tools\rustup'
    $env:PATH = "$env:CARGO_HOME\bin;$env:PATH"
}
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = Join-Path $root '.tools\vs'
if (-not (Test-Path "$vs\Common7\Tools\VsDevCmd.bat") -and (Test-Path $vswhere)) {
    $vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
}
if (-not $vs -or -not (Test-Path "$vs\Common7\Tools\VsDevCmd.bat")) { throw 'Install Visual Studio C++ Build Tools with Windows SDK first.' }
# cmd only prints the official build environment; all filesystem work stays in PowerShell.
& $env:ComSpec /d /s /c "`"`"$vs\Common7\Tools\VsDevCmd.bat`" -no_logo -arch=x64 -host_arch=x64 >nul && set`"" | ForEach-Object {
    if ($_ -match '^([^=]+)=(.*)$') { [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process') }
}
if ($LASTEXITCODE -ne 0) { throw 'MSVC environment setup failed' }
