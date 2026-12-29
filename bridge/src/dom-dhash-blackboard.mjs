/**
 * DomDHashBlackboard + ZOrderOcclusionMask — RCPT-1415 + RCPT-1419 + RCPT-1423
 *
 * - DomDHashBlackboard:
 *   Decouples structural UI identity (DOM hash) from visual appearance (64-bit dHash).
 *   - `domTreeEmpty === true` -> `MODE_PURE_DHASH_FALLBACK` (R-1415-G3)
 *   - `DOM_hash_stable && hammingDistance64 > maxHamming` -> `RECALIBRATE_VISUAL` (R-1415-G1)
 *   - Bounded LRU eviction at `maxEntries` (default 10000) or `maxBytes` (default 512 MB, R-1415-G2)
 *
 * - ZOrderOcclusionMask:
 *   Deterministic Z-order + alpha metadata occlusion check with DPI normalization.
 *   - `metadataVersion !== compositorFrameId` -> `DISCARD_AND_RETRY` (R-1423-G1)
 *   - `windows.length > 512` -> `ERROR_AND_THROTTLE` (R-1423-G3)
 *   - Ignores semi-transparent / blurred glass windows (`alpha < 0.95`) so they never trigger
 *     false dHash collisions or bogus occlusion states.
 */

const MASK_64 = (1n << 64n) - 1n;
const DEFAULT_MAX_ENTRIES = 10_000;
const DEFAULT_MAX_BYTES = 512 * 1024 * 1024; // 512 MB (R-1415-G2)
const DEFAULT_MAX_HAMMING = 8;
const DEFAULT_MAX_WINDOWS = 512; // R-1423-G3
const DEFAULT_OPAQUE_ALPHA = 0.95;

export function toBigInt64(val) {
  if (typeof val === 'bigint') return val & MASK_64;
  if (typeof val === 'number' && Number.isFinite(val)) return BigInt(Math.trunc(val)) & MASK_64;
  if (typeof val === 'string' && val.length > 0) {
    const normalized = val.startsWith('0x') || val.startsWith('0X') ? val : `0x${val}`;
    return BigInt(normalized) & MASK_64;
  }
  return 0n;
}

/**
 * Exact 64-bit Hamming distance between two dHash values.
 */
export function hammingDistance64(a, b) {
  let x = (toBigInt64(a) ^ toBigInt64(b)) & MASK_64;
  let dist = 0;
  // Brian Kernighan popcount loop (branchless-friendly bounded <= 64)
  while (x !== 0n) {
    x &= x - 1n;
    dist += 1;
  }
  return dist;
}

export class DomDHashBlackboard {
  constructor({
    maxEntries = DEFAULT_MAX_ENTRIES,
    maxBytes = DEFAULT_MAX_BYTES,
    maxHamming = DEFAULT_MAX_HAMMING,
    defaultEntryBytes = 256,
  } = {}) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.maxHamming = maxHamming;
    this.defaultEntryBytes = defaultEntryBytes;
    this._map = new Map(); // Insertion order = LRU order (oldest first)
    this._estimatedBytes = 0;
    this.evictions = 0;
    this.recalibrations = 0;
    this.fallbacks = 0;
  }

  get size() {
    return this._map.size;
  }

  get estimatedBytes() {
    return this._estimatedBytes;
  }

  _evictIfNeeded() {
    while (
      this._map.size > 0 &&
      (this._map.size > this.maxEntries || this._estimatedBytes > this.maxBytes)
    ) {
      const oldestKey = this._map.keys().next().value;
      const oldest = this._map.get(oldestKey);
      this._map.delete(oldestKey);
      this._estimatedBytes = Math.max(0, this._estimatedBytes - (oldest?.bytes ?? this.defaultEntryBytes));
      this.evictions += 1;
    }
  }

  lookupOrVerify({
    domHash,
    dHash,
    domTreeEmpty = false,
    meta = null,
    entryBytes = this.defaultEntryBytes,
    now = Date.now(),
  } = {}) {
    const hash64 = toBigInt64(dHash);

    // R-1415-G3: Canvas / non-DOM UI fallback
    if (domTreeEmpty || !domHash) {
      this.fallbacks += 1;
      return {
        status: 'MODE_PURE_DHASH_FALLBACK',
        ruleId: 'R-1415-G3',
        domHashStable: false,
        dHash: hash64,
        hammingDistance: null,
        cached: false,
      };
    }

    const existing = this._map.get(domHash);
    if (existing) {
      // Refresh LRU recency
      this._map.delete(domHash);
      const dist = hammingDistance64(existing.dHash, hash64);
      if (dist > this.maxHamming) {
        this.recalibrations += 1;
        const updated = {
          domHash,
          dHash: hash64,
          meta: meta ?? existing.meta,
          bytes: entryBytes,
          updatedAt: now,
        };
        this._estimatedBytes = this._estimatedBytes - existing.bytes + entryBytes;
        this._map.set(domHash, updated);
        this._evictIfNeeded();
        return {
          status: 'RECALIBRATE_VISUAL',
          ruleId: 'R-1415-G1',
          domHashStable: true,
          dHash: hash64,
          previousDHash: existing.dHash,
          hammingDistance: dist,
          cached: true,
        };
      }

      existing.updatedAt = now;
      this._map.set(domHash, existing);
      return {
        status: 'CACHE_HIT_VERIFIED',
        domHashStable: true,
        dHash: hash64,
        hammingDistance: dist,
        cached: true,
        meta: existing.meta,
      };
    }

    const entry = {
      domHash,
      dHash: hash64,
      meta,
      bytes: entryBytes,
      updatedAt: now,
    };
    this._map.set(domHash, entry);
    this._estimatedBytes += entryBytes;
    this._evictIfNeeded();

    return {
      status: 'REGISTERED',
      domHashStable: true,
      dHash: hash64,
      hammingDistance: 0,
      cached: false,
      meta,
    };
  }

  getStats() {
    return {
      size: this._map.size,
      maxEntries: this.maxEntries,
      estimatedBytes: this._estimatedBytes,
      maxBytes: this.maxBytes,
      evictions: this.evictions,
      recalibrations: this.recalibrations,
      fallbacks: this.fallbacks,
    };
  }
}

