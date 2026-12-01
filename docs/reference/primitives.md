<!-- Written from src/metadata/primitiveSpec.cpp by `cmake --build build --target primitive-reference`; tests/interpreter/primitiveReference_test.cpp fails when it differs. -->

# Primitives

This page lists every primitive by its name in the language and by its IR type. A parameter takes a constant or, when the Pipes column lists pipe kinds, a pipe of one of those kinds. A constant can be written in any unit of the parameter's dimension. Defaults and ranges are given in the units shown next to them. Levels are shown in decibels, and a level of 0 is shown as silence. A time parameter that accepts control pipes also accepts a beat value, which follows the tempo. Ports connect pipes. An input reads its pipes, and an output writes them. The [language reference](../language.md) describes what each primitive does, and the [IR format](../ir.md) describes how primitives are written in the IR.

## Sources

### audio-in

IR type: `audioIn`. Role: source. Inputs: none. Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:channel` | number | 0 | 0 to 255 |  |

### midi-in

IR type: `midiIn`. Role: source. Inputs: none. Outputs: `:out` (event, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:device` | text |  |  |  |
| `:channel` | number | 0 | 0 to 16 |  |

### osc-in

IR type: `oscIn`. Role: source. Inputs: none. Outputs: `:out` (event), `:value` (control). At least one of the outputs `:out` or `:value` must be bound.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:port` | number | 57120 | 1 to 65535, or `:page` |  |
| `:address` | text |  |  |  |
| `:initial` | number | 0 |  |  |

### serial-in

IR type: `serialIn`. Role: source. Inputs: none. Outputs: `:out` (event), `:value` (control). At least one of the outputs `:out` or `:value` must be bound.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:device` | text |  |  |  |
| `:baud` | number | 115200 | 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600 |  |

### web-in

IR type: `webIn`. Role: source. Inputs: none. Outputs: `:out` (event), `:value` (control). At least one of the outputs `:out` or `:value` must be bound. If `:url` is not empty, it must start with `http://` or `https://`. `:fields` can have at most 8 entries. If `:fields` has entries and `:value` is bound, `:fields` must have one entry for each channel of `:value`. Each entry of `:headers` must be a request header in the form `Name: value`.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:url` | text | required |  |  |
| `:every` | time | 10 s | 100 ms to 3600 s |  |
| `:fields` | text list |  |  |  |
| `:headers` | text list |  |  |  |
| `:timeout` | time | 5 s | 100 ms to 3600 s |  |

### web-stream

IR type: `webStream`. Role: source. Inputs: none. Outputs: `:out` (event), `:value` (control). At least one of the outputs `:out` or `:value` must be bound. If `:url` is not empty, it must start with `http://` or `https://`. `:fields` can have at most 8 entries. If `:fields` has entries and `:value` is bound, `:fields` must have one entry for each channel of `:value`. Each entry of `:headers` must be a request header in the form `Name: value`.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:url` | text | required |  |  |
| `:headers` | text list |  |  |  |
| `:fields` | text list |  |  |  |
| `:event` | text |  |  |  |

### web-socket

IR type: `webSocket`. Role: source. Inputs: none. Outputs: `:out` (event), `:value` (control). At least one of the outputs `:out` or `:value` must be bound. If `:url` is not empty, it must start with `ws://` or `wss://`. `:fields` can have at most 8 entries. If `:fields` has entries and `:value` is bound, `:fields` must have one entry for each channel of `:value`. Each entry of `:headers` must be a request header in the form `Name: value`.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:url` | text | required |  |  |
| `:headers` | text list |  |  |  |
| `:fields` | text list |  |  |  |
| `:hello` | text |  |  |  |

## Sinks

### audio-out

IR type: `audioOut`. Role: sink. Inputs: `:in` (audio, required). Outputs: none.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:channel` | number | 0 | 0 to 255 |  |
| `:ceiling` | level | 0 dB | silence to 0 dB |  |

### midi-out

IR type: `midiOut`. Role: sink. Inputs: `:in` (event, required). Outputs: none.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:device` | text |  |  |  |
| `:channel` | number | 0 | 0 to 16 |  |

### osc-out

IR type: `oscOut`. Role: sink. Inputs: `:in` (event), `:value` (control). Outputs: none. At least one of the inputs `:in` or `:value` must be bound. If `:value` is bound, `:address` must not be empty.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:port` | number | 57120 | 1 to 65535, or `:page` |  |
| `:address` | text | `/value` |  |  |

