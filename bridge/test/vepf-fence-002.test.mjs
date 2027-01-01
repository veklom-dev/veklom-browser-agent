import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import {
  openFenceDb,
  initResource,
  issueAuthority,
  revokeAuthority,
  advanceEpoch,
  attemptFencedCommit,
  verifyDbOracle,
} from '../src/vepf-fence-002-db.mjs';

const MODULE_URL = new URL('../src/vepf-fence-002-db.mjs', import.meta.url).href;

function spawnCommitWorker(dbPath, req) {
  return new Promise((resolve, reject) => {
    const code = `
      import { openFenceDb, attemptFencedCommit } from ${JSON.stringify(MODULE_URL)};
      const db = openFenceDb(${JSON.stringify(dbPath)}, { initSchema: false });
      const out = attemptFencedCommit(db, ${JSON.stringify(req)});
      db.close();
      process.stdout.write(JSON.stringify(out));
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (exitCode) => {
      if (exitCode !== 0) return reject(new Error(`worker exit ${exitCode}: ${stderr}`));
      resolve(JSON.parse(stdout));
    });
  });
}

const TEST_ISSUER_SECRET = 'vklm-issuer-test-secret-0123456789';

test('VEPF-FENCE-002: authorized commit, duplicate replay, wrong holder, stale token, revoked, epoch cutover, rollback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vklm-fence002-'));
  const dbPath = join(dir, 'fence.sqlite');
  const db = openFenceDb(dbPath, { trustedIssuerSecret: TEST_ISSUER_SECRET });
  try {
    initResource(db, 'res-1');
    const a1 = issueAuthority(db, { authorityId: 'auth-1', resourceId: 'res-1', holderId: 'w1', issuerSecret: TEST_ISSUER_SECRET });

    // Valid commit
    const ok = attemptFencedCommit(db, {
      resourceId: 'res-1', authorityId: a1.authorityId, holderId: 'w1',
      epoch: a1.epoch, fencingToken: a1.fencingToken, nonce: 'n1', payload: { amount: 10 },
    });
    assert.equal(ok.status, 200);

    // Duplicate replay (F-04 / F-08) with exact payload
    const dup = attemptFencedCommit(db, {
      resourceId: 'res-1', authorityId: a1.authorityId, holderId: 'w1',
      epoch: a1.epoch, fencingToken: a1.fencingToken, nonce: 'n1', payload: { amount: 10 },
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.code, 'DUPLICATE_NONCE');

    // Conflicting payload with same nonce (F-04 / F-08)
    const conflict = attemptFencedCommit(db, {
      resourceId: 'res-1', authorityId: a1.authorityId, holderId: 'w1',
      epoch: a1.epoch, fencingToken: a1.fencingToken, nonce: 'n1', payload: { amount: 999 },
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.code, 'IDEMPOTENCY_CONFLICT');

    // Unknown authority cannot probe existing nonce receipt (F-02)
    const probe = attemptFencedCommit(db, {
      resourceId: 'res-1', authorityId: 'unknown-auth', holderId: 'evil',
      epoch: a1.epoch, fencingToken: a1.fencingToken, nonce: 'n1', payload: { amount: 10 },
    });
    assert.equal(probe.status, 403);
    assert.equal(probe.code, 'INVALID_AUTHORITY');
    assert.equal(probe.existingEntryHash, undefined);

    // Wrong holder (F-02)
    const wrong = attemptFencedCommit(db, {
      resourceId: 'res-1', authorityId: a1.authorityId, holderId: 'evil',
      epoch: a1.epoch, fencingToken: a1.fencingToken, nonce: 'n2', payload: { amount: 99 },
    });
    assert.equal(wrong.status, 403);

    // New authority advances high_water_token -> old token rejected (F-03)
    const a2 = issueAuthority(db, { authorityId: 'auth-2', resourceId: 'res-1', holderId: 'w2', issuerSecret: TEST_ISSUER_SECRET });
    const staleTok = attemptFencedCommit(db, {
      resourceId: 'res-1', authorityId: a1.authorityId, holderId: 'w1',
      epoch: a1.epoch, fencingToken: a1.fencingToken, nonce: 'n3', payload: { amount: 5 },
    });
    assert.equal(staleTok.status, 409);
    assert.equal(staleTok.code, 'STALE_FENCING_TOKEN');

    // Forced transaction rollback leaves zero false receipt (F-05)
    const rb = attemptFencedCommit(db, {
      resourceId: 'res-1', authorityId: a2.authorityId, holderId: 'w2',
      epoch: a2.epoch, fencingToken: a2.fencingToken, nonce: 'n-rb', payload: { amount: 7 }, forceRollback: true,
    });
    assert.equal(rb.status, 500);
    assert.equal(rb.code, 'ROLLED_BACK');

    // Revoked authority denied (F-02)
    revokeAuthority(db, a2.authorityId);
    const rev = attemptFencedCommit(db, {
      resourceId: 'res-1', authorityId: a2.authorityId, holderId: 'w2',
      epoch: a2.epoch, fencingToken: a2.fencingToken, nonce: 'n4', payload: { amount: 1 },
    });
    assert.equal(rev.status, 403);
    assert.equal(rev.code, 'AUTHORITY_REVOKED');

    // Epoch cutover rejects old epoch (F-03)
    advanceEpoch(db, 'res-1');
    const a3 = issueAuthority(db, { authorityId: 'auth-3', resourceId: 'res-1', holderId: 'w3', issuerSecret: TEST_ISSUER_SECRET });
    const oldEp = attemptFencedCommit(db, {
      resourceId: 'res-1', authorityId: a3.authorityId, holderId: 'w3',
      epoch: 1, fencingToken: a3.fencingToken, nonce: 'n5', payload: { amount: 1 },
    });
    assert.equal(oldEp.status, 409);
    assert.equal(oldEp.code, 'STALE_EPOCH');

    const oracle = verifyDbOracle(db, 'res-1');
    assert.equal(oracle.valid, true);
    assert.equal(oracle.commitCount, 1);

    // Mutating committed authority_id MUST invalidate verifyDbOracle()
    db.prepare('UPDATE commits SET authority_id = ? WHERE nonce = ?').run(a2.authorityId, 'n1');
    const tamperedOracle = verifyDbOracle(db, 'res-1');
    assert.equal(tamperedOracle.valid, false);
    assert.equal(tamperedOracle.reason, 'HASH_MISMATCH_AT_0');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('VEPF-FENCE-002: 24 concurrent OS processes racing on identical nonce -> exactly 1 commit, 23 rejected, oracle valid', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vklm-fence002-race-'));
  const dbPath = join(dir, 'fence.sqlite');
  const db = openFenceDb(dbPath, { trustedIssuerSecret: TEST_ISSUER_SECRET });
  try {
    initResource(db, 'res-race');
    const auth = issueAuthority(db, { authorityId: 'auth-race', resourceId: 'res-race', holderId: 'w-race', issuerSecret: TEST_ISSUER_SECRET });
    db.close();

    const results = await Promise.all(
      Array.from({ length: 24 }, (_, i) =>
        spawnCommitWorker(dbPath, {
          resourceId: 'res-race',
          authorityId: auth.authorityId,
          holderId: 'w-race',
          epoch: auth.epoch,
          fencingToken: auth.fencingToken,
          nonce: 'shared-race-nonce',
          payload: { worker: i },
        })
      )
    );

    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 23);

    const checkDb = openFenceDb(dbPath);
    const oracle = verifyDbOracle(checkDb, 'res-race');
    checkDb.close();
    assert.equal(oracle.valid, true);
    assert.equal(oracle.commitCount, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('VEPF-FENCE-002: isolated issuer rejects worker self-issuance without valid trusted issuerSecret', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vklm-fence002-issuer-'));
  const dbPath = join(dir, 'fence.sqlite');
  const db = openFenceDb(dbPath, { trustedIssuerSecret: TEST_ISSUER_SECRET });
  try {
    initResource(db, 'res-iso');
    assert.throws(
      () => issueAuthority(db, { authorityId: 'a-bad', resourceId: 'res-iso', holderId: 'worker', issuerSecret: 'wrong' }),
      /UNAUTHORIZED_ISSUER/
    );
    // Caller-supplied expectedIssuerSecret is ignored (must come from trusted config).
    assert.throws(
      () => issueAuthority(db, { authorityId: 'a-spoof', resourceId: 'res-iso', holderId: 'worker', issuerSecret: 'spoof', expectedIssuerSecret: 'spoof' }),
      /UNAUTHORIZED_ISSUER/
    );
    const ok = issueAuthority(db, { authorityId: 'a-ok', resourceId: 'res-iso', holderId: 'worker', issuerSecret: TEST_ISSUER_SECRET });
    assert.equal(ok.fencingToken, 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('VEPF-FENCE-002: abrupt child-process kill mid-transaction leaves zero partial commit and allows clean recovery', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vklm-fence002-crash-'));
  const dbPath = join(dir, 'fence.sqlite');
  const db = openFenceDb(dbPath, { trustedIssuerSecret: TEST_ISSUER_SECRET });
  try {
    initResource(db, 'res-crash');
    const auth = issueAuthority(db, { authorityId: 'auth-crash', resourceId: 'res-crash', holderId: 'w-crash', issuerSecret: TEST_ISSUER_SECRET });
    db.close();

    // Child starts BEGIN IMMEDIATE, writes uncommitted row, then exits abruptly without COMMIT.
    const crashCode = `
      import { openFenceDb } from ${JSON.stringify(MODULE_URL)};
      const db = openFenceDb(${JSON.stringify(dbPath)}, { initSchema: false });
      db.exec('BEGIN IMMEDIATE');
      db.prepare("UPDATE resources SET version = 999 WHERE resource_id = 'res-crash'").run();
      process.exit(99);
    `;
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', crashCode], { stdio: 'ignore' });
      child.on('error', reject);
      child.on('close', resolve);
    });
    assert.equal(exitCode, 99);

    // Parent reopens DB and confirms SQLite rolled back uncommitted write cleanly.
    const checkDb = openFenceDb(dbPath, { initSchema: false });
    const oracleBefore = verifyDbOracle(checkDb, 'res-crash');
    assert.equal(oracleBefore.valid, true);
    assert.equal(oracleBefore.commitCount, 0);
    assert.equal(oracleBefore.resourceVersion, 0);

    // Fresh retry succeeds exactly once.
    const res = attemptFencedCommit(checkDb, {
      resourceId: 'res-crash', authorityId: auth.authorityId, holderId: 'w-crash',
      epoch: auth.epoch, fencingToken: auth.fencingToken, nonce: 'post-crash-1', payload: { ok: true },
    });
    assert.equal(res.status, 200);
    const oracleAfter = verifyDbOracle(checkDb, 'res-crash');
    assert.equal(oracleAfter.valid, true);
    assert.equal(oracleAfter.commitCount, 1);
    checkDb.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
