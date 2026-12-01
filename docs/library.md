# Standard library

The standard library gives a piece ready-made polyphony, instruments, effects, and modulators. It is a set of files written in the language, from the same primitives that pieces use, and compiled into the client. To load a file, write `(import "std/name")`. Node IDs and error messages from the file refer to it as `std/name.lisp`.

| File | Contents |
|---|---|
| `std/voices` | `voices`: polyphony over `voice-split` |
| `std/instruments` | `subtractive`, `fm`, `pluck`, `sampler`, and `drum-kit` instruments, the `play` and `voice` generic functions, and the functions `amplitude` and `note-velocity` |
| `std/effects` | `echo`, `chorus`, `reverb`, `overdrive`, `granular-delay`, `spectral-delay`, and `freeze` effects, the `process` generic function, and `stomp` and `chain` |
| `std/modulators` | `lfo-mod`, `random-mod`, `step-mod`, `envelope-mod`, and `follower` modulators, and the functions `signal`, `beat-rate`, `modulate`, `modulated`, and `apply-modulations` |

Each module exports the names this table lists, and classes and generic functions are global. Its helper functions are not exported, so they do not reach a piece.

## std/voices

Use `voices` to play several notes at once from one stream of notes. The piece below plays up to 8 notes from a MIDI keyboard, each on its own sawtooth voice.

```lisp
(import "std/voices")

(defpiece main ()
  (let ((notes (pipe :event))
        (out   (pipe :audio)))
    (midi-in :device "" :out notes)
    (voices 8 notes
            (fn (n)
              (let ((freq (pipe :control))
                    (osc  (pipe :audio)))
                (note-to-freq :in n :out freq)
                (saw-osc :freq freq :out osc)
                (adsr :gate n :in osc :gain -18db :out out))))
    (audio-out :in out :channel 0)))
```

`(voices count notes build)` splits the notes on the event pipe `notes` among `count` voices, using `voice-split`. It calls `(build voice-notes)` once for each voice. `voice-notes` is an event pipe that carries that voice's notes. `voices` returns a list of the results of `build`. Voices that write the same audio pipe sum in that pipe.

Notes go to voices by these rules:

- A note goes to the voice that is already sounding the same note on the same channel, so one note-off ends it.
- Otherwise, the note goes to the lowest-numbered free voice.
- When every voice is sounding, a new note takes the voice of the oldest note. The oldest note receives a note-off first.

The calls to `build` are numbered in voice order. Each voice therefore keeps its node IDs and its state when the piece is replaced.

## std/instruments

The instruments turn a stream of notes into sound. The library has a filtered sawtooth or pulse synthesizer, an FM synthesizer, a plucked string, a sampler, and a drum machine. The piece below plays a four-note arpeggio, a note every half beat, on a subtractive synthesizer with its filter resting at 300 Hz.

```lisp
(import "std/instruments")

(defpiece main ()
  (let ((clock (pipe :event))
        (steps (pipe :event))
        (notes (pipe :event))
        (out   (pipe :audio)))
    (metro :every 0.5beat :out clock)
    (sequencer :in clock :values [57 60 64 67] :events steps)
    (trigger-notes :in steps :length 0.4beat :out notes)
    (play (make subtractive :voices 4 :cutoff 300hz :resonance 0.5) notes out)
    (audio-out :in out :channel 0)))
```

An instrument is an instance of a subclass of `instrument`. `(play instrument notes out)` plays the notes on the event pipe `notes` into the audio pipe `out`. It calls `voices` with the instrument's voice count. It builds each voice with `(voice instrument voice-notes out)`. The voices sum, and the instrument's `level` scales the sum into `out`. Each voice's amplitude follows its note's velocity.

To write your own instrument, define a subclass with a `voice` method. The method writes one voice, at full scale, to the pipe it receives. The subclass inherits `play`. `drum-kit` defines its own `play`, with a fixed voice for each drum. It therefore has no `voice` method and ignores `:voices`.

