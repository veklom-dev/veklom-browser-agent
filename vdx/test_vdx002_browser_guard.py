"""Offline unit tests for VDX-002 browser guardrail logic (no Playwright needed)."""
import unittest
from vdx002_browser_guard import PreClickSnapshot, governed_browser_action


class _FakeLocator:
    def __init__(self, on_click):
        self._on_click = on_click

    def wait_for(self, state="visible", timeout=5000):
        return None

    def click(self):
        self._on_click()


class _FakeRespCtx:
    def __init__(self, status):
        self.value = type("Resp", (), {"status": status})()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class _FakePage:
    def __init__(self, origin="https://ised-isde.canada.ca", label="Next", count=1, http_status=200):
        self.origin = origin
        self.label = label
        self.count = count
        self.http_status = http_status
        self.clicks = 0

    def locator(self, selector):
        return _FakeLocator(lambda: setattr(self, "clicks", self.clicks + 1))

    def evaluate(self, script, arg=None):
        if arg is not None:
            return {"origin": self.origin, "label": self.label, "bbox": [10, 20, 100, 40], "count": self.count}
        return None

    def wait_for_function(self, script, arg=None, timeout=5000):
        return None

    def expect_response(self, url_glob, timeout=5000):
        return _FakeRespCtx(self.http_status)


def _snap(**kw):
    base = dict(
        origin_url="https://ised-isde.canada.ca",
        state_epoch=5,
        selector="#next-btn",
        label="Next",
        bbox=(10, 20, 100, 40),
        match_quality="exact",
    )
    base.update(kw)
    return PreClickSnapshot(**base)


class Vdx002BrowserGuardTests(unittest.TestCase):
    def test_v3_verified_with_network_200(self):
        page = _FakePage(http_status=200)
        res = governed_browser_action(
            page, _snap(), lambda: False, lambda: 5, lambda: False, lambda: True, expected_url_glob="**/submit"
        )
        self.assertEqual(res["status"], "V3_VERIFIED")
        self.assertEqual(res["verification"], "V3")
        self.assertEqual(page.clicks, 1)

    def test_blocks_when_stop_active(self):
        page = _FakePage()
        res = governed_browser_action(page, _snap(), lambda: True, lambda: 5, lambda: False, lambda: True)
        self.assertEqual(res["status"], "BLOCKED_STOP_SWITCH")
        self.assertEqual(page.clicks, 0)

    def test_uncertain_when_precondition_already_true(self):
        page = _FakePage()
        res = governed_browser_action(page, _snap(), lambda: False, lambda: 5, lambda: True, lambda: True)
        self.assertEqual(res["status"], "UNCERTAIN_PRE_TRUE")
        self.assertEqual(page.clicks, 0)

    def test_blocks_stale_epoch(self):
        page = _FakePage()
        res = governed_browser_action(page, _snap(state_epoch=4), lambda: False, lambda: 5, lambda: False, lambda: True)
        self.assertEqual(res["status"], "BLOCKED_STALE_EPOCH")
        self.assertEqual(page.clicks, 0)

    def test_blocks_ambiguous_match(self):
        page = _FakePage(count=2)
        res = governed_browser_action(page, _snap(), lambda: False, lambda: 5, lambda: False, lambda: True)
        self.assertEqual(res["status"], "BLOCKED_AMBIGUOUS_MATCH")
        self.assertEqual(page.clicks, 0)

    def test_blocks_vav_origin_or_label_drift(self):
        page = _FakePage(label="Delete All")
        res = governed_browser_action(page, _snap(), lambda: False, lambda: 5, lambda: False, lambda: True)
        self.assertEqual(res["status"], "BLOCKED_VAV_DRIFT")
        self.assertEqual(page.clicks, 0)

    def test_fails_network_intent_on_non_200(self):
        page = _FakePage(http_status=500)
        res = governed_browser_action(
            page, _snap(), lambda: False, lambda: 5, lambda: False, lambda: True, expected_url_glob="**/submit"
        )
        self.assertEqual(res["status"], "FAILED_NETWORK_INTENT")
        self.assertEqual(res["http_status"], 500)
        self.assertEqual(res["verification"], "V1")

    def test_v1_unverified_when_postcondition_stays_false(self):
        page = _FakePage()
        res = governed_browser_action(
            page, _snap(), lambda: False, lambda: 5, lambda: False, lambda: False, post_timeout_s=0.05
        )
        self.assertEqual(res["status"], "V1_UNVERIFIED")
        self.assertEqual(res["verification"], "V1")


if __name__ == "__main__":
    unittest.main()
