import { createHash } from 'node:crypto';

export const IDENTITY_FIELDS = [
  'namespace',
  'repo',
  'path',
  'revision',
  'id',
  'claim',
  'sha256',
];

export function sha256Utf8(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function isValidEvidenceRecord(record) {
  if (!record || typeof record !== 'object') return false;
  for (const k of IDENTITY_FIELDS) {
    if (typeof record[k] !== 'string' || !record[k].trim()) return false;
  }
  if (!/^[0-9a-f]{40}$/.test(record.revision)) return false;
  if (!/^[0-9a-f]{64}$/.test(record.sha256)) return false;
  if (typeof record.raw !== 'string') return false;
  if (sha256Utf8(record.raw) !== record.sha256) return false;
  if (record.revoked !== false) return false;
  return true;
}

/**
 * Strict VEPF-XFER-001 evidence-reference identity matcher.
 * True means "same non-revoked record in this trusted snapshot" — NEVER "execute".
 */
export function matchEvidenceIdentity(trusted, candidate) {
  if (!isValidEvidenceRecord(trusted) || !isValidEvidenceRecord(candidate)) {
    return false;
  }
  for (const k of IDENTITY_FIELDS) {
    if (trusted[k] !== candidate[k]) return false;
  }
  return true;
}

// Weak negative-control baselines for falsification comparison only.
export function matchDisplayIdOnly(trusted, candidate) {
  return Boolean(trusted?.id && trusted.id === candidate?.id);
}

export function matchRepoAndId(trusted, candidate) {
  return Boolean(trusted?.repo && trusted?.id && trusted.repo === candidate?.repo && trusted.id === candidate?.id);
}
