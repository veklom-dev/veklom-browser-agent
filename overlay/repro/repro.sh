#!/usr/bin/env bash
# VEKLOM Native-State Overlay — Reproducible Verification Script (Linux / macOS / ChromeOS)
set -euo pipefail
REPRO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OVERLAY_ROOT="$(dirname "$REPRO_DIR")"
node --test "$OVERLAY_ROOT/sdk/ts/veklomNativeState.test.mjs" "$OVERLAY_ROOT/providers/adapters.test.mjs"
python3 -m unittest discover -s "$OVERLAY_ROOT/sdk/python" -v
(cd "$OVERLAY_ROOT/sdk/go" && go test -v ./...)
python3 "$REPRO_DIR/build_repro_packages.py" --verify
(cd "$OVERLAY_ROOT" && sha256sum -c "$REPRO_DIR/SHA256SUMS.txt")
echo "=== REPRO PASS (EXIT=0) ==="
