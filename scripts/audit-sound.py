#!/usr/bin/env python3
"""The sound audit (local-docs/m10.md §4.4): does every example sound at a
common loudness, without clipping, DC, or a mono image where it should be
stereo?

usage: scripts/audit-sound.py [--only NAME ...] [--pieces DIR ...] [-j N]
                              [--server PATH] [--client PATH]

For each piece, two offline renders (`espresso-server --render --events`):

- default: the piece as it opens, its page's start values sent, and, for a
  piece with page keys, the control audit's chord;
- keys: for a piece with page keys, eight notes held at velocity 127;
- controls: every page control at its maximum, with the default's chord.

The default is measured: integrated loudness (ITU-R BS.1770-4, LUFS), sample
peak, samples at or past full scale, DC per channel (low-passed at DC_HZ,
over the last DC_SECONDS), whether the two
channels are identical, and the time to the first sound; the others for
peak and clipping. A piece fails when its default loudness is outside
TARGET ± TOLERANCE, when a render reaches its audio-out's ceiling (the
guard limiter there, which has no lookahead, holding it), when a channel's DC reaches DC_LIMIT, or when its channels
are identical; scripts/audit-sound.json excuses a check per piece with a
reason ({"piece": {"excused": {"check": "reason"}}}, checks: loudness,
clipping, dc, mono), or skips the piece ("skip": "reason"). It reads the
control audit's settings (scripts/audit-controls.json) for each piece's
start values, keys, input file, ranges, and web data. The report goes to standard
output and, in full, to build/audit/sound.json. Exits 1 when a check
fails without an excuse.
"""
import argparse
import concurrent.futures
import importlib.util
import json
import math
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGET = -18.0      # LUFS, the user's choice (2026-11-28)
TOLERANCE = 2.0     # LUFS either way
DC_LIMIT = 0.001
DC_SECONDS = 2.0
DC_HZ = 0.5
SILENCE = 1e-3      # the level under which a sample is silence, for the time to the first sound
SECONDS = 10.0
HARD_CHORD = [(0.25, n, 127) for n in (36, 48, 55, 60, 64, 67, 72, 76)] + \
             [(4.0, n, 0) for n in (36, 48, 55, 60, 64, 67, 72, 76)]


