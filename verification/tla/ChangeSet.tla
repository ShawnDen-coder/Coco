----------------------------- MODULE ChangeSet ------------------------------
EXTENDS Naturals, TLC

VARIABLES
  step1,
  step2,
  csStatus,
  step1Dispatches

vars == <<step1, step2, csStatus, step1Dispatches>>

StepOutcomes == {"not_attempted", "in_flight", "confirmed", "rejected", "unknown"}
CsStatuses == {"draft", "running", "completed", "partial_failed", "blocked_unknown"}

Init ==
  /\ step1 = "not_attempted"
  /\ step2 = "not_attempted"
  /\ csStatus = "draft"
  /\ step1Dispatches = 0

DispatchStep1 ==
  /\ step1 = "not_attempted"
  /\ csStatus \in {"draft", "running"}
  /\ step1' = "in_flight"
  /\ csStatus' = "running"
  /\ step1Dispatches' = step1Dispatches + 1
  /\ UNCHANGED step2

CompleteStep1(o) ==
  /\ step1 = "in_flight"
  /\ o \in {"confirmed", "rejected", "unknown"}
  /\ step1' = o
  /\ csStatus' =
       IF o = "unknown" THEN "blocked_unknown"
       ELSE IF o = "rejected" THEN "partial_failed"
       ELSE "running"
  /\ UNCHANGED <<step2, step1Dispatches>>

CrashStep1 ==
  /\ step1 = "in_flight"
  /\ step1' = "unknown"
  /\ csStatus' = "blocked_unknown"
  /\ UNCHANGED <<step2, step1Dispatches>>

DispatchStep2 ==
  /\ step1 = "confirmed"
  /\ step2 = "not_attempted"
  /\ csStatus = "running"
  /\ step2' = "in_flight"
  /\ UNCHANGED <<step1, csStatus, step1Dispatches>>

CompleteStep2(o) ==
  /\ step2 = "in_flight"
  /\ o \in {"confirmed", "rejected", "unknown"}
  /\ step2' = o
  /\ csStatus' =
       IF o = "unknown" THEN "blocked_unknown"
       ELSE IF o = "confirmed" THEN "completed"
       ELSE "partial_failed"
  /\ UNCHANGED <<step1, step1Dispatches>>

VerifyUnknownStep1(o) ==
  /\ step1 = "unknown"
  /\ o \in {"confirmed", "rejected"}
  /\ step1' = o
  /\ csStatus' = IF o = "confirmed" THEN "running" ELSE "partial_failed"
  /\ UNCHANGED <<step2, step1Dispatches>>

Done ==
  /\ csStatus \in {"completed", "partial_failed", "blocked_unknown"}
  /\ UNCHANGED vars

Next ==
  \/ DispatchStep1
  \/ \E o \in {"confirmed", "rejected", "unknown"} : CompleteStep1(o)
  \/ CrashStep1
  \/ DispatchStep2
  \/ \E o \in {"confirmed", "rejected", "unknown"} : CompleteStep2(o)
  \/ \E o \in {"confirmed", "rejected"} : VerifyUnknownStep1(o)
  \/ Done

TypeOK ==
  /\ step1 \in StepOutcomes
  /\ step2 \in StepOutcomes
  /\ csStatus \in CsStatuses
  /\ step1Dispatches \in 0..1

UnknownHaltsDependentStep ==
  (step1 = "unknown") => (step2 = "not_attempted")

InFlightHaltsDependentStep ==
  (step1 = "in_flight") => (step2 = "not_attempted")

NoBlindRetryOnStep1 ==
  step1Dispatches <= 1

=============================================================================