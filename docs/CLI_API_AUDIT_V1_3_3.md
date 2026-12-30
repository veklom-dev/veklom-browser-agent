# VEKLOM Browser Agent (`vbridge`) — Commit-Pinned CLI & REST API Audit

- **Baseline Tag:** `v1.3.3-clean-checkout-repro` (`2844ea04db2aa535bb55667ba0c02568cd0b3335`)
- **CLI Version:** `vbridge 1.0.0` ([bridge/bin/vbridge.mjs](../bridge/bin/vbridge.mjs))
- **Source of Truth:** Direct extraction from `node bridge/bin/vbridge.mjs --help` and `bridge/src/server.mjs`

---

## 1. Verified CLI Commands & Flags (`vbridge`)

| Command | Purpose |
|---|---|
| `serve` | Run the daemon on `127.0.0.1` (default port `47821`) |
| `status` | Daemon, browser link, e-stop and policy summary |
| `tools` | List the canonical tool contract |
| `call <tool> [--args JSON]` | Call a tool (`--dry-run` to preview policy only) |
| `pair` | Print a one-time pairing code for the extension |
| `estop` \| `resume` | Engage / release the emergency stop (`resume` = operator) |
| `audit verify` \| `tail [-n N]` | Verify the hash-chained ledger / show recent entries |
| `config show` | Show config |
| `config roots add\|remove <dir>` | Manage allowed filesystem roots |
| `config exec allow\|deny <program>` | Manage exec allowlist |
| `config auto-approve add\|remove <browser_act:scroll\|browser_act:fill>` | Manage opt-in auto-approve |
| `mcp` | Run the MCP server on stdio (agent credential) |

- **Global options:** `--json`, `--dry-run`, `--home <dir>`, `--port <n>`, `-h` / `--help`
- **Exit codes:** `0` ok · `1` error · `2` usage/invalid · `3` auth · `4` denied · `5` e-stop · `6` unavailable · `7` timeout

---

## 2. Verified REST Endpoints (`bridge/src/server.mjs`)

### GET (17 routes)
- `GET /v1/health` (alias `/health`)
- `GET /v1/status`
- `GET /v1/tools`
- `GET /v1/approvals`
- `GET /v1/audit`
- `GET /v1/audit/verify`
- `GET /v1/dashboard` (alias `/dashboard`)
- `GET /v1/telemetry`
- `GET /v1/pipeline/status`
- `GET /v1/playbook/heartbeat`
- `GET /v1/skills/dag`
- `GET /v1/cartridges/status` (alias `/api/cartridges/status`)
- `GET /v1/fst/status` (alias `/api/fst/status`)
- `GET /v1/tapa/status` (alias `/api/tapa/status`)
- `GET /v1/iso/status` (alias `/iso/status`)
- `GET /v1/x402/pricing` (alias `/x402/pricing`)
- `GET /v1/google/callback`

### POST (10 routes)
- `POST /v1/tools/call`
- `POST /v1/estop`
- `POST /v1/resume`
- `POST /v1/pair`
- `POST /v1/pair/new`
- `POST /v1/authority/advance`
- `POST /v1/tapa/evaluate` (alias `/api/tapa/evaluate`)
- `POST /v1/x402/quote` (alias `/x402/quote`)
- `POST /v1/x402/meter` (alias `/x402/meter`)
- `POST /v1/google/auth-url`

---

## 3. Audit Gaps Still Open (Enterprise Release Program)
- OpenAPI 3.1 generated spec file (not yet emitted from `server.mjs`).
- Separate physical host reproduction of `v1.3.3-clean-checkout-repro`.
- External benchmark submissions (`ST-WebAgentBench`, `WebArena`).
- Formal SBOM, signed release binaries, security/legal/procurement reviews.
