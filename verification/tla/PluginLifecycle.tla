-------------------------- MODULE PluginLifecycle ---------------------------
EXTENDS Naturals

VARIABLES
  locked,
  enabled,
  verified,
  policyOk,
  state,
  ownedRegs,
  webServed,
  execCount,
  foreignInvoked

vars == <<locked, enabled, verified, policyOk, state, ownedRegs, webServed, execCount, foreignInvoked>>

States == {"absent", "staged", "active", "rejected", "deactivated"}

Init ==
  /\ locked = FALSE
  /\ enabled = FALSE
  /\ verified = FALSE
  /\ policyOk = FALSE
  /\ state = "absent"
  /\ ownedRegs = 0
  /\ webServed = FALSE
  /\ execCount = 0
  /\ foreignInvoked = FALSE

Install(isVerified, isPolicyOk) ==
  /\ state = "absent"
  /\ locked' = TRUE
  /\ enabled' = TRUE
  /\ verified' = isVerified
  /\ policyOk' = isPolicyOk
  /\ state' = "staged"
  /\ ownedRegs' = 0
  /\ webServed' = FALSE
  /\ execCount' = 0
  /\ foreignInvoked' = FALSE

StartActivateOk ==
  /\ state = "staged"
  /\ locked = TRUE
  /\ enabled = TRUE
  /\ verified = TRUE
  /\ policyOk = TRUE
  /\ state' = "active"
  /\ ownedRegs' = 2
  /\ webServed' = TRUE
  /\ UNCHANGED <<locked, enabled, verified, policyOk, execCount, foreignInvoked>>

StartActivateRollback ==
  /\ state = "staged"
  /\ locked = TRUE
  /\ enabled = TRUE
  /\ verified = TRUE
  /\ policyOk = TRUE
  /\ state' = "rejected"
  /\ ownedRegs' = 0
  /\ webServed' = FALSE
  /\ UNCHANGED <<locked, enabled, verified, policyOk, execCount, foreignInvoked>>

StartReject ==
  /\ state = "staged"
  /\ locked = TRUE
  /\ (~enabled \/ ~verified \/ ~policyOk)
  /\ state' = "rejected"
  /\ ownedRegs' = 0
  /\ webServed' = FALSE
  /\ UNCHANGED <<locked, enabled, verified, policyOk, execCount, foreignInvoked>>

InvokeOwnOp ==
  /\ state = "active"
  /\ execCount < 2
  /\ execCount' = execCount + 1
  /\ UNCHANGED <<locked, enabled, verified, policyOk, state, ownedRegs, webServed, foreignInvoked>>

InvokeForeignOpBlocked ==
  /\ state = "active"
  /\ UNCHANGED vars

Disable ==
  /\ locked = TRUE
  /\ enabled = TRUE
  /\ enabled' = FALSE
  /\ webServed' = FALSE
  /\ UNCHANGED <<locked, verified, policyOk, state, ownedRegs, execCount, foreignInvoked>>

DeactivateAndClean ==
  /\ state \in {"active", "rejected"}
  /\ state' = "deactivated"
  /\ ownedRegs' = 0
  /\ webServed' = FALSE
  /\ UNCHANGED <<locked, enabled, verified, policyOk, execCount, foreignInvoked>>

Remove ==
  /\ locked = TRUE
  /\ state # "active"
  /\ locked' = FALSE
  /\ enabled' = FALSE
  /\ verified' = FALSE
  /\ policyOk' = FALSE
  /\ state' = "absent"
  /\ ownedRegs' = 0
  /\ webServed' = FALSE
  /\ execCount' = 0
  /\ foreignInvoked' = FALSE

Done ==
  /\ state \in {"absent", "rejected", "deactivated"}
  /\ UNCHANGED vars

Next ==
  \/ \E v \in BOOLEAN, p \in BOOLEAN : Install(v, p)
  \/ StartActivateOk
  \/ StartActivateRollback
  \/ StartReject
  \/ InvokeOwnOp
  \/ InvokeForeignOpBlocked
  \/ Disable
  \/ DeactivateAndClean
  \/ Remove
  \/ Done

TypeOK ==
  /\ locked \in BOOLEAN
  /\ enabled \in BOOLEAN
  /\ verified \in BOOLEAN
  /\ policyOk \in BOOLEAN
  /\ state \in States
  /\ ownedRegs \in 0..2
  /\ webServed \in BOOLEAN
  /\ execCount \in 0..2
  /\ foreignInvoked \in BOOLEAN

ActiveImpliesVerifiedAndPolicy ==
  (state = "active") => (locked /\ verified /\ policyOk)

WebServedOnlyWhenEnabledAndVerified ==
  webServed => (locked /\ enabled /\ verified /\ policyOk /\ state = "active")

NoPartialActivation ==
  /\ ownedRegs \in {0, 2}
  /\ (ownedRegs > 0) <=> (state = "active")

CleanWhenNotActive ==
  (state \in {"absent", "staged", "rejected", "deactivated"}) => (ownedRegs = 0 /\ ~webServed)

NoForeignInvocation ==
  ~foreignInvoked

=============================================================================
