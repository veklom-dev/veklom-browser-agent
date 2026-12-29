// VEKLOM Kinetic3D — 31-Day Browser Agent Playbook Engine
// Deterministic 100-point lead scorer, hard disqualifiers, 31-day proof calendar,
// approval-gated draft queue, and real-time heartbeat telemetry.
import fs from 'node:fs';
import path from 'node:path';
import { nowIso, randomHex } from './util.mjs';

const DISQUALIFIER_PATTERNS = [
  { id: 'crypto_spam', re: /\b(airdrop|crypto\s*giveaway|whitelist\s*spot|mint\s*now|engagement\s*pod|follow\s*for\s*follow)\b/i },
  { id: 'dm_promo', re: /\b(dm\s*(me\s*)?for\s*(collab|promo|promotion|shoutout)|promo\s*dm)\b/i },
  { id: 'wallet_scam', re: /\b(verify\s*your\s*wallet|connect\s*wallet\s*to\s*verify)\b/i },
  { id: 'suspicious_link', re: /\b(https?:\/\/)?(bit\.ly|tinyurl\.com|[^\s]+\.xyz)\b/i },
];

const PAIN_KEYWORDS = [
  /sim[-\s]?to[-\s]?real/i,
  /\b(gazebo|isaac\s*sim|mujoco|lerobot|urdf|ros\s*2|ros2|tf2)\b/i,
  /\b(velocity\s*limit|quaternion|waypoint|kriging|variogram)\b/i,
  /\b(gpu\s*(memory|bloat|oom|vram)|robotics\s*ci|physical\s*ai)\b/i,
  /\b(ai[-\s]?generated\s*(code|control)|hardware\s*(crash|break|damage))\b/i,
];

const TRUSTED_HUBS = [
  /ros\s*discourse|discourse\.ros\.org/i,
  /r\/(robotics|ros|localllama|slab)/i,
  /huggingface|lerobot/i,
  /github\.com|hacker\s*news|news\.ycombinator\.com/i,
  /#physicalai|daily\.dev/i,
];

/**
 * Deterministic 100-point lead scoring rubric + hard disqualifiers.
 * Input: { text, url, platform, ageHours, accountAgeDays, hasVerifiableWork, activeHumanReplies, community, hashtagsCount }
 */
