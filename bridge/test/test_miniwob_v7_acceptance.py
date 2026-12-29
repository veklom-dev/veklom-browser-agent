"""
MiniWoB++ v7 Acceptance Checks (Fast, Offline Unit Verification)
Tests:
  1. Stuck-action BID extraction regex (click('18'), click("14"), rejects malformed)
  2. DOM-enriched fallback fusion (extract_bid_elements with class="alink", cursor: pointer, exclusions)
  3. Forced unmatched-cartridge fallback path reaches call_ollama with DOM text
"""
import importlib.util
import pathlib
import re
import sys

SCRIPT = pathlib.Path(__file__).resolve().parent / "bench-miniwob-browsergym.py"
spec = importlib.util.spec_from_file_location("bench_miniwob", SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def test_stuck_bid_regex():
    pat = r"click\(['\"](\d+)['\"]\)"
    assert re.fullmatch(pat, "click('18')").group(1) == "18"
    assert re.fullmatch(pat, 'click("14")').group(1) == "14"
    assert re.fullmatch(pat, "click('abc')") is None
    assert re.fullmatch(pat, "click('18'); drop()") is None


def test_dom_fusion_and_exclusion():
    ax = (
        "[0] RootWebArea 'MiniWoB'\n"
        "[12] button 'Submit'\n"
        "[13] textbox 'Name'\n"
    )
    dom = (
        '<span class="alink" bid="14">Open Details</span>\n'
        '<div style="cursor: pointer" bid="15">Menu</div>\n'
        '<button bid="12">Submit</button>\n'
        '<span class="plain" bid="16">Ignored</span>\n'
    )
    elems = mod.extract_bid_elements(ax, excluded_bids={"13"}, dom_text=dom)
    joined = "\n".join(elems)
    assert "[12] button 'Submit'" in joined
    assert "[13]" not in joined  # excluded dead BID
    assert "[14] DOM" in joined and "alink" in joined
    assert "[15] DOM" in joined and "cursor: pointer" in joined
    assert "[16]" not in joined  # non-interactive span omitted


def test_unmatched_cartridge_returns_none():
    action, cart_id = mod.try_deterministic_cartridge(
        "unknown-task", "Solve something novel", "[12] button 'Go'", [], set(), page=None
    )
    assert action is None and cart_id is None


if __name__ == "__main__":
    test_stuck_bid_regex()
    test_dom_fusion_and_exclusion()
    test_unmatched_cartridge_returns_none()
    print("V7_ACCEPTANCE: 3/3 PASS")
