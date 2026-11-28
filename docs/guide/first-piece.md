# A first piece

After this chapter, you can write a piece, play it, change it while it plays, and control it from knobs on a page. The piece is a sine tone at 440 Hz. It assumes a build from [Installing](installing.md) and an audio output.

## Create a project

Create a project to hold the piece's files. A project is a folder. Its entry file defines the piece that the editors play. When a project contains `main.lisp`, both editors use it as the entry file.

In the GUI editor, File → New Project… → `sine-tone` creates a project in a new folder and opens it. By default, the new folder is created in the location that New Project or Open Example used last, or in `~/Projects`.

To create the project by hand, create a folder named `drift` that contains `main.lisp`:

```lisp
;; A sine tone of 440 Hz at -18 dB on both channels.

(module main)

(defpiece main ()
  (let ((osc (pipe :audio))
        (out (pipe :audio)))
    (sine-osc :freq 440hz :out osc)
    (gain :in osc :amount -18db :out out)
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)))
```

- `(module main)` names the file's module.
- `(defpiece main () ...)` defines the piece named `main`, which the compiler builds.
- `(pipe :audio)` creates an audio pipe. A pipe is a connection between primitives, and an audio pipe carries an audio signal. `let` binds two audio pipes, `osc` and `out`.
- `sine-osc` writes a sine wave at the frequency `:freq` into the `:out` pipe. `440hz` is a frequency. The compiler converts unit literals to canonical units. It checks that each one has the kind of unit its parameter expects.
- `gain` scales the signal on `:in` by `:amount` and writes the result into `out`. Here `:amount` is a level in decibels.
- `audio-out` plays `out` on one output channel of the audio device. Channel 0 is the left channel and channel 1 is the right.

The piece builds a graph of four primitives connected by two pipes. The [language reference](../language.md) describes every form and primitive.

## Play the piece

Play the piece from either editor, or from the command line without an editor.

In the GUI editor, Play compiles the project and plays it. Play is in the top bar and the Play menu. Its shortcut is Ctrl+Shift+Space in every key scheme. Stop stops the piece, and its shortcut is F6 in every key scheme. The GUI editor starts its own server.

The terminal editor connects to a running server. Start the server first, in a separate terminal:

```bash
build/bin/espresso-server
```

Then open the project in the terminal editor:

```bash
build/bin/espresso-client drift
```

In the terminal editor, F5 plays and F6 stops in every key scheme.

Without an editor, the client compiles the piece to its intermediate representation (IR), and the server plays it. Press Ctrl+C to stop it:

```bash
build/bin/espresso-client --compile drift/main.lisp | build/bin/espresso-server --root drift --play -
```

You hear a 440 Hz tone at -18 dB on both channels.

A compile error shows the file, line, and column of the form that caused it. The editor's console shows the file's path within the project. Standard error shows the path as given on the command line. For example, if `:freq` is misspelled as `:frequency`, the console shows:

```text
main.lisp:8:15: sine-osc has no parameter or port :frequency
  called from main.lisp:5:1
```

Standard error shows `drift/main.lisp:8:15: …` and `called from drift/main.lisp:5:1`.

## Change the piece while it plays

Edit the piece and play it again to change the sound without stopping it.

While the piece plays, change `440hz` to `330hz` and play the piece again. In the GUI editor, use Play, which is labeled Update while a piece plays. In the terminal editor, press F5. The client compiles the edited project, including unsaved edits. The server swaps in the new graph without stopping the sound.

A node that is unchanged in the new graph keeps its state and continues to play. A changed node crossfades from its old version to its new one. The crossfade lasts 50 ms by default. In the GUI editor, Preferences → Crossfade sets it. In the terminal editor, the Fade setting, `:fade`, sets it. If the compile fails, the playing piece does not change.

Every node has an ID derived from its position in the source. A node therefore keeps its ID, and its state, when other parts of the file change. An update can also wait for the next beat or bar of the server's beat clock (Preferences → Quantize, `:quant`).

## Add a control

Add controls to change values from a page while the piece plays. Controls are on the project's page, which the server serves while the piece plays. A project has a page when its `project.lisp` specifies a port for the page. Add `project.lisp` to `drift`:

```lisp
(project :name "drift" :page-port 8000)
```

Then replace `main.lisp` with:

```lisp
;; A sine tone whose pitch and level are knobs on the project's page.

(module main)

(defpiece main ()
  (let ((pitch (knob "Pitch" :min 110hz :max 880hz :initial 440hz))
        (level (knob "Level" :min -40db :max 0db :initial -18db))
        (osc   (pipe :audio))
        (out   (pipe :audio)))
    (sine-osc :freq pitch :out osc)
    (gain :in osc :amount level :out out)
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)))
```

Each `knob` adds a knob to the page and returns a control pipe that carries the knob's value. A parameter accepts this pipe in place of a constant. The knob's range and starting value are written once, in units of a single kind. A frequency knob turns on an exponential scale and shows hertz. A level knob turns on a decibel scale and shows decibels. Until the page sends a value, the pipe carries the `:initial` value, so the piece plays as written without the page.

Play the piece, and open `http://localhost:8000/` in a browser to see the page. The GUI editor also shows the page in a tab named `Page · drift`. The compiler lays out the page and places the two knobs in one section of one panel. Turn Pitch to move the tone between 110 Hz and 880 Hz. Turn Level to set its level between -40 dB and 0 dB.

Each knob's address comes from its label: `/pitch` and `/level`. The addresses stay the same across compiles, so an update keeps the knobs' current values. [Pages](../language.md#pages) in the language reference describes the other controls, the displays, and the groups that lay them out.

## Render to a WAV file

Render the piece to a WAV file to produce its audio without an audio device. The server writes the file:

```bash
build/bin/espresso-client --compile drift/main.lisp | build/bin/espresso-server --render - --out drift.wav --seconds 5
```

The same IR and seed always render the same file. [Playing](playing.md#render-offline) lists the options for rendering.

## Next

- The [standard library](../library.md) contains instruments, effects, and modulators written in the language. The GUI editor's `midi-instrument` template plays one of these instruments from a MIDI keyboard.
- The examples in `examples/` are complete pieces, ranging from drones to a band of clip loops. `examples/README.md` describes each example and how to run it. In the GUI editor, File → Open Example… copies an example to its own folder.
- [Playing](playing.md) describes the compiler's and the server's options.
