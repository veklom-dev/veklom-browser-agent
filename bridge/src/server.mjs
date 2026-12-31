// Veklom bridge daemon core: loopback HTTP + WebSocket, two credential classes, approvals, e-stop, audit.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Store, bridgeHome } from './config.mjs';
import { AuditLog } from './audit.mjs';
import { PathPolicy } from './paths.mjs';
import { WsConn, acceptKey } from './ws.mjs';
import { TOOL_MAP, publicManifest } from './tools.mjs';
import { SekedGovernor } from './governor.mjs';
import { sendOsNotification } from './notify.mjs';
import { PlaybookStore } from './playbook.mjs';
import { TrustLadder, adjudicateWithCouncil } from './council.mjs';
import { SkillDagRegistry, PipelineLeaseManager } from './skills-dag.mjs';
import { ComputeTokenBucket } from './token-bucket.mjs';
import { GoogleOAuthVault } from './google-oauth.mjs';
import { QuadrantMapCache } from './quadrant-map.mjs';
import { PerceptualControlLoop, ActiveInferenceSelector, validateDicisign, enforcePolicyHierarchy } from './tapa-engine.mjs';
import { SelfStateGuard } from './self-state-guard.mjs';
import { VisualEntropyGate } from './visual-entropy-gate.mjs';
import { System1FstRuntime, SerialEmbeddingCache } from './system1-fst-runtime.mjs';
import { PccCartridgeRouter } from './pcc-cartridge-router.mjs';
import { CdpDeltaObserver } from './cdp-delta-observer.mjs';
import { X402FairUsageMeter, X402_PRICING_SCHEDULE } from './x402-fair-usage.mjs';
import { RetirementMonitor, StigmergicTraceRouter } from './stigmergic-retirement.mjs';
import { FileLockedN8nAdapter } from './n8n-file-locked-adapter.mjs';
import { BridgeError, E, VERSION, validate, digestOf, safeEqual, randomHex } from './util.mjs';

const PAIR_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const pairCode = () => Array.from({ length: 8 }, () => PAIR_ALPHABET[Math.floor(Math.random() * PAIR_ALPHABET.length)]).join('');

