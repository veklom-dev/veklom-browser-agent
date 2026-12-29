#!/usr/bin/env bash
# VEKLOM Universal Overlay — Linux Native & Chromebook (Crostini) Setup
set -euo pipefail
SIDECAR_URL="${1:-http://127.0.0.1:47821}"
echo "=== VEKLOM Native-State Overlay Check (Linux/ChromeOS) ==="
curl -sf "$SIDECAR_URL/health" && echo " [OK] /health" || echo " [INFO] start sidecar: node bridge/bin/vbridge.mjs serve"
curl -sf "$SIDECAR_URL/v1/x402/pricing" && echo " [OK] /v1/x402/pricing" || true
