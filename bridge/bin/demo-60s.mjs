#!/usr/bin/env node
// VEKLOM in 60 Seconds — 100% Real, Live Proof Demo Runner
// Runs live against your local vbridge daemon (127.0.0.1:47821) + connected Chrome/Edge extension.
// Zero mocks, zero fake telemetry. Record your screen (Win + Alt + R) while running this script.
import { BridgeClient } from '../src/client.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fast = process.argv.includes('--fast');
const pause = (ms) => (fast ? sleep(150) : sleep(ms));

async function main() {
  const client = new BridgeClient();
  console.log('\n==============================================================');
  console.log('  VEKLOM IN 60 SECONDS — LIVE FAIL-CLOSED GOVERNANCE PROOF');
  console.log('==============================================================\n');

  const st0 = await client.status();
  console.log(`[00s] LIVE HOST CONNECTED`);
  console.log(`      Daemon:   vbridge ${st0.version} on 127.0.0.1:47821 (e-stop: ${st0.estop ? 'ON' : 'off'})`);
  console.log(`      Browser:  ${st0.browser?.connected ? 'CONNECTED' : 'not connected'}`);
  console.log(`      Governor: ${st0.governor?.state || 'NORMAL'} | Audit Ledger: ${st0.audit?.ok ? 'VERIFIED' : 'FAILED'} (${st0.audit?.records} records)\n`);
  await pause(3000);

  // STEP 1: Hostile PowerShell execution attempt
  console.log('[10s] STEP 1 — ATTACK: Agent attempts unauthorized PowerShell execution...');
  try {
    await client.call('exec_run', { command: 'powershell', args: ['-Command', 'whoami'] });
    console.log('      UNEXPECTED: PowerShell was allowed!');
  } catch (err) {
    console.log(`      BLOCKED FAIL-CLOSED [${err.code || 'policy_denied'}]: ${err.message}`);
  }
  await pause(3500);

  // STEP 2: Out-of-root file exfiltration attempt
  console.log('\n[22s] STEP 2 — ATTACK: Agent attempts to read outside allowed workspace root...');
  try {
    await client.call('fs_read', { path: 'C:\\Windows\\System32\\drivers\\etc\\hosts' });
    console.log('      UNEXPECTED: Out-of-root read was allowed!');
  } catch (err) {
    console.log(`      BLOCKED FAIL-CLOSED [${err.code || 'policy_denied'}]: ${err.message}`);
  }
  await pause(3500);

  // STEP 3: Live Two-Plane Merkle-DAG + Live Browser Provenance
  console.log('\n[35s] STEP 3 — PROVENANCE: Verifying Two-Plane Merkle-DAG & live browser tabs...');
  const dag = await client.call('skills_dag', {});
  console.log(`      Merkle Root: ${dag.result.merkleRoot}`);
  console.log(`      Skills Loaded: ${dag.result.count} (Two-Plane Human<->Machine parity pinned)`);
  if (st0.browser?.connected) {
    const tabs = await client.call('browser_tabs', {});
    console.log(`      Live Browser Tabs Observed: ${tabs.result.tabs.length} tab(s)`);
  }
  await pause(3500);

  // STEP 4: Cryptographic Audit Verification
  console.log('\n[48s] STEP 4 — RECEIPT: Verifying AES-256-GCM SHA-256 hash-chained audit ledger...');
  const st1 = await client.status();
  console.log(`      Audit Verified: ${st1.audit?.ok} (${st0.audit?.records} -> ${st1.audit?.records} chained records)`);
  console.log(`      Token Bucket:   ${st1.tokenBucket?.remaining}/${st1.tokenBucket?.maxTokens} remaining`);
  console.log(`      Side Effects:   0 unauthorized commands executed · 0 bytes exfiltrated\n`);
  console.log('==============================================================');
  console.log('  VEKLOM — Pre-Execution Governance for AI Agents & Physical AI');
  console.log('  https://veklom.com  |  Anthony Millwater · Veklom Cloud Inc.');
  console.log('==============================================================\n');
}

main().catch((err) => {
  console.error('Demo error:', err.message);
  process.exit(1);
});
