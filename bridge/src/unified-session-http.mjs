// Stateless HTTP + MCP JSON-RPC 2.0 transport for VEKLOM-UNIFIED-SESSION-001.
// Zero external dependencies; designed to run on 127.0.0.1 loopback or behind an authenticated gateway.

import http from 'node:http';
import crypto from 'node:crypto';
import { UnifiedSessionStore } from './unified-session.mjs';

export const ROLE_PERMISSIONS = Object.freeze({
  creator: new Set(['create', 'params', 'execute', 'evidence', 'verify', 'patch']),
  collaborator: new Set(['params', 'evidence', 'patch']),
  supervisor: new Set(['evidence', 'verify']),
});

export function signActorToken({ actor, role, secret, ttlMs = 60 * 60 * 1000 }) {
  if (!actor || !role || !secret) throw new Error('TOKEN_FIELDS_REQUIRED');
  if (!ROLE_PERMISSIONS[role]) throw new Error(`UNKNOWN_ROLE: ${role}`);
  const payload = { actor, role, exp: Date.now() + ttlMs };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyActorToken(token, secret) {
  if (!token || !secret || typeof token !== 'string') return { ok: false, error: 'TOKEN_MISSING' };
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false, error: 'TOKEN_MALFORMED' };
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: 'TOKEN_SIGNATURE_INVALID' };
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, error: 'TOKEN_PAYLOAD_INVALID' };
  }
  if (!payload.exp || Date.now() > payload.exp) return { ok: false, error: 'TOKEN_EXPIRED' };
  if (!ROLE_PERMISSIONS[payload.role]) return { ok: false, error: 'TOKEN_ROLE_INVALID' };
  return { ok: true, actor: payload.actor, role: payload.role };
}

