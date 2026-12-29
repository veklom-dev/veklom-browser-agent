#!/usr/bin/env node
// Standalone Zero-Token Day 1 Multi-Platform Launch Runner (LinkedIn + X + YouTube)
// Runs directly against your local veklom-browser-agent bridge (127.0.0.1:47821)
// with human approval gates, SHA-256 video verification, and optional tab self-recording (--record).
import { BridgeClient } from '../src/client.mjs';

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const record = args.has('--record');
const platformArg = process.argv.find((a) => a.startsWith('--platform='))?.split('=')[1] || 'linkedin';
const assetArg = process.argv.find((a) => a.startsWith('--asset='))?.split('=')[1] || 'k3d-launch';

async function main() {
  const client = new BridgeClient();
  const status = await client.status();
  console.log(`\n=== VEKLOM Day 1 Launch Runner (${dryRun ? 'DRY-RUN' : 'LIVE'}) ===`);
  console.log(`Bridge: connected=${status.browser?.connected} | estop=${status.estop} | tokens=${status.tokenBucket?.remaining}/${status.tokenBucket?.maxTokens}`);

  if (status.estop) {
    console.error('E-STOP is engaged. Resume with: node bridge/bin/vbridge.mjs resume');
    process.exit(2);
  }

  // 1. Inspect registered videos & verify chosen launch clip
  const reg = await client.call('playbook_assets', { platform: platformArg });
  const chosen = reg.result.assets.find((a) => a.id === assetArg);
  if (!chosen) {
    console.error(`Asset "${assetArg}" not found for platform "${platformArg}". Available:`, reg.result.assets.map((a) => a.id));
    process.exit(1);
  }
  console.log(`Selected Video: ${chosen.id} (${chosen.fileName}, ${(chosen.sizeBytes / 1e6).toFixed(1)} MB, status=${chosen.status})`);

  // 2. Optionally start tab self-recording (WebM)
  if (record && !dryRun) {
    console.log('Starting tab self-recording (approve in side panel)...');
    const rec = await client.call('browser_record_start', { label: `veklom-${platformArg}-${assetArg}` });
    console.log('Recording active:', rec.result);
  }

  // 3. Attach verified video to the active platform composer tab (human approval required)
  console.log(`Attaching "${chosen.fileName}" to active ${platformArg} tab (${dryRun ? 'dry-run' : 'awaiting human approval'})...`);
  const attach = await client.call(
    'browser_attach_asset',
    { assetId: assetArg, platform: platformArg, selector: 'input[type="file"]' },
    { dryRun }
  );
  console.log('Attach result:', JSON.stringify(attach.dryRun ? attach.policy : attach.result, null, 2));

  // 4. Stop self-recording and download .webm proof clip
  if (record && !dryRun) {
    const stopped = await client.call('browser_record_stop', {});
    console.log('Saved proof recording:', stopped.result);
  }
}

main().catch((err) => {
  console.error('Launch runner error:', err?.message || err);
  process.exit(1);
});