function normalizeRect(rect, dpiScale) {
  const scale = Number.isFinite(dpiScale) && dpiScale > 0 ? dpiScale : 1;
  return {
    x: rect.x / scale,
    y: rect.y / scale,
    width: rect.width / scale,
    height: rect.height / scale,
  };
}

function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

export class ZOrderOcclusionMask {
  constructor({
    maxWindows = DEFAULT_MAX_WINDOWS,
    opaqueAlphaThreshold = DEFAULT_OPAQUE_ALPHA,
  } = {}) {
    this.maxWindows = maxWindows;
    this.opaqueAlphaThreshold = opaqueAlphaThreshold;
    this._cachedMask = null;
    this._cachedVersion = null;
  }

  updateFromWindowEvents({ windows, metadataVersion }) {
    if (!Array.isArray(windows)) {
      return { ok: false, reason: 'INVALID_WINDOWS_LIST', action: 'DISCARD_AND_RETRY' };
    }
    if (windows.length > this.maxWindows) {
      return {
        ok: false,
        reason: 'WINDOW_CAP_EXCEEDED',
        action: 'ERROR_AND_THROTTLE',
        ruleId: 'R-1423-G3',
        windowCount: windows.length,
        maxWindows: this.maxWindows,
      };
    }
    this._cachedMask = windows;
    this._cachedVersion = metadataVersion;
    return { ok: true, windowCount: windows.length, metadataVersion };
  }

  evaluateOcclusion({
    targetRect,
    targetZ = 0,
    targetWindowId = null,
    windows = this._cachedMask,
    metadataVersion,
    compositorFrameId,
    dpiScale = 1,
  } = {}) {
    // R-1423-G1: Monotonic compositor frame-ID version gate
    if (metadataVersion !== compositorFrameId) {
      return {
        ok: false,
        reason: 'FRAME_VERSION_MISMATCH',
        action: 'DISCARD_AND_RETRY',
        ruleId: 'R-1423-G1',
        metadataVersion,
        compositorFrameId,
      };
    }

    if (!Array.isArray(windows)) {
      return {
        ok: false,
        reason: 'INVALID_WINDOWS_LIST',
        action: 'DISCARD_AND_RETRY',
      };
    }

    // R-1423-G3: Hard window cap for bounded memory and O(1)/bounded latency
    if (windows.length > this.maxWindows) {
      return {
        ok: false,
        reason: 'WINDOW_CAP_EXCEEDED',
        action: 'ERROR_AND_THROTTLE',
        ruleId: 'R-1423-G3',
        windowCount: windows.length,
        maxWindows: this.maxWindows,
      };
    }

    if (!targetRect || !Number.isFinite(targetRect.x) || !Number.isFinite(targetRect.y) ||
        !Number.isFinite(targetRect.width) || !Number.isFinite(targetRect.height)) {
      return {
        ok: false,
        reason: 'INVALID_TARGET_RECT',
        action: 'DISCARD_AND_RETRY',
      };
    }

    const normTarget = normalizeRect(targetRect, dpiScale);
    let highestOccluder = null;
    let ignoredTranslucentCount = 0;

    for (let i = 0; i < windows.length; i += 1) {
      const win = windows[i];
      if (!win || win.visible === false) continue;
      if (targetWindowId !== null && win.id === targetWindowId) continue;

      const winZ = Number.isFinite(win.z) ? win.z : 0;
      if (winZ <= targetZ) continue;

      const winRect = win.rect ? normalizeRect(win.rect, win.dpiScale ?? dpiScale) : null;
      if (!winRect || !rectsOverlap(normTarget, winRect)) continue;

      // Ignore semi-transparent / blurred glass windows (RCPT-1423)
      const alpha = Number.isFinite(win.alpha) ? win.alpha : 1;
      if (alpha < this.opaqueAlphaThreshold) {
        ignoredTranslucentCount += 1;
        continue;
      }

      if (!highestOccluder || winZ > highestOccluder.z) {
        highestOccluder = { id: win.id ?? `win_${i}`, z: winZ, alpha };
      }
    }

    if (highestOccluder) {
      return {
        ok: true,
        occluded: true,
        occluderId: highestOccluder.id,
        occluderZ: highestOccluder.z,
        ignoredTranslucentCount,
        metadataVersion,
        compositorFrameId,
      };
    }

    return {
      ok: true,
      occluded: false,
      occluderId: null,
      ignoredTranslucentCount,
      metadataVersion,
      compositorFrameId,
    };
  }
}
