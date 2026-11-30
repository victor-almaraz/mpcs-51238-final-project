#!/usr/bin/env python3
"""The page audit (local-docs/harness.md, step 4): every example's page,
drawn or its own, in headless Chrome, as a user sees and uses it.

usage: scripts/audit-pages.py [--only NAME ...] [--pieces DIR ...]
                              [--server PATH] [--client PATH] [--chrome PATH]

For each piece with a page, the audit plays it on a server without audio
(`--page-port 0`) and opens its page. Then it checks:

- Geometry, at 1400 x 1000 and at 768 x 1024: no two texts of different
  controls overlap or stand one over the other with less than 6 px between
  them (a value reading as the next row's label). The window's chrome (the
  status line and the zoom bar) floats on a backing of its own and is not
  compared.
- State: another page connection sets every control to a value other than
  its start. The open page must show a value other than the start (the
  control may snap it to a step). A second page, as a page dragged into a
  window of its own, must open showing the same values, and so must a
  reload. The server must hold the same values afterwards.
- Displays: a pedal's LED, where no lamp takes its place, lights while its
  footswitch engages the pedal and goes out while it bypasses it.

Text drawn in SVG (a hand-drawn panel's legends) is left to the
screenshots. scripts/audit-pages.json gives, per piece, a reason for each
pair of texts whose closeness is by design, as [first, second, reason]
with * matching any text, and "probes" for state that is not a control
(the rack's cables): {"set": {"/address": value}, "probe": "JavaScript"},
whose result must change on the open page and be the same on a second
page and after a reload. "automated" names, with a reason, each address
the piece itself also sets (a coin that turns a freeze over, a pedal that
moves its footswitch): its value may change between the checks, so a reload
must show what the server holds, not the value set before. Screenshots go
to build/audit/pages/, the full
report to build/audit/pages.json. Exits 1 when a check fails.
"""
import argparse
import fnmatch
import json
import os
import re
import socket
import subprocess
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "harness"))
from devtools import Browser  # noqa: E402
from websocket import WebSocket  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZES = [(1400, 1000), (768, 1024)]
# Two stacked texts closer than this read as one block: a value as the next
# row's label (2.6 px in grain-cloud's Grains section before its fix).
GAP = 6
CONTROLS = "es-knob, es-slider, es-toggle, es-footswitch, es-drawbar"

# Every visible text box, through shadow roots, with its element's identity.
TEXTS = r"""(() => {
  const boxes = [];
  let id = 0;
  const ids = new WeakMap();
  const idOf = (el) => { if (!ids.has(el)) ids.set(el, ++id); return ids.get(el); };
  // The control or display a text belongs to: its nearest es-* element,
  // across shadow roots, so a readout's label over its own value is one
  // control's design, and texts of two controls are compared.
  const controlOf = (el) => {
    for (let e = el; e; e = e.parentElement || e.getRootNode().host) {
      if (e.localName?.startsWith("es-") && !["es-page", "es-panel", "es-section", "es-pedalboard",
          "es-synth", "es-canvas", "es-tab", "es-tabs"].includes(e.localName)) return e;
    }
    return el;
  };
  const visit = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = walker.currentNode; n; n = walker.nextNode()) {
      if (n.nodeType === 1 && n.shadowRoot) visit(n.shadowRoot);
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      const el = n.parentElement;
      // Text drawn in SVG, a hand-drawn panel's legends, is left to the
      // screenshots: its boxes carry the font's padding.
      if (!el || el.closest("script, style, title") || el.closest("svg")) continue;
      // The window's chrome floats over the canvas, on a backing of its own:
      // the status line and the zoom bar.
      if (el.closest("es-status, .es-canvas-bar")) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const b of range.getClientRects())
        if (b.width > 0.5 && b.height > 0.5)
          boxes.push({ text: n.textContent.trim().slice(0, 24), el: idOf(controlOf(el)), x: b.left, y: b.top, w: b.width, h: b.height });
    }
  };
  visit(document);
  return boxes;
})()"""

# The page's value controls: address, value, and range.
LIST = """[...document.querySelectorAll('%s')].filter((c) => c.getAttribute('address')).map((c) => ({
  address: c.getAttribute('address'), kind: c.localName, value: c.value,
  min: Number(c.getAttribute('min') ?? 0), max: Number(c.getAttribute('max') ?? 1),
  steps: Number(c.getAttribute('steps') ?? 0), options: c.getAttribute('options') }))""" % CONTROLS

VALUES = """Object.fromEntries([...document.querySelectorAll('%s')].filter((c) => c.getAttribute('address'))
  .map((c) => [c.getAttribute('address'), c.value]))""" % CONTROLS

