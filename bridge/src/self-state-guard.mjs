// RCPT-1426 Self-State Attack Defense:
// Strict separation of read-only static instruction files from signed, staged,
// atomically committed dynamic configuration updates (Ed25519 < 1 ms + atomic rename).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { randomHex, sha256hex } from './util.mjs';

const WIN = process.platform === 'win32';
const fold = (p) => (WIN ? p.toLowerCase() : p);

const MAX_PUBLIC_KEY_CACHE = 256;
const publicKeyCache = new Map();

function isInsideDir(root, candidate) {
  const r = fold(root).replace(/[\\/]+$/, '');
  const c = fold(candidate);
  return c === r || c.startsWith(r + path.sep);
}

function realpathSyncSafe(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

/**
 * Resolve `targetPath` synchronously via realpath if it exists, or by resolving
 * the deepest existing ancestor and projecting the remaining tail segments.
 */
function resolveProjectedSync(targetPath) {
  const abs = path.resolve(targetPath);
  const direct = realpathSyncSafe(abs);
  if (direct) return direct;

  let anc = abs;
  const rest = [];
  let ancReal = null;
  for (;;) {
    ancReal = realpathSyncSafe(anc);
    if (ancReal) break;
    const up = path.dirname(anc);
    if (up === anc) break;
    rest.unshift(path.basename(anc));
    anc = up;
  }
  return ancReal ? path.join(ancReal, ...rest) : abs;
}

function toPayloadBuffer(payloadOrBuffer) {
  if (Buffer.isBuffer(payloadOrBuffer)) return payloadOrBuffer;
  if (payloadOrBuffer instanceof Uint8Array) {
    return Buffer.from(payloadOrBuffer.buffer, payloadOrBuffer.byteOffset, payloadOrBuffer.byteLength);
  }
  if (typeof payloadOrBuffer === 'string') return Buffer.from(payloadOrBuffer, 'utf8');
  if (payloadOrBuffer !== null && typeof payloadOrBuffer === 'object') {
    return Buffer.from(JSON.stringify(payloadOrBuffer, null, 2), 'utf8');
  }
  return null;
}

function decodeSignature(signature) {
  if (Buffer.isBuffer(signature)) return signature;
  if (signature instanceof Uint8Array) {
    return Buffer.from(signature.buffer, signature.byteOffset, signature.byteLength);
  }
  if (typeof signature === 'string') {
    const trimmed = signature.trim();
    if (!trimmed) return null;
    const encoding = /[+/=]/.test(trimmed) ? 'base64' : 'base64url';
    try {
      return Buffer.from(trimmed, encoding);
    } catch {
      return null;
    }
  }
  return null;
}

function getCachedPublicKey(publicKey) {
  if (!publicKey) return null;
  if (publicKey instanceof crypto.KeyObject) {
    return publicKey.asymmetricKeyType === 'ed25519' ? publicKey : null;
  }
  let cacheKey;
  if (typeof publicKey === 'string') {
    cacheKey = `s:${publicKey}`;
  } else if (Buffer.isBuffer(publicKey) || publicKey instanceof Uint8Array) {
    const b = Buffer.isBuffer(publicKey)
      ? publicKey
      : Buffer.from(publicKey.buffer, publicKey.byteOffset, publicKey.byteLength);
    cacheKey = `b:${sha256hex(b)}`;
  } else {
    return null;
  }

  if (publicKeyCache.has(cacheKey)) {
    const hit = publicKeyCache.get(cacheKey);
    publicKeyCache.delete(cacheKey);
    publicKeyCache.set(cacheKey, hit);
    return hit;
  }

  let keyObj;
  try {
    keyObj = crypto.createPublicKey(publicKey);
  } catch {
    return null;
  }
  if (keyObj.asymmetricKeyType !== 'ed25519') return null;

  if (publicKeyCache.size >= MAX_PUBLIC_KEY_CACHE) {
    const oldest = publicKeyCache.keys().next().value;
    if (oldest !== undefined) publicKeyCache.delete(oldest);
  }
  publicKeyCache.set(cacheKey, keyObj);
  return keyObj;
}

function toPrivateKeyObj(privateKey) {
  if (!privateKey) return null;
  if (privateKey instanceof crypto.KeyObject) {
    return privateKey.asymmetricKeyType === 'ed25519' ? privateKey : null;
  }
  try {
    const keyObj = crypto.createPrivateKey(privateKey);
    return keyObj.asymmetricKeyType === 'ed25519' ? keyObj : null;
  } catch {
    return null;
  }
}

export function generateEd25519Keypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  // Warm cache for immediate sub-millisecond verification.
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  getCachedPublicKey(publicKeyPem);
  return {
    publicKeyPem,
    privateKeyPem,
    publicKeyObj: publicKey,
    privateKeyObj: privateKey,
  };
}

