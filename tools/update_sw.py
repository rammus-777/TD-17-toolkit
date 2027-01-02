"""
update_sw.py - refresh the offline file list in sw.js
=====================================================

The service worker (sw.js) keeps a copy of the app's files on your phone or
computer so the Toolkit opens without internet. It needs to know WHICH
files to keep, and it needs a new version name each time they change, so
browsers notice there's something new to download.

Run this after changing any app file, before uploading:

    python tools/update_sw.py

What it does:
1. Walks the app folders and lists every file the app uses.
2. Builds a "fingerprint" (a hash) from all their contents. If any file
   changed, the fingerprint changes too.
3. Writes the list and the fingerprint into sw.js, between the
   BEGIN/END marker lines.

This is a small, real example of Python doing a chore for you: reading
files, building a list, and editing a text file.
"""

import hashlib          # makes the fingerprint
import json             # writes the list in a format JavaScript can read
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent   # the app folder (one up from tools/)
FOLDERS = ["css", "js", "icons", "vendor", "sounds"]       # folders the app loads files from
TOP_FILES = ["index.html", "manifest.webmanifest"]
SKIP = {".txt", ".md", ".py"}                    # licence and notes aren't needed offline
# Big files only needed for splitting songs into stems (about 30 MB) and for
# opening PDFs in the Scanner (about 2 MB). They aren't downloaded up front;
# the first split or PDF fetches them, and the service worker keeps a copy
# from then on. The same goes for the recorded Acoustic kit (about 4 MB), which is
# fetched when you first choose it.
SKIP_DIRS = ("vendor/ort/", "vendor/pdfjs/", "sounds/acoustic/")


def app_files():
    """Every file the app needs, as paths relative to the app folder."""
    files = list(TOP_FILES)
    for folder in FOLDERS:
        for path in sorted((ROOT / folder).rglob("*")):
            rel = path.relative_to(ROOT).as_posix()
            if path.is_file() and path.suffix not in SKIP and not rel.startswith(SKIP_DIRS):
                files.append(rel)
    return files


def fingerprint(files):
    """A short code that changes whenever any file's contents change."""
    h = hashlib.sha256()
    for name in files:
        h.update(name.encode())
        h.update((ROOT / name).read_bytes())
    return h.hexdigest()[:12]


def main():
    files = app_files()
    version = fingerprint(files)
    sw_path = ROOT / "sw.js"
    text = sw_path.read_text(encoding="utf-8")
    start = text.index("// BEGIN FILES")
    end = text.index("// END FILES")
    block = (
        "// BEGIN FILES (written by tools/update_sw.py, don't edit by hand)\n"
        f"const VERSION = '{version}';\n"
        f"const FILES = {json.dumps(['./'] + files, indent=2)};\n"
    )
    sw_path.write_text(text[:start] + block + text[end:], encoding="utf-8")
    print(f"sw.js updated: {len(files)} files, version {version}")


if __name__ == "__main__":
    main()
