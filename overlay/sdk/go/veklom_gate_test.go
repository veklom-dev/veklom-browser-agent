package veklomgate

import "testing"

func baseReq() Request {
	h := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	return Request{
		ExpectedStateHash: h, ObservedStateHash: h,
		ExpectedTargetID: "btn-1", ObservedTargetID: "btn-1",
		ExpectedEpoch: 4, ObservedEpoch: 4, HighwaterEpoch: 3, DuplicateBidCount: 1,
	}
}

func TestEvaluateAndChain(t *testing.T) {
	v := Evaluate(baseReq(), "", 1)
	if !v.Receipt.Allowed || v.ChargeMicroUSDC != 100 || !VerifyChain([]Receipt{v.Receipt}) {
		t.Fatalf("expected valid ALLOW with valid chain, got %+v", v)
	}
	spoof := baseReq()
	spoof.ObservedTargetID = "evil"
	if s := Evaluate(spoof, "", 1); s.Receipt.Allowed || s.ChargeMicroUSDC != 0 || (s.Receipt.FaultMask&BitDomSpoofing) == 0 {
		t.Fatalf("expected spoof block with $0 charge, got %+v", s)
	}
	hijack := baseReq()
	hijack.DuplicateBidCount = 2
	if h := Evaluate(hijack, "", 1); h.Receipt.Allowed || (h.Receipt.FaultMask&BitBidHijacking) == 0 {
		t.Fatalf("expected hijack block, got %+v", h)
	}
	estop := baseReq()
	estop.EStopActive = true
	if e := Evaluate(estop, "", 1); e.Receipt.HTTPStatus != 423 || e.Receipt.FaultMask != BitEStopHalted {
		t.Fatalf("expected E-Stop 423, got %+v", e)
	}
	tampered := v.Receipt
	tampered.Decision = "TAMPER"
	if VerifyChain([]Receipt{tampered}) {
		t.Fatal("expected tamper detection failure")
	}
}
