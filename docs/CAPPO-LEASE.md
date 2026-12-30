# Native CAPPO lease integration

POST /v1/n8n/execute expects a bearer-authenticated body with one capability_lease object. Use leaseFromMount on an authenticated CAPPO mount response. The four fields are mount_id, token_id, nonce and execution_id. A handle is not an authorization decision. The original synthetic claims adapter remains for benchmark use only.

The host passes createBridge({cappo}) with a protected stateDir, initialize for provisioning only, Ed25519 receipt publicKeyPem and privateKeyPem, workspace, resolve and transport. Without configuration the route returns 503. Use one state directory per trusted workspace. Keep keys, mount handles and caller secrets out of logs.

resolve(mountId,workspace) must retrieve the complete, pre-bound ExecRequest from a trusted registry. transport("exec",request) submits that request through the authenticated CAPPO client including identity and gatekeeper signing. transport("evidence",id) and transport("measurements",id) read the matching execution. Return {status,body} with parsed JSON. CAPPO is the sole executor. Do not dispatch a second local action.

Use only with a backend supporting execution-bound proof reads. The current adapter expects one confirmed operation. Reconcile uncertain results using authoritative target state. Never automatically retry a lost response. An interrupted lock may require offline review after all workers stop. Ledger verification assumes protected storage and externally retained checkpoints. The test transport uses synthetic responses and temporary keys.
