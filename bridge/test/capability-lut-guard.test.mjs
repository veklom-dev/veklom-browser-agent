import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCapabilityLut, BIT_E_STOP_HALTED, BIT_SCHEMA_INVALID } from '../src/capability-lut-guard.mjs';

test('RCPT-1424 + RCPT-1421 LUT guard: allows benign, blocks adversarial/malformed/E-Stop', () => {
  const ok = evaluateCapabilityLut({ validation_latency: 0.2, token_expiry: 45, input_malformed: false, schema_depth: 3 });
  assert.equal(ok.allowed, true);
  assert.equal(ok.decision, 'ALLOW');

  const estop = evaluateCapabilityLut({ validation_latency: 0.2, token_expiry: 45, input_malformed: false }, true);
  assert.equal(estop.allowed, false);
  assert.equal(estop.violationBitmask, BIT_E_STOP_HALTED);

  const nullPayload = evaluateCapabilityLut(null);
  assert.equal(nullPayload.allowed, false);
  assert.equal(nullPayload.violationBitmask, BIT_SCHEMA_INVALID);

  const nanPayload = evaluateCapabilityLut({ validation_latency: NaN, token_expiry: 45, input_malformed: false });
  assert.equal(nanPayload.allowed, false);
  assert.equal(nanPayload.rule_id, 'R-1424-NUMERIC');

  const slow = evaluateCapabilityLut({ validation_latency: 2.0, token_expiry: 45, input_malformed: false });
  assert.equal(slow.decision, 'ESCALATE');
  assert.equal(slow.rule_id, 'R-1424-G1');

  const expired = evaluateCapabilityLut({ validation_latency: 0.2, token_expiry: 80, input_malformed: false });
  assert.equal(expired.decision, 'BLOCK');
  assert.equal(expired.rule_id, 'R-1424-G2');

  const malformed = evaluateCapabilityLut({ validation_latency: 0.2, token_expiry: 45, input_malformed: true });
  assert.equal(malformed.decision, 'BLOCK');
  assert.equal(malformed.rule_id, 'R-1424-G3');

  const deep = evaluateCapabilityLut({ validation_latency: 0.2, token_expiry: 45, input_malformed: false, schema_depth: 7 });
  assert.equal(deep.decision, 'BLOCK');
  assert.equal(deep.rule_id, 'R-1421-G2');
});
