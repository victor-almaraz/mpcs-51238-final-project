;; The layout audit's worst case for pages (scripts/audit-layout.py): every
;; page control and group, with labels, options, and values as long as a
;; user's own pieces give them. It plays one quiet tone.

(module main)

(defpiece main ()
  (let ((tone     (pipe :audio))
        (out      (pipe :audio))
        (level    (pipe :control))
        (cutoff   (knob "Cutoff frequency of the second filter stage" :min 20hz :max 20khz :initial 800hz))
        (resonant (knob "Resonance" :initial 0.3 :unit :percent :size :big))
        (mix      (slider "Wet and dry mix of the long reverb tail" :initial 0.3))
        (tall     (slider "Vertical slider with a long label" :orientation :vertical))
        (hold     (toggle "Hold every note until the next chord"))
        (tap      (button "Tap the tempo for the delay lines"))
        (wave     (select "Oscillator waveform for the lead voice" :options ["Sine" "Band-limited sawtooth" "Pulse with a narrow width" "Wavetable morph"]))
        (pad      (xy "Pad that moves the filter and the pan"))
        (notes    (keys "Keyboard of the long-named instrument"))
        (loops    (clips "Loops of a bank with a long name"))
        (bypass   (footswitch "Engage or bypass the long effect"))
        (bar      (drawbar "Sixteen-foot drawbar"))
        (volume   (knob "Volume" :max 0db :initial -24db)))
    (sine-osc :freq 220hz :out tone)
    (gain :in tone :amount volume :out out)
    (audio-out :in out :channel 0)
    (smoother :in (mapper out (fn (x) (abs x))) :time 100ms :out level)
    (page
      (tab "First tab with a long descriptive name"
        (panel "A panel whose header is a long sentence of words"
          (section "Section with a long name for its controls" cutoff resonant mix tall)
          (section "Switches and choices of many kinds" hold tap wave bar)
          (section "Displays of long values" (meter "Output level of the long chain" level :max 0.5)
                   (lamp "Lit while the long effect holds" level)
                   (readout "Frequency of the second oscillator" (mapper cutoff (fn (c) (* c 123.456))) :unit :hz))))
      (tab "Second tab"
        (synth-panel "A synthesizer with a long model name"
          (section "Performance controls with long names" pad notes)
          :maker "A maker with a long name")
        (pedalboard "A pedalboard of long-named pedals"
          (pedal "An effect pedal with a long name" volume bypass)))
      (tab "Loops and screens"
        (panel "Loops" (section loops))
        (panel "Screen" (section (screen "A screen with a long label" :span [11 4])))))))
