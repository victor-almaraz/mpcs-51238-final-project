"""--render --events presses a piece's page keys offline, and a message that
no node reads fails the render (local-docs/harness.md step 2); --input
plays an audio file into the render's inputs.

usage: python3 render_events_test.py SERVER CLIENT PROJECT_DIR ENTRY_FILE WORK_DIR [INPUT_PROJECT INPUT_FILE]

page-keys plays only from its keys, so its render is silent without
events. With a key pressed at 0.5 s and let go at 1 s, it sounds from
0.5 s and not before. An event at an address that no node reads makes the
render exit 1 and name the address. Exits 0 when all hold.
"""
import os
import struct
import subprocess
import sys

server, client, project, entry, work = sys.argv[1:6]
os.makedirs(work, exist_ok=True)
ir = os.path.join(work, "page-keys.ir.json")
with open(ir, "wb") as f:
    f.write(subprocess.run([client, "--compile", entry, "--root", project], check=True, capture_output=True).stdout)


def render(name, lines):
    events = os.path.join(work, name + ".events")
    with open(events, "w") as f:
        f.write("\n".join(lines) + "\n")
    wav = os.path.join(work, name + ".wav")
    r = subprocess.run([server, "--render", ir, "--out", wav, "--seconds", "1.5", "--root", project,
                        "--events", events], capture_output=True, text=True)
    return r, wav


def samples(wav):
    data = open(wav, "rb").read()
    i, channels, raw = 12, 1, b""
    while i < len(data):
        cid, size = data[i:i + 4], struct.unpack("<I", data[i + 4:i + 8])[0]
        if cid == b"fmt ":
            channels = struct.unpack("<H", data[i + 10:i + 12])[0]
        elif cid == b"data":
            raw = data[i + 8:i + 8 + size]
        i += 8 + size + (size & 1)
    return struct.unpack(f"<{len(raw) // 4}f", raw)[::channels]


def peak(x, start, end, rate=48000):
    return max((abs(v) for v in x[int(start * rate):int(end * rate)]), default=0.0)


failures = []
quiet, quiet_wav = render("none", [])
if quiet.returncode != 0:
    failures.append("a render without events failed: " + quiet.stderr)
elif peak(samples(quiet_wav), 0, 1.5) > 1e-6:
    failures.append("page-keys sounds with no key pressed")

keyed, keyed_wav = render("key", ['{"t": 0.5, "address": "/note", "args": [60, 100]}',
                                  '{"t": 1.0, "address": "/note", "args": [60, 0]}'])
if keyed.returncode != 0:
    failures.append("a render with a key failed: " + keyed.stderr)
else:
    x = samples(keyed_wav)
    if peak(x, 0, 0.49) > 1e-6:
        failures.append(f"sound before the key at 0.5 s: {peak(x, 0, 0.49)}")
    if peak(x, 0.5, 1.0) < 0.01:
        failures.append(f"no sound while the key is held: {peak(x, 0.5, 1.0)}")

wrong, _ = render("wrong", ['{"t": 0.5, "address": "/no-such-control", "args": [1]}'])
if wrong.returncode != 1 or "/no-such-control" not in wrong.stderr or "reaches no node" not in wrong.stderr:
    failures.append(f"an unread address did not fail the render: {wrong.returncode} {wrong.stderr!r}")

late, _ = render("late", ['{"t": 9, "address": "/note", "args": [60, 100]}'])
if late.returncode != 1 or "after the render's end" not in late.stderr:
    failures.append(f"an event after the end did not fail the render: {late.returncode} {late.stderr!r}")

if len(sys.argv) > 7:
    # A piece that reads audio input 1: silent without --input, sounding with it.
    project2, sound = sys.argv[6], sys.argv[7]
    entry2 = os.path.join(project2, os.path.basename(project2.rstrip("/")) + ".lisp")
    ir2 = os.path.join(work, "input.ir.json")
    with open(ir2, "wb") as f:
        f.write(subprocess.run([client, "--compile", entry2, "--root", project2], check=True,
                               capture_output=True).stdout)
    for name, extra in (("no-input", []), ("input", ["--input", sound])):
        wav = os.path.join(work, name + ".wav")
        r = subprocess.run([server, "--render", ir2, "--out", wav, "--seconds", "2", "--root", project2] + extra,
                           capture_output=True, text=True)
        level = peak(samples(wav), 0, 2) if r.returncode == 0 else None
        if r.returncode != 0:
            failures.append(f"render {name} failed: {r.stderr}")
        elif name == "no-input" and level > 1e-6:
            failures.append(f"sound without input: {level}")
        elif name == "input" and level < 0.01:
            failures.append(f"no sound with --input: {level}")
    bad = subprocess.run([server, "--render", ir2, "--out", os.path.join(work, "bad.wav"), "--seconds", "1",
                          "--root", project2, "--input", os.path.join(work, "missing.wav")],
                         capture_output=True, text=True)
    if bad.returncode != 1 or "cannot read" not in bad.stderr:
        failures.append(f"a missing --input file did not fail: {bad.returncode} {bad.stderr!r}")

for f in failures:
    print("FAILED:", f)
sys.exit(1 if failures else 0)
