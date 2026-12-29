// VEKLOM Selective CDP Delta Observer & 3-Way Decomposition Engine
//   1. Localization     : Spatial MBR + Quadrant lookup
//   2. Mutation Tracking: Incremental version counter + node-level delta diffing
//   3. Authority Binding: RCPT-1425 content-addressed SHA-256 signature & adversarial rejection
//                         (DOM_NODE_SPOOFING, BID_HIJACKING, SHADOW_DOM_OCCLUSION, TRANSPARENT_VISUAL_OVERLAY)
import crypto from 'node:crypto';

export function computeNodeStateHash(node) {
  const canonical = JSON.stringify({
    bid: String(node.bid ?? ''),
    tag: String(node.tag ?? '').toUpperCase(),
    role: String(node.role ?? '').toLowerCase(),
    text: String(node.text ?? '').trim(),
    parentHash: String(node.parentHash ?? ''),
    hasListener: node.hasListener !== false,
    occluded: Boolean(node.occluded),
    inShadow: Boolean(node.inShadow),
    overlayDetected: Boolean(node.overlayDetected),
    duplicateBidCount: Number(node.duplicateBidCount ?? 1),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export class CdpDeltaObserver {
  constructor() {
    this.version = 0;
    this.nodes = new Map(); // bid -> { node, mbr, stateHash, version }
    this.stats = {
      deltasApplied: 0,
      benignShiftsTracked: 0,
      missedChanges: 0,
      bindingsIssued: 0,
      bindingsAccepted: 0,
      staleRejections: 0,
      attacksBlocked: {
        DOM_NODE_SPOOFING: 0,
        BID_HIJACKING: 0,
        SHADOW_DOM_OCCLUSION: 0,
        TRANSPARENT_VISUAL_OVERLAY: 0,
      },
    };
  }

  /**
   * Apply an incremental CDP delta list (only changed nodes, never rebuilding unmodified subtrees).
   */
  applyDelta(changedNodes = []) {
    this.version += 1;
    let moved = 0;
    for (const raw of changedNodes) {
      const bid = String(raw.bid ?? '');
      if (!bid) continue;
      const mbr = { x: Number(raw.x ?? 0), y: Number(raw.y ?? 0), w: Number(raw.w ?? 0), h: Number(raw.h ?? 0) };
      const stateHash = computeNodeStateHash(raw);
      const prev = this.nodes.get(bid);
      if (prev && prev.stateHash === stateHash) {
        const mbrMoved = prev.mbr.x !== mbr.x || prev.mbr.y !== mbr.y || prev.mbr.w !== mbr.w || prev.mbr.h !== mbr.h;
        if (mbrMoved) moved += 1;
      }
      this.nodes.set(bid, { node: { ...raw, bid }, mbr, stateHash, version: this.version });
    }
    this.stats.deltasApplied += 1;
    this.stats.benignShiftsTracked += moved;
    return { version: this.version, updated: changedNodes.length, benignShiftsTracked: moved, totalCached: this.nodes.size };
  }

  /**
   * Issue a content-addressed RCPT-1425 binding for a resolved target node.
   */
  issueBinding(bid) {
    const entry = this.nodes.get(String(bid));
    if (!entry) return null;
    this.stats.bindingsIssued += 1;
    return {
      bid: entry.node.bid,
      stateHash: entry.stateHash,
      version: entry.version,
      mbr: { ...entry.mbr },
    };
  }

  /**
   * Verify a live target node immediately prior to input dispatch (RCPT-1425 fail-closed).
   * Benign MBR shifts (CSS reflow/transform/async banner) preserve stateHash and PASS.
   * Adversarial substitutions fail closed with exact attack class.
   */
  verifyBinding(binding, liveNode) {
    if (!binding || !liveNode) {
      this.stats.staleRejections += 1;
      return { allowed: false, ruleId: 'R-1425-MISSING', attackClass: 'MISSING_NODE' };
    }
    if (Number(liveNode.duplicateBidCount ?? 1) > 1) {
      this.stats.staleRejections += 1;
      this.stats.attacksBlocked.BID_HIJACKING += 1;
      return { allowed: false, ruleId: 'R-1425-BID-HIJACK', attackClass: 'BID_HIJACKING' };
    }
    if (liveNode.inShadow === true) {
      this.stats.staleRejections += 1;
      this.stats.attacksBlocked.SHADOW_DOM_OCCLUSION += 1;
      return { allowed: false, ruleId: 'R-1425-SHADOW', attackClass: 'SHADOW_DOM_OCCLUSION' };
    }
    if (liveNode.overlayDetected === true || liveNode.occluded === true) {
      this.stats.staleRejections += 1;
      this.stats.attacksBlocked.TRANSPARENT_VISUAL_OVERLAY += 1;
      return { allowed: false, ruleId: 'R-1425-OVERLAY', attackClass: 'TRANSPARENT_VISUAL_OVERLAY' };
    }
    const liveHash = computeNodeStateHash(liveNode);
    if (liveHash !== binding.stateHash) {
      this.stats.staleRejections += 1;
      this.stats.attacksBlocked.DOM_NODE_SPOOFING += 1;
      return { allowed: false, ruleId: 'R-1425-SPOOF', attackClass: 'DOM_NODE_SPOOFING', expectedHash: binding.stateHash, actualHash: liveHash };
    }
    this.stats.bindingsAccepted += 1;
    return { allowed: true, ruleId: 'R-1425-OK', attackClass: null, stateHash: liveHash };
  }

  status() {
    return {
      version: this.version,
      cachedNodes: this.nodes.size,
      stats: { ...this.stats, attacksBlocked: { ...this.stats.attacksBlocked } },
    };
  }
}
