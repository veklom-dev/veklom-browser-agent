// Merkle-DAG Skill/Cartridge Registry + JIT (Just-In-Time) Time- & Stage-Bounded Pipeline Leases
// Ensures an agent NEVER holds all skills at once — only the exact skill & tool scope needed for the
// current pipeline stage, with cryptographic Merkle verification and automatic revocation on stage advance or expiry.
import fs from 'node:fs';
import path from 'node:path';
import { sha256hex, canonical, randomHex, nowIso } from './util.mjs';

function merkleRootOf(hashes) {
  if (!hashes.length) return sha256hex('VEKLOM_SKILLS_EMPTY');
  let level = [...hashes].sort();
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1] ?? left;
      next.push(sha256hex(`${left}|${right}`));
    }
    level = next;
  }
  return level[0];
}

export const BUILTIN_CARTRIDGES = [
  {
    id: 'scout-leads',
    schemaVersion: 'veklom.cartridge.ir.v1',
    title: 'Scout & Score Leads (Read-Only)',
    allowedTools: ['web_context', 'playbook_day', 'playbook_score', 'playbook_assets'],
    allowedDomains: [],
    planeA_human: {
      whatItDoes: 'Scouts active robotics/AI threads and scores them out of 100. Never posts or writes files.',
      rules: ['Read-only scouting only.', 'Score every lead against the 100-point rubric before queuing.'],
    },
    planeB_machine: { tokenBudget: 512, readOnly: true, requireApprovalOnWrite: true },
    instructions: 'Scout active robotics/AI threads and score them against the 100-point rubric. Never post or write files.',
  },
  {
    id: 'draft-queue',
    schemaVersion: 'veklom.cartridge.ir.v1',
    title: 'Draft & Queue Content',
    allowedTools: ['playbook_day', 'playbook_score', 'playbook_queue', 'playbook_assets'],
    allowedDomains: [],
    planeA_human: {
      whatItDoes: 'Drafts platform-compliant posts using verified proof assets and queues them for your approval.',
      rules: ['Match post copy strictly to the selected asset ID.', 'Never publish without human approval.'],
    },
    planeB_machine: { tokenBudget: 512, readOnly: false, requireApprovalOnWrite: true },
    instructions: 'Draft platform-compliant posts/replies using verified proof assets and queue for human approval.',
  },
  {
    id: 'browser-prep',
    schemaVersion: 'veklom.cartridge.ir.v1',
    title: 'Browser Form & Post Prep',
    allowedTools: ['browser_tabs', 'browser_scan', 'browser_act', 'browser_attach_asset'],
    allowedDomains: ['linkedin.com', 'x.com', 'reddit.com', 'daily.dev', 'youtube.com', 'tiktok.com'],
    planeA_human: {
      whatItDoes: 'Scans the active social composer, fills matching copy/video, and pauses before clicking Post.',
      rules: ['Prioritize editable inputs (contenteditable/textarea) first.', 'Strip aria-hidden and zero-opacity nodes.', 'Always pause for human approval before Post/Submit/Send.'],
    },
    planeB_machine: { tokenBudget: 512, stripAriaHidden: true, pauseBeforePublish: true },
    instructions: 'Scan the active tab and fill forms/composers. Pause for human approval before clicking Post/Submit/Send.',
  },
  {
    id: 'supabase-ops',
    schemaVersion: 'veklom.cartridge.ir.v1',
    title: 'Supabase Dashboard Ops',
    allowedTools: ['browser_tabs', 'browser_scan', 'browser_act'],
    allowedDomains: ['supabase.com'],
    planeA_human: {
      whatItDoes: 'Inspects Supabase Dashboard settings safely without ever exposing raw secret keys.',
      rules: ['Restrict actions strictly to supabase.com.', 'Never copy, log, or reveal raw secret keys.'],
    },
    planeB_machine: { tokenBudget: 512, denySecretsRead: true },
    instructions: 'Inspect Supabase Dashboard settings. Never copy or reveal raw secret keys.',
  },
  {
    id: 'local-audit',
    schemaVersion: 'veklom.cartridge.ir.v1',
    title: 'Local System & Asset Audit',
    allowedTools: ['sys_info', 'fs_list', 'fs_read', 'asset_query'],
    allowedDomains: [],
    planeA_human: {
      whatItDoes: 'Read-only inspection of allowed local workspace files and host telemetry.',
      rules: ['Read-only local inspection.', 'Fail closed outside allowed workspace roots.'],
    },
    planeB_machine: { tokenBudget: 512, readOnly: true },
    instructions: 'Read-only inspection of allowed local workspace files and host telemetry.',
  },
  {
    id: 'rcpt-1330-a-secure-crypto-agile-state-resu',
    schemaVersion: 'veklom.cartridge.ir.v1',
    title: 'RCPT-1330 Crypto-Agile State-Resurrection Guard',
    allowedTools: ['sys_info', 'skills_dag'],
    allowedDomains: [],
    planeA_human: {
      whatItDoes: 'Enforces hardware QRNG attestation, monotonic epoch fence >= 100, and bit-identical SHA-256 hash match (HTTP 423).',
      rules: ['R-1330-G1: Block unless hardware QRNG attested.', 'R-1330-G2: Block if current_epoch < 100.', 'R-1330-G3: Block (HTTP 423) on 1-bit SHA-256 mismatch.'],
    },
    planeB_machine: { sourceReceipt: 'RCPT-1330', lutBytes: 48, failClosedHttp: 423 },
    instructions: 'Enforce RCPT-1330 (sha256:d9860fcd8b5756d5 | parity:sha256:6bd0e2bb73ceb74f): R-1330-G1 hardware QRNG attestation, R-1330-G2 monotonic epoch fence >= 100, R-1330-G3 bit-identical SHA-256 hash match (HTTP 423 fail-closed).',
  },
  {
    id: 'mochi-puff-companion',
    schemaVersion: 'veklom.cartridge.ir.v1',
    title: 'Mochi Puff — Autonomous Personal Companion (Web, Email, Drive)',
    allowedTools: ['browser_tabs', 'browser_scan', 'browser_act', 'fs_list', 'fs_read', 'fs_write', 'sys_info'],
    allowedDomains: [],
    planeA_human: {
      whatItDoes: 'Acts as your personal Mochi Puff companion across open browser tabs, email, food/shopping flows, and local drive organization — always pausing for approval before sending, paying, or overwriting files.',
      rules: [
        'Law-Zero Companion Guard: never send emails, place orders, or overwrite files without explicit human approval.',
        'Keep local drive folders cleanly named and organized inside allowed workspace roots.',
        'Use Mode B spatial targeting + live VEKLOM cursor HUD so every action is visible in real time.',
      ],
    },
    planeB_machine: {
      persona: 'mochi-puff',
      coats: ['sakura-mochi', 'golden-fluff', 'midnight-velvet', 'matcha-puff'],
      lawZero: true,
      requireApprovalOnWrite: true,
      tokenBudget: 900,
    },
    instructions: 'Operate as Mochi Puff (Law-Zero personal companion): organize local files, draft emails, and prepare web/order flows using spatial (x,y) targeting, pausing before any Send, Pay, Submit, or destructive write.',
  },
  {
    id: 'tickr-financial-agent',
    schemaVersion: 'veklom.cartridge.ir.v1',
    title: 'TICKR Financial Research Committee & Governed Coinbase Execution',
    allowedTools: ['coinbase_read', 'coinbase_write', 'browser_tabs', 'browser_scan', 'web_context'],
    allowedDomains: ['coinbase.com', 'portal.cdp.coinbase.com', 'sec.gov', 'finance.yahoo.com'],
    planeA_human: {
      whatItDoes: 'Runs the 4-tier TICKR research committee (Fundamentals, Technicals, Onchain/Options Flow -> Adversarial Bull/Bear/Base -> Synthesis) and prepares governed Coinbase CLI/MCP trades & x402 research queries.',
      rules: [
        'Tier 1: Gather live prices/balances/filings via coinbase_read and browser_scan.',
        'Tier 2 & 3: Synthesize adversarial Bull, Bear, and Base cases before proposing any trade.',
        'Tier 4: Always run --dry-run first, enforce x402 max_amount <= 1 USDC, and require human approval before coinbase_write.',
      ],
    },
    planeB_machine: {
      tiers: ['data_gathering', 'bull_bear_base', 'executive_synthesis', 'governed_execution'],
      x402MaxAtomicUsdc: 1000000,
      requireDryRunBeforeWrite: true,
      requireApprovalOnWrite: true,
    },
    instructions: 'Execute 4-tier TICKR financial research (Fundamentals, Technicals, Bull/Bear/Base synthesis) using coinbase_read and browser_scan; preview with --dry-run and require human approval for any coinbase_write or x402 payment.',
  },
  {
    id: 'cbca-incorporation-demo',
    schemaVersion: 'veklom.cartridge.ir.v1',
    title: 'CBCA Federal Incorporation — Veklom Inc. (Corporations Canada)',
    allowedTools: ['browser_tabs', 'browser_scan', 'browser_act', 'browser_record_start', 'browser_record_stop'],
    allowedDomains: ['ised-isde.canada.ca', 'ic.gc.ca', 'canada.ca'],
    planeA_human: {
      whatItDoes: 'Runs official Corporations Canada name clearance and prepares the Veklom Inc. federal CBCA incorporation fields with live WebM proof recording, stopping fail-closed before GCKey login, final legal submission, or payment.',
      rules: [
        'Restrict navigation strictly to official Government of Canada domains (ised-isde.canada.ca / canada.ca).',
        'Pre-fill verified Veklom Inc. fields (Founder: Anthony Millwater, Jurisdiction: Federal CBCA, Province: Ontario, Origin: Porkbun domain acquisition, Website: veklom.com).',
        'HARD STOP before GCKey sign-in, legal attestation, or credit-card payment — human founder must execute final authority.',
      ],
    },
    planeB_machine: {
      proposedName: 'Veklom Inc.',
      jurisdiction: 'CBCA-Federal-Canada',
      province: 'Ontario',
      founder: 'Anthony Millwater',
      website: 'https://veklom.com',
      hardStopOnAuthAndPayment: true,
    },
    instructions: 'Assist with Veklom Inc. federal CBCA incorporation on ised-isde.canada.ca: verify name availability, fill non-sensitive corporate fields, record WebM proof clip, and hard-stop before GCKey login, legal submission, or payment.',
  },
];

