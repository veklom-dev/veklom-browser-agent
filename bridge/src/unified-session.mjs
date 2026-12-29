// VEKLOM-UNIFIED-SESSION-001: Single Closed-Loop 5-Stage Governed Session Engine.
// Tools (minimal MCP surface):
//   veklom_create_session, veklom_update_params, veklom_execute_governed,
//   veklom_get_evidence, veklom_propose_patch

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { evaluateCascade } from './authority-cascade.mjs';

export const POLICY_BOUNDS = Object.freeze({
  MAX_FOLD_DEPTH: 8,
  MAX_TOKEN_CAP: 4096,
  POLICY_VERSION: 'veklom-policy-v1.0',
});

function canonicalStringify(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(canonicalStringify).join(',')}]`;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(',')}}`;
}

export function computeReceiptDigest(payload) {
  return crypto.createHash('sha256').update(canonicalStringify(payload)).digest('hex');
}

function wrapMcp(structuredContent, isError = false) {
  return {
    isError,
    structuredContent,
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  };
}

export class UnifiedSessionStore {
  constructor({ storePath = null } = {}) {
    this.storePath = storePath;
    this.sessions = new Map();
    this.receipts = new Map();
    this.chainHeads = new Map();
    this.idempotencyCache = new Map();
    if (this.storePath) {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      this._loadFromDisk();
    }
  }

  _loadFromDisk() {
    if (!this.storePath || !fs.existsSync(this.storePath)) return;
    const raw = fs.readFileSync(this.storePath, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      const rec = JSON.parse(line);
      const { session_id, trace_id, actor, version, params, receipt_digest } = rec;
      if (!this.sessions.has(session_id)) {
        this.sessions.set(session_id, {
          session_id,
          trace_id,
          actor: actor || 'copilot-ide-agent',
          version,
          params,
          last_receipt: rec,
        });
      } else {
        const s = this.sessions.get(session_id);
        s.version = version;
        s.params = params;
        s.last_receipt = rec;
      }
      if (!this.receipts.has(session_id)) this.receipts.set(session_id, []);
      this.receipts.get(session_id).push(rec);
      this.chainHeads.set(session_id, receipt_digest);
      if (rec.idempotency_key) {
        this.idempotencyCache.set(`${session_id}:${rec.idempotency_key}`, rec);
      }
    }
  }

  _appendDurable(receipt) {
    if (!this.storePath) return false;
    const lockPath = `${this.storePath}.lock`;
    const deadline = Date.now() + 5000;
    let lockFd = null;
    while (lockFd === null) {
      try {
        lockFd = fs.openSync(lockPath, 'wx');
      } catch (err) {
        if (err && err.code === 'EEXIST' && Date.now() < deadline) {
          // Wait briefly using Atomics.wait without blocking event loop permanently
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
          continue;
        }
        throw err;
      }
    }
    try {
      const line = JSON.stringify(receipt) + '\n';
      const fd = fs.openSync(this.storePath, 'a');
      try {
        fs.writeSync(fd, line, 'utf8');
        fs.fsyncSync(fd);
        return true;
      } finally {
        fs.closeSync(fd);
      }
    } finally {
      try { fs.closeSync(lockFd); } catch { /* ignore */ }
      try { fs.unlinkSync(lockPath); } catch { /* ignore */ }
    }
  }

  verifyChain(session_id) {
    const list = this.receipts.get(session_id);
    if (!list || list.length === 0) {
      return { ok: false, error: 'SESSION_NOT_FOUND', session_id, checked: 0 };
    }
    let expectedPrev = 'GENESIS';
    for (let i = 0; i < list.length; i += 1) {
      const rec = list[i];
      if (rec.prev_hash !== expectedPrev) {
        return { ok: false, error: 'CHAIN_LINK_BROKEN', session_id, index: i, expectedPrev, actualPrev: rec.prev_hash };
      }
      const { receipt_digest, trace_id: _t, span_name: _s, durable: _d, ...core } = rec;
      const computed = computeReceiptDigest(core);
      if (computed !== receipt_digest) {
        return { ok: false, error: 'DIGEST_MISMATCH', session_id, index: i, expected: receipt_digest, computed };
      }
      expectedPrev = receipt_digest;
    }
    return { ok: true, session_id, checked: list.length, head_digest: expectedPrev };
  }

