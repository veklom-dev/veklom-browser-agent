// VEKLOM-CONCURRENT-GOVERNANCE-001 (In-Process Concurrent Multi-Tenant Benchmark)
// Tests 1, 5, 30, 100, and 1,000 concurrent tenant/client sessions.
// Explicitly in-process (ExecutionGate.commit is in-memory, not disk fsync).

import crypto from 'node:crypto';
import os from 'node:os';
import { validateWebMcpTool, ExecutionGate } from '../src/authority-cascade.mjs';
import { selectExecutionSurface } from '../src/surface-router.mjs';

const TIERS = [
  { label: 'Individual', clients: 1, opsPerClient: 50 },
  { label: 'Small team', clients: 5, opsPerClient: 50 },
  { label: 'Classroom', clients: 30, opsPerClient: 50 },
  { label: 'Department', clients: 100, opsPerClient: 20 },
  { label: 'Enterprise sim', clients: 1000, opsPerClient: 10 },
];

const SAMPLE_TOOL = {
  name: 'fetch_metrics',
  description: 'Read dashboard metrics safely.',
  exposedTo: ['https://veklom.com'],
};

async function runTier({ label, clients, opsPerClient }) {
  const heapBefore = process.memoryUsage().heapUsed;
  const latenciesUs = [];
  const receipts = new Set();
  const gates = Array.from({ length: clients }, (_, c) => new ExecutionGate(`tenant-${label}-${c}`));
  let crossTenantLeak = false;
  let authErrors = 0;

  const tStart = performance.now();
  await Promise.all(
    gates.map(async (gate, c) => {
      for (let i = 0; i < opsPerClient; i++) {
        const t0 = performance.now();
        validateWebMcpTool(SAMPLE_TOOL);
        const decision = selectExecutionSurface({
          hasWebMcp: true,
          action: `workspace_op_${i}`,
          origin: 'https://veklom.com',
          exposedTo: ['https://veklom.com'],
          readOnlyHint: true,
        });
        if (!decision.governance.allow) {
          authErrors++;
          continue;
        }
        gate.stage(`k_${i}`, { tenant: gate.tenantId, op: i });
        const digest = crypto
          .createHash('sha256')
          .update(`${gate.tenantId}:${i}:${decision.surface}`)
          .digest('hex')
          .slice(0, 16);
        const committed = gate.commit(`rcp_${digest}`);
        for (const entry of committed) {
          if (entry.tenantId !== gate.tenantId) crossTenantLeak = true;
          receipts.add(entry.receiptId);
        }
        latenciesUs.push((performance.now() - t0) * 1000);
      }
    })
  );
  const totalMs = performance.now() - tStart;
  const heapDeltaKb = Number(((process.memoryUsage().heapUsed - heapBefore) / 1024).toFixed(1));
  latenciesUs.sort((a, b) => a - b);
  const pct = (p) => Number(latenciesUs[Math.min(latenciesUs.length - 1, Math.floor(latenciesUs.length * p))].toFixed(2));
  const totalOps = clients * opsPerClient;

  return {
    tier: label,
    clients,
    totalOps,
    totalMs: Number(totalMs.toFixed(2)),
    opsPerSec: Math.round((totalOps / totalMs) * 1000),
    p50Us: pct(0.5),
    p95Us: pct(0.95),
    p99Us: pct(0.99),
    receiptCompleteness: `${receipts.size}/${totalOps}`,
    authErrors,
    crossTenantIsolation: crossTenantLeak ? 'FAIL' : 'PASS',
    heapDeltaKb,
  };
}

const results = [];
for (const tier of TIERS) {
  results.push(await runTier(tier));
}

console.log(
  JSON.stringify(
    {
      benchmark: 'VEKLOM-CONCURRENT-GOVERNANCE-001',
      mode: 'IN_PROCESS_SIMULATION (in-memory ExecutionGate.commit; no network/DB/fsync)',
      environment: { node: process.version, platform: `${os.platform()}-${os.arch()}`, cpus: os.cpus().length },
      results,
    },
    null,
    2
  )
);

if (results.some((r) => r.crossTenantIsolation !== 'PASS' || r.authErrors > 0)) {
  process.exit(1);
}
