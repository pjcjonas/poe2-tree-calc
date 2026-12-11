"""Collect poe2db's 1.0.0 gem change notes into data/gem_changes_1_0.json.

Usage:  python scripts/fetch_gem_changes.py [saved-html]

Reads https://poe2db.tw/us/Version_1.0.0 (one request), or a saved copy of it, and keeps every
change line that links to a gem: {"Brutality I": ["Now grants ...", ...], ...}.
build_gems.py attaches these to the gems so the app can flag numbers that changed in 1.0.
"""
import html
import json
import re
import sys
import urllib.request
from pathlib import Path

URL = "https://poe2db.tw/us/Version_1.0.0"
OUT = Path(__file__).resolve().parent.parent / "data" / "gem_changes_1_0.json"
ITEM_RE = re.compile(r'<li><a class="gem_(?:red|green|blue|white)"[^>]*>(.*?)</a>\s*:?(.*?)</li>', re.S)


def main():
    if len(sys.argv) > 1:
        page = Path(sys.argv[1]).read_text(encoding="utf-8")
    else:
        req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (poe2-tree-calc data build)"})
        with urllib.request.urlopen(req) as r:
            page = r.read().decode("utf-8")
    changes = {}
    for name, text in ITEM_RE.findall(page):
        name = html.unescape(re.sub("<[^>]+>", "", name)).strip()
        text = html.unescape(re.sub("<[^>]+>", "", text)).strip()
        if name and text:
            changes.setdefault(name, [])
            if text not in changes[name]:
                changes[name].append(text)
    data = {"source": URL, "changes": dict(sorted(changes.items()))}
    OUT.write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"{OUT.name}: {len(changes)} gems with 1.0.0 changes")


if __name__ == "__main__":
    main()
