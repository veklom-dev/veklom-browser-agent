// Quadrant Map + Live Numerical Element Registry (LNER) + RCPT-1425 Action Rebinding Defense
// One snapshot per tab/URL -> split horizontally & vertically into Q1..Q4 ->
// assign sequential integer IDs + content-addressed capability IDs ->
// bounded 10,000-entry LRU cache + <1 ms pre-dispatch TOCTOU verification.

import crypto from 'node:crypto';

export function computeLayoutHash(elements = []) {
  const sig = elements
    .map((e) => `${e.role || ''}:${e.label || ''}:${Math.round(e.x)},${Math.round(e.y)},${Math.round(e.w || 0)},${Math.round(e.h || 0)}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(sig).digest('hex').slice(0, 16);
}

export function computeUiStateId({ tabId, url, width = 1280, height = 720, layoutHash = '', domEpoch = 0 } = {}) {
  const canonical = `${tabId ?? ''}|${url ?? ''}|${width}x${height}|${layoutHash}|${domEpoch}`;
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 32);
}

export function computeElementCapabilityId({
  uiStateId = '',
  id = 0,
  quadrant = '',
  role = '',
  label = '',
  bounds = null,
  center = null,
  tag = '',
  href = '',
  backendNodeId = '',
} = {}) {
  const b = bounds ? `${Math.round(bounds.x ?? 0)},${Math.round(bounds.y ?? 0)},${Math.round(bounds.w ?? 0)},${Math.round(bounds.h ?? 0)}` : '';
  const c = center ? `${Math.round(center.x ?? 0)},${Math.round(center.y ?? 0)}` : '';
  const canonical = `${uiStateId}|${id}|${quadrant}|${role}|${label}|${b}|${c}|${tag}|${href}|${backendNodeId}`;
  return `cap_${crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 32)}`;
}

export function classifyQuadrant(cx, cy, width, height) {
  const midX = width / 2;
  const midY = height / 2;
  if (cy < midY) return cx < midX ? 'Q1' : 'Q2';
  return cx < midX ? 'Q3' : 'Q4';
}

export function buildQuadrantMap({ tabId, url, width = 1280, height = 720, elements = [], domEpoch = 0 }) {
  const midX = width / 2;
  const midY = height / 2;
  const byId = new Map();
  const quadrants = { Q1: [], Q2: [], Q3: [], Q4: [] };
  const layoutHash = computeLayoutHash(elements);
  const uiStateId = computeUiStateId({ tabId, url, width, height, layoutHash, domEpoch });
  const surfaceHash = uiStateId;

  const mapped = elements.map((el, idx) => {
    const id = idx + 1;
    const w = el.w ?? 0;
    const h = el.h ?? 0;
    const cx = Math.round(el.x + w / 2);
    const cy = Math.round(el.y + h / 2);
    const quadrant = classifyQuadrant(cx, cy, width, height);
    const role = el.role || 'interactive';
    const label = el.label || '';
    const bounds = { x: el.x, y: el.y, w, h };
    const center = { x: cx, y: cy };
    const capabilityId = computeElementCapabilityId({
      uiStateId,
      id,
      quadrant,
      role,
      label,
      bounds,
      center,
      tag: el.tag || '',
      href: el.href || '',
      backendNodeId: el.backendNodeId ?? '',
    });
    const entry = {
      id,
      quadrant,
      role,
      label,
      bounds,
      center,
      capabilityId,
      uiStateId,
    };
    byId.set(id, entry);
    quadrants[quadrant].push(id);
    return entry;
  });

  return {
    tabId,
    url,
    viewport: { width, height, midX, midY },
    layoutHash,
    uiStateId,
    surfaceHash,
    domEpoch,
    createdAt: Date.now(),
    count: mapped.length,
    quadrants,
    elements: mapped,
    _byId: byId,
  };
}

export function resolveByNumber(map, id) {
  if (!map) return null;
  if (map._byId) return map._byId.get(id) || null;
  return map.elements.find((e) => e.id === id) || null;
}

export class QuadrantMapCache {
  constructor({
    maxEntries = 10_000,
    maxCapabilityEntries = 10_000,
    maxVerifyLatencyMs = 1.0,
    dropOnLatencyExceeded = true,
    clockNs = () => process.hrtime.bigint(),
  } = {}) {
    this.maxEntries = maxEntries;
    this.maxCapabilityEntries = maxCapabilityEntries;
    this.maxVerifyLatencyMs = maxVerifyLatencyMs;
    this.dropOnLatencyExceeded = dropOnLatencyExceeded;
    this._clockNs = clockNs;
    this.maps = new Map();
    this.capabilityBindings = new Map();
    this.alerts = [];
    this.activeTabId = null;
    this.stats = {
      snapshots: 0,
      cacheHits: 0,
      mapEvictions: 0,
      capabilityEvictions: 0,
      evictions: 0,
      latencyAlerts: 0,
      droppedEvents: 0,
    };
  }

  _recordAlert(alert) {
    this.alerts.push(alert);
    if (this.alerts.length > 256) this.alerts.shift();
  }

  _lruSetMap(tabId, map) {
    if (this.maps.has(tabId)) this.maps.delete(tabId);
    this.maps.set(tabId, map);
    while (this.maps.size > this.maxEntries) {
      const oldestKey = this.maps.keys().next().value;
      this.maps.delete(oldestKey);
      this.stats.mapEvictions += 1;
      this.stats.evictions += 1;
    }
  }

  _lruSetCapability(key, binding) {
    if (this.capabilityBindings.has(key)) this.capabilityBindings.delete(key);
    this.capabilityBindings.set(key, binding);
    while (this.capabilityBindings.size > this.maxCapabilityEntries) {
      const oldestKey = this.capabilityBindings.keys().next().value;
      this.capabilityBindings.delete(oldestKey);
      this.stats.capabilityEvictions += 1;
      this.stats.evictions += 1;
    }
  }

  needsResnapshot({ tabId, url, layoutHash = null }) {
    const current = this.maps.get(tabId);
    if (!current) return true;
    if (this.activeTabId !== null && this.activeTabId !== tabId) return true;
    if (current.url !== url) return true;
    if (layoutHash && current.layoutHash !== layoutHash) return true;
    return false;
  }

  recordSnapshot(params) {
    const map = buildQuadrantMap(params);
    this._lruSetMap(map.tabId, map);
    this.activeTabId = map.tabId;
    this.stats.snapshots += 1;

    const boundAt = map.createdAt;
    this._lruSetCapability(map.uiStateId, {
      capabilityId: map.uiStateId,
      uiStateId: map.uiStateId,
      tabId: map.tabId,
      url: map.url,
      targetId: null,
      layoutHash: map.layoutHash,
      boundAt,
    });
    for (const el of map.elements) {
      this._lruSetCapability(el.capabilityId, {
        capabilityId: el.capabilityId,
        uiStateId: map.uiStateId,
        tabId: map.tabId,
        url: map.url,
        targetId: el.id,
        layoutHash: map.layoutHash,
        boundAt,
      });
    }
    return map;
  }

  getMap({ tabId, url, layoutHash = null }) {
    if (this.needsResnapshot({ tabId, url, layoutHash })) return null;
    this.stats.cacheHits += 1;
    const map = this.maps.get(tabId);
    this.maps.delete(tabId);
    this.maps.set(tabId, map);
    return map;
  }

  bindInputEvent({ tabId, url = null, targetId = null, actionType = 'click' } = {}) {
    const effectiveTabId = tabId ?? this.activeTabId;
    const map = effectiveTabId != null ? (this.maps.get(effectiveTabId) ?? null) : null;
    if (!map) return { ok: false, reason: 'MAP_NOT_FOUND' };
    if (url !== null && url !== undefined && map.url !== url) {
      return { ok: false, reason: 'URL_MISMATCH' };
    }

    let inputCapabilityId = map.uiStateId;
    if (targetId !== null && targetId !== undefined) {
      const el = resolveByNumber(map, targetId);
      if (!el) return { ok: false, reason: 'TARGET_NOT_FOUND' };
      inputCapabilityId = el.capabilityId;
    }

    const boundAt = Date.now();
    this._lruSetCapability(inputCapabilityId, {
      capabilityId: inputCapabilityId,
      uiStateId: map.uiStateId,
      tabId: map.tabId,
      url: map.url,
      targetId,
      actionType,
      boundAt,
    });

    return {
      ok: true,
      inputCapabilityId,
      uiStateId: map.uiStateId,
      surfaceHash: map.surfaceHash,
      tabId: map.tabId,
      url: map.url,
      targetId,
      actionType,
      boundAt,
    };
  }

  getCurrentUiStateId(tabId = null) {
    const effectiveTabId = tabId ?? this.activeTabId;
    const map = effectiveTabId != null ? (this.maps.get(effectiveTabId) ?? null) : null;
    return map ? map.uiStateId : null;
  }

  getCurrentTargetCapabilityId(tabId, targetId) {
    const effectiveTabId = tabId ?? this.activeTabId;
    const map = effectiveTabId != null ? (this.maps.get(effectiveTabId) ?? null) : null;
    if (!map || targetId === null || targetId === undefined) return null;
    const el = resolveByNumber(map, targetId);
    return el ? el.capabilityId : null;
  }

  invalidateTab(tabId, reason = 'ui_mutated') {
    const existed = this.maps.delete(tabId);
    return { ok: true, invalidated: existed, tabId, reason };
  }

  notifyUiSwap(params = {}) {
    const effectiveTabId = params.tabId ?? this.activeTabId;
    if (Array.isArray(params.elements) || params.url !== undefined || params.domEpoch !== undefined) {
      const prev = effectiveTabId != null ? (this.maps.get(effectiveTabId) ?? null) : null;
      return this.recordSnapshot({
        tabId: effectiveTabId,
        url: params.url ?? prev?.url ?? '',
        width: params.width ?? prev?.viewport?.width ?? 1280,
        height: params.height ?? prev?.viewport?.height ?? 720,
        elements: params.elements ?? prev?.elements ?? [],
        domEpoch: params.domEpoch ?? ((prev?.domEpoch ?? 0) + 1),
      });
    }
    return this.invalidateTab(effectiveTabId, params.reason || 'ui_swap');
  }

  verifyInputBinding({
    inputCapabilityId,
    tabId = null,
    targetId = null,
    currentUiStateId = null,
    maxLatencyMs = this.maxVerifyLatencyMs,
  } = {}) {
    const t0 = this._clockNs();
    const effectiveTabId = tabId ?? this.activeTabId;
    const liveMap = effectiveTabId != null ? (this.maps.get(effectiveTabId) ?? null) : null;

    let liveStateId = null;
    let uiStateMismatch = false;

    if (!liveMap) {
      // Standalone mode: evaluate invariant directly against caller-supplied currentUiStateId.
      if (currentUiStateId !== null && currentUiStateId !== undefined) {
        liveStateId = currentUiStateId;
      }
    } else if (targetId !== null && targetId !== undefined) {
      const liveTarget = resolveByNumber(liveMap, targetId);
      liveStateId = liveTarget ? liveTarget.capabilityId : null;
      if (currentUiStateId !== null && currentUiStateId !== undefined && liveMap.uiStateId !== currentUiStateId) {
        uiStateMismatch = true;
        liveStateId = liveMap.uiStateId;
      }
    } else {
      liveStateId = liveMap.uiStateId;
      if (currentUiStateId !== null && currentUiStateId !== undefined && liveMap.uiStateId !== currentUiStateId) {
        uiStateMismatch = true;
      }
    }

    const t1 = this._clockNs();
    const verifyLatencyMs = Number(t1 - t0) / 1e6;
    const latencyExceeded = verifyLatencyMs > maxLatencyMs;

    if (latencyExceeded) {
      this.stats.latencyAlerts += 1;
      this._recordAlert({
        ruleId: 'R-1425-LATENCY',
        verifyLatencyMs,
        maxLatencyMs,
        tabId: effectiveTabId,
        targetId,
        timestamp: Date.now(),
      });
      if (this.dropOnLatencyExceeded) {
        this.stats.droppedEvents += 1;
        return {
          allowed: false,
          dropped: true,
          action: 'DROP_INPUT_EVENT',
          latencyAlert: true,
          ruleId: 'R-1425-LATENCY',
          reason: 'VERIFICATION_LATENCY_EXCEEDED',
          verifyLatencyMs,
          inputCapabilityId: inputCapabilityId ?? null,
          currentUiStateId: liveStateId ?? null,
        };
      }
    }

    if (!inputCapabilityId || !liveStateId || inputCapabilityId !== liveStateId || uiStateMismatch) {
      this.stats.droppedEvents += 1;
      return {
        allowed: false,
        dropped: true,
        action: 'DROP_INPUT_EVENT',
        latencyAlert: latencyExceeded,
        ruleId: 'R-1425-TOCTOU',
        reason: 'CAPABILITY_STATE_MISMATCH',
        verifyLatencyMs,
        inputCapabilityId: inputCapabilityId ?? null,
        currentUiStateId: liveStateId ?? null,
      };
    }

    return {
      allowed: true,
      dropped: false,
      action: 'DISPATCH',
      latencyAlert: latencyExceeded,
      ruleId: 'R-1425-VERIFIED',
      verifyLatencyMs,
      inputCapabilityId,
      currentUiStateId: liveStateId,
    };
  }
}
