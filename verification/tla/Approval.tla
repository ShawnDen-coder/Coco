----------------------------- MODULE Approval -----------------------------
EXTENDS TLC

VARIABLES
  status,
  decision,
  executed

vars == <<status, decision, executed>>

Statuses == {"none", "pending", "settled"}
Decisions == {"none", "approve", "deny", "timeout"}

Init ==
  /\ status = "none"
  /\ decision = "none"
  /\ executed = FALSE

RequestApproval ==
  /\ status = "none"
  /\ status' = "pending"
  /\ decision' = "none"
  /\ executed' = FALSE

Settle(d) ==
  /\ status = "pending"
  /\ d \in {"approve", "deny", "timeout"}
  /\ status' = "settled"
  /\ decision' = d
  /\ executed' = FALSE

Execute ==
  /\ status = "settled"
  /\ decision = "approve"
  /\ executed = FALSE
  /\ executed' = TRUE
  /\ UNCHANGED <<status, decision>>

\* Idempotent late settle attempts must leave settled state unchanged.
LateSettleNoop(d) ==
  /\ status = "settled"
  /\ d \in {"approve", "deny", "timeout"}
  /\ UNCHANGED vars

Next ==
  \/ RequestApproval
  \/ \E d \in {"approve", "deny", "timeout"} : Settle(d)
  \/ Execute
  \/ \E d \in {"approve", "deny", "timeout"} : LateSettleNoop(d)

TypeOK ==
  /\ status \in Statuses
  /\ decision \in Decisions
  /\ executed \in BOOLEAN

NeverExecuteWithoutApproval ==
  executed => (status = "settled" /\ decision = "approve")

DenyBlocksExecution ==
  (decision = "deny") => ~executed

TimeoutBlocksExecution ==
  (decision = "timeout") => ~executed

PendingNeverExecuted ==
  (status = "pending") => ~executed

=============================================================================
