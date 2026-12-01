# Language reference

A piece is a Lisp file. Its entry piece, defined with `defpiece`, builds a graph of primitives. The compiler evaluates the file, builds the entry piece, and emits IR ([IR format](ir.md)). This reference describes the language that the compiler implements.

## Files and pieces

Split a piece across files with `module` and `import`, and define what it plays with `defpiece`.

```lisp
(module main)

(defpiece main ()
  (let ((osc (pipe :audio)))
    (sine-osc :freq 440hz :out osc)
    (audio-out :in osc :channel 0)))
```

| Form | Meaning |
|---|---|
| `(module name [(export names...)])` | Declares the file's module name and the bindings it exports |
| `(import "path" [:only (names...)] [:as prefix])` | Loads a file from the project and binds the names it exports |
| `(defpiece name (params...) body...)` | Defines a piece, a function that builds the graph |

The editor plays `main.lisp`. If the project has no `main.lisp`, the editor plays the file being edited. The compiler builds the piece named `main` unless another entry is chosen (`espresso-client --compile FILE --entry NAME`).

A project is a directory of files. `import` paths are relative to the project root, and the `.lisp` extension is implied. A path must not begin with `/` or contain `..`. `(import "util/scales")` loads `util/scales.lisp`. Paths that begin with `std/` refer to the standard library. The standard library is compiled into the client, and no project file can replace it; [Standard library](library.md) describes it. In the editor, `import` reads the open buffers, including unsaved changes. `espresso-client --compile` reads files under `--root`, which defaults to the compiled file's directory. `module` and `import` are top-level forms.

A file with an `export` clause exports the names it lists. A file without one exports every top-level binding it defines, but none of the bindings it imports. `:only` binds only the listed names, and each of them must be exported. `:as` binds each name as `prefix/name`. Each file is evaluated once per compilation, when it is first imported. Later imports bind its exports again. An import cycle is an error, and the error lists the files in the cycle. Classes and generic functions are global, no matter which file defines them.

```lisp
;; voices.lisp
(module voices (export pad))
(define (pad freq out) (saw-osc :freq freq :out out))

;; main.lisp
(module main)
(import "voices" :only (pad))
(defpiece main ()
  (let ((osc (pipe :audio)))
    (pad 110hz osc)
    (audio-out :in osc :channel 0)))
```

Errors give the file and position of the form at fault, including forms in imported files. Node IDs begin with the entry file's path, no matter which file contains the call that creates the node.

## Projects

A project file sets a project's name, entry piece, random seed, and page port in one place.

`project.lisp` at the project root, when present, contains one form that describes the project. Every argument is optional.

```lisp
(project :name "drift" :root "." :entry main :seed 7 :page-port 8000)
```

| Argument | Meaning |
|---|---|
| `:name` | The project's name, a string |
| `:root` | The project root. The only accepted value is `"."`, the directory that contains `project.lisp` |
| `:entry` | The piece to build, as a symbol; default `main` |
| `:seed` | The seed for random generators, a whole number from 0 up; default 0 |
| `:page-port` | The TCP port of the project's pages (see Pages), from 1024 to 65535 |

The editor and `espresso-client --compile` read the project file at the project root. On the command line, `--entry` and `--seed` override it. `project.lisp` is not a piece, and the editor never plays it. An argument the form does not accept, a repeated argument, or a value of the wrong kind is an error, reported at the offending text.

## Forms

These forms bind names, define functions, choose between branches, and assign values.

| Form | Meaning |
|---|---|
| `(define name value)` | Binds `name` |
| `(define (name params...) body...)` | Defines a function |
| `(let ((name value)...) body...)` | Local bindings, evaluated in order; each value may use the bindings before it |
| `(fn (params...) body...)` | A function value |
| `(do body...)` | Evaluates in order and returns the last value |
| `(if test then [else])` | Conditional; only `nil` and `#f` are false |
| `(cond (test body...)... (else body...))` | Evaluates the first clause whose test is true |
| `(set! name value)` | Assigns to an existing binding |
| `(set! (accessor object) value)`, `(set! (slot-value object 'slot) value)` | Assigns to a slot |
| `(quote datum)`, `'datum` | The datum, unevaluated |

At the top level of a file, `define` binds a name in the file. Inside a body, it binds the name in the innermost enclosing `let`, function, or method call, from the `define` on, and the name is not visible outside that body.

Parameter lists accept required parameters, followed by `&optional`, `&rest`, and `&key` sections. Calls pass positional arguments first, then keyword arguments: `(voice 220hz out :level 0.5)`.

`[a b c]` is a vector of the evaluated elements.

## Units

Units let you write times, frequencies, levels, and intervals directly, such as `250ms`, `440hz`, and `-6db`.

A number with a unit suffix is a quantity. The compiler converts quantities to canonical units.

