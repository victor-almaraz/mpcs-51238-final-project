# Clip loops

The finished piece is a band of a plucked bass, a synth pad, and a drum machine at 112 BPM. Each instrument loops MIDI clips on the beat clock. You choose the clips on a loop matrix on the project's page, and each change starts on the next four-bar line.

The tutorial builds the band in stages. It starts with a drum machine that plays the clips of one bank. It then adds a loop matrix to choose the clips. Last, it adds a bass and a pad, each with its own bank, row, effect chain, and tab. The tutorial assumes the project and page of [A first piece](../guide/first-piece.md).

## Set up a project and its clips

This stage creates the project folder and copies in four banks of clips.

A clip is a MIDI file that an instrument loops. A bank is a folder of clips, `clips/<bank>/` under the project root. Each file in a bank is a slot: `1 heartbeat.mid` is slot 1, and `2 boomboom.mid` is slot 2. A bank has up to 64 slots. The title after the number is optional, so `3.mid` is slot 3.

Create a project folder `band` that contains a `project.lisp`:

```lisp
(project :name "band" :page-port 8000)
```

and copy the `clips/` folder of the autoband example into it: `examples/autoband/clips/` in the source, or, with a package, the `clips/` folder of the copy that File → Open Example… → `autoband` makes. Its banks are `bass`, `pad`, `lead`, and `drums`. Each clip is four bars of 4/4, and the pitched clips are in E-flat major. The bass, pad, and lead clips in slots 1 and 2 play one chord progression, those in slots 3 and 4 another, and those in 5 and 6 a third, so clips of one slot number play together.

A clip can be any Standard MIDI File of format 0 or 1. The player merges its tracks, reads a quarter note as a beat, and ignores its tempo and meter events, so a clip follows the piece's tempo. `examples/make-clips.py` writes autoband's clips as format 0 files with 96 ticks per quarter note, with the drums on channel 10.

## Loop a drum machine

This stage plays a drum machine that loops one clip of the `drums` bank. You hear a plain beat at 112 BPM: a kick on every beat, a snare and a soft clap on 2 and 4, and soft eighth-note hi-hats.

Save as `main.lisp`:

```lisp
;; A drum machine that loops the first clip of the bank clips/drums/ at 112 BPM.

(module main)

(import "std/instruments")

(defpiece main ()
  (tempo 112bpm)
  (let ((notes (pipe :event))
        (out   (pipe :audio)))
    (clip-player :bank "drums" :select 0 :grid 16beat :out notes)
    (play (make drum-kit) notes out)
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)))
```

