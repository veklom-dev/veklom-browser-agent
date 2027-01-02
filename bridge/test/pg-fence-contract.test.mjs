import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PG_FENCE_SCHEMA_SQL,
  PG_FENCE_COMMIT_CAS_SQL,
  getPostgresHostStatus,
} from '../src/pg-fence-contract.mjs';

test('VEPF-PG-FENCE-001: DDL enforces primary key replay protection and epoch/token bounds', () => {
  assert.match(PG_FENCE_SCHEMA_SQL, /PRIMARY KEY \(scope, nonce\)/);
  assert.match(PG_FENCE_SCHEMA_SQL, /halt BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(PG_FENCE_SCHEMA_SQL, /length\(payload_sha256\) = 64/);
  assert.match(PG_FENCE_SCHEMA_SQL, /CREATE UNIQUE INDEX IF NOT EXISTS idx_vepf_fenced_token/);
});

test('VEPF-PG-FENCE-001: CAS commit SQL uses FOR UPDATE, halt check, monotonic token, and ON CONFLICT DO NOTHING', () => {
  assert.match(PG_FENCE_COMMIT_CAS_SQL, /FOR UPDATE/);
  assert.match(PG_FENCE_COMMIT_CAS_SQL, /halt = FALSE/);
  assert.match(PG_FENCE_COMMIT_CAS_SQL, /c\.fencing_token >= \$4/);
  assert.match(PG_FENCE_COMMIT_CAS_SQL, /ON CONFLICT \(scope, nonce\) DO NOTHING/);
});

test('VEPF-PG-FENCE-001: honestly reports POSTGRES_TCP_HOST_REQUIRED when DATABASE_URL is unset', () => {
  const st = getPostgresHostStatus({});
  assert.equal(st.configured, false);
  assert.equal(st.status, 'POSTGRES_TCP_HOST_REQUIRED');
});
