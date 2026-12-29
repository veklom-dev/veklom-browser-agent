import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { GoogleOAuthVault } from '../src/google-oauth.mjs';
import { makeEnv } from './helpers.mjs';

test('GoogleOAuthVault: AES-256-GCM encryption at rest (zero plaintext) + PKCE S256 auth URL + state CSRF check', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vb-goauth-'));
  try {
    const key = randomBytes(32);
    const vault = new GoogleOAuthVault(dir, key);
    assert.equal(vault.hasTokens(), false);
    vault.saveTokens({ access_token: 'ya29.super-secret-token', refresh_token: '1//secret-refresh', expires_at: Date.now() + 3600000 });
    assert.equal(vault.hasTokens(), true);
    const raw = await fs.readFile(path.join(dir, 'google-tokens.enc'), 'utf8');
    assert.ok(!raw.includes('ya29.super-secret-token'), 'plaintext access token leaked to disk');
    assert.ok(!raw.includes('1//secret-refresh'), 'plaintext refresh token leaked to disk');
    const loaded = vault.loadTokens();
    assert.equal(loaded.access_token, 'ya29.super-secret-token');

    const { state, url } = vault.buildAuthUrl({ clientId: 'test-client.apps.googleusercontent.com', redirectUri: 'http://127.0.0.1:47821/v1/google/callback' });
    assert.match(url, /code_challenge_method=S256/);
    assert.match(url, /youtube\.upload/);
    assert.match(url, /webmasters\.readonly/);
    assert.ok(state.length === 32);
    await assert.rejects(vault.exchangeCode({ clientId: 'x', code: 'abc', state: 'wrong-state' }), /Invalid or expired OAuth state/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('vbridge Google Connected App endpoints & tools: fail-closed when disconnected, operator-only auth-url, strict schemas', async () => {
  const env = await makeEnv({ googleClientId: 'demo-client-id.apps.googleusercontent.com' });
  try {
    // Agent cannot start OAuth flow (operator-only)
    assert.equal((await env.api('POST', '/v1/google/auth-url', { role: 'agent' })).status, 403);
    const auth = await env.api('POST', '/v1/google/auth-url', { role: 'operator' });
    assert.equal(auth.status, 200);
    assert.match(auth.json.authUrl, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);

    // Invalid OAuth callback state is rejected (CSRF protection)
    const badCb = await env.api('GET', '/v1/google/callback?code=123&state=badstate', { role: null });
    assert.equal(badCb.status, 403);

    // All 3 Google tools fail closed with policy_denied when not connected
    assert.equal((await env.call('youtube_analytics', {})).json.error.code, 'policy_denied');
    assert.equal((await env.call('gsc_insights', { siteUrl: 'https://veklom.com/' })).json.error.code, 'policy_denied');
    assert.equal((await env.call('youtube_upload', { assetId: 'k3d-launch', title: 'Kinetic3D Launch' })).json.error.code, 'policy_denied');

    // Strict schema check on youtube_upload
    assert.equal((await env.call('youtube_upload', { assetId: 'k3d-launch', title: 'X', extra: 1 })).status, 400);
  } finally { await env.cleanup(); }
});
