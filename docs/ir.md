# IR format

The intermediate representation (IR) is the JSON document that a project compiles to and the server plays. Read this page to write a tool that reads or writes IR, or to read the output of `espresso-client --compile`.

The IR describes a graph of primitives. It declares the graph's pipes and lists its nodes in execution order. The interpreter emits IR. The server validates the IR and builds a plan from it. `schema/ir.schema.json` defines the structure of the IR. The primitive tables in `src/metadata/primitiveSpec.cpp` define the types, parameters, and ports. The metadata version, 0.10.0 (`include/espresso/metadata/version.h`), identifies the revision of the tables. The server prints it at startup and when run with `--version`.

All values are in canonical units: seconds, hertz, linear amplitude, semitones, and beats.

## Document

The document is the top-level JSON object. It sets the seed, tempo, meter, and page port, and it contains the pipes, buffers, and nodes.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `format` | `"espresso-ir"` | Yes | Format name |
| `version` | `1` | Yes | Format version |
| `seed` | Integer ≥ 0 | No (0) | Project seed for random generators |
| `tempo` | Number > 0 | No | Tempo in beats per minute, set when the plan becomes active |
| `meter` | Integer ≥ 1 | No (4) | Beats per bar, for bar quantization |
| `page` | `{"port": P, "layout": L}`, P from 1024 to 65535 | No | The project's page port. While the plan is active, the server serves the project's pages on TCP port P ([Pages](language.md#pages)). The optional `layout` is the page's layout (Page layout) |
| `pipes` | Array of pipe declarations | Yes | Pipes the graph uses |
| `buffers` | Array of buffer declarations | No | Buffers the graph uses |
| `nodes` | Array of nodes | Yes | Nodes in execution order |

## Pipes

Pipes carry data between nodes. A node's inputs and outputs connect to pipes.

A pipe reference is an object with one key. The key is the pipe type, and its value is the pipe index:

```json
{"audio": 3}
```

| Type | Data | Multiple writers |
|---|---|---|
| `audio` | Blocks of samples per channel | Sum |
| `control` | One value per channel per block | The last writer in execution order |
| `event` | Timestamped events: MIDI messages, triggers, values, OSC messages | Merge, sorted by sample offset |

A pipe declaration specifies a pipe and its shape:

| Field | Type | Default | Meaning |
|---|---|---|---|
| `pipe` | Pipe reference | | The pipe |
| `channels` | 1 to 8 | 1 | Channel count. Event pipes have one channel |
| `feedback` | Boolean | `false` | Delays the pipe's data by one block. Audio and control pipes only |

Control pipe 0 is the tempo pipe, in beats per minute. It exists without a declaration, and any node may read or write it. A declaration of control pipe 0 has one channel and is not a feedback pipe.

The server's pipe table sets the index range of each type: 1024 audio pipes, 4096 control pipes, and 128 event pipes.

## Buffers

Buffers hold audio that nodes record and play back, or that the server loads from a file. A buffer is audio memory with a fixed number of channels and frames. Nodes read and write it through their `buffer` parameters. A buffer declaration specifies a buffer:

```json
{"buffer": 0, "id": "main.lisp/main/buffer@4:15#0", "channels": 2, "seconds": 20, "file": "samples/rain.wav"}
```

| Field | Type | Default | Meaning |
|---|---|---|---|
| `buffer` | Integer ≥ 0 | | Index, unique in the graph |
| `id` | String | | Buffer ID, unique in the graph and stable across compilations |
| `channels` | 1 to 8 | 1 | Channel count |
| `seconds` | Number > 0 | | Length. Without it, the buffer is as long as its file |
| `file` | String | | Audio file loaded into the buffer, as a path relative to the server's project root |
| `resample` | Boolean | `true` | Whether the server resamples the file to its sample rate. Valid only with `file`. The writer omits it when it is true |
| `src` | Object | | Definition site, as for nodes |

A declaration has `seconds`, `file`, or both. With both, a file longer than `seconds` is cut, and a shorter file leaves the rest of the buffer silent. The server decodes WAV, AIFF, FLAC, MP3, and Ogg Vorbis files and resamples them to its sample rate. When `resample` is false, the buffer contains the file's samples unchanged, at the file's own rate, and its `seconds` count at that rate. Readers then play the buffer, and writers record into it, at the file's rate. Positions in the buffer count in the file's seconds. If a file does not load, the server refuses the plan with an error that names the buffer: `buffer <id>: cannot load <file>: <reason>`.

If a buffer's ID, channel count, `seconds`, `file`, and `resample` all match a buffer in a plan that the server holds, the two are the same buffer. The new plan shares it, including its contents. `--buffer-memory` bounds the total memory of the buffers that the server holds. The server refuses a plan that would exceed it.

## Spectral frames

Spectral frames carry the spectrum of a signal from `fft`, through the spectral types, to `ifft`. The `in` and `out` ports of the spectral types are frame ports, except `fft`'s input and `ifft`'s output. An event pipe connected to a frame port carries spectral frames. Only frame ports may connect to such a pipe, and it has exactly one writer. Every frame input reads a pipe that a frame output writes. `fft`'s `size` is a power of two from 256 to 16384, and its `overlap` is 2 or 4.

## Nodes

A node is one primitive in the graph, with its parameters and its connections to pipes.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | String | Yes | Node ID, unique in the graph and stable across compilations |
| `type` | String | Yes | Primitive type, such as `sineOsc` |
| `params` | Object | No | Parameter values by name; omitted parameters take their defaults |
| `inputs` | Object | No | Input ports by name: a pipe reference or an array of them |
| `outputs` | Object | No | Output ports by name: a pipe reference or an array of them |
| `src` | Object | No | Definition site: `file`, `line`, `column`, and optionally `offset` and `length` |

A parameter value is one of:

| Value | Use |
|---|---|
| Number | Numeric parameters, in the parameter's canonical unit |
| String | Choice parameters (one of the listed names) and text parameters |
| Array of numbers | List parameters, such as a sequencer's `values` |
| Array of strings | Text list parameters, such as a `webIn`'s `fields`; `[]` is an empty list |
| Pipe reference | Parameters bound to a pipe whose type the parameter accepts |
| `{"buffer": index}` | Buffer parameters. A node that has a buffer parameter must give it |

## Execution order

The order of the `nodes` array sets the order of nodes that share a pipe, buffer, I/O port, or device outputs. Nodes run once per block, in array order. A node that reads a pipe, through an input or a bound parameter, comes after every node that writes that pipe. A cycle is valid only through a feedback pipe. This includes a node that reads a pipe it writes. The compiler also places a buffer's writers before its readers, unless doing so would close a cycle. The server does not require this order.

The server may run the nodes of a block on several threads. Two nodes run in array order when they use the same pipe, buffer, I/O port, or device outputs and at least one of them writes it. Two nodes that both report signal faults also run in array order. A read of an audio or control feedback pipe uses the previous block's data and imposes no order. Other nodes may run at the same time, in either order. Writers of one audio pipe add into it in array order. A plan renders the same bits at every thread count. Every thread that runs nodes rounds to nearest and flushes denormal values to zero. The build does not contract multiplies and adds into fused operations, and it does not accept `-ffast-math`.

## Plan swaps

When a new plan replaces the running plan, the server keeps the state of unchanged nodes and crossfades the rest. A node of the new plan takes over the state of a node of the running plan, and does not fade, when the two nodes have the same ID, type, parameter bindings, port shapes, and identity parameters (a `clipPlayer`'s `bank`), and the nodes that feed their audio inputs have the same IDs. Other nodes of the new plan fade in, and unmatched nodes of the running plan fade out. The fade lasts the fade time given with `/play`. The fade applies once along each signal path, at the point where the path leaves the fading nodes. Note-offs pass through fading nodes, so notes held across a swap end. A swap requested during a fade waits for the fade to finish. After that, a quantized swap waits for the next beat or bar.

## Output safety

The server protects the device's outputs from signals above full scale and from invalid samples. `audioOut` is the last stage before the device. A peak limiter with instant attack and a 50 ms release limits its output to its `ceiling` parameter. `ceiling` is a level of at most 1, and its default is 1 (full scale). Signals below the ceiling pass unchanged. Sinks that share a device channel add, so after every sink has run, the server clips each device channel to full scale. A non-finite sample (infinity or NaN) mutes the node until its plan is replaced. The server reports the node to clients in an unsolicited `/fail` message with code 10. The server drops control values that are not finite, whether they are set with `/c.set` or received by `oscIn`.

## I/O errors

The server reports failures of serial and web I/O to clients, so that clients can show them. Serial and web nodes count what they receive, send, and lose. The server reports a node's failed requests, streams, sockets, and devices to clients in an unsolicited `/io.error` message, at most once a second for each node. The message carries the node ID, the latest error message, and the number of errors since the last report. The `/counters` message carries the total number of I/O errors as its ninth argument. An offline render opens no device, makes no request, and opens no page listener.

## Page layout

The page layout describes the controls and displays on the project's page and where each one sits. `page.layout` is a tree of elements. The root element has the kind `page`. Each element is an object with these members:

| Member | Value | Required | Meaning |
|---|---|---|---|
| `kind` | A string | Yes | The element's kind |
| `label` | A string | No | A group's title, a control's label |
| `address` | A string starting with `/` | For a control or display, unless its kind has a default | The OSC address on the page port that the control sends to or the display shows |
| `params` | An object of parameter values | No | Parameters of the element's kind, in canonical units. Omitted parameters take their defaults |
| `children` | An array of elements | No | A group's elements, in order |
| `src` | A source span | No | Where the element is written in the source |

| Kind | Contains or does | Parameters |
|---|---|---|
| `page` | `panel`, `synth`, and `pedalboard` elements, or only `tab` elements | `theme` (`carbon`, `paper`), `accent` (a color) |
| `tab` | `panel`, `synth`, `pedalboard` | `from`, `to` (names of other tabs; `to` also `output`) |
| `panel` | `section` | `flow` (`row`, `column`), `size` |
| `synth` | `section` | `maker`, `size` |
| `pedalboard` | `pedal` | `size` |
| `section` | Controls, displays, and screens | `columns`, `size` |
| `pedal` | Controls, displays, and screens | `size` |
| `knob`, `slider` | Sends a value | `min`, `max`, `scale`, `step`, `initial`, `unit`, `options`; a knob also `size`, `sweep`, `angles`, `steps`, `mod` (the span its modulations reach, two numbers in its travel); a slider `orientation` |
| `drawbar` | Sends a value | `min`, `max`, `step`, `initial`, `unit`, `options` |
| `toggle`, `footswitch`, `button` | Sends 1 and 0 | A toggle and a footswitch take `initial` (default 0 for a toggle, 1 for a footswitch); a toggle also takes `orientation` |
| `select` | Sends an option's index | `options` (required), `initial` |
| `xy` | Sends x and y | `min`, `max`, `scale`, `step`, `initial` (two numbers), `unit` |
| `keys` | Sends notes; `/note` by default | `low`, `high`, `velocity` |
| `clips` | Sends a slot of a clip bank. An `oscOut` sends its `clipPlayer`'s `playing` and `queued` values to the address followed by `/playing` and `/queued` | `bank`, `slots`, `grid` (beats), `initial` |
| `meter`, `lamp` | Shows a value | `min`, `max`; a meter `scale`, `hold` (seconds), `orientation` |
| `value` | Shows a value | `unit`, `options` |
| `screen` | An area for the page's own script. It has no address | |

Every element except the root also takes `span` and `at`. Each is two whole numbers from 1 to 4096. `size`, on the groups that take it, is two whole numbers from 1 to 4096: the group's width and height in units. The compiler writes `at` and `span` for every child of a section and every child of a pedal. A pedal child's `at` row is the top of its row in the pedal. The compiler also writes the `size` of each section and each pedal. The validator lays out the layout again. It refuses a layout in which a `size` is smaller than its contents need or in which children overlap.

A control sends to an address that an `oscIn` on the page port reads. An `oscIn` on the page port without an address reads every address. A display shows an address that an `oscOut` on the page port sends to. On the page port, every address that begins with `/espresso/` is reserved for the server: `/espresso/reload`, `/espresso/clips`, `/espresso/sync`, and `/espresso/synced`. A control's `initial` lies within `min` to `max`. For a knob with `steps` or `angles`, `initial` lies within the knob's positions. `options` on a control other than a `select` are names without commas. `accent` is either `#` followed by 3, 4, 6, or 8 hexadecimal digits, or the name of a CSS color.

## Validation

The server checks each IR document before it builds a plan, so an invalid graph never reaches the engine. The server rejects IR that is nested more than 64 levels deep or that does not match the schema or the primitive tables. Every required parameter must be given. A required text parameter, such as a web node's `url` or a `bufferSave`'s `file`, must not be empty. The constraints of individual primitives also apply:

- A `mix` whose `levels` has entries has one per pipe of its `in` input.
- A `sequencer` has values.
- An `svf` has an output. An `oscIn`, a `serialIn`, a `webIn`, a `webStream`, and a `webSocket` have an `out` or a `value` output.
- An `oscOut` has an `in` or a `value` input; with a `value` input, its `address` is not empty.
- A `pan`'s output pipe has at least two channels.
- An `adsr` with an `in` input writes an audio pipe.
- A `wavetableOsc`'s `table-size` is a power of two, and so are an `fft`'s `size` and `overlap`.
- A serial node's `baud` is a standard rate: 9600, 19200, 38400, 57600, 115200, 230400, 460800, or 921600.
- A web node's `url` uses its type's scheme: `ws://` or `wss://` for `webSocket`, and `http://` or `https://` for the others. A web node has at most 8 `fields`. When it has both `fields` and a `value` pipe, it has one field per channel of that pipe. Each of its `headers` has the form `Name: value`. A `webOut` with a `value` input has `fields`.
- A `clipPlayer`'s `bank` consists of lowercase letters, digits, and hyphens. No other `clipPlayer` plays the same bank.

The validator checks a layout's elements against their kinds (Page layout). A layout error gives the element's path, such as `layout: page > panel "Synth" > section "Filter" > knob "Q"`. Each error names the failing node and, when the node has one, its `src` location:

```text
main.lisp:3:5: node main.lisp/piece/sine#0: parameter freq is -5; expected 0 to 100000
```

## Example

The following IR plays a sawtooth wave through a filter that an LFO sweeps. An envelope, gated by a metronome every half beat, shapes the filtered signal, and a panner places the result in stereo:

```json
{
  "format": "espresso-ir", "version": 1, "seed": 3, "tempo": 110,
  "pipes": [
    {"pipe": {"event": 0}},
    {"pipe": {"audio": 0}},
    {"pipe": {"control": 1}},
    {"pipe": {"audio": 1}},
    {"pipe": {"audio": 2}},
    {"pipe": {"audio": 3}, "channels": 2}
  ],
  "nodes": [
    {"id": "clock", "type": "metro", "params": {"every": 0.5}, "outputs": {"out": {"event": 0}}},
    {"id": "osc", "type": "sawOsc", "params": {"freq": 110}, "outputs": {"out": {"audio": 0}}},
    {"id": "sweep", "type": "lfo", "params": {"rate": 0.25, "depth": 1500, "offset": 2000},
     "outputs": {"out": {"control": 1}}},
    {"id": "filter", "type": "svf", "params": {"cutoff": {"control": 1}, "q": 4},
     "inputs": {"in": {"audio": 0}}, "outputs": {"out": {"audio": 1}}},
    {"id": "env", "type": "adsr",
     "params": {"attack": 0.005, "decay": 0.12, "sustain": 0, "release": 0.05, "gain": 0.5},
     "inputs": {"in": {"audio": 1}, "gate": {"event": 0}}, "outputs": {"out": {"audio": 2}}},
    {"id": "pan", "type": "pan", "params": {"position": -0.3},
     "inputs": {"in": {"audio": 2}}, "outputs": {"out": {"audio": 3}}},
    {"id": "out", "type": "audioOut", "inputs": {"in": {"audio": 3}}}
  ]
}
```

## Primitive types

A node's `type` is one of the following primitive types, grouped by role.

| Group | Types |
|---|---|
| Sources | `audioIn`, `midiIn`, `oscIn`, `serialIn`, `webIn`, `webStream`, `webSocket` |
| Sinks | `audioOut`, `midiOut`, `oscOut`, `bufferSave`, `serialOut`, `webOut` |
| Oscillators | `sineOsc`, `sawOsc`, `pulseOsc`, `triangleOsc`, `noise` |
| Filters | `biquad`, `svf`, `ladder` |
| Envelopes and modulation | `adsr`, `lfo`, `smoother` |
| Delays | `delayLine`, `comb`, `allpass` |
| Buffers | `bufferWrite`, `bufferRead`, `samplePlayer`, `grains`, `wavetableOsc` |
| Spectral | `fft`, `ifft`, `pvDelay`, `pvFreeze`, `pvBlur` |
| Math and routing | `add`, `multiply`, `mix`, `gain`, `clip`, `pan`, `crossfade` |
| Conversion | `dbToAmp`, `beatsToSeconds` |
| Mapper operations | `neg`, `abs`, `exp`, `log`, `sin`, `cos`, `tanh`, `floor`, `round`, `subtract`, `divide`, `pow`, `min`, `max`, `quantize`, `clamp`, `scale`, `scaleExp` |
| Events | `noteToFreq`, `gate`, `velocity`, `controlChange`, `pitchBend`, `eventFilter`, `oscNotes`, `voiceSplit`, `triggerNotes`, `metro`, `sequencer`, `chance`, `threshold`, `sampleAndHold`, `clipPlayer` |

[Primitives](reference/primitives.md) lists the parameters, defaults, ranges, and ports of each type. It is generated from the tables in `src/metadata/primitiveSpec.cpp`.
