#!/usr/bin/env python3
"""Writes the starter clips of the autoband example.

Every loop here is written by this script and dedicated to the public
domain (CC0 1.0). Run it from the examples/ folder; it rewrites
autoband/clips/ byte for byte. Each clip is a Standard MIDI File of format
0, 96 ticks a quarter note, four bars of 4/4 in E-flat major.

The loops follow Beach House's habits: diatonic progressions that dwell on
the iii and vi chords, inversions and added sixths and ninths, one chord a
bar, an organ that drones or pulses in eighths, a bass that holds its roots
or doubles them in eighths, and drum-machine patterns as plain as an
organ's rhythm presets. Three progressions, each with two variations in the
bass, the pad, and the lead, take the same slots in every bank, so a column
of the matrix always plays one progression:

  slots 1-2  I - vi - ii - iii6         Eb  Cm  Fm  Gm/Bb      (as in "Space Song")
  slots 3-4  IV - iii6 - I - vi(add9)   Ab  Gm/Bb  Eb  Cm(add9) (as in "Myth")
  slots 5-6  IV7 - I/V - ii7 - I        Ab7  Eb/Bb  Fm7  Eb    (as in "Norway")

The progressions are those of Hooktheory's TheoryTabs, transposed to
E-flat: https://www.hooktheory.com/theorytab/view/beach-house/space-song,
.../myth, and .../norway. Only the progressions come from those songs; the
voicings, rhythms, and melodies here are this script's own. The melodies
are drawn from each progression: chord tones on beats 1 and 3, some joined
by a passing note of the E-flat major pentatonic scale.
"""

import os
import struct

DIVISION = 96
BARS = 4
BEATS = 4 * BARS


def quantity(v):
    """A MIDI variable-length quantity."""
    out = [v & 0x7F]
    v >>= 7
    while v:
        out.insert(0, 0x80 | (v & 0x7F))
        v >>= 7
    return bytes(out)


def midi_file(notes, channel=0):
    """Notes as (start, length, note, velocity), in beats, as a format 0
    file four bars long."""
    events = []
    for start, length, note, velocity in notes:
        on = round(start * DIVISION)
        off = round((start + length) * DIVISION)
        events.append((on, 1, bytes([0x90 | channel, note, velocity])))
        events.append((off, 0, bytes([0x80 | channel, note, 0])))
    events.sort(key=lambda e: (e[0], e[1]))  # note-offs before note-ons at one tick
    track = b""
    last = 0
    for tick, _, data in events:
        track += quantity(tick - last) + data
        last = tick
    track += quantity(BEATS * DIVISION - last) + b"\xff\x2f\x00"
    header = struct.pack(">IHHH", 6, 0, 1, DIVISION)
    return b"MThd" + header + b"MTrk" + struct.pack(">I", len(track)) + track


# MIDI notes of E-flat major's degrees around middle C.
Eb, F, G, Ab, Bb, C, D = 63, 65, 67, 68, 70, 72, 74

# Each progression: a chord a bar, as (name, bass note, chord tones in the
# pad's octave). The bass note is the inversion's lowest note.
PROGRESSIONS = {
    "tide": [("Eb", 39, [Eb, G, Bb]),                # I
             ("Cm", 36, [C - 12, Eb, G]),            # vi
             ("Fm", 41, [F, Ab, C]),                 # ii
             ("Gm/Bb", 34, [Bb - 12, D - 12, G - 12])],  # iii6
    "glow": [("Ab", 44, [Ab - 12, C, Eb]),           # IV
             ("Gm/Bb", 34, [Bb - 12, D - 12, G - 12]),   # iii6
             ("Eb", 39, [Eb, G, Bb]),                # I
             ("Cm(add9)", 36, [C - 12, D - 12, Eb, G])],  # vi(add9)
    "haze": [("Ab7", 44, [Ab - 12, C, Eb, 66]),      # IV7: G-flat, borrowed
             ("Eb/Bb", 34, [Bb - 12, Eb, G]),        # I/V
             ("Fm7", 41, [F, Ab, C, Eb + 12]),       # ii7
             ("Eb", 39, [Eb, G, Bb])],               # I
}
ORDER = ["tide", "glow", "haze"]
PENTATONIC = [Eb, F, G, Bb, C]  # E-flat major pentatonic, one octave


def scale_up(lo, hi):
    """The pentatonic notes from lo to hi, inclusive, in every octave."""
    return [n + 12 * o for o in range(-3, 4) for n in PENTATONIC if lo <= n + 12 * o <= hi]


def nearest(target, notes):
    return min(notes, key=lambda n: (abs(n - target), n))


def bass_clips():
    clips = {}
    for i, name in enumerate(ORDER):
        held, eighths = [], []
        for bar, (_, bass, _) in enumerate(PROGRESSIONS[name]):
            t = 4 * bar
            # Held: the bar's bass note, long and quiet, with a push into the
            # next bar on the and of 4.
            held.append((t, 3.4, bass, 96))
            held.append((t + 3.5, 0.45, bass, 72))
            # Eighths: the bass note in eighths, the octave above on the and
            # of 2 and the and of 4.
            for k in range(8):
                up = k in (3, 7)
                eighths.append((t + k / 2, 0.42, bass + (12 if up else 0), 100 if k % 2 == 0 else 82))
        clips[f"{2 * i + 1} {name} held"] = held
        clips[f"{2 * i + 2} {name} eighths"] = eighths
    return clips


