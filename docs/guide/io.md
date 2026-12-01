# Inputs and outputs

This chapter shows how to prepare the machine for each kind of input and output, so that a piece can reach its devices, programs, and web endpoints.

A piece reads from and writes to the outside world through its sources and sinks. These are audio and MIDI devices, OSC over UDP, serial devices, web endpoints, and the piece's page. The [language reference](../language.md) describes each primitive and its parameters.

## Audio

Choose the audio device and check that the server opened it with real-time priority.

The server opens one audio device at startup. The device is the system's default, or the device that `--device NAME` specifies. Its inputs come from the device that `--input-device NAME` specifies; without it, from the `--device` device, or from the system's default input when no `--device` is given. The input device must be of the same type (JACK, ALSA, CoreAudio) as the output device. When the inputs cannot be opened, for example because the output device has none, the server reports this and runs without inputs. The server requests the sample rate, block size, and channel counts that its options set ([Playing](playing.md#the-server)). `espresso-server --list-devices` lists the devices of each type. The line that the server prints at startup shows the type and the device it opened, and the input device when it is another.

On Linux, the server opens its audio device through JACK, using either PipeWire's JACK interface (`pipewire-jack`) or a JACK server. JACK runs the device callback on a real-time thread. When no JACK server lists a device, the server reports this and opens the device through ALSA instead. ALSA's callback thread runs without real-time priority. A `--device` name that JACK does not list selects an ALSA device. JACK and PipeWire list the server as the client `espresso-server`, so `pw-top` shows its load and xruns.

On macOS, the server uses Core Audio. Audio input needs microphone permission for the application that started the server: Espresso, or the terminal for a server started from one (System Settings › Privacy & Security › Microphone). Without this permission, the server runs with no inputs.

`audio-in` reads device inputs into its pipe, and `audio-out` writes its pipe to device outputs. Each channel of the pipe uses one device channel, starting at `:channel`. Channels are counted from 0, so a stereo pipe on `:channel 0` plays on outputs 0 and 1. Every `audio-out` limits its signal to its `:ceiling`, which is full scale by default. If an `audio-out` receives infinite or NaN samples, it mutes itself and reports the node in the editor's console.

## MIDI

Select MIDI devices by name. They can be plugged in while a piece plays.

`midi-in` and `midi-out` select a device by its name. `:device` specifies a case-insensitive substring of the name, and an empty `:device` matches every device. The server checks for new MIDI devices every 2 seconds, so a keyboard plugged in while a piece plays is heard within 2 seconds.

## OSC

Use OSC to connect a piece to another program on the same machine.

`osc-in` and `osc-out` receive and send OSC over UDP on `127.0.0.1`, on the ports that a piece specifies. Another program, such as a controller application, communicates with a piece through them. `osc-in` does not unpack OSC bundles, such as the timestamped bundles that TidalCycles sends: no message inside a bundle reaches an `:address` or the `:value` output. An `osc-in` without `:address` passes a bundle on, unchanged, as one event of `:out`. Its default port, 57120, is also SuperCollider's language port, so give `osc-in` another `:port` when sclang runs on the same machine.

## Serial devices

Give the user access to serial devices so that a piece can read and write them.

`serial-in` and `serial-out` open the serial devices that pieces specify. The server rescans for these devices every second and opens a device again when it is reconnected. On Linux, opening `/dev/ttyACM*` or `/dev/ttyUSB*` requires membership in the `dialout` group (`uucp` on some distributions). Log in again after joining the group. [Serial devices](../language.md#serial-devices) in the language reference describes the line formats.

## Web data

Connect a piece to web endpoints over HTTP, HTTPS, and WebSocket.

`web-in`, `web-stream`, `web-socket`, and `web-out` connect to HTTP, HTTPS, WS, and WSS endpoints through libcurl. On Linux, TLS and its certificates come from the system's OpenSSL. On macOS, certificates are checked against the system's trust store. Failures appear in the editor's console, at most once a second for each node. [Web data](../language.md#web-data) in the language reference describes polling, streams, and requests.

## Pages

Serve a page to control a piece from a browser, on this machine or on a trusted network.

A project has a page when its `project.lisp` contains `:page-port P`. While the piece plays, the server serves the page at `http://localhost:P/`. The server draws the page from the controls and layout that the piece declares. If the project has its own `ui/index.html`, the server serves that file instead, along with the rest of `ui/`.

The server carries OSC between its pages and the piece in three ways: `POST /osc`, server-sent events on `GET /osc`, and a WebSocket on `/osc`. Pages load two scripts:

- `/espresso.js` provides `espresso.send`, `espresso.on`, `espresso.onOpen`, and `espresso.onClose`.
- `/espresso-ui.js` provides page controls bound to the piece's addresses: knobs, sliders, toggles, buttons, lists, a keyboard, an xy pad, footswitches, drawbars, clip rows, meters, lamps, and readouts.

[Pages](../language.md#pages) lists the routes of the page port, including the routes of the clip banks.

The page listener answers only requests addressed to its own host names, and it accepts messages only from its own pages. With `--page-lan`, the server also answers other machines on the network, such as a phone, that open the pairing link it prints. This traffic, including the pairing token, is plain HTTP without encryption, so use `--page-lan` only on a trusted network.
