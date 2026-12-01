# A MIDI instrument with pedals

The finished piece is an eight-voice synthesizer that you play from a MIDI keyboard or from a keyboard on a page. Its sound passes through tremolo, chorus, echo, and reverb pedals, and an LFO sweeps its filter once every five seconds.

The tutorial builds the piece in four stages. It starts with a standard-library synthesizer played from a MIDI keyboard. It then adds a page with a keyboard and a pedalboard of effects. Next, a modulator moves the filter. Last, it adds an effect of its own. The tutorial assumes [A first piece](../guide/first-piece.md). The first stage plays only from a MIDI keyboard and is silent without one; the second stage adds a keyboard on the page.

## Play a synthesizer from a MIDI keyboard

This stage plays a subtractive synthesizer from a MIDI keyboard. You hear a sawtooth through a resonant filter, with up to eight notes at a time.

Create a folder `pedals` that contains `main.lisp`:

```lisp
;; A subtractive synthesizer played from a MIDI keyboard.

(module main)

(import "std/instruments")

(defpiece main ()
  (let ((synth (make subtractive :voices 8 :cutoff 800hz :resonance 0.4
                                 :release 400ms :level -9db))
        (notes (pipe :event))
        (out   (pipe :audio)))
    (midi-in :device "" :out notes)
    (play synth notes out)
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)))
```

