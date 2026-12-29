"""Offline tests for the pure logic of VDX-001.2 (no Windows needed)."""
import json, os, shutil, tempfile, threading, unittest
import vdx001_2 as v

M = (0, 0, 1920, 1080)
def rec(**k):
    base = {"key": "k", "hwnd": 1, "type": "Button", "label": "OK", "center": [100, 100],
            "enabled": True, "process": "notepad.exe"}
    base.update(k); return base

class Spatial(unittest.TestCase):
    def test_quad_roundtrip_1080p(self):
        for x in range(0, 1920, 37):
            for y in range(0, 1080, 41):
                dx, dy = v.quad_decode(v.quad_encode(x, y, M), M)
                self.assertLessEqual(abs(dx - x), 1); self.assertLessEqual(abs(dy - y), 1)
    def test_adaptive_depth(self):
        for (w, h), d in {(1920, 1080): 11, (2560, 1440): 12, (3840, 2160): 12,
                          (5120, 2880): 13, (7680, 4320): 13}.items():
            self.assertEqual(v.quad_depth((0, 0, w, h)), d)
    def test_roundtrip_4k_and_8k(self):
        for m in [(0, 0, 3840, 2160), (0, 0, 7680, 4320)]:
            for x in range(0, m[2], 311):
                for y in range(0, m[3], 277):
                    dx, dy = v.quad_decode(v.quad_encode(x, y, m), m)
                    self.assertLessEqual(abs(dx - x), 1); self.assertLessEqual(abs(dy - y), 1)
    def test_negative_monitor_coordinates(self):
        m = (-2560, -300, 0, 1140)
        self.assertEqual(v.grid_cell(-2560, -300, m), "R0101")
        self.assertEqual(v.normalize(-1280, 420, m), [0.5, 0.5])
        dx, dy = v.quad_decode(v.quad_encode(-1000, 77, m), m)
        self.assertLessEqual(abs(dx + 1000), 1); self.assertLessEqual(abs(dy - 77), 1)
        self.assertEqual(v.monitor_of(-5, 10, [M, m])[0], 1)
    def test_invalid_quad_rejected(self):
        for bad in ["", "0124", "abc", "3 1"]:
            with self.assertRaises(ValueError): v.quad_decode(bad, M)
    def test_invalid_monitor_rejected(self):
        with self.assertRaises(ValueError): v.quad_depth((0, 0, 0, 1080))
    def test_grid_corners(self):
        self.assertEqual(v.grid_cell(0, 0, M), "R0101")
        self.assertEqual(v.grid_cell(1919, 1079, M), "R1212")

class Identity(unittest.TestCase):
    def test_exact_key_kept(self):
        e, _, c = v.reconcile({7: rec(key="a")}, [rec(key="a", center=[500, 500])])[0]
        self.assertEqual((e, c), (7, "exact"))
    def test_recreated_control_is_uncertain_not_exact(self):
        e, _, c = v.reconcile({7: rec(key="old")}, [rec(key="new", center=[110, 105])])[0]
        self.assertEqual((e, c), (7, "uncertain"))
    def test_far_lookalike_is_new(self):
        e, _, c = v.reconcile({7: rec(key="old")}, [rec(key="new", center=[900, 900])])[0]
        self.assertEqual((e, c), (None, "new"))
    def test_duplicate_keys_are_ambiguous(self):
        out = v.reconcile({7: rec(key="a")}, [rec(key="a"), rec(key="a", center=[300, 300])])
        self.assertTrue(all(c == "ambiguous" and e is None for e, _, c in out))
    def test_cross_window_key_collision(self):
        e, _, c = v.reconcile({7: rec(key="a", hwnd=1)}, [rec(key="a", hwnd=2)])[0]
        self.assertNotEqual(e, 7)
    def test_two_equal_candidates_ambiguous(self):
        prev = {7: rec(key="x", center=[100, 100]), 8: rec(key="y", center=[120, 100])}
        e, _, c = v.reconcile(prev, [rec(key="z", center=[110, 100])])[0]
        self.assertEqual((e, c), (None, "ambiguous"))
    def test_no_double_assignment(self):
        out = v.reconcile({7: rec(key="old")}, [rec(key="n1"), rec(key="n2", center=[160, 160])])
        self.assertEqual(sorted(e for e, _, _ in out if e), [7])

