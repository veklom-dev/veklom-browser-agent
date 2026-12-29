"""Offline tests for the pure logic of VDX-001.1 (no Windows needed)."""
import json, os, tempfile, unittest
import vdx001_1 as v

M = (0, 0, 1920, 1080)
def rec(**k):
    base = {"key": "k", "hwnd": 1, "type": "Button", "label": "OK", "center": [100, 100],
            "enabled": True, "process": "notepad.exe"}
    base.update(k); return base

class Spatial(unittest.TestCase):
    def test_quad_roundtrip_within_one_pixel(self):
        for x in range(0, 1920, 37):
            for y in range(0, 1080, 41):
                dx, dy = v.quad_decode(v.quad_encode(x, y, M), M)
                self.assertLessEqual(abs(dx - x), 1); self.assertLessEqual(abs(dy - y), 1)
    def test_grid_corners(self):
        self.assertEqual(v.grid_cell(0, 0, M), "R0101")
        self.assertEqual(v.grid_cell(1919, 1079, M), "R1212")
    def test_second_monitor_offset(self):
        m2 = (1920, 0, 3840, 1080)
        self.assertEqual(v.grid_cell(1920, 0, m2), "R0101")
        self.assertEqual(v.normalize(2880, 540, m2), [0.5, 0.5])

class Identity(unittest.TestCase):
    def test_exact_key_kept(self):
        prev = {7: rec(key="a")}
        self.assertEqual(v.reconcile(prev, [rec(key="a", center=[500, 500])])[0][0], 7)
    def test_recreated_control_reconciled_by_position(self):
        prev = {7: rec(key="old")}
        self.assertEqual(v.reconcile(prev, [rec(key="new", center=[110, 105])])[0][0], 7)
    def test_far_away_lookalike_is_new(self):
        prev = {7: rec(key="old")}
        self.assertIsNone(v.reconcile(prev, [rec(key="new", center=[900, 900])])[0][0])
    def test_no_double_assignment(self):
        prev = {7: rec(key="old")}
        out = v.reconcile(prev, [rec(key="n1"), rec(key="n2", center=[101, 101])])
        self.assertEqual(sorted([e for e, _ in out if e]), [7])

class Policy(unittest.TestCase):
    P = v.DEFAULT_POLICY
    def test_default_deny(self):
        self.assertEqual(v.authorize("explode", rec(), self.P)[0], "BLOCK")
    def test_allowed_capability(self):
        self.assertEqual(v.authorize("invoke", rec(), self.P)[0], "ALLOW")
    def test_unknown_process_escalates(self):
        self.assertEqual(v.authorize("invoke", rec(process="chrome.exe"), self.P)[0], "ESCALATE")
    def test_risky_label_escalates_even_if_allowed(self):
        self.assertEqual(v.authorize("invoke", rec(label="Delete all"), self.P)[0], "ESCALATE")
    def test_disabled_blocked(self):
        self.assertEqual(v.authorize("invoke", rec(enabled=False), self.P)[0], "BLOCK")
    def test_deny_process(self):
        self.assertEqual(v.authorize("focus", rec(process="lsass.exe"), self.P)[0], "BLOCK")
    def test_click_always_escalates(self):
        self.assertEqual(v.authorize("click", rec(), self.P)[0], "ESCALATE")

class Ledger(unittest.TestCase):
    def _write(self, n):
        fd, p = tempfile.mkstemp(); os.close(fd); prev = "0" * 64
        with open(p, "w") as f:
            for i in range(n):
                r = v.seal({"i": i}, prev); prev = r["hash"]; f.write(json.dumps(r) + "\n")
        return p, prev
    def test_chain_survives_restart(self):
        p, last = self._write(5)
        ok, h, n, _ = v.validate_ledger(p)
        self.assertTrue(ok); self.assertEqual(h, last); self.assertEqual(n, 5)
    def test_tamper_detected(self):
        p, _ = self._write(5)
        lines = open(p).read().splitlines(); r = json.loads(lines[2]); r["i"] = 99
        lines[2] = json.dumps(r); open(p, "w").write("\n".join(lines) + "\n")
        self.assertFalse(v.validate_ledger(p)[0])
    def test_deleted_line_detected(self):
        p, _ = self._write(5)
        lines = open(p).read().splitlines(); del lines[1]
        open(p, "w").write("\n".join(lines) + "\n")
        self.assertFalse(v.validate_ledger(p)[0])

class Verification(unittest.TestCase):
    def test_random_change_is_not_success(self):
        self.assertIsNone(v.default_postcondition("invoke", None))
    def test_value_equals(self):
        post = v.default_postcondition("type", "hi")
        self.assertTrue(v.check_postcondition(post, {"value": lambda: "hi"}))
        self.assertFalse(v.check_postcondition(post, {"value": lambda: "h"}))
    def test_file_must_be_fresh(self):
        fd, p = tempfile.mkstemp(); os.close(fd)
        post = {"kind": "file_exists", "path": p}
        self.assertTrue(v.check_postcondition(post, {"started": 0}))
        self.assertFalse(v.check_postcondition(post, {"started": os.path.getmtime(p) + 10}))
    def test_new_window(self):
        post = {"kind": "new_window_title_contains", "text": "save as"}
        self.assertTrue(v.check_postcondition(post, {"new_windows": lambda: ["Save As"]}))

if __name__ == "__main__":
    unittest.main(verbosity=2)
