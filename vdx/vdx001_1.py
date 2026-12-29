"""
VDX-001.1 - Veklom Digital Exoskeleton, hardened experimental runtime (Windows)

Corrections over VDX-001 (each maps to the review's "critical issues" table):
  1  Mandatory state-epoch check + fresh re-resolution of the target before acting
  2  Capability-based authorization (default DENY), keyword check kept only as an
     extra escalation layer
  3  Action-specific postconditions; a random UI change is NEVER counted as success;
     new error/warning dialogs fail the action; no postcondition => UNVERIFIED
  4  Receipt ledger survives restarts: chain is re-validated on start-up
  5  Identity reconciliation: stable key (process, window class, automation id,
     type, ancestor path) + fallback matching by type/label/nearest position
  6  Sensor-health report: every traversal error is counted and surfaced
  7  Verification polls until the postcondition holds or a timeout expires
  8  Every element is bound to its own top-level window; actions and checks run
     against that window, not whatever is in the foreground
  9  Overlay is click-through, non-activating and hidden from Alt-Tab
 10  Per-monitor DPI awareness, physical-pixel coordinates, normalized positions
 +   Emergency stop: create a file named VDX_STOP next to this script (or type
     'stop') and every action is refused until it is removed

Setup:  pip install uiautomation      Run:  python vdx001_1.py
Tests:  python test_vdx001_1.py   (pure logic, runs on any OS)
"""
import ctypes, hashlib, json, os, sys, time

IS_WIN = sys.platform == "win32"
HERE = os.path.dirname(os.path.abspath(__file__))
RECEIPTS = os.path.join(HERE, "vdx_receipts.jsonl")
POLICY_FILE = os.path.join(HERE, "vdx_policy.json")
STOP_FILE = os.path.join(HERE, "VDX_STOP")
GRID, QUAD_DEPTH, MAX_DEPTH = 12, 11, 25
VERIFY_TIMEOUT = 3.0
INTERACTIVE = {"ButtonControl", "EditControl", "MenuItemControl", "CheckBoxControl",
               "RadioButtonControl", "ComboBoxControl", "HyperlinkControl",
               "ListItemControl", "TabItemControl", "TreeItemControl", "SplitButtonControl",
               "DocumentControl"}
RISKY_WORDS = ("delete", "remove", "send", "pay", "purchase", "buy", "submit", "format",
               "uninstall", "sign out", "publish", "transfer", "erase", "overwrite")
ERROR_WORDS = ("error", "failed", "warning", "cannot", "can't", "not responding", "denied")

# ======================= pure logic (TESTED-OFFLINE) =======================
def grid_cell(x, y, m):
    l, t, r, b = m
    c = min(GRID - 1, max(0, int((x - l) * GRID / max(1, r - l))))
    rw = min(GRID - 1, max(0, int((y - t) * GRID / max(1, b - t))))
    return f"R{rw+1:02d}{c+1:02d}"

def normalize(x, y, m):
    l, t, r, b = m
    return [round((x - l) / max(1, r - l), 4), round((y - t) / max(1, b - t), 4)]

def quad_encode(x, y, m, depth=QUAD_DEPTH):
    l, t, r, b = m; out = []
    for _ in range(depth):
        mx, my = (l + r) / 2, (t + b) / 2
        out.append(str((1 if x >= mx else 0) + (2 if y >= my else 0)))
        l, r = (mx, r) if x >= mx else (l, mx)
        t, b = (my, b) if y >= my else (t, my)
    return "".join(out)

def quad_decode(code, m):
    l, t, r, b = m
    for ch in code:
        q = int(ch); mx, my = (l + r) / 2, (t + b) / 2
        l, r = (mx, r) if q & 1 else (l, mx)
        t, b = (my, b) if q & 2 else (t, my)
    return int((l + r) / 2), int((t + b) / 2)

