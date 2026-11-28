;; A piece with a knob that changes nothing, as hectodrone's "Wheel up" did
;; from the page: the control audit must flag it (local-docs/harness.md).

(module dead-knob)

(defpiece main ()
  (let ((out  (pipe :audio))
        (tone (knob "Tone" :min 200hz :max 2khz :initial 440hz))
        (dead (knob "Dead" :initial 0.5)))
    (sine-osc :freq tone :out out)
    (audio-out :in out :channel 0)
    (page (section "Controls" tone dead))))