- `(import "std/instruments")` loads the instruments of the [standard library](../library.md#stdinstruments).
- `(make subtractive ...)` creates a subtractive instrument with eight voices. A subtractive instrument is a sawtooth wave through a resonant low-pass ladder filter. Each initarg sets a slot. Slots without an initarg keep the defaults listed in the library.
- `midi-in` writes the notes of every MIDI input into the event pipe `notes`. `:device` selects inputs by a case-insensitive substring of their names. The empty string matches every device ([Inputs and outputs](../guide/io.md#midi)).
- `(play synth notes out)` builds the voices and plays the notes into the audio pipe `out`. Each voice's amplitude follows its note's velocity.

Play the piece as [Play the piece](../guide/first-piece.md#play-the-piece) in A first piece describes, or from the command line:

```bash
build/bin/espresso-client --compile pedals/main.lisp | build/bin/espresso-server --root pedals --play -
```

A keyboard connected while the piece plays opens within 2 seconds. The synthesizer's settings are the constants written in `make`. An offline render of the piece is silent, because its only notes come from the keyboard.

## Add a page and pedals

This stage adds a page with the synthesizer's knobs and a keyboard that plays it from the browser. It also sends the sound through chorus, echo, and reverb pedals.

Add `project.lisp` to `pedals`:

```lisp
(project :name "pedals" :page-port 8000)
```

and replace `main.lisp` with:

```lisp
;; The synthesizer on a page, with a keyboard, through three pedals.

(module main)

(import "std/instruments")
(import "std/effects")

(defpiece main ()
  (let ((synth (make subtractive :voices 8 :cutoff 800hz :resonance 0.4
                                 :release 400ms :level -9db))
        (notes (keys "Keys" :low 48 :high 71))
        (dry   (pipe :audio))
        (out   (pipe :audio)))
    (midi-in :device "" :out notes)
    (define panel (synth-panel "pedals" synth (section "Keys" notes)))
    (play synth notes dry)
    (define board (chain dry out
                         (make chorus :mix 0.3)
                         (make echo :time 0.75beat :feedback 0.35 :mix 0.25)
                         (make reverb :mix 0.2)))
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)
    (page panel board)))
```

- `(keys "Keys" :low 48 :high 71)` adds a keyboard to the page and returns the event pipe of its notes. `midi-in` writes to the same pipe. Writers to an event pipe merge, so the MIDI keyboard and the page keyboard play the same voices.
- `(synth-panel "pedals" synth ...)` draws the instrument's `:control` slots as knobs: Cutoff, Env amt, Resonance, Level, Attack, Decay, Sustain, and Release. Each knob starts at its slot's value. `synth-panel` sets each slot to its knob's pipe. It therefore comes before `play`, which builds the voices from those pipes. `:voices` and `:wave` are fixed when the voices are built, and they have no knob. The section that contains the keys becomes the panel's keybed, below the knobs.
- `(import "std/effects")` loads the [effects](../library.md#stdeffects).
- `(chain dry out ...)` runs the effects in series from `dry` to `out` and returns a pedalboard. Each effect becomes a pedal with its `:control` slots and a footswitch that switches it off: an echo's or reverb's tail rings out, and the dry signal passes ([Pedals and chains](../library.md#pedals-and-chains)). The echo's `:time` is in beats. It follows the tempo and has no knob. A time in seconds, such as `400ms`, has a Time knob instead.
- `(page panel board)` places the synth panel and the pedalboard on the page.

The keyboard, the knobs, and the pedals are page controls, so the piece needs `:page-port` in `project.lisp`. Without it, the compile fails at the first control.

Play the piece. The page is at `http://localhost:8000/`, and the GUI editor shows it in a tab named "Page · pedals". Until the page sends a value, each knob's pipe contains the value written in `make`. The piece therefore plays as written without the page. [Controls in the language](../language.md#controls-in-the-language) describes the controls and groups that a page can contain.

## Add a modulator

This stage adds an LFO that moves the synthesizer's cutoff and the chorus's mix. You hear the filter open and close once every five seconds.

Replace `main.lisp` with:

```lisp
;; An LFO sweeps the synthesizer's cutoff and the chorus's mix.

(module main)

(import "std/instruments")
(import "std/effects")
(import "std/modulators")

(defpiece main ()
  (let ((synth  (make subtractive :voices 8 :cutoff 800hz :resonance 0.4
                                  :release 400ms :level -9db))
        (wobble (make lfo-mod :rate 0.2hz :shape ':triangle))
        (notes  (keys "Keys" :low 48 :high 71))
        (dry    (pipe :audio))
        (out    (pipe :audio)))
    (midi-in :device "" :out notes)
    (modulate synth 'cutoff wobble 0.3)
    (define panel (synth-panel "pedals" synth
                               (section "LFO" wobble)
                               (section "Keys" notes)))
    (play synth notes dry)
    (define board (chain dry out
                         (modulate (make chorus :mix 0.3) 'mix wobble 0.2)
                         (make echo :time 0.75beat :feedback 0.35 :mix 0.25)
                         (make reverb :mix 0.2)))
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)
    (page panel board)))
```

- `(make lfo-mod :rate 0.2hz :shape ':triangle)` creates a [modulator](../library.md#stdmodulators). Its signal is a triangle wave, one cycle every five seconds. The shape is a keyword value, so it is quoted.
- `(modulate synth 'cutoff wobble 0.3)` records that the LFO moves the Cutoff knob by 0.3 of its travel. An LFO is bipolar by default, so the cutoff sweeps half that amount to either side of the knob's value. The Cutoff knob runs from 50 Hz to 8 kHz on an exponential scale. Around 800 Hz, the cutoff therefore sweeps from about 370 Hz to 1.7 kHz. The modulation takes effect when `play` builds the synthesizer, so `modulate` must come before `play`, and `synth-panel` draws the modulated knob.
- `(section "LFO" wobble)` draws the modulator's Rate and Depth knobs in the synth panel. The modulator's shape is fixed when its signal is built, and it has no knob.
- `modulate` returns the instance, so it can stand in place of `make`. Here the chorus's mix follows the same LFO, by 0.2 of its travel.

Play the piece. A modulated knob shows the span that its modulations reach, drawn around its track. Turn the Cutoff knob to move the center of the sweep. Turn the LFO's Rate knob to change the speed of the sweep, and its Depth knob to change how far it reaches.

## Write an effect

This stage adds a tremolo that you write in the piece. You hear the level pulse six times a second.

An effect is a class. A subclass of `effect` whose slots have `:control` options becomes a pedal on the board, like the library's effects. Replace `main.lisp` with:

```lisp
;; A tremolo of the piece's own joins the pedalboard.

(module main)

(import "std/instruments")
(import "std/effects")
(import "std/modulators")

;; A tremolo: the input scaled by an LFO from 0 to 1. The mix sets its depth.
(defclass tremolo (effect)
  ((rate  :initarg :rate  :initform 5hz :accessor rate
          :control (knob :min 0.5hz :max 15hz))))

(defmethod process ((tr tremolo) in out)
  (let ((swing (pipe :control)))
    (lfo :shape :sine :rate (rate tr) :depth 0.5 :offset 0.5 :out swing)
    (gain :in in :amount swing :out out)))

(defpiece main ()
  (let ((synth  (make subtractive :voices 8 :cutoff 800hz :resonance 0.4
                                  :release 400ms :level -9db))
        (wobble (make lfo-mod :rate 0.2hz :shape ':triangle))
        (notes  (keys "Keys" :low 48 :high 71))
        (dry    (pipe :audio))
        (out    (pipe :audio)))
    (midi-in :device "" :out notes)
    (modulate synth 'cutoff wobble 0.3)
    (define panel (synth-panel "pedals" synth
                               (section "LFO" wobble)
                               (section "Keys" notes)))
    (play synth notes dry)
    (define board (chain dry out
                         (make tremolo :rate 6hz :mix 0.6)
                         (modulate (make chorus :mix 0.3) 'mix wobble 0.2)
                         (make echo :time 0.75beat :feedback 0.35 :mix 0.25)
                         (make reverb :mix 0.2)))
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)
    (page panel board)))
```

- `(defclass tremolo (effect) ...)` defines the effect. The `:control` option of the `rate` slot specifies the knob that the pedal draws. The knob is labelled Rate after the slot and starts at the slot's value, 6 Hz here. The class inherits the `mix` slot of `effect` and that slot's knob. The accessor `rate` is a generic function. Other classes with a slot of that name, such as `chorus` and `lfo-mod`, share it.
- `process` writes the wet signal. The `lfo` primitive swings from 0 to 1 at the knob's rate, and `gain` scales the input by it. The `:around` method on `effect` mixes the dry input at 1 - mix with the wet signal at the mix while the pedal is on. The Mix knob therefore sets the tremolo's depth. At a mix of 0.6, the level falls to 40% at the bottom of each cycle.
- `(make tremolo :rate 6hz :mix 0.6)` in `chain` puts the tremolo first on the pedalboard. Its pedal is labelled Tremolo and has a Rate knob, a Mix knob, and a footswitch. The footswitch switches it off, so the tremolo then passes its dry input.

[Classes and generic functions](../language.md#classes-and-generic-functions) describes `defclass`, `defmethod`, and the order in which methods run.

## Next

- The [standard library](../library.md) lists the other instruments (`fm`, `pluck`, `sampler`, `drum-kit`), effects, and modulators, with every slot and its knob.
- [Pages](../language.md#pages) describes the page's controls, its layout, tabs, themes, and how a project restyles a drawn page or replaces it with its own `ui/index.html`.
- `examples/page-keys` is a piece of this kind with an output meter. `examples/autoband` plays four instruments from clip loops on a page of tabs, and each instrument has its own pedalboard.
- [Playing](../guide/playing.md) describes the compiler's and the server's options.