export async function createBridge(opts = {}) {
  const home = bridgeHome(opts.home);
  const store = new Store(home).init();
  const audit = new AuditLog(home).init();
  const n8nAdapter = new FileLockedN8nAdapter(path.join(home, 'n8n-state'));
  const cappo = opts.cappo ? new (await import('./cappo-route.mjs')).CappoRoute(n8nAdapter,opts.cappo) : null;
  const host = '127.0.0.1';
  let cfg = store.config();
  if (opts.extensionId) cfg.extensionId = opts.extensionId;
  if (opts.config) cfg = { ...cfg, ...opts.config };
  const getCfg = () => ({ ...store.config(), ...(opts.extensionId ? { extensionId: opts.extensionId } : {}), ...(opts.config || {}) });

  let paths = new PathPolicy(getCfg().allowedRoots, [home]);
  let rootsKey = JSON.stringify(getCfg().allowedRoots);
  await paths.init();
  async function refreshPolicy() {
    const k = JSON.stringify(getCfg().allowedRoots);
    if (k !== rootsKey) {
      rootsKey = k;
      paths = new PathPolicy(getCfg().allowedRoots, [home]);
      await paths.init();
    }
  }

  const startedAt = Date.now();
  const governor = new SekedGovernor();
  const trust = new TrustLadder();
  const skillsDag = new SkillDagRegistry();
  const pipelines = new PipelineLeaseManager(skillsDag);
  const bucket = new ComputeTokenBucket(opts.tokenBucket);
  const google = new GoogleOAuthVault(home, audit.key);
  const quadrantCache = new QuadrantMapCache();
  const tapaPct = new PerceptualControlLoop(opts.tapa?.pct);
  const tapaAif = new ActiveInferenceSelector(opts.tapa?.aif);
  const entropyGate = new VisualEntropyGate(opts.entropyGate);
  const fstRuntime = new System1FstRuntime(opts.fst);
  const embeddingCache = new SerialEmbeddingCache(opts.embeddingCache);
  const cartridgeRouter = new PccCartridgeRouter();
  const cdpObserver = new CdpDeltaObserver();
  const x402Meter = new X402FairUsageMeter();
  const stigmergyRouter = new StigmergicTraceRouter();
  const retirementMonitor = new RetirementMonitor();
  const protectedSelfStateFiles = new Set(
    (opts.selfState?.protectedBasenames || [
      'config.json', 'veklom.yaml', 'SKILL.md', 'AGENTS.md',
      'manifest.json', 'vdx_policy.json', 'POLICY.json',
    ]).map((n) => String(n).toLowerCase())
  );
  const selfStateGuard = new SelfStateGuard({
    staticDirs: [home, ...(opts.selfState?.staticDirs || [])],
    staticFiles: opts.selfState?.staticFiles || [],
    dynamicDirs: opts.selfState?.dynamicDirs || [],
    publicKey: opts.selfState?.publicKey || null,
  });
  const tapaStats = { evaluated: 0, dicisignBlocked: 0, policyBlocked: 0, selfStateBlocked: 0, rebindingBlocked: 0 };
  const buildTapaStatus = () => ({
    pct: {
      kp: tapaPct.kp,
      ki: tapaPct.ki,
      kd: tapaPct.kd,
      tolerance: tapaPct.tolerance,
      persistentCount: tapaPct.persistentCount,
      reorganizations: tapaPct.reorganizations,
    },
    activeInference: {
      states: tapaAif.states,
      beliefs: { ...tapaAif.beliefs },
      entropy: tapaAif.getEntropy(),
    },
    entropyGate: { ...entropyGate.stats, alerts: entropyGate.alerts.length },
    selfState: {
      staticDirCount: selfStateGuard.staticDirs.length,
      protectedBasenames: [...protectedSelfStateFiles],
      blockedWrites: tapaStats.selfStateBlocked,
    },
    stats: { ...tapaStats },
  });
  const buildFstStatus = () => ({
    maxHammingDrift: fstRuntime.maxHammingDrift,
    workflowCount: fstRuntime._workflows.size,
    stats: { ...fstRuntime.stats },
    embeddingCache: { ...embeddingCache.stats },
  });
  const buildCartridgeStatus = () => ({
    router: cartridgeRouter.status(),
    cdpObserver: cdpObserver.status(),
  });
  const blobPermits = new Map(); // nonce -> { filePath, fileName, expectedSha256, mimeType, expiresAt, issuedEpoch, issuedHolder, redemptionPolicy }
  const idempotencyLedger = new Map(); // requestId -> { tool, argsDigest, caller, role, scope, epoch, response }
  let authorityEpoch = 1;
  let currentAuthorityHolder = 'operator';
  const revokedHolders = new Set();
  let sinkCommits = 0;
  const permitRedemptionPolicy = opts.permitRedemptionPolicy || 'current_authority_at_commit';
  const playbook = new PlaybookStore(home, opts.assetsFile);
  const telemetry = { succeeded: 0, failed: 0, policyDenied: 0, approvalDenied: 0, staleTargetsCaught: 0 };
  const approvals = new Map(); // id -> {…, resolve}
  const pairs = new Map(); // code -> expiresAt
  const rates = new Map();
  const pending = new Map(); // browser rpc id -> {resolve,reject,timer,peerId}
  const peers = new Map(); // peerId -> { id, conn, info }
  let activePeerId = null;
  let pairFails = [];
  let server;

  function detectBrowserName(ua = '') {
    const s = String(ua);
    if (/Edg\//.test(s)) return 'edge';
    if (/Ulaa/i.test(s)) return 'ulaa';
    if (/OPR\//.test(s)) return 'opera';
    if (/Brave/i.test(s)) return 'brave';
    if (/Chrome\//.test(s)) return 'chrome';
    return 'chromium';
  }

  function getActivePeer(target = null) {
    if (target) {
      const byId = peers.get(target);
      if (byId && !byId.conn.closed) return byId;
      const needle = String(target).toLowerCase();
      for (const entry of peers.values()) {
        if (!entry.conn.closed && entry.info.browserName === needle) return entry;
      }
    }
    if (activePeerId) {
      const entry = peers.get(activePeerId);
      if (entry && !entry.conn.closed) return entry;
    }
    let newest = null;
    for (const entry of peers.values()) {
      if (!entry.conn.closed && (!newest || entry.info.lastSeen >= newest.info.lastSeen)) {
        newest = entry;
      }
    }
    return newest;
  }

  function publicBrowsers() {
    return [...peers.values()]
      .filter((e) => !e.conn.closed)
      .map((e) => ({ id: e.id, active: e.id === activePeerId, ...e.info }));
  }

  const originOf = () => `chrome-extension://${getCfg().extensionId}`;

  // ── browser RPC (multi-browser hub: Chrome, Edge, Ulaa simultaneously) ──
  const browser = {
    connected: () => !!getActivePeer(),
    count: () => publicBrowsers().length,
    list: publicBrowsers,
    call(tool, args, timeoutMs = 20000) {
      const target = args?.browserId || args?.browser || null;
      const entry = getActivePeer(target);
      if (!entry) return Promise.reject(E.browserDown());
      const id = randomHex(8);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(E.browserTimeout()); }, timeoutMs);
        pending.set(id, { resolve, reject, timer, peerId: entry.id });
        entry.conn.send(JSON.stringify({ t: 'command', id, tool, args }));
      });
    },
  };

  function push(msg) {
    const payload = JSON.stringify(msg);
    for (const entry of peers.values()) {
      if (!entry.conn.closed) entry.conn.send(payload);
    }
  }

  // ── approvals ──
  function requestApproval(rec, timeoutMs) {
    const id = randomHex(8);
    return new Promise((resolve) => {
      const now = Date.now();
      const entry = { id, tool: rec.tool, risk: rec.risk, critical: !!rec.critical, summary: rec.summary, caller: rec.caller, argsDigest: rec.argsDigest, createdAt: now, expiresAt: now + timeoutMs };
      const timer = setTimeout(() => finish('timeout'), timeoutMs);
      const finish = (decision) => {
        if (!approvals.has(id)) return;
        clearTimeout(timer);
        approvals.delete(id);
        push({ t: 'approval_resolved', id, decision });
        resolve(decision);
      };
      approvals.set(id, { ...entry, finish });
      push({ t: 'approval_request', approval: entry });
      sendOsNotification(`Veklom Approval Needed: ${rec.tool}`, rec.summary);
    });
  }
  const publicApprovals = () => [...approvals.values()].map(({ finish, ...r }) => r);

  function recordGov(kind, detail = '') {
    if (kind === 'ok') telemetry.succeeded += 1;
    else if (kind === 'policy_denied') telemetry.policyDenied += 1;
    else if (kind === 'approval_denied') telemetry.approvalDenied += 1;
    else if (kind === 'stale_target') telemetry.staleTargetsCaught += 1;
    else telemetry.failed += 1;
    const tr = governor.record(kind, detail);
    if (tr.changed) {
      audit.append({ event: 'governor_transition', state: tr.state, reason: tr.reason });
      push({ t: 'governor', ...governor.snapshot() });
      sendOsNotification(`Veklom SEKED: ${tr.state}`, tr.reason);
      if (tr.state === 'HALT' && !store.estopEngaged()) engageEstop('seked_governor');
    }
  }

  // ── tool pipeline ──
  async function callTool({ tool: name, args = {}, role, agentId, scope = 'default', epoch = 1, dryRun = false, requestId = null, _metered = false }) {
    const caller = agentId || role;
    const base = { tool: name, caller, requestId, argsDigest: null };
    if (!_metered) {
      rateCheck(caller, name, args);
    }
    if (store.estopEngaged()) {
      audit.append({ ...base, event: 'blocked_estop' });
      throw E.estop();
    }
    if (trust.tier(caller) === 'REVOKED') {
      audit.append({ ...base, event: 'blocked_revoked' });
      throw new BridgeError('agent_revoked', `Caller "${caller}" is REVOKED on the 4-Tier Trust Ladder. Operator /v1/resume required.`, 423);
    }
    const tool = TOOL_MAP.get(name);
    if (!tool) throw E.unknownTool(name);
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw E.invalid('arguments must be a JSON object.');
    const errs = validate(tool.inputSchema, args);
    base.argsDigest = digestOf(args);
    if (errs.length) {
      audit.append({ ...base, event: 'rejected_schema', errors: errs.slice(0, 5) });
      throw E.invalid(`Invalid arguments: ${errs.slice(0, 5).join('; ')}`, { errors: errs.slice(0, 20) });
    }

    // P2HOST V6 Strict Replay Equivalence & Collision Guard (Tests A-F)
    if (requestId && !dryRun) {
      const prior = idempotencyLedger.get(requestId);
      if (prior) {
        const exactMatch =
          prior.tool === name &&
          prior.argsDigest === base.argsDigest &&
          prior.caller === caller &&
          prior.role === role &&
          prior.scope === scope &&
          prior.epoch === epoch;
        if (!exactMatch) {
          audit.append({ ...base, event: 'idempotency_conflict', reason: 'REQUEST_ID_REUSED_WITH_DIFFERENT_BOUND_CONTENT' });
          throw new BridgeError(
            'IDEMPOTENCY_CONFLICT',
            `Request ID "${requestId}" was reused with different bound content (V6 strict replay equivalence violation).`,
            409,
            { reason: 'REQUEST_ID_REUSED_WITH_DIFFERENT_BOUND_CONTENT' }
          );
        }
        audit.append({ ...base, event: 'idempotent_replay', effectPerformed: false });
        return { ...prior.response, idempotentReplay: true, effectPerformed: false };
      }
    }
    await refreshPolicy();
    const sweepExpiredPermits = () => {
      const now = Date.now();
      for (const [k, v] of blobPermits) {
        if (now > v.expiresAt) blobPermits.delete(k);
      }
    };
    const issueBlobPermit = ({ filePath, fileName, expectedSha256 = null, mimeType = 'video/mp4' }) => {
      sweepExpiredPermits();
      const nonce = randomHex(16);
      blobPermits.set(nonce, {
        filePath,
        fileName,
        expectedSha256,
        mimeType,
        expiresAt: Date.now() + 60000,
        issuedEpoch: authorityEpoch,
        issuedHolder: caller,
        redemptionPolicy: permitRedemptionPolicy,
      });
      return { nonce, epoch: authorityEpoch, url: `http://${host}:${server.address().port}/v1/assets/blob/${nonce}` };
    };
    const ctx = {
      paths, config: getCfg(), browser, playbook, skillsDag, pipelines, caller,
      issueBlobPermit, google, quadrantCache,
      tapa: {
        pct: tapaPct,
        aif: tapaAif,
        validateDicisign,
        enforcePolicyHierarchy,
        policy: opts.tapa?.policy || {},
        stats: tapaStats,
        getStatus: buildTapaStatus,
      },
      selfStateGuard,
      protectedSelfStateFiles,
      entropyGate,
      fstRuntime,
      embeddingCache,
      getFstStatus: buildFstStatus,
      cartridgeRouter,
      cdpObserver,
      getCartridgeStatus: buildCartridgeStatus,
    };
    const lease = pipelines.checkAndConsume(caller, name);
    if (!lease.ok) {
      audit.append({ ...base, event: 'denied_jit_lease', message: lease.reason });
      throw E.policy(lease.reason);
    }
    let plan;
    try {
      plan = await tool.prepare(ctx, args);
    } catch (e) {
      audit.append({ ...base, event: 'denied_policy', code: e.code || 'error', message: String(e.message).slice(0, 300) });
      if (e.code === 'policy_denied') recordGov('policy_denied', name);
      throw e;
    }
    const callerTier = trust.tier(caller);
    if (callerTier === 'RESTRICTED' && tool.risk !== 'read') {
      audit.append({ ...base, event: 'denied_restricted', tier: callerTier });
      throw E.policy(`Caller "${caller}" is RESTRICTED on the Trust Ladder; mutating tool "${name}" is blocked.`);
    }
    const auto = governor.allowSafeBand() && callerTier === 'NORMAL' && plan.autoKey && ctx.config.autoApprove.includes(plan.autoKey);
    const needsApproval = tool.risk !== 'read' && !auto;
    const policy = { risk: tool.risk, requiresApproval: needsApproval, critical: !!plan.critical, autoApproved: !!auto, summary: plan.summary };

    if (dryRun) {
      audit.append({ ...base, event: 'dry_run', risk: tool.risk, requiresApproval: needsApproval });
      return { ok: true, dryRun: true, tool: name, policy };
    }

    const intentSeq = audit.append({ ...base, event: 'intent', risk: tool.risk, requiresApproval: needsApproval, summary: plan.summary.slice(0, 500) });

    // Optional / strict Council Matrix adjudication (USB-C hub to terminalclicurrent :4400) for mutating actions
    if (tool.risk !== 'read' && ctx.config.councilMode && ctx.config.councilMode !== 'off') {
      const verdict = await adjudicateWithCouncil({
        url: ctx.config.councilUrl,
        mode: ctx.config.councilMode,
        packet: { source: 'veklom-browser-agent', port: server.address()?.port, agentId: caller, tool: name, risk: tool.risk, summary: plan.summary, argsDigest: base.argsDigest },
      });
      if (verdict.verdict === 'VETO') {
        trust.demote(caller, `council_veto:${verdict.reason}`);
        audit.append({ ...base, event: 'council_veto', reason: verdict.reason, tier: trust.tier(caller), intentSeq });
        throw E.policy(`Council Matrix vetoed "${name}": ${verdict.reason}`);
      }
    }

    if (needsApproval) {
      if (!browser.connected()) {
        audit.append({ ...base, event: 'denied_no_approver' });
        throw E.noApprover();
      }
      const decision = await requestApproval({ tool: name, risk: tool.risk, critical: plan.critical, summary: plan.summary, caller, argsDigest: base.argsDigest }, ctx.config.approvalTimeoutMs);
      audit.append({ ...base, event: 'approval', decision, intentSeq });
      if (decision === 'timeout') { recordGov('approval_denied', 'timeout'); throw E.approvalTimeout(); }
      if (decision !== 'approve') {
        if (decision !== 'estop') recordGov('approval_denied', name);
        throw decision === 'estop' ? E.estop() : E.denied();
      }
      if (store.estopEngaged()) throw E.estop();
    }

    try {
      const result = await tool.run(ctx, plan);
      const stale = name === 'browser_act' && Array.isArray(result?.results) && result.results.some((r) => r && r.ok === false && /Stale target/i.test(String(r.detail || '')));
      recordGov(stale ? 'stale_target' : 'ok', name);
      if (stale) trust.demote(caller, 'stale_target');
      else trust.recordClean(caller);
      const seq = audit.append({ ...base, event: 'result', ok: true, stale, tier: trust.tier(caller), intentSeq });
      const response = { ok: true, tool: name, result, meta: { risk: tool.risk, untrusted: tool.untrusted, auditSeq: seq, approved: needsApproval, governor: governor.state, trustTier: trust.tier(caller) } };
      if (requestId) {
        if (idempotencyLedger.size >= 2000) {
          const oldest = idempotencyLedger.keys().next().value;
          if (oldest) idempotencyLedger.delete(oldest);
        }
        idempotencyLedger.set(requestId, { tool: name, argsDigest: base.argsDigest, caller, role, scope, epoch, response });
      }
      return response;
    } catch (e) {
      recordGov('error', name);
      audit.append({ ...base, event: 'result', ok: false, code: e.code || 'error', message: String(e.message).slice(0, 300), intentSeq });
      throw e;
    }
  }

  function engageEstop(by) {
    store.setEstop(true);
    audit.append({ event: 'estop_on', caller: by });
    for (const a of [...approvals.values()]) a.finish('estop');
    push({ t: 'estop', on: true });
  }

  // ── HTTP ──
  const roleOf = (req) => {
    const h = req.headers.authorization || '';
    const m = /^Bearer ([0-9a-f]{64})$/i.exec(h);
    if (!m) return null;
    if (safeEqual(m[1], store.operatorToken())) return 'operator';
    if (safeEqual(m[1], store.agentToken())) return 'agent';
    return null;
  };

  function hostOk(req) {
    const h = (req.headers.host || '').toLowerCase();
    const port = server.address().port;
    return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
  }

  async function readJson(req, limit = 2 * 1024 * 1024) {
    const chunks = [];
    let n = 0;
    for await (const c of req) {
      n += c.length;
      if (n > limit) throw E.tooLarge();
      chunks.push(c);
    }
    if (n === 0) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw E.invalid('Body is not valid JSON.');
    }
  }

  function rateCheck(callerKey, toolName, args) {
    const now = Date.now();
    const arr = (rates.get(callerKey) || []).filter((t) => now - t < 10000);
    if (arr.length >= governor.rateLimitPer10s()) throw E.rate();
    arr.push(now);
    rates.set(callerKey, arr);
    let sizeBytes = 0;
    if (toolName === 'browser_attach_asset' && args?.assetId) {
      try {
        const found = playbook.assets().assets.find((a) => a.id === args.assetId);
        if (found?.sizeBytes) sizeBytes = found.sizeBytes;
      } catch { /* ignore */ }
    }
    const tb = bucket.consume(callerKey, toolName, args, { fortified: governor.state === 'FORTIFY', sizeBytes });
    if (!tb.ok) throw new BridgeError('rate_limited', `Compute token bucket exhausted (cost=${tb.cost}, remaining=${tb.remaining}, strikes=${tb.strikes}). Retry after ${tb.retryAfterMs}ms.`, 429, { retryable: true, retryAfterMs: tb.retryAfterMs, cost: tb.cost, remaining: tb.remaining, strikes: tb.strikes });
  }

  function send(res, status, body, extraHeaders = {}) {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extraHeaders });
    res.end(text);
  }

  const handler = async (req, res) => {
    const origin = req.headers.origin;
    const corsHeaders = {};
    try {
      if (!hostOk(req)) throw E.forbidden('Bad Host header.');
      if (origin !== undefined) {
        if (origin !== originOf()) throw E.origin();
        Object.assign(corsHeaders, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Private-Network': 'true', Vary: 'Origin' });
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders);
        return res.end();
      }
      const url = new URL(req.url, `http://${host}`);
      const route = `${req.method} ${url.pathname}`;

      if (route === 'GET /v1/health' || route === 'GET /health') return send(res, 200, { ok: true, name: 'veklom-bridge', version: VERSION }, corsHeaders);
      if (route === 'GET /v1/x402/pricing' || route === 'GET /x402/pricing') return send(res, 200, { ok: true, ...X402_PRICING_SCHEDULE }, corsHeaders);
      if (route === 'GET /v1/iso/status' || route === 'GET /iso/status') return send(res, 200, { ok: true, schema: 'veklom.iso.status.v1', stigmergy: stigmergyRouter.snapshot(), retirement: retirementMonitor.status() }, corsHeaders);
      if (route === 'GET /v1/dashboard' || route === 'GET /dashboard') {
        const dashPath = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', 'docs', 'VEKLOM_NORTH_STAR_DASHBOARD.html');
        if (fs.existsSync(dashPath)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end(fs.readFileSync(dashPath, 'utf8'));
        }
        return send(res, 404, { ok: false, error: 'Dashboard not generated yet.' }, corsHeaders);
      }

      // OAuth 2.0 loopback callback for Google Connected App (validated via PKCE + single-use state nonce)
      if (route === 'GET /v1/google/callback') {
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state');
        if (!code || !state) throw E.invalid('Missing code or state parameter.');
        const c = getCfg();
        const clientId = c.googleClientId || process.env.GOOGLE_CLIENT_ID;
        const clientSecret = c.googleClientSecret || process.env.GOOGLE_CLIENT_SECRET;
        const out = await google.exchangeCode({ clientId, clientSecret, code, state });
        audit.append({ event: 'google_connected', scope: out.scope });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end('<!doctype html><html><body style="font-family:sans-serif;background:#08090c;color:#f4f6f5;padding:32px"><h2>Veklom Connected to Google</h2><p>OAuth tokens encrypted &amp; saved locally. You can close this tab.</p></body></html>');
      }

      if (route === 'POST /v1/pair') {
        if (origin !== originOf()) throw E.origin('Pairing is only possible from the Veklom extension.');
        const now = Date.now();
        pairFails = pairFails.filter((t) => now - t < 60000);
        if (pairFails.length >= 5) throw E.rate('Too many failed pairing attempts. Wait a minute.');
        const body = await readJson(req, 4096);
        const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const exp = pairs.get(code);
        if (!exp || exp < now) {
          pairFails.push(now);
          audit.append({ event: 'pair_failed' });
          throw E.forbidden('Pairing code invalid or expired.');
        }
        pairs.delete(code);
        audit.append({ event: 'paired', caller: 'extension' });
        return send(res, 200, { ok: true, operatorToken: store.operatorToken(), port: server.address().port }, corsHeaders);
      }

      const role = roleOf(req);
      if (!role) throw E.unauthorized();

      if (route === 'GET /v1/status') {
        const c = getCfg();
        const v = audit.verify();
        return send(res, 200, {
          ok: true, version: VERSION, uptimeSec: Math.round((Date.now() - startedAt) / 1000), role,
          estop: store.estopEngaged(),
          governor: governor.snapshot(),
          tokenBucket: bucket.snapshot(role, { fortified: governor.state === 'FORTIFY' }),
          authority: { epoch: authorityEpoch, holder: currentAuthorityHolder, revokedCount: revokedHolders.size, redemptionPolicy: permitRedemptionPolicy, sinkCommits },
          trustLadder: trust.all(),
          telemetry: { ...telemetry },
          browser: { connected: browser.connected(), count: browser.count(), active: activePeerId, info: getActivePeer()?.info || null, list: publicBrowsers() },
          pendingApprovals: approvals.size,
          policy: { allowedRoots: paths.roots, execAllow: c.execAllow, autoApprove: c.autoApprove, approvalTimeoutMs: c.approvalTimeoutMs },
          secretsAclHardened: store.aclHardened,
          tapa: buildTapaStatus(),
          fst: buildFstStatus(),
          audit: { ok: v.ok, records: v.records, error: v.error },
        }, corsHeaders);
      }
      if (route === 'GET /v1/tools') return send(res, 200, { ok: true, tools: publicManifest() }, corsHeaders);
      if (route === 'GET /v1/telemetry') {
        const v = audit.verify();
        return send(res, 200, { ok: true, governor: governor.snapshot(), tokenBucket: bucket.snapshot(role, { fortified: governor.state === 'FORTIFY' }), telemetry: { ...telemetry }, playbook: playbook.heartbeat(), audit: { ok: v.ok, records: v.records } }, corsHeaders);
      }
      if (route === 'GET /v1/playbook/heartbeat') {
        return send(res, 200, { ok: true, ...playbook.heartbeat() }, corsHeaders);
      }
      if (route === 'GET /v1/skills/dag') {
        return send(res, 200, { ok: true, ...skillsDag.summary() }, corsHeaders);
      }
      if (route === 'GET /v1/pipeline/status') {
        return send(res, 200, { ok: true, ...pipelines.status(role) }, corsHeaders);
      }
      if (route === 'GET /v1/tapa/status' || route === 'GET /api/tapa/status') {
        return send(res, 200, { ok: true, ...buildTapaStatus() }, corsHeaders);
      }
      if (route === 'GET /v1/fst/status' || route === 'GET /api/fst/status') {
        return send(res, 200, { ok: true, ...buildFstStatus() }, corsHeaders);
      }
      if (route === 'GET /v1/cartridges/status' || route === 'GET /api/cartridges/status') {
        return send(res, 200, { ok: true, ...buildCartridgeStatus() }, corsHeaders);
      }
      if (route === 'POST /v1/x402/quote' || route === 'POST /x402/quote') {
        const body = await readJson(req, 8192);
        const q = x402Meter.quote(body || {});
        return send(res, q.httpStatus, q, corsHeaders);
      }
      if (route === 'POST /v1/x402/meter' || route === 'POST /x402/meter') {
        const body = await readJson(req, 8192);
        const out = x402Meter.meter(body || {});
        return send(res, out.httpStatus, out, corsHeaders);
      }
      if (route === 'POST /v1/n8n/execute') {
        const body = await readJson(req, 16384);
        if (!cappo) return send(res,503,{ok:false,verdict:'CAPPO_REQUIRED'},corsHeaders);
        const out = await cappo.execute(body);
        return send(res, out.status, { ok: out.status === 200, ...out }, corsHeaders);
      }
      if (route === 'POST /v1/tapa/evaluate' || route === 'POST /api/tapa/evaluate') {
        const body = await readJson(req, 16384);
        tapaStats.evaluated += 1;
        const pct = body.pct && typeof body.pct === 'object'
          ? tapaPct.step({ reference: Number(body.pct.reference ?? 0), perception: Number(body.pct.perception ?? 0), dt: Number(body.pct.dt ?? 1) })
          : null;
        const dicisign = body.dicisign && typeof body.dicisign === 'object'
          ? validateDicisign(body.dicisign)
          : null;
        if (dicisign && !dicisign.valid) tapaStats.dicisignBlocked += 1;
        const policy = body.policy && typeof body.policy === 'object'
          ? enforcePolicyHierarchy({
              action: String(body.policy.action || ''),
              orgDenied: Array.isArray(body.policy.orgDenied) ? body.policy.orgDenied : (opts.tapa?.policy?.orgDenied || []),
              userDenied: Array.isArray(body.policy.userDenied) ? body.policy.userDenied : (opts.tapa?.policy?.userDenied || []),
              taskRequested: body.policy.taskRequested !== false,
            })
          : null;
        if (policy && !policy.allowed) tapaStats.policyBlocked += 1;
        const entropy = body.entropy && typeof body.entropy === 'object'
          ? entropyGate.evaluate(body.entropy)
          : null;
        const allowed = (!dicisign || dicisign.valid) && (!policy || policy.allowed) && (!entropy || entropy.ok);
        const seq = audit.append({
          event: 'tapa_evaluate',
          caller: role,
          allowed,
          dicisignRule: dicisign?.ruleId || null,
          policyRule: policy?.ruleId || null,
          pctAction: pct?.action || null,
          entropyRule: entropy?.ruleId || null,
        });
        return send(res, 200, { ok: true, allowed, pct, dicisign, policy, entropy, auditSeq: seq }, corsHeaders);
      }

      if (route === 'POST /v1/tools/call') {
        const body = await readJson(req);
        if (typeof body.tool !== 'string') throw E.invalid('"tool" (string) is required.');
        const callerKey = typeof body.agentId === 'string' && body.agentId.trim() ? body.agentId.trim().slice(0, 64) : role;
        const scope = typeof body.scope === 'string' && body.scope.trim() ? body.scope.trim().slice(0, 64) : 'default';
        const epoch = Number.isInteger(body.epoch) && body.epoch >= 0 ? body.epoch : 1;
        rateCheck(callerKey, body.tool, body.args ?? {});
        const out = await callTool({ tool: body.tool, args: body.args ?? {}, role, agentId: callerKey, scope, epoch, dryRun: body.dryRun === true, requestId: typeof body.requestId === 'string' ? body.requestId.slice(0, 64) : null, _metered: true });
        return send(res, 200, out, corsHeaders);
      }

      if (route === 'POST /v1/estop') {
        engageEstop(role);
        return send(res, 200, { ok: true, estop: true }, corsHeaders);
      }
      const blobMatch = /^GET \/v1\/assets\/blob\/([0-9a-f]{32})$/.exec(route);
      if (blobMatch) {
        if (role !== 'operator') throw E.forbidden('Asset blob streaming requires the operator credential.');
        const now = Date.now();
        for (const [k, v] of blobPermits) {
          if (now > v.expiresAt) blobPermits.delete(k);
        }
        const permit = blobPermits.get(blobMatch[1]);
        blobPermits.delete(blobMatch[1]); // single-use 0 -> 1 consumption
        if (!permit || now > permit.expiresAt) throw E.notFound('Asset blob permit invalid, expired, or already used.');
        // P0 Sink-Time Current-Authority Revalidation (Claim C6 / Section 7.4)
        if (permit.redemptionPolicy === 'current_authority_at_commit') {
          if (permit.issuedEpoch !== authorityEpoch || revokedHolders.has(permit.issuedHolder)) {
            audit.append({
              event: 'sink_denied_stale_permit',
              fileName: permit.fileName,
              issuedEpoch: permit.issuedEpoch,
              currentEpoch: authorityEpoch,
              issuedHolder: permit.issuedHolder,
              holderRevoked: revokedHolders.has(permit.issuedHolder),
              sinkCommits,
            });
            throw new BridgeError(
              'DENY_STALE_PERMIT',
              `Permit issued at epoch ${permit.issuedEpoch} for "${permit.issuedHolder}" is stale at sink commit time (current epoch=${authorityEpoch}).`,
              403,
              { issuedEpoch: permit.issuedEpoch, currentEpoch: authorityEpoch, sinkCommits }
            );
          }
        }
        let fh;
        try {
          fh = await fs.promises.open(permit.filePath, 'r');
        } catch (err) {
          throw new BridgeError('asset_unreadable', `Asset file cannot be opened (${err.code || 'IO_ERROR'}): ${permit.fileName}`, err.code === 'ENOENT' ? 404 : 403);
        }
        try {
          const st = await fh.stat();
          if (permit.expectedSha256) {
            const hash = crypto.createHash('sha256');
            const buf = Buffer.alloc(64 * 1024);
            let offset = 0;
            while (offset < st.size) {
              const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, st.size - offset), offset);
              if (bytesRead <= 0) break;
              hash.update(buf.subarray(0, bytesRead));
              offset += bytesRead;
            }
            const actual = hash.digest('hex');
            if (!safeEqual(actual, permit.expectedSha256)) {
              audit.append({ event: 'asset_tamper_blocked', fileName: permit.fileName, expected: permit.expectedSha256.slice(0, 16), actual: actual.slice(0, 16) });
              throw new BridgeError('asset_tampered', `SHA-256 mismatch on "${permit.fileName}" between registration and upload; transfer blocked.`, 409);
            }
          }
          res.writeHead(200, { 'Content-Type': permit.mimeType, 'Content-Length': st.size, 'Cache-Control': 'no-store', ...corsHeaders });
          sinkCommits += 1;
          audit.append({ event: 'sink_commit', fileName: permit.fileName, epoch: authorityEpoch, sinkCommits });
          const rs = fh.createReadStream({ start: 0, autoClose: true });
          rs.on('error', () => {
            if (!res.writableEnded) res.destroy();
          });
          fh = null; // ownership transferred to ReadStream
          return rs.pipe(res);
        } finally {
          if (fh) await fh.close().catch(() => {});
        }
      }
      if (route === 'GET /v1/audit/verify') return send(res, 200, { ok: true, ...audit.verify() }, corsHeaders);

      // ── operator-only ──
      if (role !== 'operator') throw E.forbidden('This endpoint requires the operator credential.');

      if (route === 'POST /v1/resume') {
        store.setEstop(false);
        governor.reset(role);
        trust.resetAll(role);
        audit.append({ event: 'estop_off', caller: role });
        push({ t: 'estop', on: false });
        push({ t: 'governor', ...governor.snapshot() });
        return send(res, 200, { ok: true, estop: false, governor: governor.snapshot() }, corsHeaders);
      }
      if (route === 'POST /v1/authority/advance') {
        const body = await readJson(req, 4096);
        const prevEpoch = authorityEpoch;
        authorityEpoch += 1;
        if (typeof body.revokeHolder === 'string' && body.revokeHolder.trim()) {
          revokedHolders.add(body.revokeHolder.trim().slice(0, 64));
        }
        if (typeof body.newHolder === 'string' && body.newHolder.trim()) {
          currentAuthorityHolder = body.newHolder.trim().slice(0, 64);
        }
        audit.append({
          event: 'authority_advanced',
          fromEpoch: prevEpoch,
          toEpoch: authorityEpoch,
          newHolder: currentAuthorityHolder,
          revokedHolder: body.revokeHolder || null,
          caller: role,
        });
        return send(
          res,
          200,
          { ok: true, epoch: authorityEpoch, holder: currentAuthorityHolder, revokedCount: revokedHolders.size, sinkCommits },
          corsHeaders
        );
      }
      if (route === 'GET /v1/approvals') return send(res, 200, { ok: true, approvals: publicApprovals() }, corsHeaders);
      const m = /^POST \/v1\/approvals\/([0-9a-f]{16})$/.exec(route);
      if (m) {
        const body = await readJson(req, 4096);
        if (body.decision !== 'approve' && body.decision !== 'deny') throw E.invalid('decision must be "approve" or "deny".');
        const a = approvals.get(m[1]);
        if (!a) throw E.notFound('No such pending approval (expired or already decided).');
        a.finish(body.decision);
        return send(res, 200, { ok: true, id: m[1], decision: body.decision }, corsHeaders);
      }
      if (route === 'POST /v1/pair/new') {
        const code = pairCode();
        pairs.set(code, Date.now() + 120000);
        audit.append({ event: 'pair_code_issued', caller: role });
        return send(res, 200, { ok: true, code, expiresInSec: 120 }, corsHeaders);
      }
      if (route === 'POST /v1/google/auth-url') {
        const c = getCfg();
        const clientId = c.googleClientId || process.env.GOOGLE_CLIENT_ID;
        const redirectUri = `http://127.0.0.1:${server.address().port}/v1/google/callback`;
        const { url: authUrl } = google.buildAuthUrl({ clientId, redirectUri });
        audit.append({ event: 'google_auth_started', caller: role });
        return send(res, 200, { ok: true, authUrl, redirectUri }, corsHeaders);
      }
      if (route === 'GET /v1/audit') {
        const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit')) || 20));
        return send(res, 200, { ok: true, entries: audit.tail(limit) }, corsHeaders);
      }
      throw E.notFound();
    } catch (err) {
      const e = err instanceof BridgeError ? err : E.internal(err instanceof Error ? err.message : 'Internal error.');
      if (!(err instanceof BridgeError)) process.stderr.write(`[bridge] unexpected: ${err?.stack || err}\n`);
      const extra = { ...corsHeaders };
      if (e.status === 429 && e.extra?.retryAfterMs) {
        extra['Retry-After'] = String(Math.max(1, Math.ceil(e.extra.retryAfterMs / 1000)));
      }
      send(res, e.status, { ok: false, error: e.toJSON() }, extra);
    }
  };

  server = http.createServer(handler);
  server.headersTimeout = 10000;
  server.requestTimeout = 0; // approvals may legitimately take a while

  server.on('upgrade', (req, socket) => {
    const reject = (status, msg) => {
      socket.write(`HTTP/1.1 ${status} ${msg}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      socket.destroy();
    };
    try {
      if (!hostOk(req)) return reject(403, 'Forbidden');
      if (new URL(req.url, `http://${host}`).pathname !== '/v1/ws') return reject(404, 'Not Found');
      if (req.headers.origin !== originOf()) return reject(403, 'Forbidden');
      const key = req.headers['sec-websocket-key'];
      if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') return reject(400, 'Bad Request');
      const protos = String(req.headers['sec-websocket-protocol'] || '').split(',').map((s) => s.trim());
      const bearer = protos.find((p) => p.startsWith('bearer.'));
      if (!protos.includes('veklom.v1') || !bearer) return reject(401, 'Unauthorized');
      if (!safeEqual(bearer.slice(7), store.operatorToken())) return reject(401, 'Unauthorized');

      socket.write(
        ['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${acceptKey(key)}`, 'Sec-WebSocket-Protocol: veklom.v1', '', ''].join('\r\n')
      );
      const conn = new WsConn(socket);
      const peerId = randomHex(6);
      const now = Date.now();
      const entry = {
        id: peerId,
        conn,
        info: {
          since: new Date(now).toISOString(),
          lastSeen: now,
          browserName: detectBrowserName(req.headers['user-agent'] || ''),
        },
      };
      // Seamless single-click handoff: disconnect previous peers when a new browser clicks Bridge
      if (getCfg().exclusivePeer !== false) {
        for (const [otherId, other] of peers.entries()) {
          if (otherId !== peerId) {
            try { other.conn.send(JSON.stringify({ t: 'handoff', newPeerId: peerId, reason: 'replaced_by_new_bridge' })); } catch { /* ignore */ }
            try { other.conn.close(1000, 'replaced_by_new_bridge'); } catch { /* ignore */ }
            peers.delete(otherId);
            audit.append({ event: 'browser_handoff_disconnected', oldPeerId: otherId, newPeerId: peerId });
          }
        }
      }
      peers.set(peerId, entry);
      activePeerId = peerId;
      audit.append({ event: 'browser_connected', peerId, browserName: entry.info.browserName, totalConnected: peers.size });
      conn.send(JSON.stringify({ t: 'hello', version: VERSION, peerId, estop: store.estopEngaged(), approvals: publicApprovals() }));
      conn.on('message', (text) => {
        let m;
        try { m = JSON.parse(text); } catch { return; }
        entry.info.lastSeen = Date.now();
        if (m.t === 'ping') return conn.send(JSON.stringify({ t: 'pong' }));
        if (m.t === 'focus') {
          if (getCfg().exclusivePeer !== false) {
            for (const [otherId, other] of peers.entries()) {
              if (otherId !== peerId) {
                try { other.conn.send(JSON.stringify({ t: 'handoff', newPeerId: peerId, reason: 'focus_takeover' })); } catch { /* ignore */ }
                try { other.conn.close(1000, 'focus_takeover'); } catch { /* ignore */ }
                peers.delete(otherId);
                audit.append({ event: 'browser_handoff_disconnected', oldPeerId: otherId, newPeerId: peerId });
              }
            }
          }
          activePeerId = peerId;
          return;
        }
        if (m.t === 'hello') {
          const ua = String(m.userAgent || '').slice(0, 200);
          entry.info = {
            ...entry.info,
            userAgent: ua,
            browserName: String(m.browserName || detectBrowserName(ua)).slice(0, 32),
            extensionVersion: String(m.extensionVersion || '').slice(0, 20),
          };
          return;
        }
        if (m.t === 'result' && pending.has(m.id)) {
          const p = pending.get(m.id);
          pending.delete(m.id);
          clearTimeout(p.timer);
          if (m.ok) p.resolve(m.result);
          else p.reject(new BridgeError(String(m.error?.code || 'browser_error'), String(m.error?.message || 'Browser action failed.'), 502));
        }
      });
      conn.on('close', () => {
        peers.delete(peerId);
        for (const [id, p] of pending) {
          if (p.peerId === peerId) {
            clearTimeout(p.timer);
            p.reject(E.browserDown());
            pending.delete(id);
          }
        }
        if (activePeerId === peerId) {
          activePeerId = getActivePeer()?.id || null;
        }
        if (peers.size === 0) {
          for (const a of [...approvals.values()]) a.finish('deny'); // no approver left → fail closed
        }
        try { audit.append({ event: 'browser_disconnected', peerId, remaining: peers.size }); } catch { /* ignore */ }
      });
    } catch {
      reject(500, 'Error');
    }
  });

  return {
    home, store, audit,
    get paths() { return paths; },
    callTool,
    async start() {
      await cappo?.recover();
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(opts.port ?? getCfg().port, host, resolve);
      });
      this.port = server.address().port;
      audit.append({ event: 'daemon_started', port: this.port, version: VERSION });
      return this.port;
    },
    async stop() {
      for (const a of [...approvals.values()]) a.finish('deny');
      for (const entry of peers.values()) entry.conn.close(1001);
      peers.clear();
      const closed = new Promise((r) => server.close(r));
      server.closeAllConnections?.();
      await closed;
      cappo?.db.close();
    },
  };
}