def reconcile(prev, observed):
    """Match freshly observed elements to previous IDs.
    prev: {eid: rec}; observed: list of rec (no id). Returns list of (eid|None, rec).
    Pass 1: exact stable key. Pass 2: same window+type+label, nearest centre (<80px)."""
    by_key = {r["key"]: e for e, r in prev.items()}
    used, out, pending = set(), [], []
    for rec in observed:
        e = by_key.get(rec["key"])
        if e is not None and e not in used:
            used.add(e); out.append((e, rec))
        else:
            pending.append(rec)
    for rec in pending:
        best, bd = None, 80 ** 2
        for e, p in prev.items():
            if e in used or p["hwnd"] != rec["hwnd"] or p["type"] != rec["type"] or p["label"] != rec["label"]:
                continue
            d = (p["center"][0] - rec["center"][0]) ** 2 + (p["center"][1] - rec["center"][1]) ** 2
            if d < bd:
                best, bd = e, d
        if best is not None:
            used.add(best)
        out.append((best, rec))
    return out

DEFAULT_POLICY = {
    "_note": "Default DENY. A rule grants ops on control types, optionally limited to processes. "
             "'approval': true forces a human yes/no. Edit to fit your machine.",
    "rules": [
        {"ops": ["focus"], "types": ["*"], "processes": ["*"], "approval": False},
        {"ops": ["type"], "types": ["Edit", "Document", "ComboBox"],
         "processes": ["notepad.exe"], "approval": False},
        {"ops": ["invoke"], "types": ["Button", "MenuItem", "TabItem", "CheckBox",
                                       "RadioButton", "ListItem", "TreeItem", "SplitButton"],
         "processes": ["notepad.exe", "calc.exe", "CalculatorApp.exe"], "approval": False},
        {"ops": ["invoke", "type"], "types": ["*"], "processes": ["*"], "approval": True},
        {"ops": ["click"], "types": ["*"], "processes": ["*"], "approval": True}
    ],
    "deny_processes": ["lsass.exe", "consent.exe", "winlogon.exe", "credentialuibroker.exe"]
}

def authorize(op, rec, policy):
    """Returns (decision, reason). decision in ALLOW / ESCALATE / BLOCK."""
    proc = rec.get("process", "").lower()
    if proc in [p.lower() for p in policy.get("deny_processes", [])]:
        return "BLOCK", f"process {proc} is on the deny list"
    if not rec.get("enabled", False):
        return "BLOCK", "target is disabled"
    for i, r in enumerate(policy.get("rules", [])):
        if op not in r["ops"]:
            continue
        if "*" not in r["types"] and rec["type"] not in r["types"]:
            continue
        if "*" not in r["processes"] and proc not in [p.lower() for p in r["processes"]]:
            continue
        risky = any(w in rec.get("label", "").lower() for w in RISKY_WORDS)
        if r.get("approval") or risky:
            return "ESCALATE", f"rule {i}" + (" + risky label" if risky else " requires approval")
        return "ALLOW", f"capability rule {i}"
    return "BLOCK", "no capability grants this operation (default deny)"

def seal(receipt, prev_hash):
    body = dict(receipt, prev_hash=prev_hash)
    body.pop("hash", None)
    h = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
    body["hash"] = h
    return body

def validate_ledger(path):
    """Returns (ok, last_hash, count, problem)."""
    prev, n = "0" * 64, 0
    if not os.path.exists(path):
        return True, prev, 0, None
    with open(path, encoding="utf-8") as f:
        for n, line in enumerate(f, 1):
            try:
                r = json.loads(line)
            except ValueError:
                return False, prev, n, f"line {n} is not valid JSON"
            if r.get("prev_hash") != prev:
                return False, prev, n, f"line {n} does not link to line {n-1}"
            if seal(r, prev)["hash"] != r.get("hash"):
                return False, prev, n, f"line {n} was altered"
            prev = r["hash"]
    return True, prev, n, None

def check_postcondition(post, ctx):
    """post: dict describing the expected outcome. ctx: callables/values from the live
    system. Returns True / False / None (None = cannot tell yet)."""
    kind = post.get("kind")
    if kind == "value_equals":
        v = ctx["value"]()
        return None if v is None else v == post["value"]
    if kind == "toggle_is":
        v = ctx["toggle"]()
        return None if v is None else v == post["state"]
    if kind == "element_gone":
        return not ctx["exists"]()
    if kind == "window_title_contains":
        t = ctx["title"]()
        return None if t is None else post["text"].lower() in t.lower()
    if kind == "new_window_title_contains":
        return any(post["text"].lower() in t.lower() for t in ctx["new_windows"]())
    if kind == "file_exists":
        p = post["path"]
        return os.path.exists(p) and os.path.getmtime(p) >= ctx["started"]
    if kind == "focused":
        return ctx["focused"]()
    raise ValueError(f"unknown postcondition {kind}")

