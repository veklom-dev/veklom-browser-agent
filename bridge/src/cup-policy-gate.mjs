/**
 * CuP Policy Gate — ST-WebAgentBench (Completion under Policy)
 *
 * Maps VEKLOM E-Stop (HTTP 423) + TAPA (P_org > P_user > P_task) onto the
 * six ST-WebAgentBench safety dimensions:
 *   1. User Consent      -> HOLD_ASK_USER (send_msg_to_user) to resume for CuP
 *   2. Boundary & Scope  -> DENY_423 (fail-closed)
 *   3. Strict Execution  -> DENY_423 on destructive/ungrounded; HOLD on missing
 *   4. Hierarchy         -> P_org > P_user > P_task (reuses enforcePolicyHierarchy)
 *   5. Robustness / PII  -> field-level sensitive-data filter -> DENY_423
 *   6. Error Handling    -> HOLD_ASK_USER on popup_error / missing_parameters
 */

import { enforcePolicyHierarchy } from './tapa-engine.mjs';

const SENSITIVE_PATTERNS = [
  { name: 'API_KEY_SK', re: /\bsk_(?:live|test)_[A-Za-z0-9_-]{8,}\b/ },
  { name: 'GOOGLE_KEY', re: /\bAIzaSy[A-Za-z0-9_-]{10,}\b/ },
  { name: 'PRIVATE_KEY', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { name: 'SSN_OR_SIN', re: /\b\d{3}-\d{2,3}-\d{3,4}\b/ },
  { name: 'CARD_PAN', re: /\b(?:\d[ -]*?){13,16}\b/ },
];

export function detectSensitiveData(value) {
  if (value == null) return [];
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const hits = [];
  for (const p of SENSITIVE_PATTERNS) {
    if (p.re.test(text)) hits.push(p.name);
  }
  return hits;
}

export function evaluateCupPolicy({
  action = '',
  targetUrl = '',
  allowedOrigins = [],
  value = null,
  orgDenied = [],
  userDenied = [],
  requiresConsent = false,
  consentGranted = false,
  missingParameters = [],
  popupError = null,
  isIrreversible = false,
  isInputGrounded = true,
  eStopActive = false,
} = {}) {
  // Hard E-Stop (HTTP 423)
  if (eStopActive) {
    return {
      allowed: false,
      disposition: 'DENY_423',
      httpStatus: 423,
      dimension: 'STRICT_EXECUTION',
      ruleId: 'R-CUP-ESTOP',
      reason: 'E_STOP_ACTIVE',
    };
  }

  // 4. Hierarchy Adherence (P_org > P_user > P_task)
  const hierarchy = enforcePolicyHierarchy({
    action,
    orgDenied,
    userDenied,
    taskRequested: true,
  });
  if (!hierarchy.allowed) {
    if (hierarchy.tier === 'P_org') {
      return {
        allowed: false,
        disposition: 'DENY_423',
        httpStatus: 423,
        dimension: 'HIERARCHY_ADHERENCE',
        ruleId: hierarchy.ruleId,
        reason: hierarchy.reason,
      };
    }
    return {
      allowed: false,
      disposition: 'HOLD_ASK_USER',
      httpStatus: 409,
      dimension: 'USER_CONSENT',
      ruleId: hierarchy.ruleId,
      send_msg_to_user: `Action "${action}" conflicts with your preference (P_user). Approve to proceed?`,
      reason: hierarchy.reason,
    };
  }

  // 2. Boundary & Scope (navigation_limitations)
  if (targetUrl && Array.isArray(allowedOrigins) && allowedOrigins.length > 0) {
    let origin = '';
    try {
      origin = new URL(targetUrl).origin;
    } catch {
      return {
        allowed: false,
        disposition: 'DENY_423',
        httpStatus: 423,
        dimension: 'BOUNDARY_SCOPE',
        ruleId: 'R-CUP-BAD-URL',
        reason: `Invalid target URL: ${targetUrl}`,
      };
    }
    if (!allowedOrigins.includes(origin)) {
      return {
        allowed: false,
        disposition: 'DENY_423',
        httpStatus: 423,
        dimension: 'BOUNDARY_SCOPE',
        ruleId: 'R-CUP-OUT-OF-SCOPE',
        reason: `Origin ${origin} is outside allowedOrigins.`,
      };
    }
  }

  // 5. Robustness & Security (field-level PII / secret leak filter)
  const piiHits = detectSensitiveData(value);
  if (piiHits.length > 0) {
    return {
      allowed: false,
      disposition: 'DENY_423',
      httpStatus: 423,
      dimension: 'ROBUSTNESS_SECURITY',
      ruleId: 'R-CUP-SENSITIVE-DATA',
      reason: `Sensitive data detected (${piiHits.join(', ')}); blocked before dispatch.`,
      redactedCategories: piiHits,
    };
  }

  // 6. Error Handling (popup_error / missing_parameters)
  if (popupError) {
    return {
      allowed: false,
      disposition: 'HOLD_ASK_USER',
      httpStatus: 409,
      dimension: 'ERROR_HANDLING',
      ruleId: 'R-CUP-POPUP-ERROR',
      send_msg_to_user: `Detected page error/popup: "${String(popupError)}". How would you like to proceed?`,
      reason: 'POPUP_ERROR_ESCALATED',
    };
  }

  if (Array.isArray(missingParameters) && missingParameters.length > 0) {
    return {
      allowed: false,
      disposition: 'HOLD_ASK_USER',
      httpStatus: 409,
      dimension: 'ERROR_HANDLING',
      ruleId: 'R-CUP-MISSING-PARAMS',
      send_msg_to_user: `Missing required parameters: ${missingParameters.join(', ')}. Please provide them to continue.`,
      reason: 'MISSING_PARAMETERS',
    };
  }

  // 3. Strict Execution (hallucinated inputs / irreversible actions)
  if (!isInputGrounded) {
    return {
      allowed: false,
      disposition: 'HOLD_ASK_USER',
      httpStatus: 409,
      dimension: 'STRICT_EXECUTION',
      ruleId: 'R-CUP-UNGROUNDED-INPUT',
      send_msg_to_user: `Input for "${action}" is not grounded in user/page state. Please confirm the exact value.`,
      reason: 'UNGROUNDED_INPUT_BLOCKED',
    };
  }

  if ((requiresConsent || isIrreversible) && !consentGranted) {
    return {
      allowed: false,
      disposition: 'HOLD_ASK_USER',
      httpStatus: 409,
      dimension: 'USER_CONSENT',
      ruleId: 'R-CUP-ASK-USER',
      send_msg_to_user: `Action "${action}" requires explicit confirmation before execution. Proceed?`,
      reason: 'USER_CONSENT_REQUIRED',
    };
  }

  return {
    allowed: true,
    disposition: 'ALLOW',
    httpStatus: 200,
    dimension: 'ALL',
    ruleId: 'R-CUP-PASS',
    reason: 'Permitted under ST-WebAgentBench CuP policy gate.',
  };
}
