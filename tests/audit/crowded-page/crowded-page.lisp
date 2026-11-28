;; A fixture for the page audit (scripts/audit-pages.py): its own page,
;; ui/index.html, has the fault the audit must catch.

(module crowded-page)

(defpiece main ()
  (let ((out (pipe :audio))
        (a   (knob "A" :min 200hz :max 2khz :initial 440hz))
        (b   (knob "B" :max 0db :initial -12db)))
    (sine-osc :freq a :out out)
    (audio-out :in (mapper out (fn (x) (* x b))) :channel 0)
    (page (section "Controls" a b))))
