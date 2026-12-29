import unittest
from veklom_native_state import (
    ADVERSARIAL_BITS,
    BIT_E_STOP_HALTED,
    BIT_SCHEMA_INVALID,
    NATIVE_STATE_SCHEMA,
    evaluate_native_state,
    verify_receipt_chain,
)


def _base(**kw):
    d = {
        "expectedStateHash": "a" * 64,
        "observedStateHash": "a" * 64,
        "expectedTargetId": "btn-1",
        "observedTargetId": "btn-1",
        "expectedEpoch": 3,
        "observedEpoch": 3,
        "highwaterEpoch": 2,
    }
    d.update(kw)
    return d


class TestVeklomNativeState(unittest.TestCase):
    def test_allow_and_chain(self):
        ok = evaluate_native_state(_base())
        self.assertEqual(ok["schema"], NATIVE_STATE_SCHEMA)
        self.assertTrue(ok["allowed"])
        self.assertEqual(ok["chargeMicroUsdc"], 100)
        self.assertTrue(verify_receipt_chain([ok["receipt"]])["valid"])

    def test_adversarial_and_attack_immunity(self):
        cases = [
            ("DOM_NODE_SPOOFING", {"observedTargetId": "evil"}),
            ("BID_HIJACKING", {"duplicateBidCount": 2}),
            ("SHADOW_DOM_OCCLUSION", {"inShadow": True}),
            ("TRANSPARENT_VISUAL_OVERLAY", {"overlayDetected": True}),
            ("STALE_STATE_HASH", {"observedStateHash": "b" * 64}),
        ]
        for key, patch in cases:
            res = evaluate_native_state(_base(**patch))
            self.assertFalse(res["allowed"], key)
            self.assertEqual(res["chargeMicroUsdc"], 0, key)
            self.assertTrue(res["faultMask"] & ADVERSARIAL_BITS[key], key)

    def test_estop_nan_tamper(self):
        self.assertEqual(evaluate_native_state(_base(estopActive=True))["faultMask"], BIT_E_STOP_HALTED)
        self.assertEqual(evaluate_native_state(_base(expectedEpoch=float("nan")))["faultMask"], BIT_SCHEMA_INVALID)
        ok = evaluate_native_state(_base())
        bad = dict(ok["receipt"])
        bad["decision"] = "TAMPERED"
        self.assertFalse(verify_receipt_chain([bad])["valid"])


if __name__ == "__main__":
    unittest.main()
