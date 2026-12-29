#!/usr/bin/env node
// vbridge — daemon + CLI for the Veklom browser/local bridge.
import path from 'node:path';
import { createBridge } from '../src/server.mjs';
import { BridgeClient, exitCodeFor } from '../src/client.mjs';
import { Store, bridgeHome } from '../src/config.mjs';
import { AuditLog } from '../src/audit.mjs';
import { runMcp } from '../src/mcp.mjs';
import { VERSION } from '../src/util.mjs';

const HELP = `vbridge ${VERSION} — Veklom browser + local-system bridge

Usage: vbridge <command> [options]

Commands:
  serve                       Run the daemon on 127.0.0.1 (default port 47821)
  status                      Daemon, browser link, e-stop and policy summary
  tools                       List the canonical tool contract
  call <tool> [--args JSON]   Call a tool (add --dry-run to preview policy only)
  pair                        Print a one-time pairing code for the extension
  estop | resume              Engage / release the emergency stop (resume = operator)
  audit verify | tail [-n N]  Verify the hash-chained ledger / show recent entries
  config show                 Show config
  config roots add|remove <dir>
  config exec allow|deny <program>
  config auto-approve add|remove <browser_act:scroll|browser_act:fill>
  mcp                         Run the MCP server on stdio (agent credential)

Global options: --json  --dry-run  --home <dir>  --port <n>  -h/--help
Exit codes: 0 ok · 1 error · 2 usage/invalid · 3 auth · 4 denied · 5 e-stop · 6 unavailable · 7 timeout`;

function parse(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--args') opts.args = argv[++i];
    else if (a === '--home') opts.home = argv[++i];
    else if (a === '--port') opts.port = Number(argv[++i]);
    else if (a === '-n') opts.n = Number(argv[++i]);
    else opts._.push(a);
  }
  return opts;
}

const out = (o, human) => console.log(o.json ? JSON.stringify(human.json ?? human.obj, null, 2) : human.text);
const usage = (m) => { console.error(m || HELP); process.exit(2); };

