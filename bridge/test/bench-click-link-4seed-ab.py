"""
Cheapest Disproving Experiment (RCPT-1413):
4-seed official BrowserGym MiniWoB++ `click-link` A/B ablation measuring:
  - Condition A (raw AXTree only, no CSS/DOM attribute fusion)
  - Condition B (AXTree + fused dom_object CSS pseudo-link attributes: class="alink", cursor: pointer)
Reports exact recall of the target pseudo-link BID, observation extraction latency L_obs (ms),
and click execution reward across 4 pinned seeds (101, 202, 303, 404). Zero mocks.
"""
import importlib.util
import json
import pathlib
import re
import time
import gymnasium as gym
import browsergym.miniwob  # noqa: F401
from browsergym.utils.obs import flatten_dom_to_str

SCRIPT = pathlib.Path(__file__).resolve().parent / "bench-miniwob-browsergym.py"
spec = importlib.util.spec_from_file_location("bench_miniwob", SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

SEEDS = [101, 202, 303, 404]


def run_condition(seed: int, use_dom_fusion: bool) -> dict:
    env = gym.make("browsergym/miniwob.click-link", headless=True)
    try:
        obs, _ = env.reset(seed=seed)
        goal = str(obs.get("goal", ""))
        quoted = re.findall(r'"([^"]+)"|\'([^\']+)\'', goal)
        target = (quoted[0][0] or quoted[0][1]) if quoted else ""

        t0 = time.perf_counter()
        axtree = mod.get_obs_text(obs)
        dom_text = flatten_dom_to_str(obs["dom_object"]) if (use_dom_fusion and obs.get("dom_object")) else ""
        elems = mod.extract_bid_elements(axtree, set(), dom_text)
        l_obs_ms = round((time.perf_counter() - t0) * 1000.0, 3)

        # Find candidate matching target text
        matched_bid = None
        for line in elems:
            if target and target.lower() in line.lower():
                m = re.match(r"^\[(\d+)\]", line)
                if m:
                    matched_bid = m.group(1)
                    break

        reward = 0.0
        if matched_bid:
            _, reward, _, _, _ = env.step(f"click('{matched_bid}')")

        return {
            "seed": seed,
            "target": target,
            "use_dom_fusion": use_dom_fusion,
            "l_obs_ms": l_obs_ms,
            "matched_bid": matched_bid,
            "pass": float(reward) >= 1.0,
            "reward": float(reward),
        }
    finally:
        env.close()


def main():
    cond_a = [run_condition(s, False) for s in SEEDS]
    cond_b = [run_condition(s, True) for s in SEEDS]
    pass_a = sum(1 for r in cond_a if r["pass"])
    pass_b = sum(1 for r in cond_b if r["pass"])
    avg_a = round(sum(r["l_obs_ms"] for r in cond_a) / len(cond_a), 3)
    avg_b = round(sum(r["l_obs_ms"] for r in cond_b) / len(cond_b), 3)

    proof = {
        "schema": "veklom.click_link_4seed_ab_proof.v1",
        "seeds": SEEDS,
        "condition_a_raw_axtree": {"passed": pass_a, "total": len(SEEDS), "avg_l_obs_ms": avg_a, "runs": cond_a},
        "condition_b_dom_fusion": {"passed": pass_b, "total": len(SEEDS), "avg_l_obs_ms": avg_b, "runs": cond_b},
        "delta_overhead_ms": round(avg_b - avg_a, 3),
        "decision": "KEEP" if (pass_b >= 3 and avg_b <= 15.0) else "REVISE",
    }
    out = pathlib.Path(__file__).resolve().parents[2] / "docs" / "click_link_4seed_ab_proof.json"
    out.write_text(json.dumps(proof, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(proof, indent=2))


if __name__ == "__main__":
    main()
