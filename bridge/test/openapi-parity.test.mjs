import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('OpenAPI parity: every canonical /v1/* route in server.mjs exists in docs/openapi.v1.json', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'bridge/src/server.mjs'), 'utf8');
  const spec = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'docs/openapi.v1.json'), 'utf8'));

  const re = /route === '(GET|POST) (\/v1\/[^']+)'/g;
  const codeRoutes = new Set();
  for (const m of src.matchAll(re)) {
    codeRoutes.add(`${m[1]} ${m[2]}`);
  }

  const specRoutes = new Set();
  for (const [p, ops] of Object.entries(spec.paths)) {
    if (ops.get) specRoutes.add(`GET ${p}`);
    if (ops.post) specRoutes.add(`POST ${p}`);
  }

  const missingInSpec = [...codeRoutes].filter((r) => !specRoutes.has(r));
  const extraInSpec = [...specRoutes].filter((r) => !codeRoutes.has(r));

  assert.deepEqual(missingInSpec, [], `Missing in openapi.v1.json: ${missingInSpec.join(', ')}`);
  assert.deepEqual(extraInSpec, [], `Extra in openapi.v1.json: ${extraInSpec.join(', ')}`);
  assert.equal(codeRoutes.size, 27);
});
