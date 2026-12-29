// Unified Browser Agent Batch Runner
// Combines:
//   1. QuadrantMapCache (one snapshot per tab/URL, Q1-Q4 numerical IDs, O(1) lookup)
//   2. evaluateCascade + selectExecutionSurface (deterministic Tier 1/2/3 + E-Stop gate)
//   3. Multi-step batch execution with automatic re-snapshot ONLY on tab/URL/layout change
//   4. Per-step SHA-256 execution receipts

import { QuadrantMapCache, resolveByNumber } from './quadrant-map.mjs';
import { evaluateCascade } from './authority-cascade.mjs';
import { selectExecutionSurface } from './surface-router.mjs';
import { computeReceiptDigest } from './unified-session.mjs';
import { ACTION_TO_OPCODE, sanitizeBackpackPayload, validateOpcode } from './swarm-broker-guard.mjs';

export async function runBrowserBatch({
  steps = [],
  driver,
  cache = new QuadrantMapCache(),
  tabId = 1,
  initialUrl = '',
  eStopActive = false,
  hasValidPermit = true,
  readOnlyHint = false,
  entropyGate = null,
} = {}) {
  if (!driver || typeof driver.scan !== 'function' || typeof driver.act !== 'function') {
    throw new Error('DRIVER_REQUIRES_SCAN_AND_ACT');
  }

  let currentTabId = tabId;
  let currentUrl = initialUrl;
  const receipts = [];
  let snapshots = 0;
  let cacheHits = 0;

  async function ensureMap(force = false) {
    if (!force && currentUrl && !cache.needsResnapshot({ tabId: currentTabId, url: currentUrl })) {
      cacheHits += 1;
      return cache.getMap({ tabId: currentTabId, url: currentUrl });
    }
    const snap = await driver.scan({ tabId: currentTabId });
    snapshots += 1;
    currentTabId = snap.tabId ?? currentTabId;
    currentUrl = snap.url ?? currentUrl;
    return cache.recordSnapshot({
      tabId: currentTabId,
      url: currentUrl,
      width: snap.viewport?.width ?? 1280,
      height: snap.viewport?.height ?? 720,
      elements: Array.isArray(snap.elements) ? snap.elements : [],
    });
  }

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const stepEStop = Boolean(eStopActive || step.eStopActive);

    if (stepEStop) {
      const core = {
        step: i + 1,
        type: step.type,
        tabId: currentTabId,
        url: currentUrl,
        status: 'blocked',
        reason: 'E_STOP_ACTIVE',
      };
      receipts.push({ ...core, receipt_digest: computeReceiptDigest(core) });
      return {
        ok: false,
        stoppedAt: i + 1,
        reason: core.reason,
        snapshots,
        cacheHits,
        receipts,
      };
    }

    // RCPT-1416: Enforce read-only opcode manifest broker before routing/dispatch
    const opcode = ACTION_TO_OPCODE[step.type] ?? step.opcode ?? step.type;
    const opCheck = validateOpcode(opcode);
    if (!opCheck.allowed) {
      const core = {
        step: i + 1,
        type: step.type,
        opcode,
        ruleId: opCheck.ruleId,
        tabId: currentTabId,
        url: currentUrl,
        status: 'blocked',
        reason: opCheck.reason,
      };
      receipts.push({ ...core, receipt_digest: computeReceiptDigest(core) });
      return {
        ok: false,
        stoppedAt: i + 1,
        reason: opCheck.reason,
        ruleId: opCheck.ruleId,
        snapshots,
        cacheHits,
        receipts,
      };
    }

    // RCPT-1421: Non-recursive depth-bounded payload sanitization before routing/dispatch
    const sanRes = sanitizeBackpackPayload(step.value, { maxDepth: 5 });
    if (!sanRes.ok) {
      const core = {
        step: i + 1,
        type: step.type,
        ruleId: sanRes.ruleId,
        tabId: currentTabId,
        url: currentUrl,
        status: 'blocked',
        reason: sanRes.reason,
      };
      receipts.push({ ...core, receipt_digest: computeReceiptDigest(core) });
      return {
        ok: false,
        stoppedAt: i + 1,
        reason: sanRes.reason,
        ruleId: sanRes.ruleId,
        snapshots,
        cacheHits,
        receipts,
      };
    }
    const safeValue = sanRes.sanitized;

    const surface = selectExecutionSurface({
      hasDom: true,
      hasDirectApi: Boolean(step.hasDirectApi),
      isCliTask: Boolean(step.isCliTask),
      isFileTask: Boolean(step.isFileTask),
      isNativeDesktopApp: Boolean(step.isNativeDesktopApp),
      hasWebMcp: Boolean(step.hasWebMcp),
      action: step.type,
      readOnlyHint: Boolean(step.readOnlyHint ?? readOnlyHint),
      consequentialHint: Boolean(step.consequentialHint),
      hasValidPermit: Boolean(step.hasValidPermit ?? hasValidPermit),
      eStopActive: stepEStop,
    });

    const auth = evaluateCascade({
      action: step.type,
      readOnlyHint: Boolean(step.readOnlyHint ?? readOnlyHint),
      consequentialHint: Boolean(step.consequentialHint),
      hasValidPermit: Boolean(step.hasValidPermit ?? hasValidPermit),
      eStopActive: stepEStop,
    });

    if (surface.decision === 'DENY' || !auth.allow) {
      const core = {
        step: i + 1,
        type: step.type,
        tabId: currentTabId,
        url: currentUrl,
        status: 'blocked',
        reason: auth.reason || surface.reason || 'POLICY_DENIED',
      };
      receipts.push({ ...core, receipt_digest: computeReceiptDigest(core) });
      return {
        ok: false,
        stoppedAt: i + 1,
        reason: core.reason,
        snapshots,
        cacheHits,
        receipts,
      };
    }

    if (step.type === 'switchTab') {
      currentTabId = step.tabId;
      currentUrl = step.url || '';
      await ensureMap(true);
      const core = { step: i + 1, type: 'switchTab', tabId: currentTabId, url: currentUrl, status: 'ok' };
      receipts.push({ ...core, receipt_digest: computeReceiptDigest(core) });
      continue;
    }

    if (step.type === 'navigate') {
      const res = await driver.act({ tabId: currentTabId, action: { type: 'navigate', url: step.url } });
      currentUrl = res?.url ?? step.url;
      await ensureMap(true);
      const core = { step: i + 1, type: 'navigate', tabId: currentTabId, url: currentUrl, status: 'ok' };
      receipts.push({ ...core, receipt_digest: computeReceiptDigest(core) });
      continue;
    }

    const map = await ensureMap(false);
    let target = null;
    if (step.targetId != null) {
      target = resolveByNumber(map, step.targetId);
      if (!target) {
        const core = { step: i + 1, type: step.type, targetId: step.targetId, status: 'target_not_found' };
        receipts.push({ ...core, receipt_digest: computeReceiptDigest(core) });
        return { ok: false, stoppedAt: i + 1, reason: 'TARGET_NOT_FOUND', snapshots, cacheHits, receipts };
      }
    }

    // RCPT-1425: Bind input event to content-addressed capability ID & verify pre-dispatch (<1 ms)
    const bindRes = cache.bindInputEvent({
      tabId: currentTabId,
      url: currentUrl,
      targetId: step.targetId ?? null,
      actionType: step.type,
    });
    if (bindRes.ok) {
      const verifyRes = cache.verifyInputBinding({
        inputCapabilityId: step.expectedCapabilityId ?? bindRes.inputCapabilityId,
        tabId: currentTabId,
        targetId: step.targetId ?? null,
        currentUiStateId: step.expectedUiStateId ?? bindRes.uiStateId,
      });
      if (!verifyRes.allowed) {
        const core = {
          step: i + 1,
          type: step.type,
          targetId: step.targetId ?? null,
          ruleId: verifyRes.ruleId,
          tabId: currentTabId,
          url: currentUrl,
          status: 'dropped_toctou',
          reason: verifyRes.reason,
          verifyLatencyMs: verifyRes.verifyLatencyMs,
        };
        receipts.push({ ...core, receipt_digest: computeReceiptDigest(core) });
        return {
          ok: false,
          stoppedAt: i + 1,
          reason: verifyRes.reason,
          ruleId: verifyRes.ruleId,
          snapshots,
          cacheHits,
          receipts,
        };
      }
    }

    const rawActRes = await driver.act({
      tabId: currentTabId,
      action: { type: step.type, targetId: step.targetId, center: target?.center ?? null, value: safeValue },
    });

    // Optional RCPT-1427 visual-entropy post-action verification hook
    let entropyResult = null;
    if (entropyGate && typeof step.verify === 'function') {
      const maxRetries = Number.isInteger(step.maxRetries) ? step.maxRetries : 1;
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        const okCheck = await step.verify({ attempt, driver, tabId: currentTabId, url: currentUrl });
        if (okCheck) {
          entropyResult = { ok: true, attempt };
          break;
        }
        if (attempt < maxRetries) {
          await driver.act({
            tabId: currentTabId,
            action: { type: step.type, targetId: step.targetId, center: target?.center ?? null, value: safeValue },
          });
        } else {
          entropyResult = { ok: false, attempt };
        }
      }
    }

    // Sanitize untrusted driver return payload while preserving url/tabId metadata
    let actRes = rawActRes;
    if (rawActRes && (typeof rawActRes === 'object' || typeof rawActRes === 'string')) {
      const actSan = sanitizeBackpackPayload(rawActRes, { maxDepth: 5 });
      if (!actSan.ok) {
        const core = {
          step: i + 1,
          type: step.type,
          ruleId: actSan.ruleId,
          tabId: currentTabId,
          url: currentUrl,
          status: 'blocked',
          reason: actSan.reason,
        };
        receipts.push({ ...core, receipt_digest: computeReceiptDigest(core) });
        return {
          ok: false,
          stoppedAt: i + 1,
          reason: actSan.reason,
          ruleId: actSan.ruleId,
          snapshots,
          cacheHits,
          receipts,
        };
      }
      actRes = actSan.sanitized;
    }

    // If the action changed URL or tab, invalidate and re-map immediately
    const nextUrl = actRes?.url ?? currentUrl;
    const nextTab = actRes?.tabId ?? currentTabId;
    if (nextUrl !== currentUrl || nextTab !== currentTabId) {
      currentUrl = nextUrl;
      currentTabId = nextTab;
      await ensureMap(true);
    }

    const core = {
      step: i + 1,
      type: step.type,
      opcode,
      targetId: step.targetId ?? null,
      quadrant: target?.quadrant ?? null,
      tabId: currentTabId,
      url: currentUrl,
      status: 'ok',
    };
    receipts.push({ ...core, receipt_digest: computeReceiptDigest(core) });
  }

  return { ok: true, completed: steps.length, snapshots, cacheHits, receipts };
}
