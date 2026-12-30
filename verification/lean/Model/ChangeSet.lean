/-!
Formal model of Coco's `ChangeSet` unknown-halt and no-blind-retry invariants
(`packages/runtime/src/domain/changesets.ts`).
Machine-checked proofs only.
-/

namespace Coco.ChangeSet

inductive Outcome where
  | notAttempted
  | inFlight
  | confirmed
  | rejected
  | unknown
  deriving Repr, DecidableEq

def canDispatchDependent (dep : Outcome) : Bool :=
  match dep with
  | .confirmed => true
  | _ => false

def canAutoRetry (o : Outcome) : Bool :=
  match o with
  | .notAttempted => true
  | _ => false

theorem unknown_blocks_dependent :
    canDispatchDependent .unknown = false := by
  rfl

theorem inflight_blocks_dependent :
    canDispatchDependent .inFlight = false := by
  rfl

theorem rejected_blocks_dependent :
    canDispatchDependent .rejected = false := by
  rfl

theorem only_confirmed_allows_dependent (o : Outcome) :
    canDispatchDependent o = true ↔ o = .confirmed := by
  cases o <;> simp [canDispatchDependent]

theorem unknown_never_auto_retries :
    canAutoRetry .unknown = false := by
  rfl

theorem inflight_never_auto_retries :
    canAutoRetry .inFlight = false := by
  rfl

end Coco.ChangeSet