  verifyAllFromDisk() {
    if (!this.storePath || !fs.existsSync(this.storePath)) {
      return { ok: false, error: 'STORE_FILE_MISSING', storePath: this.storePath };
    }
    const fresh = new UnifiedSessionStore({ storePath: this.storePath });
    const results = [];
    for (const session_id of fresh.sessions.keys()) {
      results.push(fresh.verifyChain(session_id));
    }
    return {
      ok: results.every((r) => r.ok),
      sessions_checked: results.length,
      results,
    };
  }

  /**
   * Create a detached HMAC-SHA256 anchor over the current chain head for a session.
   * Store the returned anchor outside the JSONL log boundary to detect full-file rewrites.
   */
  exportAnchor(session_id, secret) {
    if (!secret || typeof secret !== 'string') {
      throw new Error('ANCHOR_SECRET_REQUIRED');
    }
    const chain = this.verifyChain(session_id);
    if (!chain.ok) return { ok: false, error: chain.error, session_id };
    const payload = {
      session_id,
      checked: chain.checked,
      head_digest: chain.head_digest,
      anchored_at: new Date().toISOString(),
    };
    const sig = crypto.createHmac('sha256', secret).update(canonicalStringify(payload)).digest('hex');
    return { ok: true, ...payload, sig };
  }

  /**
   * Create a detached Ed25519 asymmetric anchor signed by an external private key.
   * The audited host only needs the corresponding public key to verify anchors.
   */
  exportEd25519Anchor(session_id, privateKeyPem) {
    if (!privateKeyPem) throw new Error('ED25519_PRIVATE_KEY_REQUIRED');
    const chain = this.verifyChain(session_id);
    if (!chain.ok) return { ok: false, error: chain.error, session_id };
    const payload = {
      alg: 'Ed25519',
      session_id,
      checked: chain.checked,
      head_digest: chain.head_digest,
      anchored_at: new Date().toISOString(),
    };
    const sig = crypto.sign(null, Buffer.from(canonicalStringify(payload), 'utf8'), privateKeyPem).toString('base64url');
    return { ok: true, ...payload, sig };
  }

  /**
   * Verify a session's chain head against a detached Ed25519 anchor using only the public key.
   */
  verifyEd25519Anchor(anchor, publicKeyPem) {
    if (!anchor || !publicKeyPem) return { ok: false, error: 'ANCHOR_OR_KEY_MISSING' };
    const { sig, ok: _ok, ...payload } = anchor;
    let valid = false;
    try {
      valid = crypto.verify(
        null,
        Buffer.from(canonicalStringify(payload), 'utf8'),
        publicKeyPem,
        Buffer.from(sig, 'base64url'),
      );
    } catch {
      return { ok: false, error: 'ANCHOR_SIGNATURE_INVALID' };
    }
    if (!valid) return { ok: false, error: 'ANCHOR_SIGNATURE_INVALID' };
    const chain = this.verifyChain(payload.session_id);
    if (!chain.ok) return { ok: false, error: chain.error, session_id: payload.session_id };
    if (chain.checked < payload.checked) return { ok: false, error: 'CHAIN_TRUNCATED', expected: payload.checked, actual: chain.checked };
    const anchoredRec = this.receipts.get(payload.session_id)?.[payload.checked - 1];
    if (!anchoredRec || anchoredRec.receipt_digest !== payload.head_digest) {
      return { ok: false, error: 'ANCHOR_HEAD_MISMATCH', session_id: payload.session_id };
    }
    return { ok: true, alg: 'Ed25519', session_id: payload.session_id, anchored_checked: payload.checked, current_checked: chain.checked };
  }

  /**
   * Verify a session's current chain head against an externally stored HMAC anchor.
   */
  verifyAnchor(anchor, secret) {
    if (!anchor || !secret) return { ok: false, error: 'ANCHOR_OR_SECRET_MISSING' };
    const { sig, ok: _ok, ...payload } = anchor;
    const expectedSig = crypto.createHmac('sha256', secret).update(canonicalStringify(payload)).digest('hex');
    if (sig !== expectedSig) return { ok: false, error: 'ANCHOR_SIGNATURE_INVALID' };
    const chain = this.verifyChain(payload.session_id);
    if (!chain.ok) return { ok: false, error: chain.error, session_id: payload.session_id };
    if (chain.checked < payload.checked) return { ok: false, error: 'CHAIN_TRUNCATED', expected: payload.checked, actual: chain.checked };
    const anchoredRec = this.receipts.get(payload.session_id)?.[payload.checked - 1];
    if (!anchoredRec || anchoredRec.receipt_digest !== payload.head_digest) {
      return { ok: false, error: 'ANCHOR_HEAD_MISMATCH', session_id: payload.session_id };
    }
    return { ok: true, session_id: payload.session_id, anchored_checked: payload.checked, current_checked: chain.checked };
  }

