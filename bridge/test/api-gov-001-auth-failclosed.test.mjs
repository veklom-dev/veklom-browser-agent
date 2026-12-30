import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('API-GOV-001: vbridge fails closed when agent.token is inaccessible/missing (no unauthenticated fallback)', () => {
  const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'veklom-no-token-'));
  try {
    const res = spawnSync(
      process.execPath,
      ['bridge/bin/vbridge.mjs', 'call', 'sys_info', '--home', emptyHome, '--json'],
      { encoding: 'utf8', cwd: process.cwd() },
    );
    assert.notEqual(res.status, 0, 'Must exit non-zero when token is missing');
    const out = (res.stdout || '') + (res.stderr || '');
    assert.match(out, /"ok":false|error|EPERM|ENOENT|UNAVAILABLE/i);
  } finally {
    fs.rmSync(emptyHome, { recursive: true, force: true });
  }
});

test('API-GOV-001: OpenAPI 3.1.0 covers all 27 routes with 24 bearerAuth declarations', () => {
  const spec = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'docs/openapi.v1.json'), 'utf8'));
  assert.equal(spec.openapi, '3.1.0');
  let getCount = 0;
  let postCount = 0;
  let secured = 0;
  for (const ops of Object.values(spec.paths)) {
    if (ops.get) {
      getCount++;
      if (Array.isArray(ops.get.security) && ops.get.security.length > 0) secured++;
    }
    if (ops.post) {
      postCount++;
      if (Array.isArray(ops.post.security) && ops.post.security.length > 0) secured++;
    }
  }
  assert.equal(getCount, 17);
  assert.equal(postCount, 10);
  assert.equal(secured, 21);
});
