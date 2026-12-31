import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IDENTITY_FIELDS,
  sha256Utf8,
  matchEvidenceIdentity,
  matchDisplayIdOnly,
  matchRepoAndId,
} from '../src/evidence-identity-gate.mjs';

function makeRecord(overrides = {}) {
  const raw = overrides.raw ?? '{"proof":"ok"}';
  return {
    namespace: 'veklom-dev',
    repo: 'veklom-browser-agent',
    path: 'docs/evidence/sample.json',
    revision: 'e21d7b87e882935e6eee0fca23fb4094ba7751d4',
    id: 'VKLM-EVD-001',
    claim: 'VKLM-CAP-001',
    raw,
    sha256: overrides.sha256 ?? sha256Utf8(raw),
    revoked: overrides.revoked ?? false,
    ...overrides,
  };
}

test('VEPF-XFER-001: SHA-256 matches standard NIST empty-string and abc vectors', () => {
  assert.equal(sha256Utf8(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Utf8('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('VEPF-XFER-001: accepts exact non-revoked replay and rejects all 12 controlled mutations', () => {
  const trusted = makeRecord();
  assert.equal(matchEvidenceIdentity(trusted, makeRecord()), true);

  const mutatedCases = [
    ['namespace', trusted, { ...trusted, namespace: 'other-org' }],
    ['repo', trusted, { ...trusted, repo: 'other-repo' }],
    ['path', trusted, { ...trusted, path: 'docs/other.json' }],
    ['revision', trusted, { ...trusted, revision: 'a'.repeat(40) }],
    ['claim', trusted, { ...trusted, claim: 'VKLM-CAP-999' }],
    ['sha256', trusted, { ...trusted, sha256: 'b'.repeat(64) }],
    ['payload_same_digest', trusted, { ...trusted, raw: '{"proof":"tampered"}' }],
    ['payload_recomputed_digest', trusted, makeRecord({ raw: '{"proof":"tampered"}' })],
    ['missing_path', trusted, { ...trusted, path: '' }],
    ['malformed_short_revision', trusted, { ...trusted, revision: 'e21d7b8' }],
    ['both_missing_namespace', { ...trusted, namespace: '' }, { ...trusted, namespace: '' }],
    ['trusted_revoked', { ...trusted, revoked: true }, makeRecord()],
  ];

  for (const [label, a, b] of mutatedCases) {
    assert.equal(matchEvidenceIdentity(a, b), false, `Expected false for ${label}`);
  }
});

test('VEPF-XFER-001: cross-repo and same-repo alias collisions fool weak baselines but not full identity', () => {
  const a = makeRecord({ repo: 'repo-a', id: 'VKLM-EVD-001', path: 'a.json' });
  const b = makeRecord({ repo: 'repo-b', id: 'VKLM-EVD-001', path: 'a.json' });
  const c = makeRecord({ repo: 'repo-a', id: 'VKLM-EVD-001', path: 'b.json' });

  // Weak baselines falsely match aliases
  assert.equal(matchDisplayIdOnly(a, b), true);
  assert.equal(matchDisplayIdOnly(a, c), true);
  assert.equal(matchRepoAndId(a, c), true);

  // Full identity rejects both
  assert.equal(matchEvidenceIdentity(a, b), false);
  assert.equal(matchEvidenceIdentity(a, c), false);
  assert.equal(IDENTITY_FIELDS.length, 7);
});