class Fence(unittest.TestCase):
    S = {"hwnd": 1, "process": "notepad.exe", "type": "Button", "label": "OK",
         "enabled": True, "center": [1, 1]}
    def cur(self, **k): d = dict(self.S, confidence="exact"); d.update(k); return d
    def test_clean_passes(self):
        self.assertIsNone(v.fence(self.S, self.cur(), 5, 5, False))
    def test_stop_during_approval(self):
        self.assertIn("stop", v.fence(self.S, self.cur(), 5, 5, True))
    def test_state_changed_during_approval(self):
        self.assertIn("epoch", v.fence(self.S, self.cur(), 6, 5, False))
    def test_process_identity_change(self):
        self.assertIn("process", v.fence(self.S, self.cur(process="evil.exe"), 5, 5, False))
    def test_uncertain_identity_blocked(self):
        self.assertIn("uncertain", v.fence(self.S, self.cur(confidence="uncertain"), 5, 5, False))
    def test_target_gone(self):
        self.assertIn("vanished", v.fence(self.S, None, 5, 5, False))

class Policy(unittest.TestCase):
    P = v.DEFAULT_POLICY
    def test_default_deny(self):          self.assertEqual(v.authorize("explode", rec(), self.P)[0], "BLOCK")
    def test_allowed_capability(self):    self.assertEqual(v.authorize("invoke", rec(), self.P)[0], "ALLOW")
    def test_unknown_process(self):       self.assertEqual(v.authorize("invoke", rec(process="chrome.exe"), self.P)[0], "ESCALATE")
    def test_risky_label(self):           self.assertEqual(v.authorize("invoke", rec(label="Delete all"), self.P)[0], "ESCALATE")
    def test_disabled(self):              self.assertEqual(v.authorize("invoke", rec(enabled=False), self.P)[0], "BLOCK")
    def test_deny_process(self):          self.assertEqual(v.authorize("focus", rec(process="lsass.exe"), self.P)[0], "BLOCK")
    def test_click_escalates(self):       self.assertEqual(v.authorize("click", rec(), self.P)[0], "ESCALATE")
    def test_first_match_wins(self):
        P = {"rules": [{"ops": ["invoke"], "types": ["*"], "processes": ["*"], "approval": True},
                       {"ops": ["invoke"], "types": ["*"], "processes": ["*"], "approval": False}]}
        self.assertEqual(v.authorize("invoke", rec(), P)[0], "ESCALATE")