The file also defines three helpers for writing voices:

- `enveloped`, a class with the `:attack`, `:decay`, `:sustain`, and `:release` slots. `subtractive`, `fm`, and `sampler` inherit it.
- `(amplitude instrument notes in out)`, which applies an `enveloped` instrument's envelope to `in`. `notes` gates the envelope, and each note's velocity scales it.
- `(note-velocity notes)`, a control pipe that carries each note's velocity, from 0 to 1.

The instruments sound as follows:

- `subtractive`: a synthesizer whose filter opens at each note. It passes a sawtooth or pulse wave through a resonant ladder low-pass filter. At each note, a second envelope opens the filter from `cutoff` by up to `env-amount`.
- `fm`: a synthesizer whose brightness falls as each note's modulation envelope decays. It uses two-operator frequency modulation, in which a sine modulator modulates a sine carrier.
- `pluck`: a plucked string. It is a Karplus-Strong string. At each note, a burst of noise excites a feedback comb whose delay is the note's period.
- `sampler`: one recorded sound played across the keyboard. A note one semitone above `root` plays the buffer a semitone higher and faster. The release of the envelope ends the note. Each voice has as many channels as the buffer, so a stereo buffer plays in stereo.
- `drum-kit`: a drum machine with a kick, a snare, a clap, and closed and open hi-hats.

Each instrument takes these initargs:

| Class | Initarg | Default | Meaning |
|---|---|---|---|
| `instrument` | `:voices` | 8 | Number of voices. A note beyond them takes the oldest voice |
| | `:level` | -12 dB | Scale applied to the sum of the voices |
| `subtractive`, `fm` | `:attack`, `:decay`, `:sustain`, `:release` | 5 ms, 300 ms, 0.5, 300 ms | Amplitude envelope |
| `subtractive` | `:wave` | `':saw` | `':pulse` selects a 40% pulse wave. Any other value selects a sawtooth |
| | `:cutoff` | 400 Hz | Cutoff of the low-pass ladder filter between notes |
| | `:env-amount` | 3 kHz | How far each note's filter envelope opens the cutoff |
| | `:resonance` | 0.3 | Filter resonance, 0 to 1 |
| `fm` | `:ratio` | 2 | Modulator frequency, as a multiple of the note's frequency |
| | `:index` | 3 | Largest frequency deviation, as a multiple of the note's frequency. It decays with the modulation envelope |
| `pluck` | `:feedback` | 0.99 | How long the string rings, 0 to 1 |
| | `:damping` | 0.3 | How fast the string's high partials fade, 0 to 1 |
| `sampler` | `:buffer` | | The buffer to play. Required |
| | `:root` | 60 | The note that plays the buffer at its original speed |
| | `:start` | 0 s | Where each note starts in the buffer |
| | `:loop` | `':off` | `':forward` or `':ping-pong` loops the whole buffer while the note sounds |
| | `:attack`, `:decay`, `:sustain`, `:release` | 5 ms, 300 ms, 1, 300 ms | Amplitude envelope |
| `drum-kit` | `:kick-level`, `:kick-decay` | 0 dB, 400 ms | The kick's level and how long it rings |
| | `:snare-level`, `:snare-decay` | -3 dB, 180 ms | The snare's level and how long it rings |
| | `:clap-level`, `:clap-decay` | -3 dB, 200 ms | The clap's level and how long it rings |
| | `:hat-level`, `:hat-decay` | -9 dB, 60 ms | The hi-hats' level and how long they ring. The open hat rings six times as long as the closed hat |
| | `:tone` | 0.5 | Brightness of the noise in the snare, the clap, and the hats, 0 to 1 |
| | `:level` | -6 dB | Scale applied to the kit's sum |

The following sampler plays one stereo sample across the keyboard, with note 60 as its root:

