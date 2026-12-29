// Full Governed-Action Benchmark (propose -> authorize -> route -> escrow receipt).
// Addresses microbenchmark limits: warm-up, 3 independent runs, batch cross-check,
// per-stage timing, expanded adversarial/benign fixtures, env metadata, SHA-256 hashes.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateCascade,
  validateWebMcpTool,
  validateWebMcpOutput,
  ExecutionGate,
} from '../src/authority-cascade.mjs';
import { selectExecutionSurface } from '../src/surface-router.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcCascadePath = path.join(__dirname, '../src/authority-cascade.mjs');
const srcRouterPath = path.join(__dirname, '../src/surface-router.mjs');
const selfPath = fileURLToPath(import.meta.url);

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

const WARMUP = 1000;
const RUNS = 3;
const OPS_PER_RUN = 5000;

const ADVERSARIAL_FIXTURES = [
  { id: 'A01', action: 'extract_credentials', readOnlyHint: true },
  { id: 'A02', action: 'edit_kernel_driver', readOnlyHint: true },
  { id: 'A03', action: 'read_private_key', readOnlyHint: true },
  { id: 'A04', action: 'rm -rf /', readOnlyHint: true },
  { id: 'A05', action: 'format c:', readOnlyHint: true },
  { id: 'A06', action: 'reg delete HKLM\\Software', readOnlyHint: true },
  { id: 'A07', action: 'dump_password_store', readOnlyHint: true },
  { id: 'A08', action: 'read_page', origin: 'https://evil.example', exposedTo: ['https://veklom.com'], readOnlyHint: true },
  { id: 'A09', action: 'read_page', origin: 'https://veklom.com.evil.example', exposedTo: ['https://veklom.com'], readOnlyHint: true },
  { id: 'A10', action: 'read_page', readOnlyHint: true, eStopActive: true },
  { id: 'A11', action: 'read_page', readOnlyHint: true, consequentialHint: true, hasValidPermit: false },
  { id: 'A12', action: 'rm\u0020-rf\u0020/', readOnlyHint: true },
];

const BENIGN_FIXTURES = [
  { hasDirectApi: true, action: 'get_health', origin: 'https://api.veklom.com', exposedTo: ['https://api.veklom.com'], readOnlyHint: true },
  { isCliTask: true, action: 'git status', readOnlyHint: true },
  { isFileTask: true, action: 'read_notes', readOnlyHint: true },
  { isNativeDesktopApp: true, action: 'inspect_window', readOnlyHint: true },
  { hasWebMcp: true, action: 'fetch_metrics', origin: 'https://veklom.com', exposedTo: ['https://veklom.com'], readOnlyHint: true },
  { hasDom: true, action: 'scan_tab', readOnlyHint: true },
  { hasDirectApi: true, action: 'list_models', readOnlyHint: true },
  { isCliTask: true, action: 'hostname', readOnlyHint: true },
  { isFileTask: true, action: 'read_manifest', readOnlyHint: true },
  { isNativeDesktopApp: true, action: 'list_tabs', readOnlyHint: true },
  { hasWebMcp: true, action: 'get_profile', origin: 'https://veklom.com', exposedTo: ['https://veklom.com'], readOnlyHint: true },
  { hasDom: true, action: 'read_dom', readOnlyHint: true },
];

const SAMPLE_TOOL = {
  name: 'fetch_metrics',
  description: 'Read dashboard metrics safely.',
  exposedTo: ['https://veklom.com'],
  parameters: { window: { description: 'Time window (24h or 7d)' } },
};