  _record(session, toolName, decisionType, violations = [], extra = {}) {
    const prev_hash = this.chainHeads.get(session.session_id) || 'GENESIS';
    const core = {
      session_id: session.session_id,
      version: session.version,
      tool: toolName,
      policy_version: POLICY_BOUNDS.POLICY_VERSION,
      decision_type: decisionType,
      receipt_tier: 'verified-deterministic',
      prev_hash,
      params: session.params,
      violations,
      ...extra,
    };
    const receipt_digest = computeReceiptDigest(core);
    const receipt = {
      ...core,
      receipt_digest,
      trace_id: session.trace_id,
      span_name: `execute_tool ${toolName}`,
    };
    receipt.durable = this._appendDurable(receipt);
    if (!this.receipts.has(session.session_id)) this.receipts.set(session.session_id, []);
    this.receipts.get(session.session_id).push(receipt);
    this.chainHeads.set(session.session_id, receipt_digest);
    session.last_receipt = receipt;
    return receipt;
  }

  createSession({ actor = 'copilot-ide-agent', params = {} } = {}) {
    const session_id = `vks_${crypto.randomBytes(6).toString('hex')}`;
    const trace_id = crypto.randomBytes(16).toString('hex');
    const session = {
      session_id,
      trace_id,
      actor,
      version: 1,
      params: { fold_depth: 4, token_cap: 2048, ...params },
      last_receipt: null,
    };
    this.sessions.set(session_id, session);
    const receipt = this._record(session, 'veklom_create_session', 'allow');
    return wrapMcp({ session_id, version: session.version, trace_id, params: session.params, receipt });
  }

  updateParams({ session_id, expected_version, params = {} } = {}) {
    const session = this.sessions.get(session_id);
    if (!session) return wrapMcp({ error: 'SESSION_NOT_FOUND', session_id }, true);
    if (expected_version !== session.version) {
      return wrapMcp({ error: 'VERSION_CONFLICT', status: 409, expected_version, current_version: session.version }, true);
    }
    session.params = { ...session.params, ...params };
    session.version += 1;
    const receipt = this._record(session, 'veklom_update_params', 'allow');
    return wrapMcp({ session_id, version: session.version, params: session.params, receipt });
  }

  executeGoverned({ session_id, eStopActive = false } = {}) {
    const session = this.sessions.get(session_id);
    if (!session) return wrapMcp({ error: 'SESSION_NOT_FOUND', session_id }, true);

    const cascade = evaluateCascade({
      action: 'execute_simulation',
      readOnlyHint: false,
      consequentialHint: true,
      hasValidPermit: !eStopActive,
      eStopActive,
    });

    const violations = [];
    if (!cascade.allow) violations.push(eStopActive ? 'E_STOP_ACTIVE' : 'AUTHORITY_DENIED');
    if (session.params.fold_depth > POLICY_BOUNDS.MAX_FOLD_DEPTH) violations.push('FOLD_DEPTH_EXCEEDED');
    if (session.params.token_cap > POLICY_BOUNDS.MAX_TOKEN_CAP) violations.push('TOKEN_CAP_EXCEEDED');

    const refused = violations.length > 0;
    const decisionType = refused ? 'policy_refusal' : 'allow';
    const receipt = this._record(session, 'veklom_execute_governed', decisionType, violations);
    return wrapMcp({ session_id, version: session.version, decision_type: decisionType, violations, receipt }, refused);
  }

  getEvidence({ session_id } = {}) {
    const session = this.sessions.get(session_id);
    if (!session) return wrapMcp({ error: 'SESSION_NOT_FOUND', session_id }, true);
    return wrapMcp({
      session_id,
      version: session.version,
      trace_id: session.trace_id,
      last_receipt: session.last_receipt,
      history: this.receipts.get(session_id) || [],
    });
  }

  proposePatch({ session_id, expected_version, patch = {} } = {}) {
    return this.updateParams({ session_id, expected_version, params: patch });
  }
}