```lisp
(let ((piano (buffer :channels 2 :file "samples/c4.wav"))
      (notes (pipe :event))
      (out   (pipe :audio :channels 2)))
  (midi-in :out notes)
  (play (make sampler :buffer piano :root 60) notes out)
  (audio-out :in out :channel 0))
```

`drum-kit` has five voices. Each voice plays on its General MIDI note, on any channel:

- Kick (36): a sine that falls from about 200 Hz to 48 Hz.
- Snare (38): band-passed noise over a 185 Hz tone.
- Clap (39): narrower band-passed noise.
- Closed hi-hat (42) and open hi-hat (46): high-passed noise.

Each hit starts at its velocity and falls over its voice's decay. Other notes play nothing.

When you give a keyword value to a slot's initarg, quote it, as in `:wave ':pulse`. Without the quote, `:pulse` reads as the next keyword argument.

Use `synth-panel` to adjust an instrument with knobs on the piece's page. `(synth-panel [label] instrument item...)` draws the instrument's `:control` slots as knobs under `label`, followed by the remaining items, such as sections. The default label is the class's name. Each knob starts at its slot's value. `synth-panel` sets each slot to its knob's pipe, so call it before `play`:

```lisp
(let ((synth (make subtractive :cutoff 1200hz :level -9db))
      (notes (keys "Keys")))
  (define panel (synth-panel "PAD" synth (section "Keys" notes)))
  (play synth notes out)
  (page panel))
```

These instrument slots have controls:

- every instrument's `:level`
- `subtractive`'s, `fm`'s, and `sampler`'s `:attack`, `:decay`, `:sustain`, and `:release`
- `subtractive`'s `:cutoff`, `:env-amount` (labelled Env amt), and `:resonance`
- `fm`'s `:ratio` and `:index`
- `pluck`'s `:feedback` and `:damping`
- `drum-kit`'s `:kick-level`, `:kick-decay`, `:snare-level`, `:snare-decay`, `:clap-level`, `:clap-decay`, `:hat-level`, `:hat-decay`, and `:tone`

The other slots are fixed when the voices are built, so they have no control. These are `:voices`, `:wave`, and `sampler`'s `:buffer`, `:root`, `:start`, and `:loop`.

## std/effects

The effects process the audio of a piece. The library has an echo, a chorus, a reverb, an overdrive, a granular delay, a spectral delay, and a spectral freeze. The piece below overdrives an audio input and adds an echo every three quarters of a beat.

```lisp
(import "std/effects")

(defpiece main ()
  (let ((in     (pipe :audio))
        (driven (pipe :audio))
        (out    (pipe :audio)))
    (audio-in :channel 0 :out in)
    (process (make overdrive :drive 8) in driven)
    (process (make echo :time 0.75beat :mix 0.3) driven out)
    (audio-out :in out :channel 0)))
