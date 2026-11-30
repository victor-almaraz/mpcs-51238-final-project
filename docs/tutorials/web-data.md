# Live web data

The finished piece plays the weather in Chicago. You hear a sine tone whose pitch follows the temperature and a pink noise whose level follows the wind. A page shows the readings, and plucked notes sound for each edit to a Wikimedia wiki.

The tutorial builds the piece in four stages: a tone from one field, a noise from a second field, a page, and an event stream. It assumes the project and page of [A first piece](../guide/first-piece.md) and a network connection.

## Poll an endpoint

This stage plays a sine tone whose pitch follows the temperature in Chicago. The tone plays 110 Hz at -20 °C and 880 Hz at 40 °C, one octave higher for every 20 degrees.

Open-Meteo answers a forecast request with a JSON document. Its current conditions need no API key. Create a folder `weather` that contains `main.lisp`:

```lisp
;; The temperature in Chicago as the pitch of a sine.

(module main)

(define forecast
  "https://api.open-meteo.com/v1/forecast?latitude=41.88&longitude=-87.63&current=temperature_2m,wind_speed_10m")

(defpiece main ()
  (let ((temp   (pipe :control))
        (warmth (pipe :control))
        (tone   (pipe :audio))
        (out    (pipe :audio)))
    (web-in :url forecast :every 60s :fields ["/current/temperature_2m"] :value temp)
    (smoother :in temp :time 2s :out warmth)
    (sine-osc :freq (mapper warmth (fn (t) (scale-exp t -20 40 110hz 880hz))) :out tone)
    (gain :in tone :amount -18db :out out)
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)))
```

- `web-in` requests `forecast` when the piece starts. It then repeats the request every 60 s of wall-clock time, counted from the start of the previous request. If a request falls due while the previous one is still running, it is skipped. `:every` takes a time from 100 ms to 3600 s. A beat value is an error.
- `:fields` contains JSON Pointers into the response. Field 0, `/current/temperature_2m`, sets channel 0 of `temp`, the control pipe passed to `:value`. If a field is absent or does not contain a number, the pipe stays unchanged.
- `smoother` follows `temp` along an exponential curve with the time constant `:time`. A new reading therefore moves the pitch over a few seconds instead of jumping to it.
- `scale-exp`, in the mapper, converts degrees Celsius to a frequency. It maps -20 to 40 degrees onto 110 Hz to 880 Hz, which is one octave for every 20 degrees.

Play the piece. Until the first response arrives, `temp` contains 0 and you hear 220 Hz. When a request fails, the console shows `server: <what failed>` with the number of failures since the last report. Each node reports at most once a second. An offline render makes no requests, so `temp` keeps its initial value unless `--events` gives the render web data ([Playing](../guide/playing.md)).

## Read a second field

This stage adds a pink noise whose level follows the wind speed. The noise is silent when the air is calm and reaches its full level at 60 km/h.

The same document contains the wind speed in km/h. Add a second `web-in` for it, and a pink noise whose level follows it:

```lisp
;; The temperature in Chicago as the pitch of a sine, the wind as a noise.

(module main)

(define forecast
  "https://api.open-meteo.com/v1/forecast?latitude=41.88&longitude=-87.63&current=temperature_2m,wind_speed_10m")

(defpiece main ()
  (let ((temp   (pipe :control))
        (wind   (pipe :control))
        (warmth (pipe :control))
        (gusts  (pipe :control))
        (tone   (pipe :audio))
        (air    (pipe :audio))
        (mix    (pipe :audio))
        (out    (pipe :audio)))
    (web-in :url forecast :every 60s :fields ["/current/temperature_2m"] :value temp)
    (web-in :url forecast :every 60s :fields ["/current/wind_speed_10m"] :value wind)
    (smoother :in temp :time 2s :out warmth)
    (smoother :in wind :time 2s :out gusts)

    ;; The tone: 110 Hz at -20 degrees, doubling every 20 degrees.
    (sine-osc :freq (mapper warmth (fn (t) (scale-exp t -20 40 110hz 880hz))) :out tone)
    (gain :in tone :amount -6db :out mix)

    ;; The wind: pink noise, silent when calm, 0.8 at 60 km/h and above.
    (noise :color :pink :out air)
    (gain :in air :amount (mapper gusts (fn (w) (clamp (scale w 0 60 0 0.8) 0 0.8))) :out mix)

    (gain :in mix :amount -12db :out out)
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)))
```