export const UNIFIED_MCP_TOOLS = Object.freeze([
  {
    name: 'veklom_create_session',
    description: 'Create a governed VEKLOM session with initial simulation parameters.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        actor: { type: 'string' },
        params: { type: 'object' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'veklom_update_params',
    description: 'Update session parameters with optimistic locking (expected_version).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['session_id', 'expected_version'],
      properties: {
        session_id: { type: 'string' },
        expected_version: { type: 'number' },
        params: { type: 'object' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'veklom_execute_governed',
    description: 'Execute governed simulation against policy bounds and E-Stop.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['session_id'],
      properties: {
        session_id: { type: 'string' },
        eStopActive: { type: 'boolean' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'veklom_get_evidence',
    description: 'Retrieve session evidence and full hash-chained receipt history.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['session_id'],
      properties: {
        session_id: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'veklom_propose_patch',
    description: 'Propose a parameter patch to remediate a policy violation.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['session_id', 'expected_version'],
      properties: {
        session_id: { type: 'string' },
        expected_version: { type: 'number' },
        patch: { type: 'object' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
]);

function readJsonBody(req, maxBytes = 1024 * 256) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function dispatchTool(store, name, args = {}) {
  switch (name) {
    case 'veklom_create_session':
      return store.createSession(args);
    case 'veklom_update_params':
      return store.updateParams(args);
    case 'veklom_execute_governed':
      return store.executeGoverned(args);
    case 'veklom_get_evidence':
      return store.getEvidence(args);
    case 'veklom_propose_patch':
      return store.proposePatch(args);
    default:
      return null;
  }
}

function statusFromMcp(result, okStatus = 200) {
  if (!result.isError) return okStatus;
  const sc = result.structuredContent || {};
  if (sc.error === 'SESSION_NOT_FOUND') return 404;
  if (sc.error === 'VERSION_CONFLICT') return 409;
  if (Array.isArray(sc.violations) && sc.violations.includes('E_STOP_ACTIVE')) return 423;
  return 403;
}

export function createUnifiedSessionServer({ store = new UnifiedSessionStore(), authSecret = null } = {}) {
  function checkAuth(req, requiredPerm) {
    if (!authSecret) return { ok: true, actor: 'loopback', role: 'creator' };
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const verified = verifyActorToken(token, authSecret);
    if (!verified.ok) return { ok: false, status: 401, error: verified.error };
    if (requiredPerm && !ROLE_PERMISSIONS[verified.role].has(requiredPerm)) {
      return { ok: false, status: 403, error: 'FORBIDDEN_ROLE', role: verified.role, required: requiredPerm };
    }
    return verified;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const method = req.method || 'GET';

    if (method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, {
        ok: true,
        service: 'veklom-unified-session-001',
        durable: Boolean(store.storePath),
        rbac: Boolean(authSecret),
        sessions: store.sessions.size,
      });
    }

    if (method === 'POST' && url.pathname === '/mcp') {
      const auth = checkAuth(req, null);
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });
      let msg;
      try {
        msg = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } });
      }
      const { id = null, method: rpcMethod, params = {} } = msg || {};
      if (rpcMethod === 'initialize') {
        return sendJson(res, 200, {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'veklom-unified-session-001', version: '1.0.0' },
          },
        });
      }
      if (rpcMethod === 'tools/list') {
        return sendJson(res, 200, { jsonrpc: '2.0', id, result: { tools: UNIFIED_MCP_TOOLS } });
      }
      if (rpcMethod === 'tools/call') {
        const permMap = {
          veklom_create_session: 'create',
          veklom_update_params: 'params',
          veklom_execute_governed: 'execute',
          veklom_get_evidence: 'evidence',
          veklom_propose_patch: 'patch',
        };
        const toolAuth = checkAuth(req, permMap[params.name] || null);
        if (!toolAuth.ok) return sendJson(res, toolAuth.status, { error: toolAuth.error, role: toolAuth.role });
        const result = dispatchTool(store, params.name, params.arguments || {});
        if (!result) {
          return sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Unknown tool: ${params.name}` },
          });
        }
        return sendJson(res, 200, { jsonrpc: '2.0', id, result });
      }
      return sendJson(res, 200, {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${rpcMethod}` },
      });
    }

    if (method === 'POST' && url.pathname === '/api/unified-session') {
      const auth = checkAuth(req, 'create');
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error, role: auth.role });
      const body = await readJsonBody(req).catch(() => null);
      if (!body) return sendJson(res, 400, { error: 'INVALID_JSON' });
      const result = store.createSession({ ...body, actor: body.actor || auth.actor });
      return sendJson(res, statusFromMcp(result, 201), result.structuredContent);
    }

    const match = url.pathname.match(/^\/api\/unified-session\/([^/]+)\/(params|execute|evidence|verify)$/);
    if (match) {
      const session_id = decodeURIComponent(match[1]);
      const op = match[2];
      const auth = checkAuth(req, op);
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error, role: auth.role });
      if (op === 'params' && method === 'PATCH') {
        const body = await readJsonBody(req).catch(() => null);
        if (!body) return sendJson(res, 400, { error: 'INVALID_JSON' });
        const result = store.updateParams({ ...body, session_id });
        return sendJson(res, statusFromMcp(result, 200), result.structuredContent);
      }
      if (op === 'execute' && method === 'POST') {
        const body = await readJsonBody(req).catch(() => null);
        if (!body) return sendJson(res, 400, { error: 'INVALID_JSON' });
        const result = store.executeGoverned({ ...body, session_id });
        return sendJson(res, statusFromMcp(result, 200), result.structuredContent);
      }
      if (op === 'evidence' && method === 'GET') {
        const result = store.getEvidence({ session_id });
        return sendJson(res, statusFromMcp(result, 200), result.structuredContent);
      }
      if (op === 'verify' && method === 'GET') {
        const verification = store.verifyChain(session_id);
        return sendJson(res, verification.ok ? 200 : 409, verification);
      }
    }

    return sendJson(res, 404, { error: 'NOT_FOUND', path: url.pathname });
  });

  return { server, store };
}
