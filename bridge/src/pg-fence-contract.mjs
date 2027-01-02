// Multi-host PostgreSQL fencing contract (VEPF-PG-FENCE-001).
// Generates canonical DDL and atomic compare-and-swap (CAS) SQL statements.
// Requires a live PostgreSQL TCP host (DATABASE_URL) for end-to-end execution.

export const PG_FENCE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS vepf_authority_epoch (
  scope TEXT PRIMARY KEY,
  current_epoch BIGINT NOT NULL CHECK (current_epoch >= 1),
  halt BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vepf_fenced_commits (
  scope TEXT NOT NULL,
  nonce TEXT NOT NULL,
  holder_id TEXT NOT NULL,
  fencing_token BIGINT NOT NULL CHECK (fencing_token >= 1),
  epoch BIGINT NOT NULL CHECK (epoch >= 1),
  payload_sha256 TEXT NOT NULL CHECK (length(payload_sha256) = 64),
  committed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (scope, nonce)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_vepf_fenced_token
  ON vepf_fenced_commits (scope, fencing_token);
`.trim();

export const PG_FENCE_COMMIT_CAS_SQL = `
WITH epoch_check AS (
  SELECT current_epoch, halt
  FROM vepf_authority_epoch
  WHERE scope = $1
  FOR UPDATE
),
inserted AS (
  INSERT INTO vepf_fenced_commits (scope, nonce, holder_id, fencing_token, epoch, payload_sha256)
  SELECT $1, $2, $3, $4, $5, $6
  FROM epoch_check
  WHERE halt = FALSE
    AND current_epoch = $5
    AND NOT EXISTS (
      SELECT 1 FROM vepf_fenced_commits c
      WHERE c.scope = $1 AND c.fencing_token >= $4
    )
  ON CONFLICT (scope, nonce) DO NOTHING
  RETURNING scope, nonce, fencing_token, epoch, committed_at
)
SELECT * FROM inserted;
`.trim();

export function getPostgresHostStatus(env = process.env) {
  const url = env.DATABASE_URL || '';
  if (!url.trim()) {
    return {
      configured: false,
      status: 'POSTGRES_TCP_HOST_REQUIRED',
      reason: 'DATABASE_URL is unset; multi-host PostgreSQL TCP partition test cannot run on this host.',
    };
  }
  return { configured: true, status: 'CONFIGURED', reason: null };
}
