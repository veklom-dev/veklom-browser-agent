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


def extract_bid_elements(axtree: str) -> list[str]:
    lines = []
    for raw in axtree.splitlines():
        s = raw.strip()
        m = re.match(r"^\[(\d+)\]\s+", s)
        if not m:
            continue
        if m.group(1) == "0":
            continue
        if "RootWebArea" in s:
            continue
        lines.append(s[:120])
    return lines[:40]


def call_ollama(goal: str, axtree: str, history: list[str], stuck_warning: str = "") -> str:
    elements = extract_bid_elements(axtree)
    elem_block = "\n".join(elements) if elements else axtree[:2000]
    warn_line = f"\nWARNING: {stuck_warning}\n" if stuck_warning else ""
    prompt = (
        "You control a web browser in MiniWoB++. Each interactive element starts with [NUMBER], "
        "where NUMBER is its bid.\n"
        f"GOAL: {goal}\n"
        f"PREVIOUS ACTIONS: {history[-4:]}{warn_line}\n"
        "ELEMENTS:\n"
        f"{elem_block}\n\n"
        "Output EXACTLY ONE Python action call using a real bid number from ELEMENTS above. "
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


def run_task(task_name: str) -> dict:
    env_id = f"browsergym/miniwob.{task_name}"
    t0 = time.time()
    env = gym.make(env_id, headless=True)
    history = []
    reward = 0.0
    steps = 0
    error = None
    try:
        obs, _ = env.reset()
        goal = str(obs.get("goal", ""))
        prev_ax = ""
        stuck_warning = ""
        for step in range(MAX_STEPS):
            steps = step + 1
            axtree = get_obs_text(obs)
            action = call_ollama(goal, axtree, history, stuck_warning)
            history.append(action)
            prev_ax = axtree
            obs, reward, terminated, truncated, _ = env.step(action)
            if terminated or truncated or reward >= 1.0:
                break
            next_ax = get_obs_text(obs)
            if next_ax == prev_ax:
                stuck_warning = f"Action {action} produced no page change (stuck). Pick a different bid or action."
            else:
                stuck_warning = ""
    except Exception as exc:
        error = str(exc)
    finally:
        env.close()
    return {
        "task": task_name,
        "env_id": env_id,
        "pass": reward >= 1.0,
        "reward": float(reward),
        "steps": steps,
        "duration_ms": int((time.time() - t0) * 1000),
        "actions": history,
        "error": error,
    }


def main():
    print(f"=== VEKLOM Tier 1 MiniWoB++ (BrowserGym) | model={OLLAMA_MODEL} ===")
    results = []
    for task in TASKS:
        r = run_task(task)
        results.append(r)
        status = "PASS" if r["pass"] else "FAIL"
        err_part = f" | err={r['error']}" if r["error"] else ""
        print(f"{status} | {task:<16} | reward={r['reward']:.1f} | steps={r['steps']} | {r['duration_ms']:>6} ms{err_part}")

    passed = sum(1 for r in results if r["pass"])
    total_ms = sum(r["duration_ms"] for r in results)
    summary = {
        "schema": "veklom.miniwob_browsergym.v1",
        "model": OLLAMA_MODEL,
        "passed": passed,
        "total": len(results),
        "success_rate": round(passed / len(results), 4) if results else 0.0,
        "total_duration_ms": total_ms,
        "results": results,
    }
    print(f"\nTotal: {passed}/{len(results)} PASS ({summary['success_rate']*100:.1f}%) | {total_ms} ms")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