### buffer-save

IR type: `bufferSave`. Role: sink. Inputs: `:trigger` (event, required). Outputs: none.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:buffer` | buffer | required |  |  |
| `:file` | text | required |  |  |

### serial-out

IR type: `serialOut`. Role: sink. Inputs: `:in` (event, required), `:value` (control). Outputs: none.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:device` | text |  |  |  |
| `:baud` | number | 115200 | 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600 |  |

### web-out

IR type: `webOut`. Role: sink. Inputs: `:in` (event, required), `:value` (control). Outputs: `:dropped` (control). If `:url` is not empty, it must start with `http://` or `https://`. `:fields` can have at most 8 entries. If `:fields` has entries and `:value` is bound, `:fields` must have one entry for each channel of `:value`. If `:value` is bound, `:fields` must not be empty. Each entry of `:headers` must be a request header in the form `Name: value`.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:url` | text | required |  |  |
| `:headers` | text list |  |  |  |
| `:timeout` | time | 5 s | 100 ms to 3600 s |  |
| `:method` | choice | `:post` | `:post`, `:put`, `:get` |  |
| `:fields` | text list |  |  |  |

## Oscillators

### sine-osc

IR type: `sineOsc`. Role: generator. Inputs: none. Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:freq` | frequency | 440 Hz | 0 Hz to 100000 Hz | audio, control |
| `:phase` | number | 0 | 0 to 1 | audio, control |

### saw-osc

IR type: `sawOsc`. Role: generator. Inputs: none. Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:freq` | frequency | 440 Hz | 0 Hz to 100000 Hz | audio, control |
| `:phase` | number | 0 | 0 to 1 | audio, control |

### pulse-osc

IR type: `pulseOsc`. Role: generator. Inputs: none. Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:freq` | frequency | 440 Hz | 0 Hz to 100000 Hz | audio, control |
| `:phase` | number | 0 | 0 to 1 | audio, control |
| `:width` | number | 0.5 | 0 to 1 | audio, control |

### triangle-osc

IR type: `triangleOsc`. Role: generator. Inputs: none. Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:freq` | frequency | 440 Hz | 0 Hz to 100000 Hz | audio, control |
| `:phase` | number | 0 | 0 to 1 | audio, control |

### noise

IR type: `noise`. Role: generator. Inputs: none. Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:color` | choice | `:white` | `:white`, `:pink`, `:brown` |  |

## Filters

### biquad

IR type: `biquad`. Role: generator. Inputs: `:in` (audio, required). Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:mode` | choice | `:low-pass` | `:low-pass`, `:high-pass`, `:band-pass`, `:notch`, `:all-pass`, `:peaking`, `:low-shelf`, `:high-shelf` |  |
| `:freq` | frequency | 1000 Hz | 0 Hz to 100000 Hz | audio, control |
| `:q` | number | 0.7071 | 0.01 to 100 | control |
| `:gain` | level | 0 dB | silence to 60 dB | control |

### svf

IR type: `svf`. Role: generator. Inputs: `:in` (audio, required). Outputs: `:out` (audio), `:low` (audio), `:band` (audio), `:high` (audio), `:notch` (audio). At least one of the outputs `:out`, `:low`, `:band`, `:high` or `:notch` must be bound.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:mode` | choice | `:low` | `:low`, `:band`, `:high`, `:notch` |  |
| `:cutoff` | frequency | 1000 Hz | 0 Hz to 100000 Hz | audio, control |
| `:q` | number | 0.7071 | 0.01 to 100 | audio, control |

### ladder

IR type: `ladder`. Role: generator. Inputs: `:in` (audio, required). Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:cutoff` | frequency | 1000 Hz | 0 Hz to 100000 Hz | audio, control |
| `:resonance` | number | 0 | 0 to 1 | audio, control |
| `:drive` | level | 0 dB | silence to 40 dB | audio, control |

## Envelopes and modulation

### adsr

IR type: `adsr`. Role: generator. Inputs: `:in` (audio), `:gate` (event). Outputs: `:out` (audio, control, required). If `:in` is bound, `:out` must be an audio pipe.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:attack` | time | 10 ms | 0 s to 3600 s | control |
| `:decay` | time | 100 ms | 0 s to 3600 s | control |
| `:sustain` | level | -3.1 dB | silence to 0 dB | control |
| `:release` | time | 200 ms | 0 s to 3600 s | control |
| `:gain` | level | 0 dB | silence to 60 dB | control |

### lfo

