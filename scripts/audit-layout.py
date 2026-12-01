#!/usr/bin/env python3
"""The layout audit (lessons.md, "Fixtures that only hold the best case"):
the pieces' pages and the web site, with the worst case of their content,
checked for what reads wrongly once drawn.

usage: scripts/audit-layout.py [--only NAME ...] [--no-pages] [--no-site]
                               [--server PATH] [--client PATH] [--chrome PATH]

Pages: every example with a page, and scripts/harness/long-labels/ (every
page control and group, with long labels, options, and values), played on a
server without audio and opened at 1400 x 1000, 768 x 1024, and 375 x 812.
Every tab of a page with tabs is shown in turn.

Site: build/site/ (cmake --build build --target site), served from
127.0.0.1, every page at 1280 x 800 and 375 x 812.

Each view is checked by scripts/harness/layout_check.js: no text drawn over
other text on one surface, and none cut off without an ellipsis. The
editor's states are checked by tests/editor/overflow_test.html in the
suite. The report goes to standard output and, in full, to
build/audit/layout.json. Exits 1 when a check fails.
"""
import argparse
import glob
import importlib.util
import json
import os
import re
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts", "harness"))

from devtools import Browser  # noqa: E402

_spec = importlib.util.spec_from_file_location("pages", os.path.join(ROOT, "scripts", "audit-pages.py"))
pages = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pages)

PAGE_SIZES = [(1400, 1000), (768, 1024), (375, 812)]
SITE_SIZES = [(1280, 800), (375, 812)]
CHECK = open(os.path.join(ROOT, "scripts", "harness", "layout_check.js")).read()
WORST = os.path.join(ROOT, "scripts", "harness", "long-labels")

# The page's tabs: the buttons of its tab strip, when it has one.
TABS = "(() => document.querySelectorAll('es-tabs [role=tab]').length)()"


def check(tab, label):
    return tab.evaluate(CHECK + f"\nlayoutCheck(document, window, {{ label: {json.dumps(label)} }})") or []


def audit_page(args, browser, folder):
    name = os.path.basename(folder.rstrip("/"))
    found = []
    entry = pages.entry_of(folder)
    if not entry:
        return None
    r = subprocess.run([args.client, "--compile", entry, "--root", folder], capture_output=True)
    if r.returncode != 0:
        return [f"{name}: does not compile: " + r.stderr.decode(errors="replace").strip().splitlines()[0]]
    if not (json.loads(r.stdout).get("page") or {}).get("port"):
        return None
    server = subprocess.Popen([args.server, "--no-audio", "--port", str(pages.free_port()), "--root", folder,
                               "--page-port", "0", "--play", "-"],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    server.stdin.write(r.stdout.decode())
    server.stdin.close()
    port = None
    deadline = time.time() + 15
    while time.time() < deadline and port is None:
        line = server.stdout.readline()
        if not line:
            break
        m = re.search(r"pages on port (\d+)", line)
        port = int(m.group(1)) if m else None
    tab = None
    try:
        if port is None:
            return [f"{name}: the server printed no page port"]
        tab = browser.open(f"http://localhost:{port}/", *PAGE_SIZES[0])
        time.sleep(1.5)  # the socket opens and the page syncs
        for w, h in PAGE_SIZES:
            tab.resize(w, h)
            time.sleep(0.5)
            count = tab.evaluate(TABS) or 0
            for i in range(max(count, 1)):
                if count:
                    tab.evaluate(f"document.querySelectorAll('es-tabs [role=tab]')[{i}].click()")
                    time.sleep(0.4)
                where = f"{name} at {w} x {h}" + (f", tab {i + 1}" if count else "")
                found += check(tab, where)
    finally:
        if tab:
            tab.close()
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
    return found


def audit_site(browser):
    site = os.path.join(ROOT, "build", "site")
    if not os.path.exists(os.path.join(site, "index.html")):
        return ["site: build/site/index.html is missing; build it with cmake --build build --target site"]
    files = ["index.html"] + sorted(os.path.relpath(p, site) for p in glob.glob(os.path.join(site, "docs", "**", "*.html"),
                                                                                 recursive=True))
    files = [f for f in files if not re.search(r"(^|/)(genindex|search|_static|_sources)", f)]
    port = pages.free_port()
    server = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", site],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    found = []
    tab = None
    try:
        time.sleep(0.8)
        tab = browser.open("about:blank", *SITE_SIZES[0])
        for w, h in SITE_SIZES:
            tab.resize(w, h)
            for f in files:
                tab.navigate(f"http://127.0.0.1:{port}/{f}")
                time.sleep(0.4)
                found += check(tab, f"site {f} at {w} x {h}")
    finally:
        if tab:
            tab.close()
        server.terminate()
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--only", nargs="*", default=None, help="the pieces to check (default: every example)")
    parser.add_argument("--no-pages", action="store_true")
    parser.add_argument("--no-site", action="store_true")
    parser.add_argument("--server", default=os.path.join(ROOT, "build", "bin", "espresso-server"))
    parser.add_argument("--client", default=os.path.join(ROOT, "build", "bin", "espresso-client"))
    parser.add_argument("--chrome", default=None)
    args = parser.parse_args()
    browser = Browser(args.chrome)
    report = {}
    try:
        if not args.no_pages:
            folders = sorted(glob.glob(os.path.join(ROOT, "examples", "*", ""))) + [WORST]
            if args.only is not None:
                folders = [f for f in folders if os.path.basename(f.rstrip("/")) in args.only]
            for folder in folders:
                found = audit_page(args, browser, folder)
                if found is None:
                    continue
                report[os.path.basename(folder.rstrip("/"))] = found
                print(f"{os.path.basename(folder.rstrip('/')):<22} {'ok' if not found else f'{len(found)} failed'}")
        if not args.no_site:
            report["site"] = audit_site(browser)
            print(f"{'site':<22} {'ok' if not report['site'] else str(len(report['site'])) + ' failed'}")
    finally:
        browser.close()
    os.makedirs(os.path.join(ROOT, "build", "audit"), exist_ok=True)
    with open(os.path.join(ROOT, "build", "audit", "layout.json"), "w") as f:
        json.dump(report, f, indent=2)
    failures = [line for found in report.values() for line in found]
    for line in failures:
        print("  " + line)
    print("every view reads" if not failures else f"{len(failures)} failures")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