# Each pedal whose LED is its own (no lamp in its place): its footswitch's
# address and whether the LED is lit.
LEDS = """[...document.querySelectorAll('es-pedal')].filter((p) => !p.querySelector(':scope > es-lamp'))
  .map((p) => ({ pedal: p.getAttribute('label'), address: p.querySelector(':scope > es-footswitch')?.getAttribute('address'),
                 lit: p.shadowRoot?.querySelector('.led')?.classList.contains('on') ?? null }))
  .filter((p) => p.address)"""


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def entry_of(folder):
    name = os.path.basename(folder.rstrip("/"))
    for candidate in ("main.lisp", name + ".lisp"):
        if os.path.exists(os.path.join(folder, candidate)):
            return os.path.join(folder, candidate)
    return None


def overlaps(boxes):
    """Pairs of texts of different elements that overlap or touch, stacked."""
    found = []
    for i, a in enumerate(boxes):
        for b in boxes[i + 1:]:
            if a["el"] == b["el"]:
                continue
            ix = min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"])
            iy = min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"])
            narrower = min(a["w"], b["w"])
            if ix > 1 and iy > 1:
                found.append(("overlap", a, b))
            elif ix > 0.5 * narrower and -GAP < iy <= 1:
                found.append(("touching", a, b))
    return found


def close_to(a, b):
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(a - b) <= 1e-3 * max(1.0, abs(a), abs(b))
    return a == b


def other_value(c):
    """A value for control c other than its start, inside its range."""
    if c["kind"] in ("es-toggle", "es-footswitch"):
        return 0 if c["value"] == 1 else 1
    lo, hi = c["min"], c["max"]
    if c["steps"] and c["steps"] > 1:
        n = int(c["steps"])
        return lo + (hi - lo) * ((0 if c["value"] != lo else n - 1) / (n - 1))
    candidate = lo + 0.73 * (hi - lo)
    return candidate if not close_to(candidate, c["value"]) else lo + 0.27 * (hi - lo)


class PageClient:
    """Another page on the port: sends values and asks for the server's."""

    def __init__(self, port):
        self.ws = WebSocket("127.0.0.1", port, "/osc", origin=f"http://localhost:{port}", host_header="localhost")

    def send(self, messages):
        self.ws.send(json.dumps(messages))

    def kept(self):
        self.send([["/espresso/sync"]])
        values = {}
        deadline = time.time() + 5
        while time.time() < deadline:
            text = self.ws.receive(timeout=1)
            if text is None:
                continue
            for m in json.loads(text):
                if m[0] == "/espresso/synced":
                    return values
                if len(m) > 1:
                    values[m[0]] = m[1]
        return values

    def close(self):
        self.ws.close()


