# VGS-CI-001 Verification Summary

- **Repository:** `veklom-dev/veklom-browser-agent`
- **Branch:** `feat/api-gov-001`
- **Verified Commit:** `66cbd0a2bd0c17c29420462ab3532b93bb05b0d2`
- **Frozen Baseline:** `v1.3.3-clean-checkout-repro` (`2844ea04db2aa535bb55667ba0c02568cd0b3335`)
- **Windows Actions Run:** [`52654836728`](https://github.com/veklom-dev/veklom-browser-agent/actions/runs/52654836728) — `completed` / **`success`** (`windows-latest`)
- **Linux Actions Run:** [`52654836616`](https://github.com/veklom-dev/veklom-browser-agent/actions/runs/52654836616) — `completed` / **`success`** (`ubuntu-latest`)
- **Prior `e128133` Linux Run:** [`52653686047`](https://github.com/veklom-dev/veklom-browser-agent/actions/runs/52653686047) — `completed` / **`success`**
- **Action Supply-Chain Hardening:** Third-party GitHub Actions pinned to full commit SHAs (`actions/checkout`, `actions/setup-node`, `actions/upload-artifact`).
- **Release Decision:** `KEEP` for `feat/api-gov-001` (independent security certification: **NOT CLAIMED**).

## Open Items Before Production Merge
1. Close or formally resolve the skipped symlink/junction escape test in `bridge.test.mjs`.
2. Review the six non-bearer routes under adverse configurations.
3. Expand negative testing beyond missing-token parity (expired/revoked/wrong-scope credentials and role-abuse cases).
4. Complete independent security review.
