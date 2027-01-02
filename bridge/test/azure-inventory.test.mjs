import test from 'node:test';
import assert from 'node:assert/strict';
import { probeAzureInventory } from '../src/azure-inventory.mjs';

test('azure-inventory: fails closed with AZ_CLI_MISSING when az is absent', async () => {
  const res = await probeAzureInventory({
    execFileFn: async () => {
      const e = new Error('spawn az ENOENT');
      e.code = 'ENOENT';
      throw e;
    },
  });
  assert.equal(res.ok, false);
  assert.equal(res.mode, 'READ_ONLY');
  assert.equal(res.status, 'AZ_CLI_MISSING');
});

test('azure-inventory: fails closed with AZ_LOGIN_REQUIRED when az is unauthenticated', async () => {
  const res = await probeAzureInventory({
    execFileFn: async (_cmd, args) => {
      if (args[0] === 'version') return { stdout: JSON.stringify({ 'azure-cli': '2.67.0' }) };
      throw new Error('Please run az login to setup account.');
    },
  });
  assert.equal(res.ok, false);
  assert.equal(res.mode, 'READ_ONLY');
  assert.equal(res.status, 'AZ_LOGIN_REQUIRED');
});

test('azure-inventory: returns read-only metadata when authenticated', async () => {
  const res = await probeAzureInventory({
    execFileFn: async (_cmd, args) => {
      if (args[0] === 'version') return { stdout: JSON.stringify({ 'azure-cli': '2.67.0' }) };
      return {
        stdout: JSON.stringify({
          id: '00000000-0000-0000-0000-000000000000',
          tenantId: '11111111-1111-1111-1111-111111111111',
          environmentName: 'AzureCloud',
        }),
      };
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.mode, 'READ_ONLY');
  assert.equal(res.status, 'AUTHENTICATED');
  assert.equal(res.azureCliVersion, '2.67.0');
});
