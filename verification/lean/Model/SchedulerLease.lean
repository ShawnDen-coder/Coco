/-!
Formal model of Coco's `Scheduler` lease fencing token invariant
(`packages/runtime/src/domain/scheduler.ts`).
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
  if r.running = true ∧ r.settled = false ∧ callerToken = r.fencingToken then
    { r with running := false, settled := true, winnerToken := callerToken }
  else
    r

theorem claim_strictly_increments_token (r : Run) :
    (claim r).fencingToken > r.fencingToken := by
  unfold claim
  exact Nat.lt_succ_self r.fencingToken

theorem stale_token_cannot_settle (r : Run) (tok : Nat) (h : tok < r.fencingToken) :
    settle r tok = r := by
  unfold settle
  have hcond : ¬(r.running = true ∧ r.settled = false ∧ tok = r.fencingToken) := by
    intro ⟨_, _, heq⟩
    exact Nat.ne_of_lt h heq
  exact ite_eq_right hcond

theorem takeover_blocks_previous_worker (r : Run) :
    let r2 := claim r
    settle r2 r.fencingToken = r2 := by
  intro r2
  exact stale_token_cannot_settle r2 r.fencingToken (claim_strictly_increments_token r)

end Coco.SchedulerLease