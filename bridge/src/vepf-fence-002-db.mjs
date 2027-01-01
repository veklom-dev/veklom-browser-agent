import { DatabaseSync } from 'node:sqlite';
import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * VEPF-FENCE-002: Real ACID transactional consequence fencing (F-01..F-08).
 * Uses Node.js built-in `node:sqlite` with WAL + busy_timeout + BEGIN IMMEDIATE
 * so multiple OS processes serialize cleanly against the destination resource.
 *
 * Invariants:
 *   F-01: Serialized against resource via BEGIN IMMEDIATE transaction.
 *   F-02: Non-revoked server-side authority row required.
 *   F-03: Strict monotonic fencing_token & matching epoch enforced at storage.
 *   F-04: UNIQUE(resource_id, nonce) guarantees at most one commit per operation.
 *   F-05: State mutation + evidence receipt commit atomically in one transaction.
 *   F-06: Workers cannot self-issue authority (separate trusted issuance method).
 *   F-07: Evidence identity never implies permission.
 *   F-08: Duplicate/lost-ack retry returns existing durable receipt, zero re-exec.
 */
const TRUSTED_ISSUER_SECRETS = new WeakMap();

export function openFenceDb(dbPath, opts = { initSchema: true }) {
  const db = new DatabaseSync(dbPath);
  if (typeof opts.trustedIssuerSecret === 'string' && opts.trustedIssuerSecret.length >= 16) {
    TRUSTED_ISSUER_SECRETS.set(db, opts.trustedIssuerSecret);
  }
  db.exec('PRAGMA busy_timeout = 10000;');
  db.exec('PRAGMA foreign_keys = ON;');
  if (opts.initSchema !== false) {
    db.exec(`
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS resources (
        resource_id TEXT PRIMARY KEY,
        epoch INTEGER NOT NULL DEFAULT 1,
        high_water_token INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 0,
        head_hash TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS authorities (
        authority_id TEXT PRIMARY KEY,
        resource_id TEXT NOT NULL,
        holder_id TEXT NOT NULL,
        epoch INTEGER NOT NULL,
        fencing_token INTEGER NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (resource_id) REFERENCES resources(resource_id)
      );

      CREATE TABLE IF NOT EXISTS commits (
        commit_id INTEGER PRIMARY KEY AUTOINCREMENT,
        resource_id TEXT NOT NULL,
        nonce TEXT NOT NULL,
        authority_id TEXT NOT NULL,
        epoch INTEGER NOT NULL,
        fencing_token INTEGER NOT NULL,
        payload_hash TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL,
        UNIQUE (resource_id, nonce),
        FOREIGN KEY (resource_id) REFERENCES resources(resource_id),
        FOREIGN KEY (authority_id) REFERENCES authorities(authority_id)
      );
    `);
  }
  return db;
}

export function initResource(db, resourceId) {
  db.prepare(`
    INSERT OR IGNORE INTO resources (resource_id, epoch, high_water_token, version, head_hash)
    VALUES (?, 1, 0, 0, ?)
  `).run(resourceId, '0'.repeat(64));
}

