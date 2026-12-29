------------------------ MODULE PersistentApproval ------------------------
EXTENDS TLC

VARIABLES
  status,
  boundScope,
  boundArgsHash,
  preimageOk,
  executed

vars == <<status, boundScope, boundArgsHash, preimageOk, executed>>

Statuses == {"none", "pending", "approved", "denied", "expired", "superseded"}
Scopes == {"scopeA", "scopeB"}
Hashes == {"hash1", "hash2"}

Init ==
  /\ status = "none"
  /\ boundScope = "scopeA"
  /\ boundArgsHash = "hash1"
  /\ preimageOk = TRUE
  /\ executed = FALSE

Request(s, h) ==
  /\ status = "none"
  /\ s \in Scopes
  /\ h \in Hashes
  /\ status' = "pending"
  /\ boundScope' = s
  /\ boundArgsHash' = h
  /\ preimageOk' = TRUE
  /\ executed' = FALSE

Approve(s, h) ==
  /\ status = "pending"
  /\ s = boundScope
  /\ h = boundArgsHash
  /\ status' = "approved"
  /\ UNCHANGED <<boundScope, boundArgsHash, preimageOk, executed>>

DenyOrExpire(nextStatus) ==
  /\ status = "pending"
  /\ nextStatus \in {"denied", "expired"}
  /\ status' = nextStatus
  /\ UNCHANGED <<boundScope, boundArgsHash, preimageOk, executed>>

DriftPreimage ==
  /\ status \in {"pending", "approved"}
  /\ executed = FALSE
  /\ preimageOk' = FALSE
  /\ status' = "superseded"
  /\ UNCHANGED <<boundScope, boundArgsHash, executed>>

Restart ==
  /\ UNCHANGED vars

Execute ==
  /\ status = "approved"
  /\ preimageOk = TRUE
  /\ executed = FALSE
  /\ executed' = TRUE
  /\ UNCHANGED <<status, boundScope, boundArgsHash, preimageOk>>

Next ==
  \/ \E s \in Scopes, h \in Hashes : Request(s, h)
  \/ \E s \in Scopes, h \in Hashes : Approve(s, h)
  \/ \E ns \in {"denied", "expired"} : DenyOrExpire(ns)
  \/ DriftPreimage
  \/ Restart
  \/ Execute

TypeOK ==
  /\ status \in Statuses
  /\ boundScope \in Scopes
  /\ boundArgsHash \in Hashes
  /\ preimageOk \in BOOLEAN
  /\ executed \in BOOLEAN

NeverExecuteUnlessApprovedAndFresh ==
  executed => (status = "approved" /\ preimageOk = TRUE)

SupersededBlocksExecution ==
  (status = "superseded") => ~executed

DeniedOrExpiredBlocksExecution ==
  (status \in {"denied", "expired"}) => ~executed

=============================================================================