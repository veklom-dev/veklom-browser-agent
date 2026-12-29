# Unified Multi-Domain Agent Architecture (WebMCP · MCP · GetCLI · Memory Atlas · VNCI)

> **Canonical Date:** 2026-12-27  
> **Repository:** `veklom-browser-agent`  
> **Summary:** Extends the existing Three-Tier Command Operating Center and Five-Agent Fleet with **WebMCP** (`document.modelContext`), **GetCLI** (`--yes --json`), **Three-Tier Memory Atlas** (Core / Archival SQLite FTS5 / Recall + Execution Gate escrow), and the **Three-Tier Decision Authority Cascade**.

---

## 1. Five-Agent Layer & Protocol Mapping (Honest Status)

| Agent Role | Primary Domain | Interface / Protocol | Security Boundary | Status in Repo |
| :--- | :--- | :--- | :--- | :--- |
| **Supervisor Orchestrator** | Multi-Agent DAG | `bridge/src/command-center.mjs` | Task scope & graph state bounds | **IMPLEMENTED & TESTED** |
| **Browser Actuation** | Client Web Apps | `dom-engine.js` + `vdx002_browser_guard.py` (target: **WebMCP** `document.modelContext`) | Origin allowlist, `exposedTo`, `consequentialHint` / `untrustedContentHint` / `readOnlyHint` | **DOM/CDP LIVE**; WebMCP `PROPOSED` |
| **Protocol Integration** | External APIs & IPC | `bridge/src/mcp.mjs` (MCP `stdio` JSON-RPC 2.0) | Bearer token, strict JSON schema, `isError: true` domain errors | **IMPLEMENTED & TESTED** |
| **System CLI** | Environment & Tools | `bridge/bin/vbridge.mjs` (target: **GetCLI** `--yes --json`) | Command allowlist, scrubbed env, non-interactive JSON | **`vbridge` LIVE**; GetCLI `PROPOSED` |
| **Desktop / Hardware** | OS & Virtual Interfaces | `vdx/vdx001_2.py`, `vdx/vdx_vs2026_check.py` (VNCI) | Exact-only match, `VDX_STOP`, single-use permits, `V0–V3` | **IMPLEMENTED & TESTED** |

---

## 2. Three-Tier Decision Authority Cascade

| Tier | Scope | Human Oversight | Runtime Mechanism | Target Latency |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1 — Autonomous** | Read-only (`readOnlyHint`), schema checks, context reads | None | Allowlist & static policy | `< 3 ms` |
| **Tier 2 — Authorized** | Mutations (`consequentialHint`), installs, file writes | Explicit HITL approval | Single-use VEKLOM permit + lease check | Request-scoped |
| **Tier 3 — Forbidden** | Out-of-bounds, kernel edits, raw credential extraction | Hard block (no override) | Policy interception + `HTTP 423` E-Stop | `0 ms` (blocked) |

---

## 3. WebMCP Character Budget & Security Hints (Spec Target)

- **Tool name:** max `30` chars
- **Tool description:** max `500` chars
- **Parameter name:** max `30` chars; **description:** max `150` chars
- **Tool output:** max `1,500` chars (`1.5 KB`)
- **Hints:** `readOnlyHint` (Tier 1), `consequentialHint` (Tier 2 + VEKLOM permit), `untrustedContentHint` (tainted payload), `exposedTo` (explicit origin allowlist).

---

## 4. Three-Tier Memory Atlas (Local File I/O Spec)

- **Core Memory:** Immutable prompts & rules (read-only to agents).
- **Archival Memory:** Embedded SQLite + FTS5 with topic-key upserts, version history, conflict queue, and tombstones (no hard deletes).
- **Recall Memory:** Session-scoped working context within strict token budgets; purged after distillation.
- **Controls:** Cryptographically bound `tenant_id` scoping + **Execution Gate** escrow (file/memory writes commit only on verified task success).