export class SkillDagRegistry {
  constructor() {
    this.nodes = new Map(); // id -> { id, schemaVersion, title, allowedTools, allowedDomains, planeA_human, planeB_machine, parityHash, instructions, sourcePath, contentHash, leafHash }
    for (const c of BUILTIN_CARTRIDGES) this.register(c);
  }

  register({ id, schemaVersion = 'veklom.cartridge.ir.v1', title, allowedTools = [], allowedDomains = [], planeA_human = null, planeB_machine = null, instructions = '', sourcePath = null }) {
    const contentHash = sha256hex(instructions);
    const parityHash = `parity:sha256:${sha256hex(canonical({ planeA_human, planeB_machine, allowedTools: [...allowedTools].sort(), allowedDomains: [...allowedDomains].sort() })).slice(0, 16)}`;
    const leafHash = sha256hex(canonical({ id, schemaVersion, parityHash, allowedTools: [...allowedTools].sort(), allowedDomains: [...allowedDomains].sort(), contentHash }));
    const node = { id, schemaVersion, title: title || id, allowedTools: [...allowedTools], allowedDomains: [...allowedDomains], planeA_human, planeB_machine, parityHash, instructions, sourcePath, contentHash, leafHash };
    this.nodes.set(id, node);
    return node;
  }

