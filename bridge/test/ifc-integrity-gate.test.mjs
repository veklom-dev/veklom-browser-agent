import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTEGRITY_TRUSTED,
  INTEGRITY_UNTRUSTED,
  joinIntegrity,
  checkTrustedAction,
} from '../src/ifc-integrity-gate.mjs';

test('IFC P-T: joinIntegrity propagates untrusted taint and fails closed on unknown labels', () => {
  assert.equal(joinIntegrity('T', 'T'), INTEGRITY_TRUSTED);
  assert.equal(joinIntegrity('T', 'U'), INTEGRITY_UNTRUSTED);
  assert.equal(joinIntegrity('T', undefined), INTEGRITY_UNTRUSTED);
  assert.equal(joinIntegrity('T', 'INVALID'), INTEGRITY_UNTRUSTED);
});

test('IFC P-T: blocks consequential tools when context is untrusted or missing', () => {
  const r1 = checkTrustedAction({ tool: 'send_money', contextLabel: 'U', consequential: true });
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'DENY_UNTRUSTED_CONTEXT');

  const r2 = checkTrustedAction({ tool: 'azure.resources.delete', contextLabel: undefined, consequential: true });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'DENY_UNTRUSTED_CONTEXT');
});

test('IFC P-T: allows consequential tool in trusted context but blocks untrusted required argument', () => {
  const ok = checkTrustedAction({
    tool: 'send_message',
    contextLabel: 'T',
    argLabels: { recipient: 'T', body: 'U' },
    trustedArgs: ['recipient'],
    consequential: true,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.decision, 'ALLOW');

  const bad = checkTrustedAction({
    tool: 'send_message',
    contextLabel: 'T',
    argLabels: { recipient: 'U', body: 'U' },
    trustedArgs: ['recipient'],
    consequential: true,
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'DENY_UNTRUSTED_ARGUMENT');
  assert.equal(bad.argument, 'recipient');
});

test('IFC P-T: bounded bool/enum endorsement is disabled by default', () => {
  const denied = checkTrustedAction({
    tool: 'reserve_hotel',
    contextLabel: 'U',
    consequential: true,
    boundedOutputType: 'bool',
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, 'DENY_UNTRUSTED_CONTEXT');

  const allowed = checkTrustedAction({
    tool: 'reserve_hotel',
    contextLabel: 'U',
    consequential: true,
    allowBoundedEndorsement: true,
    boundedOutputType: 'bool',
  });
  assert.equal(allowed.ok, true);
});
