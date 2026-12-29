/**
 * RCPT-1428 Verification Test Matrix Runner (VT-01 .. VT-06)
 * Executes real local tests against ConsequenceSink and records exact
 * measured numbers into docs/rcpt_1428_matrix_proof.json.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConsequenceSink } from '../src/consequence-sink.mjs';

function pct(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function main() {
  const results = {};

  // VT-01: Buffer overflow stress (throttle at > 90% capacity, 0% silent loss)
  {
    const sink = new ConsequenceSink({ cores: 4, slotsPerCore: 100, slotBytes: 64, totalRamBytes: 100_000_000 });
    let enqueued = 0;
    let throttled = 0;
    for (let i = 0; i < 120; i += 1) {
      const r = sink.enqueue(0, { i });
      if (r.ok) enqueued += 1;
      else if (r.action === 'THROTTLE_EVENT_SOURCE' && r.ruleId === 'R-1428-G1') throttled += 1;
    }
    const merged = sink.drainAndMerge();
    results.VT01_bufferOverflow = {
      pass: enqueued === 90 && throttled === 30 && merged.length === 90,
      enqueued,
      throttled,
      mergedCount: merged.length,
      silentTraceLoss: enqueued - merged.length,
    };
  }

  // VT-02: Memory pinning OOM cap (refuse allocation > 20% total RAM)
  {
    let refused = false;
    let errorCode = null;
    try {
      new ConsequenceSink({ cores: 8, slotsPerCore: 1024, slotBytes: 1024, totalRamBytes: 20_000_000 });
    } catch (err) {
      refused = err.action === 'REFUSE_ALLOCATION';
      errorCode = err.code;
    }
    results.VT02_memoryPinCap = {
      pass: refused && errorCode === 'R-1428-G2',
      refused,
      errorCode,
    };
  }

  // VT-03: Jitter bound alert (> 50 us alerts, <= 50 us passes)
  {
    const sink = new ConsequenceSink({ cores: 2, slotsPerCore: 64, slotBytes: 64, totalRamBytes: 100_000_000 });
    const okRes = sink.recordJitter(15);
    const alertRes = sink.recordJitter(65);
    results.VT03_jitterBound = {
      pass: okRes.ok === true && alertRes.ok === false && alertRes.ruleId === 'R-1428-G3' && sink.stats.jitterAlerts === 1,
      baselineOk15us: okRes.ok,
      alertTriggered65us: alertRes.action,
      jitterAlerts: sink.stats.jitterAlerts,
    };
  }

  // VT-04: Hot-path enqueue latency (< 5 us write budget)
  {
    const sink = new ConsequenceSink({ cores: 4, slotsPerCore: 20_000, slotBytes: 64, totalRamBytes: 100_000_000 });
    const samplesUs = [];
    for (let i = 0; i < 10_000; i += 1) {
      const t0 = process.hrtime.bigint();
      sink.enqueue(i % 4, { i });
      const t1 = process.hrtime.bigint();
      samplesUs.push(Number(t1 - t0) / 1000);
    }
    const sorted = [...samplesUs].sort((a, b) => a - b);
    const avgUs = samplesUs.reduce((a, b) => a + b, 0) / samplesUs.length;
    results.VT04_hotPathWrite = {
      pass: avgUs < 5.0,
      iterations: 10_000,
      avgUs: Number(avgUs.toFixed(3)),
      p50Us: Number(pct(sorted, 50).toFixed(3)),
      p95Us: Number(pct(sorted, 95).toFixed(3)),
      p99Us: Number(pct(sorted, 99).toFixed(3)),
    };
  }

  // VT-05: Epoch-cut deterministic merge & SHA-256 chain continuity
  {
    const sink = new ConsequenceSink({ cores: 4, slotsPerCore: 256, slotBytes: 64, totalRamBytes: 100_000_000 });
    for (let i = 0; i < 40; i += 1) {
      sink.enqueue(i % 4, { n: i });
    }
    const merged = sink.drainAndMerge();
    let chainValid = merged.length === 40 && sink.chainHead === merged[merged.length - 1].self_hash;
    for (let i = 1; i < merged.length; i += 1) {
      if (merged[i].prev_hash !== merged[i - 1].self_hash) chainValid = false;
    }
    results.VT05_epochCutDeterminism = {
      pass: chainValid,
      recordsSealed: merged.length,
      epochId: sink.epochId,
      chainHead: sink.chainHead,
    };
  }

  // VT-06: E-Stop (HTTP 423) synchronous final epoch-cut flush
  {
    const sink = new ConsequenceSink({ cores: 2, slotsPerCore: 64, slotBytes: 64, totalRamBytes: 100_000_000 });
    sink.enqueue(0, { step: 1 });
    sink.enqueue(1, { step: 2 });
    const flushed = sink.flushOnEStop({ trigger: 'POLICY_VIOLATION' }, 0);
    results.VT06_eStopFlush = {
      pass: flushed.ok && flushed.httpStatus === 423 && flushed.sealedCount === 3 && sink.chain.length === 3,
      httpStatus: flushed.httpStatus,
      sealedCount: flushed.sealedCount,
      chainHead: flushed.chainHead,
    };
  }

  const allPassed = Object.values(results).every((r) => r.pass);
  const report = {
    schema: 'veklom.rcpt_1428_matrix.v1',
    timestamp: new Date().toISOString(),
    host: `${os.platform()}-${os.arch()}`,
    node: process.version,
    cpus: os.cpus().length,
    allPassed,
    results,
  };

  const outPath = path.join(process.cwd(), 'docs', 'rcpt_1428_matrix_proof.json');
  const raw = JSON.stringify(report, null, 2);
  fs.writeFileSync(outPath, raw, 'utf8');
  const digest = crypto.createHash('sha256').update(raw).digest('hex');

  console.log(raw);
  console.log(`\nProof saved: ${outPath}`);
  console.log(`Proof SHA-256: ${digest}`);
  if (!allPassed) process.exit(1);
}

main();