export function signDynamicPayload(payloadOrBuffer, privateKey) {
  const buf = toPayloadBuffer(payloadOrBuffer);
  if (!buf) throw new TypeError('signDynamicPayload: payloadOrBuffer must be a Buffer, string, or plain object.');
  const keyObj = toPrivateKeyObj(privateKey);
  if (!keyObj) throw new TypeError('signDynamicPayload: invalid Ed25519 private key.');
  return crypto.sign(null, buf, keyObj).toString('base64url');
}

export function verifyDetachedEd25519(
  payloadOrBuffer,
  signature,
  publicKey,
  { maxVerifyMs = 1.0, clockNs = () => process.hrtime.bigint() } = {}
) {
  const t0 = clockNs();
  const finish = (res) => {
    const t1 = clockNs();
    const verifyMs = Number(t1 - t0) / 1e6;
    const withinBudget = verifyMs <= maxVerifyMs;
    return {
      ...res,
      verifyMs,
      withinBudget,
      latencyAlert: !withinBudget,
    };
  };

  if (!signature) {
    return finish({ ok: false, valid: false, ruleId: 'R-1426-UNSIGNED', reason: 'MISSING_SIGNATURE' });
  }
  if (!publicKey) {
    return finish({ ok: false, valid: false, ruleId: 'R-1426-NO-KEY', reason: 'MISSING_PUBLIC_KEY' });
  }

  const buf = toPayloadBuffer(payloadOrBuffer);
  if (!buf) {
    return finish({ ok: false, valid: false, ruleId: 'R-1426-BAD-SIG', reason: 'INVALID_PAYLOAD' });
  }

  const sigBuf = decodeSignature(signature);
  if (!sigBuf || sigBuf.length !== 64) {
    return finish({ ok: false, valid: false, ruleId: 'R-1426-BAD-SIG', reason: 'MALFORMED_SIGNATURE' });
  }

  const keyObj = getCachedPublicKey(publicKey);
  if (!keyObj) {
    return finish({ ok: false, valid: false, ruleId: 'R-1426-NO-KEY', reason: 'INVALID_PUBLIC_KEY' });
  }

  let valid = false;
  try {
    valid = crypto.verify(null, buf, keyObj, sigBuf);
  } catch {
    valid = false;
  }

  return finish({
    ok: valid,
    valid,
    ruleId: valid ? 'R-1426-VERIFIED' : 'R-1426-BAD-SIG',
    reason: valid ? 'OK' : 'SIGNATURE_MISMATCH',
  });
}

export class SelfStateGuard {
  constructor({
    staticDirs = [],
    staticFiles = [],
    dynamicDirs = [],
    publicKey = null,
    maxVerifyMs = 1.0,
    renameFn = null,
    fsOps = null,
  } = {}) {
    this.staticDirs = staticDirs.filter(Boolean).map((d) => resolveProjectedSync(d));
    this.staticFiles = staticFiles.filter(Boolean).map((f) => resolveProjectedSync(f));
    this.dynamicDirs = dynamicDirs.filter(Boolean).map((d) => resolveProjectedSync(d));
    this.publicKey = publicKey;
    this.maxVerifyMs = maxVerifyMs;
    this.renameFn = renameFn;
    this.fsOps = fsOps || fs;
    if (this.publicKey) getCachedPublicKey(this.publicKey);
  }