IR type: `lfo`. Role: generator. Inputs: none. Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:shape` | choice | `:sine` | `:sine`, `:triangle`, `:saw`, `:square`, `:sample-and-hold` |  |
| `:rate` | frequency | 1 Hz | 0 Hz to 100000 Hz | audio, control |
| `:phase` | number | 0 | 0 to 1 | audio, control |
| `:depth` | number | 1 |  | audio, control |
| `:offset` | number | 0 |  | audio, control |

### smoother

IR type: `smoother`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:time` | time | 50 ms | 0 s to 3600 s |  |
| `:curve` | choice | `:exponential` | `:exponential`, `:linear` |  |

## Delays

### delay-line

IR type: `delayLine`. Role: generator. Inputs: `:in` (audio, required). Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:time` | time | 250 ms | 0 s to 3600 s | audio, control |
| `:max-time` | time | 1 s | 0 s to 3600 s |  |
| `:interpolation` | choice | `:linear` | `:linear`, `:none`, `:cubic` |  |

### comb

IR type: `comb`. Role: generator. Inputs: `:in` (audio, required). Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:time` | time | 50 ms | 0 s to 3600 s | audio, control |
| `:max-time` | time | 1 s | 0 s to 3600 s |  |
| `:feedback` | number | 0.5 | -1 to 1 | audio, control |
| `:damping` | number | 0.2 | 0 to 1 | audio, control |
| `:spread` | time | 0 s | 0 s to 3600 s |  |

### allpass

IR type: `allpass`. Role: generator. Inputs: `:in` (audio, required). Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:time` | time | 5 ms | 0 s to 3600 s | audio, control |
| `:max-time` | time | 100 ms | 0 s to 3600 s |  |
| `:feedback` | number | 0.5 | -1 to 1 | audio, control |
| `:spread` | time | 0 s | 0 s to 3600 s |  |

## Buffers

### buffer-write

IR type: `bufferWrite`. Role: generator. Inputs: `:in` (audio, required), `:reset` (event). Outputs: `:position` (control).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:buffer` | buffer | required |  |  |
| `:record` | number | 1 | 0 to 1 | audio, control |
| `:keep` | number | 0 | 0 to 1 | audio, control |
| `:mode` | choice | `:loop` | `:loop`, `:once` |  |

### buffer-read

IR type: `bufferRead`. Role: generator. Inputs: none. Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:buffer` | buffer | required |  |  |
| `:position` | time | 0 s | -3600 s to 3600 s | audio, control |
| `:interpolation` | choice | `:cubic` | `:cubic`, `:linear`, `:none` |  |

### sample-player

IR type: `samplePlayer`. Role: generator. Inputs: `:trigger` (event, required). Outputs: `:out` (audio, required), `:done` (event).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:buffer` | buffer | required |  |  |
| `:rate` | number | 1 | -1000 to 1000 | audio, control |
| `:root` | number | 60 | 0 to 127 |  |
| `:start` | time | 0 s | 0 s to 3600 s | audio, control |
| `:loop` | choice | `:off` | `:off`, `:forward`, `:ping-pong` |  |
| `:loop-start` | time | 0 s | 0 s to 3600 s | audio, control |
| `:loop-end` | time | 0 s | 0 s to 3600 s | audio, control |
| `:interpolation` | choice | `:cubic` | `:cubic`, `:linear`, `:none` |  |

### grains

IR type: `grains`. Role: generator. Inputs: `:trigger` (event). Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:buffer` | buffer | required |  |  |
| `:voices` | number | 32 | 1 to 128 |  |
| `:density` | frequency | 10 Hz | 0 Hz to 1000 Hz | audio, control |
| `:duration` | time | 100 ms | 1 ms to 10 s | audio, control |
| `:position` | time | 0 s | -3600 s to 3600 s | audio, control |
| `:jitter` | time | 0 s | 0 s to 3600 s | audio, control |
| `:pitch` | interval | 0 st | -48 st to 48 st | audio, control |
| `:pitch-jitter` | interval | 0 st | 0 st to 48 st | audio, control |
| `:reverse` | number | 0 | 0 to 1 | audio, control |
| `:spread` | number | 0 | 0 to 1 | audio, control |
| `:window` | choice | `:hann` | `:hann`, `:tukey`, `:triangle` |  |

### wavetable-osc

IR type: `wavetableOsc`. Role: generator. Inputs: none. Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:buffer` | buffer | required |  |  |
| `:freq` | frequency | 440 Hz | 0 Hz to 100000 Hz | audio, control |
| `:phase` | number | 0 | 0 to 1 | audio, control |
| `:position` | number | 0 | 0 to 1 | audio, control |
| `:table-size` | number | 2048 | 256 to 4096, a power of two |  |