function verifyIssuerSecret(provided, expected) {
  if (typeof expected !== 'string' || expected.length < 16) return false;
  if (typeof provided !== 'string' || provided.length === 0) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function issueAuthority(db, { authorityId, resourceId, holderId, issuerSecret }) {
  const expected = TRUSTED_ISSUER_SECRETS.get(db) ?? process.env.VEKLOM_ISSUER_SECRET;
  if (!verifyIssuerSecret(issuerSecret, expected)) {
    throw new Error('UNAUTHORIZED_ISSUER');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = db.prepare('SELECT epoch, high_water_token FROM resources WHERE resource_id = ?').get(resourceId);
    if (!res) throw new Error('RESOURCE_NOT_FOUND');
    const nextToken = res.high_water_token + 1;
    db.prepare('UPDATE resources SET high_water_token = ? WHERE resource_id = ?').run(nextToken, resourceId);
    db.prepare(`
      INSERT INTO authorities (authority_id, resource_id, holder_id, epoch, fencing_token, revoked)
      VALUES (?, ?, ?, ?, ?, 0)
    `).run(authorityId, resourceId, holderId, res.epoch, nextToken);
    db.exec('COMMIT');
    return { authorityId, resourceId, holderId, epoch: res.epoch, fencingToken: nextToken };
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

export function revokeAuthority(db, authorityId) {
  db.prepare('UPDATE authorities SET revoked = 1 WHERE authority_id = ?').run(authorityId);
}

export function advanceEpoch(db, resourceId) {
  db.prepare('UPDATE resources SET epoch = epoch + 1 WHERE resource_id = ?').run(resourceId);
}

export function attemptFencedCommit(db, { resourceId, authorityId, holderId, epoch, fencingToken, nonce, payload, forceRollback = false }) {
  const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = db.prepare('SELECT * FROM resources WHERE resource_id = ?').get(resourceId);
    if (!res) {
      db.exec('ROLLBACK');
      return { ok: false, status: 404, code: 'RESOURCE_NOT_FOUND' };
    }

    // F-02: Valid, non-revoked authority matching holder & resource (checked BEFORE nonce lookup
    // so unauthorized callers cannot probe/disclose existing receipts).
    const auth = db.prepare('SELECT * FROM authorities WHERE authority_id = ?').get(authorityId);
    if (!auth || auth.resource_id !== resourceId || auth.holder_id !== holderId) {
      db.exec('ROLLBACK');
      return { ok: false, status: 403, code: 'INVALID_AUTHORITY' };
    }
    if (auth.revoked !== 0) {
      db.exec('ROLLBACK');
      return { ok: false, status: 403, code: 'AUTHORITY_REVOKED' };
    }

    // F-04 / F-08: Idempotent check for lost-ack duplicate nonce WITH payload conflict detection.
    const existing = db.prepare('SELECT * FROM commits WHERE resource_id = ? AND nonce = ?').get(resourceId, nonce);
    if (existing) {
      db.exec('ROLLBACK');
      if (existing.payload_hash !== payloadHash) {
        return { ok: false, status: 409, code: 'IDEMPOTENCY_CONFLICT' };
      }
      return { ok: false, status: 409, code: 'DUPLICATE_NONCE', existingEntryHash: existing.entry_hash };
    }

    // F-03: Epoch & strict monotonic fencing token enforced at storage boundary.
    if (epoch !== res.epoch || auth.epoch !== res.epoch) {
      db.exec('ROLLBACK');
      return { ok: false, status: 409, code: 'STALE_EPOCH' };
    }
    if (fencingToken !== auth.fencing_token || fencingToken < res.high_water_token) {
      db.exec('ROLLBACK');
      return { ok: false, status: 409, code: 'STALE_FENCING_TOKEN' };
    }

    // F-05: State mutation + evidence receipt bound to authorityId + holderId in ONE atomic transaction.
    const nextVersion = res.version + 1;
    const entryHash = createHash('sha256')
      .update(JSON.stringify({ resourceId, nextVersion, nonce, payloadHash, prev: res.head_hash, authorityId, holderId, fencingToken, epoch }))
      .digest('hex');

    db.prepare('UPDATE resources SET version = ?, head_hash = ? WHERE resource_id = ?').run(nextVersion, entryHash, resourceId);
    db.prepare(`
      INSERT INTO commits (resource_id, nonce, authority_id, epoch, fencing_token, payload_hash, prev_hash, entry_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(resourceId, nonce, authorityId, epoch, fencingToken, payloadHash, res.head_hash, entryHash);

    if (forceRollback) {
      db.exec('ROLLBACK');
      return { ok: false, status: 500, code: 'ROLLED_BACK' };
    }

    db.exec('COMMIT');
    return { ok: true, status: 200, code: 'COMMITTED', version: nextVersion, entryHash };
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    if (String(err?.message || '').includes('UNIQUE')) {
      return { ok: false, status: 409, code: 'DUPLICATE_NONCE' };
    }
    throw err;
  }
}

export function verifyDbOracle(db, resourceId) {
  const res = db.prepare('SELECT * FROM resources WHERE resource_id = ?').get(resourceId);
  const rows = db.prepare('SELECT * FROM commits WHERE resource_id = ? ORDER BY commit_id ASC').all(resourceId);
  let prev = '0'.repeat(64);
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    if (r.prev_hash !== prev) return { valid: false, reason: `BROKEN_CHAIN_AT_${i}` };
    const authRow = db.prepare('SELECT holder_id FROM authorities WHERE authority_id = ?').get(r.authority_id);
    if (!authRow) return { valid: false, reason: `MISSING_AUTHORITY_AT_${i}` };
    const expected = createHash('sha256')
      .update(JSON.stringify({
        resourceId,
        nextVersion: i + 1,
        nonce: r.nonce,
        payloadHash: r.payload_hash,
        prev,
        authorityId: r.authority_id,
        holderId: authRow.holder_id,
        fencingToken: r.fencing_token,
        epoch: r.epoch,
      }))
      .digest('hex');
    if (r.entry_hash !== expected) return { valid: false, reason: `HASH_MISMATCH_AT_${i}` };
    prev = r.entry_hash;
  }
  return {
    valid: res.version === rows.length && res.head_hash === prev,
    commitCount: rows.length,
    resourceVersion: res.version,
    headHash: res.head_hash,
  };
}