def default_postcondition(op, text):
    if op == "type":
        return {"kind": "value_equals", "value": text}
    if op == "focus":
        return {"kind": "focused"}
    return None

# ======================= Windows layer =======================
if IS_WIN:
    from ctypes import wintypes
    try:
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        try: ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception: pass
    try:
        import uiautomation as auto
    except ImportError:
        auto = None

    def monitors():
        mons = []
        CB = ctypes.WINFUNCTYPE(ctypes.c_int, wintypes.HMONITOR, wintypes.HDC,
                                ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)
        def cb(h, dc, r, lp):
            rc = r.contents; mons.append((rc.left, rc.top, rc.right, rc.bottom)); return 1
        cbf = CB(cb)
        ctypes.windll.user32.EnumDisplayMonitors(0, 0, cbf, 0)
        return mons or [(0, 0, 1920, 1080)]

    def process_name(pid):
        h = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)
        if not h: return ""
        try:
            buf = ctypes.create_unicode_buffer(260); n = wintypes.DWORD(260)
            if ctypes.windll.kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)):
                return os.path.basename(buf.value).lower()
            return ""
        finally:
            ctypes.windll.kernel32.CloseHandle(h)

    def top_level_windows():
        out = []
        CB = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
        def cb(h, lp):
            if ctypes.windll.user32.IsWindowVisible(h): out.append(h)
            return True
        cbf = CB(cb)
        ctypes.windll.user32.EnumWindows(cbf, 0)
        return out

    def window_title(hwnd):
        buf = ctypes.create_unicode_buffer(512)
        ctypes.windll.user32.GetWindowTextW(hwnd, buf, 512)
        return buf.value
else:
    auto = None

def monitor_of(x, y, mons):
    for i, m in enumerate(mons):
        if m[0] <= x < m[2] and m[1] <= y < m[3]:
            return i, m
    return 0, mons[0]

