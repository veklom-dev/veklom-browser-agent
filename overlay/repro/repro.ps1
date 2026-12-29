# VEKLOM Native-State Overlay — Reproducible Verification Script (Windows PowerShell 5.1+)
$ErrorActionPreference = 'Stop'
$reproDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$overlayRoot = Split-Path -Parent $reproDir

Write-Host '=== 1. Node TS SDK + AI Provider Adapters ===' -ForegroundColor Cyan
node --test "$overlayRoot\sdk\ts\veklomNativeState.test.mjs" "$overlayRoot\providers\adapters.test.mjs"
if ($LASTEXITCODE -ne 0) { throw "Node overlay tests failed ($LASTEXITCODE)" }

Write-Host '=== 2. Python Stdlib SDK ===' -ForegroundColor Cyan
python -m unittest discover -s "$overlayRoot\sdk\python" -v
if ($LASTEXITCODE -ne 0) { throw "Python SDK tests failed ($LASTEXITCODE)" }

Write-Host '=== 3. Go Stdlib SDK ===' -ForegroundColor Cyan
Push-Location "$overlayRoot\sdk\go"
try {
  go test -v ./...
  if ($LASTEXITCODE -ne 0) { throw "Go SDK tests failed ($LASTEXITCODE)" }
} finally { Pop-Location }

Write-Host '=== 4. Bit-for-Bit Deterministic Package Rebuild Check ===' -ForegroundColor Cyan
python (Join-Path $reproDir 'build_repro_packages.py') --verify
if ($LASTEXITCODE -ne 0) { throw "Bit-for-bit package verification failed ($LASTEXITCODE)" }

Write-Host '=== 5. SHA256SUMS.txt Verification ===' -ForegroundColor Cyan
$sumsFile = Join-Path $reproDir 'SHA256SUMS.txt'
if (Test-Path $sumsFile) {
  $bad = 0
  $checked = 0
  foreach ($line in Get-Content $sumsFile) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $parts = $line -split '\s+', 2
    $expected = $parts[0].ToLower()
    $rel = $parts[1].Trim().Replace('/', '\')
    $full = Join-Path $overlayRoot $rel
    if (-not (Test-Path $full)) { Write-Host "MISSING: $rel" -ForegroundColor Red; $bad++; continue }
    $got = (Get-FileHash $full -Algorithm SHA256).Hash.ToLower()
    if ($got -ne $expected) { Write-Host "MISMATCH: $rel" -ForegroundColor Red; $bad++; continue }
    $checked++
  }
  if ($bad -gt 0) { throw "SHA256SUMS verification failed: bad=$bad checked=$checked" }
  Write-Host "[OK] SHA256SUMS verified ($checked files, bad=0)" -ForegroundColor Green
}
Write-Host '=== REPRO PASS (EXIT=0) ===' -ForegroundColor Green
