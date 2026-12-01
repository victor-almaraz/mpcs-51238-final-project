;; hectodrone for any MIDI keyboard: four voices of one hundred
;; oscillators, their detuning on the pitch-bend wheel and their filter on
;; the modulation wheel, in a reverb.
;;
;; Its page, drawn from the layout below, is the synthesizer's panel above
;; a reverb pedal. The panel holds the detuning, which adds to the pitch
;; bend; the filter's cutoff, the brightness, which adds to the modulation
;; wheel, and the resonance; the envelope; the volume; the output's level; and a keyboard
;; that plays the voices as the MIDI keyboard does. The pedal, the chain's,
;; holds the reverb's size, damping, and mix and a footswitch that switches it off; the
;; reverb runs on both sides of the instrument at once. Its screen
;; (ui/script.js and ui/style.css) draws the hundred oscillators' detuning.
;; Without the page, the knobs keep the values written here.

(module main)

(import "std/effects")
(import "hectodrone")

(defpiece main ()
  (let ((notes  (keys "Keys" :low 36 :high 84 :address "/note"))
        (left   (pipe :audio))
        (right  (pipe :audio))
        (dry    (pipe :audio :channels 2))
        (master (pipe :audio :channels 2))
        (level  (pipe :control))
        (detune    (knob "Detune" :min -1 :max 1 :initial 0 :size :big))
        (darkest   (knob "Cutoff" :min 40hz :max 4khz :initial 800hz))
        (brightness (knob "Brightness" :initial 0 :unit :percent))
        (resonance (knob "Resonance" :initial 0.2 :unit :percent))
        (attack    (knob "Attack" :min 1ms :max 4s :initial 10ms :scale :exp))
        (decay     (knob "Decay" :min 10ms :max 8s :initial 1s :scale :exp))
        (sustain   (knob "Sustain" :initial 0.8 :unit :percent))
        (release   (knob "Release" :min 10ms :max 8s :initial 400ms :scale :exp))
        (volume    (knob "Volume" :min -30db :max 6db :initial 0db))
        (reverbed  (pipe :audio :channels 2)))
    ;; The MIDI keyboard's notes join the page keyboard's.
    (midi-in :device "" :out notes)
    (play (make hectodrone
                :detune detune :darkest darkest :brightness brightness :resonance resonance
                :attack attack :decay decay :sustain sustain :release release :level volume)
          notes [left right])
    ;; The two sides as one pipe of two channels, through the reverb.
    (pan :in left :position -1 :out dry)
    (pan :in right :position 1 :out dry)
    (define board (chain dry reverbed (make reverb :size 0.9 :damping 0.2 :mix 0.3)))
    ;; Four loud voices of a hundred oscillators turned down rather than clipped.
    (limiter :in reverbed :out master)
    (audio-out :in master :channel 0)
    ;; The panel's meter: the left channel's level.
    (smoother :in (mapper master (fn (x) (abs x))) :time 100ms :out level)
    (page
      (synth-panel "hectodrone"
        (section "Oscillators" (screen "Spread" :span [8 4]) detune :columns 12)
        (section "Filter" darkest brightness resonance)
        (section "Envelope" attack decay sustain release)
        (section "Output" volume
                 (meter "Level" (mapper level (fn (l) (quantize l 0.01))) :max 0.25 :orientation :vertical))
        notes)
      board
      :accent "#ff8a3d")))
