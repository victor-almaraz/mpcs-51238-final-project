;; spectral-audioscape: a generative audioscape. One head loops a short
;; FM piano arpeggio from a buffer into a spectral delay of eight bands, each
;; band with its own delay and feedback. The delay's output, with the
;; arpeggio itself 10 dB under it, passes a spectral freeze, which a coin
;; toss turns on and off from time to time, and a reverb.
;;
;; Its page, drawn from the layout below, is a pedalboard of the chain:
;; the loop, with the head's speed; the spectral delay, with the bands' Q
;; and damping, and for each band a delay-time knob over a feedback
;; slider; the freeze, with the coin's chance, a footswitch that turns it
;; on and off, and an LED, its only indicator, lit while it holds; and the
;; reverb, with its mix and tone. The footswitch and the coin set one
;; state, the later one wins: a press freezes or releases whatever the coin
;; did last. A panel below the board holds the volume and the level.
;; Without the page, the controls keep the values written here.

(import "std/effects")

;; The beats from the piece's start before the coin may freeze it.
(define warm-up 16)

;; The arpeggio's length, which the head sweeps once a loop.
(define loop-length 6)

;; The eight bands, two thirds of an octave apart: each band's center,
;; starting delay and feedback, the label of its feedback slider, and
;; the name in its controls' addresses (/spectral/NAME). The
;; delays, from 0.5 to 5 s, and the feedback, from 0.3 to 0.8, were drawn
;; at random once; the page's knobs and sliders move them.
(define bands
  [[250hz 4751ms 0.52 "250" "250"] [400hz 2826ms 0.63 "400" "400"] [630hz 3082ms 0.30 "630" "630"]
   [1000hz 2761ms 0.33 "1k" "1k"] [1600hz 2112ms 0.40 "1.6k" "1-6k"] [2500hz 4591ms 0.51 "2.5k" "2-5k"]
   [4000hz 1870ms 0.49 "4k" "4k"] [6300hz 3920ms 0.49 "6.3k" "6-3k"]])

;; A band's delay-time knob, at /spectral/NAME/time, from 0.5 to 5 s.
(define (delay-knob band)
  (knob "Time" :min 0.5s :max 5s :initial (nth band 1) :scale :exp
        :address (string-append "/spectral/" (nth band 4) "/time")))

(defpiece main ()
  (let ((arpeggio (buffer :file "samples/arpeggio.wav"))
        (at       (pipe :control))
        (head     (pipe :audio))
        (delayed  (pipe :audio))
        (held     (pipe :audio))
        (room     (pipe :audio :channels 2))
        (loud     (pipe :audio :channels 2))
        (out      (pipe :audio :channels 2))
        (slow     (pipe :event))
        (flip     (pipe :event))
        (frozen   (footswitch "Hold" :address "/freeze/hold" :initial 0))
        (was      (pipe :control :feedback #t))
        (armed    (pipe :control))
        (beats    (pipe :event))
        (speed    (knob "Speed" :min (/ 0.25 loop-length) :max (/ 2 loop-length) :initial (/ 1 loop-length)
                        :scale :exp))
        (q        (knob "Q" :min 0.5 :max 10 :initial 2 :scale :exp))
        (darkness (knob "Damping" :initial 0 :unit :percent))
        (odds     (knob "Chance" :initial 0.5 :unit :percent))
        (mix      (knob "Mix" :initial 0.4 :unit :percent))
        (tone     (knob "Tone" :initial 0.2 :unit :percent))
        (volume   (knob "Volume" :min -30db :max 6db :initial -4db))
        (times    (map delay-knob bands))
        (feedback (map (fn (band) (slider (nth band 3) :max 0.95 :initial (nth band 2) :unit :percent
                                          :orientation :vertical :span [3 6]))
                       bands))
        (level    (pipe :control)))
    ;; The head: a saw from 0 to the arpeggio's end, once a loop.
    (lfo :shape :saw :rate speed :depth (/ loop-length 2) :offset (/ loop-length 2) :out at)
    (buffer-read :buffer arpeggio :position at :out head)
    ;; The spectral delay: each band of the head through a feedback delay
    ;; of its own, summed. A delay time eases over 100 ms, so a turned knob
    ;; glides in pitch, as a tape delay does, and does not click.
    (map (fn (i)
           (let ((band (nth bands i)) (part (pipe :audio)) (time (pipe :control)))
             (svf :in head :mode :band :cutoff (nth band 0) :q q :out part)
             (smoother :in (nth times i) :time 100ms :out time)
             (comb :in part :time time :max-time 5s :feedback (nth feedback i)
                   :damping darkness :out delayed)))
         (range (length bands)))
    ;; The arpeggio itself, 10 dB under the echoes, so the piece sounds from its first moment.
    (gain :in head :amount -10db :out delayed)
    ;; One freeze state, starting off, that the footswitch and the coin
    ;; both write, each only when it acts, so the later one holds: a press
    ;; sets the state to the switch's new position, and every 16 beats a
    ;; coin toss turns the state over, from wherever it stands. The coin
    ;; waits out a warm-up of warm-up beats from the piece's start, while
    ;; the echoes build, so the freeze never holds the near silence of the
    ;; first moments; the footswitch works from the start.
    (metro :every 16beat :out slow)
    (chance :in slow :probability odds :out flip)
    (metro :every 1beat :out beats)
    (sequencer :in beats :values (map (fn (i) (if (< i warm-up) 0 1)) (range (+ warm-up 1)))
               :order :once :out armed)
    (add :in frozen :out was)
    (sample-and-hold :trigger flip
                     :in (mapper was (fn (x) (+ x (* armed (- 1 (* 2 (round x)))))))
                     :out frozen)
    ;; The coin's changes go to the page's footswitch, so its next press
    ;; turns the state over from where the coin left it.
    (osc-out :port :page :address "/freeze/hold" :value frozen)
    (process (make freeze :hold frozen :fade 2s :size 4096) delayed held)
    (process (make reverb :size 0.9 :mix mix :damping tone) held room)
    ;; The bands' echoes pile up to peaks near full scale: the limiter turns them down rather than clipping them.
    (gain :in room :amount volume :out loud)
    (limiter :in loud :out out)
    (audio-out :in out :channel 0)
    (smoother :in (mapper loud (fn (x) (abs x))) :time 100ms :out level)
    ;; The spectral delay's and the reverb's LEDs follow the level; the
    ;; freeze's is lit while it holds.
    (define shown (mapper level (fn (l) (quantize l 0.01))))
    (page
      (pedalboard
        (pedal "Loop" speed)
        ;; Each band's delay-time knob over its feedback slider, four bands
        ;; a row, then the bands' Q and damping.
        (pedal "Spectral"
               (map (fn (i) (nth times i)) [0 1 2 3]) (map (fn (i) (nth feedback i)) [0 1 2 3])
               (map (fn (i) (nth times i)) [4 5 6 7]) (map (fn (i) (nth feedback i)) [4 5 6 7])
               q darkness
               (lamp "Level" shown :max 0.3))
        (pedal "Freeze" odds (lamp "Frozen" frozen) frozen)
        (pedal "Reverb" mix tone (lamp "Level" shown :max 0.3)))
      (panel "Out" (section volume (meter "Level" shown :max 0.5 :orientation :vertical))))))
