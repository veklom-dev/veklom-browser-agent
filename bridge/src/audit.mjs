// Append-only, hash-chained, AES-256-GCM encrypted audit ledger.
// Line: {v,seq,ts,prev,iv,tag,ct,hash}; hash = SHA-256(prev|seq|ts|iv|tag|ct); AAD = `${seq}|${prev}`.
import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { sha256hex, nowIso, E } from './util.mjs';

export const GENESIS = sha256hex('VEKLOM_BRIDGE_GENESIS');

export class AuditLog {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'audit.log');
    this.keyFile = path.join(dir, 'audit.key');
    this.seq = 0;
    this.prev = GENESIS;
    this.key = null;
  }

  init() {
    fs.mkdirSync(this.dir, { recursive: true });
    if (fs.existsSync(this.keyFile)) {
      this.key = Buffer.from(fs.readFileSync(this.keyFile, 'utf8').trim(), 'hex');
      if (this.key.length !== 32) throw new Error('audit.key is corrupt (expected 32 bytes of hex).');
    } else {
      this.key = randomBytes(32);
      fs.writeFileSync(this.keyFile, this.key.toString('hex'), { mode: 0o600 });
    }
    if (fs.existsSync(this.file)) {
      const lines = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean);
      if (lines.length) {
        const last = JSON.parse(lines[lines.length - 1]);
        this.seq = last.seq;
        this.prev = last.hash;
      }
    }
    return this;
  }

  /** Synchronous so that "record intent, then act" ordering is guaranteed. Throws E.audit on failure. */
  append(entry) {
    try {
      const seq = this.seq + 1;
      const ts = nowIso();
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', this.key, iv);
      cipher.setAAD(Buffer.from(`${seq}|${this.prev}`));
      const ct = Buffer.concat([cipher.update(JSON.stringify(entry), 'utf8'), cipher.final()]).toString('base64');
      const tag = cipher.getAuthTag().toString('base64');
      const ivB = iv.toString('base64');
      const hash = sha256hex(`${this.prev}|${seq}|${ts}|${ivB}|${tag}|${ct}`);
      const line = JSON.stringify({ v: 1, seq, ts, prev: this.prev, iv: ivB, tag, ct, hash });
      fs.appendFileSync(this.file, line + '\n');
      this.seq = seq;
      this.prev = hash;
      return seq;
    } catch (err) {
      throw E.audit(err instanceof Error ? err.message : String(err));
    }
  }

  _decrypt(rec) {
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(rec.iv, 'base64'));
    decipher.setAAD(Buffer.from(`${rec.seq}|${rec.prev}`));
    decipher.setAuthTag(Buffer.from(rec.tag, 'base64'));
    const pt = Buffer.concat([decipher.update(Buffer.from(rec.ct, 'base64')), decipher.final()]);
    return JSON.parse(pt.toString('utf8'));
  }

  /** Verify hash chain + GCM authentication of every record. */
  verify() {
    if (!fs.existsSync(this.file)) return { ok: true, records: 0, head: GENESIS };
    const lines = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean);
    let prev = GENESIS;
    let n = 0;
    for (const line of lines) {
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        return { ok: false, records: n, error: `line ${n + 1}: not valid JSON` };
      }
      n += 1;
      if (rec.seq !== n) return { ok: false, records: n - 1, error: `seq gap at line ${n} (found ${rec.seq})` };
      if (rec.prev !== prev) return { ok: false, records: n - 1, error: `chain break at seq ${rec.seq}` };
      const expect = sha256hex(`${rec.prev}|${rec.seq}|${rec.ts}|${rec.iv}|${rec.tag}|${rec.ct}`);
      if (expect !== rec.hash) return { ok: false, records: n - 1, error: `hash mismatch at seq ${rec.seq}` };
      try {
        this._decrypt(rec);
      } catch {
        return { ok: false, records: n - 1, error: `authentication failed at seq ${rec.seq}` };
      }
      prev = rec.hash;
    }
    return { ok: true, records: n, head: prev };
  }

  tail(limit = 20) {
    if (!fs.existsSync(this.file)) return [];
    const lines = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean).slice(-limit);
    return lines.map((l) => {
      const rec = JSON.parse(l);
      return { seq: rec.seq, ts: rec.ts, ...this._decrypt(rec) };
    });
  }
}
