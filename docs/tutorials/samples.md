# Samples and grains

The finished piece is built from one sound file of struck glass. You hear the glass every two beats at four speeds, over a cloud of grains read from the same file. A page toggle freezes the cloud's spectrum, and grains of a live input play 0.2 s to 0.5 s after it.

The tutorial builds the piece in four stages: the sample on the beat, the cloud of grains, a spectral freeze and delay, and grains of a live input. It assumes that the piece of [A first piece](../guide/first-piece.md) plays and that the machine has an audio output.

## Play a sample on the beat

This stage plays the sound file every two beats at 80 BPM. Each hit plays at the next of four speeds, so its pitch changes.

Create a folder `grains` that contains `main.lisp` and the sound file `samples/glass.wav`. The grain-cloud example's `samples/glass.wav` works. It is `examples/grain-cloud/samples/glass.wav` in the source; with a package, File → Open Example… → `grain-cloud` copies the example, with the file, to a folder of its own. Any WAV, AIFF, FLAC, MP3, or Ogg Vorbis file can be used instead. The server resamples the file to its own sample rate, and a mono buffer takes the average of the file's channels.

```lisp
;; Struck glass, played from a buffer every two beats at four speeds.

(module main)

(defpiece main ()
  (let ((glass (buffer :file "samples/glass.wav"))
        (beat  (pipe :event))
        (rate  (pipe :control))
        (hit   (pipe :audio))
        (out   (pipe :audio)))
    (tempo 80bpm)
    (metro :every 2beat :out beat)
    (sequencer :in beat :values [1 0.75 1.5 0.5] :out rate)
    (sample-player :buffer glass :trigger beat :rate rate :out hit)
    (gain :in hit :amount -6db :out out)
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)))
```

- `buffer` loads the file into a buffer, an area of audio memory that the piece's primitives share. The path is relative to the project root.
- `tempo` sets the beat clock to 80 BPM.
- `metro` writes an event to the event pipe `beat` every two beats, which is 1.5 s.
- `sequencer` moves to the next of four rates at each event and writes it to the control pipe `rate`.
- `sample-player` plays the buffer from its start at each event on `:trigger`, at `:rate` times its original speed. A rate of 0.5 plays it an octave lower and twice as long. An event during playback crossfades to the start over 2 ms.

Compile the piece and render 10 seconds of it. Run these commands from the folder that contains `grains`:

```bash
build/bin/espresso-client --compile grains/main.lisp > grains.ir.json
build/bin/espresso-server --render grains.ir.json --out grains.wav --seconds 10 --root grains
```

Each of the two programs takes its own project root:

- The client's `--root` defaults to the compiled file's folder. It contains `project.lisp` and the files that `import` loads.
- The server's `--root`, for `--render` and `--play`, defaults to the server's working directory. Buffer files load from it.

Without `--root grains`, the server refuses the plan with the error `cannot load samples/glass.wav: no such file, or it cannot be read`. The GUI editor sends its server the sample files a piece reads, with the piece.

## Add a cloud of grains

This stage adds a stereo cloud of short grains read from the same buffer. You hear the cloud drift through the file and back every 20 s.

`grains` plays short windowed grains read from a buffer. In this stage, an LFO moves the position that the grains read from. Replace `main.lisp` with:

```lisp
;; Struck glass every two beats, over a cloud of grains read from the same buffer.

(module main)

(defpiece main ()
  (let ((glass (buffer :file "samples/glass.wav"))
        (beat  (pipe :event))
        (rate  (pipe :control))
        (hit   (pipe :audio))
        (where (pipe :control))
        (bus   (pipe :audio :channels 2))
        (out   (pipe :audio :channels 2)))
    (tempo 80bpm)
    (metro :every 2beat :out beat)
    (sequencer :in beat :values [1 0.75 1.5 0.5] :out rate)
    (sample-player :buffer glass :trigger beat :rate rate :out hit)
    (pan :in hit :position 0 :out bus)
    ;; Where the grains read: 0.3 s to 2.7 s into the file, and back, every 20 s.
    (lfo :shape :triangle :rate 0.05hz :depth 1.2 :offset 1.5 :out where)
    (grains :buffer glass :position where :density 20hz :duration 150ms
            :jitter 80ms :pitch-jitter 0.5st :reverse 0.2 :spread 0.8 :out bus)
    (gain :in bus :amount -6db :out out)
    (audio-out :in out :channel 0)))
```