class Ledger(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(); self.p = os.path.join(self.d, "l.jsonl")
    def tearDown(self): shutil.rmtree(self.d)
    def write(self, n, key=None):
        for i in range(n): v.append_receipt(self.p, {"i": i}, "s1", key)
    def lines(self):
        with open(self.p) as f: return f.read().splitlines()
    def put(self, lines):
        with open(self.p, "w") as f: f.write("\n".join(lines) + ("\n" if lines else ""))
    def test_chain_survives_restart(self):
        self.write(5); ok, _, n, _ = v.validate_ledger(self.p)
        self.assertTrue(ok); self.assertEqual(n, 5)
        self.write(1); self.assertEqual(v.validate_ledger(self.p)[2], 6)
    def test_tamper_detected(self):
        self.write(5); L = self.lines(); r = json.loads(L[2]); r["i"] = 99; L[2] = json.dumps(r)
        self.put(L); self.assertFalse(v.validate_ledger(self.p)[0])
    def test_middle_deletion_detected(self):
        self.write(5); L = self.lines(); del L[1]; self.put(L)
        self.assertFalse(v.validate_ledger(self.p)[0])
    def test_trailing_truncation_detected(self):
        self.write(5); self.put(self.lines()[:3])
        ok, _, _, why = v.validate_ledger(self.p)
        self.assertFalse(ok); self.assertIn("truncated", why)
    def test_invalid_records(self):
        self.write(2); self.put(self.lines() + ["not json"])
        self.assertFalse(v.validate_ledger(self.p)[0])
        self.put(self.lines()[:2] + ["[1,2]"]); self.assertFalse(v.validate_ledger(self.p)[0])
    def test_signed_checkpoint_needs_key(self):
        self.write(3, key=b"secret")
        self.assertTrue(v.validate_ledger(self.p, b"secret")[0])
        self.assertFalse(v.validate_ledger(self.p, b"wrong")[0])
    def test_writes_refused_on_broken_ledger(self):
        self.write(3); self.put(self.lines()[:1])
        with self.assertRaises(RuntimeError): self.write(1)
    def test_concurrent_writers_keep_one_chain(self):
        ts = [threading.Thread(target=self.write, args=(10,)) for _ in range(4)]
        [t.start() for t in ts]; [t.join() for t in ts]
        ok, _, n, why = v.validate_ledger(self.p)
        self.assertTrue(ok, why); self.assertEqual(n, 40)

class Verification(unittest.TestCase):
    def test_parse_post_all_kinds(self):
        self.assertEqual(v.parse_post("title:Saved")["kind"], "window_title_contains")
        self.assertEqual(v.parse_post("newwin:Save As")["text"], "Save As")
        self.assertEqual(v.parse_post("file:C:\\test.txt")["path"], "C:\\test.txt")
        self.assertEqual(v.parse_post("toggle:1")["state"], 1)
        self.assertEqual(v.parse_post("gone")["kind"], "element_gone")
        self.assertIsNone(v.parse_post(""))
    def test_parse_post_rejects_bad_input(self):
        for bad in ["title:", "toggle:7", "toggle:x", "nonsense:1", "title"]:
            with self.assertRaises(ValueError): v.parse_post(bad)
    def test_random_change_is_not_success(self):
        self.assertIsNone(v.default_postcondition("invoke", None))
        self.assertEqual(v.verification_level(True, None, None, 0), ("V1", "UNVERIFIED"))
    def test_already_satisfied_is_not_attributed(self):
        self.assertEqual(v.verification_level(True, True, True, 0), ("V2", "UNCERTAIN"))
    def test_real_transition_is_v3(self):
        self.assertEqual(v.verification_level(True, False, True, 0), ("V3", "VERIFIED"))
    def test_sensor_failure_during_verification(self):
        self.assertEqual(v.verification_level(True, False, True, 2), ("V1", "UNCERTAIN"))
    def test_not_acknowledged(self):
        self.assertEqual(v.verification_level(False, None, None, 0)[1], "FAILED")
    def test_unrelated_error_dialog_ignored(self):
        wins = [(999, "Error - Other App"), (42, "Saved"), (42, "Save failed")]
        self.assertEqual(v.own_error_dialogs(wins, 42), ["Save failed"])
    def test_verification_path_boundary(self):
        home = os.path.expanduser("~")
        self.assertTrue(v.path_allowed(os.path.join(home, "a.txt"), ["~"]))
        self.assertFalse(v.path_allowed(os.path.join(home + "_evil", "a.txt"), ["~"]))
        with self.assertRaises(PermissionError):
            v.check_postcondition({"kind": "file_exists", "path": "/etc/passwd"},
                                  {"started": 0, "roots": ["~"]})
    def test_file_must_be_fresh(self):
        fd, p = tempfile.mkstemp(dir=os.path.expanduser("~")); os.close(fd)
        try:
            post = {"kind": "file_exists", "path": p}
            self.assertTrue(v.check_postcondition(post, {"started": 0, "roots": ["~"]}))
            self.assertFalse(v.check_postcondition(post, {"started": os.path.getmtime(p) + 10, "roots": ["~"]}))
        finally: os.remove(p)

if __name__ == "__main__":
    unittest.main(verbosity=1)
