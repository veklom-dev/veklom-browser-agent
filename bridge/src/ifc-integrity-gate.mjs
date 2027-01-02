// Lightweight Fail-Closed IFC Integrity Label Gate (P-T)
// Complements Microsoft FIDES (arXiv:2505.23643v2) planner taint-tracking at the
// VEKLOM execution-authority boundary.
// Lattice: T (trusted) ⊑ U (untrusted). Unknown/missing labels fail closed to U.

export const INTEGRITY_TRUSTED = 'T';
export const INTEGRITY_UNTRUSTED = 'U';

export function normalizeIntegrityLabel(label) {
  return label === INTEGRITY_TRUSTED ? INTEGRITY_TRUSTED : INTEGRITY_UNTRUSTED;
}

export function joinIntegrity(...labels) {
  for (const label of labels) {
    if (normalizeIntegrityLabel(label) === INTEGRITY_UNTRUSTED) {
      return INTEGRITY_UNTRUSTED;
    }
  }
  return INTEGRITY_TRUSTED;
}

export function checkTrustedAction({
  tool,
  contextLabel,
  argLabels = {},
  trustedArgs = [],
  consequential = true,
  allowBoundedEndorsement = false,
  boundedOutputType = null,
}) {
  if (!tool || typeof tool !== 'string') {
    return { ok: false, decision: 'DENY', reason: 'DENY_MISSING_TOOL', effectiveLabel: INTEGRITY_UNTRUSTED };
  }

  const ctx = normalizeIntegrityLabel(contextLabel);

  if (consequential && ctx !== INTEGRITY_TRUSTED) {
    const isBounded =
      allowBoundedEndorsement &&
      (boundedOutputType === 'bool' || boundedOutputType === 'enum');
    if (!isBounded) {
      return {
        ok: false,
        decision: 'DENY',
        reason: 'DENY_UNTRUSTED_CONTEXT',
        tool,
        effectiveLabel: ctx,
      };
    }
  }

  for (const argName of trustedArgs) {
    const label = normalizeIntegrityLabel(argLabels[argName]);
    if (label !== INTEGRITY_TRUSTED) {
      return {
        ok: false,
        decision: 'DENY',
        reason: 'DENY_UNTRUSTED_ARGUMENT',
        tool,
        argument: argName,
        effectiveLabel: label,
      };
    }
  }

  return {
    ok: true,
    decision: 'ALLOW',
    reason: null,
    tool,
    effectiveLabel: ctx,
  };
}
