;; grain-cloud: a cloud of grains over struck glass. One slow LFO moves
;; where the grains read, another how many start each second; each grain
;; is jittered in time and pitch, sometimes reversed, and spread across
;; the stereo field.
;;
;; Its page, drawn from the layout below, is the granulator's panel: the
;; scan's rate, center, and depth across the recording; the density's
;; rate, center, and depth, with the density it reaches; each grain's
;; length, jitter, pitch jitter, and reverse chance; and the spread, the
;; volume, and the level. Its screen (ui/script.js and ui/style.css) marks
;; where the grains read in the recording. Without the page, the knobs keep
;; the values written here.

(defpiece main ()
  (let ((glass   (buffer :file "samples/glass.wav"))
        (where   (pipe :control))
        (density (pipe :control))
        (cloud   (pipe :audio :channels 2))
        (even    (pipe :audio :channels 2))
        (out     (pipe :audio :channels 2))
        (level   (pipe :control))
        (scan-rate    (knob "Rate" :min 0.01hz :max 1hz :initial 0.05hz))
        (scan-center  (knob "Center" :max 3s :initial 1.5s))
        (scan-depth   (knob "Depth" :max 1.5s :initial 1.2s))
        (dense-rate   (knob "Rate" :min 0.01hz :max 2hz :initial 0.13hz))
        (dense-center (knob "Center" :min 1hz :max 100hz :initial 18hz))
        (dense-depth  (knob "Depth" :max 40hz :initial 12hz :scale :linear))
        (length       (knob "Length" :min 10ms :max 500ms :initial 150ms :scale :exp :size :big))
        (jitter       (knob "Time jitter" :max 300ms :initial 80ms))
        (pitch        (knob "Pitch jitter" :min 0st :max 4st :initial 0.3st))
        (reverse      (knob "Reverse" :initial 0.2 :unit :percent))
        (spread       (knob "Spread" :initial 0.8 :unit :percent))
        (volume       (knob "Volume" :min -30db :max 6db :initial 0db))
        (overlap      (pipe :control)))
    (lfo :shape :triangle :rate scan-rate :depth scan-depth :offset scan-center :out where)
    (lfo :shape :sine :rate dense-rate :depth dense-depth :offset dense-center :out density)
    (grains :buffer glass :position where :density density
            :duration length :jitter jitter :pitch-jitter pitch :reverse reverse
            :spread spread :out cloud)
    ;; Grains overlap density × length at a time and sum in power: past two, the cloud is turned down to match,
    ;; so it keeps its level as the grains thicken.
    (multiply :in [density length] :out overlap)
    (gain :in cloud :amount (mapper overlap (fn (o) (pow (max 1 (/ o 2)) -0.5))) :out even)
    (gain :in even :amount volume :out out)
    (audio-out :in out :channel 0)
    ;; Where the grains read, for the screen.
    (osc-out :port :page :address "/position" :value (mapper where (fn (w) (quantize w 0.01))))
    (smoother :in (mapper out (fn (x) (abs x))) :time 100ms :out level)
    (page
      (synth-panel "Grain cloud"
        (section "Scan" (screen "Glass" :span [9 3]) scan-rate scan-center scan-depth :columns 9)
        (section "Density"
                 (readout "Grains a second" (mapper density (fn (d) (quantize d 1))) :span [9 3])
                 dense-rate dense-center dense-depth
                 :columns 9)
        (section "Grains" length jitter pitch reverse :columns 10)
        (section "Output" spread volume
                 (meter "Level" (mapper level (fn (l) (quantize l 0.01))) :max 0.25 :orientation :vertical)))
      :accent "#b39dff")))
