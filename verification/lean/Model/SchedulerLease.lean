/-!
Formal model of Coco's `Scheduler` lease fencing token invariant
(`apps/server/src/domain/scheduler.ts`).
Machine-checked proofs only.
-/

namespace Coco.SchedulerLease

structure Run where
  running : Bool
  fencingToken : Nat
  settled : Bool
  winnerToken : Nat
  deriving Repr, DecidableEq

def claim (r : Run) : Run :=
  { r with running := true, fencingToken := r.fencingToken + 1 }

def settle (r : Run) (callerToken : Nat) : Run :=
  if r.running && !r.settled && callerToken == r.fencingToken then
    { r with running := false, settled := true, winnerToken := callerToken }
  else
    r

theorem claim_strictly_increments_token (r : Run) :
    (claim r).fencingToken > r.fencingToken := by
  simp [claim]

theorem stale_token_cannot_settle (r : Run) (tok : Nat) (h : tok < r.fencingToken) :
    (settle r tok) = r := by
  have hne : (tok == r.fencingToken) = false := beq_false_of_ne (Nat.ne_of_lt h)
  simp [settle, hne]

theorem takeover_blocks_previous_worker (r : Run) :
    let r2 := claim r
    settle r2 r.fencingToken = r2 := by
  intro r2
  apply stale_token_cannot_settle
  exact claim_strictly_increments_token r

end Coco.SchedulerLease