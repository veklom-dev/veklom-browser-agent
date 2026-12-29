import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreLead, CALENDAR_31_DAYS } from '../src/playbook.mjs';
import { makeEnv } from './helpers.mjs';

test('31-day calendar has all 31 sequential days with proof assets', () => {
  assert.equal(CALENDAR_31_DAYS.length, 31);
  for (let i = 0; i < 31; i++) {
    assert.equal(CALENDAR_31_DAYS[i].day, i + 1);
    assert.ok(CALENDAR_31_DAYS[i].proofAsset.length > 0);
  }
});

test('100-point rubric: Tier A (80+), Tier B (60-79), Skip (<60), and Hard Disqualifiers (=0)', () => {
  const tierA = scoreLead({
    text: 'Anyone else hitting Isaac Sim GPU memory bloat and ROS 2 tf2 velocity limit bugs on sim-to-real? Looking for a local benchmark.',
    platform: 'reddit',
    community: 'r/robotics',
    authorBio: 'Robotics engineer & founder',
    ageHours: 6,
    accountAgeDays: 400,
    hasVerifiableWork: true,
    activeHumanReplies: true,
  });
  assert.equal(tierA.tier, 'TIER_A');
  assert.ok(tierA.score >= 80 && tierA.score <= 100);
  assert.equal(tierA.allowed, true);

  const skip = scoreLead({
    text: 'Nice weather today!',
    platform: 'x',
    ageHours: 120,
    accountAgeDays: 200,
    hasVerifiableWork: false,
    activeHumanReplies: false,
  });
  assert.equal(skip.tier, 'SKIP');
  assert.ok(skip.score < 60);
  assert.equal(skip.allowed, false);

  // Hard disqualifiers must ALL score 0
  assert.equal(scoreLead({ text: 'Free crypto giveaway airdrop! #ai #bot' }).score, 0);
  assert.equal(scoreLead({ text: 'DM for promo and collab on robotics!' }).score, 0);
  assert.equal(scoreLead({ text: 'Check this out #a #b #c #d' }).score, 0);
  assert.equal(scoreLead({ text: 'ROS 2 sim-to-real', url: 'https://bit.ly/abc123' }).score, 0);
  assert.equal(scoreLead({ text: 'ROS 2 sim-to-real', ageHours: 20 * 24 }).score, 0);
  assert.equal(scoreLead({ text: 'ROS 2 sim-to-real', accountAgeDays: 5, hasVerifiableWork: false }).score, 0);
});

test('registered assets: 7 videos with hashes, 4 canonical links, platform filter, missing-file detection', async () => {
  const env = await makeEnv();
  try {
    const all = await env.call('playbook_assets', {});
    assert.equal(all.status, 200);
    const r = all.json.result;
    assert.equal(r.assets.length, 7);
    assert.equal(r.links.length, 4);
    assert.equal(r.contentVerifiedByHuman, false);
    assert.ok(r.assets.every((a) => /^[0-9a-f]{64}$/.test(a.sha256) && a.sizeBytes > 0));
    // Every asset is either found with matching size, or honestly reported as not readable from this process
    assert.ok(r.assets.every((a) => ['ok', 'MISSING'].includes(a.status) || a.status.startsWith('UNREADABLE')));
    const li = await env.call('playbook_assets', { platform: 'tiktok' });
    assert.ok(li.json.result.assets.length >= 2 && li.json.result.assets.every((a) => a.suggestedPlatforms.includes('tiktok')));
    assert.equal((await env.call('playbook_assets', { platform: 'myspace' })).status, 400);
  } finally { await env.cleanup(); }
});

test('vbridge playbook_day, playbook_score, playbook_queue & heartbeat end-to-end', async () => {
  const env = await makeEnv();
  try {
    const day1 = await env.call('playbook_day', { day: 1 });
    assert.equal(day1.status, 200);
    assert.equal(day1.json.result.day.title, 'Launch Premiere');
    assert.equal(day1.json.result.platformRules.x.linkPlacement, 'reply_1');

    // Disqualified lead is hard-blocked from queueing
    const bad = await env.call('playbook_queue', {
      platform: 'x',
      draft: 'Hello world',
      lead: { text: 'DM for promo on ROS 2!' },
    });
    assert.equal(bad.status, 403);
    assert.equal(bad.json.error.code, 'policy_denied');

    // X rule: kinetic3d.veklom.com in Post #1 is blocked
    const goodLead = {
      text: 'Hitting Isaac Sim GPU bloat and ROS 2 velocity limit issues in sim-to-real testing. Looking for a local alternative.',
      platform: 'x',
      community: '#PhysicalAI',
      authorBio: 'Robotics founder',
      ageHours: 4,
      accountAgeDays: 500,
      hasVerifiableWork: true,
      activeHumanReplies: true,
    };
    const badLink = await env.call('playbook_queue', {
      platform: 'x',
      draft: 'Check https://kinetic3d.veklom.com for deterministic physics #PhysicalAI',
      lead: goodLead,
    });
    assert.equal(badLink.status, 403);
    assert.match(badLink.json.error.message, /Reply #1/);

    // Valid Tier-A X draft queues cleanly and updates heartbeat
    const ok = await env.call('playbook_queue', {
      platform: 'x',
      draft: 'AI writes robot code in 3s and wrecks hardware in 0.2s. 60 Hz deterministic physics + 14-rollout Kriging safety envelopes. #PhysicalAI',
      targetUrl: 'https://x.com/builder/status/123',
      day: 1,
      lead: goodLead,
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.result.tier, 'TIER_A');
    assert.equal(ok.json.result.status, 'pending_approval');

    const hb = await env.api('GET', '/v1/playbook/heartbeat');
    assert.equal(hb.status, 200);
    assert.equal(hb.json.pendingQueueCount, 1);
    assert.equal(hb.json.heartbeat.queued, 1);
    assert.ok(hb.json.heartbeat.disqualified >= 1);
  } finally { await env.cleanup(); }
});
