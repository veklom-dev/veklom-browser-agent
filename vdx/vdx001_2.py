"""
VDX-001.2 - Veklom Digital Exoskeleton, hardened experimental runtime (Windows)

Changes in 001.2 (from the second review):
  * FIXED  parse_post evaluated int() for every key -> title/newwin/file always crashed
  * Adaptive quadtree depth from monitor size (1080p=11, 4K=12, 5K/8K=13); input validation
  * Identity is not authority: matches carry confidence exact/uncertain/ambiguous;
    only "exact" targets may be acted on
  * Execution fence: stop state, epoch, target, process and confidence re-checked
    AFTER approval and immediately before execution
  * Verification levels V0-V3 (attempted / acknowledged / observed / transition);
    a postcondition already true before the action can never reach V3
  * Error dialogs only count if they belong to the target's own process
  * Sensor errors during verification downgrade the result to UNCERTAIN
  * File postconditions limited to allowed folders (policy "verify_roots")
  * Mouse fallback refuses to click if another control is on top of the target
  * Ledger: sequence numbers, session ids, fsync, cross-process lock, signed
    checkpoint (HMAC if VDX_KEY is set) that detects deleted trailing receipts
"""
import ctypes, hashlib, hmac, json, math, os, sys, threading, time, uuid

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

def grid_cell(x, y, m):
    l, t, r, b = m
    c = min(GRID - 1, max(0, int((x - l) * GRID / max(1, r - l))))
    rw = min(GRID - 1, max(0, int((y - t) * GRID / max(1, b - t))))
    return f"R{rw+1:02d}{c+1:02d}"

def normalize(x, y, m):
    l, t, r, b = m
    return [round((x - l) / max(1, r - l), 4), round((y - t) / max(1, b - t), 4)]

def quad_depth(m):
    w, h = m[2] - m[0], m[3] - m[1]
    if w <= 0 or h <= 0:
        raise ValueError("invalid monitor dimensions")
    return max(1, math.ceil(math.log2(max(w, h))))

def quad_encode(x, y, m, depth=None):
    depth = depth or quad_depth(m)
    l, t, r, b = m; out = []
    for _ in range(depth):
        mx, my = (l + r) / 2, (t + b) / 2
        out.append(str((1 if x >= mx else 0) + (2 if y >= my else 0)))
        l, r = (mx, r) if x >= mx else (l, mx)
        t, b = (my, b) if y >= my else (t, my)
    return "".join(out)

def quad_decode(code, m):
    if not code or any(ch not in "0123" for ch in code):
        raise ValueError("invalid quadtree address")
    l, t, r, b = m
    for ch in code:
        q = int(ch); mx, my = (l + r) / 2, (t + b) / 2
        l, r = (mx, r) if q & 1 else (l, mx)
        t, b = (my, b) if q & 2 else (t, my)
    return int((l + r) / 2), int((t + b) / 2)

def reconcile(prev, observed):
    counts = {}
    for r in observed:
        counts[r["key"]] = counts.get(r["key"], 0) + 1
    by_key = {r["key"]: e for e, r in prev.items()}
    used, out, pending = set(), [], []
    for rec in observed:
        if counts[rec["key"]] > 1:
            out.append((None, rec, "ambiguous")); continue
        e = by_key.get(rec["key"])
        if e is not None and e not in used and prev[e]["hwnd"] == rec["hwnd"]:
            used.add(e); out.append((e, rec, "exact"))
        else:
            pending.append(rec)
    for rec in pending:
        cands = []
        for e, p in prev.items():
            if e in used or p["hwnd"] != rec["hwnd"] or p["type"] != rec["type"] or p["label"] != rec["label"]:
                continue
            d = (p["center"][0] - rec["center"][0]) ** 2 + (p["center"][1] - rec["center"][1]) ** 2
            if d < 80 ** 2:
                cands.append((d, e))
        cands.sort()
        if not cands:
            out.append((None, rec, "new"))
        elif len(cands) > 1 and cands[1][0] - cands[0][0] < 15 ** 2:
            out.append((None, rec, "ambiguous"))
        else:
            used.add(cands[0][1]); out.append((cands[0][1], rec, "uncertain"))
    return out

