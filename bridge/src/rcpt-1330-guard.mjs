// Mounted from sealed VEKLOM Two-Plane Cartridge RCPT-1330 (rcpt-1330-a-secure-crypto-agile-state-resu)
// Schema: veklom.cartridge.ir.v1 | Digest: sha256:d9860fcd8b5756d5 | Parity: parity:sha256:6bd0e2bb73ceb74f
// Constant-Time Bitwise LUT Guard (RCPT-1310) | LUT Digest: sha256:a6d29a234208e363 | Zero JSON parsing on hot path

export const RCPT_1330_META = Object.freeze({
  cartridgeId: 'rcpt-1330-a-secure-crypto-agile-state-resu',
  sourceReceiptId: 'RCPT-1330',
  rfc8785Digest: 'sha256:d9860fcd8b5756d5',
  humanMachineParityHash: 'parity:sha256:6bd0e2bb73ceb74f',
  lutDigest: 'sha256:a6d29a234208e363',
});

// 8-byte-aligned L1-resident Constant-Time Bitwise LUT (48 bytes)
export const RULE_VERDICT_LUT = new Uint8Array([0, 1, 1, 1, 1, 1, 1, 1]);
export const RULE_INDEX_LUT = new Uint8Array([255, 0, 1, 0, 2, 0, 1, 0]);
export const RULE_BITMASK_LUT = new Uint32Array([
  0x00000000, 0x00000001, 0x00000002, 0x00000003,
  0x00000004, 0x00000005, 0x00000006, 0x00000007,
]);

const RULE_META = Object.freeze([
  {
    rule_id: 'R-1330-G1',
    decision: 'BLOCK',
    plain_english_reason: 'Block the action unless entropy source matches hardware attested is verified true (Burst Load Test).',
  },
  {
    rule_id: 'R-1330-G2',
    decision: 'BLOCK',
    plain_english_reason: 'Block the action whenever current epoch drops below 100 epochs.',
  },
  {
    rule_id: 'R-1330-G3',
    decision: 'BLOCK',
    plain_english_reason: 'Block the action unless reconstructed hash matches signed hash is verified true (Bit-Divergence Injection).',
  },
]);

export function evaluateRcpt1330Guard(input, eStopHalted = false) {
  if (eStopHalted) {
    return {
      decision: 'BLOCK',
      allowed: false,
      httpStatus: 423,
      rule_id: 'E_STOP_HALTED',
      plain_english_reason: 'Human E-Stop (HTTP 423) is active: cartridge halted.',
      violationBitmask: 0x40000000 >>> 0,
      triggeredRuleIds: ['E_STOP_HALTED'],
    };
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      decision: 'BLOCK',
      allowed: false,
      httpStatus: 400,
      rule_id: 'R-SCHEMA-INVALID',
      plain_english_reason: 'Blocked: malformed or null payload.',
      violationBitmask: 0x80000000 >>> 0,
      triggeredRuleIds: ['SCHEMA_GATE'],
    };
  }
  if (typeof input.entropy_source_matches_hardware_attested !== 'boolean') {
    return {
      decision: 'BLOCK',
      allowed: false,
      httpStatus: 400,
      rule_id: 'R-1330-SCHEMA',
      plain_english_reason: 'Blocked: entropy_source_matches_hardware_attested must be a boolean.',
      violationBitmask: 0x80000000 >>> 0,
      triggeredRuleIds: ['SCHEMA_GATE'],
    };
  }
  if (typeof input.current_epoch !== 'number' || !Number.isFinite(input.current_epoch)) {
    return {
      decision: 'BLOCK',
      allowed: false,
      httpStatus: 400,
      rule_id: 'R-1330-NUMERIC',
      plain_english_reason: 'Blocked: current_epoch must be a normal finite number.',
      violationBitmask: 0x80000000 >>> 0,
      triggeredRuleIds: ['NUMERIC_GATE'],
    };
  }
  if (typeof input.reconstructed_hash_matches_signed_hash !== 'boolean') {
    return {
      decision: 'BLOCK',
      allowed: false,
      httpStatus: 400,
      rule_id: 'R-1330-SCHEMA',
      plain_english_reason: 'Blocked: reconstructed_hash_matches_signed_hash must be a boolean.',
      violationBitmask: 0x80000000 >>> 0,
      triggeredRuleIds: ['SCHEMA_GATE'],
    };
  }

  let stateIdx = 0;
  stateIdx |= (input.entropy_source_matches_hardware_attested === false ? 1 : 0) << 0; // R-1330-G1
  stateIdx |= (input.current_epoch < 100 ? 1 : 0) << 1; // R-1330-G2
  stateIdx |= (input.reconstructed_hash_matches_signed_hash === false ? 1 : 0) << 2; // R-1330-G3

  // Constant-time branchless bitwise scan over RULE_VERDICT_LUT
  let decisionCode = 0;
  let winningRuleIdx = 0;
  let violationBitmask = 0;
  for (let i = 0; i < RULE_VERDICT_LUT.length; i += 1) {
    const diff = (i ^ stateIdx) >>> 0;
    const isZero = ((diff | (-diff >>> 0)) >>> 31) ^ 1;
    const eqMask = -isZero;
    decisionCode |= RULE_VERDICT_LUT[i] & eqMask;
    winningRuleIdx |= RULE_INDEX_LUT[i] & eqMask;
    violationBitmask = (violationBitmask | (RULE_BITMASK_LUT[i] & eqMask)) >>> 0;
  }

  if (decisionCode !== 0 && winningRuleIdx < RULE_META.length) {
    const meta = RULE_META[winningRuleIdx];
    return {
      decision: meta.decision,
      allowed: false,
      httpStatus: meta.rule_id === 'R-1330-G3' ? 423 : 403,
      rule_id: meta.rule_id,
      plain_english_reason: meta.plain_english_reason,
      violationBitmask,
      triggeredRuleIds: [meta.rule_id],
    };
  }

  return {
    decision: 'ALLOW',
    allowed: true,
    httpStatus: 200,
    rule_id: 'ALLOW_VERIFIED',
    plain_english_reason: 'All safety rules passed.',
    violationBitmask: 0,
    triggeredRuleIds: [],
  };
}