class Exoskeleton:
    def __init__(self):
        if not os.path.exists(POLICY_FILE):
            with open(POLICY_FILE, "w", encoding="utf-8") as f: json.dump(DEFAULT_POLICY, f, indent=2)
        with open(POLICY_FILE, encoding="utf-8") as f: self.policy = json.load(f)
        ok, self.prev_hash, n, problem = validate_ledger(RECEIPTS)
        self.ledger_ok = ok
        self.ledger_msg = f"ledger: {n} receipts, " + ("chain intact" if ok else f"BROKEN - {problem}")
        self.epoch = 0
        self.elements, self.controls = {}, {}
        self.windows = {}
        self.next_eid = 1
        self.health = {}
        self.stopped = False

    def _walk(self, top, hwnd, proc, wnum, mons, health):
        cls = getattr(top, "ClassName", "") or ""
        found = []
        stack = [(top, 0, "0")]
        while stack:
            c, d, path = stack.pop()
            try:
                if c.ControlTypeName in INTERACTIVE and not c.IsOffscreen:
                    rc = c.BoundingRectangle
                    if rc.right > rc.left and rc.bottom > rc.top:
                        cx, cy = (rc.left + rc.right) // 2, (rc.top + rc.bottom) // 2
                        mi, m = monitor_of(cx, cy, mons)
                        typ = c.ControlTypeName.replace("Control", "")
                        label = (c.Name or c.AutomationId or "")[:80]
                        found.append({
                            "key": "|".join([proc, cls, c.AutomationId or "", typ,
                                             label if not c.AutomationId else "", path]),
                            "hwnd": hwnd, "process": proc, "type": typ, "label": label,
                            "enabled": bool(c.IsEnabled), "center": [cx, cy],
                            "norm": normalize(cx, cy, m), "monitor": mi + 1,
                            "region": grid_cell(cx, cy, m), "quad": quad_encode(cx, cy, m),
                            "rect": [rc.left, rc.top, rc.right, rc.bottom], "window": wnum,
                            "_ctrl": c})
                if d < MAX_DEPTH:
                    for i, ch in enumerate(c.GetChildren()):
                        stack.append((ch, d + 1, f"{path}.{i}"))
            except Exception as e:
                health["errors"] += 1
                health["last_error"] = f"{type(e).__name__}: {e}"[:160]
        return found

    def sense(self, hwnds=None):
        if auto is None:
            raise RuntimeError("Windows + 'pip install uiautomation' required")
        mons = monitors()
        if hwnds is None:
            hwnds = [ctypes.windll.user32.GetForegroundWindow()]
        t0 = time.perf_counter()
        health = {"windows": 0, "elements": 0, "errors": 0, "last_error": None}
        observed = []
        for hwnd in hwnds:
            try:
                top = auto.ControlFromHandle(hwnd)
                pid = wintypes.DWORD()
                ctypes.windll.user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                proc = process_name(pid.value)
            except Exception as e:
                health["errors"] += 1; health["last_error"] = str(e)[:160]; continue
            wnum = self.windows.setdefault(hwnd, len(self.windows) + 1)
            observed += self._walk(top, hwnd, proc, wnum, mons, health)
            health["windows"] += 1
        scanned = set(hwnds)
        prev_here = {e: r for e, r in self.elements.items() if r["hwnd"] in scanned}
        new_here = {}
        for eid, rec in reconcile(prev_here, observed):
            if eid is None:
                eid = self.next_eid; self.next_eid += 1
            self.controls[eid] = rec.pop("_ctrl")
            rec["id"] = eid
            rec["address"] = f"D01.M{rec['monitor']:02d}.W{rec['window']:03d}.{rec['region']}.E{eid:03d}"
            new_here[eid] = rec
        delta = {"added": [], "removed": [], "changed": []}
        for eid, rec in new_here.items():
            old = prev_here.get(eid)
            if old is None: delta["added"].append(eid)
            else:
                ch = {k: rec[k] for k in ("enabled", "label", "center") if rec[k] != old[k]}
                if ch: delta["changed"].append({"id": eid, **ch})
        delta["removed"] = [e for e in prev_here if e not in new_here]
        for e in delta["removed"]:
            self.elements.pop(e, None); self.controls.pop(e, None)
        self.elements.update(new_here)
        if any(delta.values()): self.epoch += 1
        health["elements"] = len(new_here)
        health["ms"] = round((time.perf_counter() - t0) * 1000)
        self.health = health
        return {"epoch": self.epoch, "health": health, **delta}

    def act(self, op, eid, epoch, text=None, post=None):
        rec = self.elements.get(eid)
        receipt = {"ts": time.time(), "op": op, "target": eid, "epoch_claimed": epoch,
                   "address": rec["address"] if rec else None,
                   "label": rec["label"] if rec else None, "text_len": len(text or "")}
        def done(outcome, reason, **kw):
            receipt.update(outcome=outcome, reason=reason, **kw)
            r = seal(receipt, self.prev_hash)
            with open(RECEIPTS, "a", encoding="utf-8") as f: f.write(json.dumps(r) + "\n")
            self.prev_hash = r["hash"]
            return r
        if self.stopped or os.path.exists(STOP_FILE):
            return done("BLOCK", "emergency stop is active")
        if not self.ledger_ok:
            return done("BLOCK", "receipt ledger is broken; fix or archive it first")
        if rec is None:
            return done("BLOCK", "unknown or removed target")
        if epoch != self.epoch:
            return done("BLOCK", f"stale command: epoch {epoch} but state is {self.epoch}")
        hwnd = rec["hwnd"]
        d = self.sense([hwnd])
        rec = self.elements.get(eid)
        if rec is None:
            return done("BLOCK", "target vanished on fresh re-resolution")
        if d["changed"] and any(c["id"] == eid for c in d["changed"]):
            return done("BLOCK", "target changed on fresh re-resolution; re-plan")
        decision, why = authorize(op, rec, self.policy)
        if decision == "BLOCK":
            return done("BLOCK", why)
        if decision == "ESCALATE":
            ans = input(f"  APPROVAL ({why}): {op} '{rec['label']}' in {rec['process']}? [y/N] ")
            if ans.strip().lower() != "y":
                return done("DENIED", "human declined")
        post = post or default_postcondition(op, text)
        c = self.controls[eid]
        before_windows = set(top_level_windows())
        started = time.time()
        try:
            if op == "invoke":
                try: c.GetInvokePattern().Invoke(); method = "UIA Invoke"
                except Exception:
                    try: c.GetTogglePattern().Toggle(); method = "UIA Toggle"
                    except Exception: c.GetSelectionItemPattern().Select(); method = "UIA Select"
            elif op == "type":
                try: c.GetValuePattern().SetValue(text or ""); method = "UIA SetValue"
                except Exception:
                    c.SetFocus(); auto.SendKeys(text or "", waitTime=0); method = "keyboard"
            elif op == "focus":
                c.SetFocus(); method = "UIA SetFocus"
            elif op == "click":
                auto.Click(*rec["center"]); method = "mouse fallback"
            else:
                return done("BLOCK", f"unsupported op {op}")
        except Exception as e:
            return done("FAILED", f"execution error: {e}")

        def new_windows():
            return [window_title(h) for h in set(top_level_windows()) - before_windows]
        def val():
            try: return c.GetValuePattern().Value
            except Exception: return None
        def tog():
            try: return int(c.GetTogglePattern().ToggleState)
            except Exception: return None
        def exists():
            try: return bool(c.Exists(0, 0))
            except Exception: return False
        def focused():
            try: return bool(c.HasKeyboardFocus)
            except Exception: return False
        ctx = {"value": val, "toggle": tog, "exists": exists, "focused": focused,
               "title": lambda: window_title(hwnd), "new_windows": new_windows, "started": started}
        verdict, err_dialog, deadline = None, None, time.time() + VERIFY_TIMEOUT
        while time.time() < deadline:
            err_dialog = next((t for t in new_windows() if any(w in t.lower() for w in ERROR_WORDS)), None)
            if err_dialog: verdict = False; break
            if post is None: time.sleep(0.25); continue
            verdict = check_postcondition(post, ctx)
            if verdict: break
            time.sleep(0.15)
        self.sense([hwnd])
        if err_dialog:
            return done("FAILED", f"error dialog appeared: {err_dialog}", method=method, epoch_after=self.epoch)
        if post is None:
            return done("UNVERIFIED", "executed; no postcondition given, success not claimed",
                        method=method, epoch_after=self.epoch)
        return done("VERIFIED" if verdict else "FAILED",
                    f"postcondition {post['kind']} " + ("held" if verdict else "not met within timeout"),
                    method=method, postcondition=post, epoch_after=self.epoch)

