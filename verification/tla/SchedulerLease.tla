--------------------------- MODULE SchedulerLease ---------------------------
EXTENDS Naturals, TLC

VARIABLES
  currentToken,
  status,
  winnerToken,
  enqueuedCount

vars == <<currentToken, status, winnerToken, enqueuedCount>>

Statuses == {"empty", "pending", "running", "settled"}

Init ==
  /\ currentToken = 0
  /\ status = "empty"
  /\ winnerToken = 0
  /\ enqueuedCount = 0

Enqueue ==
  /\ status = "empty"
  /\ status' = "pending"
  /\ enqueuedCount' = enqueuedCount + 1
  /\ UNCHANGED <<currentToken, winnerToken>>

Claim ==
  /\ status = "pending"
  /\ currentToken < 3
  /\ currentToken' = currentToken + 1
  /\ status' = "running"
  /\ UNCHANGED <<winnerToken, enqueuedCount>>

TakeoverAfterExpiry ==
  /\ status = "running"
  /\ currentToken < 3
  /\ currentToken' = currentToken + 1
  /\ UNCHANGED <<status, winnerToken, enqueuedCount>>

Settle(tok) ==
  /\ status = "running"
  /\ tok = currentToken
  /\ status' = "settled"
  /\ winnerToken' = tok
  /\ UNCHANGED <<currentToken, enqueuedCount>>

StaleSettleNoop(tok) ==
  /\ status = "running"
  /\ tok < currentToken
  /\ UNCHANGED vars

Done ==
  /\ status = "settled"
  /\ UNCHANGED vars

Next ==
  \/ Enqueue
  \/ Claim
  \/ TakeoverAfterExpiry
  \/ \E tok \in 1..3 : Settle(tok)
  \/ \E tok \in 0..2 : StaleSettleNoop(tok)
  \/ Done

TypeOK ==
  /\ currentToken \in 0..3
  /\ status \in Statuses
  /\ winnerToken \in 0..3
  /\ enqueuedCount \in 0..1

AtMostOnceEnqueue ==
  enqueuedCount <= 1

OnlyCurrentTokenSettles ==
  (status = "settled") => (winnerToken = currentToken)

=============================================================================