export function scoreLead(lead = {}) {
  const text = String(lead.text || '');
  const url = String(lead.url || '');
  const combined = `${text} ${url}`;
  const disqualifiers = [];

  for (const d of DISQUALIFIER_PATTERNS) {
    if (d.re.test(combined)) disqualifiers.push(d.id);
  }
  const hashtags = lead.hashtagsCount ?? (text.match(/#[A-Za-z0-9_]+/g) || []).length;
  if (hashtags > 3) disqualifiers.push(`too_many_hashtags(${hashtags})`);
  if (typeof lead.accountAgeDays === 'number' && lead.accountAgeDays < 30 && !lead.hasVerifiableWork) {
    disqualifiers.push('fresh_account_no_work');
  }
  if (typeof lead.ageHours === 'number' && lead.ageHours > 14 * 24) {
    disqualifiers.push('dead_thread_over_14d');
  }

  if (disqualifiers.length > 0) {
    return {
      score: 0,
      tier: 'DISQUALIFIED',
      allowed: false,
      disqualifiers,
      breakdown: { recency: 0, painMatch: 0, authority: 0, trust: 0, fit: 0 },
    };
  }

  // 1. Recency & Pulse (max 25)
  let recency = 0;
  const ageH = typeof lead.ageHours === 'number' ? lead.ageHours : 72;
  const isLongCycle = /github|ros\s*discourse/i.test(String(lead.platform || lead.community || ''));
  if (ageH <= 24) recency = 18;
  else if (ageH <= 72) recency = 14;
  else if (isLongCycle && ageH <= 168) recency = 14;
  else if (ageH <= 168) recency = 8;
  else recency = 3;
  if (lead.activeHumanReplies !== false) recency = Math.min(25, recency + 7);

  // 2. Pain-Point Match (max 25)
  const painHits = PAIN_KEYWORDS.filter((re) => re.test(text)).length;
  const painMatch = Math.min(25, painHits * 9);

  // 3. Builder / Buyer Authority (max 20)
  let authority = lead.hasVerifiableWork ? 16 : 6;
  if (/\b(founder|cto|robotics|engineer|lab|maintainer|seed|investor)\b/i.test(String(lead.authorBio || text))) {
    authority = Math.min(20, authority + 4);
  }

  // 4. Community Trust & Signal (max 15)
  const hubText = `${lead.community || ''} ${lead.platform || ''} ${url} ${text}`;
  const trust = TRUSTED_HUBS.some((re) => re.test(hubText)) ? 15 : 6;

  // 5. Conversion / Ecosystem Fit (max 15)
  let fit = 5;
  if (painHits >= 2) fit += 6;
  if (/\b(try|looking for|alternative|benchmark|open\s*source|plugin|sdk|local)\b/i.test(text)) fit += 4;
  fit = Math.min(15, fit);

  const score = recency + painMatch + authority + trust + fit;
  const tier = score >= 80 ? 'TIER_A' : score >= 60 ? 'TIER_B' : 'SKIP';
  return {
    score,
    tier,
    allowed: tier === 'TIER_A' || tier === 'TIER_B',
    disqualifiers: [],
    breakdown: { recency, painMatch, authority, trust, fit },
  };
}

export const LINKEDIN_BASELINE = {
  capturedAt: '2026-12-14',
  followers: 541,
  impressions7d: 239,
  profileViewers90d: 268,
  searchAppearances7d: 24,
  primaryLever: '10-15 substantive Tier-A comments/week on active builder/founder posts + 3 proof posts/week',
};

export const PLATFORM_RULES = {
  x: { cadence: '1 post/day + 5-8 Tier-A replies', replyWindowMinutes: 30, maxChars: 280, maxHashtags: 2, linkPlacement: 'reply_1', note: 'Put kinetic3d.veklom.com in Reply #1, never Post #1.' },
  linkedin: { cadence: '3 posts/week (Tue/Thu/Sun) + 10-15 substantive comments/week', replyWindowMinutes: 30, maxChars: 3000, maxHashtags: 3, linkPlacement: 'first_comment', note: 'Put URL in First Comment; speak to cost/risk; comments are the #1 reach lever.' },
  reddit: { cadence: '2 posts/week (r/SLAB, r/robotics, r/ROS, r/LocalLLaMA) + live reply watch', replyWindowMinutes: 30, maxChars: 10000, maxHashtags: 0, linkPlacement: 'disclosed_with_free_blueprint', note: 'Disclose you built it; include free offline blueprint.' },
  dailydev: { cadence: '3 technical shares/week + comment replies', replyWindowMinutes: 45, maxChars: 2000, maxHashtags: 3, linkPlacement: 'inline_proof', note: 'Lead with concrete benchmarks, architecture diagrams, or open code.' },
  youtube: { cadence: '1-2 proof videos/shorts per week + fast comment replies', replyWindowMinutes: 30, maxChars: 5000, maxHashtags: 3, linkPlacement: 'description_and_pinned_comment', note: 'Use rendered proof clips (kinetic3d-launch.mp4, The_Sovereign_Kill-Switch_FINAL_YT.mp4).' },
  tiktok: { cadence: '2-3 short clips/week (20-45s) + fast comment replies', replyWindowMinutes: 30, maxChars: 2200, maxHashtags: 4, linkPlacement: 'bio_and_pinned_comment', note: 'Visual hook in first 2 seconds; short live demo clips.' },
  github: { cadence: '3 helpful answers/week', replyWindowMinutes: 120, maxChars: 4000, maxHashtags: 0, linkPlacement: 'inline_only_if_relevant', note: 'Zero hard selling; share real math/code.' },
  hn: { cadence: '1 Show HN (Week 2) + live comment replies', replyWindowMinutes: 15, maxChars: 4000, maxHashtags: 0, linkPlacement: 'show_hn', note: '100% honest about limits; answer technical comments live.' },
};

export const CALENDAR_31_DAYS = [
  { day: 1, week: 1, title: 'Launch Premiere', platforms: ['x', 'linkedin'], proofAsset: 'kinetic3d-launch.mp4', hook: "AI writes robot code in 3 seconds and wrecks hardware in 0.2s. That's why we built VEKLOM Kinetic3D — 30 days free." },
  { day: 2, week: 1, title: 'Deterministic Proof', platforms: ['x'], proofAsset: '60Hz 64-bit state hash (0/600 drift) + 600-frame time-travel', hook: '0/600 frame drift at 60 Hz with 64-bit state hashing and 600-frame time-travel scrubbing.' },
  { day: 3, week: 1, title: 'Mobile + Browser Demo', platforms: ['x', 'linkedin'], proofAsset: 'kinetic3d.veklom.com mobile 3D Stage', hook: 'Open straight into a live 3D robotics stage on a phone — zero 10 GB RTX install.' },
  { day: 4, week: 1, title: 'Free Value Drop — ROS 2', platforms: ['reddit', 'github'], proofAsset: 'Kinetic3D_ROS2_Blueprint.html', hook: 'Free 1-click offline ROS 2 Blueprint covering tf2, quaternions, and arm_waypoints_node.py velocity caps.' },
  { day: 5, week: 1, title: 'Local-First Cloud Bill Check', platforms: ['x', 'linkedin'], proofAsset: '30-Day Bill Calculator screenshot', hook: 'Local-first + Ollama (qwen3.5:4b) vs. $500/mo cloud GPU bills.' },
  { day: 6, week: 1, title: 'Lead Scouting Blitz', platforms: ['x', 'github'], proofAsset: '30 scored leads / 5-10 technical replies', hook: 'Scout and score 30 active robotics/AI-agent builders; send genuine technical replies.' },
  { day: 7, week: 1, title: 'Week-1 Insights Review', platforms: ['internal'], proofAsset: 'GET /api/admin/insights', hook: 'Audit product_events to see which feature drove the most clicks and double down in Week 2.' },
  { day: 8, week: 2, title: '3D SGS Friction Heatmap', platforms: ['x', 'reddit'], proofAsset: 'Apply SGS Friction to 3D Arena clip', hook: 'Watch a rover cross slick ice (μ = 0.08) into high-grip regolith (μ = 0.85) live on the 3D floor.' },
  { day: 9, week: 2, title: '2D Kriging Cliff Hunter', platforms: ['x', 'linkedin'], proofAsset: 'runKrigingSafetyEnvelope (14 vs 81 rollouts)', hook: 'Map a friction × restitution safety boundary in 14 rollouts instead of 81 (~82% fewer rollouts).' },
  { day: 10, week: 2, title: 'Show HN Technical Launch', platforms: ['hn'], proofAsset: 'Bohling KGS 6-well benchmark (12.83% SK / 12.93% OK)', hook: 'Show HN: Local-first 60 Hz deterministic physics IDE + Kriging safety envelopes.' },
  { day: 11, week: 2, title: 'Free Value Drop — Geostatistics', platforms: ['reddit', 'github'], proofAsset: 'Kinetic3D_Geostatistics_Blueprint.html', hook: 'Offline Geostatistics & Kriging Blueprint for robotics and data science.' },
  { day: 12, week: 2, title: 'Honesty / Sim-to-Real Post', platforms: ['linkedin'], proofAsset: 'Pre-flight verification breakdown', hook: "No simulator guarantees physical safety — here's what pre-flight verification actually catches before hardware touches metal." },
  { day: 13, week: 2, title: 'Hybrid Security & Air-Gapped Docker', platforms: ['linkedin', 'x'], proofAsset: '3 Ways to Run (Browser / Windows .exe / Air-Gapped Docker :6000)', hook: 'Run in Browser Sandbox, Windows .exe, or Air-Gapped Docker on Port 6000.' },
  { day: 14, week: 2, title: 'Week-2 Insights & Lead Follow-Up', platforms: ['internal'], proofAsset: 'GET /api/admin/insights', hook: 'Follow up with Tier-A leads who clicked the demo or downloaded a blueprint.' },
  { day: 15, week: 3, title: 'MCP + OpenAI / Ollama Agents', platforms: ['x', 'github'], proofAsset: '/.well-known/mcp.json + Poltergeist CI', hook: 'AI agent calling /.well-known/mcp.json to patch physics code and prove it via Poltergeist CI before committing.' },
  { day: 16, week: 3, title: 'Unified Plugin SDK & CLI', platforms: ['x', 'github'], proofAsset: 'npm run plugin -- init -> verify (VERIFIED_SAFE)', hook: 'npm run plugin -- init -> verify generating a cryptographic VERIFIED_SAFE proof hash.' },
  { day: 17, week: 3, title: '80/20 Creator Marketplace', platforms: ['linkedin', 'x'], proofAsset: 'Verified Plugin Marketplace', hook: 'Inviting the first 10 founding plugin creators (URDF rigs, reflex controllers, SGS terrain packs).' },
  { day: 18, week: 3, title: 'URDF / MuJoCo / LeRobot Bridge', platforms: ['reddit', 'github'], proofAsset: 'URDF import + local stress-test clip', hook: 'Import a URDF rig and stress-test it locally for LeRobot & MuJoCo workflows.' },
  { day: 19, week: 3, title: 'Poltergeist CI in Action', platforms: ['x'], proofAsset: 'Simplex rk <= 1.19 mm watchdog + HoldLast', hook: 'Deliberately broken controller caught by Simplex rk <= 1.19 mm watchdog before merge.' },
  { day: 20, week: 3, title: 'Community Spotlight / Q&A', platforms: ['x', 'reddit'], proofAsset: '#card= shareable scene', hook: 'Turn the top Week 1-3 community question into a live #card= shareable scene.' },
  { day: 21, week: 3, title: 'Week-3 Insights Review', platforms: ['internal'], proofAsset: 'plugin_installs + trial workspaces', hook: 'Check plugin installs and active trial workspaces in /api/admin/insights.' },
  { day: 22, week: 4, title: 'Founder Story — Rebar to Silicon', platforms: ['linkedin'], proofAsset: 'Builder narrative', hook: 'Connecting structural engineering built to last 50+ years to local-first verified software infrastructure.' },
  { day: 23, week: 4, title: 'Sim-to-Real Comparison', platforms: ['reddit', 'github'], proofAsset: 'StrataCobot arm_waypoints_node.py comparison', hook: 'Honest side-by-side of arm_waypoints_node.py velocity limits in Kinetic3D vs. ROS 2/Gazebo.' },
  { day: 24, week: 4, title: 'First External Plugin / Early User Proof', platforms: ['x', 'linkedin'], proofAsset: 'Verified external builder scene/plugin', hook: 'Featuring the first outside builder scene, plugin, or benchmark feedback.' },
  { day: 25, week: 4, title: 'Trial Check-In — Day 25', platforms: ['internal'], proofAsset: 'Poltergeist CI + Kriging envelope prompt', hook: 'Prompt active free-trial users to run Poltergeist CI + Kriging before Day 30.' },
  { day: 26, week: 4, title: 'Enterprise CI & Fleet Angle', platforms: ['linkedin'], proofAsset: '50,000 headless CI runs/mo + air-gapped Docker', hook: '50,000 headless CI runs/mo + air-gapped Docker + deterministic audit logs.' },
  { day: 27, week: 4, title: 'Open-Source & Partner Outreach', platforms: ['github', 'linkedin'], proofAsset: 'Partner & maintainer follow-ups', hook: 'Follow up with high-signal GitHub maintainers and OpenAI Partner Network contacts.' },
  { day: 28, week: 4, title: 'Before/After Workflow Clip', platforms: ['x'], proofAsset: '45s blind trial-and-error vs 600-frame rewind + Diff-Ghost', hook: '45-second side-by-side: blind trial-and-error vs. 600-frame rewind + Diff-Ghost.' },
  { day: 29, week: 4, title: 'Transparent Roadmap', platforms: ['x', 'linkedin'], proofAsset: 'Real /api/admin/insights usage data', hook: "What's next based on real /api/admin/insights usage data." },
  { day: 30, week: 4, title: '30-Day Trial Milestone', platforms: ['x', 'linkedin'], proofAsset: '30-day public building summary', hook: '30 days of public building, real metrics, and lessons learned.' },
  { day: 31, week: 4, title: 'Conversion Audit', platforms: ['internal'], proofAsset: 'Day-31 Stripe Pro ($29) & Enterprise ($499) audit', hook: 'Measure Day-31 conversions, top-converting channels, and top IDE features.' },
];

export class PlaybookStore {
  constructor(homeDir, assetsFile) {
    this.file = path.join(homeDir, 'playbook-state.json');
    this.assetsFile = assetsFile || path.resolve(import.meta.dirname, '..', 'data', 'assets.json');
  }

  /** Registered proof videos + canonical links. Re-checks each file's existence and size against the registry. */
  assets({ platform } = {}) {
    if (!fs.existsSync(this.assetsFile)) return { assets: [], links: [], note: 'No assets.json registry found.' };
    const reg = JSON.parse(fs.readFileSync(this.assetsFile, 'utf8'));
    const assets = reg.assets
      .filter((a) => !platform || a.suggestedPlatforms.includes(platform))
      .map((a) => {
        let status = 'ok';
        try {
          const st = fs.statSync(a.path);
          if (st.size !== a.sizeBytes) status = 'CHANGED_SIZE_MISMATCH';
        } catch (e) {
          status = e.code === 'ENOENT' ? 'MISSING' : `UNREADABLE(${e.code})`;
        }
        return { ...a, status, sha256Short: a.sha256.slice(0, 16) };
      });
    return {
      contentVerifiedByHuman: reg.contentVerifiedByHuman === true,
      generatedAt: reg.generatedAt,
      assets,
      links: reg.links,
      note: 'Platform suggestions are based on file names and sizes only; no video content has been reviewed by the agent.',
    };
  }

  _load() {
    if (!fs.existsSync(this.file)) {
      return {
        mission: 'VEKLOM Kinetic3D — 31-Day Browser Agent Playbook',
        currentDay: 1,
        heartbeat: {
          lastRunAt: null,
          runs: 0,
          leadsScored: 0,
          tierA: 0,
          tierB: 0,
          skipped: 0,
          disqualified: 0,
          queued: 0,
          published: 0,
          failed: 0,
        },
        queue: [],
      };
    }
    return JSON.parse(fs.readFileSync(this.file, 'utf8'));
  }

  _save(state) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(state, null, 2));
  }

  getDay(dayNum) {
    const state = this._load();
    const d = Number.isInteger(dayNum) ? dayNum : state.currentDay;
    const item = CALENDAR_31_DAYS.find((c) => c.day === d) || CALENDAR_31_DAYS[0];
    return {
      day: item,
      platformRules: Object.fromEntries(item.platforms.filter((p) => PLATFORM_RULES[p]).map((p) => [p, PLATFORM_RULES[p]])),
      heartbeat: state.heartbeat,
    };
  }

  recordScore(lead) {
    const res = scoreLead(lead);
    const state = this._load();
    state.heartbeat.lastRunAt = nowIso();
    state.heartbeat.leadsScored += 1;
    if (res.tier === 'TIER_A') state.heartbeat.tierA += 1;
    else if (res.tier === 'TIER_B') state.heartbeat.tierB += 1;
    else if (res.tier === 'DISQUALIFIED') state.heartbeat.disqualified += 1;
    else state.heartbeat.skipped += 1;
    this._save(state);
    return res;
  }

  enqueueDraft({ platform, targetUrl, draft, day, leadScore, tier }) {
    const state = this._load();
    const item = {
      id: randomHex(6),
      createdAt: nowIso(),
      platform,
      targetUrl: targetUrl || '',
      day: day || state.currentDay,
      leadScore,
      tier,
      draft,
      status: 'pending_approval',
    };
    state.queue.push(item);
    state.heartbeat.lastRunAt = nowIso();
    state.heartbeat.runs += 1;
    state.heartbeat.queued += 1;
    this._save(state);
    return item;
  }

  heartbeat() {
    const state = this._load();
    return {
      mission: state.mission,
      currentDay: state.currentDay,
      heartbeat: state.heartbeat,
      pendingQueueCount: state.queue.filter((q) => q.status === 'pending_approval').length,
      recentQueue: state.queue.slice(-10),
    };
  }
}
