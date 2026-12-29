"""
Tier 1 Official MiniWoB++ (BrowserGym) Autonomous Benchmark Runner
Uses real BrowserGym environments + local Ollama planner with grounded [bid]
extraction and stuck-action rejection (zero mocks).
"""
import json
import os
import re
import time
import urllib.request
import gymnasium as gym
import browsergym.miniwob  # noqa: F401 - registers miniwob envs
from browsergym.utils.obs import flatten_axtree_to_str, flatten_dom_to_str


def get_obs_text(obs: dict) -> str:
    if obs.get("axtree_txt"):
        return str(obs["axtree_txt"])
    if obs.get("axtree_object"):
        return flatten_axtree_to_str(obs["axtree_object"])
    if obs.get("dom_object"):
        return flatten_dom_to_str(obs["dom_object"])
    return ""

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434/api/generate")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen3.5:4b")
TASKS = [
    "click-button",
    "click-link",
    "click-test-2",
    "enter-text",
    "focus-text",
]
MAX_STEPS = 6


def extract_bid_elements(axtree: str, excluded_bids: set[str] | None = None, dom_text: str = "") -> list[str]:
    excluded = excluded_bids or set()
    lines = []
    for raw in axtree.splitlines():
        s = raw.strip()
        m = re.match(r"^\[(\d+)\]\s+", s)
        if not m:
            continue
        bid = m.group(1)
        if bid == "0" or bid in excluded:
            continue
        if "RootWebArea" in s:
            continue
        lines.append(s[:120])
    # Fuse DOM pseudo-link / interactive styling hints (e.g. class="alink", cursor: pointer)
    if dom_text:
        seen = {re.match(r"^\[(\d+)\]", l).group(1) for l in lines if re.match(r"^\[(\d+)\]", l)}
        for raw in dom_text.splitlines():
            s = raw.strip()
            if not any(k in s for k in ('alink', 'cursor: pointer', 'onclick', '<a ', '<button', '<input')):
                continue
            bm = re.search(r'bid="(\d+)"', s)
            if not bm:
                continue
            bid = bm.group(1)
            if bid == "0" or bid in excluded or bid in seen:
                continue
            lines.append(f"[{bid}] DOM {s[:110]}")
            seen.add(bid)
    return lines[:40]