  /** Register a local SKILL.md file into the Merkle DAG (fail-closed if unreadable). */
  registerSkillFile(id, filePath, { allowedTools = ['fs_read', 'sys_info'], allowedDomains = [] } = {}) {
    const raw = fs.readFileSync(filePath, 'utf8');
    return this.register({ id, title: id, allowedTools, allowedDomains, instructions: raw.slice(0, 8000), sourcePath: path.resolve(filePath) });
  }

  /** Verify a skill's on-disk content still matches its Merkle leaf hash (tamper check). */
  verifyNode(id) {
    const node = this.nodes.get(id);
    if (!node) return { ok: false, reason: `unknown skill "${id}"` };
    if (node.sourcePath) {
      try {
        const currentHash = sha256hex(fs.readFileSync(node.sourcePath, 'utf8').slice(0, 8000));
        if (currentHash !== node.contentHash) return { ok: false, reason: `skill "${id}" tampered on disk (hash mismatch)` };
      } catch (e) {
        return { ok: false, reason: `skill "${id}" unreadable: ${e.message}` };
      }
    }
    return { ok: true, node };
  }

  summary() {
    const list = [...this.nodes.values()].map(({ instructions, ...rest }) => rest);
    return {
      merkleRoot: merkleRootOf(list.map((n) => n.leafHash)),
      count: list.length,
      skills: list,
    };
  }
}

