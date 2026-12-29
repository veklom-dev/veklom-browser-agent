# VEKLOM Browser Agent (VBA) — Two-Plane Immutable Audit Trail

- **Schema:** `veklom.vba_two_plane_audit.v1`
- **Parity Hash (matches machine JSON):** `3a0c7e41565ca9ac47d1073883d7c4f2131da72725afe97223fc48dd33231a09`
- **Chain Head:** `03484460957c5a305937faa43fafbaf05e0b7b304c27ec99e4a702f7ca46d038`
- **Records:** 6

> **Exact Parity Guarantee:** This human-readable report and [VBA_AUDIT_TRAIL.machine.json](./VBA_AUDIT_TRAIL.machine.json) are generated from the exact same ordered record array and share identical `parity_hash` (`3a0c7e41565ca9ac47d1073883d7c4f2131da72725afe97223fc48dd33231a09`).

## 1. The 5 Enterprise Questions

1. **What problem does this solve?** Autonomous agents execute real-world actions with ambient authority and zero cryptographic proof of authorization or tamper resistance.
2. **Who has it today?** Enterprise CISOs (Quebec Law 25 / HIPAA / SOC 2), high-throughput ops teams, and Physical AI / treasury automation teams.
3. **Why can't current tools solve it?** Prompt-only guardrails are bypassable; action caching (Stagehand/Skyvern) lacks independent pre-execution authority; cloud VLMs cost 2.4-5.0s per step.
4. **Why does VEKLOM solve it better?** Deterministic sub-12us pre-execution governance (RCPT-1425, CuP, HTTP 423 E-Stop), 5.76ms selective CDP deltas, and RCPT-1428 hash-chained evidence—100% offline-first.
5. **Why should enterprises care?** Zero model lock-in, independent trust plane ("AI reasons. VEKLOM governs. The runtime executes. Evidence verifies."), and verifiable auditability.

## 2. Coinbase Banker-Agent Parity Guardrails

- Isolated dedicated agent portfolio only (never main treasury)
- Mandatory `--dry-run` / `orders preview` before any order or conversion write
- Atomic USDC `max_amount` ceiling on every `x402` call (`1000000` = 1 USDC)
- Retained UUID `idempotency_key` reused across timeouts (zero double-pay)
- Runtime-env-only secrets + `GET /api/factory/estop` / `agent_controls_get` check before spend

## 3. Verified Proof Chain

| # | Artifact | Schema | Bytes | File SHA-256 | Chain Digest |
|---:|---|---|---:|---|---|
| 1 | `docs/incremental_abc_proof.json` | `veklom.incremental_abc_proof.v1` | 1109 | `d91619eff28e2d3d…` | `99e218be49d8850d…` |
| 2 | `docs/cup_policy_benchmark_proof.json` | `veklom.cup_policy_benchmark_proof.v1` | 3560 | `1e632d132f683455…` | `75b3abf2714a419e…` |
| 3 | `docs/cup_adversarial_tx_proof.json` | `veklom.cup_adversarial_tx_proof.v1` | 2811 | `48254737c73f508d…` | `724dcdc2b5e64280…` |
| 4 | `docs/rcpt_1428_matrix_proof.json` | `veklom.rcpt_1428_matrix.v1` | 1141 | `fb89611a9fad03e2…` | `a966fbdbcf8e764d…` |
| 5 | `docs/live_fst_browsergym_proof.json` | `veklom.live_fst_browsergym.v1` | 8318 | `a7c115afde43507a…` | `36a50b77601615c8…` |
| 6 | `docs/compile_once_replay_many_proof.json` | `veklom.compile_once_replay_many.v1` | 998 | `25d5bbeb8eb5350c…` | `03484460957c5a30…` |

*Note: Local SHA-256 hash chaining proves tamper-evidence relative to this manifest; it is not an external third-party audit or hardware root-of-trust attestation.*