def fence(snapshot, current, epoch_now, epoch_expected, stopped):
    if stopped:
        return "emergency stop became active"
    if current is None:
        return "target vanished before execution"
    if epoch_now != epoch_expected:
        return f"state moved from epoch {epoch_expected} to {epoch_now} before execution"
    if current.get("confidence") != "exact":
        return f"target identity is {current.get('confidence')}, not exact"
    for k in ("hwnd", "process", "type", "label", "enabled", "center"):
        if snapshot.get(k) != current.get(k):
            return f"target {k} changed before execution"
    return None

def verification_level(acknowledged, pre, post_result, sensor_errors):
    if not acknowledged:
        return "V0", "FAILED"
    if sensor_errors:
        return "V1", "UNCERTAIN"
    if post_result is None:
        return "V1", "UNVERIFIED"
    if post_result is False:
        return "V1", "FAILED"
    if pre is True:
        return "V2", "UNCERTAIN"
    if pre is None:
        return "V2", "OBSERVED"
    return "V3", "VERIFIED"

def own_error_dialogs(new_windows, target_pid):
    return [t for pid, t in new_windows
            if pid == target_pid and any(w in t.lower() for w in ERROR_WORDS)]

def path_allowed(path, roots):
    p = os.path.normcase(os.path.abspath(path))
    for r in roots:
        r = os.path.normcase(os.path.abspath(os.path.expanduser(r)))
        if p == r or p.startswith(r.rstrip("\\/") + os.sep):
            return True
    return False

DEFAULT_POLICY = {
    "_note": "Default DENY. Rules are checked top to bottom; the FIRST matching rule wins.",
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
    "verify_roots": ["~"],
    "deny_processes": ["lsass.exe", "consent.exe", "winlogon.exe", "credentialuibroker.exe"]
}

def authorize(op, rec, policy):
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

_LOCAL_LOCK = threading.Lock()

def seal(receipt, prev_hash):
    body = dict(receipt, prev_hash=prev_hash)
    body.pop("hash", None)
    h = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
    body["hash"] = h
    return body

def _sign(data, key):
    msg = json.dumps(data, sort_keys=True).encode()
    if key:
        return "hmac:" + hmac.new(key, msg, hashlib.sha256).hexdigest()
    return "sha256:" + hashlib.sha256(msg).hexdigest()

def checkpoint_path(path):
    return path + ".checkpoint.json"

def write_checkpoint(path, seq, last_hash, key=None):
    data = {"seq": seq, "hash": last_hash}
    data["sig"] = _sign({"seq": seq, "hash": last_hash}, key)
    tmp = checkpoint_path(path) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f); f.flush(); os.fsync(f.fileno())
    os.replace(tmp, checkpoint_path(path))

def validate_ledger(path, key=None):
    prev, n = "0" * 64, 0
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            for n, line in enumerate(f, 1):
                try:
                    r = json.loads(line)
                except ValueError:
                    return False, prev, n, f"line {n} is not valid JSON"
                if not isinstance(r, dict):
                    return False, prev, n, f"line {n} is not a receipt"
                if r.get("prev_hash") != prev:
                    return False, prev, n, f"line {n} does not link to line {n-1}"
                if seal(r, prev)["hash"] != r.get("hash"):
                    return False, prev, n, f"line {n} was altered"
                if "seq" in r and r["seq"] != n:
                    return False, prev, n, f"line {n} has sequence {r['seq']}"
                prev = r["hash"]
    cp = checkpoint_path(path)
    if os.path.exists(cp):
        try:
            with open(cp, encoding="utf-8") as f: c = json.load(f)
        except ValueError:
            return False, prev, n, "checkpoint unreadable"
        if c.get("sig") != _sign({"seq": c.get("seq"), "hash": c.get("hash")}, key):
            return False, prev, n, "checkpoint signature invalid"
        if c.get("seq", 0) > n:
            return False, prev, n, f"checkpoint says {c['seq']} receipts, ledger has {n} (truncated)"
        if c.get("seq") == n and c.get("hash") != prev:
            return False, prev, n, "last receipt does not match checkpoint"
    elif n:
        return False, prev, n, "receipts exist but checkpoint is missing"
    return True, prev, n, None

