#!/usr/bin/env python3
"""The control audit (local-docs/harness.md, step 3): does every page
control of every example and editor template change what the piece plays,
and does every library effect have the controls a player expects?

usage: scripts/audit-controls.py [--only NAME ...] [--pieces DIR ...] [-j N]
                                 [--seconds S] [--server PATH] [--client PATH]

For each piece, the audit compiles it and renders it offline with
`espresso-server --render --events` twice for each page control: once with
the control at its minimum and once at its maximum, sent at the start, the
other controls at their starting values. A piece that has page keys
(`/note`) gets the same chord in every render, so instruments sound. A
control whose two renders do not differ, or a piece silent in both, is
flagged.

Then it draws every effect of std/effects as a pedal and compares the
pedal's controls with the ones a player expects of that kind of effect
(EXPECTED below).

scripts/audit-controls.json holds, per piece, a render length when the
piece is slow to sound ("seconds"), and a reason for each address (or
pattern with *) whose flag is expected ("excused"); a reason that starts
with "skip:" skips the control. "with" names, for a control whose effect
waits on another, the values to give the others in both of its renders,
as {"/address": value}. "start" gives values sent at the start of every
render, as a page of its own sends them when it connects, and "keys": true
plays the chord to a piece whose page keys the audit cannot see. "input"
names an audio file, from the repository's root, played into the piece's
audio inputs. "ranges" gives a page of its own's control ranges, which the
IR does not hold, as {"/address": [low, high]}; others take 0 to 1. "web"
stands in for a piece's web source in every render, as {"url": URL,
"every": seconds, "data": [documents], "event": name}: the documents, in
turn, from 0.1 s on, at that interval (m10.md §4.3). The report goes to standard output and, in full,
to build/audit/controls.json. Exits 1 when a flag is not excused.
"""
import argparse
import array
import concurrent.futures
import fnmatch
import json
import math
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SENDS = {"knob", "slider", "toggle", "footswitch", "drawbar", "select", "xy", "button", "clips"}
# The chord every render of a piece with page keys plays: held, let go, and
# a second note, so attacks, sustains, and releases all sound.
CHORD = [(0.25, n, 100) for n in (48, 60, 64, 67)] + [(1.25, n, 0) for n in (48, 60, 64, 67)] + \
        [(1.6, 72, 100), (2.2, 72, 0)]
# The controls a player expects on a pedal of each library effect, by the
# pedal's knob labels (harness.md §1: echo and granular-delay shipped
# without a time knob).
EXPECTED = {
    "Echo": {"Time", "Feedback", "Mix"},
    "Chorus": {"Rate", "Depth", "Mix"},
    "Reverb": {"Size", "Damping", "Mix"},
    "Overdrive": {"Drive", "Tone", "Level"},
    "Granular delay": {"Time", "Density", "Duration", "Mix"},
    "Spectral delay": {"Time", "Feedback", "Mix"},
    "Freeze": {"Hold"},
}
THRESHOLD = 1e-4  # the smallest relative difference that counts as a change


def entry_of(folder):
    name = os.path.basename(folder.rstrip("/"))
    for candidate in ("main.lisp", name + ".lisp"):
        path = os.path.join(folder, candidate)
        if os.path.exists(path):
            return path
    return None


def compile_ir(client, entry, folder):
    r = subprocess.run([client, "--compile", entry, "--root", folder], capture_output=True)
    if r.returncode != 0:
        return None, r.stderr.decode(errors="replace").strip()
    return json.loads(r.stdout), None


def walk(node):
    if isinstance(node, dict):
        yield node
        for v in node.values():
            yield from walk(v)
    elif isinstance(node, list):
        for v in node:
            yield from walk(v)


def controls_of(ir):
    """The page's sending controls, each (address, label, low, high, args)."""
    page = ir.get("page") or {}
    found = {}
    for n in walk(page.get("layout", {})):
        kind, address = n.get("kind"), n.get("address")
        if kind not in SENDS or not address or address in found:
            continue
        p = n.get("params", {})
        if kind == "select":
            low, high = 0, max(len(p.get("options", "").split(",")) - 1, 1) if isinstance(p.get("options"), str) \
                else max(len(p.get("options", [])) - 1, 1)
        elif kind in ("toggle", "footswitch", "button"):
            low, high = 0, 1
        elif kind == "clips":
            low, high = -1, 0  # nothing playing, and the first slot
        else:
            low, high = p.get("min", 0.0), p.get("max", 1.0)
        found[address] = (address, n.get("label", ""), low, high, 2 if kind == "xy" else 1)
    if not found:
        # A page of its own (ui/index.html): the addresses its piece reads,
        # over 0 to 1, as the page's ranges are not in the IR.
        for n in ir["nodes"]:
            a = n["params"].get("address") if n["type"] == "oscIn" else None
            if a and a != "/note" and a not in found:
                found[a] = (a, a, 0.0, 1.0, 1)
    return list(found.values())


