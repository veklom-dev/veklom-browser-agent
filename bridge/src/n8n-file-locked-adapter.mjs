import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  fsyncSync,
} from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

function sleepMs(ms) {
  Atomics.wait(SLEEP_ARRAY, 0, 0, ms);
}

/**
 * Cross-process, lock-serialized n8n <-> vbridge governance adapter (CAPPO-CONC-001 pattern).
 *
 * Guarantees under concurrent multi-process contention on local POSIX/NTFS filesystems:
 *   - Exclusive lock-file creation (`openSync(lockPath, 'wx')`)
 *   - Full state reload inside the critical section
 *   - Atomic temp-file write + fsync + rename before lock release
 *   - Single-use 0->1 permit/token & executionId deduplication
 *   - Strict monotonic `seq` and unbroken SHA-256 `prev_hash -> entry_sha256` chain
 *   - Fail-closed HTTP 423 E-Stop and epoch mismatch rejection
 *
 * Limitation: No blind PID-liveness stale-lock deletion is performed (avoids PID-reuse races).
 * Lock timeout fails closed with HTTP 503 LOCK_TIMEOUT and zero side effects.
 */
export class FileLockedN8nAdapter {
  constructor(stateDir, options = {}) {
    this.stateDir = stateDir;
    this.expectedAudience = options.expectedAudience ?? 'vbridge://127.0.0.1:47821';
    this.now = options.now ?? (() => Date.now());
    this.lockTimeoutMs = options.lockTimeoutMs ?? 5000;
    this.lockPath = join(stateDir, 'n8n-state.lock');
    this.statePath = join(stateDir, 'n8n-state.json');
    mkdirSync(stateDir, { recursive: true });
  }

