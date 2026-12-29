#!/usr/bin/env bash
# VEKLOM Universal Overlay — Apple macOS Native Setup (launchd ready)
set -euo pipefail
SIDECAR_URL="${1:-http://127.0.0.1:47821}"
echo "=== VEKLOM Native-State Overlay Check (macOS/Apple Silicon) ==="
curl -sf "$SIDECAR_URL/health" && echo " [OK] /health" || echo " [INFO] start sidecar: node bridge/bin/vbridge.mjs serve"
