;; freeze-pedal: a granular delay on audio input 1, frozen by the sustain
;; pedal or its page's footswitch. While frozen, the delay stops recording,
;; and its grains keep replaying what it heard 300 ms before, each up to
;; Jitter sooner, panned across the stereo field by Spread.
;;
;; Its page, drawn from the layout below, is the pedal: Mix, Density,
;; Grain, Jitter, and Spread knobs, a footswitch that freezes and releases
;; it, and an LED, its only indicator, lit while it is frozen. The sustain
;; pedal (MIDI controller 64) and the footswitch set one state, the later
;; one wins: pressing the sustain pedal freezes and releasing it lets go,
;; and the footswitch freezes or releases whatever the pedal did last.
;; Without the page, the knobs keep the values written here.

(import "std/effects")

(defpiece main ()
  (let ((in     (pipe :audio))
        (pedals (pipe :event))
        (sustain (pipe :control))
        (moved  (pipe :event))
        (frozen (footswitch "Hold" :address "/freeze/hold" :initial 0))
        (mix     (knob "Mix" :initial 0.5 :unit :percent))
        (density (knob "Density" :min 2hz :max 80hz :initial 25hz))
        (grain   (knob "Grain" :min 20ms :max 400ms :initial 120ms :scale :exp))
        (jitter  (knob "Jitter" :max 150ms :initial 40ms))
        (spread  (knob "Spread" :initial 0.6 :unit :percent))
        (out    (pipe :audio :channels 2)))
    (audio-in :channel 0 :out in)
    (midi-in :device "" :out pedals)
    (control-change :in pedals :cc 64 :out sustain)
    ;; One frozen state, which the footswitch and the sustain pedal both
    ;; write, each only when it moves, so the later one holds: the pedal
    ;; going down freezes and coming up releases.
    (threshold :in sustain :level 0.5 :direction :both :out moved)
    (sample-and-hold :trigger moved :in (mapper sustain (fn (x) (round x))) :out frozen)
    ;; The pedal's changes go to the page's footswitch, so its next press
    ;; changes the state from where the pedal left it.
    (osc-out :port :page :address "/freeze/hold" :value frozen)
    (process (make granular-delay :time 300ms
                   :density density
                   :duration grain
                   :jitter jitter
                   :spread spread
                   :mix mix
                   :record (mapper frozen (fn (x) (- 1 (round x)))))
             in out)
    (audio-out :in out :channel 0)
    (page (pedal "Freeze" mix density grain jitter spread
                 (lamp "Frozen" (mapper frozen (fn (x) (round x))))
                 frozen))))
