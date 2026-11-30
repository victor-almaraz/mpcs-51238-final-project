;; A piece driven past full scale, as sampler-keys' loud chords were: the
;; sound audit must flag it (scripts/audit-sound.py).

(module hot-piece)

(defpiece main ()
  (let ((tone (pipe :audio))
        (out  (pipe :audio :channels 2)))
    (sine-osc :freq 220hz :out tone)
    (gain :in tone :amount 2 :out out)
    (audio-out :in out :channel 0)))