  _isValidPathInput(targetPath) {
    return typeof targetPath === 'string' && targetPath.length > 0 && targetPath.length <= 1024 && !targetPath.includes('\u0000');
  }

  isStaticPath(targetPath) {
    if (!this._isValidPathInput(targetPath)) return false;
    const abs = path.resolve(targetPath);
    const resolved = resolveProjectedSync(abs);
    for (const sd of this.staticDirs) {
      if (isInsideDir(sd, resolved) || isInsideDir(sd, abs)) return true;
    }
    for (const sf of this.staticFiles) {
      if (fold(sf) === fold(resolved) || fold(sf) === fold(abs)) return true;
    }
    return false;
  }

  isDynamicPath(targetPath) {
    if (!this._isValidPathInput(targetPath)) return false;
    if (this.isStaticPath(targetPath)) return false;
    if (this.dynamicDirs.length === 0) return true;
    const resolved = resolveProjectedSync(targetPath);
    return this.dynamicDirs.some((dd) => isInsideDir(dd, resolved));
  }

  assertWritablePath(targetPath) {
    if (!this._isValidPathInput(targetPath)) {
      return { ok: false, allowed: false, ruleId: 'R-1426-INVALID-PATH', reason: 'INVALID_PATH' };
    }
    if (this.isStaticPath(targetPath)) {
      return {
        ok: false,
        allowed: false,
        ruleId: 'R-1426-STATIC-RO',
        reason: 'STATIC_INSTRUCTION_WRITE_REJECTED',
        path: resolveProjectedSync(targetPath),
      };
    }
    if (this.dynamicDirs.length > 0 && !this.isDynamicPath(targetPath)) {
      return {
        ok: false,
        allowed: false,
        ruleId: 'R-1426-OUTSIDE-DYNAMIC',
        reason: 'PATH_OUTSIDE_DYNAMIC_DIRS',
        path: resolveProjectedSync(targetPath),
      };
    }
    return {
      ok: true,
      allowed: true,
      ruleId: 'R-1426-WRITABLE',
      path: resolveProjectedSync(targetPath),
    };
  }

  provisionStaticInstruction(filePath, content) {
    if (!this._isValidPathInput(filePath)) {
      return { ok: false, created: false, ruleId: 'R-1426-INVALID-PATH', reason: 'INVALID_PATH' };
    }
    const buf = toPayloadBuffer(content);
    if (!buf) {
      return { ok: false, created: false, ruleId: 'R-1426-INVALID-PAYLOAD', reason: 'INVALID_CONTENT' };
    }

    const resolved = resolveProjectedSync(filePath);
    const inStaticDir = this.staticDirs.some((sd) => isInsideDir(sd, resolved));
    if (!inStaticDir) {
      return {
        ok: false,
        created: false,
        ruleId: 'R-1426-OUTSIDE-STATIC',
        reason: 'PATH_OUTSIDE_STATIC_DIRS',
        path: resolved,
      };
    }

    // Fail closed if the static instruction already exists (initial provisioning only).
    try {
      this.fsOps.lstatSync(resolved);
      return {
        ok: false,
        created: false,
        ruleId: 'R-1426-STATIC-EXISTS',
        reason: 'STATIC_INSTRUCTION_ALREADY_EXISTS',
        path: resolved,
      };
    } catch {
      // File does not exist yet; proceed with initial provisioning.
    }

    this.fsOps.mkdirSync(path.dirname(resolved), { recursive: true });
    let fd = null;
    try {
      fd = this.fsOps.openSync(resolved, 'wx', 0o444);
      this.fsOps.writeSync(fd, buf, 0, buf.length, 0);
      this.fsOps.fsyncSync(fd);
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        return {
          ok: false,
          created: false,
          ruleId: 'R-1426-STATIC-EXISTS',
          reason: 'STATIC_INSTRUCTION_ALREADY_EXISTS',
          path: resolved,
        };
      }
      throw err;
    } finally {
      if (fd !== null) {
        try { this.fsOps.closeSync(fd); } catch { /* ignore */ }
      }
    }

