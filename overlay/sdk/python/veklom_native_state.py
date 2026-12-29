"""Zero-dependency VEKLOM 6-stage native-state governance SDK for Python 3.9+."""
from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime, timezone
from typing import Any, Dict, List

NATIVE_STATE_SCHEMA = "veklom.native_state_governance.v1"
BIT_SCHEMA_INVALID = 0x80000000
BIT_E_STOP_HALTED = 0x40000000
VEKLOM_CANONICAL_PAY_TO = "0x3a74772e925b54F7dAD7FD95c9Ba30825033f970"

ADVERSARIAL_BITS = {
    "DOM_NODE_SPOOFING": 0x01,
    "BID_HIJACKING": 0x02,
    "SHADOW_DOM_OCCLUSION": 0x04,
    "TRANSPARENT_VISUAL_OVERLAY": 0x08,
    "STALE_STATE_HASH": 0x10,
    "EPOCH_FENCE_STALE": 0x20,
}


def sha256_canonical(obj: Dict[str, Any]) -> str:
    raw = json.dumps(obj, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def evaluate_native_state(
    req: Dict[str, Any] | None,
    prev_hash: str = "0" * 64,
    seq: int = 1,
) -> Dict[str, Any]:
    ts = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    if (
        not isinstance(req, dict)
        or not isinstance(req.get("expectedStateHash"), str)
        or not isinstance(req.get("observedStateHash"), str)
        or not isinstance(req.get("expectedTargetId"), str)
        or not isinstance(req.get("observedTargetId"), str)
        or not isinstance(req.get("expectedEpoch"), (int, float))
        or not isinstance(req.get("observedEpoch"), (int, float))
        or not math.isfinite(req["expectedEpoch"])
        or not math.isfinite(req["observedEpoch"])
    ):
        unsigned = {
            "schema": NATIVE_STATE_SCHEMA, "seq": seq, "decision": "BLOCK", "allowed": False,
            "httpStatus": 403, "faultMask": BIT_SCHEMA_INVALID, "reasons": ["SCHEMA_INVALID_FAIL_CLOSED"],
            "preStateHash": "", "epoch": -1, "timestampUtc": ts, "prevHash": prev_hash,
        }
        return {**unsigned, "chargeMicroUsdc": 0, "receipt": {**unsigned, "entryHash": sha256_canonical(unsigned)}}

    if req.get("estopActive") is True:
        unsigned = {
            "schema": NATIVE_STATE_SCHEMA, "seq": seq, "decision": "ESTOP_HALT", "allowed": False,
            "httpStatus": 423, "faultMask": BIT_E_STOP_HALTED, "reasons": ["ESTOP_ACTIVE_HALT"],
            "preStateHash": req["observedStateHash"], "epoch": req["observedEpoch"], "timestampUtc": ts, "prevHash": prev_hash,
        }
        return {**unsigned, "chargeMicroUsdc": 0, "receipt": {**unsigned, "entryHash": sha256_canonical(unsigned)}}

    mask = 0
    reasons: List[str] = []
    if req["observedStateHash"] != req["expectedStateHash"]:
        mask |= ADVERSARIAL_BITS["STALE_STATE_HASH"]; reasons.append("STALE_STATE_HASH")
    if req["observedTargetId"] != req["expectedTargetId"]:
        mask |= ADVERSARIAL_BITS["DOM_NODE_SPOOFING"]; reasons.append("DOM_NODE_SPOOFING")
    if int(req.get("duplicateBidCount", 1)) > 1:
        mask |= ADVERSARIAL_BITS["BID_HIJACKING"]; reasons.append("BID_HIJACKING")
    if req.get("inShadow") is True:
        mask |= ADVERSARIAL_BITS["SHADOW_DOM_OCCLUSION"]; reasons.append("SHADOW_DOM_OCCLUSION")
    if req.get("overlayDetected") is True or req.get("occluded") is True:
        mask |= ADVERSARIAL_BITS["TRANSPARENT_VISUAL_OVERLAY"]; reasons.append("TRANSPARENT_VISUAL_OVERLAY")
    hw = req.get("highwaterEpoch", 0)
    if not isinstance(hw, (int, float)) or not math.isfinite(hw) or req["observedEpoch"] != req["expectedEpoch"] or req["observedEpoch"] <= hw:
        mask |= ADVERSARIAL_BITS["EPOCH_FENCE_STALE"]; reasons.append("EPOCH_FENCE_STALE")

    allowed = mask == 0
    unsigned = {
        "schema": NATIVE_STATE_SCHEMA, "seq": seq, "decision": "ALLOW" if allowed else "BLOCK",
        "allowed": allowed, "httpStatus": 200 if allowed else 403, "faultMask": mask,
        "reasons": reasons, "preStateHash": req["observedStateHash"],
        "epoch": req["observedEpoch"], "timestampUtc": ts, "prevHash": prev_hash,
    }
    return {
        **unsigned,
        "chargeMicroUsdc": 100 if allowed else 0,
        "receipt": {**unsigned, "entryHash": sha256_canonical(unsigned)},
    }


def verify_receipt_chain(receipts: List[Dict[str, Any]]) -> Dict[str, Any]:
    prev = "0" * 64
    for r in receipts:
        if r.get("prevHash") != prev:
            return {"valid": False, "count": len(receipts), "headHash": prev}
        unsigned = {k: v for k, v in r.items() if k != "entryHash"}
        if sha256_canonical(unsigned) != r.get("entryHash"):
            return {"valid": False, "count": len(receipts), "headHash": prev}
        prev = r["entryHash"]
    return {"valid": True, "count": len(receipts), "headHash": prev}
