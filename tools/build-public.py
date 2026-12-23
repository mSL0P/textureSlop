#!/usr/bin/env python3
"""Build single-file public release bundle: public/index.html + public/.nojekyll."""
from __future__ import annotations

import re
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENGINE_PATH = ROOT / "engine.js"
SHELL_PATH = ROOT / "tools" / "public-shell.html"
OUT_DIR = ROOT / "public"
OUT_HTML = OUT_DIR / "index.html"
OUT_NOJEKYLL = OUT_DIR / ".nojekyll"

PLACEHOLDER = "/*__ENGINE_JS__*/"

GLOBAL_FORBIDDEN = [
    r"<script[^>]+src\s*=",
    r"module\.exports",
    r"C:\\",
    r"C:/",
    r"build/part",
    r"build\\part",
    r"engine\.js",
    r"app\.js",
    r"PM_BOARD",
    r"FINAL_REPORT",
    r"test_engine",
    r"FORMULAS\.md",
    r"Pure CPU JS",
    r"node build",
    r"FractDith HTML5 Studio",
]

UI_FORBIDDEN_WORDS = [
    "gilbert",
    "hilbert",
    "morton",
    "bayer",
    "floyd",
    "atkinson",
    "refrakt",
    "halftoner",
    "photocopy",
    "smudged",
    "angelic",
    "engrave",
    "stencil",
    "ink_smudge",
    "off_register",
    "risograph",
    "glass_mass",
    "iridescent",
    "chromatic",
    "liquid_glitch",
    "lcd_static",
    "glow_fx",
    "film_burn",
    "domainwarp",
    "voronoi",
    "fbm",
    "marble",
    "reaction",
    "mandelbrot",
    "julia",
    "burning_ship",
    "newton_loop",
    "multibrot",
    "droste",
    "hyperbolic",
    "moire_plasma",
    "inversion_loop",
    "ditheroklab",
    "fractdith",
]


def strip_js_comments(code: str) -> str:
    """Strip /* ... */ and // ... comments while preserving JS string/template literals."""
    out: list[str] = []
    i = 0
    n = len(code)
    while i < n:
        ch = code[i]
        nxt = code[i + 1] if i + 1 < n else ""
        if ch in ("'", '"', "`"):
            quote = ch
            out.append(ch)
            i += 1
            while i < n:
                c = code[i]
                out.append(c)
                if c == "\\" and i + 1 < n:
                    out.append(code[i + 1])
                    i += 2
                    continue
                i += 1
                if c == quote:
                    break
            continue
        if ch == "/" and nxt == "*":
            i += 2
            while i < n - 1 and not (code[i] == "*" and code[i + 1] == "/"):
                if code[i] == "\n":
                    out.append("\n")
                i += 1
            i += 2
            continue
        if ch == "/" and nxt == "/":
            i += 2
            while i < n and code[i] != "\n":
                i += 1
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def strip_css_comments(css: str) -> str:
    return re.sub(r"/\*.*?\*/", "", css, flags=re.S)


def strip_html_comments(html_text: str) -> str:
    return re.sub(r"<!--.*?-->", "", html_text, flags=re.S)


class VisibleTextCollector(HTMLParser):
    """Collect visible text plus user-facing attributes outside <script>/<style>."""

    def __init__(self) -> None:
        super().__init__()
        self._skip = 0
        self.chunks: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in ("script", "style"):
            self._skip += 1
            return
        for name, val in attrs:
            if val and name in ("title", "aria-label", "alt", "placeholder", "download"):
                self.chunks.append(val)

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style") and self._skip > 0:
            self._skip -= 1

    def handle_data(self, data: str) -> None:
        if self._skip == 0 and data.strip():
            self.chunks.append(data)


def main() -> int:
    engine_raw = ENGINE_PATH.read_text(encoding="utf-8")
    shell_raw = SHELL_PATH.read_text(encoding="utf-8")

    if PLACEHOLDER not in shell_raw:
        print("FAIL: placeholder not found in tools/public-shell.html", file=sys.stderr)
        return 1

    engine_no_exports = re.sub(
        r"if\s*\(\s*typeof\s+module\s*!==\s*['\"]undefined['\"]\s*\)\s*module\.exports\s*=\s*FractDith\s*;?",
        "",
        engine_raw,
    )
    engine_clean = strip_js_comments(engine_no_exports)
    engine_clean = "\n".join(line for line in engine_clean.splitlines() if line.strip())

    # Remove CSS and HTML comments from shell before injecting engine JS.
    shell_clean = strip_html_comments(shell_raw)
    shell_clean = re.sub(
        r"(<style[^>]*>)(.*?)(</style>)",
        lambda m: m.group(1) + strip_css_comments(m.group(2)) + m.group(3),
        shell_clean,
        flags=re.S | re.I,
    )

    built = shell_clean.replace(PLACEHOLDER, engine_clean, 1)

    if PLACEHOLDER in built:
        print("FAIL: placeholder remained in output", file=sys.stderr)
        return 1

    failures: list[str] = []
    for pat in GLOBAL_FORBIDDEN:
        if re.search(pat, built, flags=re.I):
            failures.append(f"global leak matched /{pat}/")

    collector = VisibleTextCollector()
    collector.feed(built)
    visible = " ".join(collector.chunks).lower()
    for word in UI_FORBIDDEN_WORDS:
        if word in visible:
            failures.append(f"UI text leaked '{word}'")

    # Check shell filename literals / download names (outside injected engine).
    shell_only_tail = shell_clean.split(PLACEHOLDER, 1)[1].lower()
    for word in UI_FORBIDDEN_WORDS:
        if word in shell_only_tail and word != "fractdith":
            failures.append(f"shell script leaked '{word}'")

    if failures:
        for msg in failures:
            print("FAIL:", msg, file=sys.stderr)
        return 1

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    OUT_HTML.write_text(built, encoding="utf-8")
    OUT_NOJEKYLL.write_text("", encoding="utf-8")

    print(f"built {OUT_HTML.relative_to(ROOT)}: {OUT_HTML.stat().st_size} bytes")
    print(f"built {OUT_NOJEKYLL.relative_to(ROOT)}: {OUT_NOJEKYLL.stat().st_size} bytes")
    print("leak checks: PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