## Spectral

### fft

IR type: `fft`. Role: generator. Inputs: `:in` (audio, required). Outputs: `:out` (frames, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:size` | number | 2048 | 256 to 16384, a power of two |  |
| `:overlap` | number | 4 | 2 to 4, a power of two |  |

### ifft

IR type: `ifft`. Role: generator. Inputs: `:in` (frames, required). Outputs: `:out` (audio, required).

### pv-delay

IR type: `pvDelay`. Role: generator. Inputs: `:in` (frames, required), `:redraw` (event). Outputs: `:out` (frames, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:max-time` | time | 4 s | 1 ms to 60 s |  |
| `:time` | time | 500 ms | 0 s to 3600 s | audio, control |
| `:shape` | choice | `:flat` | `:flat`, `:rising`, `:falling`, `:random` |  |
| `:spread` | number | 1 | 0 to 1 | audio, control |
| `:feedback` | number | 0 | -0.99 to 0.99 | audio, control |
| `:mix` | number | 1 | 0 to 1 | audio, control |

### pv-freeze

IR type: `pvFreeze`. Role: generator. Inputs: `:in` (frames, required). Outputs: `:out` (frames, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:hold` | number | 0 | 0 to 1 | audio, control |
| `:fade` | time | 50 ms | 0 s to 10 s |  |

### pv-blur

IR type: `pvBlur`. Role: generator. Inputs: `:in` (frames, required). Outputs: `:out` (frames, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:amount` | number | 0.5 | 0 to 1 | audio, control |

## Math and routing

### add

IR type: `add`. Role: generator. Inputs: `:in` (audio, control, required, accepts several pipes). Outputs: `:out` (audio, control, required).

### multiply

IR type: `multiply`. Role: generator. Inputs: `:in` (audio, control, required, accepts several pipes). Outputs: `:out` (audio, control, required).

### mix

IR type: `mix`. Role: generator. Inputs: `:in` (audio, control, required, accepts several pipes). Outputs: `:out` (audio, control, required). If `:levels` has entries, it must have one entry for each pipe of `:in`.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:levels` | list |  |  |  |

### gain

IR type: `gain`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:amount` | level | 0 dB |  | audio, control |

### clip

IR type: `clip`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:low` | number | -1 |  | audio, control |
| `:high` | number | 1 |  | audio, control |

### pan

IR type: `pan`. Role: generator. Inputs: `:in` (audio, required). Outputs: `:out` (audio, required). If `:out` is bound, its pipe must have at least 2 channels.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:position` | number | 0 | -1 to 1 | audio, control |

### crossfade

IR type: `crossfade`. Role: generator. Inputs: `:a` (audio, control, required), `:b` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:position` | number | 0.5 | 0 to 1 | audio, control |
| `:law` | choice | `:equal-power` | `:equal-power`, `:linear` |  |

### limiter

IR type: `limiter`. Role: generator. Inputs: `:in` (audio, required). Outputs: `:out` (audio, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:ceiling` | level | -1 dB | silence to 0 dB | audio, control |
| `:lookahead` | time | 2 ms | 0.1 ms to 20 ms |  |
| `:release` | time | 100 ms | 0 s to 3600 s |  |

## Conversion

### db-to-amp

IR type: `dbToAmp`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

### beats-to-seconds

IR type: `beatsToSeconds`. Role: generator. Inputs: `:in` (audio, control). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:beats` | number | 0 |  |  |

## Mapper operations

### neg

IR type: `neg`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

### abs

IR type: `abs`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

### exp

IR type: `exp`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

### log

IR type: `log`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

### sin

IR type: `sin`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

### cos

IR type: `cos`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

### tanh

IR type: `tanh`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

### floor

IR type: `floor`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

### round

IR type: `round`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

### subtract

IR type: `subtract`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:b` | number | 0 |  | audio, control |

### divide

IR type: `divide`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:b` | number | 1 |  | audio, control |

### pow

IR type: `pow`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:b` | number | 1 |  | audio, control |

### min

IR type: `min`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:b` | number | 0 |  | audio, control |

### max

IR type: `max`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:b` | number | 0 |  | audio, control |

### quantize

IR type: `quantize`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:step` | number | 1 | at least 0 | audio, control |

### clamp

IR type: `clamp`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:low` | number | -1 |  | audio, control |
| `:high` | number | 1 |  | audio, control |

### scale

IR type: `scale`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:in-low` | number | 0 |  | audio, control |
| `:in-high` | number | 1 |  | audio, control |
| `:out-low` | number | 0 |  | audio, control |
| `:out-high` | number | 1 |  | audio, control |

### scale-exp

IR type: `scaleExp`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (audio, control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:in-low` | number | 0 |  | audio, control |
| `:in-high` | number | 1 |  | audio, control |
| `:out-low` | number | 0 |  | audio, control |
| `:out-high` | number | 1 |  | audio, control |

## Events

### note-to-freq

IR type: `noteToFreq`. Role: generator. Inputs: `:in` (event, required). Outputs: `:out` (control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:reference` | frequency | 440 Hz | 0 Hz to 100000 Hz | audio, control |

### gate

IR type: `gate`. Role: generator. Inputs: `:in` (event, required). Outputs: `:out` (control, required).

### velocity

IR type: `velocity`. Role: generator. Inputs: `:in` (event, required). Outputs: `:out` (control, required).

### control-change

IR type: `controlChange`. Role: generator. Inputs: `:in` (event, required). Outputs: `:out` (control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:cc` | number | 1 | 0 to 127 |  |
| `:channel` | number | 0 | 0 to 16 |  |

### pitch-bend

IR type: `pitchBend`. Role: generator. Inputs: `:in` (event, required). Outputs: `:out` (control, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:range` | interval | 2 st | 0 st to 96 st |  |
| `:channel` | number | 0 | 0 to 16 |  |

### event-filter

IR type: `eventFilter`. Role: generator. Inputs: `:in` (event, required). Outputs: `:out` (event, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:type` | choice | `:any` | `:any`, `:note`, `:control-change`, `:pitch-bend`, `:program-change`, `:pressure`, `:trigger`, `:value`, `:osc` |  |
| `:channel` | number | 0 | 0 to 16 |  |
| `:low` | number | 0 | 0 to 127 |  |
| `:high` | number | 127 | 0 to 127 |  |
| `:address` | text |  |  |  |

### osc-notes

IR type: `oscNotes`. Role: generator. Inputs: `:in` (event, required). Outputs: `:out` (event, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:address` | text | `/note` |  |  |

### voice-split

IR type: `voiceSplit`. Role: generator. Inputs: `:in` (event, required). Outputs: `:out` (event, required, accepts several pipes).

### trigger-notes

IR type: `triggerNotes`. Role: generator. Inputs: `:in` (event, required). Outputs: `:out` (event, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:pitch` | number | 60 | 0 to 127 | control |
| `:velocity` | number | 0.8 | 0 to 1 | control |
| `:length` | time | 250 ms | 0 s to 3600 s | control |

### metro

IR type: `metro`. Role: generator. Inputs: none. Outputs: `:out` (event, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:every` | beats | 1 beat | 0.015625 beats to 1000 beats |  |

### sequencer

IR type: `sequencer`. Role: generator. Inputs: `:in` (event, required). Outputs: `:out` (control), `:events` (event). `:values` must have at least one entry.

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:values` | list |  |  |  |
| `:order` | choice | `:forward` | `:forward`, `:backward`, `:ping-pong`, `:random`, `:once` |  |

### chance

IR type: `chance`. Role: generator. Inputs: `:in` (event, required). Outputs: `:out` (event, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:probability` | number | 0.5 | 0 to 1 | control |

### threshold

IR type: `threshold`. Role: generator. Inputs: `:in` (audio, control, required). Outputs: `:out` (event, required).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:level` | number | 0 |  | control |
| `:direction` | choice | `:rising` | `:rising`, `:falling`, `:both` |  |

### sample-and-hold

IR type: `sampleAndHold`. Role: generator. Inputs: `:trigger` (event, required), `:in` (audio, control, required). Outputs: `:out` (control, required).

### clip-player

IR type: `clipPlayer`. Role: generator. Inputs: none. Outputs: `:out` (event, required), `:playing` (control), `:queued` (control).

| Parameter | Dimension | Default | Values | Pipes |
|---|---|---|---|---|
| `:bank` | text | required |  |  |
| `:slots` | number | 8 | 1 to 64 |  |
| `:grid` | beats | 16 beats | 0.015625 beats to 1000 beats |  |
| `:select` | number | -1 | -1 to 63 | control |
