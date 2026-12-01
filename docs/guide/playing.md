# Playing

This chapter shows how to compile and play a piece from the command line, without an editor, and how to render it to a file. It also lists the server's options.

A piece plays in two stages. First, the client compiles the project to its intermediate representation (IR). Then the server validates the IR, builds a plan from it, and plays the plan. The editor runs both stages when Play is chosen.

## Compile a piece

Compile a piece to check it for errors or to send its IR to the server.

```bash
build/bin/espresso-client --compile FILE.lisp [--root DIR] [--entry NAME] [--seed N]
```

The command compiles a piece in `FILE.lisp` and writes its IR to standard output. The piece and the seed come from the root directory's `project.lisp`. Their defaults are `main` and 0. `--entry NAME` and `--seed N` override them. Imports resolve against `--root`, which defaults to FILE's directory.

Errors go to standard error as `file:line:column: message`, and the exit status is 1. `--seed N` takes a whole number from 0 to 2⁶⁴ − 1. Any other value, or an unknown option, makes the command exit with status 2.

Warnings about likely audio hazards go to standard error and do not change the exit status. These hazards are loops that grow, very large gains, aliasing frequencies, and a buffer written by more than one node.

The [language reference](../language.md) describes the supported language, and the [standard library](../library.md) describes the instruments and effects written in the language.

Pipe the IR to the server to play it:

```bash
build/bin/espresso-client --compile examples/wavetable/wavetable.lisp | build/bin/espresso-server --root examples/wavetable --play -
```

`espresso-client --page FILE.lisp` takes the same options and writes the HTML of the page that the piece draws. The output is meant for a project's own `ui/index.html` ([Pages](../language.md#pages)). If the piece draws no page, the command exits with status 1.

## The server

The server's options select the audio device, the block size, the number of threads, and the memory available to buffers.

`espresso-server` runs the audio engine. When it runs on its own, without the GUI editor, it is in headless mode. In headless mode, it plays the pieces that a client sends or a piece given with `--play`, or it renders a piece offline. The GUI editor's executable runs the server as `espresso-editor --headless`, with the same options. In that form, `--play` and `--render` also accept a `.lisp` file or a project directory ([The command line](gui-editor.md#the-command-line)).

The server listens for the client on `127.0.0.1:57190`. It validates submitted IR against `schema/ir.schema.json` and the primitive tables, and it builds plans from the IR. It swaps plans in with state adoption, crossfades, and beat or bar quantization. When the server is stopped, by the GUI editor's quit, Ctrl+C, or a `kill`, it fades the playing piece out over 50 ms before it closes the audio device, so the sound does not cut off.

```bash
build/bin/espresso-server [--port N] [--device NAME] [--input-device NAME]
                      [--sample-rate R] [--block-size B] [--inputs N] [--outputs N]
                      [--no-audio] [--verbose] [--play IR_FILE] [--root DIR]
                      [--buffer-memory MB] [--page-lan] [--page-port N]
                      [--threads N] [--worker-spin US]
build/bin/espresso-server --list-devices
```

`--list-devices` lists the audio devices that `--device` accepts. `--version` prints the server's version and the IR metadata version that the server accepts. A client's metadata version must match it.