class _FileLock:
    def __init__(self, path, timeout=5.0):
        self.path, self.timeout = path + ".lock", timeout
    def __enter__(self):
        _LOCAL_LOCK.acquire()
        end = time.time() + self.timeout
        while True:
            try:
                self.fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY); return self
            except FileExistsError:
                if time.time() > end:
                    _LOCAL_LOCK.release(); raise TimeoutError("ledger is locked by another writer")
                time.sleep(0.01)
    def __exit__(self, *a):
        os.close(self.fd); os.remove(self.path); _LOCAL_LOCK.release()

def append_receipt(path, receipt, session, key=None):
    with _FileLock(path):
        ok, prev, n, problem = validate_ledger(path, key)
        if not ok:
            raise RuntimeError(f"ledger invalid: {problem}")
        r = seal(dict(receipt, seq=n + 1, session=session), prev)
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(r) + "\n"); f.flush(); os.fsync(f.fileno())
        write_checkpoint(path, n + 1, r["hash"], key)
        return r

def check_postcondition(post, ctx):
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
        if not path_allowed(p, ctx.get("roots", ["~"])):
            raise PermissionError("verification path outside allowed folders")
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

def parse_post(s):
    if not s:
        return None
    if s == "gone":
        return {"kind": "element_gone"}
    k, sep, value = s.partition(":")
    if not sep or not value.strip():
        raise ValueError("invalid postcondition; use gone | title:X | newwin:X | file:PATH | toggle:0/1/2")
    if k == "title":
        return {"kind": "window_title_contains", "text": value}
    if k == "newwin":
        return {"kind": "new_window_title_contains", "text": value}
    if k == "file":
        return {"kind": "file_exists", "path": value}
    if k == "toggle":
        state = int(value)
        if state not in (0, 1, 2):
            raise ValueError("toggle state must be 0, 1 or 2")
        return {"kind": "toggle_is", "state": state}
    raise ValueError(f"unknown postcondition: {k}")

def monitor_of(x, y, mons):
    for i, m in enumerate(mons):
        if m[0] <= x < m[2] and m[1] <= y < m[3]:
            return i, m
    return 0, mons[0]

# ======================= Windows UIA Live Layer =======================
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

    def window_pid(hwnd):
        pid = wintypes.DWORD()
        ctypes.windll.user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        return pid.value

    def window_title(hwnd):
        buf = ctypes.create_unicode_buffer(512)
        ctypes.windll.user32.GetWindowTextW(hwnd, buf, 512)
        return buf.value
else:
    auto = None