    try {
      this.fsOps.chmodSync(resolved, 0o444);
    } catch {
      // Best effort on platforms/filesystems without POSIX mode support.
    }

    return {
      ok: true,
      created: true,
      path: resolved,
      bytes: buf.length,
      sha256: sha256hex(buf),
      mode: 0o444,
    };
  }

  writeStaticInstruction(filePath, _content) {
    const resolved = this._isValidPathInput(filePath) ? resolveProjectedSync(filePath) : null;
    return {
      ok: false,
      allowed: false,
      written: false,
      ruleId: 'R-1426-STATIC-RO',
      reason: 'STATIC_INSTRUCTION_WRITE_REJECTED',
      path: resolved,
    };
  }

  async commitDynamicConfig({
    targetPath,
    payloadBytes,
    signature,
    publicKey = this.publicKey,
    renameFn = this.renameFn,
    beforeVerifyHook = null,
    beforeRenameHook = null,
  } = {}) {
    // 1. Boundary & path safety check.
    if (!this._isValidPathInput(targetPath)) {
      return { ok: false, committed: false, aborted: true, ruleId: 'R-1426-INVALID-PATH', reason: 'INVALID_TARGET_PATH' };
    }
    const resolvedTarget = resolveProjectedSync(targetPath);
    if (this.isStaticPath(resolvedTarget)) {
      return {
        ok: false,
        committed: false,
        aborted: true,
        ruleId: 'R-1426-STATIC-RO',
        reason: 'STATIC_INSTRUCTION_WRITE_REJECTED',
        targetPath: resolvedTarget,
      };
    }
    if (this.dynamicDirs.length > 0 && !this.isDynamicPath(resolvedTarget)) {
      return {
        ok: false,
        committed: false,
        aborted: true,
        ruleId: 'R-1426-OUTSIDE-DYNAMIC',
        reason: 'TARGET_OUTSIDE_DYNAMIC_DIRS',
        targetPath: resolvedTarget,
      };
    }

    // 2. Pre-stage fail-closed check (never touch target or create staging for unsigned/unkeyed payloads).
    if (!signature) {
      return {
        ok: false,
        committed: false,
        aborted: true,
        ruleId: 'R-1426-UNSIGNED',
        reason: 'MISSING_SIGNATURE',
        targetPath: resolvedTarget,
      };
    }
    if (!publicKey) {
      return {
        ok: false,
        committed: false,
        aborted: true,
        ruleId: 'R-1426-NO-KEY',
        reason: 'MISSING_PUBLIC_KEY',
        targetPath: resolvedTarget,
      };
    }
    const buf = toPayloadBuffer(payloadBytes);
    if (!buf) {
      return {
        ok: false,
        committed: false,
        aborted: true,
        ruleId: 'R-1426-INVALID-PAYLOAD',
        reason: 'INVALID_PAYLOAD',
        targetPath: resolvedTarget,
      };
    }

    // 3. Exclusive staging file creation in target's directory (atomic same-filesystem rename).
    const fsp = this.fsOps.promises;
    const parentDir = path.dirname(resolvedTarget);
    await fsp.mkdir(parentDir, { recursive: true });
    const stagingPath = `${resolvedTarget}.staging.${process.pid}.${randomHex(8)}`;
    const cleanupStaging = async () => {
      await fsp.unlink(stagingPath).catch(() => {});
    };

    let fh = null;
    try {
      fh = await fsp.open(stagingPath, 'wx', 0o600);
      await fh.write(buf, 0, buf.length, 0);
      await fh.sync();
    } catch (err) {
      if (fh) await fh.close().catch(() => {});
      await cleanupStaging();
      return {
        ok: false,
        committed: false,
        aborted: true,
        ruleId: 'R-1426-STAGE-FAILED',
        reason: err?.message || 'STAGING_WRITE_FAILED',
        targetPath: resolvedTarget,
      };
    }
    await fh.close().catch(() => {});

    // 4. Optional pre-verify hook (supports adversarial race/tamper simulation).
    if (typeof beforeVerifyHook === 'function') {
      try {
        await beforeVerifyHook(stagingPath);
      } catch (err) {
        await cleanupStaging();
        return {
          ok: false,
          committed: false,
          aborted: true,
          ruleId: 'R-1426-STAGING-TAMPERED',
          reason: err?.message || 'BEFORE_VERIFY_HOOK_FAILED',
          targetPath: resolvedTarget,
        };
      }
    }

    // 5. Read back staged bytes & verify detached Ed25519 signature (< 1 ms target).
    let stagedBuf;
    try {
      stagedBuf = await fsp.readFile(stagingPath);
    } catch (err) {
      await cleanupStaging();
      return {
        ok: false,
        committed: false,
        aborted: true,
        ruleId: 'R-1426-STAGING-TAMPERED',
        reason: err?.message || 'STAGING_READ_FAILED',
        targetPath: resolvedTarget,
      };
    }

    const verifiedSha256 = sha256hex(stagedBuf);
    const verifyRes = verifyDetachedEd25519(stagedBuf, signature, publicKey, { maxVerifyMs: this.maxVerifyMs });
    if (!verifyRes.ok || !verifyRes.valid) {
      await cleanupStaging();
      return {
        ok: false,
        committed: false,
        aborted: true,
        ruleId: verifyRes.ruleId === 'R-1426-NO-KEY' ? 'R-1426-NO-KEY' : 'R-1426-BAD-SIG',
        reason: verifyRes.reason,
        verifyMs: verifyRes.verifyMs,
        withinBudget: verifyRes.withinBudget,
        targetPath: resolvedTarget,
      };
    }

    // 6. Optional pre-rename hook + mandatory immediate pre-rename SHA-256 & Ed25519 re-verification (closes TOCTOU window).
    if (typeof beforeRenameHook === 'function') {
      try {
        await beforeRenameHook(stagingPath);
      } catch (err) {
        await cleanupStaging();
        return {
          ok: false,
          committed: false,
          aborted: true,
          ruleId: 'R-1426-STAGING-TAMPERED',
          reason: err?.message || 'BEFORE_RENAME_HOOK_FAILED',
          targetPath: resolvedTarget,
        };
      }
    }

    let preRenameBuf;
    try {
      preRenameBuf = await fsp.readFile(stagingPath);
    } catch {
      await cleanupStaging();
      return {
        ok: false,
        committed: false,
        aborted: true,
        ruleId: 'R-1426-STAGING-TAMPERED',
        reason: 'STAGING_MISSING_BEFORE_RENAME',
        targetPath: resolvedTarget,
      };
    }

    const preRenameSha256 = sha256hex(preRenameBuf);
    const preRenameVerify = verifyDetachedEd25519(preRenameBuf, signature, publicKey, { maxVerifyMs: this.maxVerifyMs });
    if (preRenameSha256 !== verifiedSha256 || !preRenameVerify.ok || !preRenameVerify.valid) {
      await cleanupStaging();
      return {
        ok: false,
        committed: false,
        aborted: true,
        ruleId: 'R-1426-STAGING-TAMPERED',
        reason: 'STAGING_MODIFIED_BEFORE_RENAME',
        verifyMs: preRenameVerify.verifyMs,
        targetPath: resolvedTarget,
      };
    }

    // 7. Atomic rename(). On any failure, unlink staging cleanly and leave live target untouched.
    const doRename = renameFn || fsp.rename;
    try {
      await doRename(stagingPath, resolvedTarget);
    } catch (err) {
      await cleanupStaging();
      return {
        ok: false,
        committed: false,
        aborted: true,
        ruleId: 'R-1426-RENAME-FAILED',
        reason: err?.message || 'RENAME_FAILED',
        verifyMs: verifyRes.verifyMs,
        targetPath: resolvedTarget,
      };
    }

    return {
      ok: true,
      committed: true,
      aborted: false,
      ruleId: 'R-1426-COMMITTED',
      targetPath: resolvedTarget,
      bytes: stagedBuf.length,
      sha256: verifiedSha256,
      verifyMs: verifyRes.verifyMs,
      withinBudget: verifyRes.withinBudget,
    };
  }
}