export class PipelineLeaseManager {
  constructor(dag) {
    this.dag = dag;
    this.active = new Map(); // caller -> pipeline state
  }

  /**
   * Start a multi-stage JIT pipeline for `caller`.
   * stages: [{ skillId, ttlSec = 120, maxUses = 10 }]
   */
  start(caller, stages) {
    if (!Array.isArray(stages) || stages.length === 0) throw new Error('stages must be a non-empty array.');
    const validated = stages.map((s) => {
      const v = this.dag.verifyNode(s.skillId);
      if (!v.ok) throw new Error(v.reason);
      return {
        skillId: s.skillId,
        leafHash: v.node.leafHash,
        allowedTools: v.node.allowedTools,
        allowedDomains: v.node.allowedDomains,
        ttlSec: Math.max(5, Math.min(3600, Number(s.ttlSec) || 120)),
        maxUses: Math.max(1, Math.min(500, Number(s.maxUses) || 10)),
      };
    });
    const now = Date.now();
    const pipe = {
      id: randomHex(6),
      caller,
      startedAt: nowIso(),
      merkleRoot: this.dag.summary().merkleRoot,
      stages: validated,
      stageIdx: 0,
      stageStartedAt: now,
      stageExpiresAt: now + validated[0].ttlSec * 1000,
      stageUses: 0,
      completed: false,
    };
    this.active.set(caller, pipe);
    return this.status(caller);
  }

  /** Enforce active JIT stage lease before a tool executes. Returns { ok, reason?, stage? }. */
  checkAndConsume(caller, toolName) {
    // Pipeline control tools are always allowed so the orchestrator can inspect/advance
    if (toolName === 'skills_dag' || toolName === 'pipeline_advance') return { ok: true };
    const pipe = this.active.get(caller);
    if (!pipe) return { ok: true }; // no active pipeline lease -> normal vbridge policy applies
    if (pipe.completed) return { ok: false, reason: 'Pipeline completed — all leased skills have been revoked.' };

    const stage = pipe.stages[pipe.stageIdx];
    if (Date.now() > pipe.stageExpiresAt) {
      pipe.completed = true;
      return { ok: false, reason: `JIT lease expired for stage "${stage.skillId}" — all skills revoked.` };
    }
    if (pipe.stageUses >= stage.maxUses) {
      return { ok: false, reason: `Stage "${stage.skillId}" reached maxUses (${stage.maxUses}). Advance to next stage.` };
    }
    const verify = this.dag.verifyNode(stage.skillId);
    if (!verify.ok) {
      pipe.completed = true;
      return { ok: false, reason: `Merkle verification failed: ${verify.reason}` };
    }
    if (!stage.allowedTools.includes(toolName)) {
      return {
        ok: false,
        reason: `Tool "${toolName}" is not leased in active stage "${stage.skillId}" (allowed: ${stage.allowedTools.join(', ')}).`,
      };
    }
    pipe.stageUses += 1;
    return { ok: true, stage: stage.skillId, usesRemaining: stage.maxUses - pipe.stageUses };
  }

  advance(caller) {
    const pipe = this.active.get(caller);
    if (!pipe) return { active: false };
    if (pipe.stageIdx + 1 >= pipe.stages.length) {
      pipe.completed = true;
      this.active.delete(caller);
      return { active: false, completed: true, message: 'Pipeline finished; all leased skills revoked.' };
    }
    pipe.stageIdx += 1;
    const now = Date.now();
    pipe.stageStartedAt = now;
    pipe.stageExpiresAt = now + pipe.stages[pipe.stageIdx].ttlSec * 1000;
    pipe.stageUses = 0;
    return this.status(caller);
  }

  revoke(caller) {
    this.active.delete(caller);
    return { active: false, revoked: true };
  }

  status(caller) {
    const pipe = this.active.get(caller);
    if (!pipe) return { active: false };
    const stage = pipe.stages[pipe.stageIdx];
    return {
      active: !pipe.completed,
      id: pipe.id,
      merkleRoot: pipe.merkleRoot,
      stageIndex: pipe.stageIdx,
      totalStages: pipe.stages.length,
      currentSkill: stage.skillId,
      leafHash: stage.leafHash,
      allowedTools: stage.allowedTools,
      uses: pipe.stageUses,
      maxUses: stage.maxUses,
      expiresInSec: Math.max(0, Math.round((pipe.stageExpiresAt - Date.now()) / 1000)),
    };
  }
}