```

An effect is an instance of a subclass of `effect`. `(process effect in out)` processes the audio pipe `in` and writes the result to the audio pipe `out`. Each effect's primary method writes its wet signal. An `:around` method on `effect` passes the primary method a pipe for the wet signal. It then mixes the dry input and the wet signal into `out`: the wet signal at the effect's `mix`, the dry input at `1 - mix × engaged`. An effect's `:engaged` is 1 while it is on and 0 while it is off, or a control pipe between them. While an effect is off, its wet signal receives no input and the dry input passes at full level. The repeats of `echo`, `spectral-delay`, and `granular-delay`, and the reverberation of `reverb`, ring out and fade; when the effect is on again, it repeats only what it has received since. A `freeze` holding a spectrum, or a `granular-delay` with `:record` 0, keeps sounding what it holds. To write your own effect, define a subclass with a `process` method that writes the wet signal. The subclass inherits the mix and `:engaged`.

The effects sound as follows:

- `echo`: repeats that fade and grow darker. It is a damped feedback comb.
- `chorus`: a copy of the input whose delay an LFO sweeps.
- `reverb`: reverberation. It is Schroeder's reverberator with Freeverb's tunings: four damped feedback combs in parallel, followed by two allpass diffusers in series. The reverb scales its input by `1 - size`. The gain of the combs grows as `1 / (1 - size)`, and this scaling keeps a larger reverb from being louder.
- `overdrive`: distortion. It drives the input into `tanh` saturation and low-pass filters the result.
- `spectral-delay`: each frequency band repeats at its own time. It passes its input through `fft`, `pv-delay`, and `ifft`.
- `freeze`: a held spectrum that sustains while `:hold` is on. It passes its input through `fft`, `pv-freeze`, and `ifft`.
- `granular-delay`: a cloud of short grains read from the recent input. It records its input into a ring with `buffer-write`. It plays the ring back with `grains`, `time` behind the writer's head.

`spectral-delay` and `freeze` delay their wet signal by the FFT size, and their dry signal is not delayed. Setting `granular-delay`'s `:record` to 0 freezes the ring into a sustained cloud of the last moments recorded. For example, a sustain pedal mapped to a control pipe can set `:record`.

An effect runs as many channels as the pipe it writes. Its inner pipes take that pipe's channel count. A narrower input feeds every channel, as a mono input feeds a stereo filter. A stereo pipe through `reverb` keeps its two sides. In a reverb that writes two channels, each comb and allpass delay of the right channel is Freeverb's stereo spread (0.5215 ms) longer than the left's, so even a mono input comes out wide. In a chain, the pipe after a reverb that is not last has at least two channels. `granular-delay` is the exception. Its grains read a mono mix of the ring and are panned at random within `:spread` of the center, so a stereo input loses its two sides. With the default `:spread` of 0, the grains play at the center. On one channel, `:spread` has no effect.

`(output-channels effect in)` returns the channel count that an effect writes for the audio pipe `in`. `chain` uses it. By default, it returns the channel count of `in`. An effect that changes the count, such as one that widens a mono input to two sides, defines its own method:

```lisp
(defclass widen (effect) ())
(defmethod output-channels ((w widen) in) 2)
(defmethod process ((w widen) in out) (pan :in in :position 0.5 :out out))
```

Each effect takes these initargs:

| Class | Initarg | Default | Meaning |
|---|---|---|---|
| `effect` | `:mix` | 0.5 | Wet proportion, 0 (dry) to 1 (wet) |
| | `:engaged` | 1 | 1 while the effect is on, 0 while it is off, or a control pipe between them |
| `echo` | `:time` | 250 ms | Time between repeats, at most 4 s. A time in beats follows the tempo |
| | `:feedback` | 0.4 | Level of each repeat relative to the one before, -1 to 1 |
| | `:damping` | 0.3 | How much darker each repeat is, 0 to 1 |
| `chorus` | `:rate` | 0.8 Hz | Rate of the delay's sweep |
| | `:delay` | 15 ms | Center of the swept delay |
| | `:depth` | 4 ms | How far the delay sweeps each way |
| `reverb` | `:size` | 0.84 | Feedback of the four combs. The decay grows longer as it nears 1 |
| | `:damping` | 0.2 | How fast high frequencies decay, 0 to 1 |
| `overdrive` | `:drive` | 4 | Gain into the `tanh` saturation |
| | `:tone` | 3 kHz | Cutoff of the low-pass filter after the saturation |
| | `:level` | -6 dB | Level after the saturation |
| `spectral-delay` | `:time`, `:max-time` | 500 ms, 4 s | Each bin's delay before shaping, and the longest delay |
| | `:shape`, `:spread` | `':random`, 1 | How the delay varies across the spectrum (`':flat`, `':rising`, `':falling`, `':random`), and by how much |
| | `:feedback` | 0.5 | Level of each bin's repeats, relative to the previous repeat |
| | `:size` | 2048 | FFT size. The wet signal is this many samples late |
| `freeze` | `:hold` | 0 | Above 0.5, the captured spectrum sustains. A constant or a control pipe |
| | `:fade`, `:size` | 50 ms, 2048 | Crossfade time into and out of the hold, and FFT size |
| | `:mix` | 1 | As for every effect, but with a default of 1 |
| `granular-delay` | `:time` | 250 ms | How far behind the input the grains read, at most 100 ms less than `:length` |
| | `:length` | 2 s | Length of the ring that the input is recorded into. `:time` and `:jitter` fit inside it |
| | `:density`, `:duration` | 20 Hz, 80 ms | Grains per second, and the length of each grain |
| | `:jitter` | 20 ms | A random delay, up to this amount, subtracted from each grain's time |
| | `:pitch`, `:pitch-jitter` | 0, 0 | Transposition of the grains in semitones, and a random transposition of up to this amount in either direction |
| | `:spread` | 0 | How far from the center each grain is panned at random, from 0 to 1. Needs two or more channels |
| | `:record` | 1 | 0 freezes the ring, so the grains keep playing its contents. A constant or a control pipe |