def has_keys(ir):
    return any(n["type"] == "oscIn" and n["params"].get("address") == "/note" for n in ir["nodes"])


def read_wav(path):
    data = open(path, "rb").read()
    i, channels, raw = 12, 1, b""
    while i < len(data):
        cid, size = data[i:i + 4], int.from_bytes(data[i + 4:i + 8], "little")
        if cid == b"fmt ":
            channels = int.from_bytes(data[i + 10:i + 12], "little")
        elif cid == b"data":
            raw = data[i + 8:i + 8 + size]
        i += 8 + size + (size & 1)
    return array.array("f", raw), channels


def rms(x):
    return math.sqrt(sum(v * v for v in x) / len(x)) if x else 0.0


def difference(a, b):
    n = min(len(a), len(b))
    d = math.sqrt(sum((a[k] - b[k]) ** 2 for k in range(n)) / n) if n else 0.0
    return d, rms(a), rms(b)


def render(args, piece, ir_path, name, events, seconds, sound=None):
    work = os.path.dirname(ir_path)
    ev = os.path.join(work, name + ".events")
    with open(ev, "w") as f:
        f.write("\n".join(json.dumps(e) for e in events) + "\n")
    wav = os.path.join(work, name + ".wav")
    r = subprocess.run([args.server, "--render", ir_path, "--out", wav, "--seconds", str(seconds),
                        "--root", piece, "--events", ev] + (["--input", sound] if sound else []),
                       capture_output=True, text=True)
    if r.returncode != 0:
        return None, r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "render failed"
    return read_wav(wav)[0], None


def web_events(settings, seconds):
    """The web data of a piece's settings ("web"), as --events lines over @p seconds."""
    web = settings.get("web")
    if not web:
        return []
    events, t, i = [], 0.1, 0
    while t < seconds:
        line = {"t": round(t, 3), "web": web["url"], "data": web["data"][i % len(web["data"])]}
        if web.get("event"):
            line["event"] = web["event"]
        events.append(line)
        t, i = t + web["every"], i + 1
    return events


def excused(allow, piece_name, address):
    for pattern, reason in allow.get(piece_name, {}).get("excused", {}).items():
        if fnmatch.fnmatchcase(address, pattern):
            return reason
    return None


def audit_piece(args, allow, folder, pool):
    name = os.path.basename(folder.rstrip("/"))
    entry = entry_of(folder)
    result = {"piece": name, "controls": [], "error": None}
    if not entry:
        result["error"] = "no entry file"
        return result
    ir, error = compile_ir(args.client, entry, folder)
    if ir is None:
        result["error"] = "does not compile: " + error
        return result
    work = os.path.join(ROOT, "build", "audit", "controls", name)
    os.makedirs(work, exist_ok=True)
    ir_path = os.path.join(work, "piece.ir.json")
    with open(ir_path, "w") as f:
        json.dump(ir, f)
    settings = allow.get(name, {})
    keys = [{"t": t, "address": "/note", "args": [n, v]} for t, n, v in CHORD] \
        if has_keys(ir) or settings.get("keys") else []
    seconds = allow.get(name, {}).get("seconds", args.seconds)
    start = [{"t": 0, "address": a, "args": [v]} for a, v in settings.get("start", {}).items()]
    start += web_events(settings, seconds)
    sound = os.path.join(ROOT, settings["input"]) if settings.get("input") else None
    controls = [(a, l, *settings.get("ranges", {}).get(a, (lo, hi)), n) for a, l, lo, hi, n in controls_of(ir)]
    result["seconds"] = seconds
    jobs = {}
    for address, label, low, high, count in controls:
        reason = excused(allow, name, address)
        entry_ = {"address": address, "label": label, "low": low, "high": high, "excused": reason}
        result["controls"].append(entry_)
        if reason and reason.startswith("skip:"):
            entry_["verdict"] = "skipped"
            continue
        others = allow.get(name, {}).get("with", {}).get(address, {})
        if others:
            entry_["with"] = others
        for end, value in (("low", low), ("high", high)):
            events = start + [{"t": 0, "address": a, "args": [v]} for a, v in others.items()]
            events += [{"t": 0, "address": address, "args": [value] * count}] + keys
            jobs[pool.submit(render, args, folder, ir_path, f"{address.strip('/').replace('/', '_')}-{end}",
                             events, seconds, sound)] = (entry_, end)
    renders = {}
    for future in concurrent.futures.as_completed(jobs):
        entry_, end = jobs[future]
        renders[(entry_["address"], end)] = future.result()
    for entry_ in result["controls"]:
        if entry_.get("verdict") == "skipped":
            continue
        (a, ea), (b, eb) = renders[(entry_["address"], "low")], renders[(entry_["address"], "high")]
        if ea or eb:
            entry_["verdict"], entry_["detail"] = "error", ea or eb
            continue
        d, ra, rb = difference(a, b)
        entry_["difference"], entry_["rms"] = d, [ra, rb]
        if ra == 0.0 and rb == 0.0:
            entry_["verdict"] = "silent"
        elif d <= THRESHOLD * max(ra, rb):
            entry_["verdict"] = "no change"
        else:
            entry_["verdict"] = "changes"
    return result


