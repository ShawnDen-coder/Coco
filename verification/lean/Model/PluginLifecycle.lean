/-!
Formal model of Coco's plugin lifecycle invariants
(`packages/runtime/src/domain/plugin-discovery.ts`, `plugin-loader.ts`,
`plugin-manager.ts`, and `packages/runtime/src/rpc/routes/governance.ts`).
Machine-checked proofs only.
-/

namespace Coco.PluginLifecycle

inductive State where
  | absent
  | staged
  | active
  | rejected
  | deactivated
  deriving Repr

structure Plugin where
  locked : Bool
  enabled : Bool
  verified : Bool
  policyOk : Bool
  state : State
  ownedRegs : Nat
  webServed : Bool
  deriving Repr

def isStaged (s : State) : Bool :=
  match s with
  | .staged => true
  | _ => false

def canActivate (p : Plugin) : Bool :=
  match p.locked, p.enabled, p.verified, p.policyOk, isStaged p.state with
  | true, true, true, true, true => true
  | _, _, _, _, _ => false

def activate (p : Plugin) (regsTotal : Nat) (commitOk : Bool) : Plugin :=
  match canActivate p, commitOk with
  | true, true => { p with state := .active, ownedRegs := regsTotal, webServed := true }
  | true, false => { p with state := .rejected, ownedRegs := 0, webServed := false }
  | false, _ =>
    match isStaged p.state with
    | true => { p with state := .rejected, ownedRegs := 0, webServed := false }
    | false => p

def disable (p : Plugin) : Plugin :=
  { p with enabled := false, webServed := false }

def deactivate (p : Plugin) : Plugin :=
  { p with state := .deactivated, ownedRegs := 0, webServed := false }

def canInvokeOp (isActive : Bool) (ownerMatches : Bool) : Bool :=
  match isActive, ownerMatches with
  | true, true => true
  | _, _ => false

theorem canActivate_requires_all_guards (p : Plugin) :
    canActivate p = true →
      p.locked = true ∧ p.enabled = true ∧ p.verified = true ∧ p.policyOk = true ∧ p.state = .staged := by
  cases p with
  | mk locked enabled verified policyOk state _ _ =>
    cases locked <;> cases enabled <;> cases verified <;> cases policyOk <;> cases state <;>
      simp [canActivate, isStaged]

theorem unverified_cannot_activate (p : Plugin) (regsTotal : Nat) (commitOk : Bool)
    (hStaged : p.state = .staged) (hUnverified : p.verified = false) :
    (activate p regsTotal commitOk).state = .rejected ∧
      (activate p regsTotal commitOk).ownedRegs = 0 ∧
      (activate p regsTotal commitOk).webServed = false := by
  cases p with
  | mk locked enabled verified policyOk state _ _ =>
    cases hStaged
    cases hUnverified
    cases locked <;> cases enabled <;> cases policyOk <;> cases commitOk <;>
      simp [activate, canActivate, isStaged]

theorem disabled_cannot_activate (p : Plugin) (regsTotal : Nat) (commitOk : Bool)
    (hStaged : p.state = .staged) (hDisabled : p.enabled = false) :
    (activate p regsTotal commitOk).state = .rejected ∧
      (activate p regsTotal commitOk).ownedRegs = 0 ∧
      (activate p regsTotal commitOk).webServed = false := by
  cases p with
  | mk locked enabled verified policyOk state _ _ =>
    cases hStaged
    cases hDisabled
    cases locked <;> cases verified <;> cases policyOk <;> cases commitOk <;>
      simp [activate, canActivate, isStaged]

theorem policy_denied_cannot_activate (p : Plugin) (regsTotal : Nat) (commitOk : Bool)
    (hStaged : p.state = .staged) (hDenied : p.policyOk = false) :
    (activate p regsTotal commitOk).state = .rejected ∧
      (activate p regsTotal commitOk).ownedRegs = 0 ∧
      (activate p regsTotal commitOk).webServed = false := by
  cases p with
  | mk locked enabled verified policyOk state _ _ =>
    cases hStaged
    cases hDenied
    cases locked <;> cases enabled <;> cases verified <;> cases commitOk <;>
      simp [activate, canActivate, isStaged]

theorem activate_failure_rolls_back_cleanly (p : Plugin) (regsTotal : Nat)
    (hReady : canActivate p = true) :
    (activate p regsTotal false).state = .rejected ∧
      (activate p regsTotal false).ownedRegs = 0 ∧
      (activate p regsTotal false).webServed = false := by
  simp [activate, hReady]

theorem disable_stops_serving_web (p : Plugin) :
    (disable p).enabled = false ∧ (disable p).webServed = false := by
  exact ⟨rfl, rfl⟩

theorem deactivate_clears_all_registrations (p : Plugin) :
    (deactivate p).state = .deactivated ∧
      (deactivate p).ownedRegs = 0 ∧
      (deactivate p).webServed = false := by
  exact ⟨rfl, rfl, rfl⟩

theorem invoke_requires_active_and_owner (isActive ownerMatches : Bool) :
    canInvokeOp isActive ownerMatches = true ↔ isActive = true ∧ ownerMatches = true := by
  cases isActive <;> cases ownerMatches <;> simp [canInvokeOp]

end Coco.PluginLifecycle