### Pedals and chains

Use `chain` to build a pedalboard: effects in series that you switch on and off and adjust from the piece's page. `(chain in out effect ...)` runs the effects in series from the audio pipe `in` to the audio pipe `out`. It runs each effect as `(stomp effect from to)`. It returns a `pedalboard` of the effects' pedals, in chain order, to pass to `page`. The pipe between two effects has the channel count that `output-channels` returns for the first of them. The last effect writes `out`, which may have any channel count. One call builds a chain of any channel counts. A chain with no effects is an error, and so is a chain that contains one instance twice. The pedals are page controls, so a piece that chains effects needs `:page-port` in `project.lisp`. In a piece without a page port, run each effect with `process` instead. The following piece chains an overdrive, an echo, and a reverb on a guitar input:

```lisp
(import "std/effects")

(defpiece main ()
  (let ((guitar (pipe :audio)) (out (pipe :audio)))
    (audio-in :channel 0 :out guitar)
    (page (chain guitar out (make overdrive) (make echo :time 300ms) (make reverb)))
    (audio-out :in out :channel 0)))
```

`(stomp effect in out)` draws the effect as a `pedal` that shows its `:control` slots and a `footswitch` labelled On. It sets the effect's `:engaged` to the footswitch, eased over 20 ms so that pressing the footswitch does not click. It processes the effect from `in` to `out` and returns the pedal. A switched-off effect takes no new input, and passes its dry input while its repeats or reverberation ring out. If you write an effect class with `:control` slots, it appears as a pedal on the board, as the library's effects do:

```lisp
(defclass fuzz (effect)
  ((drive :initarg :drive :initform 0.6 :accessor fuzz-drive :control (knob :unit :percent))
   (tone  :initarg :tone  :initform 3khz :accessor tone :control (knob :min 500hz :max 8khz))))
```

These effect slots have controls:

- every effect's `:mix`
- `echo`'s `:time` (20 ms to 2 s), `:feedback`, and `:damping`
- `chorus`'s `:rate`, `:delay` (5 ms to 30 ms), and `:depth` (0 to 10 ms)
- `reverb`'s `:size` (0.7 to 0.98, Freeverb's range of room sizes) and `:damping`
- `overdrive`'s `:drive`, `:tone`, and `:level`
- `spectral-delay`'s `:time` (10 ms to 4 s), `:spread`, and `:feedback`
- `freeze`'s `:hold`, as a toggle
- `granular-delay`'s `:time` (20 ms to 1.5 s), `:density`, `:duration`, `:jitter`, `:pitch`, `:pitch-jitter`, and `:spread`, and its `:record`, as a toggle

A slot given a value outside its knob's range widens the range to include it. A slot given a beat value keeps it and has no control, because a knob's range in seconds cannot follow the tempo: `(make echo :time 0.75beat)` repeats every three quarters of a beat at any tempo, with no Time knob, and `(make echo :time 400ms)` has a Time knob.