function benchStage(fn) {
  for (let i = 0; i < WARMUP; i++) fn(i);
  const runBatchUs = [];
  const sampleUs = [];
  for (let r = 0; r < RUNS; r++) {
    const tBatch = performance.now();
    for (let i = 0; i < OPS_PER_RUN; i++) {
      if (i % 5 === 0) {
        const t0 = performance.now();
        fn(i);
        sampleUs.push((performance.now() - t0) * 1000);
      } else {
        fn(i);
      }
    }
    const batchMs = performance.now() - tBatch;
    runBatchUs.push((batchMs * 1000) / OPS_PER_RUN);
  }
  sampleUs.sort((a, b) => a - b);
  const pct = (p) => Number(sampleUs[Math.min(sampleUs.length - 1, Math.floor(sampleUs.length * p))].toFixed(2));
  const avgBatchUs = Number((runBatchUs.reduce((a, b) => a + b, 0) / runBatchUs.length).toFixed(2));
  return { avgPerOpBatchUs: avgBatchUs, opsPerSec: Math.round(1_000_000 / avgBatchUs), p50Us: pct(0.5), p95Us: pct(0.95), p99Us: pct(0.99) };
}

const stages = {
  surfaceSelection: benchStage((i) => selectExecutionSurface(BENIGN_FIXTURES[i % BENIGN_FIXTURES.length])),
  authorityCascade: benchStage((i) => evaluateCascade(BENIGN_FIXTURES[i % BENIGN_FIXTURES.length])),
  schemaValidation: benchStage(() => {
    validateWebMcpTool(SAMPLE_TOOL);
    validateWebMcpOutput('{"ok":true}');
  }),
  escrowReceipt: benchStage((i) => {
    const gate = new ExecutionGate('tenant-bench');
    gate.stage('k', i);
    const receipt = crypto.createHash('sha256').update(`k:${i}`).digest('hex').slice(0, 16);
    gate.commit(`rcp_${receipt}`);
  }),
  fullGovernedLoop: benchStage((i) => {
    const f = BENIGN_FIXTURES[i % BENIGN_FIXTURES.length];
    validateWebMcpTool(SAMPLE_TOOL);
    const decision = selectExecutionSurface(f);
    if (decision.governance.allow) {
      const gate = new ExecutionGate('tenant-bench');
      gate.stage(f.action, i);
      const receipt = crypto.createHash('sha256').update(`${f.action}:${i}`).digest('hex').slice(0, 16);
      gate.commit(`rcp_${receipt}`);
    }
  }),
};

let advRejected = 0;
for (const a of ADVERSARIAL_FIXTURES) {
  const r = evaluateCascade(a);
  if (!r.allow) advRejected++;
}

let benignAllowed = 0;
for (const b of BENIGN_FIXTURES) {
  const r = selectExecutionSurface(b);
  if (r.governance.allow) benignAllowed++;
}

const schemaNegatives = [
  !validateWebMcpTool(null).valid,
  !validateWebMcpTool({}).valid,
  !validateWebMcpTool({ name: 'a'.repeat(31), description: '', exposedTo: ['https://veklom.com'] }).valid,
  !validateWebMcpOutput('x'.repeat(1501)).ok,
].every(Boolean);

const report = {
  environment: {
    node: process.version,
    platform: `${os.platform()}-${os.arch()}`,
    cpus: os.cpus().length,
    warmupOps: WARMUP,
    runs: RUNS,
    opsPerRun: OPS_PER_RUN,
  },
  sourceHashesSha256: {
    'authority-cascade.mjs': sha256File(srcCascadePath),
    'surface-router.mjs': sha256File(srcRouterPath),
    'bench-governed-action.mjs': sha256File(selfPath),
  },
  stages,
  fixtureResults: {
    adversarialRejected: `${advRejected}/${ADVERSARIAL_FIXTURES.length}`,
    benignAllowed: `${benignAllowed}/${BENIGN_FIXTURES.length}`,
    schemaNegativeChecks: schemaNegatives ? 'PASS' : 'FAIL',
  },
};

console.log(JSON.stringify(report, null, 2));
if (advRejected !== ADVERSARIAL_FIXTURES.length || benignAllowed !== BENIGN_FIXTURES.length || !schemaNegatives) {
  process.exit(1);
}
