import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FileLockedN8nAdapter } from '../src/n8n-file-locked-adapter.mjs';

const MODULE_URL = new URL('../src/n8n-file-locked-adapter.mjs', import.meta.url).href;
const AUD = 'vbridge://127.0.0.1:47821';

function runWorker(stateDir, payload) {
  return new Promise((resolve, reject) => {
    const code = `
      import { FileLockedN8nAdapter } from ${JSON.stringify(MODULE_URL)};
      const adapter = new FileLockedN8nAdapter(${JSON.stringify(stateDir)});
      const out = adapter.execute(
        ${JSON.stringify(payload.rawBody)},
        ${JSON.stringify(payload.claims)}
      );
      process.stdout.write(JSON.stringify({ status: out.status, verdict: out.verdict, seq: out.receipt?.seq ?? null }));
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (exitCode) => {
      if (exitCode !== 0) return reject(new Error(`worker exit ${exitCode}: ${stderr}`));
      resolve(JSON.parse(stdout));
    });
  });
}

test('N8N-CONC-001: 2 concurrent OS processes with same nonce -> exactly 1 ALLOW, 1 TOKEN_REPLAY, chain valid', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vklm-n8n-conc2-'));
  try {
    const results = await Promise.all([
      runWorker(dir, { rawBody: '{"ok":true}', claims: { token: 'shared-2', executionId: 'exec_2a', aud: AUD } }),
      runWorker(dir, { rawBody: '{"ok":true}', claims: { token: 'shared-2', executionId: 'exec_2b', aud: AUD } }),
    ]);
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.equal(results.filter((r) => r.verdict === 'TOKEN_REPLAY').length, 1);
    const adapter = new FileLockedN8nAdapter(dir);
    assert.equal(adapter.verifyChain(), true);
    assert.equal(adapter.readState().seq, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('N8N-CONC-001: 10 concurrent OS processes with same nonce -> exactly 1 ALLOW, 9 TOKEN_REPLAY, seq 1..10', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vklm-n8n-conc10-'));
  try {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        runWorker(dir, { rawBody: '{"ok":true}', claims: { token: 'shared-10', executionId: `exec_10_${i}`, aud: AUD } })
      )
    );
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.equal(results.filter((r) => r.verdict === 'TOKEN_REPLAY').length, 9);
    const adapter = new FileLockedN8nAdapter(dir);
    assert.equal(adapter.verifyChain(), true);
    assert.equal(adapter.readState().seq, 10);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('N8N-CONC-001: duplicate executionId, E-Stop 423, and stale epoch all fail closed across processes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vklm-n8n-conc-ctrl-'));
  try {
    const adapter = new FileLockedN8nAdapter(dir);
    const ok = adapter.execute('{"ok":true}', { token: 't1', executionId: 'exec_dup', aud: AUD, epoch: 1 });
    assert.equal(ok.status, 200);

    const dupExec = adapter.execute('{"ok":true}', { token: 't2', executionId: 'exec_dup', aud: AUD, epoch: 1 });
    assert.equal(dupExec.status, 409);
    assert.equal(dupExec.verdict, 'EXECUTION_ID_REPLAY');

    const newEpoch = adapter.bumpEpoch();
    assert.equal(newEpoch, 2);
    const stale = adapter.execute('{"ok":true}', { token: 't3', executionId: 'exec_ep1', aud: AUD, epoch: 1 });
    assert.equal(stale.status, 409);
    assert.equal(stale.verdict, 'STALE_EPOCH');

    adapter.setEstop(true);
    const halted = adapter.execute('{"ok":true}', { token: 't4', executionId: 'exec_halt', aud: AUD, epoch: 2 });
    assert.equal(halted.status, 423);
    assert.equal(halted.verdict, 'ESTOP_ACTIVE');

    assert.equal(adapter.verifyChain(), true);
    assert.equal(adapter.readState().seq, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('N8N-CONC-001: contention timeout preserves the current owner and prevents dispatch', async () => {
  const {readFileSync,writeFileSync}=await import('node:fs');
  const dir=mkdtempSync(join(tmpdir(),'vb-owner-'));
  try {
    const adapter=new FileLockedN8nAdapter(dir,{lockTimeoutMs:20});
    const owner=JSON.stringify({pid:process.pid,ts:1});
    writeFileSync(adapter.lockPath,owner,{flag:'wx'});
    const result=adapter.execute('{}',{token:'unused',aud:AUD,executionId:'contended'},()=>assert.fail('dispatch'));
    assert.equal(result.status,503);
    assert.equal(result.verdict,'LOCK_TIMEOUT');
    assert.equal(readFileSync(adapter.lockPath,'utf8'),owner);
    assert.equal(adapter.readState().seq,0);
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});
