;; A piece at the sound audit's target: a sine on each side, 18 dB under
;; full scale (-18 LUFS), a little apart in pitch so the sides differ. The
;; sound audit must pass it (scripts/audit-sound.py).

(module level-piece)

(defpiece main ()
  (let ((left  (pipe :audio))
        (right (pipe :audio))
        (out   (pipe :audio :channels 2)))
    (sine-osc :freq 997hz :out left)
    (sine-osc :freq 1003hz :out right)
    (pan :in (mapper left (fn (x) (* x 0.1259))) :position -1 :out out)
    (pan :in (mapper right (fn (x) (* x 0.1259))) :position 1 :out out)
    (audio-out :in out :channel 0)))
