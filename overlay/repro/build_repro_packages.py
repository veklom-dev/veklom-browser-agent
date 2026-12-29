#!/usr/bin/env python3
"""
Bit-for-bit cross-OS deterministic packager & verifier for VEKLOM Native-State Overlay.
Builds identical SHA-256 archives on Windows, Linux, and macOS (zero platform variance):
  - overlay/repro/packages/veklom-native-state-overlay-1.2.0.tgz (npm package/ root)
  - overlay/repro/packages/veklom-native-state-1.2.0.tar.gz       (Python sdist root)

Usage:
  python overlay/repro/build_repro_packages.py                # build archives
  python overlay/repro/build_repro_packages.py --write-sums   # build + normalize LF + write SHA256SUMS.txt
  python overlay/repro/build_repro_packages.py --verify       # rebuild into temp dir & verify bit-for-bit match
"""
from __future__ import annotations

import gzip
import hashlib
import io
import pathlib
import sys
import tarfile
import tempfile

FIXED_MTIME = 1798560000
OVERLAY_ROOT = pathlib.Path(__file__).resolve().parent.parent
PKG_DIR = OVERLAY_ROOT / "repro" / "packages"
SUMS_PATH = OVERLAY_ROOT / "repro" / "SHA256SUMS.txt"

TEXT_EXTS = {
    ".md", ".mjs", ".js", ".ts", ".py", ".go", ".rs", ".swift",
    ".json", ".yaml", ".yml", ".ps1", ".sh", ".gs", ".bicep", ".toml", ".txt", ".lock", ".mod",
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def build_deterministic_tgz(out_path: pathlib.Path, arc_prefix: str, files: list[tuple[str, pathlib.Path]]) -> str:
    """Write a gzipped tar archive with fixed mtime=0, OS=UNIX(3), sorted entries, uid/gid=0, LF bytes."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.USTAR_FORMAT) as tf:
        for arc_name, src in sorted(files, key=lambda x: x[0]):
            raw = src.read_bytes().replace(b"\r\n", b"\n").replace(b"\r", b"\n")
            ti = tarfile.TarInfo(name=f"{arc_prefix}/{arc_name}")
            ti.size = len(raw)
            ti.mtime = FIXED_MTIME
            ti.mode = 0o644
            ti.uid = 0
            ti.gid = 0
            ti.uname = ""
            ti.gname = ""
            tf.addfile(ti, io.BytesIO(raw))
    gz_buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=gz_buf, mtime=0, compresslevel=9) as gz:
        gz.write(buf.getvalue())
    gz_bytes = bytearray(gz_buf.getvalue())
    # Force gzip header OS byte (offset 9) to 3 (UNIX) so Windows/macOS/Linux emit identical bytes
    if len(gz_bytes) >= 10:
        gz_bytes[9] = 3
    final = bytes(gz_bytes)
    out_path.write_bytes(final)
    return sha256_bytes(final)


def package_specs() -> list[tuple[str, str, list[tuple[str, pathlib.Path]]]]:
    ts_dir = OVERLAY_ROOT / "sdk" / "ts"
    py_dir = OVERLAY_ROOT / "sdk" / "python"
    return [
        (
            "veklom-native-state-overlay-1.2.0.tgz",
            "package",
            [
                ("package.json", ts_dir / "package.json"),
                ("veklomNativeState.mjs", ts_dir / "veklomNativeState.mjs"),
            ],
        ),
        (
            "veklom-native-state-1.2.0.tar.gz",
            "veklom-native-state-1.2.0",
            [
                ("pyproject.toml", py_dir / "pyproject.toml"),
                ("test_veklom_native_state.py", py_dir / "test_veklom_native_state.py"),
                ("veklom_native_state.py", py_dir / "veklom_native_state.py"),
            ],
        ),
    ]


def normalize_overlay_lf() -> int:
    changed = 0
    for p in sorted(OVERLAY_ROOT.rglob("*")):
        if not p.is_file() or "__pycache__" in p.parts or "target" in p.parts:
            continue
        if p.suffix.lower() in TEXT_EXTS or p.name == "Dockerfile":
            raw = p.read_bytes()
            norm = raw.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
            if norm != raw:
                p.write_bytes(norm)
                changed += 1
    return changed


def write_sums() -> int:
    lines = []
    for p in sorted(OVERLAY_ROOT.rglob("*")):
        if not p.is_file() or "__pycache__" in p.parts or "target" in p.parts:
            continue
        if p.name == "SHA256SUMS.txt":
            continue
        rel = p.relative_to(OVERLAY_ROOT).as_posix()
        lines.append(f"{sha256_bytes(p.read_bytes())}  {rel}")
    SUMS_PATH.write_bytes(("\n".join(lines) + "\n").encode("utf-8"))
    return len(lines)


def main() -> int:
    args = set(sys.argv[1:])
    if "--verify" in args:
        bad = 0
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            for fname, prefix, files in package_specs():
                committed = PKG_DIR / fname
                if not committed.exists():
                    print(f"[FAIL] Missing committed archive: {committed}")
                    bad += 1
                    continue
                rebuilt = td_path / fname
                got_sha = build_deterministic_tgz(rebuilt, prefix, files)
                exp_sha = sha256_bytes(committed.read_bytes())
                if got_sha != exp_sha:
                    print(f"[FAIL] Hash mismatch for {fname}: expected={exp_sha} rebuilt={got_sha}")
                    bad += 1
                else:
                    print(f"[OK] BIT-EXACT {fname} ({rebuilt.stat().st_size} B) sha256={got_sha}")
        return 1 if bad else 0

    PKG_DIR.mkdir(parents=True, exist_ok=True)
    if "--write-sums" in args:
        changed = normalize_overlay_lf()
        print(f"Normalized LF in {changed} text files.")
    for fname, prefix, files in package_specs():
        out = PKG_DIR / fname
        digest = build_deterministic_tgz(out, prefix, files)
        print(f"[BUILT] {fname} ({out.stat().st_size} B) sha256={digest}")
    if "--write-sums" in args:
        count = write_sums()
        print(f"[SUMS] Wrote {SUMS_PATH} ({count} files)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
