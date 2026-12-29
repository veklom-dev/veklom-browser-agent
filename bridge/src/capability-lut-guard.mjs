// Constant-Time Bitwise LUT Capability & Backpack Guard (RCPT-1424 + RCPT-1421)
// Branchless bitwise scan over 16-entry LUT; zero JSON parsing on hot path.
// Rules:
//   bit 0: validation_latency > 1 ms    -> ESCALATE (R-1424-G1)
//   bit 1: token_expiry > 60 s          -> BLOCK    (R-1424-G2)
//   bit 2: input_malformed === true     -> BLOCK    (R-1424-G3)
//   bit 3: schema_depth > 5             -> BLOCK    (R-1421-G2)

export const BIT_SCHEMA_INVALID = 0x80000000 >>> 0;
export const BIT_E_STOP_HALTED = 0x40000000 >>> 0;

// 0 = ALLOW, 1 = BLOCK, 2 = ESCALATE
const VERDICT_LUT = new Uint8Array([
  0, 2, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1,
]);
const RULE_IDX_LUT = new Uint8Array([
  255, 0, 1, 1, 2, 2, 1, 1,
  3, 3, 1, 1, 2, 2, 1, 1,
]);

const RULE_META = Object.freeze([
  { rule_id: 'R-1424-G1', decision: 'ESCALATE', reason: 'Validation latency exceeds 1 ms.' },
  { rule_id: 'R-1424-G2', decision: 'BLOCK', reason: 'Capability token expiry exceeds 60 s.' },
  { rule_id: 'R-1424-G3', decision: 'BLOCK', reason: 'Malformed capability token flagged.' },
  { rule_id: 'R-1421-G2', decision: 'BLOCK', reason: 'Backpack schema depth exceeds 5.' },
]);

export function evaluateCapabilityLut(input, eStopHalted = false) {
  if (eStopHalted) {
    return { decision: 'BLOCK', allowed: false, rule_id: 'E_STOP_HALTED', violationBitmask: BIT_E_STOP_HALTED };
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { decision: 'BLOCK', allowed: false, rule_id: 'R-SCHEMA-INVALID', violationBitmask: BIT_SCHEMA_INVALID };
  }
  const { validation_latency, token_expiry, input_malformed, schema_depth = 1 } = input;
  if (
    typeof validation_latency !== 'number' || !Number.isFinite(validation_latency) ||
    typeof token_expiry !== 'number' || !Number.isFinite(token_expiry) ||
    typeof input_malformed !== 'boolean' ||
    typeof schema_depth !== 'number' || !Number.isFinite(schema_depth)
  ) {
    return { decision: 'BLOCK', allowed: false, rule_id: 'R-1424-NUMERIC', violationBitmask: BIT_SCHEMA_INVALID };
  }

  let stateIdx = 0;
  stateIdx |= (validation_latency > 1 ? 1 : 0) << 0;
  stateIdx |= (token_expiry > 60 ? 1 : 0) << 1;
  stateIdx |= (input_malformed === true ? 1 : 0) << 2;
  stateIdx |= (schema_depth > 5 ? 1 : 0) << 3;

  let decisionCode = 0;
  let winningRuleIdx = 0;
  for (let i = 0; i < VERDICT_LUT.length; i += 1) {
    const diff = (i ^ stateIdx) >>> 0;
    const isZero = ((diff | (-diff >>> 0)) >>> 31) ^ 1;
    const eqMask = -isZero;
    decisionCode |= VERDICT_LUT[i] & eqMask;
    winningRuleIdx |= RULE_IDX_LUT[i] & eqMask;
  }

  if (decisionCode !== 0 && winningRuleIdx < RULE_META.length) {
    const meta = RULE_META[winningRuleIdx];
    return {
      decision: meta.decision,
      allowed: false,
      rule_id: meta.rule_id,
      reason: meta.reason,
      violationBitmask: stateIdx >>> 0,
    };
  }

  return { decision: 'ALLOW', allowed: true, rule_id: 'ALLOW_VERIFIED', violationBitmask: 0 };
}