- `lfo` sweeps the control pipe `where` along a triangle from 0.3 s to 2.7 s and back every 20 s. Its `:depth` and `:offset` are plain numbers. Here they are seconds, the unit of a buffer position. A time such as `1.2s` is an error in these parameters.
- `grains` starts 20 grains a second, each 150 ms long, so about three overlap at a time. Each grain starts at `:position` plus a random offset of up to `:jitter`. It is transposed up or down by up to `:pitch-jitter`, plays backward with probability `:reverse`, and is panned at random within `:spread` of the center. The random values come from a generator seeded from the project seed and the node ID, so every render is the same.
- `bus` has two channels, for the panned grains. `pan` writes the hits to the same pipe. Writers to an audio pipe sum.
- `audio-out` plays the channels of its pipe starting at `:channel`: the left channel on 0 and the right channel on 1.

Render the piece again with the commands of the first stage.

## Freeze the spectrum

This stage adds a Freeze toggle that holds the cloud's spectrum, and a Delay knob for a spectral delay. You hear each frequency of the cloud repeat at its own delay.

`fft` analyzes a signal into spectral frames, and `ifft` resynthesizes a signal from them. Spectral processors between the two change the frames. Add `project.lisp` to `grains`:

```lisp
(project :name "grains" :page-port 8000)
```

and replace `main.lisp` with:

```lisp
;; Glass over its cloud of grains, which a spectral freeze holds and a
;; spectral delay smears; Freeze is a toggle on the page.

(module main)

(defpiece main ()
  (let ((glass   (buffer :file "samples/glass.wav"))
        (beat    (pipe :event))
        (rate    (pipe :control))
        (hit     (pipe :audio))
        (where   (pipe :control))
        (cloud   (pipe :audio :channels 2))
        (frames  (pipe :event))
        (held    (pipe :event))
        (smeared (pipe :event))
        (bus     (pipe :audio :channels 2))
        (out     (pipe :audio :channels 2))
        (hold    (toggle "Freeze"))
        (time    (knob "Delay" :min 50ms :max 4s :initial 1s :scale :exp)))
    (tempo 80bpm)
    (metro :every 2beat :out beat)
    (sequencer :in beat :values [1 0.75 1.5 0.5] :out rate)
    (sample-player :buffer glass :trigger beat :rate rate :out hit)
    (pan :in hit :position 0 :out bus)
    (lfo :shape :triangle :rate 0.05hz :depth 1.2 :offset 1.5 :out where)
    (grains :buffer glass :position where :density 20hz :duration 150ms
            :jitter 80ms :pitch-jitter 0.5st :reverse 0.2 :spread 0.8 :out cloud)
    ;; The cloud's spectrum: held while the toggle is on, each bin delayed on its own.
    (fft :in cloud :size 4096 :out frames)
    (pv-freeze :in frames :hold hold :fade 1s :out held)
    (pv-delay :in held :time time :shape :random :feedback 0.5 :mix 0.5 :out smeared)
    (ifft :in smeared :out bus)
    (gain :in bus :amount -6db :out out)
    (audio-out :in out :channel 0)
    (page (section "Spectrum" hold time))))
```

- `toggle` and `knob` add controls to the page and return control pipes. The toggle stays at 0 until the page turns it on, so an offline render is not frozen.
- `fft` writes a frame of the cloud's last 4096 samples to the event pipe `frames` every 1024 samples, for each channel. A frame pipe connects only spectral ports and has one writer.
- When `:hold` rises above 0.5, `pv-freeze` captures each bin and sustains that spectrum while `:hold` stays above 0.5. It crossfades in and out over `:fade`.
- `pv-delay` delays each bin by `:time` times a random value from 0 to 1. It feeds half of each repeat back and mixes the delayed spectrum with its input.
- `ifft` writes the cloud back into `bus` 4096 samples after it entered `fft`, which is about 85 ms at 48 kHz.
- `page` lays out the controls in a section inside a panel. The addresses of the controls are `/spectrum/freeze` and `/spectrum/delay`.

Play the piece and open `http://localhost:8000/`. Turn on Freeze to hold the cloud's spectrum, and turn the Delay knob to change the longest delay, from 50 ms to 4 s.

