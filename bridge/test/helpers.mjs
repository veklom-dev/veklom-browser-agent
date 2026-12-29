// Test harness: spins up a real bridge on an ephemeral port and a raw RFC6455 client that plays the extension.
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createBridge } from '../src/server.mjs';

export const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
export const EXT_ORIGIN = `chrome-extension://${EXT_ID}`;

export async function makeEnv(config = {}, bridgeOpts = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vbridge-root-'));
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'vbridge-home-'));
  const bridge = await createBridge({ home, port: 0, extensionId: EXT_ID, ...bridgeOpts, config: { allowedRoots: [root], ...config } });
  await bridge.start();
  const base = `http://127.0.0.1:${bridge.port}`;
  const tok = { agent: bridge.store.agentToken(), operator: bridge.store.operatorToken() };
  const api = async (method, p, { body, role = 'agent', origin, headers = {}, raw } = {}) => {
    const h = { 'Content-Type': 'application/json', ...headers };
    if (role) h.Authorization = `Bearer ${tok[role]}`;
    if (origin) h.Origin = origin;
    const res = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, raw: raw ? res : undefined };
  };
  const call = (tool, args, opts = {}) => api('POST', '/v1/tools/call', { body: { tool, args, ...(opts.dryRun ? { dryRun: true } : {}) }, role: opts.role ?? 'agent' });
  const cleanup = async () => {
    await bridge.stop();
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(home, { recursive: true, force: true });
  };
  return { bridge, root, home, base, tok, api, call, cleanup };
}

function maskedFrame(opcode, payload) {
  const len = payload.length;
  const mask = randomBytes(4);
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, 0x80 | len]);
  else { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
  const body = Buffer.from(payload);
  for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
  return Buffer.concat([head, mask, body]);
}

export class FakeExtension {
  constructor(socket, env, head) {
    this.socket = socket;
    this.env = env;
    this.buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    this.messages = [];
    this.commandHandler = async () => { throw new Error('no handler'); };
    this.approvalPolicy = () => 'approve';
    this.approvalsSeen = [];
    this.closed = false;
    socket.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); this._drain(); });
    socket.on('close', () => { this.closed = true; });
    socket.on('error', () => {});
    if (this.buf.length) this._drain(); // frames that arrived glued to the 101 response
  }
  _drain() {
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const opcode = b[0] & 0x0f;
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      if (b.length < off + len) return;
      const payload = b.subarray(off, off + len);
      this.buf = b.subarray(off + len);
      if (opcode === 0x1) this._onMessage(JSON.parse(payload.toString('utf8')));
      if (opcode === 0x8) { this.closed = true; }
    }
  }
  async _onMessage(m) {
    this.messages.push(m);
    if (m.t === 'command') {
      try {
        const result = await this.commandHandler(m.tool, m.args);
        this.send({ t: 'result', id: m.id, ok: true, result });
      } catch (e) {
        this.send({ t: 'result', id: m.id, ok: false, error: { code: 'browser_error', message: e.message } });
      }
    } else if (m.t === 'approval_request') {
      this.approvalsSeen.push(m.approval);
      const d = this.approvalPolicy(m.approval);
      if (d) await this.env.api('POST', `/v1/approvals/${m.approval.id}`, { body: { decision: d }, role: 'operator', origin: EXT_ORIGIN });
    }
  }
  send(obj) { this.socket.write(maskedFrame(0x1, Buffer.from(JSON.stringify(obj)))); }
  close() { try { this.socket.write(maskedFrame(0x8, Buffer.from([0x03, 0xe8]))); } catch {} this.socket.destroy(); }
  async waitFor(pred, ms = 3000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const f = this.messages.find(pred); if (f) return f; await new Promise((r) => setTimeout(r, 15)); }
    throw new Error('waitFor timeout');
  }
}

export function connectExtension(env, { origin = EXT_ORIGIN, token = env.tok.operator, protocols } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: env.bridge.port, path: '/v1/ws',
      headers: {
        Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        'Sec-WebSocket-Protocol': protocols ?? `veklom.v1, bearer.${token}`,
        ...(origin ? { Origin: origin } : {}),
      },
    });
    req.on('upgrade', (res, socket, head) => resolve(new FakeExtension(socket, env, head)));
    req.on('response', (res) => reject(Object.assign(new Error(`upgrade refused: ${res.statusCode}`), { status: res.statusCode })));
    req.on('error', reject);
    req.end();
  });
}
