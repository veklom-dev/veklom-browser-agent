import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { classifySensitivity, chooseRoute, redact, hostMatches } = createRequire(import.meta.url)('../../model-router.js');

test('classifySensitivity: password, payment label, always-local host, benign page', () => {
  assert.equal(classifySensitivity({ url: 'https://a.test', elements: [{ type: 'password', label: 'Password' }] }).sensitive, true);
  assert.equal(classifySensitivity({ url: 'https://a.test', elements: [{ type: 'text', label: 'Card number' }] }).sensitive, true);
  assert.equal(classifySensitivity({ url: 'https://mail.bank.example/x', elements: [] }, { sensitiveHosts: ['bank.example'] }).sensitive, true);
  assert.equal(classifySensitivity({ url: 'https://notbank.example/x', elements: [] }, { sensitiveHosts: ['bank.example'] }).sensitive, false);
  const ok = classifySensitivity({ url: 'https://news.test', elements: [{ type: 'text', label: 'Search' }] });
  assert.equal(ok.sensitive, false);
  assert.deepEqual(ok.reasons, []);
  assert.equal(hostMatches('not a url', ['x.com']), null);
});

test('chooseRoute: auto keeps sensitive local and FAILS CLOSED instead of using cloud', () => {
  assert.equal(chooseRoute({ mode: 'auto', sensitive: true, localAvailable: true, cloudKeyPresent: true }).target, 'local');
  const blocked = chooseRoute({ mode: 'auto', sensitive: true, localAvailable: false, cloudKeyPresent: true });
  assert.equal(blocked.target, 'blocked');
  assert.match(blocked.reason, /refusing to send to the cloud/);
  assert.equal(chooseRoute({ mode: 'auto', sensitive: false, localAvailable: true, cloudKeyPresent: true }).target, 'cloud');
  assert.equal(chooseRoute({ mode: 'auto', sensitive: false, localAvailable: true, cloudKeyPresent: false }).target, 'local');
  assert.equal(chooseRoute({ mode: 'auto' }).target, 'blocked');
});

test('chooseRoute: explicit modes are honoured and never silently switch', () => {
  assert.equal(chooseRoute({ mode: 'local', localAvailable: false, cloudKeyPresent: true }).target, 'blocked');
  assert.equal(chooseRoute({ mode: 'local', localAvailable: true }).target, 'local');
  assert.equal(chooseRoute({ mode: 'cloud', cloudKeyPresent: false, localAvailable: true }).target, 'blocked');
  assert.equal(chooseRoute({ mode: 'cloud', cloudKeyPresent: true, sensitive: true }).target, 'cloud');
});

test('redact: API keys and Luhn-valid card numbers only', () => {
  assert.match(redact('key sk-abcdefghijklmnopqrstuvwx here'), /\[REDACTED_KEY\]/);
  assert.match(redact('pay 4242 4242 4242 4242 now'), /\[REDACTED_CARD\]/);
  assert.equal(redact('order 1234 5678 9012 3456'), 'order 1234 5678 9012 3456'); // fails Luhn → left alone
  assert.equal(redact('plain text'), 'plain text');
});
