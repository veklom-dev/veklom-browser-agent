# VEKLOM Universal Overlay — Windows Native 1-Command Setup (PowerShell 5.1)
param([string]$SidecarUrl = 'http://127.0.0.1:47821')
Write-Host "=== VEKLOM Native-State Overlay Check (Windows) ===" -ForegroundColor Cyan
foreach ($u in @("$SidecarUrl/health", "$SidecarUrl/v1/x402/pricing")) {
  try {
    $r = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 5
    Write-Host "[OK] $u -> HTTP $($r.StatusCode)" -ForegroundColor Green
  } catch {
    Write-Host "[INFO] $u not running locally (start sidecar with: node bridge/bin/vbridge.mjs serve)" -ForegroundColor Yellow
  }
}
