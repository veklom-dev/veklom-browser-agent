// Package veklomgate implements the zero-dependency VEKLOM 6-stage native-state
// governance contract (veklom.native_state_governance.v1) for Go services.
package veklomgate

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"time"
)

const (
	NativeStateSchema        = "veklom.native_state_governance.v1"
	BitSchemaInvalid  uint32 = 0x80000000
	BitEStopHalted    uint32 = 0x40000000
	BitDomSpoofing    uint32 = 0x01
	BitBidHijacking   uint32 = 0x02
	BitShadowOcc      uint32 = 0x04
	BitVisualOverlay  uint32 = 0x08
	BitStaleStateHash uint32 = 0x10
	BitEpochStale     uint32 = 0x20
)

type Request struct {
	ExpectedStateHash string
	ObservedStateHash string
	ExpectedTargetID  string
	ObservedTargetID  string
	ExpectedEpoch     int64
	ObservedEpoch     int64
	HighwaterEpoch    int64
	DuplicateBidCount int
	InShadow          bool
	OverlayDetected   bool
	Occluded          bool
	EStopActive       bool
}

type Receipt struct {
	Schema       string   `json:"schema"`
	Seq          int      `json:"seq"`
	Decision     string   `json:"decision"`
	Allowed      bool     `json:"allowed"`
	HTTPStatus   int      `json:"httpStatus"`
	FaultMask    uint32   `json:"faultMask"`
	Reasons      []string `json:"reasons"`
	PreStateHash string   `json:"preStateHash"`
	Epoch        int64    `json:"epoch"`
	TimestampUTC string   `json:"timestampUtc"`
	PrevHash     string   `json:"prevHash"`
	EntryHash    string   `json:"entryHash,omitempty"`
}

type Verdict struct {
	Receipt         Receipt
	ChargeMicroUSDC int64
}

func hashReceipt(r Receipt) string {
	r.EntryHash = ""
	b, _ := json.Marshal(r)
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func Evaluate(req Request, prevHash string, seq int) Verdict {
	if prevHash == "" {
		prevHash = "0000000000000000000000000000000000000000000000000000000000000000"
	}
	ts := time.Now().UTC().Format(time.RFC3339Nano)
	if req.ExpectedStateHash == "" || req.ObservedStateHash == "" || req.ExpectedTargetID == "" || req.ObservedTargetID == "" {
		r := Receipt{Schema: NativeStateSchema, Seq: seq, Decision: "BLOCK", Allowed: false, HTTPStatus: 403, FaultMask: BitSchemaInvalid, Reasons: []string{"SCHEMA_INVALID_FAIL_CLOSED"}, PreStateHash: req.ObservedStateHash, Epoch: -1, TimestampUTC: ts, PrevHash: prevHash}
		r.EntryHash = hashReceipt(r)
		return Verdict{Receipt: r, ChargeMicroUSDC: 0}
	}
	if req.EStopActive {
		r := Receipt{Schema: NativeStateSchema, Seq: seq, Decision: "ESTOP_HALT", Allowed: false, HTTPStatus: 423, FaultMask: BitEStopHalted, Reasons: []string{"ESTOP_ACTIVE_HALT"}, PreStateHash: req.ObservedStateHash, Epoch: req.ObservedEpoch, TimestampUTC: ts, PrevHash: prevHash}
		r.EntryHash = hashReceipt(r)
		return Verdict{Receipt: r, ChargeMicroUSDC: 0}
	}
	var mask uint32
	reasons := []string{}
	if req.ObservedStateHash != req.ExpectedStateHash {
		mask |= BitStaleStateHash
		reasons = append(reasons, "STALE_STATE_HASH")
	}
	if req.ObservedTargetID != req.ExpectedTargetID {
		mask |= BitDomSpoofing
		reasons = append(reasons, "DOM_NODE_SPOOFING")
	}
	if req.DuplicateBidCount > 1 {
		mask |= BitBidHijacking
		reasons = append(reasons, "BID_HIJACKING")
	}
	if req.InShadow {
		mask |= BitShadowOcc
		reasons = append(reasons, "SHADOW_DOM_OCCLUSION")
	}
	if req.OverlayDetected || req.Occluded {
		mask |= BitVisualOverlay
		reasons = append(reasons, "TRANSPARENT_VISUAL_OVERLAY")
	}
	if req.ObservedEpoch != req.ExpectedEpoch || req.ObservedEpoch <= req.HighwaterEpoch {
		mask |= BitEpochStale
		reasons = append(reasons, "EPOCH_FENCE_STALE")
	}
	allowed := mask == 0
	decision := "ALLOW"
	status := 200
	var charge int64 = 100
	if !allowed {
		decision = "BLOCK"
		status = 403
		charge = 0
	}
	r := Receipt{Schema: NativeStateSchema, Seq: seq, Decision: decision, Allowed: allowed, HTTPStatus: status, FaultMask: mask, Reasons: reasons, PreStateHash: req.ObservedStateHash, Epoch: req.ObservedEpoch, TimestampUTC: ts, PrevHash: prevHash}
	r.EntryHash = hashReceipt(r)
	return Verdict{Receipt: r, ChargeMicroUSDC: charge}
}

func VerifyChain(receipts []Receipt) bool {
	prev := "0000000000000000000000000000000000000000000000000000000000000000"
	for _, r := range receipts {
		if r.PrevHash != prev {
			return false
		}
		if hashReceipt(r) != r.EntryHash {
			return false
		}
		prev = r.EntryHash
	}
	return true
}