| Option | Default | Effect |
|---|---|---|
| `--device NAME` | System default | Audio device, as listed by `--list-devices`. On Linux, a name that JACK does not list selects an ALSA device |
| `--input-device NAME` | The `--device` device, or the system's default input without `--device` | Audio input device, as listed by `--list-devices`, when the inputs come from another device than the outputs |
| `--sample-rate R` | `48000` | Requested sample rate. The device may choose another |
| `--block-size B` | `256` | Requested buffer size, in samples |
| `--inputs N`, `--outputs N` | `2`, `2` | Device channels. Without input permission, the server continues with no inputs. `--outputs 0` runs the engine on the device's clock and writes silence |
| `--no-audio` | Off | Runs the engine on a timer instead of a device. The timer's thread requests real-time scheduling, as a device's audio thread does. On Linux, this needs an rtprio limit ([Tune the Linux system](performance.md#tune-the-linux-system)). The server reports when the request is refused |
| `--verbose` | Off | Logs every protocol message except `/counters`. Also logs the OSC that pieces send and the socket's receive buffer size |
| `--play IR_FILE` | None | Plays an IR file at startup as plan −1, until a client swaps in another plan. `-` reads standard input |
| `--root DIR` | `.` | The project of `--play` or `--render`. The piece reads its samples and clips from it, and, with `--play`, its page files; the files the piece saves are written under it. Allowed only with `--play` or `--render`. Without `--play`, the server reads only the files its client sends with each piece, and the client writes the files the piece saves |
| `--buffer-memory MB` | `1024` | Limit on the memory used by the buffers that pieces declare, in MiB. The server refuses a plan that needs more, and the playing plan continues |
| `--threads N` | The number of physical cores the process may run on, up to 16 | Number of threads that run each block, including the audio thread, from 1 to 64. With more than one thread, workers run the plan's independent nodes alongside the audio thread. The output is the same at every thread count. The server warns when N exceeds the number of processors the process may use |
| `--worker-spin US` | `50` | How long a worker with no node to run spins before it sleeps, in microseconds, from 0 to 1000000. A longer spin wakes the worker sooner for the next block but uses more processor time |
| `--page-lan` | Off | Serves a project's pages on every network interface, not only `127.0.0.1`, to browsers that open the pairing link that the server prints. The traffic is plain HTTP, so use this option only on a trusted network |
| `--page-port N` | The project's | Serves the playing piece's page on port N in place of the port its project names. 0 takes a free port. The server prints `pages on port N`. Use it to run two pieces with the same page port, or a test beside the editor |

Buffers load WAV and AIFF (8-, 16-, 24-, and 32-bit integer, 32- and 64-bit float), FLAC, MP3, and Ogg Vorbis files. Each file is resampled to the server's sample rate. The server keeps the 16 most recently loaded files, so when a piece is resubmitted, the server decodes only the files that changed.

Numeric options take decimal numbers in these ranges: `--port` 1 to 65535, `--sample-rate` 8000 to 384000, `--block-size` 16 to 8192, `--inputs` and `--outputs` 0 to 64, `--seconds` 0 to 86400, `--buffer-memory` 1 to 1048576, `--threads` 1 to 64, and `--worker-spin` 0 to 1000000. All except `--sample-rate` and `--seconds` take whole numbers. Any other value, or an unknown option, makes the server exit with status 2.

The first SIGINT or SIGTERM shuts the server down cleanly. A second signal during shutdown makes the server exit immediately with status 130.

## Run without devices

Run the server without devices to test the client and the protocol on a machine without audio.

```bash
build/bin/espresso-server --no-audio [--port N] [--verbose]
```

The server runs the engine on a timer. It answers the client-server protocol as it does with devices.

## Seeds and determinism

Keep a seed to repeat a piece's random choices, or change it to hear another performance.

Every random generator in a piece, such as `noise`, `chance`, or the jitter of `grains`, is seeded from the project's seed and from its node's ID. The project's seed is `:seed` in `project.lisp`, or `--seed`. The seed is part of the IR. A render of the same IR and project files, with the same sample rate, block size, output count, length, `--events` file, and `--input` file, is therefore the same file, bit for bit, at every `--threads` count. The sample rate and block size count because feedback pipes delay by one block and events land at block boundaries. A live performance can differ from a render: its input arrives as played, and its device may choose another sample rate or block size. A different seed produces another performance of the same piece.

## Render offline

Render a piece to a WAV file without an audio device, or measure how long its nodes take.

```bash
build/bin/espresso-server --render piece.ir.json --out piece.wav [--seconds S] [--sample-rate R]
                      [--block-size B] [--outputs N] [--root DIR] [--buffer-memory MB] [--profile]
                      [--threads N] [--events FILE] [--input AUDIO_FILE]
```

The server plays an IR file without a device and writes a 32-bit float WAV file. `-` reads the IR from standard input. By default, the file is 10 seconds long, at 48 kHz, with 2 channels. `--seconds` must cover a piece's tail, which is otherwise cut off. Each `audio-out` limits its signal to its `:ceiling`, full scale by default, and the server clamps every output channel to full scale, so the file has no sample above full scale. [Seeds and determinism](#seeds-and-determinism) states when two renders are identical.

With `--profile`, the server prints to standard error the time the nodes took in their blocks. It prints the total time as a share of the audio's length, the time for each primitive type, and the ten slowest nodes by ID. With several threads, the total is the sum of the time on every thread.

With `--events`, the render plays a piece as if a page or an OSC controller sent it messages: it presses keys, turns knobs, and stomps footswitches at set times. Each line of the file is a JSON object with the time in seconds, the address, and optional arguments. Lines that start with `#` are comments:

```text
# Press middle C at 0.5 s, let it go at 1 s, and turn the echo's time to 0.4 s.
{"t": 0.5, "address": "/note", "args": [60, 100]}
{"t": 1.0, "address": "/note", "args": [60, 0]}
{"t": 0, "address": "/echo/time", "args": [0.4]}
```

A message goes to the piece's page port, or to the OSC port that a `"port"` field names. It reaches the piece before the first block that starts at or after its time. The piece's inputs open with its first block, so no message arrives before the second block, 5.3 ms in at the default block size. A message that no node reads, or one timed after the render's end, is reported, and the render exits with status 1. So does a file with a message that names no `"port"` when the piece has no page port.

A line can carry web data in place of a message, so a piece that reads a web source renders without the network. `"web"` names the URL, and `"data"` holds the JSON document that the URL would have sent: a response for `web-in`, an event's data for `web-stream`, or a message for `web-socket`. Every web node that reads that URL, of any of the three kinds, takes the document at its own `:fields`, as it takes what arrives from the network. A document larger than 1 MiB, which a web source refuses, is refused. For `web-stream`, `"event"` names the event (default `message`), and a node that reads another event passes it over. Web data that no node reads is reported as a message is:

```text
{"t": 0.5, "web": "https://stream.wikimedia.org/v2/stream/recentchange", "data": {"length": {"new": 1200}}}
```

With `--input`, the render plays an audio file into the piece's audio inputs, one channel of the file to each input, as a device would. The file is resampled to the render's rate and is silent after it ends. Without it, the inputs are silent.

[IR format](../ir.md) describes the IR.
