# Security Policy — VEKLOM Browser Agent (`VKLM-BROWSER-001`)

## Reporting Vulnerabilities
Do not open public issues for exploitable vulnerabilities. Report privately to `security@veklom.com` (cc `anthony@veklom.com`).

## Controls & Boundaries
- Local loopback daemon (`127.0.0.1:47821`) only; never bound to `0.0.0.0`.
- Two-tier Bearer RBAC (`operator` vs. `agent`); agents cannot self-approve or release `HTTP 423` E-Stop.
- Fail-closed guards: `RCPT-1425` input binding verification, `RCPT-1426` self-state protection (`R-1426-STATIC-RO`), `RCPT-1427` visual entropy gate, TAPA Layer 3 biosemiotic Dicisign verification, and SHA-256 hash-chained `audit.log`.
- No hardware TPM / FIPS 140-3 certification is claimed.
