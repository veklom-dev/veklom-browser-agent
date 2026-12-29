// Google OAuth 2.0 (PKCE S256) + AES-256-GCM Encrypted Token Vault + YouTube & Search Console Clients
// Zero external dependencies. Tokens are encrypted at rest with the bridge's local 32-byte key.
import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { E, randomHex } from './util.mjs';

export const DEFAULT_GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/webmasters.readonly',
];

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export class GoogleOAuthVault {
  constructor(homeDir, keyBuf) {
    this.file = path.join(homeDir, 'google-tokens.enc');
    this.key = keyBuf;
    this.pendingStates = new Map(); // state -> { codeVerifier, redirectUri, expiresAt }
  }

  hasTokens() {
    return fs.existsSync(this.file);
  }

  saveTokens(tokens) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ct = Buffer.concat([cipher.update(JSON.stringify(tokens), 'utf8'), cipher.final()]).toString('base64');
    const tag = cipher.getAuthTag().toString('base64');
    fs.writeFileSync(this.file, JSON.stringify({ v: 1, iv: iv.toString('base64'), tag, ct }), { mode: 0o600 });
  }

  loadTokens() {
    if (!fs.existsSync(this.file)) return null;
    const rec = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(rec.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(rec.tag, 'base64'));
    const pt = Buffer.concat([decipher.update(Buffer.from(rec.ct, 'base64')), decipher.final()]);
    return JSON.parse(pt.toString('utf8'));
  }

  buildAuthUrl({ clientId, redirectUri, scopes = DEFAULT_GOOGLE_SCOPES }) {
    if (!clientId) throw E.policy('googleClientId is not configured in config.json (or GOOGLE_CLIENT_ID env var).');
    const state = randomHex(16);
    const codeVerifier = b64url(randomBytes(32));
    const codeChallenge = b64url(createHash('sha256').update(codeVerifier).digest());
    this.pendingStates.set(state, { codeVerifier, redirectUri, expiresAt: Date.now() + 600000 });
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: scopes.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    return { state, url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` };
  }

  async exchangeCode({ clientId, clientSecret, code, state }) {
    const pending = this.pendingStates.get(state);
    this.pendingStates.delete(state);
    if (!pending || Date.now() > pending.expiresAt) throw E.forbidden('Invalid or expired OAuth state nonce.');
    const body = new URLSearchParams({
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
      code,
      code_verifier: pending.codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: pending.redirectUri,
    });
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw E.internal(`Google token exchange failed: ${data.error_description || data.error || res.status}`);
    const saved = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || this.loadTokens()?.refresh_token || null,
      scope: data.scope || '',
      expires_at: Date.now() + (Number(data.expires_in) || 3500) * 1000,
    };
    this.saveTokens(saved);
    return { connected: true, scope: saved.scope };
  }

  async getValidAccessToken({ clientId, clientSecret }) {
    const t = this.loadTokens();
    if (!t || !t.access_token) throw E.policy('Google account is not connected yet. Run: vbridge connect google');
    if (Date.now() < (t.expires_at || 0) - 60000) return t.access_token;
    if (!t.refresh_token) throw E.policy('Google access token expired and no refresh token is stored. Run: vbridge connect google');
    const body = new URLSearchParams({
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
      refresh_token: t.refresh_token,
      grant_type: 'refresh_token',
    });
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw E.internal(`Google token refresh failed: ${data.error_description || data.error || res.status}`);
    t.access_token = data.access_token;
    t.expires_at = Date.now() + (Number(data.expires_in) || 3500) * 1000;
    this.saveTokens(t);
    return t.access_token;
  }
}

export async function youtubeChannelStats(accessToken) {
  const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true', {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw E.internal(`YouTube API error (HTTP ${res.status}): ${data?.error?.message || 'unknown'}`);
  return {
    channels: (data.items || []).map((c) => ({
      id: c.id,
      title: c.snippet?.title,
      subscribers: Number(c.statistics?.subscriberCount || 0),
      views: Number(c.statistics?.viewCount || 0),
      videos: Number(c.statistics?.videoCount || 0),
    })),
  };
}

export async function youtubeResumableUpload({ accessToken, filePath, title, description = '', tags = [], privacyStatus = 'unlisted' }) {
  const st = fs.statSync(filePath);
  const initRes = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(st.size),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify({
      snippet: { title, description, tags, categoryId: '28' },
      status: { privacyStatus, selfDeclaredMadeForKids: false },
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!initRes.ok) {
    const err = await initRes.text().catch(() => '');
    throw E.internal(`YouTube upload init failed (HTTP ${initRes.status}): ${err.slice(0, 200)}`);
  }
  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) throw E.internal('YouTube did not return a resumable upload Location header.');
  const buf = fs.readFileSync(filePath);
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(buf.length) },
    body: buf,
    signal: AbortSignal.timeout(300000),
  });
  const data = await putRes.json().catch(() => ({}));
  if (!putRes.ok) throw E.internal(`YouTube upload transfer failed (HTTP ${putRes.status}): ${data?.error?.message || 'unknown'}`);
  return { videoId: data.id, url: `https://youtu.be/${data.id}`, title: data.snippet?.title, privacyStatus: data.status?.privacyStatus };
}

export async function gscQuery({ accessToken, siteUrl, days = 28, rowLimit = 25 }) {
  const end = new Date();
  const start = new Date(Date.now() - days * 86400000);
  const fmt = (d) => d.toISOString().slice(0, 10);
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ startDate: fmt(start), endDate: fmt(end), dimensions: ['query'], rowLimit }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw E.internal(`Google Search Console API error (HTTP ${res.status}): ${data?.error?.message || 'unknown'}`);
  return {
    siteUrl,
    range: { start: fmt(start), end: fmt(end) },
    rows: (data.rows || []).map((r) => ({ query: r.keys?.[0], clicks: r.clicks, impressions: r.impressions, ctr: Number((r.ctr * 100).toFixed(2)), position: Number(r.position.toFixed(1)) })),
  };
}
