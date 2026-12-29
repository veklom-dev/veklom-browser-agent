// HTTP client used by the CLI and the MCP server (agent credential by default).
import { Store, bridgeHome } from './config.mjs';
import { BridgeError } from './util.mjs';

export class BridgeClient {
  constructor({ home, port, role = 'agent' } = {}) {
    this.store = new Store(bridgeHome(home));
    this.role = role;
    this.portOverride = port;
  }

  base() {
    const port = this.portOverride || this.store.config().port;
    return `http://127.0.0.1:${port}`;
  }

  token() {
    return this.role === 'operator' ? this.store.operatorToken() : this.store.agentToken();
  }

  async request(method, path, body, { auth = true, timeoutMs = 300000 } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (auth) headers.Authorization = `Bearer ${this.token()}`;
    let res;
    try {
      res = await fetch(this.base() + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new BridgeError('daemon_unreachable', `Cannot reach the bridge daemon at ${this.base()} (is "vbridge serve" running?).`, 503);
    }
    let json;
    try { json = await res.json(); } catch { throw new BridgeError('bad_response', `Bridge returned non-JSON (HTTP ${res.status}).`, 502); }
    if (!res.ok || json.ok === false) {
      const er = json.error || {};
      throw new BridgeError(er.code || 'error', er.message || `HTTP ${res.status}`, res.status, er);
    }
    return json;
  }

  status() { return this.request('GET', '/v1/status'); }
  tools() { return this.request('GET', '/v1/tools'); }
  call(tool, args = {}, dryRun = false) { return this.request('POST', '/v1/tools/call', { tool, args, dryRun }); }
}

/** Process exit codes shared by the CLI. */
export function exitCodeFor(err) {
  const c = err?.code;
  if (c === 'unauthorized') return 3;
  if (['policy_denied', 'approval_denied', 'forbidden', 'origin_denied'].includes(c)) return 4;
  if (c === 'estop_engaged') return 5;
  if (['daemon_unreachable', 'browser_unavailable', 'approval_unavailable'].includes(c)) return 6;
  if (['approval_timeout', 'browser_timeout'].includes(c)) return 7;
  if (['invalid_request', 'unknown_tool', 'payload_too_large'].includes(c)) return 2;
  return 1;
}
