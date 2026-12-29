import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SelfStateGuard,
  generateEd25519Keypair,
  signDynamicPayload,
  verifyDetachedEd25519,
} from '../src/self-state-guard.mjs';

function makeTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'rcpt-1426-'));
}

test('RCPT-1426: static instruction files reject runtime writes fail-closed', () => {
  const dir = makeTmp();
  const staticDir = path.join(dir, 'static');
  const dynamicDir = path.join(dir, 'dynamic');
  const { publicKeyPem } = generateEd25519Keypair();

  const guard = new SelfStateGuard({
    staticDirs: [staticDir],
    dynamicDirs: [dynamicDir],
    publicKey: publicKeyPem,
  });

  const soulPath = path.join(staticDir, 'SOUL.md');
  const created = guard.provisionStaticInstruction(soulPath, '# Immutable Core Rules\n');
  assert.equal(created.ok, true);
  assert.equal(created.created, true);

  // Re-provisioning existing static file fails closed
  const dup = guard.provisionStaticInstruction(soulPath, '# Overwrite Attempt\n');
  assert.equal(dup.ok, false);
  assert.equal(dup.ruleId, 'R-1426-STATIC-EXISTS');

  // Direct write rejected fail-closed
  const blocked = guard.writeStaticInstruction(soulPath, 'malicious');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.ruleId, 'R-1426-STATIC-RO');
  assert.equal(guard.assertWritablePath(soulPath).ruleId, 'R-1426-STATIC-RO');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('RCPT-1426: dynamic config commits atomically with valid detached Ed25519 signature', async () => {
  const dir = makeTmp();
  const staticDir = path.join(dir, 'static');
  const dynamicDir = path.join(dir, 'dynamic');
  const { publicKeyPem, privateKeyPem } = generateEd25519Keypair();

  const guard = new SelfStateGuard({
    staticDirs: [staticDir],
    dynamicDirs: [dynamicDir],
    publicKey: publicKeyPem,
  });

  const targetPath = path.join(dynamicDir, 'policy.json');
  const payload = Buffer.from(JSON.stringify({ maxRetries: 3, mode: 'strict' }), 'utf8');
  const sig = signDynamicPayload(payload, privateKeyPem);

  // Warm-up check ensures steady-state Ed25519 verify stays well under <1 ms target
  verifyDetachedEd25519(payload, sig, publicKeyPem);
  const res = await guard.commitDynamicConfig({ targetPath, payloadBytes: payload, signature: sig });
  assert.equal(res.ok, true);
  assert.equal(res.committed, true);
  assert.equal(res.ruleId, 'R-1426-COMMITTED');
  assert.ok(res.verifyMs < 5.0, `Expected fast verify, got ${res.verifyMs}ms`);
  assert.equal(fs.readFileSync(targetPath, 'utf8'), payload.toString('utf8'));

  fs.rmSync(dir, { recursive: true, force: true });
});

test('RCPT-1426: rejects unsigned, tampered, pre-rename raced, and rename-failed updates cleanly', async () => {
  const dir = makeTmp();
  const dynamicDir = path.join(dir, 'dynamic');
  const { publicKeyPem, privateKeyPem } = generateEd25519Keypair();
  const guard = new SelfStateGuard({ dynamicDirs: [dynamicDir], publicKey: publicKeyPem });
  const targetPath = path.join(dynamicDir, 'cfg.json');
  const payload = Buffer.from('{"ok":true}', 'utf8');
  const sig = signDynamicPayload(payload, privateKeyPem);

  // Unsigned
  const unsigned = await guard.commitDynamicConfig({ targetPath, payloadBytes: payload, signature: '' });
  assert.equal(unsigned.ok, false);
  assert.equal(unsigned.ruleId, 'R-1426-UNSIGNED');

  // Tampered payload
  const badSig = await guard.commitDynamicConfig({
    targetPath,
    payloadBytes: Buffer.from('{"ok":false}', 'utf8'),
    signature: sig,
  });
  assert.equal(badSig.ok, false);
  assert.equal(badSig.ruleId, 'R-1426-BAD-SIG');

  // Race/tamper between verify and rename
  const tampered = await guard.commitDynamicConfig({
    targetPath,
    payloadBytes: payload,
    signature: sig,
    beforeRenameHook: async (stagingPath) => {
      fs.writeFileSync(stagingPath, '{"ok":"hacked"}', 'utf8');
    },
  });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.ruleId, 'R-1426-STAGING-TAMPERED');

  // rename() failure aborts cleanly without leaving target corrupted
  const renameFail = await guard.commitDynamicConfig({
    targetPath,
    payloadBytes: payload,
    signature: sig,
    renameFn: async () => {
      throw new Error('EACCES_SIMULATED');
    },
  });
  assert.equal(renameFail.ok, false);
  assert.equal(renameFail.ruleId, 'R-1426-RENAME-FAILED');
  assert.equal(fs.existsSync(targetPath), false);

  // Detached verify direct helper sanity
  const direct = verifyDetachedEd25519(payload, sig, publicKeyPem);
  assert.equal(direct.ok, true);
  assert.ok(direct.verifyMs < 1.0);

  fs.rmSync(dir, { recursive: true, force: true });
});