`echo`'s time, and `chorus`'s delay and depth, ease over 100 ms when a knob or a modulation moves them. A delay line whose time jumps skips its read position through its buffer in one block, which sounds as a burst of noise. The eased time glides instead, and the repeats bend in pitch while it moves, as a tape delay's do. `spectral-delay` and `granular-delay` need no easing: a spectral delay changes each bin's delay between frames, and each grain is windowed.

The other slots have no control, because they are fixed when the effect is built. These are `granular-delay`'s `:length`, `spectral-delay`'s `:shape` and `:max-time`, `freeze`'s `:fade`, and the FFT sizes.

Each slot of the library classes has an accessor named after its initarg, except these:

| Class | Initarg | Accessor |
|---|---|---|
| `effect` | `:mix` | `wet-mix`, because `mix` is a primitive |
| `instrument` | `:voices` | `voice-count` |
| `sampler` | `:buffer`, `:start`, `:loop` | `sample-buffer`, `sample-start`, `loop-mode` |
| `granular-delay` | `:length` | `ring-length` |
| `lfo-mod` | `:shape`, `:phase`, `:depth` | `lfo-shape`, `lfo-phase`, `lfo-depth` |
| `envelope-mod` | `:notes` | `envelope-notes` |
| `follower` | `:in`, `:time` | `followed`, `follow-time` |

Accessors are generic functions, shared by all classes that have a slot of that name. For example, `(cutoff s)` reads a `subtractive`'s cutoff, and `(damping e)` reads an `echo`'s or a `reverb`'s damping. `(set! (cutoff s) 600hz)` changes a cutoff before `play` builds the voices.

## std/modulators

Modulators move knobs over time. The library has a repeating wave, a random value at each step, a stepped pattern, an envelope at each note, and a follower of an audio signal's level. In the piece below, one slow LFO at 0.3 Hz sweeps a synthesizer's cutoff and a reverb's mix.

```lisp
(import "std/instruments")
(import "std/effects")
(import "std/modulators")

(defpiece main ()
  (let ((wobble (make lfo-mod :rate 0.3hz))
        (synth  (make subtractive :cutoff 1200hz))
        (notes  (keys "Keys"))
        (dry    (pipe :audio))
        (out    (pipe :audio)))
    (modulate synth 'cutoff wobble 0.25)
    (define panel (synth-panel "pad" synth (section "LFO" wobble) notes))
    (play synth notes dry)
    (define board (chain dry out (modulate (make reverb :mix 0.3) 'mix wobble 0.1)))
    (audio-out :in out :channel 0)
    (page panel board)))
```

A modulator is an instance of a subclass of `modulator`. It is a source of a control signal from 0 to 1 that moves the knobs of instruments and effects. Its settings are `:control` slots, so a page draws a modulator as it draws an effect. A `section` that receives a modulator draws the modulator's settings inside the section. `(signal modulator)` returns the modulator's control pipe. The pipe is built on the first call, and later calls return the same pipe, so one modulator can move several knobs. `(apply-modulations instance)` applies the modulations recorded for an instance's knobs and seals the instance. Instruments, effects, and modulators call it before they build; a class of another kind that takes modulations calls it before it builds its nodes.

The modulators move a knob as follows:

- `lfo-mod`: a repeating wave, such as a sine or a square.
- `random-mod`: a new random value at each step, with a glide to it.
- `step-mod`: a repeating sequence of values.
- `envelope-mod`: an envelope that rises at each note, falls to a sustain level while the note is held, and falls after it.
- `follower`: the level of an audio pipe.

Each modulator takes these initargs:

| Class | Initarg | Default | Meaning |
|---|---|---|---|
| `lfo-mod` | `:rate` | 1 Hz | Cycles per second. Its knob runs from 0.05 to 20 Hz |
| | `:shape` | `':sine` | `':sine`, `':triangle`, `':saw`, `':square`, or `':sample-and-hold`. Fixed when the signal is built |
| | `:phase` | 0 | Where the cycle starts, in turns (1 is a full cycle) |
| | `:depth` | 1 | How far the wave swings about its center, from 0 (not at all) to 1 (from 0 to 1). Its knob runs from 0 to 100% |
| `random-mod` | `:rate` | 2 Hz | New values per second. Each value comes from a generator seeded from the project seed and the node. Its knob runs from 0.05 to 20 Hz |
| | `:smooth` | 50 ms | Glide time to each new value. Fixed when the signal is built |
| `step-mod` | `:rate` | 4 Hz | Steps per second. Its knob runs from 0.1 to 30 Hz |
| | `:steps` | `[0 0.5 1 0.5]` | The values, each from 0 to 1, played in turn. The first value plays from the start |
| `envelope-mod` | `:notes` | | The event pipe whose notes start the envelope. Required |
| | `:attack`, `:decay`, `:sustain`, `:release` | 10 ms, 300 ms, 0.5, 500 ms | At each note, the envelope rises over the attack, falls over the decay to the sustain while the note is held, and falls over the release after the note ends. Unipolar. Knobs: attack 1 ms to 4 s; decay and release 5 ms to 8 s; sustain a percentage |
| `follower` | `:in` | | The audio pipe whose level it follows. It follows the first channel. Required |
| | `:time` | 50 ms | How fast it follows. Fixed when the signal is built. Unipolar |

Use `beat-rate` to keep a modulator in time with the tempo. `(beat-rate period)` returns a rate of one cycle every `period` that follows the tempo. `period` is a beat value, as in `(make lfo-mod :rate (beat-rate 1beat))`. A slot that receives a pipe at `make` has no knob, so a modulator with such a rate shows no rate knob.

Use `modulate` to connect a modulator to a knob of an instrument or effect. `(modulate instance 'slot source amount)` records that the modulator `source` moves the slot's knob. It returns the instance, so you can write it where you would write `make`: `(chain in out (modulate (make reverb) 'mix wobble 0.2))`. The page draws the knob as usual. `play`, `process`, and `chain` then apply the modulation, as does the first use of a modulator whose own knobs are modulated.

These rules apply to `modulate`:

- The slot must be one that a page draws, and the page must draw it first, with `synth-panel`, `pedal`, `section`, or `chain`. Modulating a slot that no page draws is an error.
- Modulating an instance that is already built is an error.
- Several modulations of one slot sum.
- A modulator's own knobs can be modulated: `(modulate fast 'rate slow 0.5)`.

For a knob that the piece placed itself, use `modulated`. `(modulated knob source amount)` returns the knob's pipe, moved by `source`. A moved knob shows the span that its modulations reach around its track.

An amount is a fraction of the knob's travel. It is the span that the modulation sweeps. A negative amount inverts the modulation. A bipolar modulation sweeps half the amount on either side of the knob's value. A unipolar modulation sweeps the whole amount upward from the knob's value. To choose the polarity, pass `:polarity ':unipolar` or `':bipolar`. Each modulator has a default polarity: bipolar for `lfo-mod`, `random-mod`, and `step-mod`, and unipolar for `envelope-mod` and `follower`.

The modulated value follows three rules:

- It stays within the knob's travel. The travel of a level knob whose minimum is 0 starts at -60 dB, so a modulation upward from 0 starts at -60 dB.
- It lands on the knob's steps when the knob has them. A switch is 0 or 1, and a select is one of its options.
- It follows the knob's scale. On a cutoff knob from 100 Hz to 1600 Hz set to 400 Hz, an amount of 0.5 sweeps from 200 Hz to 800 Hz. On a level knob set to -20 dB, the same amount sweeps from -35 dB to -5 dB.

To write your own modulator, define a subclass of `modulator` with a `make-signal` method. The method builds the modulator's nodes and returns a control pipe from 0 to 1. If the modulator is not bipolar, also define a `default-polarity` method.

