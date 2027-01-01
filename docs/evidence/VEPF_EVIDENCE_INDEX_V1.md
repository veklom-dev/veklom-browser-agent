# VEPF Evidence Index (v1)

**Authoritative `origin/main` Base:** `a3c224ce9360d7393d1d5fd21d0ed37d8ab9b034`  
**Status:** `CONSOLIDATED_INDEX` (`CAPPO` & production deployment: **`HOLD`**)

| Package | Classification | Artifacts / Notes |
|---|---|---|
| `VEKLOM-VEPF-reproduction` | `VERIFIED_LOCAL` | Independent adversarial reproduction that uncovered XFER-002 Unicode surrogate aliasing and FENCE-002 authority-binding gap (both fixed in `de1109d`). |
| `VEPF-FENCE-002 Starter Kit` | `EXPERIMENTAL` | PostgreSQL schema/plan (`GENERATED, UNEXECUTED` against Postgres). Local SQLite ACID equivalent (`bridge/src/vepf-fence-002-db.mjs`) verified with 24 concurrent OS processes, issuer isolation, and mid-tx crash recovery. |
| `VEKLOM-VEPF-LIFECYCLE-001/lifecycle` | `VERIFIED_LOCAL` (Reference) | Executed live end-to-end on `win32-x64` / `Node v22.23.5`: `node lifecycle.mjs --save fresh-result.json` (`exit 0`, `28/28 PASS`) + `node verify-artifact.mjs fresh-result.json` (`exit 0`, `PASS`). Original artifacts kept immutable. |

## Remaining External Gates
- Multi-host PostgreSQL TCP / network partition tests (`psql` not installed on local Windows host).
- Independent third-party external verifier and blinded domain holdout.
- Live CAPPO authorization integration (`HOLD`).