def audit(args, browser, folder):
    name = os.path.basename(folder.rstrip("/"))
    result = {"piece": name, "failures": [], "notes": []}
    fail = result["failures"].append
    entry = entry_of(folder)
    if not entry:
        result["notes"].append("no entry file")
        return result
    r = subprocess.run([args.client, "--compile", entry, "--root", folder], capture_output=True)
    if r.returncode != 0:
        fail("does not compile: " + r.stderr.decode(errors="replace").strip().splitlines()[0])
        return result
    if not (json.loads(r.stdout).get("page") or {}).get("port"):
        result["notes"].append("no page")
        return result
    server = subprocess.Popen([args.server, "--no-audio", "--port", str(free_port()), "--root", folder,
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
    pages = []
    try:
        if port is None:
            fail("the server printed no page port")
            return result
        url = f"http://localhost:{port}/"
        time.sleep(0.5)
        first = browser.open(url, *SIZES[0])
        pages.append(first)
        time.sleep(1.5)  # the socket opens, the page syncs and sends
        shots = os.path.join(ROOT, "build", "audit", "pages")
        os.makedirs(shots, exist_ok=True)
        # Geometry, at each size.
        for w, h in SIZES:
            first.resize(w, h)
            time.sleep(0.4)
            first.screenshot(os.path.join(shots, f"{name}-{w}x{h}.png"))
            for kind, a, b in overlaps(first.evaluate(TEXTS)):
                reason = next((r for x, y, r in args.allow.get(name, {}).get("close", [])
                               if fnmatch.fnmatchcase(a["text"], x) and fnmatch.fnmatchcase(b["text"], y)), None)
                if reason:
                    result["notes"].append(f"{a['text']!r} over {b['text']!r}: {reason}")
                else:
                    fail(f"{w}x{h}: {kind}: {a['text']!r} and {b['text']!r} at ({a['x']:.0f}, {a['y']:.0f})")
        first.resize(*SIZES[0])
        # State: another connection sets every control off its start.
        probes = args.allow.get(name, {}).get("probes", [])
        before = [first.evaluate(p["probe"]) for p in probes]
        controls = first.evaluate(LIST) or []
        result["controls"] = len(controls)
        if not controls:
            result["notes"].append("no value controls")
        wanted = {c["address"]: other_value(c) for c in controls}
        start = {c["address"]: c["value"] for c in controls}
        client = PageClient(port)
        try:
            client.send([[a, v] for a, v in wanted.items()] +
                        [[a, v] for p in probes for a, v in p["set"].items()])
            time.sleep(1.0)
            # The open page shows each value, as its control snaps it.
            shown = first.evaluate(VALUES)
            for a, v in wanted.items():
                if close_to(shown.get(a), start[a]):
                    fail(f"the open page still shows {a} = {start[a]} after another page set {v}")
            probed = [first.evaluate(p["probe"]) for p in probes]
            for p, b, a in zip(probes, before, probed):
                if a == b:
                    fail(f"the open page's {p['probe']!r} stays {b} after another page set {p['set']}")
            second = browser.open(url, *SIZES[0])
            pages.append(second)
            time.sleep(2.0)
            for p, a in zip(probes, probed):
                if second.evaluate(p["probe"]) != a:
                    fail(f"a second page's {p['probe']!r} is {second.evaluate(p['probe'])}, not {a}")
            again = second.evaluate(VALUES)
            for a in wanted:
                if not close_to(again.get(a), shown.get(a)):
                    fail(f"a second page (a page in its own window) opens with {a} = {again.get(a)}, "
                         f"not {shown.get(a)} as the open page shows")
            first.reload()
            time.sleep(2.0)
            for p, a in zip(probes, probed):
                if first.evaluate(p["probe"]) != a:
                    fail(f"after a reload, {p['probe']!r} is {first.evaluate(p['probe'])}, not {a}")
            again = first.evaluate(VALUES)
            kept = client.kept()
            automated = args.allow.get(name, {}).get("automated", {})
            for a, why in automated.items():
                result["notes"].append(f"{a} is set by the piece too: {why}")
                if not close_to(again.get(a), kept.get(a)):
                    fail(f"a reload shows {a} = {again.get(a)}, but the server holds {kept.get(a)}")
            for a in wanted:
                if a in automated:
                    continue
                if not close_to(again.get(a), shown.get(a)):
                    fail(f"a reload shows {a} = {again.get(a)}, not {shown.get(a)}")
            for a in wanted:
                if a in automated:
                    continue
                if not close_to(kept.get(a), shown.get(a)):
                    fail(f"after the second page and the reload, the server holds {a} = {kept.get(a)}, "
                         f"not {shown.get(a)} as the pages show")
            # Displays: each own LED follows its footswitch.
            leds = first.evaluate(LEDS) or []
            result["leds"] = len(leds)
            result["probes"] = len(probes)
            for led in leds:
                for engaged in (0, 1):
                    client.send([[led["address"], engaged]])
                    time.sleep(0.4)
                    lit = next((p["lit"] for p in first.evaluate(LEDS) if p["address"] == led["address"]), None)
                    if lit != bool(engaged):
                        fail(f"pedal {led['pedal']}: LED {'lit' if lit else 'dark'} with its footswitch at {engaged}")
        finally:
            client.close()
    finally:
        for p in pages:
            p.close()
        server.terminate()
        try:
            server.wait(timeout=10)
        except subprocess.TimeoutExpired:
            server.kill()
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--only", nargs="*")
    p.add_argument("--pieces", nargs="*", help="audit these project folders in place of the examples")
    p.add_argument("--server", default=os.path.join(ROOT, "build", "bin", "espresso-server"))
    p.add_argument("--client", default=os.path.join(ROOT, "build", "bin", "espresso-client"))
    p.add_argument("--chrome", default=None)
    args = p.parse_args()
    with open(os.path.join(ROOT, "scripts", "audit-pages.json")) as f:
        args.allow = json.load(f)
    examples = os.path.join(ROOT, "examples")
    folders = args.pieces or sorted(os.path.join(examples, d) for d in os.listdir(examples)
                                    if os.path.isdir(os.path.join(examples, d)))
    if args.only:
        folders = [f for f in folders if os.path.basename(f.rstrip("/")) in args.only]
    browser = Browser(args.chrome)
    report, failures = [], 0
    try:
        for folder in folders:
            r = audit(args, browser, os.path.abspath(folder))
            report.append(r)
            status = "FAILED" if r["failures"] else "ok"
            extra = (f", {r['controls']} controls, {r.get('leds', 0)} LEDs, {r.get('probes', 0)} probes"
                     if "controls" in r else "")
            notes = f" ({'; '.join(r['notes'])})" if r["notes"] else ""
            print(f"{r['piece']}: {status}{extra}{notes}")
            for f in r["failures"]:
                print("  " + f)
            failures += len(r["failures"])
    finally:
        browser.close()
    os.makedirs(os.path.join(ROOT, "build", "audit"), exist_ok=True)
    with open(os.path.join(ROOT, "build", "audit", "pages.json"), "w") as f:
        json.dump(report, f, indent=1)
    print(f"{failures} failed" if failures else "every page passes")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
