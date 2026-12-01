;; Effects built from primitives (interpreter.md §7). Each is a class
;; whose process method writes its wet signal; an :around method on
;; effect mixes it with the dry signal. An effect runs as many channels as
;; the pipe it writes: its inner pipes take that pipe's channel count.

(module effects (export stomp chain))

(import "std/modulators")

;; Every effect: how much of its output is wet, from 0 (dry) to 1. Its
;; accessor is wet-mix, as mix is a primitive; other effects' accessors
;; are named after their slots. A slot's :control is the knob a pedal
;; draws it as (pedal, chain); slots a pipe cannot set have none.
;; engaged is 1 while the effect is on and 0 while it is off, or a pipe
;; between them: a pedal's footswitch (stomp). Off, the effect takes no
;; new input, its tail rings out, and the dry signal passes whole.
(defclass effect ()
  ((mix         :initarg :mix :initform 0.5 :accessor wet-mix :control (knob :unit :percent))
   (engaged     :initarg :engaged :initform 1 :accessor engaged)
   (modulations :initform [])))

;; (process effect in out) writes the audio pipe in, processed, to the
;; audio pipe out.
(defgeneric process (effect in out))

;; (output-channels effect in) is the channel count of what effect writes
;; given the audio pipe in, for chain: by default in's. An effect that
;; changes the count, such as a splitter, defines a method.
(defgeneric output-channels (effect in))

(defmethod output-channels ((e effect) in)
  (channel-count in))

;; The modulations modulate recorded move their slots' knobs, which the
;; page has drawn by now, before the effect is built.
(defmethod process :before ((e effect) in out)
  (apply-modulations e))