- The two `web-in` nodes request the same URL with the same headers and interval, so they share each request. The piece makes one request a minute, and each node reads its own field from the response. A single node with two fields and a two-channel pipe reads the same values. That node uses `(pipe :control :channels 2)` and `:fields ["/current/temperature_2m" "/current/wind_speed_10m"]`.
- `scale`, in the noise's mapper, maps 0 to 60 km/h onto a linear amplitude of 0 to 0.8. `clamp` keeps the result within that range, so a wind above 60 km/h plays at 0.8.
- `mix` is an audio pipe whose writers sum. Both sounds write to it, and a final `gain` sets the level of the sum.

Play the piece. Until the first response arrives, `wind` contains 0 and the noise is silent.

## Add a page

This stage adds a page that shows the temperature, the wind, the pitch, and the noise level as they arrive. The page also contains a volume knob.

A project has a page when its `project.lisp` specifies a port for it. Add `project.lisp` to `weather`:

```lisp
(project :name "weather" :page-port 8000)
```

and replace `main.lisp` with:

```lisp
;; The weather in Chicago as a tone and a wind, with its figures on a page.

(module main)

(define forecast
  "https://api.open-meteo.com/v1/forecast?latitude=41.88&longitude=-87.63&current=temperature_2m,wind_speed_10m")

(defpiece main ()
  (let ((temp   (pipe :control))
        (wind   (pipe :control))
        (warmth (pipe :control))
        (gusts  (pipe :control))
        (tone   (pipe :audio))
        (air    (pipe :audio))
        (mix    (pipe :audio))
        (out    (pipe :audio))
        (volume (knob "Volume" :min -60db :max 0db :initial -18db)))
    (web-in :url forecast :every 60s :fields ["/current/temperature_2m"] :value temp)
    (web-in :url forecast :every 60s :fields ["/current/wind_speed_10m"] :value wind)
    (smoother :in temp :time 2s :out warmth)
    (smoother :in wind :time 2s :out gusts)

    (define pitch (mapper warmth (fn (t) (scale-exp t -20 40 110hz 880hz))))
    (sine-osc :freq pitch :out tone)
    (gain :in tone :amount -6db :out mix)

    (define blowing (mapper gusts (fn (w) (clamp (scale w 0 60 0 0.8) 0 0.8))))
    (noise :color :pink :out air)
    (gain :in air :amount blowing :out mix)

    (gain :in mix :amount volume :out out)
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)

    (page
      (panel "WEATHER"
        (section "Chicago"
                 (readout "Temperature" (mapper warmth (fn (t) (quantize t 0.1))))
                 (readout "Wind" (mapper gusts (fn (w) (quantize w 0.1)))))
        (section "Sound"
                 (readout "Pitch" (mapper pitch (fn (p) (quantize p 1hz))) :unit :hz)
                 (meter "Air" blowing :max 0.8 :hold 0))
        (section "Output" volume)))))
```

- `knob` adds a volume control to the page and returns a control pipe. The pipe replaces the constant `-12db`. Until the page sends a value, the pipe contains the `:initial` value, -18 dB.
- `define` binds the two mappers, `pitch` and `blowing`, so that the sound and the displays read the same pipes.
- `readout` shows a pipe as text. Without a unit, it shows a number with 3 significant digits. `:unit :hz` shows the pitch in Hz or kHz.
- `meter` shows a pipe as a bar. `:hold 0` makes the meter follow the level without a peak line.
- `readout` and `meter` each add the `osc-out` that sends their pipe to the page.
- `quantize` rounds the temperature and the wind to a tenth, and the pitch to 1 Hz, before they are shown.
- `page` lays out one panel with three sections. The address of each control and display is its section's label followed by its own label: `/chicago/temperature`, `/chicago/wind`, `/sound/pitch`, `/sound/air`, and `/output/volume`.

Play the piece. The page is at `http://localhost:8000/`, and the GUI editor shows it in a tab named "Page · weather".

## Play an event stream

This stage adds a plucked note for each edit to any Wikimedia wiki. An edit to a stub plays softly, and an edit to a long article plays at full velocity.

A stream delivers data as it happens, instead of on a schedule. `web-stream` keeps a server-sent event stream open and reads each message as a JSON document. Wikimedia's recent changes stream sends a message for each edit to any Wikimedia wiki. Add a plucked note for each edit:

```lisp
;; The weather in Chicago as a tone and a wind, and Wikimedia's edits as
;; plucked notes over them.

(module main)

(import "std/instruments")

(define forecast
  "https://api.open-meteo.com/v1/forecast?latitude=41.88&longitude=-87.63&current=temperature_2m,wind_speed_10m")

(defpiece main ()
  (let ((temp   (pipe :control))
        (wind   (pipe :control))
        (warmth (pipe :control))
        (gusts  (pipe :control))
        (edits  (pipe :event))
        (size   (pipe :control))
        (step   (pipe :control))
        (notes  (pipe :event))
        (tone   (pipe :audio))
        (air    (pipe :audio))
        (mix    (pipe :audio))
        (out    (pipe :audio))
        (volume (knob "Volume" :min -60db :max 0db :initial -18db)))
    (web-in :url forecast :every 60s :fields ["/current/temperature_2m"] :value temp)
    (web-in :url forecast :every 60s :fields ["/current/wind_speed_10m"] :value wind)
    (smoother :in temp :time 2s :out warmth)
    (smoother :in wind :time 2s :out gusts)

    (define pitch (mapper warmth (fn (t) (scale-exp t -20 40 110hz 880hz))))
    (sine-osc :freq pitch :out tone)
    (gain :in tone :amount -6db :out mix)

    (define blowing (mapper gusts (fn (w) (clamp (scale w 0 60 0 0.8) 0 0.8))))
    (noise :color :pink :out air)
    (gain :in air :amount blowing :out mix)

    ;; The edits: an event for each edit that gives the page's new length.
    (web-stream :url "https://stream.wikimedia.org/v2/stream/recentchange"
                :headers ["User-Agent: espresso-weather-tutorial"]
                :fields ["/length/new"] :value size :out edits)
    (sequencer :in edits :values [57 60 62 64 67 69 72] :order :random :out step)
    (define velocity (mapper size (fn (n) (clamp (scale (log (+ n 1)) 4 12 0.15 1) 0.15 1))))
    (trigger-notes :in edits :pitch step :velocity velocity :length 120ms :out notes)
    (play (make pluck :voices 8 :level -12db) notes mix)

    (gain :in mix :amount volume :out out)
    (audio-out :in out :channel 0)
    (audio-out :in out :channel 1)

    (page
      (panel "WEATHER"
        (section "Chicago"
                 (readout "Temperature" (mapper warmth (fn (t) (quantize t 0.1))))
                 (readout "Wind" (mapper gusts (fn (w) (quantize w 0.1)))))
        (section "Sound"
                 (readout "Pitch" (mapper pitch (fn (p) (quantize p 1hz))) :unit :hz)
                 (meter "Air" blowing :max 0.8 :hold 0))
        (section "Output" volume)))))
```

- Field 0, `/length/new`, is the edited page's new length in bytes. Each message that contains this field sets `size` and sends a value event on `edits`. A message without the field, such as a log entry, sends no event and plays nothing. Without `:fields`, a stream reads each whole document as one number, so a stream of JSON objects sends no events.
- `sequencer` picks a note of a pentatonic scale at each event.
- `trigger-notes` turns each event into a 120 ms note at that pitch. The velocity mapper scales the logarithm of the length, so a stub plays softly and a long article plays at full velocity.
- `play` plays the notes on a `pluck` instrument from `std/instruments` into `mix`, alongside the tone and the noise.
- `:headers` contains the `User-Agent` header. Wikimedia asks clients to identify themselves in this header. Add contact details to it before you share a piece that uses the stream. Header values are part of the IR, so anyone who can read the IR, or the file that writes it, can read the header.

Play the piece. When a stream closes or fails, it reconnects after 3 s, or after the stream's own retry time. The delay doubles while failures repeat, up to 60 s. On reconnecting, the stream sends the last event ID it received.

## Next

- [Web data](../language.md#web-data) in the language reference describes `web-socket`, which reads a WebSocket, and `web-out`, which sends requests from a piece.
- [Inputs and outputs](../guide/io.md#web-data) describes what web sources and sinks need from the machine.
- [Primitives](../reference/primitives.md) lists every parameter of `web-in`, `web-stream`, `smoother`, and `noise`, with their ranges and defaults.
- The examples `weather` and `edits`, in `examples/`, are complete versions of these pieces. Each has its own screen, drawn by `ui/script.js`.