The `freeze` and `spectral-delay` effects of [std/effects](../library.md#stdeffects) wrap the same chains. To use them, add `(import "std/effects")` after `module` and a two-channel audio pipe `frozen`. The following lines then replace the four spectral calls. The effects mix the dry signal in the time domain, whereas the `:mix` of `pv-delay` mixes spectra:

```lisp
(process (make freeze :hold hold :fade 1s :size 4096) cloud frozen)
(process (make spectral-delay :time time :feedback 0.5 :mix 0.5 :size 4096) frozen bus)
```

## Record live input into a ring

This stage records the first audio input (channel 0) into a ring buffer and plays grains of it. You hear grains of the input from 0.2 s to 0.5 s after it is played, and the Freeze toggle also stops the recording.

`buffer-write` records into a buffer, and a reader that follows some time behind its head plays back what it recorded. The `granular-delay` effect in `examples/freeze-pedal` works this way. Replace `main.lisp` with:

```lisp
;; Glass, its spectral cloud, and grains of the first audio input 0.2 s to 0.5 s late;
;; Freeze also stops recording the input.

(module main)

(defpiece main ()
  (let ((glass   (buffer :file "samples/glass.wav"))
        (ring    (buffer :seconds 4s))
        (beat    (pipe :event))
        (rate    (pipe :control))
        (hit     (pipe :audio))
        (where   (pipe :control))
        (cloud   (pipe :audio :channels 2))
        (frames  (pipe :event))
        (held    (pipe :event))
        (smeared (pipe :event))
        (input   (pipe :audio))
        (head    (pipe :control))
        (behind  (pipe :control))
        (bus     (pipe :audio :channels 2))
        (out     (pipe :audio :channels 2))
        (hold    (toggle "Freeze"))
        (time    (knob "Delay" :min 50ms :max 4s :initial 1s :scale :exp)))
    (tempo 80bpm)
    (metro :every 2beat :out beat)
    (sequencer :in beat :values [1 0.75 1.5 0.5] :out rate)
    (sample-player :buffer glass :trigger beat :rate rate :out hit)
    (pan :in hit :position 0 :out bus)
    (lfo :shape :triangle :rate 0.05hz :depth 1.2 :offset 1.5 :out where)
    (grains :buffer glass :position where :density 20hz :duration 150ms
            :jitter 80ms :pitch-jitter 0.5st :reverse 0.2 :spread 0.8 :out cloud)
    (fft :in cloud :size 4096 :out frames)
    (pv-freeze :in frames :hold hold :fade 1s :out held)
    (pv-delay :in held :time time :shape :random :feedback 0.5 :mix 0.5 :out smeared)
    (ifft :in smeared :out bus)
    ;; The input, recorded into a ring of 4 s while the toggle is off.
    (audio-in :channel 0 :out input)
    (buffer-write :buffer ring :in input :record (mapper hold (fn (h) (- 1 h)))
                  :position head)
    ;; Grains of the ring, 0.5 s to 0.2 s behind its head.
    (subtract :in head :b 0.5 :out behind)
    (grains :buffer ring :position behind :density 30hz :duration 100ms
            :jitter 300ms :pitch-jitter 0.1st :spread 0.8 :out bus)
    (gain :in bus :amount -6db :out out)
    (audio-out :in out :channel 0)
    (page (section "Spectrum" hold time))))
```

- `(buffer :seconds 4s)` creates a buffer of 4 s of silence. `buffer-write` records into it from `audio-in` and wraps around to its start.
- `:record` is 1 minus the toggle. At 0, `buffer-write` leaves the buffer's contents unchanged and keeps its head still, so the grains keep replaying the last moments recorded.
- `buffer-write` also writes the position of its head, in seconds, to `head`.
- `subtract` takes 0.5 s off the head's position. Each grain then adds a random offset of up to `:jitter`, 300 ms, so it starts between 0.5 s and 0.2 s behind the head.

Play the piece with an input device:

```bash
build/bin/espresso-client --compile grains/main.lisp | build/bin/espresso-server --root grains --play -
```

To render it, give the input as a sound file, which the server plays into the render's inputs, one channel each:

```bash
build/bin/espresso-client --compile grains/main.lisp | build/bin/espresso-server --root grains --render - --out grains.wav --input take.wav
```

The `granular-delay` effect of std/effects records a ring and reads grains from it in the same way. Its grains play at the center of the stereo field unless `:spread` pans them. The following call replaces the `buffer-write`, `subtract`, and second `grains` calls:

```lisp
(process (make granular-delay :time 500ms :length 4s :density 30hz :duration 100ms
               :jitter 300ms :pitch-jitter 0.1st :mix 1
               :record (mapper hold (fn (h) (- 1 h))))
         input bus)
```

## Next

- [Buffers](../language.md#buffers) and [Spectra](../language.md#spectra) in the language reference describe looping, band-limited reads, `buffer-read`, `buffer-save`, `wavetable-osc`, and `pv-blur`.
- [Primitives](../reference/primitives.md) lists every parameter's range and default.
- `examples/grain-cloud` moves the grains' density with a second LFO and draws its controls in a synth panel. `examples/spectral-audioscape` loops a buffer through an eight-band delay and a freeze. `examples/sampler-keys` plays a buffer from a MIDI keyboard with the `sampler` instrument of [std/instruments](../library.md#stdinstruments).