def pad_clips():
    clips = {}
    for i, name in enumerate(ORDER):
        drone, pulse = [], []
        for bar, (_, _, tones) in enumerate(PROGRESSIONS[name]):
            t = 4 * bar
            # Drone: the chord held through the bar as voiced above, the
            # root doubled an octave below, as an organ's long chord.
            for n in tones + [tones[0] - 12]:
                drone.append((t, 3.95, n, 68))
            # Pulse: an open voicing (the middle tone up an octave) in
            # eighths, softer off the beat, with a stab on 2 and 4.
            spread = sorted([tones[0], tones[2 if len(tones) > 2 else 1], tones[1] + 12] + tones[3:])
            for k in range(8):
                velocity = 72 if k in (2, 6) else (60 if k % 2 == 0 else 48)
                for n in spread:
                    pulse.append((t + k / 2, 0.4 if k in (2, 6) else 0.3, n, velocity))
        clips[f"{2 * i + 1} {name} drone"] = drone
        clips[f"{2 * i + 2} {name} pulse"] = pulse
    return clips


def melody(progression):
    """A four-bar line: a chord tone on each beat 1 and 3, an octave up,
    some reached by a pentatonic passing note, falling across the first two bars and
    rising across the last two, within an octave and a fourth."""
    lo, hi = 70, 87  # B-flat 4 to E-flat 6
    steps = scale_up(lo, hi)
    line = []
    previous = None
    for bar, (_, _, tones) in enumerate(progression):
        t = 4 * bar
        chord = sorted({n + 12 * o for n in tones for o in (0, 1, 2) if lo <= n + 12 * o <= hi})
        falling = bar < 2
        for beat, length in ((0, 1.5), (2, 1.0)):
            if previous is None:
                target = chord[-2]
            else:
                target = previous - 3 if falling else previous + 3
            note = nearest(target, chord)
            if previous is not None and note != previous:
                # A passing step of the scale on the beat before.
                between = [s for s in steps if min(previous, note) < s < max(previous, note)]
                if between:
                    passing = between[-1] if falling else between[0]
                    line.append((t + beat - 0.5, 0.45, passing, 78))
            line.append((t + beat, length - (0.55 if beat == 0 else 0.5), note, 96 if beat == 0 else 86))
            previous = note
    return line


def arpeggio(progression, rising):
    """The chord's tones in sixteenths, an octave up: rising and restarting
    each half bar, or a four-note figure falling."""
    out = []
    for bar, (_, _, tones) in enumerate(progression):
        notes = sorted(n + 12 for n in tones[:3]) + [tones[0] + 24]
        if not rising:
            notes = notes[::-1]
        for k in range(16):
            out.append((4 * bar + k / 4, 0.2, notes[k % 4], 84 if k % 8 == 0 else (70 if k % 4 == 0 else 58)))
    return out


def lead_clips():
    clips = {}
    for i, name in enumerate(ORDER):
        clips[f"{2 * i + 1} {name} line"] = melody(PROGRESSIONS[name])
        clips[f"{2 * i + 2} {name} arp"] = arpeggio(PROGRESSIONS[name], rising=i != 1)
    return clips


KICK, SNARE, CLAP, CLOSED, OPEN = 36, 38, 39, 42, 46


def drum_clips():
    heartbeat = []  # an organ preset's plain beat: soft kicks on every beat, snare and a soft clap on 2 and 4
    boom = []       # "boomboom-crr, doomdoomdoom-crr": kicks, then the snare
    shaker = []     # kick on 1 and 3, the snare with a clap as a cowbell would, sixteenths in place of a shaker
    gallop = []     # a bossa nova's kick, a 3-2 son clave in claps, eighth hats
    for bar in range(BARS):
        t = 4 * bar
        for beat in range(4):
            heartbeat.append((t + beat, 0.25, KICK, 92))
        for beat in (1, 3):
            heartbeat.append((t + beat, 0.25, SNARE, 84))
            heartbeat.append((t + beat, 0.25, CLAP, 56))
        for k in range(8):
            heartbeat.append((t + k / 2, 0.15, CLOSED, 48 if k % 2 else 58))
        for start in (0, 0.5, 2, 2.5, 2.75):
            boom.append((t + start, 0.25, KICK, 104 if start in (0, 2) else 88))
        for start in (1, 3):
            boom.append((t + start, 0.25, SNARE, 100))
        boom.append((t + 3.5, 0.4, OPEN, 60))
        for start in (0, 2):
            shaker.append((t + start, 0.25, KICK, 108))
        for start in (1, 3):
            shaker.append((t + start, 0.25, SNARE, 96))
            shaker.append((t + start, 0.25, CLAP, 70))
        for k in range(16):
            shaker.append((t + k / 4, 0.1, CLOSED, 52 if k % 2 else 40))
        for start in (0, 1.5, 2, 3.5):
            gallop.append((t + start, 0.25, KICK, 100))
        for start in (0, 0.75, 1.5, 2.5, 3):  # the clave's three, then its two
            gallop.append((t + start, 0.2, CLAP, 64))
        for k in range(8):
            gallop.append((t + k / 2, 0.15, CLOSED, 56 if k % 2 == 0 else 44))
    return {"1 heartbeat": heartbeat, "2 boomboom": boom, "3 shaker": shaker, "4 gallop": gallop}


def main():
    banks = {"bass": bass_clips(), "pad": pad_clips(), "lead": lead_clips(), "drums": drum_clips()}
    for bank, clips in banks.items():
        folder = os.path.join("autoband", "clips", bank)
        os.makedirs(folder, exist_ok=True)
        for old in os.listdir(folder):
            if old.endswith(".mid"):
                os.remove(os.path.join(folder, old))
        for name, notes in clips.items():
            with open(os.path.join(folder, name + ".mid"), "wb") as f:
                f.write(midi_file(sorted(notes), channel=9 if bank == "drums" else 0))


if __name__ == "__main__":
    main()
