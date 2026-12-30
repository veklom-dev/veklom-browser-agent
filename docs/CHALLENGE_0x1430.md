# Challenge 0x1430 — Optional Verification Challenge

> **Read the evidence first.** Nothing in this document blocks access to VEKLOM's architecture, tests, CI results, or known limitations. Start with:
> - [`VGS-API-001`](security/VGS-API-001.md) — Runtime Authority & API Contract Integrity
> - [`VGS-ADAPTER-001`](security/VGS-ADAPTER-001.md) — Adapter Security Checklist
> - [`N8N_ALIGNMENT_2026_12_30.md`](N8N_ALIGNMENT_2026_12_30.md) — August 2026 vs. December 2026 Delta

---

## For Engineers Who Looked Deeper

Most demos show the happy path. If you want to test whether `FileLockedN8nAdapter` holds up under real contention:

```bash
node --test bridge/test/n8n-conc-001.test.mjs
```

### Try to Break It
1. **Race the lock:** Spawn `20+` concurrent OS processes sharing the same `stateDir` and the same `token`. Exactly `1` should return `200 SATISFIED`; every other process must return `409 TOKEN_REPLAY` or fail closed with `503 LOCK_TIMEOUT`.
2. **Flip a byte:** Modify any field of any receipt inside `n8n-state.json` and call `adapter.verifyChain()`. It must return `false`.
3. **Kill mid-lock:** Simulate a crashed worker leaving `n8n-state.lock` behind. Notice we intentionally refuse blind PID-liveness deletion (to avoid PID-reuse races), so subsequent callers fail closed with `503 LOCK_TIMEOUT`.

### Found a Real Bug?
Report reproducible findings (commit SHA, OS, Node version, exact command, and minimal repro) to `security@veklom.com`.

*Core rule: No puzzle, no gatekeeping, no hidden flaws — just code you can challenge.*
