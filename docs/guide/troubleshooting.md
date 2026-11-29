# Troubleshooting

Use this chapter to find the cause of a problem from its symptom and to fix it. Each section starts with a symptom. Each entry under it gives a cause, any message that shows it, and the fix.

The editors show the client's and the server's messages in their consoles. The server also writes its errors and warnings to standard error.

## A piece does not compile

The console lists each error. If a piece is already playing, it continues to play unchanged. Each error shows the file, line, and column of the form that caused it, and the calls that led to it:

```text
main.lisp:8:15: sine-osc has no parameter or port :frequency
  called from main.lisp:5:1
```

```text
main.lisp:2:19: parameter :freq expects a frequency, got a time
```

Click the message in either editor to open the file at that location, then correct the form. [Errors](../language.md#errors) in the language reference describes the checks.

A piece that compiles can still have warnings. A warning reports a feedback loop that grows, a very large gain, a frequency that aliases, or a buffer with two writers. Warnings do not stop the piece ([Warnings](../language.md#warnings)).

## The editor does not connect to the server

The GUI editor's status bar shows `Not connected` or `espresso-server · No reply`, and a banner offers Retry. The terminal editor's console shows:

```text
server: not reachable at 127.0.0.1:57190; the editor connects when espresso-server starts
```

- **No server runs.** The GUI editor starts its own server. For the terminal editor, start a server first (`build/bin/espresso-server`). The terminal editor connects as soon as the server answers.
- **Another port.** The client and the server use port 57190 unless `--port` specifies another. Give both programs the same `--port`.
- **Another version.** A server built from different sources refuses the client. The console shows `server: metadata version mismatch: client X, server Y`. Build both programs from the same checkout. `espresso-server --version` prints the server's version and the metadata version it accepts. `espresso-client --version` prints the client's version.
- **The port is taken.** A second server cannot listen on the port that a first server uses. It reports `espresso-server: cannot listen on 127.0.0.1:57190: …`. Stop the first server, or give the second one a different `--port`.

## No sound

- **No device opens.** The server reports `espresso-server: cannot open an audio device: …` and exits. Run `espresso-server --list-devices` to list the devices. Select one with `--device NAME`, or run the server without a device with `--no-audio`.
- **An output muted itself.** An `audio-out` that receives infinite or NaN samples mutes itself until the next swap. The console reports the node: `server: node ID: non-finite audio samples; this output is muted until the next swap`. Correct the cause in the piece, such as a division by a signal that reaches 0 or a feedback loop that grows, and play it again.
- **No channel is written.** A piece produces sound only through its `audio-out` nodes. Each `audio-out` writes to the device outputs starting at its `:channel`, counted from 0. Check the plan in the status bar to see whether a plan is playing.
- **No input on macOS.** The server runs with no inputs when the terminal application lacks microphone permission. Grant the permission in System Settings › Privacy & Security › Microphone.

## Clicks, dropouts, and missed deadlines

The server counts missed deadlines and xruns, and measures each thread's load. A missed deadline is a block that the engine did not finish in time. An xrun is a gap that the device reported. The terminal editor's status bar shows the counts and the busiest thread's load. The GUI editor's status bar shows the busiest thread's load, and its server popover shows the counts.

- **A Debug build.** The default build type is Debug, which compiles the engine without optimization. Play heavy pieces from a Release build ([Installing](installing.md#build-espresso)).
- **No real-time scheduling.** The server reports `espresso-server: workers run without real-time priority (…)`, or `espresso-server: the no-audio timer runs without real-time priority (…)`. Give the user an rtprio limit ([Performance](performance.md#tune-the-linux-system)), or run with `--threads 1`.
- **ALSA in place of JACK.** The server reports `espresso-server: no JACK server (PipeWire's JACK) lists a device; using ALSA, whose audio thread runs without real-time priority`. Install PipeWire's JACK interface (`pipewire-jack`), or start a JACK server.
- **More threads than processors.** The server reports `espresso-server: --threads N exceeds the M processors this process may use`. Leave `--threads` at its default, or lower it.
- **A processor that sleeps.** The frequency governor and processor idle states delay the start of a block. Select the `performance` governor and make a CPU latency request ([Performance](performance.md#tune-the-linux-system)).

## A plan is refused

The playing piece continues to play, and the console shows:

```text
server: plan 2: the plan's buffers, frames, and spectral history need 1200 MB with those already playing; the server allows 1024 MB (--buffer-memory)
```

The server refuses a plan whose buffers would exceed its memory limit. Raise the limit with `--buffer-memory MB`, or shorten the piece's buffers.

## The page does not open

- **No page port.** A project has a page only when its `project.lisp` specifies a page port: `(project :page-port 8000)`. Add a page port, then play a piece of the project. The server serves the page only while a piece of the project plays.
- **The port is taken.** The server reports `espresso-server: cannot listen for pages on 127.0.0.1:8000: …`. Another program is using the port. Choose a different `:page-port`.
- **Another machine.** The page answers only `localhost` unless the server runs with `--page-lan`. With `--page-lan`, it answers only browsers that open the pairing link the server prints. Start the server with `--page-lan`, and open the pairing link on the other machine ([Inputs and outputs](io.md#pages)).

## A device of a piece does not open

- **Serial.** The console shows `server: cannot open serial device /dev/ttyACM0: …; add your user to the dialout group (uucp on some distributions) and log in again`. Add the user to the group and log in again. The server tries to open the device again every second, so a device that is plugged in later opens.
- **MIDI.** `midi-in` and `midi-out` select a device by its name. `:device` specifies a case-insensitive substring of the name, and an empty `:device` matches every device. Set `:device` to part of the device's name, or leave it empty.
- **Web data.** The console reports a failing request, stream, or socket at most once a second for each node, with the reason from libcurl. For HTTPS and WSS on Linux, check that the system's OpenSSL certificates are installed.
