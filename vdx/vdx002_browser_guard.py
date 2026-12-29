"""VDX-002 Browser Agent Guardrail Wrapper.

Implements:
  1. V3 Pre-check (postcondition must be False beforehand)
  2. Perceptual stability check (visible bbox, CLS < 0.05, main-thread idle)
  3. VAV Post-approval delta check (stop switch, epoch, exact match, origin/label)
  4. Network-layer intent validation + V3 post-condition polling
"""
import time
from dataclasses import dataclass
from typing import Callable, Optional


@dataclass
class PreClickSnapshot:
    origin_url: str
    state_epoch: int
    selector: str
    label: str
    bbox: tuple
    match_quality: str  # must be "exact"


def assert_perceptually_stable(page, selector: str, timeout_ms: int = 5000) -> dict:
    """Blocks ghost clicks during SPA hydration or layout shifts."""
    page.locator(selector).wait_for(state="visible", timeout=timeout_ms)
    page.evaluate(
        """() => {
            if (window.__vdxCls === undefined) {
                window.__vdxCls = 0;
                window.__vdxLastLongTask = 0;
                new PerformanceObserver(list => {
                    for (const e of list.getEntries()) {
                        if (!e.hadRecentInput) window.__vdxCls += e.value;
                    }
                }).observe({ type: 'layout-shift', buffered: true });
                new PerformanceObserver(list => {
                    for (const e of list.getEntries()) {
                        window.__vdxLastLongTask = e.startTime;
                    }
                }).observe({ type: 'longtask', buffered: true });
            }
        }"""
    )
    page.wait_for_function(
        """(sel) => {
            const el = document.querySelector(sel);
            if (!el) return false;
            const r = el.getBoundingClientRect();
            const visible = r.width > 0 && r.height > 0;
            const clsOk = (window.__vdxCls || 0) < 0.05;
            const idle = performance.now() - (window.__vdxLastLongTask || 0) > 100;
            return visible && clsOk && idle;
        }""",
        arg=selector,
        timeout=timeout_ms,
    )
    return page.evaluate(
        """(sel) => {
            const el = document.querySelector(sel);
            const r = el.getBoundingClientRect();
            return {
                origin: window.location.origin,
                label: (el.innerText || el.getAttribute('aria-label') || '').trim(),
                bbox: [r.x, r.y, r.width, r.height],
                count: document.querySelectorAll(sel).length
            };
        }""",
        selector,
    )


def governed_browser_action(
    page,
    expected_snapshot: PreClickSnapshot,
    stop_active_fn: Callable[[], bool],
    get_epoch_fn: Callable[[], int],
    pre_dom_verify_fn: Callable[[], bool],
    post_dom_verify_fn: Callable[[], bool],
    expected_url_glob: Optional[str] = None,
    expected_status: int = 200,
    post_timeout_s: float = 3.0,
) -> dict:
    """Executes a VDX-002 guarded browser click."""
    if stop_active_fn():
        return {"status": "BLOCKED_STOP_SWITCH", "verification": "V0"}

    if pre_dom_verify_fn():
        return {"status": "UNCERTAIN_PRE_TRUE", "verification": "V1"}

    live = assert_perceptually_stable(page, expected_snapshot.selector)

    # VAV Pre-Click Delta Check (immediately before dispatch)
    if stop_active_fn():
        return {"status": "BLOCKED_STOP_SWITCH", "verification": "V0"}
    if get_epoch_fn() != expected_snapshot.state_epoch:
        return {"status": "BLOCKED_STALE_EPOCH", "verification": "V0"}
    if live["count"] != 1 or expected_snapshot.match_quality != "exact":
        return {"status": "BLOCKED_AMBIGUOUS_MATCH", "verification": "V0"}
    if live["origin"] != expected_snapshot.origin_url or live["label"] != expected_snapshot.label:
        return {"status": "BLOCKED_VAV_DRIFT", "verification": "V0"}

    t0 = time.perf_counter()
    if expected_url_glob:
        with page.expect_response(expected_url_glob, timeout=5000) as resp_info:
            page.locator(expected_snapshot.selector).click()
        resp = resp_info.value
        if resp.status != expected_status:
            return {
                "status": "FAILED_NETWORK_INTENT",
                "http_status": resp.status,
                "verification": "V1",
            }
    else:
        page.locator(expected_snapshot.selector).click()

    deadline = time.perf_counter() + post_timeout_s
    post_ok = False
    while time.perf_counter() < deadline:
        if post_dom_verify_fn():
            post_ok = True
            break
        time.sleep(0.02)

    return {
        "status": "V3_VERIFIED" if post_ok else "V1_UNVERIFIED",
        "verification": "V3" if post_ok else "V1",
        "elapsed_ms": round((time.perf_counter() - t0) * 1000, 3),
    }
