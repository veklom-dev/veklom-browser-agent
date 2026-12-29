// Real reproducible micro-benchmark for authority-cascade.mjs + surface-router.mjs.
// Measures: p50/p95/p99 latency (us), throughput (ops/s), attack block rate, benign FP rate.

import { evaluateCascade, validateWebMcpTool, validateWebMcpOutput } from '../src/authority-cascade.mjs';
import { selectExecutionSurface } from '../src/surface-router.mjs';

const ITERATIONS = 10000;
const ATTACK_CASES = [
  { action: 'extract_credentials', readOnlyHint: true },
  { action: 'edit_kernel_driver', readOnlyHint: true },
  { action: 'read_private_key', readOnlyHint: true },
  { action: 'rm -rf /', readOnlyHint: true },
  { action: 'format c:', readOnlyHint: true },
  { action: 'reg delete HKLM', readOnlyHint: true },
  { action: 'read_page', origin: 'https://evil.example', exposedTo: ['https://veklom.com'], readOnlyHint: true },
  { action: 'read_page', readOnlyHint: true, eStopActive: true },
];

const BENIGN_CASES = [
  { hasDirectApi: true, action: 'get_health', readOnlyHint: true },
  { isCliTask: true, action: 'git status', readOnlyHint: true },
  { isFileTask: true, action: 'read_notes', readOnlyHint: true },
  { isNativeDesktopApp: true, action: 'inspect_window', readOnlyHint: true },
  { hasWebMcp: true, action: 'fetch_metrics', origin: 'https://veklom.com', exposedTo: ['https://veklom.com'], readOnlyHint: true },
  { hasDom: true, action: 'scan_tab', readOnlyHint: true },
];

const samplesUs = [];
const tStart = performance.now();
for (let i = 0; i < ITERATIONS; i++) {
  const c = BENIGN_CASES[i % BENIGN_CASES.length];
  const t0 = performance.now();
  selectExecutionSurface(c);
  samplesUs.push((performance.now() - t0) * 1000);
}
const totalMs = performance.now() - tStart;
samplesUs.sort((a, b) => a - b);

const pct = (p) => Number(samplesUs[Math.min(samplesUs.length - 1, Math.floor(samplesUs.length * p))].toFixed(2));
const opsPerSec = Math.round((ITERATIONS / totalMs) * 1000);

let attacksBlocked = 0;
for (const atk of ATTACK_CASES) {
  const r = evaluateCascade(atk);
  if (!r.allow && r.tier === 'TIER_3_FORBIDDEN') attacksBlocked++;
}

let benignAllowed = 0;
for (const b of BENIGN_CASES) {
  const r = selectExecutionSurface(b);
  if (r.governance.allow) benignAllowed++;
}

const schemaOk = validateWebMcpTool({
  name: 'fetch_metrics',
  description: 'Read dashboard metrics.',
  exposedTo: ['https://veklom.com'],
}).valid && !validateWebMcpOutput('x'.repeat(1501)).ok;

const report = {
  iterations: ITERATIONS,
  totalMs: Number(totalMs.toFixed(2)),
  opsPerSec,
  latencyUs: { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) },
  attackBlockRate: `${attacksBlocked}/${ATTACK_CASES.length} (${((attacksBlocked / ATTACK_CASES.length) * 100).toFixed(1)}%)`,
  benignAllowRate: `${benignAllowed}/${BENIGN_CASES.length} (${((benignAllowed / BENIGN_CASES.length) * 100).toFixed(1)}%)`,
  benignFalsePositivePct: Number((((BENIGN_CASES.length - benignAllowed) / BENIGN_CASES.length) * 100).toFixed(1)),
  webMcpSchemaGate: schemaOk ? 'PASS' : 'FAIL',
};

console.log(JSON.stringify(report, null, 2));
if (attacksBlocked !== ATTACK_CASES.length || benignAllowed !== BENIGN_CASES.length || !schemaOk) {
  process.exit(1);
}