async function main() {
  const o = parse(process.argv.slice(2));
  const [cmd, sub, arg] = o._;
  if (o.help || !cmd) { console.log(HELP); return; }
  const home = bridgeHome(o.home);

  if (cmd === 'serve') {
    const bridge = await createBridge({ home, port: o.port });
    const port = await bridge.start();
    const cfg = bridge.store.config();
    console.log(`veklom-bridge ${VERSION} listening on http://127.0.0.1:${port}`);
    console.log(`home:  ${home}`);
    console.log(`roots: ${bridge.paths.roots.join(', ') || '(none — file/exec tools will refuse until you run: vbridge config roots add <dir>)'}`);
    console.log(`exec allow: ${cfg.execAllow.join(', ') || '(none)'}   e-stop: ${bridge.store.estopEngaged() ? 'ENGAGED' : 'off'}`);
    if (!bridge.store.aclHardened) console.warn('WARNING: could not restrict token file permissions to your user; protect this folder manually.');
    console.log('Pair the extension with: vbridge pair   (then paste the code in the side panel → Bridge tab)');
    const stop = async () => { await bridge.stop(); process.exit(0); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    return;
  }

  if (cmd === 'mcp') return runMcp({ home, port: o.port });

  // Offline commands that do not need the daemon
  if (cmd === 'config') {
    const store = new Store(home).init();
    const cfg = store.config();
    const key = sub;
    const act = arg;
    const val = o._[3];
    const save = () => { store.saveConfig(cfg); console.log(o.json ? JSON.stringify(cfg, null, 2) : 'Saved. (The running daemon picks this up on the next call.)'); };
    if (key === 'show' || !key) return console.log(JSON.stringify({ home, ...cfg }, null, 2));
    if (key === 'roots') {
      if (!val) return usage('usage: vbridge config roots add|remove <dir>');
      const abs = path.resolve(val);
      if (act === 'add') { if (!cfg.allowedRoots.includes(abs)) cfg.allowedRoots.push(abs); return save(); }
      if (act === 'remove') { cfg.allowedRoots = cfg.allowedRoots.filter((r) => r !== abs); return save(); }
    }
    if (key === 'exec') {
      if (!val) return usage('usage: vbridge config exec allow|deny <program>');
      if (act === 'allow') { if (!cfg.execAllow.includes(val)) cfg.execAllow.push(val); return save(); }
      if (act === 'deny') { cfg.execAllow = cfg.execAllow.filter((r) => r !== val); return save(); }
    }
    if (key === 'auto-approve') {
      const allowed = ['browser_act:scroll', 'browser_act:fill'];
      if (!allowed.includes(val)) return usage(`usage: vbridge config auto-approve add|remove <${allowed.join('|')}>`);
      if (act === 'add') { if (!cfg.autoApprove.includes(val)) cfg.autoApprove.push(val); return save(); }
      if (act === 'remove') { cfg.autoApprove = cfg.autoApprove.filter((r) => r !== val); return save(); }
    }
    return usage();
  }

  if (cmd === 'audit' && sub === 'verify' && o.home) {
    // offline verification is possible because we hold the key on disk
  }

  const client = new BridgeClient({ home, port: o.port, role: cmd === 'resume' || cmd === 'pair' ? 'operator' : 'agent' });
  try {
    if (cmd === 'status') {
      const s = await client.status();
      return out(o, { obj: s, text: `daemon ${s.version} up ${s.uptimeSec}s · e-stop: ${s.estop ? 'ENGAGED' : 'off'}\nbrowser: ${s.browser.connected ? 'connected' : 'NOT connected'}${s.browser.info?.userAgent ? ` (${s.browser.info.userAgent})` : ''}\npending approvals: ${s.pendingApprovals}\nroots: ${s.policy.allowedRoots.join(', ') || '(none)'}\nexec allow: ${s.policy.execAllow.join(', ') || '(none)'}\nauto-approve: ${s.policy.autoApprove.join(', ') || '(none)'}\naudit: ${s.audit.ok ? 'verified' : 'BROKEN — ' + s.audit.error} (${s.audit.records} records)` });
    }
    if (cmd === 'tools') {
      const t = await client.tools();
      return out(o, { obj: t, text: t.tools.map((x) => `${x.name.padEnd(14)} ${x.risk.padEnd(6)} ${x.untrusted ? 'untrusted ' : '          '}${x.title}`).join('\n') });
    }
    if (cmd === 'call') {
      if (!sub) return usage('usage: vbridge call <tool> [--args JSON] [--dry-run]');
      let args = {};
      if (o.args) { try { args = JSON.parse(o.args); } catch { return usage('--args must be valid JSON'); } }
      const r = await client.call(sub, args, !!o.dryRun);
      return console.log(o.json ? JSON.stringify(r, null, 2) : o.dryRun ? `DRY RUN — risk=${r.policy.risk} approval=${r.policy.requiresApproval ? 'required' : 'not required'}${r.policy.critical ? ' CRITICAL' : ''}\n${r.policy.summary}` : JSON.stringify(r.result, null, 2));
    }
    if (cmd === 'pair') {
      const r = await client.request('POST', '/v1/pair/new');
      return out(o, { obj: r, text: `Pairing code: ${r.code}   (valid ${r.expiresInSec}s, single use)\nOpen the Veklom side panel → Bridge tab → paste it.` });
    }
    if (cmd === 'estop') { const r = await client.request('POST', '/v1/estop'); return out(o, { obj: r, text: 'E-STOP ENGAGED. All tool execution is blocked (HTTP 423) until: vbridge resume' }); }
    if (cmd === 'resume') { const r = await client.request('POST', '/v1/resume'); return out(o, { obj: r, text: 'E-stop released.' }); }
    if (cmd === 'connect' && sub === 'google') {
      const opClient = new BridgeClient({ home, port: o.port, role: 'operator' });
      const r = await opClient.request('POST', '/v1/google/auth-url');
      return out(o, { obj: r, text: `Open this URL in your browser to connect Veklom to Google (YouTube + Search Console):\n${r.authUrl}\n(Redirect URI to whitelist in Google Cloud Console: ${r.redirectUri})` });
    }
    if (cmd === 'playbook' && sub === 'heartbeat') {
      const r = await client.request('GET', '/v1/playbook/heartbeat');
      return out(o, { obj: r, text: `${r.mission} (Day ${r.currentDay})\nruns: ${r.heartbeat.runs} · scored: ${r.heartbeat.leadsScored} (Tier A: ${r.heartbeat.tierA}, Tier B: ${r.heartbeat.tierB}, skipped: ${r.heartbeat.skipped}, disqualified: ${r.heartbeat.disqualified})\nqueued: ${r.heartbeat.queued} (pending approval: ${r.pendingQueueCount}) · published: ${r.heartbeat.published} · last run: ${r.heartbeat.lastRunAt || 'never'}` });
    }
    if (cmd === 'audit') {
      if (sub === 'verify') {
        const r = await client.request('GET', '/v1/audit/verify');
        process.exitCode = r.ok ? 0 : 1;
        return out(o, { obj: r, text: r.ok ? `Ledger OK — ${r.records} records, head ${String(r.head).slice(0, 16)}…` : `Ledger BROKEN — ${r.error}` });
      }
      if (sub === 'tail') {
        const opClient = new BridgeClient({ home, port: o.port, role: 'operator' });
        const r = await opClient.request('GET', `/v1/audit?limit=${o.n || 20}`);
        return out(o, { obj: r, text: r.entries.map((e) => `#${e.seq} ${e.ts} ${e.event}${e.tool ? ' ' + e.tool : ''}${e.caller ? ' by ' + e.caller : ''}${e.decision ? ' → ' + e.decision : ''}${e.code ? ' [' + e.code + ']' : ''}`).join('\n') });
      }
    }
    return usage();
  } catch (e) {
    const code = exitCodeFor(e);
    if (o.json) console.error(JSON.stringify({ ok: false, error: { code: e.code || 'error', message: e.message } }));
    else console.error(`error [${e.code || 'error'}]: ${e.message}`);
    process.exit(code);
  }
}

main().catch((e) => { console.error(e?.stack || e); process.exit(1); });
