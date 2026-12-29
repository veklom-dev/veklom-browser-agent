"""
Condition C Latency Isolation Experiment (RCPT-1413 Follow-Up)
Separates:
  1. Bare Playwright page.evaluate('() => 1') IPC round-trip
  2. In-page JS extraction time (performance.now()) for full-record projection
  3. Wall-clock full-record projection vs targeted single-element lookup
Runs 50 iterations after 5 warm-up calls on official BrowserGym `miniwob.click-link`.
Zero mocks.
"""
import json
import pathlib
import time
import gymnasium as gym
import browsergym.miniwob  # noqa: F401

WARMUP = 5
ITERS = 50

JS_NOOP = "() => 1"
JS_PROJECT_TIMED = """() => {
  const t0 = performance.now();
  const nodes = document.querySelectorAll('a, span.alink, button, [role="link"], [onclick]');
  const records = Array.from(nodes).map(el => ({
    bid: el.getAttribute('bid') || el.getAttribute('data-bid') || null,
    tag: el.tagName.toLowerCase(),
    cls: el.className || '',
    text: (el.innerText || el.textContent || '').trim().slice(0, 60),
  })).filter(r => r.bid && r.text);
  return { js_ms: performance.now() - t0, count: records.length };
}"""
JS_SINGLE_LOOKUP = """(target) => {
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
    env = gym.make("browsergym/miniwob.click-link", headless=True)
    try:
        env.reset(seed=101)
        page = env.unwrapped.page
        sample = page.evaluate("() => { const e = document.querySelector('span.alink'); return e ? e.innerText.trim().toLowerCase() : ''; }")

        for _ in range(WARMUP):
            page.evaluate(JS_NOOP)
            page.evaluate(JS_PROJECT_TIMED)
            page.evaluate(JS_SINGLE_LOOKUP, sample)

        ipc_wall, full_wall, full_js, single_wall, single_js = [], [], [], [], []
        for _ in range(ITERS):
            t = time.perf_counter()
            page.evaluate(JS_NOOP)
            ipc_wall.append((time.perf_counter() - t) * 1000.0)

            t = time.perf_counter()
            r = page.evaluate(JS_PROJECT_TIMED)
            full_wall.append((time.perf_counter() - t) * 1000.0)
            full_js.append(r["js_ms"])

            t = time.perf_counter()
            r2 = page.evaluate(JS_SINGLE_LOOKUP, sample)
            single_wall.append((time.perf_counter() - t) * 1000.0)
            single_js.append(r2["js_ms"])

        proof = {
            "schema": "veklom.cond_c_latency_isolation.v1",
            "seed": 101,
            "warmup": WARMUP,
            "iters": ITERS,
            "ipc_noop_wall_ms": summarize(ipc_wall),
            "full_projection_wall_ms": summarize(full_wall),
            "full_projection_js_only_ms": summarize(full_js),
            "single_lookup_wall_ms": summarize(single_wall),
            "single_lookup_js_only_ms": summarize(single_js),
        }
        out = pathlib.Path(__file__).resolve().parents[2] / "docs" / "cond_c_latency_isolation_proof.json"
        out.write_text(json.dumps(proof, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(proof, indent=2))
    finally:
        env.close()


if __name__ == "__main__":
    main()