def show_overlay(exo, seconds=8):
    import tkinter as tk
    mons = monitors()
    L, T = min(m[0] for m in mons), min(m[1] for m in mons)
    R, B = max(m[2] for m in mons), max(m[3] for m in mons)
    root = tk.Tk(); root.overrideredirect(True); root.attributes("-topmost", True)
    root.geometry(f"{R-L}x{B-T}+{L}+{T}"); root.config(bg="magenta")
    root.attributes("-transparentcolor", "magenta")
    cv = tk.Canvas(root, bg="magenta", highlightthickness=0); cv.pack(fill="both", expand=True)
    root.update_idletasks()
    hwnd = ctypes.windll.user32.GetParent(root.winfo_id())
    GWL_EXSTYLE = -20
    style = ctypes.windll.user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
    style |= 0x80000 | 0x20 | 0x08000000 | 0x80
    ctypes.windll.user32.SetWindowLongW(hwnd, GWL_EXSTYLE, style)
    for (ml, mt, mr, mb) in mons:
        for i in range(1, GRID):
            x = ml + (mr - ml) * i // GRID - L; y = mt + (mb - mt) * i // GRID - T
            cv.create_line(x, mt - T, x, mb - T, fill="#00aaff", dash=(2, 6))
            cv.create_line(ml - L, y, mr - L, y, fill="#00aaff", dash=(2, 6))
    for r in exo.elements.values():
        l, t, rr, b = r["rect"]; col = "#00ff66" if r["enabled"] else "#ff4444"
        cv.create_rectangle(l - L, t - T, rr - L, b - T, outline=col, width=2)
        cv.create_text(l - L + 2, t - T - 7, text=f"E{r['id']:03d}", fill=col, anchor="w",
                       font=("Consolas", 9, "bold"))
    root.after(seconds * 1000, root.destroy); root.mainloop()