def load_controls_audit():
    spec = importlib.util.spec_from_file_location("audit_controls", os.path.join(ROOT, "scripts", "audit-controls.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


controls = load_controls_audit()


def biquad(x, b, a):
    """Direct form I, in place of a library: the K-weighting's two stages."""
    b0, b1, b2 = b
    _, a1, a2 = a
    y = [0.0] * len(x)
    x1 = x2 = y1 = y2 = 0.0
    for i, v in enumerate(x):
        out = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1, y2, y1 = x1, v, y1, out
        y[i] = out
    return y


def k_weighting(rate):
    """BS.1770-4's two filters for `rate`, from the standard's analog prototypes (pyloudnorm's derivation)."""
    f0, g, q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
    k = math.tan(math.pi * f0 / rate)
    vh = 10 ** (g / 20)
    vb = vh ** 0.4996667741545416
    a0 = 1 + k / q + k * k
    shelf = ([(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0],
             [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0])
    f0, q = 38.13547087602444, 0.5003270373238773
    k = math.tan(math.pi * f0 / rate)
    a0 = 1 + k / q + k * k
    high = ([1, -2, 1], [1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0])
    return shelf, high


def loudness(channels, rate):
    """Integrated loudness in LUFS, gated as BS.1770-4 gates it; None when every block is under -70 LUFS."""
    shelf, high = k_weighting(rate)
    weighted = [biquad(biquad(c, *shelf), *high) for c in channels]
    block, step = int(0.4 * rate), int(0.1 * rate)
    powers = []
    for start in range(0, len(weighted[0]) - block + 1, step):
        powers.append(sum(sum(v * v for v in c[start:start + block]) / block for c in weighted))
    lufs = lambda p: -0.691 + 10 * math.log10(p) if p > 0 else -math.inf
    gated = [p for p in powers if lufs(p) > -70]
    if not gated:
        return None
    relative = lufs(sum(gated) / len(gated)) - 10
    gated = [p for p in gated if lufs(p) > relative]
    return lufs(sum(gated) / len(gated))


def dc_of(channel, rate):
    """A standing offset: the channel through two one-pole low-passes at DC_HZ, which leave an offset and take a
    note's partial cycles out (a 55 Hz saw by about 80 dB), averaged over the last DC_SECONDS."""
    a = math.exp(-2 * math.pi * DC_HZ / rate)
    y1 = y2 = 0.0
    tail = int(DC_SECONDS * rate)
    total = 0.0
    for i, v in enumerate(channel):
        y1 = v + a * (y1 - v)
        y2 = y1 + a * (y2 - y1)
        if i >= len(channel) - tail:
            total += y2
    return total / min(tail, len(channel)) if channel else 0.0


def measure(samples, channel_count, rate, top=1.0):
    channels = [list(samples[c::channel_count]) for c in range(channel_count)]
    peak = max((abs(v) for v in samples), default=0.0)
    first = next((i for i, v in enumerate(samples) if abs(v) > SILENCE), None)
    return {
        "lufs": loudness(channels, rate),
        "peak": peak,
        "ceiling": top,
        "clipped": sum(1 for v in samples if abs(v) >= top - 1e-6),
        "dc": [dc_of(c, rate) for c in channels],
        "identical": channel_count >= 2 and channels[0] == channels[1],
        "first": None if first is None else first // channel_count / rate,
    }


def ceiling_of(ir):
    """The lowest ceiling of the piece's audio-out nodes: full scale for the clipping check (1 by default)."""
    return min((n["params"].get("ceiling", 1.0) for n in ir["nodes"] if n["type"] == "audioOut"), default=1.0)


def render(args, folder, ir_path, name, events, seconds, sound, top):
    work = os.path.dirname(ir_path)
    ev = os.path.join(work, name + ".events")
    with open(ev, "w") as f:
        f.write("\n".join(json.dumps(e) for e in events) + "\n")
    wav = os.path.join(work, name + ".wav")
    import subprocess
    r = subprocess.run([args.server, "--render", ir_path, "--out", wav, "--seconds", str(seconds), "--root", folder,
                        "--events", ev] + (["--input", sound] if sound else []), capture_output=True, text=True)
    if r.returncode != 0:
        return None, r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "render failed"
    samples, channel_count = controls.read_wav(wav)
    return measure(samples, channel_count, 48000, top), None


def audit_piece(args, allow, settings_of, folder):
    name = os.path.basename(folder.rstrip("/"))
    mine = allow.get(name, {})
    result = {"piece": name, "failures": [], "excused": {}}
    if mine.get("skip"):
        result["skipped"] = mine["skip"]
        return result
    entry = controls.entry_of(folder)
    ir, error = controls.compile_ir(args.client, entry, folder) if entry else (None, "no entry file")
    if ir is None:
        result["failures"].append("does not compile: " + error)
        return result
    work = os.path.join(ROOT, "build", "audit", "sound", name)
    os.makedirs(work, exist_ok=True)
    ir_path = os.path.join(work, "piece.ir.json")
    with open(ir_path, "w") as f:
        json.dump(ir, f)
    settings = settings_of.get(name, {})
    keyed = controls.has_keys(ir) or settings.get("keys")
    seconds = max(settings.get("seconds", SECONDS), SECONDS)
    start = [{"t": 0, "address": a, "args": [v]} for a, v in settings.get("start", {}).items()]
    start += controls.web_events(settings, seconds)
    sound = os.path.join(ROOT, settings["input"]) if settings.get("input") else None
    page = [(a, *settings.get("ranges", {}).get(a, (lo, hi)), n) for a, _, lo, hi, n in controls.controls_of(ir)]
    default = start + ([{"t": t, "address": "/note", "args": [n, v]} for t, n, v in controls.CHORD] if keyed else [])
    renders = [("default", default),
               ("controls", default + [{"t": 0, "address": a, "args": [hi] * n} for a, _, hi, n in page])]
    if keyed:
        renders.append(("keys", start + [{"t": t, "address": "/note", "args": [n, v]} for t, n, v in HARD_CHORD]))
    for kind, events in renders:
        measured, error = render(args, folder, ir_path, kind, events, seconds, sound, ceiling_of(ir))
        if error:
            result["failures"].append(f"{kind}: {error}")
            continue
        result[kind] = measured

    def check(name_, failed, text):
        if not failed:
            return
        reason = mine.get("excused", {}).get(name_)
        if reason:
            result["excused"][name_] = reason
        else:
            result["failures"].append(text)

    d = result.get("default")
    if d:
        lufs = d["lufs"]
        check("loudness", lufs is None or abs(lufs - TARGET) > TOLERANCE,
              f"loudness {'silent' if lufs is None else f'{lufs:.1f} LUFS'}, not {TARGET:.0f} ± {TOLERANCE:.0f}")
        check("dc", max(abs(v) for v in d["dc"]) >= DC_LIMIT, f"DC {max(d['dc'], key=abs):+.4f}")
        check("mono", d["identical"], "left and right identical")
    for kind in ("default", "controls", "keys"):
        m = result.get(kind)
        if m:
            check("clipping", m["clipped"] > 0,
                  f"{kind}: {m['clipped']} samples at audio-out's ceiling {m['ceiling']:.3f} (peak {m['peak']:.2f})")
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--only", nargs="*", default=[])
    p.add_argument("--pieces", nargs="*", default=[os.path.join(ROOT, "examples")])
    p.add_argument("-j", type=int, default=2)
    p.add_argument("--server", default=os.path.join(ROOT, "build", "bin", "espresso-server"))
    p.add_argument("--client", default=os.path.join(ROOT, "build", "bin", "espresso-client"))
    args = p.parse_args()
    allow = json.load(open(os.path.join(ROOT, "scripts", "audit-sound.json")))
    settings_of = json.load(open(os.path.join(ROOT, "scripts", "audit-controls.json")))
    folders = []
    for base in args.pieces:
        for name in sorted(os.listdir(base)):
            folder = os.path.join(base, name)
            if os.path.isdir(folder) and (not args.only or name in args.only):
                folders.append(folder)
    with concurrent.futures.ThreadPoolExecutor(args.j) as pool:
        results = list(pool.map(lambda f: audit_piece(args, allow, settings_of, f), folders))
    os.makedirs(os.path.join(ROOT, "build", "audit"), exist_ok=True)
    with open(os.path.join(ROOT, "build", "audit", "sound.json"), "w") as f:
        json.dump(results, f, indent=1)
    failed = 0
    print(f"{'piece':22} {'LUFS':>6} {'peak':>5} {'ctrls':>5} {'keys':>5} {'DC':>8} {'first':>6}  verdict")
    for r in results:
        d, c, k = (r.get(kind) or {} for kind in ("default", "controls", "keys"))
        lufs = d.get("lufs")
        cells = [f"{lufs:6.1f}" if lufs is not None else "     -", f"{d.get('peak', 0):5.2f}", f"{c.get('peak', 0):5.2f}",
                 f"{k['peak']:5.2f}" if k else "    -",
                 f"{max(d.get('dc', [0]), key=abs):+8.4f}", f"{d['first']:6.2f}" if d.get("first") is not None else "     -"]
        verdict = "skipped: " + r["skipped"] if r.get("skipped") else "; ".join(r["failures"]) or "ok"
        if r["failures"]:
            failed += 1
        print(f"{r['piece']:22} {' '.join(cells)}  {verdict}")
    print(f"{failed} of {len(results)} pieces fail" if failed else "every piece passes")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