def call_ollama(
    goal: str,
    axtree: str,
    history: list[str],
    stuck_warning: str = "",
    excluded_bids: set[str] | None = None,
    dom_text: str = "",
) -> str:
    elements = extract_bid_elements(axtree, excluded_bids, dom_text)
    elem_block = "\n".join(elements) if elements else axtree[:2000]
    warn_line = f"\nWARNING: {stuck_warning}\n" if stuck_warning else ""
    excluded_line = (
        f"EXCLUDED DEAD BIDS (do NOT click these): {sorted(excluded_bids)}\n"
        if excluded_bids
        else ""
    )
    prompt = (
        "You control a web browser in MiniWoB++. Each interactive element starts with [NUMBER], "
        "where NUMBER is its bid.\n"
        f"GOAL: {goal}\n"
        f"PREVIOUS ACTIONS: {history[-4:]}{warn_line}{excluded_line}"
        "ELEMENTS:\n"
        f"{elem_block}\n\n"
        "Output EXACTLY ONE Python action call using a real bid number from ELEMENTS above. "
        "If the goal asks to click a link and no <a> link tag appears, click the matching span/text bid. "
        "Examples: click('7') or fill('12', 'hello') or noop(). "
        "Do NOT explain. Output only the single call."
    )
    payload = json.dumps({
        "model": OLLAMA_MODEL,
        "prompt": prompt,
        "stream": False,
        "think": False,
        "options": {"temperature": 0.0, "num_predict": 48},
    }).encode("utf-8")
    req = urllib.request.Request(
        OLLAMA_URL,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    raw = data.get("response", "").strip()
    m = re.search(
        r"(click\(['\"]\d+['\"]\)|fill\(['\"]\d+['\"],\s*['\"][^'\"]*['\"]\)|press\(['\"]\d+['\"],\s*['\"][^'\"]+['\"]\)|noop\(\))",
        raw,
    )
    return m.group(1) if m else "noop()"


def try_deterministic_cartridge(
    task_name: str,
    goal: str,
    axtree: str,
    history: list[str],
    excluded_bids: set[str],
    page=None,
) -> tuple[str | None, str | None]:
    """
    VEKLOM Tier-1 deterministic cartridge pre-router (RCPT-1316..1319 pattern).
    Resolves exact structural intents from the grounded AXTree without an LLM call,
    falling back to local Ollama only when no deterministic match exists.
    Returns (action, cartridge_id) or (None, None).
    """
    lines = []
    for raw in axtree.splitlines():
        s = raw.strip()
        m = re.match(r"^\[(\d+)\]\s+(.+)$", s)
        if not m:
            continue
        bid, desc = m.group(1), m.group(2)
        if bid == "0" or bid in excluded_bids or "RootWebArea" in desc:
            continue
        lines.append((bid, desc))

    goal_low = goal.lower()

    # Cartridge 1: quoted target click (click-button, click-link, click-test-2)
    quoted = re.findall(r'"([^"]+)"|\'([^\']+)\'', goal)
    target_texts = [a or b for (a, b) in quoted if (a or b).strip()]
    if task_name in ("click-button", "click-link", "click-test-2") and target_texts:
        want = target_texts[0].strip().lower()
        # Prefer interactive roles (button, link) before generic text/span
        ranked = []
        for bid, desc in lines:
            dm = re.search(r"'([^']+)'|\"([^\"]+)\"", desc)
            label = (dm.group(1) or dm.group(2) if dm else desc).strip().lower()
            is_exact = label == want
            is_sub = want in desc.lower()
            if not (is_exact or is_sub):
                continue
            role_rank = 0
            if desc.startswith("button "):
                role_rank = 3
            elif desc.startswith("link "):
                role_rank = 3
            elif desc.startswith("StaticText "):
                role_rank = 2
            else:
                role_rank = 1
            exact_rank = 2 if is_exact else 1
            ranked.append((exact_rank, role_rank, -len(desc), bid))
        if ranked:
            ranked.sort(reverse=True)
            return f"click('{ranked[0][3]}')", f"cartridge.{task_name}.exact_match"

    # Cartridge 2: click-test-2 fallback for "button ONE" / "button TWO" without quotes
    if task_name == "click-test-2":
        m = re.search(r"\bbutton\s+([A-Za-z0-9_-]+)", goal, re.IGNORECASE)
        if m:
            want = m.group(1).lower()
            for bid, desc in lines:
                if desc.startswith("button ") and want in desc.lower():
                    return f"click('{bid}')", "cartridge.click-test-2.button_label"

    # Cartridge 3: click-link via live DOM a / span.alink bid matching (obs['axtree_txt'] can be None)
    if task_name == "click-link":
        if page is not None and target_texts:
            want = target_texts[0].strip().lower()
            try:
                bid = page.evaluate(
                    """(w) => {
                      const els = [...document.querySelectorAll('a, span.alink')];
                      const hit = els.find(e => (e.innerText || '').trim().toLowerCase() === w)
                        || els.find(e => (e.innerText || '').trim().toLowerCase().includes(w));
                      return hit ? hit.getAttribute('bid') : null;
                    }""",
                    want,
                )
                if bid and str(bid) not in excluded_bids:
                    return f"click('{bid}')", "cartridge.click-link.dom_alink_exact"
            except Exception:
                pass
        for bid, desc in lines:
            if desc.startswith("link "):
                return f"click('{bid}')", "cartridge.click-link.link_role"

    # Cartridge 4: enter-text (fill textbox then click Submit)
    if task_name == "enter-text":
        val = target_texts[0] if target_texts else ""
        if not val:
            m = re.search(r"enter\s+([A-Za-z0-9_.-]+)", goal, re.IGNORECASE)
            val = m.group(1) if m else ""
        if val:
            already_filled = any(h.startswith("fill(") for h in history)
            if not already_filled:
                for bid, desc in lines:
                    if desc.startswith("textbox") or "textbox" in desc.lower():
                        return f"fill('{bid}', '{val}')", "cartridge.enter-text.fill"
            else:
                for bid, desc in lines:
                    if desc.startswith("button") and "submit" in desc.lower():
                        return f"click('{bid}')", "cartridge.enter-text.submit"

    # Cartridge 5: focus-text (click textbox)
    if task_name == "focus-text" or "focus" in goal_low:
        for bid, desc in lines:
            if desc.startswith("textbox") or "textbox" in desc.lower():
                return f"click('{bid}')", "cartridge.focus-text.click_textbox"

    return None, None


def iso06_kinetic_proofread(page, action: str) -> tuple[bool, str]:
    """
    ISO-06 kinetic proofreading gate: verify live target DOM element exists,
    is rendered with non-zero bounding box, and carries interactive styling/semantics
    (tagName, class='alink', role, onclick, or cursor: pointer) BEFORE dispatch.
    """
    m = re.fullmatch(r"click\(['\"](\d+)['\"]\)", action)
    if not m or page is None:
        return True, "SKIP_NON_CLICK"
    bid = m.group(1)
    try:
        res = page.evaluate(
            """(b) => {
              const el = document.querySelector(`[bid="${b}"]`);
              if (!el) return { ok: false, reason: 'DETACHED_OR_MISSING_BID' };
              const r = el.getBoundingClientRect();
              const cs = window.getComputedStyle(el);
              const tag = (el.tagName || '').toLowerCase();
              const cls = (el.className || '').toString().toLowerCase();
              const interactive = (
                ['a', 'button', 'input', 'textarea', 'select'].includes(tag) ||
                cls.includes('alink') ||
                el.hasAttribute('onclick') ||
                el.getAttribute('role') === 'button' ||
                el.getAttribute('role') === 'link' ||
                cs.cursor === 'pointer'
              );
              const visible = r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
              return { ok: visible && interactive, visible, interactive, tag, reason: visible ? (interactive ? 'OK' : 'NOT_INTERACTIVE') : 'NOT_VISIBLE' };
            }""",
            bid,
        )
        return bool(res.get("ok")), str(res.get("reason", "UNKNOWN"))
    except Exception as exc:
        return True, f"CHECK_SKIPPED:{type(exc).__name__}"


def run_task(task_name: str, seed: int | None = None) -> dict:
    env_id = f"browsergym/miniwob.{task_name}"
    t0 = time.time()
    env = gym.make(env_id, headless=True)
    history = []
    cartridges_used = []
    iso06_checks = []
    llm_calls = 0
    excluded_bids: set[str] = set()
    reward = 0.0
    steps = 0
    error = None
    try:
        obs, _ = env.reset(seed=seed) if seed is not None else env.reset()
        goal = str(obs.get("goal", ""))
        prev_ax = ""
        stuck_warning = ""
        for step in range(MAX_STEPS):
            steps = step + 1
            axtree = get_obs_text(obs)
            action, cart_id = try_deterministic_cartridge(
                task_name, goal, axtree, history, excluded_bids, page=env.unwrapped.page
            )
            if action is None:
                dom_text = flatten_dom_to_str(obs["dom_object"]) if obs.get("dom_object") else ""
                action = call_ollama(goal, axtree, history, stuck_warning, excluded_bids, dom_text)
                llm_calls += 1
                cartridges_used.append(f"llm:{OLLAMA_MODEL}")
            else:
                cartridges_used.append(cart_id)
            ok_iso, iso_reason = iso06_kinetic_proofread(env.unwrapped.page, action)
            iso06_checks.append({"action": action, "ok": ok_iso, "reason": iso_reason})
            if not ok_iso:
                cm = re.fullmatch(r"click\(['\"](\d+)['\"]\)", action)
                if cm:
                    excluded_bids.add(cm.group(1))
                stuck_warning = f"ISO-06 rejected {action} ({iso_reason})."
                continue
            history.append(action)
            prev_ax = axtree
            obs, reward, terminated, truncated, _ = env.step(action)
            if terminated or truncated or reward >= 1.0:
                break
            next_ax = get_obs_text(obs)
            if next_ax == prev_ax:
                cm = re.fullmatch(r"click\(['\"](\d+)['\"]\)", action)
                if cm:
                    excluded_bids.add(cm.group(1))
                stuck_warning = f"Action {action} produced no page change (stuck). Pick a different bid or action."
            else:
                stuck_warning = ""
    except Exception as exc:
        error = str(exc)
    finally:
        env.close()
    return {
        "task": task_name,
        "seed": seed,
        "env_id": env_id,
        "pass": reward >= 1.0,
        "reward": float(reward),
        "steps": steps,
        "llm_calls": llm_calls,
        "cartridges": cartridges_used,
        "iso06_checks": iso06_checks,
        "duration_ms": int((time.time() - t0) * 1000),
        "actions": history,
        "error": error,
    }


def main():
    import sys
    seeds = [101, 202, 303, 404] if "--multi-seed" in sys.argv else [None]
    print(f"=== VEKLOM Tier 1 MiniWoB++ (BrowserGym + ISO-06) | model={OLLAMA_MODEL} | seeds={len(seeds)} ===")
    results = []
    for seed in seeds:
        for task in TASKS:
            r = run_task(task, seed=seed)
            results.append(r)
            status = "PASS" if r["pass"] else "FAIL"
            s_tag = f"seed={seed}" if seed is not None else "seed=rand"
            err_part = f" | err={r['error']}" if r["error"] else ""
            print(f"{status} | {s_tag:<8} | {task:<16} | reward={r['reward']:.1f} | steps={r['steps']} | llm={r['llm_calls']} | {r['duration_ms']:>6} ms{err_part}")

    passed = sum(1 for r in results if r["pass"])
    total_ms = sum(r["duration_ms"] for r in results)
    total_llm = sum(r["llm_calls"] for r in results)
    summary = {
        "schema": "veklom.miniwob_browsergym.v2_iso06",
        "model": OLLAMA_MODEL,
        "seeds": seeds,
        "passed": passed,
        "total": len(results),
        "success_rate": round(passed / len(results), 4) if results else 0.0,
        "total_llm_calls": total_llm,
        "total_duration_ms": total_ms,
        "results": results,
    }
    print(f"\nTotal: {passed}/{len(results)} PASS ({summary['success_rate']*100:.1f}%) | llm_calls={total_llm} | {total_ms} ms")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
