"""Render every registered figure to public/courseData/images/ and write the manifest.

    python3 scripts/figures/build.py            # render all course modules
    python3 scripts/figures/build.py chemistry  # render only courses/chemistry.py

Writes scripts/figures/manifest/<course>.json (prompt id -> image file and alt text),
which scripts/attachFigures.mjs reads. Fails loudly on a duplicate prompt or file name,
an empty alt text, or a PNG over 200 KB.
"""

from __future__ import annotations

import importlib
import json
import os
import pkgutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import common  # noqa: E402
from PIL import Image  # noqa: E402

MAX_BYTES = 200 * 1024
MANIFEST_DIR = os.path.join(HERE, "manifest")


def load_modules(only: str | None) -> list[str]:
    import courses  # noqa: F401

    names = []
    for m in pkgutil.iter_modules(courses.__path__):
        if m.name.startswith('_') or (only and m.name != only):
            continue
        importlib.import_module(f"courses.{m.name}")
        names.append(m.name)
    return names


def render(spec: common.Spec) -> str:
    import matplotlib.pyplot as plt

    fig = spec.render()
    out = os.path.join(common.IMAGE_DIR, spec.file)
    tmp = out + ".tmp.png"
    fig.savefig(tmp, dpi=common.DPI, bbox_inches="tight", pad_inches=0.12, facecolor="white")
    plt.close(fig)
    img = Image.open(tmp).convert("L")  # greyscale: nothing may rely on colour
    if img.width > common.MAX_PX:
        img = img.resize((common.MAX_PX, round(img.height * common.MAX_PX / img.width)), Image.LANCZOS)
    img.save(out, optimize=True)
    os.remove(tmp)
    size = os.path.getsize(out)
    if size > MAX_BYTES:
        raise SystemExit(f"{spec.file}: {size // 1024} KB, over the 200 KB limit. Simplify the figure.")
    return f"{img.width}x{img.height}, {size // 1024} KB"


def main() -> None:
    only = sys.argv[1] if len(sys.argv) > 1 else None
    modules = load_modules(only)
    specs = common.REGISTRY
    seen_ids, seen_files = set(), set()
    for s in specs:
        if s.prompt_id in seen_ids:
            raise SystemExit(f"duplicate figure for prompt {s.prompt_id}")
        if s.file in seen_files:
            raise SystemExit(f"duplicate file {s.file}")
        if not s.alt.strip():
            raise SystemExit(f"{s.file}: empty alt text")
        seen_ids.add(s.prompt_id)
        seen_files.add(s.file)
    os.makedirs(common.IMAGE_DIR, exist_ok=True)
    for s in specs:
        info = render(s)
        print(f"{s.file:44s} {info}")
    # One manifest per course module, so course agents can build in parallel
    # without writing the same file.
    os.makedirs(MANIFEST_DIR, exist_ok=True)
    for name in modules:
        entries = {
            s.prompt_id: {"file": s.file, "alt": s.alt}
            for s in specs
            if s.module == f"courses.{name}"
        }
        with open(os.path.join(MANIFEST_DIR, f"{name}.json"), "w") as fh:
            json.dump(entries, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
        print(f"{name}: {len(entries)} manifest entr{'y' if len(entries) == 1 else 'ies'}")
    print(f"{len(specs)} figure(s) rendered")


if __name__ == "__main__":
    main()
