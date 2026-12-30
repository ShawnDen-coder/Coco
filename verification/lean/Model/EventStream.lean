/-!
Formal model of Coco's `EventStream` invariants (`packages/runtime/src/event-stream.ts`).
Machine-checked proofs only.
-/

namespace Coco.EventStream

structure State where
  lastSeq : Nat
  limit : Nat
  buffer : List Nat
  deriving Repr, DecidableEq

def emit (s : State) : State :=
  let nextSeq := s.lastSeq + 1
  let appended := s.buffer ++ [nextSeq]
  let trimmed := if appended.length > s.limit then appended.drop 1 else appended
  { s with lastSeq := nextSeq, buffer := trimmed }

def clearBuffer (s : State) : State :=
  { s with buffer := [] }

def oldestSeq (s : State) : Nat :=
  match s.buffer with
  | [] => s.lastSeq + 1
  | h :: _ => h

def needsResync (afterSeq oldest : Nat) : Bool :=
  decide (afterSeq + 1 < oldest)

def shouldAcceptEvent (eventSeq lastSeenSeq : Nat) : Bool :=
  decide (eventSeq > lastSeenSeq)

theorem emit_seq_strictly_increases (s : State) :
    (emit s).lastSeq = s.lastSeq + 1 := by
  rfl

theorem clearBuffer_preserves_seq (s : State) :
    (clearBuffer s).lastSeq = s.lastSeq := by
  rfl

theorem clearBuffer_empties_buffer (s : State) :
    (clearBuffer s).buffer = [] := by
  rfl

theorem emit_keeps_buffer_bounded (s : State) (h : s.buffer.length ≤ s.limit) :
    (emit s).buffer.length ≤ s.limit := by
  unfold emit
  dsimp only
  by_cases hgt : (s.buffer ++ [s.lastSeq + 1]).length > s.limit
  · rw [ite_eq_left hgt, List.length_drop, List.length_append, List.length_singleton]
    omega
  · rw [ite_eq_right hgt]
    exact Nat.le_of_not_gt hgt

theorem needsResync_iff_gap (afterSeq oldest : Nat) :
    needsResync afterSeq oldest = true ↔ afterSeq + 1 < oldest := by
  simp [needsResync]

theorem needsResync_zero_when_evicted :
    needsResync 0 2 = true := by
  decide

theorem shouldAcceptEvent_iff_newer (eventSeq lastSeenSeq : Nat) :
    shouldAcceptEvent eventSeq lastSeenSeq = true ↔ eventSeq > lastSeenSeq := by
  simp [shouldAcceptEvent]

theorem duplicate_event_rejected (n : Nat) :
    shouldAcceptEvent n n = false := by
  simp [shouldAcceptEvent]

end Coco.EventStream