class Exoskeleton:
    def __init__(self):
        if not os.path.exists(POLICY_FILE):
            with open(POLICY_FILE, "w", encoding="utf-8") as f: json.dump(DEFAULT_POLICY, f, indent=2)
        with open(POLICY_FILE, encoding="utf-8") as f: self.policy = json.load(f)
        self.key = os.environ.get("VDX_KEY", "").encode() or None
        self.session = uuid.uuid4().hex[:12]
        ok, _, n, problem = validate_ledger(RECEIPTS, self.key)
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
                proc = process_name(window_pid(hwnd))
            except Exception as e:
                health["errors"] += 1; health["last_error"] = str(e)[:160]; continue
            wnum = self.windows.setdefault(hwnd, len(self.windows) + 1)
            observed += self._walk(top, hwnd, proc, wnum, mons, health)
            health["windows"] += 1
        scanned = set(hwnds)
        prev_here = {e: r for e, r in self.elements.items() if r["hwnd"] in scanned}
        new_here = {}
        for eid, rec, conf in reconcile(prev_here, observed):
            if eid is None:
                eid = self.next_eid; self.next_eid += 1
            self.controls[eid] = rec.pop("_ctrl")
            rec["id"] = eid; rec["confidence"] = conf
            rec["address"] = f"D01.M{rec['monitor']:02d}.W{rec['window']:03d}.{rec['region']}.E{eid:03d}"
            new_here[eid] = rec
        delta = {"added": [], "removed": [], "changed": []}
        for eid, rec in new_here.items():
            old = prev_here.get(eid)
            if old is None: delta["added"].append(eid)
            else:
                ch = {k: rec[k] for k in ("enabled", "label", "center", "confidence") if rec.get(k) != old.get(k)}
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
            return append_receipt(RECEIPTS, receipt, self.session, self.key)
        def stop_active():
            return self.stopped or os.path.exists(STOP_FILE)

        if stop_active():
            return done("BLOCK", "emergency stop is active")
        if not self.ledger_ok:
            return done("BLOCK", "receipt ledger is broken; archive it and restart")
        if rec is None:
            return done("BLOCK", "unknown or removed target")
        if epoch != self.epoch:
            return done("BLOCK", f"stale command: epoch {epoch} but state is {self.epoch}")
        hwnd = rec["hwnd"]
        self.sense([hwnd])
        rec = self.elements.get(eid)
        if rec is None:
            return done("BLOCK", "target vanished on fresh re-resolution")
        if rec["confidence"] != "exact":
            return done("BLOCK", f"identity {rec['confidence']}: re-sense and re-plan")
        snapshot = {k: rec[k] for k in ("hwnd", "process", "type", "label", "enabled", "center")}
        epoch_resolved = self.epoch
        decision, why = authorize(op, rec, self.policy)
        if decision == "BLOCK":
            return done("BLOCK", why)
        if decision == "ESCALATE":
            ans = input(f"  APPROVAL ({why}): {op} '{rec['label']}' in {rec['process']}? [y/N] ")
            if ans.strip().lower() != "y":
                return done("DENIED", "human declined")

        self.sense([hwnd])
        problem = fence(snapshot, self.elements.get(eid), self.epoch, epoch_resolved, stop_active())
        if problem:
            return done("BLOCK", f"execution fence: {problem}")

        post = post or default_postcondition(op, text)
        c = self.controls[eid]
        pid = window_pid(hwnd)
        before_windows = set(top_level_windows())
        started = time.time()

        def new_windows():
            return [(window_pid(h), window_title(h)) for h in set(top_level_windows()) - before_windows]
        def val():
            try:
                v = c.GetValuePattern().Value
                if v is not None and v != "":
                    return v
            except Exception:
                pass
            try:
                return c.GetTextPattern().DocumentRange.GetText(-1).rstrip("\r\n")
            except Exception:
                return None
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
               "title": lambda: window_title(hwnd),
               "new_windows": lambda: [t for _, t in new_windows()],
               "started": started, "roots": self.policy.get("verify_roots", ["~"])}
        try:
            pre = check_postcondition(post, ctx) if post else None
        except PermissionError as ex:
            return done("BLOCK", str(ex))

        acknowledged, method = False, None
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
            acknowledged = True
        except Exception as ex:
            lvl, out = verification_level(False, pre, None, 0)
            return done(out, f"execution error: {ex}", level=lvl)

        result, dialogs, deadline = None, [], time.time() + VERIFY_TIMEOUT
        while time.time() < deadline:
            dialogs = own_error_dialogs(new_windows(), pid)
            if dialogs: result = False; break
            if post is None: time.sleep(0.25); continue
            result = check_postcondition(post, ctx)
            if result: break
            time.sleep(0.15)
        if post is not None and result is None:
            result = False
        d = self.sense([hwnd])
        lvl, out = verification_level(acknowledged, pre, result if post else None,
                                      d["health"]["errors"])
        reason = (f"error dialog in target app: {dialogs[0]}" if dialogs else
                  "no postcondition given; success not claimed" if post is None else
                  "postcondition was already true before acting" if pre is True and result else
                  f"postcondition {post['kind']} " + ("held" if result else "not met within timeout"))
        return done(out, reason, level=lvl, method=method, postcondition=post,
                    pre_state=pre, epoch_after=self.epoch)
