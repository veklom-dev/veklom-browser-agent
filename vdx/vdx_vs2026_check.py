"""Read-only Windows UI Automation probe for Visual Studio 2026 (devenv.exe).

Uses uiautomation to locate running devenv.exe top-level windows and inspect
whether Copilot Chat / Solution Explorer / MCP-related controls are visible
without clicking, typing, or mutating any window state.
"""
import json
import sys
import time

IS_WIN = sys.platform == "win32"


def probe_vs2026(max_depth: int = 8) -> dict:
    if not IS_WIN:
        return {"ok": False, "error": "Windows required for UI Automation"}
    try:
        import uiautomation as auto
    except ImportError:
        return {"ok": False, "error": "uiautomation not installed (pip install uiautomation)"}

    t0 = time.perf_counter()
    root = auto.GetRootControl()
    vs_windows = []
    errors = 0
    last_error = None

    for win in root.GetChildren():
        try:
            name = (win.Name or "").strip()
            cls = (win.ClassName or "").strip()
            if "visual studio" in name.lower() or "hwmwnd" in cls.lower():
                hits = []
                stack = [(win, 0)]
                while stack:
                    ctrl, depth = stack.pop()
                    if depth > max_depth:
                        continue
                    try:
                        cname = (ctrl.Name or "").strip()
                        if cname and any(
                            k in cname.lower()
                            for k in ("copilot", "chat", "mcp", "veklom", "seked", "resonantgenesis")
                        ):
                            hits.append({
                                "type": ctrl.ControlTypeName,
                                "name": cname[:120],
                                "depth": depth,
                            })
                        if depth < max_depth:
                            for ch in ctrl.GetChildren():
                                stack.append((ch, depth + 1))
                    except Exception as exc:
                        errors += 1
                        last_error = str(exc)
                vs_windows.append({
                    "title": name,
                    "class": cls,
                    "hwnd": win.NativeWindowHandle,
                    "matching_controls": hits[:25],
                })
        except Exception as exc:
            errors += 1
            last_error = str(exc)

    return {
        "ok": True,
        "vs_window_count": len(vs_windows),
        "windows": vs_windows,
        "sensor_errors": errors,
        "last_error": last_error,
        "elapsed_ms": round((time.perf_counter() - t0) * 1000, 1),
    }


if __name__ == "__main__":
    print(json.dumps(probe_vs2026(), indent=2))