def audit_library(args):
    """Each std/effects effect as a pedal: its controls against EXPECTED."""
    work = os.path.join(ROOT, "build", "audit", "controls", "_library")
    os.makedirs(work, exist_ok=True)
    piece = os.path.join(work, "main.lisp")
    with open(piece, "w") as f:
        f.write('(module main)\n(import "std/effects")\n(defpiece main ()\n'
                '  (let ((in (pipe :audio)) (out (pipe :audio)))\n'
                '    (audio-in :channel 0 :out in) (audio-out :in out :channel 0)\n'
                '    (page (chain in out (make echo) (make chorus) (make reverb) (make overdrive)\n'
                '                 (make granular-delay) (make spectral-delay) (make freeze)))))\n')
    with open(os.path.join(work, "project.lisp"), "w") as f:
        f.write('(project :name "library" :entry main :page-port 8000)\n')
    ir, error = compile_ir(args.client, piece, work)
    if ir is None:
        return [{"effect": "all", "missing": [], "error": error}]
    out = []
    for n in walk(ir["page"]["layout"]):
        if n.get("kind") != "pedal":
            continue
        labels = {c.get("label") for c in n.get("children", []) if c.get("kind") in SENDS}
        missing = sorted(EXPECTED.get(n.get("label"), set()) - labels)
        out.append({"effect": n.get("label"), "controls": sorted(l for l in labels if l), "missing": missing})
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--only", nargs="*", help="audit these pieces only")
    p.add_argument("--pieces", nargs="*", help="audit these project folders in place of the examples and templates")
    p.add_argument("-j", type=int, default=os.cpu_count() or 2, help="renders at once")
    p.add_argument("--seconds", type=float, default=3.0, help="each render's length")
    p.add_argument("--server", default=os.path.join(ROOT, "build", "bin", "espresso-server"))
    p.add_argument("--client", default=os.path.join(ROOT, "build", "bin", "espresso-client"))
    args = p.parse_args()
    with open(os.path.join(ROOT, "scripts", "audit-controls.json")) as f:
        allow = json.load(f)
    folders = sorted(os.path.join(ROOT, "examples", d) for d in os.listdir(os.path.join(ROOT, "examples"))
                     if os.path.isdir(os.path.join(ROOT, "examples", d)))
    folders += sorted(os.path.join(ROOT, "src", "apps", "editor", "templates", d)
                      for d in os.listdir(os.path.join(ROOT, "src", "apps", "editor", "templates"))
                      if os.path.isdir(os.path.join(ROOT, "src", "apps", "editor", "templates", d)))
    if args.pieces:
        folders = [os.path.abspath(f) for f in args.pieces]
    if args.only:
        folders = [f for f in folders if os.path.basename(f) in args.only]
    failures = 0
    report = {"pieces": [], "library": []}
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(args.j, 1)) as pool:
        for folder in folders:
            r = audit_piece(args, allow, folder, pool)
            report["pieces"].append(r)
            if r["error"]:
                print(f"{r['piece']}: {r['error']}")
                failures += 1
                continue
            flagged = [c for c in r["controls"] if c.get("verdict") in ("silent", "no change", "error")]
            print(f"{r['piece']}: {len(r['controls'])} controls, "
                  f"{sum(c.get('verdict') == 'changes' for c in r['controls'])} change the sound")
            for c in flagged:
                if c["excused"]:
                    print(f"  excused  {c['address']} ({c['verdict']}): {c['excused']}")
                else:
                    print(f"  FLAGGED  {c['address']} ({c['label']}): {c['verdict']}"
                          + (f", {c.get('detail')}" if c.get("detail") else ""))
                    failures += 1
    if not args.only and not args.pieces:
        report["library"] = audit_library(args)
        for e in report["library"]:
            if e.get("error"):
                print(f"library: does not compile: {e['error']}")
                failures += 1
            elif e["missing"]:
                print(f"library: {e['effect']} lacks {', '.join(e['missing'])}")
                failures += 1
        print(f"library: {len(report['library'])} effects checked against the expected controls")
    os.makedirs(os.path.join(ROOT, "build", "audit"), exist_ok=True)
    with open(os.path.join(ROOT, "build", "audit", "controls.json"), "w") as f:
        json.dump(report, f, indent=1)
    print(f"{failures} flagged" if failures else "every control changes the sound")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