| Dimension | Suffixes | Canonical unit |
|---|---|---|
| Time | `s`, `ms`, `us`, `smp` | Seconds (`smp` at the server's sample rate) |
| Musical time | `beat`, `bar` | Beats (`1bar` is 4 beats) |
| Frequency | `hz`, `khz`, `bpm` | Hertz |
| Level | `db` | Linear amplitude |
| Interval | `st`, `ct` | Semitones |

| Operation | Result |
|---|---|
| `(+ 1s 250ms)` | Same dimension: `1.25s` |
| `(+ -6db -6db)` | Levels: decibels add, so linear amplitudes multiply |
| `(* 2 440hz)`, `(/ 1s 4)` | A quantity and a plain number give the quantity's dimension. For levels, the number scales the linear amplitude: `(* 2 -6db)` is about 1.0 |
| `(/ 1 2s)`, `(/ 1 4hz)` | One over a time is a frequency, and one over a frequency is a time |
| `(/ 1s 250ms)` | Same dimension: a plain number |
| `(+ 1s 440hz)`, `(+ 1 1s)` | Error |
| `(- 6db)` | Error: write the level in decibels, `-6db` |

A parameter accepts a plain number in its canonical unit or a quantity of its dimension. A quantity of another dimension is an error, with one exception: a time parameter that accepts a control pipe also accepts a beat value. The compiler then adds a `beats-to-seconds` node, so the time follows the tempo. For example, `0.5beat` is 0.25 s at 120 BPM. A beat value for a time parameter that takes only a constant, such as the `max-time` of `delay-line`, is an error.

## Builtins

The builtins compute with numbers and quantities, work with vectors, and query or annotate pipes, controls, and instances.

| Builtin | Meaning |
|---|---|
| `+ - * /` | Arithmetic with dimensions. Inside a mapper, on pipes, they create generators |
| `= < > <= >=` | Compare numbers of the same dimension. `=` also compares values of any other kind. Equal symbols, keywords, and strings are equal. A boolean, pipe, buffer, instance, or vector is equal only to the same one |
| `not` | Logical negation |
| `list` | A vector of its arguments |
| `(map f vector)` | Applies `f` to each element in order and returns a vector of the results |
| `(range n)` | `[0 1 ... n-1]`, for `n` from 0 to 100000 |
| `(nth vector i)` | Element `i`, counted from 0. An index outside the vector is an error |
| `(length vector)` | The number of elements; `nil` has none |
| `(channel-count v)` | The channel count of pipe or buffer `v` |
| `(control-range v [what])` | The range of the page control whose pipe is `v`, as `[min max scale step]` (see below) |
| `(show-modulation v low high)` | Sets the `mod` arc (Page controls) of the knob whose pipe is `v` to span from `low` to `high`, plain numbers in the knob's travel. A second call widens the arc. A control without a `mod` attribute ignores the call |
| `(pipe? v)` | Whether `v` is a pipe or a mapper's output |
| `(error part ...)` | Stops the compile with an error at the call. The message joins the parts: strings as they are, and other values in printed form |
| `(seal instance)`, `(sealed? instance)` | `seal` marks an instance's nodes as built, and `sealed?` tests whether they are. Drawing a sealed instance's controls on a page is an error |
| `(route instance in out)` | Records that the instance reads pipe `in` (or `#f`) and writes pipe `out`, for the tabs of a page. An instance that no group drew records nothing. `effect`'s `process` and `instrument`'s `play` call it |
| `(string-append s ...)` | Joins the strings in order, for example to build an address from parts: `(string-append "/cable/" name)`. With no arguments, it returns the empty string |
| `(unit-value q 'unit)` | Converts quantity `q` to a plain number in `unit`: `(unit-value 250ms 's)` is 0.25 |
| `(tempo 96bpm)` | Sets the tempo of the server's beat clock each time a plan built from the piece is swapped in, so an Update to another tempo changes it at the swap. A plan without `tempo` keeps the tempo playing, which is 120 BPM when the server starts |
| `neg abs exp log sin cos tanh floor round` | Take one argument |
| `pow min max quantize` | Take two arguments: `(quantize x step)` |
| `clamp` | `(clamp x low high)` |
| `scale`, `scale-exp` | `(scale x in-low in-high out-low out-high)`: a linear or exponential mapping |

In the list that `control-range` returns, `min` and `max` are plain numbers in canonical units. `scale` is `:linear`, `:exp`, or `:db`. `step` is 0, or the spacing between values. A toggle, footswitch, or button runs from 0 to 1 in steps of 1. A select runs over its options, and a knob with `:steps` or `:angles` runs over its steps. A pipe that belongs to no control is an error, and the error names the slot `what` when it is given.

An index or a count, such as the `i` of `nth`, the `n` of `range`, or the `:channels` of `pipe`, must be an integer or a real with an integer value. `/`, `floor`, and `round` return reals, so `(nth items (floor (/ k 2)))` returns element `k / 2`, rounded down. A real with a fractional part, such as `1.5`, is an error.

## Pipes and primitives

Pipes carry audio, control values, and events between primitives, and primitives produce, transform, and consume them.

```lisp
(pipe :audio)                ; one channel
(pipe :audio :channels 2)    ; 1 to 8 channels
(pipe :control)
(pipe :event)                ; one channel, never a feedback pipe
(pipe :audio :feedback #t)   ; delays its data by one block
```

Several nodes may write the same pipe. An audio pipe sums its writers. A control pipe keeps the value written by its last writer in execution order. An event pipe merges its writers' events in time order. A control pipe contains 0 until a node writes it.

Every primitive is called by its kebab-case name (`sine-osc`, `delay-line`, `scale-exp`), with keyword arguments for its parameters and ports. A parameter takes a constant or a pipe. A port takes a pipe or a vector of pipes.

```lisp
(svf :in osc :cutoff cutoff-pipe :q 0.7 :mode :low :out filtered)
(add :in [a b] :out sum)
```

Choice parameters take keywords (`:mode :low`). Text parameters take strings (`:device "keyboard"`). List parameters take vectors (`:levels [1 0.5]`). Text list parameters take vectors of strings (`:fields ["/main/temp" "/wind/speed"]`). [Primitives](reference/primitives.md) lists every primitive with its parameters, ranges, defaults, and ports.

A `comb` or `allpass` with two or more channels delays each channel after the first by `:spread` more than the one before, so the channels of a reverb built from them differ. `:spread` is 0 by default, which delays every channel alike.

A `pulse-osc` of any `:width` averages 0, as an analog oscillator's output does after its coupling capacitor, so a change of width moves no offset. A narrower pulse is quieter, and its peak is taller: 2 − 2 × width.

A `limiter` keeps every channel of its output under `:ceiling` (−1 dB by default). It delays its input by `:lookahead` (2 ms) and lowers one gain for all the channels before a peak arrives, smoothly, then lets it recover with the time constant `:release` (100 ms). Once the gain has recovered, a signal under the ceiling passes unchanged, `:lookahead` late. Placed last in a piece whose chords can sum past full scale, it turns a loud chord down instead of clipping it. Each `audio-out` also limits its channels to its own `:ceiling`, at once and without a lookahead, as a guard against a runaway graph.

A `sequencer` moves to its next value at each event on `:in`, except note-offs. It writes the current value to the control pipe on `:out` and emits it as a value event on `:events`. `:order` is `:forward` (the default), `:backward`, `:ping-pong` (to the last value and back, without repeating either end), `:random` (drawn from a generator seeded from the project seed and the node ID), or `:once`. `:forward` and `:backward` wrap around at the ends. `:once` stops on the last value: later events leave `:out` at the last value and emit nothing on `:events`, so the sequence plays only once. A node that adopts a sequencer's state across a plan swap keeps its position, including the end of a `:once` sequence.

A `clip-player` plays the MIDI files of a clip bank as notes on `:out`. The bank, `:bank`, is a folder in the project, `clips/<bank>/`. The bank's slots are its files `1.mid` to `64.mid`, numbered from 1. A file name may also have a title after the number, as in `3 walking bass.mid`. The engine reads a bank's files when a plan that plays the bank is loaded, and again when a page saves a file (Pages). Each file must be a Standard MIDI File of format 0 or 1. The engine merges its tracks, counts a quarter note as one beat, ignores its tempo and meter events, and skips chunks of other kinds. A file that cannot be read is reported once. The engine tries it again each time it reads the bank's files, until the read succeeds.

`:select` is the slot to play, counted from 0, or −1 for none. It takes a constant or a control pipe, such as a page control's. `:slots` (8 by default) is the number of slots. A change of `:select` waits for the next grid line. Grid lines fall at multiples of `:grid` beats on the beat clock (16 by default, four bars of four beats). The current clip plays until the grid line, the notes it holds end there, and the chosen clip starts on the line.

A `clip-player` that is new to the running plan does not wait for a grid line. In its first block, it immediately plays the slot that `:select` contains. It starts from the point the clip would have reached if it had started on the last grid line, so it stays in time with the clips already playing. If that slot's file has not been read yet, the player starts the same way once the file is read, across plan swaps that keep its state. Choosing another slot before then waits for the grid.

A clip loops at its length rounded up to whole bars, counted from the line it started on. A compiled piece has 4 beats to a bar. A slot without a clip plays nothing, like −1. The control pipe on `:playing` contains the slot playing, or −1. The control pipe on `:queued` contains the slot that the player changes to at the next grid line; when no change is waiting, it contains the slot playing. A bank has one `clip-player`. A `clip-player` of the same bank that adopts another's state across a plan swap keeps its clip, its position in the clip, and the notes it holds. A `clip-player` of a different bank adopts nothing.

```lisp
(clip-player :bank "bass" :select slot :grid 16beat :out notes :playing now :queued next)
```

Pipes and primitives can be created only while a piece is being built. The compiler orders the nodes by data flow, so calls may appear in any order. A loop, including a node that reads a pipe it writes, needs a feedback pipe.

## Buffers

Buffers let a piece play audio files, record and loop its input, read wavetables, and save takes to disk.

A buffer is audio memory that a piece declares and its primitives share. `buffer` creates one while a piece is built. It takes a channel count from 1 to 8 (default 1), and a length, a file, or both:

```lisp
(buffer :channels 2 :seconds 20s)                        ; 20 s of silence
(buffer :channels 2 :file "samples/rain.wav")            ; the file's length
(buffer :channels 2 :seconds 20s :file "samples/rain.wav")  ; the file, cut or padded to 20 s
(buffer :file "samples/tables.wav" :resample #f)         ; the file's samples, not resampled
```

`:seconds` takes a time or a plain number of seconds. A beat value is an error, because a buffer's length is fixed when the buffer is created. A file path is relative to the project root. WAV, AIFF, FLAC, MP3, and Ogg Vorbis files load, and are resampled to the server's sample rate.

`:resample #f` keeps a file's samples as they are, at the file's own rate. Use it for a wavetable file, so that its tables keep their length. The `:seconds` of such a buffer count at the file's rate. Readers play such a buffer at the file's rate: `sample-player` at `:rate` 1 plays the file at its own speed and pitch, and every time and position in the buffer (`:start`, `:loop-start`, `:loop-end`, `:position`, `:jitter`) counts in the file's seconds. A grain's `:duration` and `:density` stay in the server's time. `buffer-write` resamples what it records into such a buffer to the file's rate, band-limited in the same way as fast reads, so a recording plays back at the speed and pitch it was recorded at. The recording lags the input by 11 server samples when the file's rate is at least the server's rate, and by more when the file's rate is lower: 20 samples at half the rate. The writer's `:position` counts in the buffer's seconds.

A file's channels fill the buffer's channels in order. A mono file fills every channel, and a mono buffer takes the average of a file's channels. A file that is missing or cannot be decoded causes the plan to be refused, and the console points at the `buffer` form. When the editor plays a piece, it sends the server the files the piece's buffers read, each only when the server does not already hold its bytes. A file is decoded once while its bytes stay the same.

A buffer is passed like a pipe, to the `:buffer` parameter of the primitives that use it. Its ID derives from its source location, as a node's ID does, and `:key` distinguishes buffers created at one call site. A buffer with the same ID, channel count, length, file, and resampling as a buffer in the playing plan is the same buffer, so what was recorded into it survives an edit to the piece.

| Primitive | Parameters and ports |
|---|---|
| `buffer-write` | `:buffer`, `:in` (audio), `:record` (0 to 1; default 1), `:keep` (0 to 1; default 0), `:mode` (`:loop` or `:once`), `:reset` (events), `:position` (out, control: the head in seconds) |
| `buffer-read` | `:buffer`, `:position` (time; a constant, a control pipe, or an audio pipe), `:interpolation` (`:cubic`, `:linear`, or `:none`), `:out` (audio) |
| `grains` | `:buffer`, `:voices` (1 to 128; default 32), `:density` (grains a second; default 10 Hz), `:trigger` (events), `:duration` (default 100 ms), `:position` (time), `:jitter` (time), `:pitch`, `:pitch-jitter` (semitones), `:reverse` (0 to 1), `:spread` (0 to 1), `:window` (`:hann`, `:tukey`, or `:triangle`), `:out` (audio) |
| `wavetable-osc` | `:buffer`, `:freq`, `:phase`, `:position` (0 to 1), `:table-size` (a power of two from 256 to 4096; default 2048), `:out` (audio) |
| `sample-player` | `:buffer`, `:trigger` (events), `:rate` (default 1), `:root` (a note), `:start` (time), `:loop` (`:off`, `:forward`, or `:ping-pong`), `:loop-start`, `:loop-end` (times; `:loop-end` 0 is the buffer's end), `:interpolation`, `:out` (audio), `:done` (out, events) |
| `buffer-save` | `:buffer`, `:trigger` (events), `:file` (a path under the project root; required) |

`buffer-write` records at its head, which advances one frame per sample while it records. Each sample becomes the old sample times 1 − r + r × keep, plus the input times r, where r is `:record` ramped over 5 ms. `:record` 1 with `:keep` 0 replaces the contents. A `:keep` between 0 and 1 overdubs, and fades older layers by `:keep` on each pass. `:record` 0 holds both the contents and the head, which freezes the buffer for its readers. In `:loop` mode the head wraps to the start; in `:once` mode it stops at the end. Each event on `:reset` moves the head to the start. While a plan fades out, its writers stop writing.

`buffer-read` reads at `:position`, wrapped to the buffer's length, with one output channel per buffer channel. When `:position` is bound to a control pipe, the pipe's value is the position of the read head at the end of each block. The reader moves toward it one sample at a time, along the shorter way around the buffer. As a result, a reader at a writer's `:position` minus a delay plays the input that much later:

```lisp
(let ((ring (buffer :seconds 4s))
      (head (pipe :control)) (behind (pipe :control)) (echo (pipe :audio)))
  (buffer-write :buffer ring :in input :keep 0.5 :position head)
  (subtract :in head :b 1.5 :out behind)              ; seconds
  (buffer-read :buffer ring :position behind :out echo))
```

A reader whose position jumps by more than a block crossfades from its old position over 10 ms.

A reader that moves through its buffer faster than one frame per sample is band-limited. Examples are `sample-player` at a `:rate` above 1 and a grain pitched up. With `:cubic` or `:linear` interpolation, such a reader reads through a windowed-sinc filter with a cutoff at 0.88 of the Nyquist frequency divided by its speed. Anything that would fold back below the Nyquist frequency is therefore more than 60 dB down. The filter spans 8 zero crossings on each side, widened by the speed, up to 8 times.

A buffer that no `buffer-write` is bound to keeps levels for this purpose. The levels are filtered copies of the buffer at half, a quarter, and so on, down to 1/256 of its rate. The first reader that needs them creates them. From a speed of 2, a read uses the level at which its speed is between 1 and 2. A voice pitched up therefore costs at most about five times as much as one at its own pitch, and a voice pitched up by whole octaves costs no more than one at its own pitch. The filter holds up to a speed of 512. The levels take about as much memory again as the buffer itself, counted against the server's buffer memory. A buffer whose levels do not fit is read without them. A buffer that a writer is bound to has no levels. Its reads cost more as they speed up, and past a speed of 8 the filter stays at that width, so what lies between the two cutoffs folds. `:none` reads are not filtered. `grains` reads with `:cubic`.

`buffer-save` writes its buffer to `:file` at each note-on, trigger, or value on `:trigger`. It writes a 32-bit float WAV file with the buffer's channels, at the buffer's sample rate. That rate is the server's, or the file's own rate for a buffer declared `:resample #f`. A save replaces the file and creates the directories on its path. The node copies four blocks' worth of the buffer per block, so a long buffer takes several blocks to copy, and the server then writes the file. The console then shows `saved buffer <id> to <file>`, or the reason the file could not be written. A trigger that arrives while a save is being copied or written is dropped and counted in the drops counter. A path that is absolute or leaves the project root is not written. An offline render writes its saves in the same way as a live server.

```lisp
(let ((take (buffer :seconds 8s)) (every-bar (pipe :event)))
  (buffer-write :buffer take :in input)
  (metro :every 4beat :out every-bar)                  ; the ring, every bar
  (buffer-save :buffer take :trigger every-bar :file "takes/take.wav"))
```

`wavetable-osc` divides its buffer into tables of `:table-size` samples, taken from a mono buffer or from the average of the buffer's channels. It plays each table as one period of a wave at `:freq`. `:position` crossfades from the first table (0) to the last (1). When the plan is built, each table is resynthesized once per octave of bandwidth, from all its harmonics down to the fundamental. The oscillator plays the two versions that its frequency allows, crossfaded, so no harmonic reaches half the sample rate and the tone does not alias. Tables are read when the plan is built, so recording into the buffer later does not change them. Oscillators that use the same buffer and table size share their tables, which count once against the server's buffer memory.

`grains` plays short windowed grains read from its buffer. A grain starts `:density` times a second, and also at each event on `:trigger`. A density of 0 leaves grains to the triggers. Each grain sets its position, length, and transposition when it starts, and keeps them. It starts at `:position` plus a random offset of up to `:jitter`. It plays at `:pitch` plus a random transposition of up to `:pitch-jitter` in either direction, plays backward with probability `:reverse`, and is panned at random within `:spread` of the center. Grains come from a pool of `:voices`. A grain that starts when every voice is busy replaces the oldest grain, which fades out over 2 ms. Overlapping grains sum, so a density times a duration of about 2 keeps the level near the buffer's level. A `:position` bound to a control pipe follows it in the same way as `buffer-read`, so grains can read a writer's ring a delay behind its head. `:out` takes one channel, unpanned, or two, panned; with more than two channels, the others stay silent. Random values come from a generator seeded from the project seed and the node ID.

`sample-player` plays its buffer from `:start` at each trigger, value event, or note-on on `:trigger`, and ignores note-offs. `:rate` is its speed: 1 is the buffer's own speed, and a negative rate plays backward. With `:root`, a note-on plays at `:rate` times 2^((note − root)/12), so a note an octave above the root plays at twice the speed. Without a loop, playback stops past either end of the buffer and sends a trigger on `:done` at the first silent sample. `:forward` loops from `:loop-end` back to `:loop-start`. `:ping-pong` turns around at both points and plays neither end twice. A trigger during playback crossfades over 2 ms from the old position to the new one. A player that is not playing writes silence. The `sampler` instrument of `std/instruments` plays a buffer with one `sample-player` per voice.

A buffer's writers run before its readers in each block, unless a reader feeds its own writer. In that case the reader runs first, one block behind. Buffers keep their memory for as long as the piece plays. The server's `--buffer-memory` option limits the total, and a plan that would exceed it is refused.

## Spectra

Spectral primitives let a piece delay, freeze, and blur a sound bin by bin.

`fft` analyzes an audio signal into spectral frames, and `ifft` resynthesizes a signal from them. Frames travel through an event pipe that only spectral ports connect to. The pipe has one writer, and several nodes may read it.

```lisp
(let ((frames (pipe :event)) (out (pipe :audio)))
  (fft :in input :size 2048 :overlap 4 :out frames)
  (ifft :in frames :out out))
```

| Primitive | Parameters and ports |
|---|---|
| `fft` | `:in` (audio), `:size` (a power of two from 256 to 16384; default 2048), `:overlap` (2 or 4; default 4), `:out` (frames) |
| `ifft` | `:in` (frames), `:out` (audio) |
| `pv-delay` | `:in`, `:out` (frames), `:max-time` (up to 60 s; default 4 s), `:time` (default 500 ms), `:shape` (`:flat`, `:rising`, `:falling`, or `:random`), `:spread` (0 to 1; default 1), `:feedback` (−0.99 to 0.99), `:mix` (0 to 1; default 1), `:redraw` (events) |
| `pv-freeze` | `:in`, `:out` (frames), `:hold` (above 0.5 holds), `:fade` (default 50 ms) |
| `pv-blur` | `:in`, `:out` (frames), `:amount` (0 to 1; default 0.5) |

`fft` produces a frame every `size / overlap` samples. This interval is the hop. Each frame is the windowed spectrum of the last `size` samples, as `size / 2 + 1` bins from 0 Hz to half the sample rate, for every channel of the input. With an overlap of 4 the window is Hann; with an overlap of 2 it is a sine window. `ifft` windows the frames it reads again and overlap-adds them. As a result, `fft` followed directly by `ifft` returns its input `size` samples later: by default, 2048 samples, about 43 ms at 48 kHz. A spectral chain between them adds no latency of its own.

The spectral processors read frames and write new ones, so one frame pipe can feed several processors. Each processor treats every channel and every bin independently:

- `pv-delay` delays bin k of B by `time × ((1 − spread) + spread × s(k))`, rounded to whole hops. s(k) is 1 for `:flat`, k / (B − 1) for `:rising` (high bins later), and 1 − k / (B − 1) for `:falling`. For `:random`, s(k) is a random value from 0 to 1, drawn again at each event on `:redraw`. `:feedback` adds each bin's delayed output back into its history. `:mix` crossfades between the input and the delayed spectrum. `:max-time` sets the size of the history, which the piece keeps in memory.
- `pv-freeze` captures each bin's magnitude and frequency when `:hold` rises above 0.5. While `:hold` stays above 0.5, it plays that spectrum with its phases advancing at the captured frequencies, which sustains the sound without a loop. It crossfades into and out of the hold over `:fade`, and otherwise passes its input through.
- `pv-blur` smooths each bin's magnitude over frames by `:amount` and keeps the input's phases. An amount of 0 passes the input unchanged, and an amount near 1 turns its changes into a slow wash. A silent input stays silent.

## Serial devices

Serial primitives let a piece read numbers from a serial device and write numbers back to it. `serial-in` reads lines of numbers, and `serial-out` writes them.

| Primitive | Parameters and ports |
|---|---|
| `serial-in` | `:device` (text), `:baud` (one of 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600; default 115200), `:value` (out, control), `:out` (out, events); at least one output |
| `serial-out` | `:device`, `:baud`, `:in` (events; required), `:value` (control) |

`:device` is a path, such as `/dev/ttyACM0`. A path that ends in `*` selects the first device, in sorted order, whose path begins with the rest of the path, such as `/dev/ttyACM*` or `/dev/cu.usbmodem*`. The default, an empty path, selects the first USB serial device. Devices run at 8 data bits, no parity, 1 stop bit, and no flow control. All nodes on a device share one connection to it.

A line contains numbers separated by spaces, tabs, or commas, such as `512 0.25 1` or `512,0.25,1`. It ends with a line feed, with or without a carriage return before it. Number *i* of a line sets channel *i* of `:value`. Channels that the line lacks keep their values. Each line also sends a value event on `:out` that carries its first number. A line with more than 8 numbers, a field that is not a decimal number, or more than 256 bytes is dropped and counted. An empty line is ignored. `serial-out` writes a line at each event on `:in`. The line contains the channels of `:value` when `:value` is bound, and otherwise the event's number. Each number is written with the fewest digits that read back as the same value. A control value alone writes nothing.

A missing device is opened when it appears. A device that goes away is closed, and opened again when it returns. The nodes on it keep their values in the meantime. On Linux, only members of the `dialout` group (`uucp` on some distributions) can open a serial device.

```lisp
(let ((knob (pipe :control)) (cutoff (pipe :control)))
  (serial-in :device "/dev/ttyACM*" :value knob)
  (scale :in knob :in-low 0 :in-high 1023 :out-low 200 :out-high 4000 :out cutoff))  ; hertz
```

## Web data

Web primitives let a piece follow live data from HTTP APIs, event streams, and WebSockets, and send its own values to a URL.

| Primitive | Parameters and ports |
|---|---|
| `web-in` | `:url` (`http://` or `https://`; required), `:every` (seconds, at least 0.1; default 10 s), `:fields` (text list), `:headers` (text list), `:timeout` (seconds; default 5 s), `:value` (out, control), `:out` (out, events) |
| `web-stream` | `:url` (`http://` or `https://`; required), `:headers`, `:fields`, `:event` (text), `:value`, `:out` |
| `web-socket` | `:url` (`ws://` or `wss://`; required), `:headers`, `:fields`, `:hello` (text), `:value`, `:out` |
| `web-out` | `:url` (`http://` or `https://`; required), `:headers`, `:timeout`, `:method` (`:post`, `:put`, or `:get`), `:fields` (text list), `:in` (events; required), `:value` (control), `:dropped` (out, control) |

`web-in` requests `:url` when its plan becomes active, and then every `:every` seconds of wall-clock time, counted from the start of the previous request. A beat value for `:every` is an error. `web-in` skips a request that falls due while the previous one is still running. Nodes that request the same URL with the same headers and interval share each request.

`web-stream` keeps a `text/event-stream` response open and reads each message. When `:event` is given, it reads only the messages whose event type is `:event`. `web-socket` keeps a WebSocket open and reads each text message. When `:hello` is given, it sends `:hello` each time a connection opens. A stream or socket that closes or fails reconnects after 3 s, or after the stream's own retry time. The delay doubles while failures repeat, up to 60 s. A stream sends the last event ID it received.

Each response or message is a JSON document of at most 1 MiB. Field *i* of `:fields` is a JSON Pointer, such as `/main/temp` or `/data/0/value`, and sets channel *i* of `:value`. With no fields, the whole document is read as one number. A number is read as it is, `true` and `false` as 1 and 0, and a string that contains a number as that number. A field that is absent or contains anything else leaves its channel unchanged. Each document read also sends a value event on `:out` that carries field 0, unless field 0 is absent. At most 8 fields are read. When fields are given, they must match `:value`'s channels.

`web-out` sends one request at each event on `:in`. The request is a JSON object that pairs `:fields` with the channels of `:value` (`{"temp": 21.5, "level": 0.25}`). With no `:value`, the object pairs `value` with the event's number. With `:method :get`, the same pairs go in the query string. The engine does not limit how often a piece sends. Choose the rate in the piece, for example with `metro` or `threshold`. Up to 64 requests can wait to be sent. A request beyond that is dropped, counted, and shown on `:dropped`. A failed request is counted and not sent again.

Write a header as `"Name: value"`. Header values are part of the IR. `espresso-client --compile` prints the IR, and the client sends it to the server over the local socket. An API key in a header is therefore as readable as the IR and the project file that contains it.

```lisp
(let ((now (pipe :control :channels 2)))
  (web-in :url "https://api.open-meteo.com/v1/forecast?latitude=41.9&longitude=-87.6&current=temperature_2m,wind_speed_10m"
          :every 60s :fields ["/current/temperature_2m" "/current/wind_speed_10m"] :value now))
```

A request, stream, socket, or device that fails is reported in the console as `server: <what failed>`. Each node reports at most once a second, with the number of failures since its last report. The console line opens the node's source. An offline render opens no device and makes no request. Serial sources keep their initial values, web sources take only the web data that `--events` gives them ([Playing](guide/playing.md)), and sinks send nothing.

## Pages

Pages give a piece a front-end in the browser, with controls that play it and displays that show it.

A page is a project's front-end in HTML and JavaScript, which the server serves to a browser. A page communicates with the piece over OSC. The piece reads from a page with `osc-in` and writes to it with `osc-out`, as it does with any OSC controller. A project with `:page-port P` in `project.lisp` has pages. While one of its plans plays, the server serves the files in the `ui/` directory of the project root at `http://localhost:P/`, where `/` is `ui/index.html`. `:port :page` on `osc-in` and `osc-out` stands for P. In a project without a page port, `:port :page` is an error.

```lisp
(let ((cutoff (pipe :control)) (keys (pipe :event)) (notes (pipe :event))
      (level (pipe :control)))                          ; written by the instrument
  (osc-in :port :page :address "/cutoff" :value cutoff)
  (osc-in :port :page :out keys)
  (osc-notes :in keys :out notes)
  (osc-out :port :page :address "/level" :value level))
```

`:initial` gives an `osc-in`'s value pipe a value, in any unit, until the first message arrives: `(osc-in :port :page :address "/cutoff" :initial 800hz :value cutoff)`. When a page connects, its controls first take the values that pages last sent to their addresses, then send their values. A piece whose values start where the page's controls start therefore plays as written without its page, and follows the page once one is open. A page of the page controls that opens later, reloads, or opens in another window shows the values the piece already has and leaves them unchanged. A node that replaces another across a plan swap keeps the value its pipe contains.

Messages from a page reach the `osc-in` nodes on port P, in the same way as datagrams sent to UDP port P. Messages that `osc-out` sends to P go to every open page instead of UDP. A message is a JSON array of an address and its arguments: `["/cutoff", 0.4]`, `["/note", 60, 100]`. From a page, a number becomes a float, a string stays a string, and `true` and `false` become the integers 1 and 0. To a page, integers and floats become numbers, strings stay strings, `T` and `F` become booleans, and other types become `null`.

Load the helper in a page with `<script src="/espresso.js"></script>`. The helper provides four functions over one WebSocket:

```js
espresso.send("/cutoff", 0.4);
espresso.on("/level", (level) => { meter.value = level; });
espresso.onOpen(() => espresso.send("/espresso/sync"));
espresso.on("/espresso/synced", () => espresso.send("/cutoff", knob.value));
```

`espresso.send` drops a message while the socket is closed and counts it in `espresso.dropped`. The socket reconnects after 1 s, and the delay doubles up to 30 s while failures repeat. `espresso.onOpen` calls its function each time the socket opens, and immediately when the socket is already open. A page that sends `["/espresso/sync"]` receives the last message to each address, those that pages sent and those that `osc-out` sent, then `["/espresso/synced"]`. A page that sends its controls' values on `/espresso/synced` and not on open therefore starts where the piece is, and a first page sets the piece where the page is. The page controls do this. `espresso.onClose(fn)` calls its function each time an open socket closes, for example when the server stops.

| Request | Answer |
|---|---|
| `GET /`, `GET /<path>` | A file under `ui/`. A path outside `ui/`, or a symbolic link that leads out of it, returns 404 |
| `GET /espresso.js` | The helper |
| `GET /espresso-ui.js` | The page controls (Page controls) |
| `POST /osc` | A JSON array of messages, delivered in order; returns 204. A batch that contains a message that breaks a rule is refused whole with 400 |
| `GET /osc` | The messages sent to pages, as server-sent events: `data: ["/level", 0.25]` |
| `GET /clips/<bank>` | The titles of the clips in bank `<bank>`, as a JSON object keyed by slot, from 1: `{"1": "walking bass", "2": ""}` |
| `POST /clips/<bank>/<slot>?name=<title>` | Saves the body, a MIDI file of up to 1 MiB, as slot `<slot>` (from 1) of the bank, in `clips/<bank>/<slot> <title>.mid`. The new file replaces the slot's previous file and is loaded into the bank, and the server sends `/espresso/clips` with the bank's name to the open pages; returns 204. A body that is not a MIDI file that `clip-player` can read is refused with 400 |
| `GET /osc` with `Upgrade: websocket` | A WebSocket. A text frame contains a JSON array of messages, and a binary frame contains one encoded OSC message. With `?format=binary`, the server sends binary frames |

When a page's stream or WebSocket opens, the page first receives the last message that pages sent to each address, then the last message that the playing piece's `osc-out` nodes sent to each of their addresses on the page port. The page therefore shows the values sent before it connected. A message from a page also goes to every other open page. The server keeps the messages from pages while the page port stays the same, including across a stop, and drops them when another page port opens. The `/clips` requests answer only for a bank that a `clip-player` of the playing piece plays, and return 404 for any other bank. The server keeps values for the addresses of the pieces playing, including the piece swapping in. When a piece stops, the server drops the `osc-out` values at addresses that the next piece does not use. It keeps the values at addresses that the next piece uses, and sends them until the next piece sends its own.

The server answers only requests addressed to `127.0.0.1:P` or `localhost:P`. It accepts posts, clips, and WebSockets only from its own pages. It keeps up to 16 connections, and closes an HTTP connection when no bytes reach or leave it for 10 s. It refuses messages over 1024 bytes, bodies over 64 KiB (1 MiB for a clip), and WebSocket messages over 64 KiB. It still reads a refused body to its end, up to 16 MiB and as long as its bytes keep arriving at most 2 s apart, so that the sender reads the refusal. A page that reads too slowly loses its own messages, and no other page loses any.

`espresso-server --page-lan` also serves pages to other machines on the network, such as a phone. The server then prints a pairing link for each of the machine's addresses, such as `http://192.168.1.20:8000/?pair=<token>`. A browser on another machine opens the link once, and from then on the server answers that browser. The token changes each time the server starts. The page port uses plain HTTP without encryption, so `--page-lan` exposes its traffic to every machine on the local network.

`osc-notes` turns OSC messages into note events, so that a keyboard on a page, or any OSC controller, can play an instrument through `voice-split`:

| Primitive | Parameters and ports |
|---|---|
| `osc-notes` | `:in` (events: OSC), `:address` (text; default `/note`), `:out` (events) |

A message `[address, note, velocity]` becomes a note-on, or a note-off when the velocity is 0. An optional fourth argument gives the channel, from 1 to 16. Notes and velocities are rounded and kept within 0 to 127, and channels within 1 to 16. A message to the address with a missing or non-numeric argument is dropped and counted. Messages to other addresses are ignored.

### Controls in the language

Declare a page's controls in the piece itself, and the server serves a page drawn from them.

A piece declares its page's controls in the language. Each control function adds the `osc-in` node that its page sends to, and returns that node's pipe, so a control is written where its value is used. Each display function adds the `osc-out` node that sends a pipe to the page. Groups lay out the controls and displays. The compiler writes the layout into the IR's page object, with every address filled in. For a project without `ui/index.html`, the server serves the page drawn from that layout at `/` and `/index.html`. The drawn page shows the controls on the page grid, as Page controls and Page layout describe them. When an Update, or a run after a stop, changes the layout, every open page loads the new one. Controls whose addresses stay the same keep the values the player set. A project's own `ui/index.html` replaces the drawn page, and the server never tells it to reload. An empty `ui/index.html` counts as none.

```lisp
(defpiece main ()
  (let ((pitch  (knob "Pitch" :min 55hz :max 440hz :initial 110hz :size :big))
        (rate   (knob "Rate" :min 0.01hz :max 2hz :initial 0.1hz))
        (volume (knob "Volume" :max 0db :initial -15db))
        (level  (pipe :control)))
    ...
    (page
      (panel "WAVETABLE"
        (section "Oscillators" pitch)
        (section "Sweep" rate)
        (section "Output" volume (meter "Level" level :max 0.25 :orientation :vertical))))))
```

| Function | Returns | Element |
|---|---|---|
| `knob`, `slider` | A control pipe | `es-knob`, `es-slider` |
| `toggle` | A control pipe, 1 when on and 0 when off | `es-toggle` |
| `button` | A control pipe, 1 while held | `es-button` |
| `select` | A control pipe: the index of the chosen entry of `:options`. `:options` is required | `es-select` |
| `xy` | A control pipe of two channels, x and y | `es-xy` |
| `keys` | An event pipe of notes, as `osc-notes` produces them | `es-keys` |
| `clips` | An event pipe of notes from the `clip-player` that it creates for its bank. The player plays the slot the page chooses | `es-clips` |
| `footswitch` | A control pipe, 1 while engaged (the default) and 0 while bypassed | `es-footswitch` |
| `drawbar` | A control pipe, 0 to 8 | `es-drawbar` |
| `meter`, `lamp`, `readout` | The display | `es-meter`, `es-lamp`, `es-value` |
| `page`, `panel`, `section` | The group | The page, `es-panel`, `es-section` |
| `synth-panel`, `pedalboard`, `pedal` | The group | `es-synth`, `es-pedalboard`, `es-pedal` |
| `screen` | An area of its `:span` with no address. The project's `ui/script.js` finds it by its label and draws in it | `es-screen` |
| `tab` | A tab of the page. Its label comes first, and it contains panels, synth panels, and pedalboards | `es-tab` |

Each function takes its label first, as a string, when it has one. A display then takes the pipe it shows, and a group takes the elements it contains. Keyword arguments follow. They are the element's attributes from Page controls and Page layout, written as keywords (`:scale :exp`, `:orientation :vertical`, `:size :big`, `:unit :percent` for `%`). A `meter`'s `:hold` is a time, `1s` by default, instead of the attribute's milliseconds. `:initial` sets an element's starting value. `:span` and `:at` are vectors of two numbers (`:span [4 4]`).

- **Ranges.** `:min`, `:max`, and `:initial` take numbers in any unit and store them in the canonical unit. The ones written with units must all have the same dimension. A frequency shows in hertz on an exponential scale, a time in seconds, a level in decibels on a decibel scale, and an interval in semitones, unless `:unit` and `:scale` say otherwise. By default, `:min` is 0 and `:max` is 1.
- **Starting values.** A control without `:initial` starts at `:min`. Its pipe keeps that value until the page sends one, so the piece plays as written without the page. A pad's `:initial` is one number for both axes.
- **Addresses.** A control or display takes its address from its label, lowercased, with other characters replaced by hyphens, under the labels of the sections that contain it. For example, `"Rate"` in section `"Sweep"` is `/sweep/rate`. A second section or element with the same name gets `-2`, and a third gets `-3`. Use `:address` to set an address by hand, for an external OSC controller. No derived address repeats it. An element without a label uses its function's name.
- **Groups.** A page contains panels, a panel contains sections, and a section contains controls and displays. A group given an element it cannot contain wraps the element in the kind of group it does contain: `(page pitch rate)` is a page of one panel of one section. A vector of elements, such as one that `map` returns, is placed as its items. Each element is placed once.
- **Loops.** `clips` creates a row of a clip bank's slots on the page, and the `clip-player` that plays the bank. It returns the player's notes, for an instrument to play: `(play bass (clips "Bass") out)`. Its bank is its `:bank`, or else its label converted as an address is (`"Bass"` is `bass`); the label must then contain a letter or digit. `:slots`, `:grid`, and `:initial` are passed to its `clip-player`. `:slots` is 8 by default, a whole number from 1 to 64. `:grid` is `16beat` by default, in beats. `:initial` is the slot the player starts on, a whole number from 0 up to `:slots` − 1, or −1 for none (the default). The `clip-player` sends the slot it plays and the slot it changes to under the row's address, at `/playing` and `/queued`. Those addresses belong to the row: when an address written by hand already uses one of them, the row takes another address, as a derived address does. A section of `clips` rows stacks them one per line, which makes a loop matrix.
- **Kits.** `synth-panel` contains sections under a model's name, with `:maker`. `pedalboard` contains pedals. `pedal` contains controls and a `footswitch`. When a `pedal` contains a `lamp`, the lamp is its LED. Given an instance, `pedal` and `synth-panel` draw the instance's `:control` slots (Classes and generic functions) in a section with no title: `(pedal (make fuzz))`, `(synth-panel (make subtractive))`. They take the name of the instance's class unless they have a label. A slot value outside its control's range widens the range to include it. A `section` given an instance draws the slots in itself, as for a modulator: `(section "LFO" wobble)`. A pedal's label, like a section's, prefixes its controls' addresses: `/fuzz/drive`. A `synth-panel`'s label prefixes the slots it draws from an instance in the same way: `(synth-panel "synth lead" lead)` gives `/synth-lead/level`. All pedals given to a page share one pedalboard.
- **Tabs.** A page given `tab`s shows one tab at a time, chosen from a strip along its top: `(page (tab "Bass" bass-panel bass-chain) (tab "Master" master))`. A tab is only a view. Controls and their addresses do not change with it. A page with tabs contains only tabs, and every group is in a tab. Each tab has a label different from every other tab's label. Each tab shows which tabs its audio comes from and goes to. The compiler records the pipes that each drawn instrument plays into, and the pipes that each drawn effect reads and writes. A tab that reads a pipe another tab writes comes from that tab. A tab that writes a pipe an `audio-out` reads goes to `output`.
- **Look.** `page` takes `:theme`, which is `:carbon` (dark, the default) or `:paper` (light). It also takes `:accent`, a color written as `"#4fd1c5"` or as a CSS color name such as `"teal"`: `(page synth :theme :paper :accent "teal")`.
- **The page.** A piece calls `page` once. Without a `page` call, a piece that creates controls has a page that contains them, and the groups they are in, in the order they were created. Controls that the page places nowhere join its last panel as a final section. Groups that the page places nowhere, such as a `chain`'s pedalboard, are added at its end. Controls are also added at the end when the page's last group is a pedalboard.
- **Order.** `pedal`, `synth-panel`, and `section` given an instance draw its controls before its nodes are built. That is, they draw them before `play` or `process` builds the instance, before `chain` processes it, and before a modulator's signal is first used. Drawing an instance later, or twice, is an error, because its nodes would not read the controls. A slot given a beat value keeps it and has no control, because a control's range in seconds cannot follow the tempo.
- **Sizes.** The compiler lays the page out on its grid. Each control in a section takes a place, `:at`, and a size, `:span`, in units, packed in the order written, as Page layout describes. A control that the compiler places stands a unit clear of the controls above and below it, so a value never reads as the label under it; clip rows stack edge to edge. Each section and pedal takes the size its contents need. `:at`, `:span`, and a group's `:size` are each two whole numbers from 1 to 4096. `:size [w h]` on a `section`, `pedal`, `panel`, `synth-panel`, or `pedalboard` sets its size by hand. A size smaller than its contents need is an error, and the error gives the size they need. A pedal places its controls itself, so they take no `:at`. It arranges them in centered rows one unit apart, two side by side (three when it contains more than four). A control of a different height starts a new row. The pedal takes the width that gives it the shape closest to a pedal's enclosure, and its name, LED, and footswitch follow the controls. Its connections are all at one height, so pedals of every size on a board connect level.
- **Reserved.** Every address that begins with `/espresso/` belongs to the server: `/espresso/reload`, `/espresso/clips`, `/espresso/sync`, and `/espresso/synced`. The server sends the first to tell open pages to reload the page, and the second to tell them that a page saved a clip to the bank it names. A page sends the third to ask for the values it shows, and the server ends its answer with the fourth. No derived address begins with `/espresso/`: a group labelled Espresso derives `/espresso-2/`. An `osc-in` or `osc-out` on the page port at an address that begins with `/espresso/` is an error.

To restyle and extend a drawn page, use these, in order of how far they go:

1. `:theme` and `:accent` on `page`.
2. `ui/style.css`, which the drawn page loads after its own style. The `--es-*` properties and `::part()` rules of Page controls restyle every control on the page.
3. `ui/script.js`, which the drawn page loads after its own script, for anything the language does not draw. Each group and control on a drawn page carries its `label`, so a script can find a place by label. For example, `document.querySelector('es-section[label="Sweep"]').prepend(screen)` places a screen that the script creates, with a `span` in units, above the section's controls. Setting a control's `unit` attribute to a unit that the script adds to `espressoUI.units` shows the control's value in that unit.
4. `espresso-client --page FILE > ui/index.html`, or Play → Save Page as ui/index.html in the GUI editor, writes the drawn page into the project, without the drawn page's reload. `ui/index.html` is then the project's own page. The server serves it in place of the drawn page. Edit it by hand. Changes to the piece's layout leave it unchanged. A compile that fails writes nothing, and the empty file that a shell redirect then leaves counts as no page.

## Page controls

The page controls give a hand-written page the same knobs, sliders, keys, and meters as a drawn page.

`/espresso-ui.js` is a library of page controls: custom elements bound to the piece's OSC addresses. Load it after the helper, and place controls as HTML elements:

```html
<script src="/espresso.js"></script>
<script src="/espresso-ui.js"></script>
<es-knob address="/cutoff" label="Cutoff" min="20" max="20000" scale="exp" value="800" unit="hz"></es-knob>
<es-meter address="/level" label="Level" max="0.25"></es-meter>
<es-keys low="48" high="71"></es-keys>
```

A control sends to its `address`, which appears as its tooltip unless the control has a `title`. Value controls (`es-knob`, `es-slider`, `es-toggle`, `es-select`, `es-xy`) send `[address, value]` when the user changes them. They show the numbers that the piece and the other open pages send to the same address without sending them back. Each time the socket opens, they take the values that the piece's controls were last given (`/espresso/sync`), then send their values. A page that opens, reloads, or moves to another window therefore keeps the piece's values, and the first page sets the piece where the page is. `es-button` and `es-keys` send only while they are played. Displays (`es-meter`, `es-lamp`, `es-value`) show what the piece sends and send nothing.

Every control fires an `input` event when its value changes, with `event.detail.value` and `event.detail.fromPage`. `fromPage` is true for a change the user made. `es-keys` gives `event.detail.note` and `event.detail.velocity` instead of a value. A control's `value` property reads its value, which is `[x, y]` for `es-xy`. On value controls and displays, setting `value` shows a value without sending it. `reset()` returns a value control to its `value` attribute and sends that value, as a double click does.

| Element | Sends | Played by |
|---|---|---|
| `es-knob` | Its value | A vertical drag, 150 pixels for the whole travel, or 1500 with Shift. The arrow keys (1% per press, or one step), Page Up and Page Down (10%), Home, and End. A double click returns it to its `value` |
| `es-slider` | Its value | A press or a drag, which moves it under the pointer. Keys and double click work as for `es-knob`. `orientation="vertical"` makes it vertical |
| `es-toggle` | 1 when on, 0 when off | A click, Space, or Enter. `value="1"` starts it on. `orientation="vertical"` makes it vertical, with on at the top |
| `es-select` | The index of the chosen `<option>` | A list built from its `<option>` children. `value`, or an option's `selected` attribute, sets the first choice |
| `es-button` | 1 when pressed, 0 when released | A pointer, Space, or Enter held down. Its text is its content, or its `label` |
| `es-keys` | `[address, note, velocity]` on a press and `[address, note, 0]` on the release | Each pointer holds one key and can slide from key to key. A note held by two pointers sounds once, from the first press to the last release. While the element has focus, the computer keyboard plays it by key position: A to ; play from the lowest C, and Z and X move that range an octave down and up |
| `es-clips` | Its slot, from 0, or −1 to stop | A row of cells, one per slot, and a stop button (see below) |
| `es-xy` | `[address, x, y]` | A press or a drag on a square, which moves the point under the pointer, with y increasing upward. The arrow keys. A double click returns it to `value="x,y"` |
| `es-meter` | Nothing | Shows the value it receives as a bar, with a line at the highest value of the last `hold` milliseconds (1000; 0 follows the value). `orientation="vertical"` makes it vertical |
| `es-lamp` | Nothing | A light, off at the bottom of its range and full at the top |
| `es-value` | Nothing | Shows the value it receives as text, in its `unit` or as one of its `options`. It is empty until a value arrives |
| `es-footswitch` | 1 while it engages its effect, 0 while it bypasses it | A pedal's stomp switch: a click, Space, or Enter. It starts at 1 unless `value="0"`. It draws no state of its own. On a pedal without a lamp, the pedal's LED shows it |
| `es-drawbar` | Its value, 0 to 8 by default in steps of 1 | An organ drawbar, pulled down to raise its value. A press or a drag moves it under the pointer. Keys and double click work as for `es-knob` |

`es-clips` draws a row for its `bank`, with `slots` cells: its `label`, one cell per slot, and a stop button. A press on a cell that contains a clip starts the clip on the piece's next grid line. A press on the playing cell or the stop button stops it on that line. A press on a cell waiting to start cancels the start. A press on an empty cell, a cell's Load button, or L on a cell opens a MIDI file, which the page saves as the slot's clip (`POST /clips/<bank>/<slot>`). The row shows the slot that the piece reports at `<address>/playing`, which pulses. It also shows the slot at `<address>/queued`, which flashes and reads Next until the grid line. A playing cell whose stop is queued flashes and reads Stops. A press made while the page is not connected is not sent, and the row says so. A cell's tooltip is its clip's title, or, on an empty cell, how to load a clip. A cell that is loading a file dims and ignores presses until the server answers. The arrow keys move between cells, and Up and Down move between the rows of a section.

`es-keys` sends to `/note` by default, which is the address `osc-notes` reads. It sends a `velocity` of 100, over the keys `low` to `high` (48 to 71, C3 to B4). It has no `label` text of its own.

These attributes map a value to a control's travel:

| Attribute | Meaning |
|---|---|
| `min`, `max` | The ends of the range; 0 and 1 by default |
| `scale` | `linear` (the default); `exp`, equal ratios over the travel, for frequencies and times, with `min` and `max` above 0; `db`, equal decibels over the travel, for amplitudes, from -60 dB when `min` is 0; or a scale the page adds |
| `step` | Rounds the value to a multiple of `step` from `min`. The arrow keys move a linear stepped range by one step |
| `steps` | Makes a selector with that many positions, 0 to `steps` − 1 |
| `value` | The starting value, and the value that a reset returns to |
| `unit` | How the value reads: `hz` (Hz, kHz), `s` (ms below 1 s), `db` (an amplitude in decibels), `st` (semitones), `%` (0 to 1 as a percent), or a unit the page adds. Without a unit, the value reads as a number with 3 significant digits |
| `options` | Names for the positions of a selector or a stepped range, separated by commas. The first name is for the lowest value |
| `label` | The text shown with the control, and its name for assistive technology. Without a label, the address is used |

`es-knob` also takes `sweep` and `angles`. `sweep` is its travel on each side of the top, in degrees (135). `angles` is a list of degrees that makes the knob a selector, which stops at each angle and sends the stop's index. `mod="low,high"` draws an arc around the track over the span that a modulation reaches: from `low` to `high`, as offsets in the knob's travel from its position. The layout writes `mod` for a knob that `modulate` or `modulated` moves ([std/modulators](library.md#stdmodulators)). `--es-mod` sets the arc's color, which is the text color by default. Every control the user plays can be reached from the keyboard, and every control has the same role and value as its HTML counterpart.

Add your own scales and units by name. A scale maps a position from 0 to 1 to a value, and back. A unit writes a value as text:

```js
espressoUI.scales.square = {
  value: (p, min, max) => min + p * p * (max - min),
  position: (v, min, max) => Math.sqrt((v - min) / (max - min)),
};
espressoUI.units.cents = (v) => Math.round(v * 100) + " cents";
```

Controls take their first value after the document is parsed, so a page's script can add scales and units before or after the controls that use them.

The look comes from CSS custom properties. Set them on any element to restyle the controls inside it:

| Property | Default | Meaning |
|---|---|---|
| `--es-accent` | `#e8a33d` | A knob's arc, a slider's and a meter's fill, a toggle that is on, a pressed button or key, a pad's point, a lamp's light |
| `--es-surface` | `#262626` | A knob's body, a lamp that is off, the faces of buttons, lists, and pads |
| `--es-line` | `#4a4a4a` | Tracks and outlines |
| `--es-text` | `#ece9e2` | Text, pointers, thumbs, and a meter's peak line |
| `--es-muted` | `#8f8b83` | Labels, and a toggle's thumb while off |
| `--es-focus` | `#6fa8dc` | The focus ring |
| `--es-font` | `12px/1.2 system-ui, sans-serif` | The font |
| `--es-knob-size` | `56px` | A knob's width and height |
| `--es-slider-length`, `--es-slider-thickness` | `160px`, `8px` | A slider's track |
| `--es-meter-length`, `--es-meter-thickness` | `160px`, `8px` | A meter's bar |
| `--es-toggle-length`, `--es-toggle-thickness`, `--es-toggle-inset` | `36px`, `18px`, `2px` | A toggle's track, and the gap around its thumb |
| `--es-lamp-size` | `14px` | A lamp's diameter |
| `--es-keys-height` | `120px` | A keyboard's height |
| `--es-key-white`, `--es-key-black` | `#ece9e2`, `#161616` | A keyboard's keys |
| `--es-xy-size` | `160px` | A pad's width and height |

Style the parts of a control with `::part()`, for example `es-knob::part(pointer) { stroke-width: 6px; }`:

| Element | Parts |
|---|---|
| `es-knob` | `label`, `knob`, `focus`, `track`, `fill`, `mod`, `body`, `pointer`, `value` |
| `es-slider` | `label`, `track`, `fill`, `thumb`, `value` |
| `es-toggle` | `label`, `track`, `thumb`; `track` and `thumb` are also `on` while the toggle is on |
| `es-select` | `label`, `select` |
| `es-button` | `button`; also `down` while pressed |
| `es-keys` | `keys`, and `key` with `white` or `black`; also `down` while held |
| `es-clips` | `label`, `cells`, `cell`, `status` |
| `es-xy` | `label`, `pad`, `line`, `point`, `value` |
| `es-meter` | `label`, `track`, `fill`, `peak` |
| `es-lamp` | `label`, `light` |
| `es-value` | `label`, `value` |

Three kits draw the panels of instruments and effects around controls and sections:

| Element | Draws |
|---|---|
| `es-synth` | A synthesizer's panel between wooden cheeks. Its `label`, the model's name, and its `maker` stand at either end of a header above a rule, and its sections stand side by side. A section that contains an `es-keys` is the keybed, placed under the other sections and as wide as the panel |
| `es-pedal` | A pedal of its `size` in units. Its controls stand in centered rows by their `at` rows, each of its `span`. Below them are its `label` as its name, an LED, and its `es-footswitch`. Its jacks are two units from the top. The LED is its `es-lamp` when it contains one, and otherwise lights while the footswitch engages the pedal. Without a `size`, the pedal is 10 × 18 units with its knobs two to a row, and 14 units wide for more than four knobs |
| `es-pedalboard` | Pedals in a row, in the order of their chain, each in its own paint |

`es-status` shows the connection's state as text: Connecting…, then Connected, and Disconnected · reconnecting… while the socket is closed after having been open.

| Property | Default | Meaning |
|---|---|---|
| `--es-cheek`, `--es-face` | Walnut, dark gray | A synth panel's cheeks and face |
| `--es-paint`, `--es-ink` | Set by the pedalboard; `#3f8fb8` and `#0d2a38` outside a pedalboard | A pedal's enclosure and its text |
| `--es-footswitch-size` | `64px` | A footswitch's diameter |
| `--es-drawbar-length` | `160px`; 82 px in a section | A drawbar's track |
| `--es-drawbar-tip`, `--es-drawbar-rod` | `#f2efe6`, `#8a8780` | A drawbar's tip, and the part of its rod pulled out |

`espressoUI.valueAt(p, range)`, `espressoUI.positionOf(v, range)`, `espressoUI.fit(v, range)`, and `espressoUI.format(v, unit)` give a page the same mapping that the controls use, for a range `{ min, max, scale, step }`.

### Page layout

The layout elements place controls on a grid, in panels and sections, and let the user pan, zoom, and switch tabs.

A page lays out its controls on a grid. The grid unit is `--es-u`, 24 pixels by default. `es-panel` places sections side by side, and `es-section` is a grid of units in which each control fills its footprint:

```html
<es-panel>
  <header>WAVETABLE</header>
  <es-section label="Oscillators">
    <es-knob size="big" address="/pitch" label="Pitch" min="55" max="440" scale="exp" value="110" unit="hz"></es-knob>
  </es-section>
  <es-section label="Sweep">
    <es-knob address="/sweep/rate" label="Rate"></es-knob>
    <es-knob address="/sweep/depth" label="Depth"></es-knob>
  </es-section>
</es-panel>
```

| Footprint | Units (w × h) |
|---|---|
| `es-knob` | 3 × 4, a 56 px dial |
| `es-knob size="big"` | 4 × 5, an 80 px dial |
| `es-toggle`, `es-button` | 3 × 3 |
| `es-lamp`, `es-value` | 3 × 2 |
| `es-select` | 4 × 2 |
| `es-slider`, `es-meter` | 6 × 2; 2 × 6 with `orientation="vertical"` |
| `es-xy` | 8 × 8 |
| `es-keys` | One unit per white key × 5 |
| `es-footswitch` | 3 × 3 |
| `es-drawbar` | 2 × 6 |
| `es-screen` | 3 × 2 on a drawn page |
| `es-clips` | (6 + 4 × slots) × 2 on a drawn page |

A control is centered in its footprint. Any other child fills one unit unless its `span` says otherwise.

| Attribute | On | Meaning |
|---|---|---|
| `label` | `es-section`, `es-panel` | A section's title, one unit high, above its grid. The section is at least as wide as the title, in whole units. Also the group's name for assistive technology |
| `columns` | `es-section` | Rows of that many units, filled in turn. In the language, `:columns` takes 1 to 64. Without it, children flow in one row. On a drawn page, the compiler stacks a child that fits under the previous child, a unit below it, within the section's height |
| `span` | A child of `es-section` | Its width and height in units, as `span="9 3"` |
| `at` | A child of `es-section` | Its column and row, from 1, as `at="4 1"` |
| `flow` | `es-panel` | `row` (the default) places sections side by side; `column` stacks them |
| `size` | `es-section`, `es-pedal`, `es-panel`, `es-synth`, `es-pedalboard` | Its size in units, as `size="9 4"`: a section's columns, a pedal's width and height, and the minimum width and height of the others |

An `es-panel` has one unit of padding and keeps its sections one unit apart. A child other than a section, such as a header, spans the width of the sections. Neither element has a shadow root, so a page styles both elements, and their children, with its own rules. A section's title uses `--es-heading` for its color and `--es-heading-font` for its font.

A drawn page sits inside an `es-canvas`, which fills the window and pans and zooms the page inside it. The user reaches the parts of a page larger than the window by moving the page:

- The wheel or a trackpad pans.
- Ctrl or ⌘ with the wheel, or a pinch, zooms about the pointer, from 25% to 400%.
- A drag on the background (not on a control) pans. A press on the background also takes the focus from the control that had it, unless another pointer is down.
- A drag with the middle button, or with Space held while no control has focus, pans from anywhere, including over a control, which then ignores the press.
- While no control has focus, the arrow keys pan (further with Shift), − and = zoom, Shift 1 fits the page to the window, and Shift 0 returns to 100%.

An element that a page adds itself and that stops its `pointerdown` event from propagating is not panned. A bar in the window's corner contains Zoom out, the zoom level (a double click returns to 100%), Zoom in, and Fit. The browser keeps the view of each page that the user panned or zoomed across reloads. It keys the view by the project's `:name` and the canvas's `name`; a project's own page without a `:name` is keyed by its title. Pages of different projects served on the same port therefore keep separate views. A page places itself in the window's area clear of its edges and of the band along its bottom where the status line and the zoom bar float. A page that fits that area opens at 100%, centered; a larger page opens fitted to it, down to 25%, and Fit fits it there too. Until the user pans or zooms, and again after Fit, the page is placed again whenever the window changes size and when it reloads. To use the canvas on a project's own page, wrap the page's content in `<es-canvas>`.

A page with tabs is an `es-tabs` element that contains `es-tab` elements, each with its `label` and its own `es-canvas`. `es-tabs` shows one tab at a time and draws a strip of tabs along the window's top. Each tab's button shows the tab's name and, after an arrow, the `to` that the tab goes to. For the open tab, the end of the strip reads Receives from followed by its `from`, and Sends to followed by its `to`. A click on a button, or the arrow keys, Home, and End on the strip, open a tab. The browser keeps each page's open tab across reloads, by its label, for that project and set of tab labels. A tab strip too long for the window scrolls with a wheel or a trackpad. Each tab's canvas keeps its own view.

The examples `mini-clone` and `rack` have their own pages, `ui/index.html`, built from these controls. Each draws its panel in SVG and places the controls over the drawing. The other examples' pages are drawn from their layouts.

## Mappers

A mapper transforms a pipe with an expression, for example to map a knob's travel onto a frequency range:

```lisp
(mapper knob (fn (x) (scale-exp x 0 1 300hz 8khz)))
```

The result can be used anywhere a pipe is read. The compiler turns each operation into a generator node. The function may use the operations `+ - * / neg abs exp log sin cos tanh floor round pow min max quantize clamp scale scale-exp`. The output is an audio pipe when an input is audio, and otherwise a control pipe. Outside a mapper, these operations take numbers only.

Constants follow the dimension rules of each operation, both inside and outside a mapper. `min`, `max`, `clamp`, `quantize`, `scale`, and `scale-exp` take arguments of one dimension. `neg` and `abs` do not take levels. `exp`, `log`, `sin`, `cos`, `tanh`, and both operands of `pow` take plain numbers. Inside a mapper, `+` and `-` also refuse levels, because adding decibels to a pipe's value is ambiguous; `(* x -6db)` scales by a level instead. A mapper takes no beat values. Division by a constant zero is an error.

`scale` onto a range of levels interpolates in decibels and converts the result with a `db-to-amp` node: `(scale x 0 1 -40db 0db)` gives -20 dB for an `x` of 0.5. A level of 0 has no decibel value, so give such a range a floor, such as `-60db`. `scale-exp` onto levels interpolates the amplitudes geometrically, which gives the same curve.

## Classes and generic functions

Classes and generic functions let a piece define its own instruments, effects, and voices from primitives.

```lisp
(defclass voice ()
  ((freq  :initarg :freq  :initform 220hz :accessor freq)
   (level :initarg :level :initform -6db)))

(defclass bass (voice)
  ((freq :initform 55hz)))

(defgeneric build (voice out))

(defmethod build ((v voice) out)
  (sine-osc :freq (freq v) :out out))

(defmethod build :before ((v bass) out)
  (set! (freq v) (* (freq v) 2)))
```

| Form | Meaning |
|---|---|
| `(defclass name (superclasses...) [((slot options...)...)])` | Defines a class. A slot is a name, or a name with options: `:initarg`, `:initform`, `:accessor`, and `:control` |
| `(make class :initarg value...)` | Creates an instance |
| `(slot-value object 'slot)` | Reads a slot |
| `(defgeneric name (params...))` | Declares a generic function that dispatches on its required parameters |
| `(defmethod name [qualifier] (params...) body...)` | Adds a method. A parameter is `name` or `(name class)` |
| `(call-next-method [args...])` | In a method, calls the next method, with this method's arguments when none are given |
| `(next-method-p)` | In a method, true when there is a next method |

Slot options are `:initarg :keyword`, `:initform expression`, `:accessor name`, and `:control call`. An accessor is a generic function of one argument that reads the slot. `make` sets each slot from its initarg. Without an initarg, it evaluates the slot's initform, and without an initform, it sets the slot to `nil`. Initforms are evaluated at each `make`. A class inherits the slots of its superclasses. The initform of the most specific class that has one applies, and the initargs of every class set the slot.

`:control call` specifies the page control that a pedal or synth panel draws for the slot (Pages). The call is to `knob`, `slider`, `toggle`, or another control, such as `(knob :min 500hz :max 8khz)`. It is evaluated in the scope of its `defclass` when the pedal is drawn. The control's label is the slot's name, with hyphens replaced by spaces and the first letter capitalized (`max-time` becomes `"Max time"`), unless the call gives a label. The control's `:initial` is the slot's value, unless the call gives one. The slot then contains the control's pipe. A slot that contains a pipe is not drawn. As for initforms, the most specific class that has a `:control` determines it.

Classes and generic functions are global. A class must be defined before its subclasses and before the methods that name it. Redefining a class affects the instances created after the redefinition.

The class precedence list orders each class before its superclasses, using C3 linearization. A hierarchy with no consistent order is an error.

A method applies when each of its specialized arguments is an instance of its class or of a subclass. An unspecialized parameter, or one specialized on `t`, accepts any value. Applicable methods are ordered by the class precedence of their first argument, then of the second, and so on. A call first runs the `:around` methods, most specific first, each through `call-next-method`. It then runs the `:before` methods, most specific first, then the primary methods, most specific first, each through `call-next-method`, and finally the `:after` methods, least specific first. The call returns the value of the outermost `:around` method, or, when there is none, of the most specific primary method. A call with no applicable primary method is an error. `defmethod` without a prior `defgeneric` creates the generic function. A method with the same qualifier and specializers as an existing method replaces it.

A call to a generic function adds one step to the instance path, named after the generic function, no matter which methods run.

## Node IDs

A node's ID lets the next plan find the same node after an edit. A node of the new plan adopts the state of the old plan's node with the same ID when the two have the same shape: the same type, the same parameters bound to pipes of the same kinds, list parameters of the same lengths, the same `:bank` for a `clip-player`, ports with the same pipe kinds and channel counts, and audio inputs fed by the same nodes. A changed constant does not change the shape: the node adopts the state and takes the new value at the swap. Every other node of the new plan fades in over the crossfade, and every node of the old plan that no new node adopts fades out.

A node's ID consists of its file, the entry piece, and its instance path. The instance path is the chain of named function calls from the piece to the primitive call, each written `callee@line:column#n`. `n` counts calls from the same place under the same parent, so the eight voices that one `map` builds are numbered 0 to 7. Calls to anonymous functions add no step.

The reserved argument `:key` replaces the count: `(voice f out :key 'bass)`. Give the calls in a `map` keys so that each node keeps its ID, and therefore its state across swaps, when the items are reordered. A key does not replace the position: an edit that moves a call's start, such as a line added above it, re-indenting, or Format Document, gives its nodes new IDs. A keyed call to an anonymous function adds a step named `fn`. Two calls to the same function under the same parent with the same key are an error. A key is a symbol, string, keyword, or integer. `:key` identifies what a call creates. It is accepted on calls to functions, generic functions, primitives, `mapper`, `buffer`, and the page functions, and on a call to any other builtin that is given a pipe argument. On any other builtin call, or on a call made outside a piece build, it is an error.

A keyword argument given twice in one call, including `:key` and the options of `pipe`, is an error at its second occurrence.

## Errors

Errors stop the compilation and leave the running piece unchanged. Each error gives the file, line, and column of the value or innermost form at fault, and the calls that led to it. A plan that the server refuses, such as one with a sound file that cannot be read or one that exceeds the buffer memory limit, also leaves the playing plan running, and the console shows the server's message. Parameter values are checked at the call against their dimension, their range, and the pipe types they accept. A value out of range is reported in its dimension's unit, whatever unit it was written in: hertz, seconds (milliseconds below 1 s), decibels (a level of 0 or below as a plain number), semitones, or beats. Ports are checked for their pipe types and required bindings.

```text
main.lisp:2:19: parameter :freq expects a frequency, got a time
```

Evaluation nests at most 2000 levels deep and runs at most 5,000,000 steps. A program that nests deeper or runs longer fails with an error.

## Warnings

Warnings point out likely problems in a piece that compiles: loops that grow, very large gains, frequencies that alias, and buffers with two writers. They are reported with their location, in the editor console and on standard error, and do not stop the piece:

| Warning | When |
|---|---|
| A loop grows without bound | The gains along a loop through one or more audio feedback pipes multiply to 1 or more (see below) |
| A gain is very large | A constant `gain`, `adsr` gain, or `mix` level on an audio path exceeds +24 dB |
| A frequency aliases | A constant frequency parameter exceeds half the sample rate |
| A buffer has two writers | Two nodes write one buffer, and each records over the other |

For the loop warning, parallel paths add. A loop may pass through inputs or through parameters bound to audio pipes. `gain` amounts, `adsr` gains, and `mix` levels (per input) count. `add`, `subtract`, `min`, `max`, `neg`, `abs`, `delay-line`, `pan`, and `crossfade` pass their inputs at 1, as does the `b` operand of `subtract`, `min`, and `max`. When the loop contains a node of unknown gain, such as a filter, a `comb`, or a gain bound to a pipe, the warning appears only above 1, and says "may". A path through a `clip` whose `:low` and `:high` are constants does not count toward a loop's gain, as a signal so bounded cannot grow without bound.

## Not supported

Beat values in mappers (Mappers).
