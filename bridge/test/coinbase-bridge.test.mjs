import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyCoinbaseArgs,
  validateX402Ceiling,
  runCoinbaseCli,
  getCoinbaseMcpConfig,
} from '../src/coinbase-bridge.mjs';

test('CoinbaseBridge: classifies read vs write vs dry-run accurately', () => {
  assert.equal(classifyCoinbaseArgs(['balance']).kind, 'read');
  assert.equal(classifyCoinbaseArgs(['products', 'get', 'BTC-USD']).kind, 'read');
  assert.equal(classifyCoinbaseArgs(['x402', 'resources', 'q==eth']).kind, 'read');
  assert.equal(classifyCoinbaseArgs(['orders', 'create', 'product_id=BTC-USD']).kind, 'write');
  assert.equal(classifyCoinbaseArgs(['orders', 'create', 'product_id=BTC-USD', '--dry-run']).kind, 'read');
});

test('CoinbaseBridge: blocks shell metacharacters and unknown subcommands', () => {
  assert.equal(classifyCoinbaseArgs(['balance', '; rm -rf /']).kind, 'blocked');
  assert.equal(classifyCoinbaseArgs(['withdraw', 'amount=100']).kind, 'blocked');
});

test('CoinbaseBridge: enforces x402 max_amount ceiling fail-closed', () => {
  assert.equal(validateX402Ceiling(['x402', 'fetch', 'resource=https://example.com']).ok, false);
  assert.equal(validateX402Ceiling(['x402', 'fetch', 'max_amount=5000000']).ok, false);
  assert.equal(validateX402Ceiling(['x402', 'fetch', 'max_amount=500000']).ok, true);
  assert.equal(validateX402Ceiling(['x402', 'fetch', '--dry-run']).ok, true);
});

test('CoinbaseBridge: refuses unapproved write and executes live coinbase --version', async () => {
  await assert.rejects(
    () => runCoinbaseCli(['orders', 'create', 'product_id=BTC-USD', 'side=BUY', 'type=market', 'quote_size=1']),
    /APPROVAL_REQUIRED/
  );
  const ver = await runCoinbaseCli(['--version']);
  assert.equal(ver.ok, true);
  assert.match(ver.stdout, /coinbase/i);
});

test('CoinbaseBridge: generates zero-secret stdio MCP config', () => {
  const cfg = getCoinbaseMcpConfig('live');
  assert.deepEqual(cfg.mcpServers.coinbase, { command: 'coinbase', args: ['--env', 'live', 'mcp'] });
});