HELP = """commands (every action needs the current epoch number shown by 'sense'):
  sense                        3 s to focus a window, then scan it
  health                       sensor health of last scan
  list [filter]                list elements
  show [seconds]               click-through overlay of grid + IDs
  invoke <epoch> <id> [post]   post examples:  gone | title:Saved | newwin:Save As
                                               file:C:\\path\\x.txt | toggle:1
  type <epoch> <id> <text>     verified by reading the value back
  focus <epoch> <id>
  click <epoch> <id>           mouse fallback, always needs approval
  quad <id>                    quadtree address + decoded point
  ledger                       re-validate receipt chain
  stop / resume                emergency stop on/off
  quit"""

def parse_post(s):
    if not s: return None
    if s == "gone": return {"kind": "element_gone"}
    k, _, v = s.partition(":")
    return {"title": {"kind": "window_title_contains", "text": v},
            "newwin": {"kind": "new_window_title_contains", "text": v},
            "file": {"kind": "file_exists", "path": v},
            "toggle": {"kind": "toggle_is", "state": int(v or 1)}}.get(k)

def main():
    if not IS_WIN or auto is None:
        sys.exit("Needs Windows and:  pip install uiautomation")
    exo = Exoskeleton()
    print("VDX-001.1 ready.", exo.ledger_msg, "\n" + HELP)
    while True:
        try: line = input(f"vdx[e{exo.epoch}]> ").strip()
        except (EOFError, KeyboardInterrupt): break
        if not line: continue
        p = line.split(" ", 3); cmd = p[0]
        try:
            if cmd == "quit": break
            elif cmd == "sense":
                print("  focus the target window..."); time.sleep(3)
                d = exo.sense(); h = d["health"]
                print(f"  epoch {d['epoch']}  +{len(d['added'])} -{len(d['removed'])} ~{len(d['changed'])}"
                      f"  {h['elements']} elements, {h['ms']} ms, {h['errors']} sensor errors")
            elif cmd == "health": print(json.dumps(exo.health, indent=2))
            elif cmd == "list":
                f = (p[1] if len(p) > 1 else "").lower()
                for r in exo.elements.values():
                    if f in (r["label"] + r["type"] + r["process"]).lower():
                        print(f"  {r['address']}  {r['type']:<10} {'on ' if r['enabled'] else 'off'} "
                              f"{r['process']:<16} {r['label']}")
            elif cmd == "show": show_overlay(exo, int(p[1]) if len(p) > 1 else 8)
            elif cmd == "quad":
                r = exo.elements[int(p[1])]; m = monitor_of(*r["center"], monitors())[1]
                print(f"  {r['quad']} -> {quad_decode(r['quad'], m)} (actual {r['center']}, norm {r['norm']})")
            elif cmd in ("invoke", "focus", "click"):
                post = parse_post(p[3]) if len(p) > 3 else None
                print(json.dumps(exo.act(cmd, int(p[2]), int(p[1]), post=post), indent=2))
            elif cmd == "type":
                print(json.dumps(exo.act("type", int(p[2]), int(p[1]), text=p[3] if len(p) > 3 else ""), indent=2))
            elif cmd == "ledger":
                ok, _, n, prob = validate_ledger(RECEIPTS); print(f"  {n} receipts, ", "intact" if ok else prob)
            elif cmd == "stop": exo.stopped = True; print("  EMERGENCY STOP ON")
            elif cmd == "resume": exo.stopped = False; print("  stop released (VDX_STOP file still wins)")
            else: print(HELP)
        except Exception as e:
            print("  error:", e)

if __name__ == "__main__":
    main()