  #withLock(fn) {
    const deadline = Date.now() + this.lockTimeoutMs;
    let fd = null;
    while (fd === null) {
      try {
        fd = openSync(this.lockPath, 'wx');
      } catch (err) {
        // A Windows lock pending deletion can report access denied instead
        // of EEXIST. Only retry acquisition. Never remove another owner's lock.
        const busy = process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(err?.code);
        if (err?.code === 'EEXIST' || busy) {
          if (Date.now() > deadline) {
            return { locked: false };
          }
          sleepMs(5 + process.pid % 17);
          continue;
        }
        throw err;
      }
    }
    try {
      writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now() }) + '\n');
      fsyncSync(fd);
      return { locked: true, value: fn() };
    } finally {
      // Keep our exclusive-create handle until release. Windows may briefly
      // deny deletion while another reader has the file open. Never retry
      // after a successful unlink, or silently abandon a lock we own.
      try {
        const until = Date.now() + Math.min(this.lockTimeoutMs, 1000);
        for (;;) {
          try {
            unlinkSync(this.lockPath);
            break;
          } catch (err) {
            if (process.platform !== 'win32' || !['EPERM','EACCES','EBUSY'].includes(err.code) ||
                Date.now() >= until) throw err;
            sleepMs(10);
          }
        }
      } finally {
        closeSync(fd);
      }
    }
  }

  #loadState() {
    if (!existsSync(this.statePath)) {
      return {
        epoch: 1,
        estopActive: false,
        seq: 0,
        prevHash: '0'.repeat(64),
        consumedTokens: [],
        consumedExecutionIds: [],
        receipts: [],
      };
    }
    return JSON.parse(readFileSync(this.statePath, 'utf8'));
  }

  #saveState(state) {
    const tmp = `${this.statePath}.${process.pid}.${Date.now()}.tmp`;
    const fd = openSync(tmp, 'w');
    try {
      writeFileSync(fd, JSON.stringify(state) + '\n');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.statePath);
  }

  #appendReceipt(state, status, verdict, executionId, detail) {
    const seq = state.seq + 1;
    const ts = this.now();
    const prevHash = state.prevHash;
    const body = JSON.stringify({
      seq,
      ts,
      epoch: state.epoch,
      status,
      verdict,
      execution_id: executionId,
      detail,
      prev_hash: prevHash,
    });
    const entrySha256 = createHash('sha256').update(body).digest('hex');
    const receipt = {
      seq,
      ts,
      epoch: state.epoch,
      status,
      verdict,
      execution_id: executionId,
      detail,
      prev_hash: prevHash,
      entry_sha256: entrySha256,
    };
    state.seq = seq;
    state.prevHash = entrySha256;
    state.receipts.push(receipt);
    return receipt;
  }

  setEstop(active) {
    const res = this.#withLock(() => {
      const state = this.#loadState();
      state.estopActive = Boolean(active);
      this.#saveState(state);
      return state.estopActive;
    });
    if (!res.locked) throw new Error('LOCK_TIMEOUT');
    return res.value;
  }

  bumpEpoch() {
    const res = this.#withLock(() => {
      const state = this.#loadState();
      state.epoch += 1;
      this.#saveState(state);
      return state.epoch;
    });
    if (!res.locked) throw new Error('LOCK_TIMEOUT');
    return res.value;
  }

  execute(rawBody, claims = {}, sink = (payload) => ({ ok: true, payload })) {
    const executionId = String(claims.executionId ?? 'unknown');
    const res = this.#withLock(() => {
      const state = this.#loadState();
      const ts = this.now();

      if (state.estopActive) {
        const receipt = this.#appendReceipt(state, 423, 'ESTOP_ACTIVE', executionId, 'E-Stop engaged');
        this.#saveState(state);
        return { status: 423, verdict: 'ESTOP_ACTIVE', result: null, receipt };
      }
      if (!claims.token || typeof claims.token !== 'string') {
        const receipt = this.#appendReceipt(state, 401, 'MISSING_TOKEN', executionId, 'Token required');
        this.#saveState(state);
        return { status: 401, verdict: 'MISSING_TOKEN', result: null, receipt };
      }
      if (typeof claims.expMs === 'number' && ts > claims.expMs) {
        const receipt = this.#appendReceipt(state, 401, 'LEASE_EXPIRED', executionId, 'Lease expired');
        this.#saveState(state);
        return { status: 401, verdict: 'LEASE_EXPIRED', result: null, receipt };
      }
      if (typeof claims.epoch === 'number' && claims.epoch !== state.epoch) {
        const receipt = this.#appendReceipt(state, 409, 'STALE_EPOCH', executionId, `Expected epoch=${state.epoch}`);
        this.#saveState(state);
        return { status: 409, verdict: 'STALE_EPOCH', result: null, receipt };
      }
      if (claims.aud !== this.expectedAudience) {
        const receipt = this.#appendReceipt(state, 403, 'AUDIENCE_MISMATCH', executionId, `Expected aud=${this.expectedAudience}`);
        this.#saveState(state);
        return { status: 403, verdict: 'AUDIENCE_MISMATCH', result: null, receipt };
      }
      if (state.consumedTokens.includes(claims.token)) {
        const receipt = this.#appendReceipt(state, 409, 'TOKEN_REPLAY', executionId, 'Token already consumed');
        this.#saveState(state);
        return { status: 409, verdict: 'TOKEN_REPLAY', result: null, receipt };
      }
      if (executionId !== 'unknown' && state.consumedExecutionIds.includes(executionId)) {
        const receipt = this.#appendReceipt(state, 409, 'EXECUTION_ID_REPLAY', executionId, 'Execution ID already consumed');
        this.#saveState(state);
        return { status: 409, verdict: 'EXECUTION_ID_REPLAY', result: null, receipt };
      }

      let parsed;
      try {
        parsed = JSON.parse(rawBody);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const receipt = this.#appendReceipt(state, 400, 'INVALID_JSON_BODY', executionId, 'JSON body must be an object');
          this.#saveState(state);
          return { status: 400, verdict: 'INVALID_JSON_BODY', result: null, receipt };
        }
      } catch {
        const receipt = this.#appendReceipt(state, 400, 'INVALID_JSON_BODY', executionId, 'Malformed JSON body');
        this.#saveState(state);
        return { status: 400, verdict: 'INVALID_JSON_BODY', result: null, receipt };
      }

      state.consumedTokens.push(claims.token);
      if (executionId !== 'unknown') state.consumedExecutionIds.push(executionId);
      const result = sink(parsed);
      const receipt = this.#appendReceipt(state, 200, 'SATISFIED', executionId, 'Dispatched once under lock');
      this.#saveState(state);
      return { status: 200, verdict: 'SATISFIED', result, receipt };
    });

    if (!res.locked) {
      return { status: 503, verdict: 'LOCK_TIMEOUT', result: null, receipt: null };
    }
    return res.value;
  }

  readState() {
    return this.#loadState();
  }

  verifyChain() {
    const state = this.#loadState();
    let expectedPrev = '0'.repeat(64);
    for (let i = 0; i < state.receipts.length; i += 1) {
      const r = state.receipts[i];
      if (r.seq !== i + 1) return false;
      if (r.prev_hash !== expectedPrev) return false;
      const body = JSON.stringify({
        seq: r.seq,
        ts: r.ts,
        epoch: r.epoch,
        status: r.status,
        verdict: r.verdict,
        execution_id: r.execution_id,
        detail: r.detail,
        prev_hash: r.prev_hash,
      });
      const digest = createHash('sha256').update(body).digest('hex');
      if (digest !== r.entry_sha256) return false;
      expectedPrev = digest;
    }
    return true;
  }
}
