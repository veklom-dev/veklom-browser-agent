"""
Final Confirmation Experiment (RCPT-1413):
- Same 4 pinned seeds (101, 202, 303, 404) on official BrowserGym `miniwob.click-link`
- Single-element structured DOM lookup
- 50 timed latency samples (after 5 warm-up) per seed = 200 total samples
- Independent pre-dispatch authorization check before env.step()
- Full task execution and reward verification. Zero mocks.
"""
import json
import pathlib
import re
import time
import gymnasium as gym
import browsergym.miniwob  # noqa: F401

SEEDS = [101, 202, 303, 404]
WARMUP = 5
SAMPLES_PER_SEED = 50

JS_SINGLE = """(target) => {
  const t0 = performance.now();
  const nodes = document.querySelectorAll('a, span.alink, button, [role="link"], [onclick]');
  let bid = null;
  for (const el of nodes) {
    const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
    if (txt === target) {
      bid = el.getAttribute('bid') || el.getAttribute('data-bid') || null;
      break;
    }
  }
  return { js_ms: performance.now() - t0, bid };
}"""


def authorize_click(bid: str | None, allowed_task: str) -> bool:
    return bool(bid and bid.isdigit() and allowed_task == "click-link")


def summarize(vals):
    s = sorted(vals)
    n = len(s)
    pct = lambda p: round(s[min(n - 1, int((p / 100) * n))], 3)
    return {
        "n": n,
        "avg_ms": round(sum(s) / n, 3),
        "p50_ms": pct(50),
        "p95_ms": pct(95),
        "p99_ms": pct(99),
        "min_ms": round(s[0], 3),
        "max_ms": round(s[-1], 3),
    }


def main():
    all_wall, all_js = [], []
    runs = []
    for seed in SEEDS:
        env = gym.make("browsergym/miniwob.click-link", headless=True)
        try:
            obs, _ = env.reset(seed=seed)
            goal = str(obs.get("goal", ""))
            quoted = re.findall(r'"([^"]+)"|\'([^\']+)\'', goal)
            target = (quoted[0][0] or quoted[0][1]).lower() if quoted else ""
            page = env.unwrapped.page

            for _ in range(WARMUP):
                page.evaluate(JS_SINGLE, target)

            wall_s, js_s = [], []
            last_bid = None
            for _ in range(SAMPLES_PER_SEED):
                t = time.perf_counter()
                r = page.evaluate(JS_SINGLE, target)
                wall_s.append((time.perf_counter() - t) * 1000.0)
                js_s.append(r["js_ms"])
                last_bid = r["bid"]

            all_wall.extend(wall_s)
            all_js.extend(js_s)

            authorized = authorize_click(last_bid, "click-link")
            reward = 0.0
            if authorized:
                _, reward, _, _, _ = env.step(f"click('{last_bid}')")

            runs.append({
                "seed": seed,
                "target": target,
                "bid": last_bid,
                "authorized": authorized,
                "pass": float(reward) >= 1.0,
                "reward": float(reward),
                "wall_ms": summarize(wall_s),
                "js_ms": summarize(js_s),
            })
        finally:
            env.close()

    passed = sum(1 for r in runs if r["pass"])
    proof = {
        "schema": "veklom.cond_c_final_proof.v1",
        "seeds": SEEDS,
        "samples_per_seed": SAMPLES_PER_SEED,
        "total_samples": len(all_wall),
        "passed": passed,
        "total": len(SEEDS),
        "overall_wall_ms": summarize(all_wall),
        "overall_js_ms": summarize(all_js),
        "runs": runs,
    }
    out = pathlib.Path(__file__).resolve().parents[2] / "docs" / "cond_c_final_proof.json"
    out.write_text(json.dumps(proof, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(proof, indent=2))


if __name__ == "__main__":
    main()
