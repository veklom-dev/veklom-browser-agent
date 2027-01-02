# VEKLOM `RCPT-1413` System-Wide Transfer Spec (`veklom.iso05_iso06_target_index.v1`)

> **Human-facing by choice. Machine-native by default. Authority-bound by design.**

- **Audit Recording:** `RCPT-1413` (94 Bar, VCS `0.808`, Epoch `1413`)
- **Reference Implementation:** `bridge/src/iso05-iso06-target-gate.mjs`
- **Test Suite:** `bridge/test/iso05-iso06-target-gate.test.mjs`

## Core Invariant

Stop feeding agents bloated single-pass serialized state dumps (full DOM prose, raw OpenAPI blobs, unfiltered tool catalogs). Maintain two tiny, deterministic primitives across every VEKLOM surface (`browser`, `cli`, `mcp`, `api`, `subagent`):

1. **ISO-05 Compact Target / Capability Shard**
   - Fixed **64-byte** little-endian binary header (`ISO5`, schema v1) + bounded UTF-8 label metadata (`<= 64 B`, total `<= 128 B` per slot).
   - Fields: `domainCode`, `flags` (`interactive`, `mutable`, `cursorPointer`, `obfuscatedClass`), `slotId`, `epoch`, `kindHash`, `classHash`, `labelHash`, `semanticHash` (obfuscation-resilient), `handleHash`, `metaLength`.

2. **ISO-06 Kinetic Proofreading Pre-Dispatch Gate**
   - Immediately before any irreversible side effect (`click`, `fill`, CLI mutation, destructive MCP tool call, `POST/DELETE` API request, sub-agent delegation), re-encode the live target descriptor and verify against the indexed ISO-05 slot.
   - Any mismatch returns `{ ok: false, code: "ISO06_PROOFREAD_MISMATCH", action: "ABORT_AND_REINDEX", mismatches }`.
   - Under dynamic class obfuscation (`class="css-x9k2a"`), strict mode fails closed; `allowObfuscatedClassFallback: true` permits dispatch **only** when `domain`, `kind`, `interactive`, `mutable`, `cursorPointer`, `label`, and `epoch` remain identical.

## Cross-Surface Mapping

| Surface | `kind` | `authorityClass` | `interactive` / `mutable` | `label` |
|---|---|---|---|---|
| `browser` | `a`, `button`, `span` | DOM `class` (e.g. `alink`) | clickable / editable + `cursorPointer` | visible text |
| `cli` | `subcommand` | RBAC / flag scope | runnable / writes state | command verb |
| `mcp` | `tool` | `readOnly` / `destructive` | callable / side-effecting | tool name |
| `api` | `route` | HTTP method + path scope | callable / non-idempotent | summary label |
| `subagent` | `actor` | capability tier | invocable / write-enabled | role name |