- `(tempo 112bpm)` sets the beat clock's tempo when the piece plays, and again at each Update. Clips play in beats, so every clip follows the tempo.
- `clip-player` plays the clips of bank `drums`, in `clips/drums/`, as notes on the event pipe `notes`.
- `:select` chooses the slot that plays, counting from 0. `:select 0` plays the file of slot 1, `1 heartbeat.mid`. `-1` plays nothing, and so does a slot without a file.
- `:grid` sets the grid on which the slot changes. Here the grid lines fall on multiples of 16 beats on the beat clock, which is every four bars of four beats. A change of `:select` waits for the next grid line. The current clip plays until that line, its held notes end there, and the chosen clip starts on the line.
- `drum-kit`, from [std/instruments](../library.md#stdinstruments), plays the General MIDI drum notes on any channel: kick (36), snare (38), clap (39), closed hi-hat (42), and open hi-hat (46).

Play the piece. A clip loops from the grid line it started on, and its loop length is its length rounded up to whole bars. When the running plan does not yet contain a `clip-player`, the new player starts its slot immediately. It starts at the point the clip would have reached if it had started on the last grid line. A player added by an update therefore keeps time with the clips already playing.

`:select` takes a constant or a control pipe. Change `0` to `1` and update the piece. You hear the second pattern, kicks in twos and threes before each snare, start on the next grid line. At 112 BPM, the grid lines are about 8.6 s apart.

A page control can choose the slot while the piece plays. `:select (select "Pattern" :options ["heartbeat" "boomboom" "shaker" "gallop"])` sets the slot to the index of the chosen entry. [Pipes and primitives](../language.md#pipes-and-primitives) describes the other ports of `clip-player`, `:playing` and `:queued`.

## Choose clips on a loop matrix

This stage adds a row to the page of eight cells, one for each of the player's slots, and a stop button. You press a cell to choose the clip that plays next.

Replace `main.lisp` with:

```lisp
;; A drum machine that loops the clips of clips/drums/, chosen on the page.

(module main)

(import "std/instruments")

(defpiece main ()
  (tempo 112bpm)
  (let ((notes (clips "Drums" :initial 0))
        (out   (pipe :audio)))
    (play (make drum-kit) notes out)
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)
    (page (panel "Loops" (section notes)))))
```

- `(clips "Drums")` creates two things. The first is the `clip-player` of bank `drums`. The second is a row on the page for the player's eight slots, with a cell for each slot and a stop button. `clips` returns the player's notes for an instrument to play.
- The bank name is the label in address form, so `"Drums"` becomes `drums`. `:bank` specifies another bank.
- `:slots` (8), `:grid` (`16beat`), and `:initial` set the player's parameters. `:initial 0` starts the row on slot 1. Without `:initial`, the row starts with nothing playing. Until the page sends a slot, the player plays the `:initial` slot, so the piece plays as written without the page.

A row of `clips` is a page control, so this piece needs the `:page-port 8000` in `project.lisp`. Without it, the compile fails at `clips`.

Play the piece and open `http://localhost:8000/`, or the GUI editor's "Page · band" tab. Each cell shows its slot number and its clip's title, or Empty.

- Press a cell that contains a clip to start the clip on the next grid line. Until that line, the cell flashes and reads Next. The playing cell pulses.
- Press the playing cell or the stop button to stop the row on the next grid line. Until then, the cell reads Stops. Press a cell that is waiting to start to cancel the change.
- Press an empty cell or a cell's Load button, or press L on a cell, to open a MIDI file. The page uploads the file, and the server saves it as the slot's clip, `clips/drums/<slot> <title>.mid`, titled after the file's name. The new clip replaces the slot's previous file. The clip is in the bank immediately and on every later run. Press the cell to start it.

The arrow keys move between cells. A section with several rows of `clips` stacks them one per line, which forms a loop matrix. [Controls in the language](../language.md#controls-in-the-language) describes the row's addresses, and [Pages](../guide/io.md#pages) describes the page port.

## Build a band

This stage adds a plucked bass and a synth pad, each with its own bank, row, and effect chain. All three instruments pass through a master chain, and the page has a tab for each instrument and a Master tab with the loop matrix and the master chain.

Replace `main.lisp` with:

```lisp
;; A band of three instruments that loop the clips of their banks: a
;; plucked bass, a synth pad, and a drum machine, each through an effect
;; chain into a master chain. A tab for each instrument, and one for the
;; loops and the master chain.

(module main)

(import "std/instruments")
(import "std/effects")

(defpiece main ()
  (tempo 112bpm)
  (let ((bass  (make pluck :feedback 0.995 :damping 0.55 :level -6db))
        (pad   (make subtractive :attack 300ms :release 1.2s :cutoff 700hz :level -20db))
        (drums (make drum-kit))
        (bass-notes (clips "Bass" :initial 0))
        (pad-notes  (clips "Pad" :initial 0))
        (drum-notes (clips "Drums" :initial 0))
        (bass-out (pipe :audio))
        (pad-out  (pipe :audio))
        (drum-out (pipe :audio))
        (bus (pipe :audio))
        (out (pipe :audio)))
    (define bass-panel (synth-panel "plucked bass" bass))
    (define pad-panel (synth-panel "synth pad" pad))
    (define drum-panel (synth-panel "drum machine" drums))
    (play bass bass-notes bass-out)
    (play pad pad-notes pad-out)
    (play drums drum-notes drum-out)
    (define bass-chain (chain bass-out bus (make overdrive :drive 2 :tone 2khz :level -4db :mix 0.7)))
    (define pad-chain (chain pad-out bus (make chorus) (make reverb :mix 0.4)))
    (define drum-chain (chain drum-out bus (make reverb :size 0.6 :mix 0.12)))
    (define master (chain bus out (make overdrive :drive 1.5 :tone 6khz :level -3db :mix 0.3)))
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)
    (page (tab "Bass" bass-panel bass-chain)
          (tab "Pad" pad-panel pad-chain)
          (tab "Drums" drum-panel drum-chain)
          (tab "Master" (panel "Loops" (section bass-notes pad-notes drum-notes)) master))))
```

- `clips` gives each instrument a bank and a row. `(clips "Bass")` plays `clips/bass/`, and `(clips "Pad")` plays `clips/pad/`. One `clip-player` plays each bank. All three players share the beat clock and the 16-beat grid, so a clip chosen in one row starts on the same line where the other rows change.
- `pluck` is a plucked string, and `subtractive` is a filtered sawtooth.
- `synth-panel` draws an instrument's controls as knobs. It comes before `play`, which builds the voices that read those controls.
- `chain` runs each instrument's own pipe through its effects into `bus`. Writers to an audio pipe sum, so `bus` contains the mix of the three chains. The master chain runs from `bus` to `out`. Each `chain` returns a pedalboard of its effects' pedals. [Pedals and chains](../library.md#pedals-and-chains) describes `chain`.
- `tab` creates a tab that contains an instrument's panel and pedalboard. The Master tab contains the loop matrix, a section of the three rows, and the master chain. The page shows one tab at a time, chosen from the strip along its top. Each tab shows the tabs that its audio comes from and goes to: Bass, Pad, and Drums go to Master, and Master goes to the output. A tab is a view. A row of cells plays the same way no matter which tab is shown.

Play the piece. The bass, the pad, and the drums start on their first clips. Press a cell of the matrix to change that row on the next grid line. `examples/autoband/` plays this band with a fourth instrument, an FM lead whose row starts with nothing playing.

## Next

- [Controls in the language](../language.md#controls-in-the-language) describes the other controls, groups, and tabs. [Pages](../language.md#pages) describes the page port's requests, including the bank listing and clip upload.
- The [standard library](../library.md) lists the instruments and effects with their controls, and describes how to write a new instrument or effect class.
- `examples/README.md` describes `examples/autoband/` and how to run it.
