#Requires -Version 5.1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $PSScriptRoot 'wasapi-loopback.cpp'
$out = Join-Path $PSScriptRoot 'wasapi-loopback.exe'

if (Get-Process wasapi-loopback -ErrorAction SilentlyContinue) {
  throw 'Stop NotchLyrics / wasapi-loopback.exe before rebuilding.'
}

$cl = Get-Command cl.exe -ErrorAction SilentlyContinue
if ($cl) {
  & cl.exe /O2 $src /Fe:$out ole32.lib uuid.lib
} else {
  $gpp = Get-Command g++.exe -ErrorAction SilentlyContinue
  if (-not $gpp) { throw 'No C++ compiler found. Install MSVC Build Tools or MinGW-w64.' }
  & $gpp.Source -O2 -std=c++17 $src -o $out -lole32 -luuid
}

if (-not (Test-Path $out)) { throw 'Build failed' }
Write-Host "Built $out"
