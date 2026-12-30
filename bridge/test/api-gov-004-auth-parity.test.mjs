import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { makeEnv } from './helpers.mjs';

test('API-GOV-004: every bearerAuth route in openapi.v1.json rejects unauthenticated requests with 401', async () => {
  const env = await makeEnv();
  try {
    const spec = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'docs/openapi.v1.json'), 'utf8'));
    let checked = 0;

    // Public liveness probe must return 200 without auth
    assert.equal((await env.api('GET', '/v1/health', { role: null })).status, 200);

    for (const [p, ops] of Object.entries(spec.paths)) {
      for (const method of ['get', 'post']) {
        const op = ops[method];
        if (!op) continue;
        const needsAuth = Array.isArray(op.security) && op.security.length > 0;
        if (!needsAuth) continue;

        const r = await env.api(method.toUpperCase(), p, {
          role: null,
          body: method === 'post' ? {} : undefined,
        });
        assert.equal(r.status, 401, `${method.toUpperCase()} ${p} expected 401 without bearer token, got ${r.status}`);
        checked++;
      }
    }
    assert.equal(checked, 22);
  } finally {
    await env.cleanup();
  }
});
