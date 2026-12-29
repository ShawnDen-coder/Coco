/-!
Formal model of Coco's persistent approval binding and CAS preimage guard
(`apps/server/src/domain/approvals.ts`, `apps/server/src/domain/pi-ui-bridge.ts`).
Machine-checked proofs only.
-/

namespace Coco.PersistentApproval

inductive Status where
  | pending
  | approved
  | denied
  | expired
  | superseded
  deriving Repr, DecidableEq

structure Approval where
  status : Status
  scope : Nat
  argsHash : Nat
  preimageFresh : Bool
  deriving Repr, DecidableEq

def resolve (a : Approval) (callerScope callerHash : Nat) (approve : Bool) : Approval :=
  if a.status == .pending && callerScope == a.scope && callerHash == a.argsHash then
    { a with status := if approve then .approved else .denied }
  else
    a

def supersedeOnDrift (a : Approval) : Approval :=
  match a.status with
  | .pending | .approved => { a with status := .superseded, preimageFresh := false }
  | _ => a

def canExecute (a : Approval) : Bool :=
  a.status == .approved && a.preimageFresh

theorem mismatch_scope_never_approves (a : Approval) (s h : Nat) (ne : s ≠ a.scope)
    (pend : a.status = .pending) :
    (resolve a s h true).status = .pending := by
  have hne : (s == a.scope) = false := beq_false_of_ne ne
  simp [resolve, pend, hne]

theorem mismatch_hash_never_approves (a : Approval) (s h : Nat) (ne : h ≠ a.argsHash)
    (pend : a.status = .pending) :
    (resolve a s h true).status = .pending := by
  have hne : (h == a.argsHash) = false := beq_false_of_ne ne
  simp [resolve, pend, hne]

theorem drift_blocks_execution (a : Approval) :
    canExecute (supersedeOnDrift a) = false := by
  cases hs : a.status <;> simp [supersedeOnDrift, canExecute, hs]

theorem only_approved_fresh_executes (a : Approval) :
    canExecute a = true ↔ a.status = .approved ∧ a.preimageFresh = true := by
  simp [canExecute]

end Coco.PersistentApproval