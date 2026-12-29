"""
Controlled Condition C Experiment (Structured DOM Projection vs A & B)
Same 4 pinned seeds (101, 202, 303, 404) on official BrowserGym `miniwob.click-link`.
Extracts compact structured records directly via page.evaluate() — zero full DOM
serialization, zero line-oriented regex. Zero mocks.
"""
import json
import pathlib
import re
import time
import gymnasium as gym
import browsergym.miniwob  # noqa: F401

SEEDS = [101, 202, 303, 404]

JS_PROJECT = """() => {
  const nodes = document.querySelectorAll('a, span.alink, button, [role="link"], [onclick]');
  return Array.from(nodes).map(el => ({
    bid: el.getAttribute('bid') || el.getAttribute('data-bid') || null,
    tag: el.tagName.toLowerCase(),
    cls: el.className || '',
    text: (el.innerText || el.textContent || '').trim().slice(0, 60),
    interactive: true
  })).filter(r => r.bid && r.text);
}"""


def run_condition_c(seed: int) -> dict:
    env = gym.make("browsergym/miniwob.click-link", headless=True)
    try:
        obs, _ = env.reset(seed=seed)
        goal = str(obs.get("goal", ""))
        quoted = re.findall(r'"([^"]+)"|\'([^\']+)\'', goal)
        target = (quoted[0][0] or quoted[0][1]) if quoted else ""
        page = env.unwrapped.page

        t0 = time.perf_counter()
        records = page.evaluate(JS_PROJECT)
        l_obs_ms = round((time.perf_counter() - t0) * 1000.0, 3)

        matched = next((r for r in records if target and r["text"].lower() == target.lower()), None)
        reward = 0.0
        if matched:
            _, reward, _, _, _ = env.step(f"click('{matched['bid']}')")

        return {
            "seed": seed,
            "target": target,
            "l_obs_ms": l_obs_ms,
            "record_count": len(records),
            "matched": matched,
            "pass": float(reward) >= 1.0,
            "reward": float(reward),
        }
    finally:
        env.close()


def main():
    runs = [run_condition_c(s) for s in SEEDS]
    passed = sum(1 for r in runs if r["pass"])
    avg_ms = round(sum(r["l_obs_ms"] for r in runs) / len(runs), 3)
    warm_ms = round(sum(r["l_obs_ms"] for r in runs[1:]) / max(1, len(runs) - 1), 3)

    proof = {
        "schema": "veklom.click_link_4seed_cond_c_proof.v1",
        "seeds": SEEDS,
        "condition_c_structured_dom": {
            "passed": passed,
            "total": len(SEEDS),
            "avg_l_obs_ms": avg_ms,
            "warm_avg_l_obs_ms": warm_ms,
            "runs": runs,
        },
        "decision": "KEEP" if (passed == len(SEEDS) and avg_ms <= 15.0) else "REVISE",
    }
    out = pathlib.Path(__file__).resolve().parents[2] / "docs" / "click_link_4seed_cond_c_proof.json"
    out.write_text(json.dumps(proof, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(proof, indent=2))


if __name__ == "__main__":
    main()
