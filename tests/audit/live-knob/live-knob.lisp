;; A piece whose every knob changes the sound: the control audit must pass it.

(module live-knob)

(defpiece main ()
  (let ((osc  (pipe :audio))
        (out  (pipe :audio))
        (tone (knob "Tone" :min 200hz :max 2khz :initial 440hz))
        (level (knob "Level" :max 0db :initial -12db)))
    (sine-osc :freq tone :out osc)
    (gain :in osc :amount level :out out)
    (audio-out :in out :channel 0)
    (page (section "Controls" tone level))))
