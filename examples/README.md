# Examples

The examples are complete pieces in the Lisp dialect, from drones to a band of clip loops. Play one by compiling it with `espresso-client --compile` and piping the IR to `espresso-server --play -`, or open it in the editor and press Play ([Running](#running)).

Each example is a folder. The piece is `NAME/NAME.lisp`, and its sample files, where it has them, are in `samples/`. While the piece plays, the server serves its page at `http://localhost:8000/`, and the editor shows the page in a tab. An instrument's page is a synthesizer's panel, with a pedal for each effect in its chain. A piece made only of effects has a pedalboard as its page.

All pages except two are drawn from the piece's layout. The piece declares its controls, displays, panels, and pedals in the language (`docs/language.md`, Controls in the language). Each control starts at the value the piece gives it, so a piece plays as written without its page. For these examples, `ui/` contains only what the language does not draw. `ui/script.js` adds the example's screens (a recording's waveform, a stream's rate, a pattern's steps) and units the language does not name. `ui/style.css` styles them.

`mini-clone` and `rack` have custom pages, not drawn from a layout. Each page is the example's own `ui/index.html`: a panel drawn in SVG, with the page controls placed over the drawing. The piece reads the page with `osc-in`.

`hectodrone`, `organ-pad`, and `phasing` are projects of several files, and each starts at `main.lisp`. Pass the example's folder to the server as `--root`. The example's samples and its `ui/` files (the screens that a drawn page adds) resolve against that folder. `espresso-client --compile` writes a piece's IR. The server plays the IR from a file or from standard input (`-`).

Each example except `edits` and `firehose`, which play live web data, plays at about −18 LUFS with its page's start values, and, for a keyboard piece, a chord held. A piece whose chords or controls can sum past full scale ends in a `limiter`, which turns a loud passage down instead of clipping it.

The test suite compiles every example and checks that it compiles to the same valid IR every time. It also plays each piece of one file on the engine and checks that the piece behaves as described.

| Example | Input | Description |
|---|---|---|
| `autoband` | Its page | A bass, a pad, a lead, and a drum machine play loops of MIDI files. A matrix of clips on the page chooses the loops. Each instrument has its own effect chain |
| `edits` | Wikimedia's stream of recent changes | A plucked note for each edit to a Wikimedia wiki. The edited page's length sets the velocity |
| `firehose` | Bluesky's Jetstream | A short FM note for each public Bluesky post. Each note's pitch and length are drawn at random |
| `freeze-pedal` | Audio input 1, sustain pedal, its page | A granular delay. The sustain pedal or the page's footswitch freezes it on what it heard just before |
| `grain-cloud` | None | A cloud of grains over struck glass. The grains are jittered in time and pitch and spread across the stereo field |
| `hectodrone` | Its page, any MIDI keyboard | Four voices of one hundred sawtooths. The Detune knob and the pitch-bend wheel set their detuning, and the Brightness knob and the modulation wheel set their filter |
| `mini-clone` | Its page, a MIDI keyboard, audio input 1 | A monophonic synthesizer laid out after the Minimoog Model D. Its controls are on a panel in a web page |
| `organ-pad` | Its page, a MIDI keyboard with two modulation wheels | A drawbar organ through a rotary speaker, a tape loop, and a reverb on each side |
| `page-keys` | Its page | Eight subtractive voices and a chain of three pedals. The page is drawn from the instrument's and the effects' controls |
| `phasing` | Its page, a MIDI keyboard with two modulation wheels | Two marimbas play one pattern on clocks that drift apart, over a pad of the held notes |
| `rack` | Its page, a MIDI keyboard | A fixed modular synthesizer of thirteen modules. Patch it with cables in a web page |
| `report` | None | Three sines in an A major triad whose third and fifth are a few cents sharp. Every four beats, the piece posts their loudness to a web endpoint |
| `sampler-keys` | Its page, any MIDI keyboard | One recording of middle C, played across the keyboard by eight voices |
| `serial-knob` | Its page, a potentiometer on a USB serial board | A drone whose filter cutoff follows the potentiometer plus the page's Brightness knob |
| `spectral-audioscape` | None | A short FM piano arpeggio, looped from a buffer through an eight-band spectral delay, a spectral freeze, and a reverb |
| `straintest` | None | The engine's load test. Eight instruments of eight voices each play through two effects. Each voice is a stack of eight detuned layers |
| `wavetable` | None | Three wavetable oscillators, a fifth and an octave apart. They sweep from a sine table to a square and back |
| `weather` | Open-Meteo, polled once a minute | Chicago's temperature sets a tone's pitch, and its wind raises a noise |

## Running

Compile an example and play it on the default audio device. Buffer files resolve against the server's `--root`:

```bash
build/bin/espresso-client --compile examples/wavetable/wavetable.lisp | build/bin/espresso-server --root examples/wavetable --play -
```

Or open the example in the editor (File → Open Example…, or its folder with Open Folder…) and press Play. The editor starts its own server.

## hectodrone

A polyphonic synthesizer for any MIDI keyboard. It has four voices, and each voice has one hundred sawtooth oscillators. The project has two files. `hectodrone/hectodrone.lisp` defines the instrument, a subclass of the standard library's `instrument` with its own `play` method. `hectodrone/main.lisp` plays the instrument from MIDI input through a reverb on each channel.

| Control | Effect |
|---|---|
| Keys | Play notes at their velocity. Each note takes a voice, and all one hundred of the voice's oscillators play it. With four notes held, a new note immediately takes the voice of the oldest note and restarts its envelope (10 ms attack, 1 s decay to 80%, 400 ms release). Releasing a note whose voice a newer note has taken does nothing |
| Pitch bend | Sets the standard deviation of the detuning: none at full bend down, 10 cents at rest, 200 cents at full bend up. The notes' pitch does not change |
| Modulation wheel (controller 1) | Sets the cutoff of a resonant low-pass ladder filter on each channel of each voice. The page's Brightness knob adds to the wheel. The cutoff runs from the Cutoff knob's value (800 Hz at start) with the sum at 0 to 12 kHz with it at 1. Before the wheel moves, the cutoff follows the Brightness knob alone, which starts at 0 |

The oscillators of each voice are spaced around the note's pitch in a normal distribution. Each oscillator's place is a fixed quantile of the standard normal distribution, from about -2.58 to 2.58. Its frequency is the note's frequency multiplied by 2 raised to the product of its place and the standard deviation in octaves. The voices share these one hundred ratios, which the compiler builds once. In order of place, the oscillators alternate between the left channel and the right, so each channel is spread like the whole. Their starting phases are unrelated, like those of free-running oscillators, except that each right-channel oscillator starts a quarter period further on than its left neighbour, so the two channels start at the same level.

At full bend, the outermost oscillators are about five semitones from the note.

The `glide` slot sets a portamento time, 0 by default. The envelope, the detuning, and the filter's range and resonance are also slots. Set them with `make`: `(make hectodrone :glide 60ms :widest 1200ct)`.

Play `hectodrone` from the command line, or open it in the editor:

```bash
build/bin/espresso-client --compile examples/hectodrone/main.lisp | build/bin/espresso-server --root examples/hectodrone --play -
```

Its page is the synthesizer's panel above a reverb pedal. The panel contains:

- a screen of the hundred oscillators' spread, beside the detuning, which adds to the pitch bend;
- the filter's cutoff, the brightness, which adds to the modulation wheel, and the resonance;
- attack, decay, sustain, and release;
- the volume, with a level meter;
- a keyboard that plays the voices as a MIDI keyboard does.

The pedal contains the reverb's size, damping, and mix, and a footswitch that bypasses it.

## phasing

Generative loops in the manner of Steve Reich, played from its page or a MIDI keyboard with two modulation wheels. The project has three files: `phasing/loops.lisp` defines the pattern and the loops that play it, `phasing/marimba.lisp` defines the instrument, and `phasing/main.lisp` is the piece.

| Control | Effect |
|---|---|
| Keys | Set the loops' pitches. Up to five held notes are numbered as they are pressed: a new note takes the lowest number that no held note has. A pad also plays the held notes as a chord |
| Wheel A (controller 1) | Phasing, added to the page's Phasing knob, the sum kept within 0 to 1. The right marimba's clock runs up to 3% faster than the left's, so the two loops drift apart a step at a time. When the sum returns to 0, the clocks run together again and keep the offset they reached |
| Wheel B (controller 2) | Fill, added to the page's Fill knob, the sum kept within 0 to 1. As the sum rises, the pattern's steps join one at a time, in a fixed order. At 0, only the first step sounds |

`wheel-a` and `wheel-b`, at the top of `main.lisp`, set the two controller numbers.

Two marimbas, panned left and right, play one pattern of twelve sixteenths at 6.6 steps a second. Each step specifies a held note by its number, an octave, and the fill at which the step joins. A step whose note is not held rests, so holding more notes fills in the pattern. Each loop's clock is made of a sawtooth LFO on an audio pipe and a `threshold`. As a result, its steps fall on exact samples, and its rate can follow a wheel. The marimba models a struck bar by its first three modes, near 1, 3.93, and 9.2 times the note's frequency. Each mode is shorter than the one before. The model also includes a 4 ms mallet of band-passed noise.

Under the loops, a pad plays the held notes and pulses in eighths of the left clock. The pad swells and fades over fourteen seconds. The marimbas and the pad share a reverb.

Its page is the loops' panel above a reverb pedal. The panel contains:

- a screen of the twelve steps, which shows each marimba's place, each step's held note, and the steps the fill has joined;
- below the screen, the tempo, the phasing, and the fill (the last two add to wheels A and B, each sum kept within 0 to 1);
- the pad's cutoff, resonance, attack, and release;
- the breath's rate and depth;
- the marimbas' and the pad's levels, with a level meter;
- a keyboard that holds the loops' notes.

The pedal contains the reverb's return level, its damping, and a footswitch that silences the return. The reverb is on a send and plays only its wet signal, on both sides.

## organ-pad

An additive organ pad with a tape loop to play along with, played from its page or a MIDI keyboard with two modulation wheels. The project has three files: `organ-pad/organ.lisp` defines the instrument, `organ-pad/effects.lisp` defines the rotary speaker and the tape loop, and `organ-pad/main.lisp` is the piece.

| Control | Effect |
|---|---|
| Keys | Six voices. Velocity sets each note's level. Envelope: 400 ms attack, 1.8 s release |
| Wheel A (controller 1) | Registration, added to the page's Registration knob, the sum kept within 0 to 1: from the drawbars as set (the soft flute at start) at 0 to a full chorus at 1 |
| Wheel B (controller 2) | The tape loop's feedback, added to the page's Repeats knob, the sum kept within 0 to 1: from 0 (one repeat) to 0.96 (repeats that fade over minutes) |

`wheel-a` and `wheel-b`, at the top of `main.lisp`, set the two controller numbers.

Each voice adds nine sines at the footages of a drawbar organ: 16', 5 1/3', 8', 4', 2 2/3', 2', 1 3/5', 1 1/3', and 1'. The drawbar levels are control pipes that every voice shares. Wheel A morphs them from one registration to the other. Each drawbar also has its own LFO, at a rate from 0.023 to 0.131 Hz, that moves its level by 35%. As a result, the tone changes without repeating.

The organ feeds one `chain` of a rotary speaker, a tape loop, and the standard library's reverb. The rotary widens the mono organ to two sides, and the tape loop and the reverb run on both sides:

| Effect | Behavior |
|---|---|
| `rotary` | The turning horn sweeps a delay, which bends the pitch. The horn's direction moves the swept signal's level by up to 25%. The rotary mixes 70% swept signal with 30% dry. Its Fast switch moves the horns from about 0.9 Hz (chorale) to 6.7 Hz (tremolo), gliding there with a one-second time constant, and the speed drifts by 0.3 Hz either way on a slow LFO. The two sides' horns turn half a turn apart |
| `tape-loop` | What is played comes back after 7.5 s on the left and 8.1 s on the right. It comes back again at the feedback's level (the Repeats knob plus wheel B, the sum kept within 0 to 1 and scaled to 0 to 0.96), and each pass is darker. The Damping knob darkens what goes onto the tape, from 12 kHz to 1 kHz, so it darkens the first repeat too. The loop's length wavers by ±1.5 ms, so the repeats drift slightly in pitch. The input passes at full level, with its repeats added |
| `reverb` | Size 0.9, 35% wet |

The two tape lengths differ, so a phrase's repeats move between the speakers and fall out of step with each other.

Play `phasing` and `organ-pad` from a Release build. In a Debug build, the organ uses most of a processor core.

```bash
build-release/bin/espresso-client --compile examples/phasing/main.lisp | build-release/bin/espresso-server --root examples/phasing --play -
```

```bash
build-release/bin/espresso-client --compile examples/organ-pad/main.lisp | build-release/bin/espresso-server --root examples/organ-pad --play -
```

Its page is the organ's panel above three pedals. The panel contains:

- the nine drawbars, 0 to 8 each, starting at the soft flute;
- the registration, which morphs from the drawbars to the full chorus and adds to wheel A, the sum kept within 0 to 1;
- the drawbars' drift;
- the attack and release;
- the volume, with a level meter;
- a keyboard.

The pedals are the chain's effects:

- the rotary's Fast switch and mix;
- the tape loop's mix, its repeats, and its damping. The repeats add to wheel B as the registration adds to wheel A;
- the reverb's size, damping, and mix.

Each pedal's footswitch bypasses it.

## straintest

A load test of the engine. The piece is heavy enough to need more than one processor core. Use it to time renders and to check real-time playback across thread counts. It has eight instruments of eight voices, each through two effects, and needs no device input. Each instrument plays a note every quarter beat from its own sequence of eight pitches, and each note lasts two beats. All 64 voices sound once the first two beats have passed.

| Class | Voice |
|---|---|
| `stack`, a subclass of `subtractive` | A sawtooth or pulse oscillator and a ladder filter for each layer. One envelope opens all the filters |
| `fm-stack`, a subclass of `fm` | A modulator and a carrier for each layer. One envelope sets their depth |
| `strings`, a subclass of `pluck` | A comb for each layer. One burst of noise excites all the combs, as the courses of a twelve-string guitar are struck together |

Each voice is a stack of detuned layers, spread 0.3% apart around the note, like a unison voice of a polyphonic synthesizer. `(define layers 8)` sets the number of layers, and with it the weight of the whole piece. At eight layers, one thread of an Intel Core i5-7360U cannot play it in real time. Each instrument passes through two of the standard library's effects (`chorus`, `echo`, `reverb`, and `overdrive`). The eight instruments are mixed on both channels, with the two sides of the three reverbs that end a strip, through a 20 Hz high-pass and a `limiter`.

Play it from a Release build on several threads, or render it with a profile of where its time goes:

```bash
build/bin/espresso-client --compile examples/straintest/straintest.lisp | build-release/bin/espresso-server --root examples/straintest --threads 4 --play -
```

```bash
build/bin/espresso-client --compile examples/straintest/straintest.lisp | build-release/bin/espresso-server --render - --out straintest.wav --seconds 10 --threads 4 --profile
```

`scripts/straintest.sh` builds the Release server and client, compiles the piece, and renders it on 1, 2, 4, 8, and 16 threads, alternating the counts round by round. For each count, it prints:

- the mean, median, fastest, and slowest render time;
- the mean less the setup time. The setup time covers the process's start, reading the IR, and building the plan. Each round times it with a render of 0.01 s on one thread;
- the speedup over one thread;
- the render's speed against real time.

It also checks that every render is the same. `scripts/straintest.sh --help` lists its options:

```bash
scripts/straintest.sh -r 5 -s 10
```

Its page is the load test's rig. Each of the eight instruments has a strip, named by its number and instrument. The strip shows the note its sequencer plays, a light at each note, and the instrument's level before its effects. Each strip sets the instrument's velocity and the wet mix of both its effects. A master meter shows the whole piece's level. The page adds two inputs and two outputs per instrument and nothing per voice, so the test measures the piece's own cost.

## autoband

A band of four instruments that plays loops of MIDI files at 112 BPM: a plucked bass (`pluck`), a synth pad (`subtractive`), a synth lead (`fm`), and a drum machine (`drum-kit`). Each instrument plays the clip chosen from its bank of eight slots (`clips`, `clip-player`). It plays through its own effect chain into a stereo bus, which a master chain plays to the output, at the Master tab's volume, through a 20 Hz high-pass and a `limiter`.

Play `autoband` with:

```bash
build/bin/espresso-client --compile examples/autoband/autoband.lisp | build/bin/espresso-server --root examples/autoband --play -
```

Its page has five tabs. The Bass, Pad, Lead, and Drums tabs each contain their instrument's panel and the pedals of its chain, and each of these chains goes to Master. The Master tab contains the loops, the master chain, which goes to the output, and the output's volume and level meter.

| Control | Effect |
|---|---|
| A cell of the loops | Starts its clip on the next line of a four-bar grid. The previous clip plays until then. The playing cell pulses, and a cell waiting to start flashes |
| The playing cell, or a row's stop button | Stops the row on the next line |
| A cell's Load, or an empty cell | Saves a MIDI file into the slot, `clips/<bank>/<slot> <title>.mid`, so the next run finds it |

A clip loops at its length rounded up to whole bars. The bass, the pad, and the drums start on their first clip. The lead waits until it is started.

The starter clips are four bars each, in E-flat major, after Beach House's harmony and drum machines. Three chord progressions take the same two slots in the Bass, Pad, and Lead rows, so each column of the loops plays one progression, a chord a bar:

| Slots | Progression | Chords |
|---|---|---|
| 1 and 2 | I–vi–ii–iii6 | E♭, Cm, Fm, Gm/B♭ |
| 3 and 4 | IV–iii6–I–vi(add9) | A♭, Gm/B♭, E♭, Cm(add9) |
| 5 and 6 | IV7–I/V–ii7–I | A♭7, E♭/B♭, Fm7, E♭ |

In each pair, the bass holds each bar's note in the first slot, with a soft push on the and of 4, and plays eighths in the second. The pad holds each chord in the first, its root doubled an octave below, and pulses it in eighths in the second, in an open voicing with the middle tone an octave up. The lead plays a line in the first, chord tones on beats 1 and 3, some joined by a passing note of the E♭ major pentatonic scale, and an arpeggio of each chord's three lowest tones in sixteenths in the second. The Drums row has four patterns: a plain beat on every beat (heartbeat), kicks in twos and threes before each snare (boomboom), kick and snare under sixteenth-note hi-hats (shaker), and a bossa nova kick under claps in a 3-2 son clave (gallop). `make-clips.py` writes them: run from `examples/`, it rewrites `autoband/clips/` byte for byte. The starter clips are dedicated to the public domain (CC0 1.0).

## Samples and spectra

Five pieces play buffers and spectra. Each piece's folder is the project root that its buffers resolve against, so pass the folder to the server with `--root`. The four pieces that read files keep them in `samples/`. `freeze-pedal` records only its input.

```bash
build/bin/espresso-client --compile examples/grain-cloud/grain-cloud.lisp | build/bin/espresso-server --root examples/grain-cloud --play -
```

```bash
build/bin/espresso-client --compile examples/spectral-audioscape/spectral-audioscape.lisp | build/bin/espresso-server --render - --out audioscape.wav --seconds 120 --root examples/spectral-audioscape
```

`make-samples.py`, in this folder, synthesizes the sample files from fixed seeds. The files are dedicated to the public domain (CC0 1.0). Run `make-samples.py` from `examples/` to write them again:

| File | Sound |
|---|---|
| `spectral-audioscape/samples/arpeggio.wav` | Six seconds of an FM piano arpeggio in the impressionist manner. An Fmaj7 chord rises over two octaves, F3 to F5, and falls back to A3. Sixteen notes 0.3125 s apart, left to ring. Mono, 44.1 kHz |
| `sampler-keys/samples/c4.wav` | A struck middle C with slightly stretched partials, two seconds |
| `grain-cloud/samples/glass.wav` | Struck glass: eight strikes 0.4 s apart at four pitches, three seconds |
| `wavetable/samples/tables.wav` | Eight tables of 2048 samples, from a sine to a bright saw to a hollow square, at 48 kHz |

Files are resampled to the server's rate when they load. The wavetable piece declares its buffer with `:resample #f`, so `tables.wav` loads unchanged and its tables keep their 2048-sample frames at any server rate.

### spectral-audioscape

A generative audioscape. One head loops a short FM piano arpeggio from a buffer, at its own speed, through these stages:

| Stage | Behavior |
|---|---|
| Spectral delay | Eight bands, two thirds of an octave apart, from 250 Hz to 6.3 kHz. Each band is a band-pass `svf` into a feedback delay (`comb`). The arpeggio itself, at −10 dB, joins the delay's output, so the piece sounds from its start. Each band's delay starts between 0.5 and 5 s and its feedback between 0.3 and 0.8, values drawn at random once and written in the piece. A delay time eases over 100 ms when it changes |
| Freeze | The standard library's `freeze` (4096-point `fft`, `pv-freeze`, `ifft`). The freeze starts off. Every 16 beats of the beat clock, a coin is tossed, and each heads turns the freeze over: on if it is off, off if it is on. The coin waits out a warm-up of 16 beats from the piece's start (8 s at 120 BPM), while the echoes build, so the freeze never holds the near silence of the first moments. The footswitch works from the start. Each change fades over 2 s |
| Reverb | The standard library's reverb, size 0.9, 40% wet, on two channels |

The same seed renders the same output.

Its page is a pedalboard of the piece's chain:

- The loop pedal sets the head's speed through the arpeggio.
- The spectral delay sets each band's delay time, with a knob from 0.5 to 5 s, and its feedback, with a slider under the knob, four bands to a row. Below them are the bands' Q and damping. The pedal's LED follows the level.
- The freeze sets the chance of the coin. Its footswitch turns the freeze on and off. The footswitch and the coin set the same state, and the later one wins: a press freezes or releases whatever the coin did last, and the footswitch takes the coin's changes, so its next press always changes the freeze. The LED is the only indicator: it is lit while the freeze holds.
- The reverb sets its mix and tone.

A panel below the board contains the volume and a level meter. A `limiter` turns the echoes down where they pile up.

### sampler-keys

A sampled piano for any MIDI keyboard. The `sampler` instrument plays one recording of middle C across the keyboard, and an octave up plays at twice the speed. It has eight voices, and each note releases over 400 ms.

Its page is the sampler's panel. The panel sets where in the recording each note starts, and a screen of the recording marks that point. It also contains the attack and release, and the volume, with a level meter. Below them, a keyboard set into the panel plays the voices as a MIDI keyboard does.

### freeze-pedal

A granular delay on audio input 1, which the sustain pedal or the page's footswitch freezes. Grains of 120 ms, 25 a second, read the input 260 to 300 ms late. While it is frozen, the delay stops recording. Its grains keep replaying what it heard from 300 ms before it froze to 300 ms less the Jitter and Grain knobs (140 ms at start), panned across the stereo field as far as the Spread knob allows. Use headphones.

Its page is the pedal. It has Mix, Density, Grain, Jitter, and Spread knobs, and a Hold footswitch that freezes and releases the delay. The sustain pedal (controller 64) and the footswitch set the same state, and the later one wins: the pedal going down freezes and coming up releases, the footswitch freezes or releases whatever the pedal did last, and the footswitch takes the pedal's changes, so its next press always changes the freeze. The LED is the only indicator: a lamp of the piece's, lit while the delay is frozen.

### grain-cloud

A cloud of grains over struck glass. One slow LFO moves where the grains read, and another sets how many grains start each second (6 to 30). Each grain is jittered in time and pitch, reversed one time in five, and spread across the stereo field.

Its page is the granulator's panel. It contains:

- a screen of the glass recording that shades the scanned span and marks the read head;
- below the screen, the rate, center, and depth of the LFO that moves where the grains read;
- the rate, center, and depth of the LFO that sets how many grains start each second, with that count;
- each grain's length, timing and pitch jitter, and chance of reversing;
- the stereo spread and the volume, with a level meter.

### wavetable

A drone of three wavetable oscillators, a fifth and an octave apart, that share one position. A triangle LFO sweeps the position from the sine table to the square and back every ten seconds. Each oscillator plays band-limited versions of its tables, so the bright tables do not alias.

Its page is the synthesizer's panel. It contains:

- the lowest oscillator's pitch;
- the sweep's rate, center, and depth, under a screen of the eight tables that marks where the sweep is;
- the volume, with a level meter.

## Serial devices, web data, and pages

These examples read a serial device, web data, or a page in a browser. Their tests feed each source through the engine as its bridge would, so the tests open no device and make no request. Played on a server, the examples do open devices and make requests. An offline render opens none of them. Its serial sources stay at their initial values, and its web sources take only the web data that `--events` gives them.

### serial-knob

A drone whose brightness follows a potentiometer. Two sawtooths 0.4 Hz apart pass through a ladder filter. The filter's cutoff, 200 Hz to 4 kHz, follows the reading from the first USB serial device at 115200 baud, smoothed over 30 ms, plus the page's Brightness knob: the reading's share of its travel and the knob add, and the sum, kept within 0 to 1, sets the cutoff on an exponential scale. Without a board, the reading stays at 0 and the knob alone sets the cutoff. A board with a potentiometer on its first analog input prints the readings with this sketch:

```cpp
void setup() { Serial.begin(115200); }
void loop() { Serial.println(analogRead(A0)); delay(10); }
```

On Linux, opening the device requires membership in the `dialout` group.

Its page is the drone's panel. It contains the sawtooths' pitch, the filter's brightness, which adds to the board's reading, its resonance, and the volume, with a level meter. Beside them are the board's reading, the cutoff it sets, and a meter of the cutoff's place on its travel from 200 Hz to 4 kHz. The example has no files of its own in `ui/`.

### weather

A tone and a noise that follow the weather in Chicago, from Open-Meteo, polled once a minute. Two `web-in` nodes read the temperature and the wind speed from one URL and share each request. The temperature, -20 to 40 degrees Celsius, sets a sine and a triangle an octave up, from 110 Hz to 880 Hz. The wind, 0 to 60 km/h, raises a pink noise from silence to a gain of 0.6, about as loud as the tone at its starting volume. A `limiter` turns a gale on the loudest tone down instead of clipping it. The tone's Volume knob does not scale the noise. Both glide with a 2 s time constant.

Its page is the synthesizer's panel. It contains:

- a screen of Chicago's temperature and wind as the piece glides to them, each on its scale;
- the tone's volume, with the pitch that the temperature sets;
- meters of the wind's level and the output's level.

### edits

Wikimedia's wikis, edit by edit. `web-stream` keeps Wikimedia's stream of recent changes open. The stream sends a server-sent event for each edit to a Wikimedia wiki, tens a second. Each edit plucks a note of a pentatonic scale, drawn at random. The edited page's new length sets the velocity on a log scale: soft for a stub, full for a long article. Wikimedia asks clients to identify themselves with a contact in `User-Agent`. Add one to the header before sharing a piece that uses the stream.

Its page is the string synthesizer's panel and its reverb pedal. The panel contains:

- a screen of the edits a second and the last edit's size, with a light at each edit;
- the strings' volume, with the velocity the last edit played;
- a level meter.

The reverb pedal below the panel contains the reverb's size, damping, and mix, and a footswitch that bypasses it.

### firehose

Bluesky, post by post. `web-socket` reads Jetstream, which carries every public post as a JSON message, tens a second. Each post plays a short FM note through a reverb. The messages carry no number for a post's length, and a field path reads numbers, not the length of a text. Each note's pitch and duration are therefore drawn at random from a scale and a set of lengths.

Its page is the FM synthesizer's panel and its reverb pedal. The panel contains:

- a screen of the posts a second and the last post's note, with a light at each post;
- the modulation index and the notes' velocity;
- the envelope's attack, decay, sustain, and release;
- the volume, with a level meter.

The reverb pedal below the panel contains the reverb's size, damping, and mix, and a footswitch that bypasses it.

### report

A piece that reports its loudness. Three sines, an A major triad whose third and fifth are a few cents sharp, swell under an LFO. At the start and every 4 beats, `web-out` posts `{"loudness": x}` to `http://localhost:8080/loudness`, where x is the output's magnitude averaged over 300 ms. This listener prints what it receives:

```bash
python3 -c 'import http.server as h
class R(h.BaseHTTPRequestHandler):
    def do_POST(s):
        print(s.rfile.read(int(s.headers["Content-Length"])).decode()); s.send_response(204); s.end_headers()
h.HTTPServer(("127.0.0.1", 8080), R).serve_forever()'
```

Its page is the synthesizer's panel. It contains:

- the three sines' pitches;
- a screen that draws the swell's last 20 seconds, above the swell's rate, center, and depth;
- the report: a screen of the request it posts, with the loudness posted last, a light at each report, and the requests dropped, above a loudness meter.

### page-keys

A synthesizer and its pedals, played from a page drawn from the instrument and the effects themselves. The project's `project.lisp` sets the page port to 8000, so open `http://localhost:8000/` while the piece plays. `synth-panel` draws a knob for each of the subtractive synthesizer's `:control` slots (cutoff, envelope amount, resonance, the envelope, and the level). Each knob starts at the value `make` sets. `chain` draws the chorus, echo, and reverb as pedals, with footswitches that bypass them. An LFO from `std/modulators` sweeps the cutoff and the chorus's mix around their knobs, and each knob shows the span it sweeps. The LFO is drawn as a section of the panel, with its Rate and Depth knobs. The page's keyboard plays the eight voices, and its meter shows the piece's level.

Play `page-keys` with:

```bash
build/bin/espresso-client --compile examples/page-keys/page-keys.lisp > page-keys.ir.json
build/bin/espresso-server --root examples/page-keys --play page-keys.ir.json
```

With `--page-lan`, the server also prints a pairing link for a phone or tablet on the same network.

### mini-clone

A monophonic synthesizer laid out after the Minimoog Model D. Set it from its panel at `http://localhost:8000/`, and play it from the panel's keys or a MIDI keyboard. Run it as `page-keys` runs, with `--root examples/mini-clone`. Its page is a custom one, its own `ui/index.html`, not drawn from the language. The panel is drawn in SVG, and the page controls sit over it. Until a page connects, the power is off, so the synthesizer is silent.

| Section | Controls |
|---|---|
| Controllers | Tune (±2 semitones), glide, modulation mix (oscillator 3 to noise), and the glide and decay switches |
| Oscillator bank | Three oscillators. Each has a range (LO, 32', 16', 8', 4', 2') and six waveforms (triangle, triangle and sawtooth, sawtooth, square, wide and narrow pulse; on oscillator 3, reverse sawtooth in place of triangle and sawtooth). Oscillators 2 and 3 tune up to a major sixth (±9 semitones) either way. Oscillator modulation sends the modulation to the first two oscillators and moves their pitch up to half an octave either way. Oscillator 3's control switch takes it off the keyboard, for a slow modulation source. Its frequency knob then sweeps three octaves either way |
| Mixer | Volumes and switches for the three oscillators, the external input (device input 1), and white or pink noise. An overload lamp lights with the piece's output level, fully at 0.1 |
| Modifiers | A ladder filter: cutoff (±5 octaves around 440 Hz), emphasis, and amount of contour (up to 5 octaves). It also has filter modulation (up to two octaves either way) and keyboard control 1 and 2 (a third and two thirds of the keyboard's octaves). Filter and loudness contours of attack, decay, and sustain |
| Output | Volume, the main output switch, and an A-440 reference tone. Beside them are the power switch, which silences the output while off, and a pilot lamp, lit while the page is connected and the power is on |
| Keyboard | The panel's keys or a MIDI keyboard's. The pitch wheel (±6 semitones, half an octave) is the MIDI keyboard's. The mod wheel, the panel's plus the MIDI keyboard's (controller 1), kept within 0 to 1, scales the modulation |

While the decay switch is on, the contours release over their decay. While it is off, they release immediately. Glide blends glides of 60 ms, 250 ms, and 1 s as the knob turns. Each time the panel connects, it takes the values the piece was last given, then sends every control's value, so a first panel starts the piece where the panel is and a later one shows the piece as it plays. Until then, the piece is silent.

### rack

A fixed modular synthesizer. Patch it with cables on its page at `http://localhost:8000/`, and play it from the page's keys or a MIDI keyboard. The keyboard module's MOD knob adds to the MIDI modulation wheel at its MOD output, the sum kept within 0 to 1. Run it as `page-keys` runs, with `--root examples/rack`. Its page is a custom one, its own `ui/index.html`, not drawn from the language. The modules and cables are drawn in SVG, and the page controls sit over them.

The rack contains thirteen modules, in this order: the keyboard, an LFO, noise, two envelopes, sample and hold, two VCOs, a mixer, a VCF, a VCA, a delay, and the output. The piece builds every cable that can exist, as a gain from an output into an input. The page sets the gain to 1 while the cable is plugged and to 0 while it is pulled. An input hears the sum of its cables. A cable into the same module or an earlier one passes through a feedback pipe and arrives a block later. Gate cables carry events. The keyboard's notes and the LFO's clock reach the envelopes and the sample and hold. A gate from the clock starts an envelope that does not sustain.

Until a page connects, no cable is plugged, so the rack is silent. A new page starts with a two-oscillator voice through the filter, the amplifier, and the delay. The page keeps its patch and knobs in the browser's local storage, so a reload starts where it left off. Its level lamp shows the level at the output module's inputs, before its volume. The output module saturates softly, as an analog one does: nearly linear at a playing level, and never past full scale however hard a patch drives it.
