/-!
Formal model of Coco's `ApprovalController` invariants (`packages/runtime/src/approval.ts`).
Machine-checked proofs only.
-/

namespace Coco.Approval

inductive Decision where
  | approve
  | deny
  | timeout
  deriving Repr, DecidableEq

inductive ApprovalState where
  | pending
  | settled (d : Decision)
  deriving Repr, DecidableEq

def settle (s : ApprovalState) (d : Decision) : ApprovalState :=
  match s with
  | .pending => .settled d
  | .settled existing => .settled existing

def allowsExecution (s : ApprovalState) : Bool :=
  match s with
  | .settled .approve => true
  | _ => false

theorem only_approve_allows_execution (s : ApprovalState) :
    allowsExecution s = true ↔ s = .settled .approve := by
  cases s with
  | pending => simp [allowsExecution]
  | settled d =>
    cases d <;> simp [allowsExecution]

theorem deny_blocks_execution :
    allowsExecution (.settled .deny) = false := by
  rfl

theorem timeout_blocks_execution :
    allowsExecution (.settled .timeout) = false := by
  rfl

theorem pending_blocks_execution :
    allowsExecution .pending = false := by
  rfl

theorem settle_from_settled_preserves_decision (existing next : Decision) :
    settle (.settled existing) next = .settled existing := by
  rfl

theorem settle_is_idempotent (s : ApprovalState) (d1 d2 : Decision) :
    settle (settle s d1) d2 = settle s d1 := by
  cases s <;> rfl

theorem settle_never_pending (s : ApprovalState) (d : Decision) :
    settle s d ≠ .pending := by
  cases s <;> simp [settle]

end Coco.Approval
