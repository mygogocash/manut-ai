#!/usr/bin/env python3
"""Reproducibly subsets SymbolsNerdFontMono-Regular.woff2 using fontTools.

Reads the kept Unicode ranges from apps/desktop/src/assets/fonts/SymbolsNerdFontSubset.json
so the font binary, the manifest, the CSS unicode-range in src/sessions/term/fonts.css, and
the unit test in src/sessions/term/fonts.test.ts all stay derived from one list.

Usage:
  python3 apps/desktop/scripts/subset-nerd-font.py \
    --input /path/to/SymbolsNerdFontMono-Regular.ttf \
    --output apps/desktop/src/assets/fonts/SymbolsNerdFontMono-Regular.woff2

Requires fonttools and brotli in the Python environment (for example an ephemeral venv:
`python3 -m venv /tmp/ft && /tmp/ft/bin/pip install fonttools brotli`).
"""
import argparse
import hashlib
import json
import os
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MANIFEST = ROOT / "src" / "assets" / "fonts" / "SymbolsNerdFontSubset.json"
DEFAULT_FONT = ROOT / "src" / "assets" / "fonts" / "SymbolsNerdFontMono-Regular.woff2"
RANGE_RE = re.compile(r"^U\+([0-9A-Fa-f]{4,6})(?:-([0-9A-Fa-f]{4,6}))?$")


def validate_state_path(path: Path, label: str) -> None:
    """Refuses symlinks and paths not owned by the current user before reading or writing state files."""
    if path.is_symlink():
        raise SystemExit(f"refusing symlink for {label}: {path}")
    if path.parent.is_symlink():
        raise SystemExit(f"refusing symlink parent directory for {label}: {path.parent}")
    if not path.parent.is_dir():
        raise SystemExit(f"parent directory missing for {label}: {path.parent}")
    if hasattr(os, "getuid"):
        uid = os.getuid()
        parent_stat = os.lstat(path.parent)
        if parent_stat.st_uid != uid:
            raise SystemExit(f"refusing parent directory owned by uid {parent_stat.st_uid} for {label}: {path.parent}")
        try:
            target_stat = os.lstat(path)
        except FileNotFoundError:
            target_stat = None
        if target_stat is not None and target_stat.st_uid != uid:
            raise SystemExit(f"refusing {label} owned by uid {target_stat.st_uid}: {path}")


def load_ranges(manifest_path: Path) -> tuple[dict, list[str]]:
    """Loads and validates every Unicode range token declared in the subset manifest."""
    validate_state_path(manifest_path, "manifest")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    tokens: list[str] = []
    for group, entries in manifest["ranges"].items():
        if not isinstance(entries, list) or not entries:
            raise SystemExit(f"manifest range group {group!r} must be a non-empty list")
        for token in entries:
            m = RANGE_RE.match(token)
            if not m:
                raise SystemExit(f"invalid unicode range token {token!r} in group {group!r}")
            start = int(m.group(1), 16)
            end = int(m.group(2), 16) if m.group(2) else start
            if end < start or end > 0x10FFFF:
                raise SystemExit(f"out-of-order or out-of-range unicode token {token!r}")
            tokens.append(token)
    return manifest, tokens


def write_atomic(target: Path, data: bytes) -> None:
    """Writes bytes to a sibling temporary file and atomically replaces the target."""
    validate_state_path(target, "output")
    fd, tmp_name = tempfile.mkstemp(prefix=f".{target.name}.", dir=str(target.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, target)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def main() -> int:
    parser = argparse.ArgumentParser(description="Subset Symbols Nerd Font Mono from its JSON manifest.")
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST, help="Path to SymbolsNerdFontSubset.json")
    parser.add_argument(
        "--input",
        type=Path,
        default=None,
        help="Path to the full original SymbolsNerdFontMono-Regular.ttf or unsubsetted WOFF2 source font (required unless --print-css-unicode-range)",
    )
    parser.add_argument("--output", type=Path, default=DEFAULT_FONT, help="Path to write the subset WOFF2")
    parser.add_argument("--update-manifest", action="store_true", help="Record glyphCount, fileBytes, and fileSHA256 in the manifest")
    parser.add_argument("--print-css-unicode-range", action="store_true", help="Print the CSS unicode-range value and exit")
    args = parser.parse_args()

    manifest, tokens = load_ranges(args.manifest)
    if args.print_css_unicode-range if False else args.print_css_unicode_range:
        print(", ".join(tokens))
        return 0

    if args.input is None:
        raise SystemExit(
            "missing --input: pass the full original SymbolsNerdFontMono-Regular.ttf (from NerdFontsSymbolsOnly.zip) "
            "or unsubsetted WOFF2 so added codepoints are not silently omitted"
        )

    try:
        from fontTools import subset as ft_subset
        from fontTools.ttLib import TTFont
        import brotli  # noqa: F401
    except ImportError as exc:
        print(
            f"missing fontTools/brotli ({exc}); install them in a temporary venv with "
            "`python3 -m venv /tmp/ft && /tmp/ft/bin/pip install fonttools brotli`",
            file=sys.stderr,
        )
        return 1

    validate_state_path(args.input, "input")
    if not args.input.is_file():
        raise SystemExit(f"input font not found: {args.input}")
    validate_state_path(args.output, "output")

    fd, tmp_out = tempfile.mkstemp(prefix=".subset-", suffix=".woff2", dir=str(args.output.parent))
    os.close(fd)
    tmp_path = Path(tmp_out)
    try:
        ft_subset.main(
            [
                str(args.input),
                f"--unicodes={','.join(tokens)}",
                "--flavor=woff2",
                # Keep every OpenType name record so embedded copyright and licence notices stay intact.
                "--name-IDs=*",
                f"--output-file={tmp_path}",
            ]
        )
        font = TTFont(str(tmp_path))
        glyph_count = len(font.getBestCmap())
        font.close()
        out_bytes = tmp_path.read_bytes()
        sha256 = hashlib.sha256(out_bytes).hexdigest()
        os.replace(tmp_path, args.output)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    if args.update_manifest:
        manifest["glyphCount"] = glyph_count
        manifest["fileBytes"] = len(out_bytes)
        manifest["fileSHA256"] = sha256
        write_atomic(args.manifest, (json.dumps(manifest, indent=2) + "\n").encode("utf-8"))

    print(f"wrote {args.output}: {len(out_bytes)} bytes, {glyph_count} mapped codepoints, sha256={sha256}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
