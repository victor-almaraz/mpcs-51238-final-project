;; autoband: a band of four instruments that plays loops of MIDI files.
;; A plucked bass, a synth pad, a synth lead, and a drum machine each play
;; the clip chosen from a bank of eight, through an effect chain of their
;; own into a master chain, at 112 BPM.
;;
;; Its page, drawn from the layout below, has five tabs. Bass, Pad, Lead,
;; and Drums each hold their instrument's panel and the pedals of its
;; chain, and go to Master. Master holds the master chain, the volume and
;; the level of the output it goes to, and the loops: a row for each instrument, a cell for each
;; of its eight slots. A press on a cell starts its clip on the next line
;; of a four-bar grid, the clip before playing until then; a press on the
;; playing cell, or a row's stop button, stops it there. A cell's Load
;; button saves a MIDI file into its slot, under clips/, so the next run
;; finds it. The bass, the pad, and the drums start on their first clip;
;; the lead waits to be started. make-clips.py, in examples/, writes the
;; starter clips, in E-flat major after Beach House: three progressions,
;; each in the same two slots of the bass, the pad, and the lead, so a
;; column plays one progression (slots 1-2 I-vi-ii-iii6, 3-4
;; IV-iii6-I-vi, 5-6 IV7-I/V-ii7-I), and four drum-machine patterns.
;; Without the page, the piece plays the first clips with the values
;; written here.

(import "std/instruments")
(import "std/effects")

(defpiece main ()
  (tempo 112bpm)
  (let ((bass  (make pluck :feedback 0.995 :damping 0.55 :level -6db))
        (pad   (make subtractive :attack 300ms :release 1.2s :cutoff 700hz :env-amount 1khz :level -20db))
        (lead  (make fm :ratio 3 :index 2 :attack 5ms :release 200ms :level -18db))
        (drums (make drum-kit))
        ;; The loops: a row of eight slots for each instrument's bank, in
        ;; clips/bass/, clips/pad/, clips/lead/, and clips/drums/.
        (bass-notes (clips "Bass" :initial 0))
        (pad-notes  (clips "Pad" :initial 0))
        (lead-notes (clips "Lead"))
        (drum-notes (clips "Drums" :initial 0))
        (bass-out (pipe :audio))
        (pad-out  (pipe :audio))
        (lead-out (pipe :audio))
        (drum-out (pipe :audio))
        (bus (pipe :audio :channels 2))
        (mastered (pipe :audio :channels 2))
        (loud (pipe :audio :channels 2))
        (clean (pipe :audio :channels 2))
        (out (pipe :audio :channels 2))
        (level (pipe :control))
        (volume (knob "Volume" :min -30db :max 6db :initial 0db)))
    ;; The panels draw the instruments' knobs before they play.
    (define bass-panel (synth-panel "Plucked bass" bass))
    (define pad-panel (synth-panel "Synth pad" pad))
    (define lead-panel (synth-panel "Synth lead" lead))
    (define drum-panel (synth-panel "Drum machine" drums))
    (play bass bass-notes bass-out)
    (play pad pad-notes pad-out)
    (play lead lead-notes lead-out)
    (play drums drum-notes drum-out)
    ;; Each instrument's chain into the bus; the master chain from it.
    (define bass-chain (chain bass-out bus (make overdrive :drive 2 :tone 2khz :level -4db :mix 0.7)))
    (define pad-chain (chain pad-out bus (make chorus) (make reverb :mix 0.4)))
    ;; 402 ms is three quarters of a beat at 112 BPM.
    (define lead-chain (chain lead-out bus (make echo :time 402ms :feedback 0.35 :mix 0.3)))
    (define drum-chain (chain drum-out bus (make reverb :size 0.6 :mix 0.12)))
    (define master (chain bus mastered (make overdrive :drive 1.5 :tone 6khz :level -3db :mix 0.3)))
    ;; The output: the master at its volume, under 20 Hz filtered out (the reverbs' and the strings' slow drift),
    ;; and a loud passage turned down rather than clipped.
    (gain :in mastered :amount volume :out loud)
    (biquad :in loud :mode :high-pass :freq 20hz :out clean)
    (limiter :in clean :out out)
    (audio-out :in out :channel 0)
    (smoother :in (mapper out (fn (x) (abs x))) :time 100ms :out level)
    (page (tab "Bass" bass-panel bass-chain)
          (tab "Pad" pad-panel pad-chain)
          (tab "Lead" lead-panel lead-chain)
          (tab "Drums" drum-panel drum-chain)
          (tab "Master" (panel "Loops" (section bass-notes pad-notes lead-notes drum-notes)) master
               (panel "Output" (section volume (meter "Level" (mapper level (fn (l) (quantize l 0.01))) :max 0.5
                                                      :orientation :vertical)))))))
