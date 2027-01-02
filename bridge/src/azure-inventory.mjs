// Read-only Azure CLI (az) inventory adapter for vbridge.
// Strictly READ-ONLY: never executes mutations, deployments, or billing changes.
// Fails closed when `az` is missing or unauthenticated.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function probeAzureInventory(options = {}) {
  const runner = options.execFileFn || execFileAsync;
  try {
    const { stdout: verOut } = await runner('az', ['version', '--output', 'json'], {
      timeout: options.timeoutMs || 5000,
    });
    const version = JSON.parse(verOut);
    const { stdout: acctOut } = await runner('az', ['account', 'show', '--output', 'json'], {
      timeout: options.timeoutMs || 5000,
    });
    const account = JSON.parse(acctOut);
    return {
      ok: true,
      mode: 'READ_ONLY',
      status: 'AUTHENTICATED',
      azureCliVersion: version['azure-cli'] || null,
      subscriptionId: account.id || null,
      tenantId: account.tenantId || null,
      environmentName: account.environmentName || null,
    };
  } catch (err) {
    const msg = String(err?.stderr || err?.message || err);
    const notFound = err?.code === 'ENOENT' || /not recognized|ENOENT/i.test(msg);
    return {
      ok: false,
      mode: 'READ_ONLY',
      status: notFound ? 'AZ_CLI_MISSING' : 'AZ_LOGIN_REQUIRED',
      reason: notFound
        ? 'Azure CLI (az) is not installed on this host.'
        : 'Azure CLI is not authenticated (run `az login` outside automation).',
    };
  }
}
