// VEKLOM Azure Read-Only Adapter (VGS-AZURE-READONLY-001)
// Default: DENY | Strictly read-only management-plane discovery.
// Invariant: AI_INTENT != EXECUTION_AUTHORITY.
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_AZURE_READONLY_POLICY = Object.freeze({
  schema: 'veklom.azure_readonly_policy.v1',
  default: 'DENY',
  allowed_operations: Object.freeze([
    'azure.subscriptions.list',
    'azure.resource_groups.list',
    'azure.resources.list',
    'azure.resource.get',
    'azure.rbac.assignments.list',
  ]),
  allowed_tenant_ids: Object.freeze([]),
  allowed_subscription_ids: Object.freeze([]),
  allow_management_writes: false,
  allow_data_plane_access: false,
  allow_arbitrary_cli: false,
  require_cappo_authority: true,
  require_evidence_receipt: true,
});

const COMMAND_TEMPLATES = Object.freeze({
  'azure.subscriptions.list': () => ['account', 'list', '--output', 'json'],
  'azure.resource_groups.list': (p) => ['group', 'list', '--subscription', p.subscriptionId, '--output', 'json'],
  'azure.resources.list': (p) => ['resource', 'list', '--subscription', p.subscriptionId, '--output', 'json'],
  'azure.resource.get': (p) => ['resource', 'show', '--ids', p.resourceId, '--output', 'json'],
  'azure.rbac.assignments.list': (p) => ['role', 'assignment', 'list', '--subscription', p.subscriptionId, '--output', 'json'],
});

const SAFE_ID_RE = /^[a-zA-Z0-9._:/@-]{1,256}$/;

function redactSecrets(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/token|secret|password|key|credential/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSecrets(v);
      }
    }
    return out;
  }
  return value;
}

function makeReceipt({ operation, actorId, subscriptionId, decision, reason, data }) {
  const sanitized = redactSecrets(data);
  const canonical = JSON.stringify(sanitized ?? null);
  return {
    schema: 'veklom.azure_readonly_receipt.v1',
    timestamp: new Date().toISOString(),
    operation: String(operation || ''),
    actorId: actorId || null,
    subscriptionId: subscriptionId || null,
    decision,
    reason: reason || null,
    outputSha256: crypto.createHash('sha256').update(canonical).digest('hex'),
  };
}

export async function executeAzureReadOnly(request, options = {}) {
  const policy = options.policy || DEFAULT_AZURE_READONLY_POLICY;
  const runner = options.execFileFn || execFileAsync;
  const nowMs = options.nowMs ?? Date.now();
  const { operation, params = {}, actorId, cappoLease, estop = false } = request || {};

  const deny = (reason) => ({
    ok: false,
    decision: 'DENY',
    reason,
    data: null,
    receipt: makeReceipt({ operation, actorId, subscriptionId: params.subscriptionId, decision: 'DENY', reason, data: null }),
  });

  if (estop) return deny('DENY_ESTOP');
  if (!actorId || typeof actorId !== 'string') return deny('DENY_MISSING_ACTOR');

  if (policy.require_cappo_authority) {
    if (!cappoLease || !cappoLease.leaseId || cappoLease.revoked === true) {
      return deny('DENY_CAPPO_AUTHORITY');
    }
    if (typeof cappoLease.expiresAtMs !== 'number' || cappoLease.expiresAtMs <= nowMs) {
      return deny('DENY_CAPPO_LEASE_EXPIRED');
    }
  }

  if (!policy.allowed_operations.includes(operation) || !COMMAND_TEMPLATES[operation]) {
    return deny('DENY_OPERATION_NOT_ALLOWED');
  }

  if (params.subscriptionId) {
    if (!SAFE_ID_RE.test(params.subscriptionId)) return deny('DENY_INVALID_SUBSCRIPTION_ID');
    if (!policy.allowed_subscription_ids.includes(params.subscriptionId)) {
      return deny('DENY_SUBSCRIPTION_NOT_ALLOWED');
    }
  } else if (operation !== 'azure.subscriptions.list' && operation !== 'azure.resource.get') {
    return deny('DENY_MISSING_SUBSCRIPTION_ID');
  }

  if (operation === 'azure.resource.get' && (!params.resourceId || !SAFE_ID_RE.test(params.resourceId))) {
    return deny('DENY_INVALID_RESOURCE_ID');
  }

  if (policy.allowed_tenant_ids.length > 0 && !policy.allowed_tenant_ids.includes(params.tenantId)) {
    return deny('DENY_TENANT_MISMATCH');
  }

  const args = COMMAND_TEMPLATES[operation](params);
  try {
    const { stdout } = await runner('az', args, { timeout: options.timeoutMs || 10000 });
    let parsed;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      return deny('DENY_INVALID_JSON_RESPONSE');
    }
    const sanitized = redactSecrets(parsed);
    return {
      ok: true,
      decision: 'ALLOW',
      reason: null,
      data: sanitized,
      receipt: makeReceipt({ operation, actorId, subscriptionId: params.subscriptionId, decision: 'ALLOW', reason: null, data: sanitized }),
    };
  } catch (err) {
    const msg = String(err?.stderr || err?.message || err);
    if (err?.code === 'ENOENT' || /not recognized|ENOENT/i.test(msg)) return deny('AZ_CLI_MISSING');
    if (/403|AuthorizationFailed/i.test(msg)) return deny('AZURE_RBAC_DENIED');
    return deny('AZ_EXECUTION_FAILED');
  }
}
