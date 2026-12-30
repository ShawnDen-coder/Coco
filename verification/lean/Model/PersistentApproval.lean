/-!
Formal model of Coco's persistent approval binding and CAS preimage guard
(`packages/runtime/src/domain/approvals.ts`, `packages/runtime/src/domain/pi-ui-bridge.ts`).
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
  if a.status = .pending ∧ callerScope = a.scope ∧ callerHash = a.argsHash then
    { a with status := if approve then .approved else .denied }
  else
    a

def supersedeOnDrift (a : Approval) : Approval :=
  match a.status with
  | .pending | .approved => { a with status := .superseded, preimageFresh := false }
  | _ => a

def canExecute (a : Approval) : Bool :=
  match a.status with
  | .approved => a.preimageFresh
  | _ => false

theorem mismatch_scope_never_approves (a : Approval) (s h : Nat) (ne : s ≠ a.scope)
    (pend : a.status = .pending) :
    (resolve a s h true).status = .pending := by
  unfold resolve
  have hcond : ¬(a.status = .pending ∧ s = a.scope ∧ h = a.argsHash) := by
    intro ⟨_, hs, _⟩
    exact ne hs
  rw [ite_eq_right hcond]
  exact pend

theorem mismatch_hash_never_approves (a : Approval) (s h : Nat) (ne : h ≠ a.argsHash)
    (pend : a.status = .pending) :
    (resolve a s h true).status = .pending := by
  unfold resolve
  have hcond : ¬(a.status = .pending ∧ s = a.scope ∧ h = a.argsHash) := by
    intro ⟨_, _, hh⟩
    exact ne hh
  rw [ite_eq_right hcond]
  exact pend

theorem drift_blocks_execution (a : Approval) :
    canExecute (supersedeOnDrift a) = false := by
  cases a with
  | mk s sc h pf =>
    cases s <;> rfl

theorem only_approved_fresh_executes (a : Approval) :
    canExecute a = true ↔ a.status = .approved ∧ a.preimageFresh = true := by
  cases a with
  | mk s sc h pf =>
    cases s <;> simp [canExecute]

end Coco.PersistentApproval