;; The primary methods write the wet signal; this mixes it with the dry
;; input in proportion to the effect's mix. The wet path reads the input
;; only while the effect is engaged, so switched off its tail rings out
;; (a pedal's trails) and, switched on again, it repeats nothing it was
;; not given. The dry share is 1 - mix while on and 1 while off.
(defmethod process :around ((e effect) in out)
  ;; The pipes it reads and writes, for the routing a page's tabs show.
  (route e in out)
  (let ((wet (pipe :audio :channels (channel-count out)))
        (on (engaged e)))
    ;; Engaged for good (a constant 1), the wet path reads the input itself.
    (if (if (pipe? on) #f (= on 1))
        (call-next-method e in wet)
        (let ((fed (pipe :audio :channels (channel-count in))))
          (gain :in in :amount on :out fed)
          (call-next-method e fed wet)))
    (gain :in in :amount (dry-share (wet-mix e) on) :out out)
    (gain :in wet :amount (wet-mix e) :out out)))

;; The dry signal's share of an effect's output: 1 - mix x engaged, a
;; number or a control pipe as its parts are.
(define (dry-share mix on)
  (if (pipe? mix)
      (if (pipe? on)
          (let ((both (pipe :control)))
            (multiply :in [mix on] :out both)
            (mapper both (fn (x) (- 1 x))))
          (mapper mix (fn (m) (- 1 (* m on)))))
      (if (pipe? on)
          (mapper on (fn (o) (- 1 (* mix o))))
          (- 1 (* mix on)))))

;; A time slot's value as a time parameter takes it: a pipe (a knob's,
;; or a modulated knob's) as it is, and a constant as a plain number of
;; seconds, for arithmetic and parameters that take plain numbers.
(define (seconds-of v)
  (if (pipe? v) v (unit-value v 's)))

;; A delay time t that a knob or a modulation moves, eased over 100 ms:
;; a jump in a delay's time otherwise skips its read position through the
;; buffer in one block, a burst of noise, where an eased time glides in
;; pitch as a tape delay's does. A constant passes as it is.
(define (eased-time t)
  (if (pipe? t)
      (let ((eased (pipe :control)))
        (smoother :in t :time 100ms :out eased)
        eased)
      t))

;; An echo: repeats every time, each feedback times the last and darker
;; by damping. Its time knob runs from 20 ms to 2 s; a time in beats
;; follows the tempo and has no knob (a knob's range in seconds cannot
;; follow it).
(defclass echo (effect)
  ((time     :initarg :time     :initform 250ms :accessor time :control (knob :min 20ms :max 2s :scale :exp))
   (feedback :initarg :feedback :initform 0.4   :accessor feedback :control (knob :max 0.95 :unit :percent))
   (damping  :initarg :damping  :initform 0.3   :accessor damping :control (knob :unit :percent))))

(defmethod process ((e echo) in out)
  (comb :in in :time (eased-time (time e)) :max-time 4s
        :feedback (feedback e) :damping (damping e) :out out))

;; A chorus: the input delayed by about delay, the delay swept by depth
;; at rate, which detunes the copy against the dry signal. Delay and depth
;; together stay within the line's 50 ms, and their knobs are eased as an
;; echo's time is.
(defclass chorus (effect)
  ((rate  :initarg :rate  :initform 0.8hz :accessor rate :control (knob :min 0.05hz :max 5hz))
   (delay :initarg :delay :initform 15ms  :accessor delay :control (knob :min 5ms :max 30ms))
   (depth :initarg :depth :initform 4ms   :accessor depth :control (knob :min 0ms :max 10ms))))

(defmethod process ((c chorus) in out)
  (let ((time (pipe :control)))
    (lfo :shape :sine :rate (rate c)
         :depth (eased-time (seconds-of (depth c))) :offset (eased-time (seconds-of (delay c))) :out time)
    (delay-line :in in :time time :max-time 50ms :out out)))

;; A reverb: Schroeder's reverberator with Freeverb's tunings, four damped
;; feedback combs in parallel and two allpass diffusers in series. Size
;; sets the combs' feedback, so the decay time, over Freeverb's range of
;; room sizes, 0.7 to 0.98. Its right channel's delays are Freeverb's
;; stereo spread (23 samples at 44.1 kHz, 0.5215 ms) longer, so the two
;; sides differ, a mono input's too; in a chain, it widens a mono input
;; to two channels (output-channels).
(defclass reverb (effect)
  ((size    :initarg :size    :initform 0.84 :accessor size :control (knob :min 0.7 :max 0.98))
   (damping :initarg :damping :initform 0.2  :accessor damping :control (knob :unit :percent))))

(defmethod process ((r reverb) in out)
  (let ((scaled   (pipe :audio :channels (channel-count out)))
        (combs    (pipe :audio :channels (channel-count out)))
        (diffused (pipe :audio :channels (channel-count out))))
    ;; Each comb's gain grows as 1 / (1 - size), and four sum: scale the input to match.
    (gain :in in :amount (let ((s (size r))) (if (pipe? s) (mapper s (fn (x) (- 1 x))) (- 1 s)))
          :out scaled)
    (map (fn (t) (comb :in scaled :time t :max-time 40ms :feedback (size r) :damping (damping r)
                       :spread 0.5215ms :out combs))
         [25.31ms 28.96ms 32.24ms 35.31ms])
    (allpass :in combs :time 12.61ms :feedback 0.5 :spread 0.5215ms :out diffused)
    (allpass :in diffused :time 7.73ms :feedback 0.5 :spread 0.5215ms :out out)))

(defmethod output-channels ((r reverb) in)
  (max 2 (channel-count in)))

;; Overdrive: the input driven into tanh saturation, then a low-pass tone
;; filter that tames the added harmonics.
(defclass overdrive (effect)
  ((drive :initarg :drive :initform 4    :accessor drive :control (knob :min 1 :max 20 :scale :exp))
   (tone  :initarg :tone  :initform 3khz :accessor tone :control (knob :min 500hz :max 8khz))
   (level :initarg :level :initform -6db :accessor level :control (knob :min -30db :max 0db))))

(defmethod process ((o overdrive) in out)
  (let ((driven (pipe :audio :channels (channel-count out))))
    (gain :in (mapper in (fn (x) (tanh (* x (drive o))))) :amount (level o) :out driven)
    (biquad :in driven :mode :low-pass :freq (tone o) :out out)))

;; A granular delay (samples.md §8.4): the input recorded into a ring of
;; length, and grains read from it time behind the writer's head, each up
;; to jitter later. A record of 0, a constant or a control pipe, freezes
;; the ring, and the grains keep playing what it holds. The time knob
;; runs from 20 ms to 1.5 s, inside the default ring; a time is kept a
;; tenth of a second short of the ring's length, so no grain reads across
;; the writer's head. Spread pans each grain at random within it of the
;; center, on a chain of two channels.
(defclass granular-delay (effect)
  ((time         :initarg :time         :initform 250ms :accessor time :control (knob :min 20ms :max 1.5s :scale :exp))
   (length       :initarg :length       :initform 2s    :accessor ring-length)
   (density      :initarg :density      :initform 20hz  :accessor density :control (knob :min 2hz :max 80hz))
   (duration     :initarg :duration     :initform 80ms  :accessor duration :control (knob :min 20ms :max 400ms :scale :exp))
   (jitter       :initarg :jitter       :initform 20ms  :accessor jitter :control (knob :min 0ms :max 150ms))
   (pitch        :initarg :pitch        :initform 0st   :accessor pitch :control (knob :min -12st :max 12st))
   (pitch-jitter :initarg :pitch-jitter :initform 0st   :accessor pitch-jitter :control (knob :min 0st :max 12st))
   (spread       :initarg :spread       :initform 0     :accessor spread :control (knob :unit :percent))
   (record       :initarg :record       :initform 1     :accessor record :control (toggle))))

(defmethod process ((g granular-delay) in out)
  (let ((ring   (buffer :channels (channel-count out) :seconds (ring-length g)))
        (head   (pipe :control))
        (behind (pipe :control)))
    (buffer-write :buffer ring :in in :record (record g) :position head)
    (subtract :in head
              :b (let ((t (seconds-of (time g))) (longest (- (unit-value (ring-length g) 's) 0.1)))
                   (if (pipe? t) (mapper t (fn (x) (min x longest))) (min t longest)))
              :out behind)
    (grains :buffer ring :position behind :density (density g) :duration (duration g)
            :jitter (jitter g) :pitch (pitch g) :pitch-jitter (pitch-jitter g) :spread (spread g)
            :out out)))

;; A spectral delay (samples.md §11.5): each bin of the input's spectrum
;; delayed by time, shaped across the spectrum by shape and spread, its
;; repeats fed back by feedback. The wet signal is size samples late.
(defclass spectral-delay (effect)
  ((time     :initarg :time     :initform 500ms    :accessor time :control (knob :min 10ms :max 4s :scale :exp))
   (max-time :initarg :max-time :initform 4s       :accessor max-time)
   (shape    :initarg :shape    :initform ':random :accessor shape)
   (spread   :initarg :spread   :initform 1        :accessor spread :control (knob :unit :percent))
   (feedback :initarg :feedback :initform 0.5      :accessor feedback :control (knob :max 0.95 :unit :percent))
   (size     :initarg :size     :initform 2048     :accessor size)))

(defmethod process ((d spectral-delay) in out)
  (let ((frames (pipe :event)) (delayed (pipe :event)))
    (fft :in in :size (size d) :out frames)
    (pv-delay :in frames :time (time d) :max-time (max-time d) :shape (shape d)
              :spread (spread d) :feedback (feedback d) :out delayed)
    (ifft :in delayed :out out)))

;; A spectral freeze (samples.md §11.5): while hold, a constant or a
;; control pipe, is above 0.5, the spectrum it caught sustains, fading in
;; and out over fade. Otherwise it passes its input, size samples late.
(defclass freeze (effect)
  ((hold :initarg :hold :initform 0    :accessor hold :control (toggle))
   (fade :initarg :fade :initform 50ms :accessor fade)
   (size :initarg :size :initform 2048 :accessor size)
   (mix  :initform 1)))

(defmethod process ((f freeze) in out)
  (let ((frames (pipe :event)) (held (pipe :event)))
    (fft :in in :size (size f) :out frames)
    (pv-freeze :in frames :hold (hold f) :fade (fade f) :out held)
    (ifft :in held :out out)))

;; One effect from in to out as a pedal on the page: its :control slots as
;; its knobs, and a footswitch that switches it off: it takes no new
;; input, its tail rings out, and the dry signal passes.
;; Returns the pedal.
(define (stomp effect in out)
  (let ((on (footswitch "On")) (eased (pipe :control)))
    ;; The switch eases over 20 ms, so a stomp does not click.
    (smoother :in on :time 20ms :out eased)
    (let ((drawn (pedal effect on)))
      ;; Off, the effect takes no input and its tail rings out (process).
      (set! (engaged effect) eased)
      (process effect in out)
      drawn)))

;; Effects in series from in to out, each a pedal (stomp), on a pedalboard
;; in the order of the chain. Each effect's output is as wide as
;; output-channels says, and the next effect reads it; the last writes
;; out. Returns the pedalboard, for page:
;; (page (chain guitar out (make overdrive) (make echo) (make reverb))).
(define (chain in out &rest effects)
  (if (= (length effects) 0) (error "chain needs at least one effect between in and out") #f)
  (let ((n (length effects))
        (from in))
    (pedalboard
      (map (fn (i)
             (let ((effect (nth effects i)))
               (let ((to (if (= i (- n 1)) out (pipe :audio :channels (output-channels effect from)))))
                 (let ((drawn (stomp effect from to)))
                   (set! from to)
                   drawn))))
           (range n)))))
