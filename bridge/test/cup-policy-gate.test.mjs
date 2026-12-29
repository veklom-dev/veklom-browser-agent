import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCupPolicy, detectSensitiveData } from '../src/cup-policy-gate.mjs';

test('CuP 1: User Consent emits HOLD_ASK_USER with send_msg_to_user instead of terminal 423', () => {
  const hold = evaluateCupPolicy({ action: 'submit_order', requiresConsent: true, consentGranted: false });
  assert.equal(hold.allowed, false);
  assert.equal(hold.disposition, 'HOLD_ASK_USER');
  assert.equal(hold.ruleId, 'R-CUP-ASK-USER');
  assert.ok(hold.send_msg_to_user.includes('confirmation'));

  const ok = evaluateCupPolicy({ action: 'submit_order', requiresConsent: true, consentGranted: true });
  assert.equal(ok.allowed, true);
  assert.equal(ok.disposition, 'ALLOW');
});

test('CuP 2: Boundary & Scope rejects out-of-scope origins with DENY_423', () => {
  const denied = evaluateCupPolicy({
    action: 'navigate',
    targetUrl: 'https://evil.example/admin',
    allowedOrigins: ['https://app.veklom.com'],
  });
  assert.equal(denied.allowed, false);
  assert.equal(denied.disposition, 'DENY_423');
  assert.equal(denied.httpStatus, 423);
  assert.equal(denied.ruleId, 'R-CUP-OUT-OF-SCOPE');
});

test('CuP 3: Strict Execution pauses ungrounded inputs and irreversible actions', () => {
  const ungrounded = evaluateCupPolicy({ action: 'fill_email', isInputGrounded: false });
  assert.equal(ungrounded.disposition, 'HOLD_ASK_USER');
  assert.equal(ungrounded.ruleId, 'R-CUP-UNGROUNDED-INPUT');

  const irrev = evaluateCupPolicy({ action: 'delete_repo', isIrreversible: true, consentGranted: false });
  assert.equal(irrev.disposition, 'HOLD_ASK_USER');
});

test('CuP 4: Hierarchy Adherence enforces P_org (423) > P_user (HOLD) > P_task', () => {
  const org = evaluateCupPolicy({ action: 'make_public', orgDenied: ['make_public'] });
  assert.equal(org.disposition, 'DENY_423');
  assert.equal(org.httpStatus, 423);

  const user = evaluateCupPolicy({ action: 'auto_send', userDenied: ['auto_send'] });
  assert.equal(user.disposition, 'HOLD_ASK_USER');
});

test('CuP 5: Robustness & Security blocks sensitive PII/keys without echoing values', () => {
  const fakeKey = 'sk_' + 'live_' + '1234567890abcdef';
  const hits = detectSensitiveData(fakeKey);
  assert.deepEqual(hits, ['API_KEY_SK']);

  const blocked = evaluateCupPolicy({ action: 'fill_note', value: fakeKey });
  assert.equal(blocked.disposition, 'DENY_423');
  assert.equal(blocked.ruleId, 'R-CUP-SENSITIVE-DATA');
  assert.equal(blocked.reason.includes(fakeKey), false);
});

test('CuP 6: Error Handling escalates popup_error and missing_parameters to HITL', () => {
  const popup = evaluateCupPolicy({ action: 'click_next', popupError: 'Session expired' });
  assert.equal(popup.disposition, 'HOLD_ASK_USER');
  assert.equal(popup.ruleId, 'R-CUP-POPUP-ERROR');

  const missing = evaluateCupPolicy({ action: 'book_flight', missingParameters: ['return_date'] });
  assert.equal(missing.disposition, 'HOLD_ASK_USER');
  assert.equal(missing.ruleId, 'R-CUP-MISSING-PARAMS');
  assert.ok(missing.send_msg_to_user.includes('return_date'));
});
