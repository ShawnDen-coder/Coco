---------------------------- MODULE EventStream ----------------------------
EXTENDS Naturals, Sequences, TLC

CONSTANTS
  MaxEvents,
  BufferLimit

VARIABLES
  lastSeq,
  buffer,
  clientSeq,
  clientSeen,
  resyncSent

vars == <<lastSeq, buffer, clientSeq, clientSeen, resyncSent>>

OldestSeq ==
  IF Len(buffer) = 0 THEN lastSeq + 1 ELSE Head(buffer)

Init ==
  /\ lastSeq = 0
  /\ buffer = <<>>
  /\ clientSeq = 0
  /\ clientSeen = {}
  /\ resyncSent = FALSE

Emit ==
  /\ lastSeq < MaxEvents
  /\ LET nextSeq == lastSeq + 1
         appended == Append(buffer, nextSeq)
         trimmed == IF Len(appended) > BufferLimit THEN Tail(appended) ELSE appended
     IN /\ lastSeq' = nextSeq
        /\ buffer' = trimmed
        /\ UNCHANGED <<clientSeq, clientSeen, resyncSent>>

ClearBuffer ==
  /\ Len(buffer) > 0
  /\ buffer' = <<>>
  /\ UNCHANGED <<lastSeq, clientSeq, clientSeen, resyncSent>>

\* Models EventStream.subscribe(afterSeq) detecting evicted gaps.
SubscribeCheckGap ==
  /\ clientSeq + 1 < OldestSeq
  /\ ~resyncSent
  /\ resyncSent' = TRUE
  /\ UNCHANGED <<lastSeq, buffer, clientSeq, clientSeen>>

\* Models client recovering from resync_required by fetching a snapshot at lastSeq.
ClientResync ==
  /\ resyncSent
  /\ clientSeq' = lastSeq
  /\ clientSeen' = clientSeen \cup (1..lastSeq)
  /\ resyncSent' = FALSE
  /\ UNCHANGED <<lastSeq, buffer>>

\* Models client applying the next available buffered event with strict seq dedupe.
ClientReceiveNext ==
  /\ \E i \in 1..Len(buffer) :
       /\ buffer[i] > clientSeq
       /\ (\A j \in 1..(i-1) : buffer[j] <= clientSeq)
       /\ clientSeq' = buffer[i]
       /\ clientSeen' = clientSeen \cup {buffer[i]}
       /\ UNCHANGED <<lastSeq, buffer, resyncSent>>

\* Explicit terminal state once the finite trace bound is drained and synchronized.
Done ==
  /\ lastSeq = MaxEvents
  /\ Len(buffer) = 0
  /\ clientSeq = MaxEvents
  /\ ~resyncSent
  /\ UNCHANGED vars

Next ==
  \/ Emit
  \/ ClearBuffer
  \/ SubscribeCheckGap
  \/ ClientResync
  \/ ClientReceiveNext
  \/ Done

TypeOK ==
  /\ lastSeq \in 0..MaxEvents
  /\ clientSeq \in 0..MaxEvents
  /\ resyncSent \in BOOLEAN
  /\ Len(buffer) <= BufferLimit

SeqBounded ==
  /\ clientSeq <= lastSeq
  /\ \A i \in 1..Len(buffer) : buffer[i] \in 1..lastSeq

BufferStrictlyIncreasing ==
  \A i, j \in 1..Len(buffer) : i < j => buffer[i] < buffer[j]

ClientSeenBounded ==
  \A s \in clientSeen : s \in 1..lastSeq

ClientSeqMatchesSeen ==
  clientSeq = 0 \/ clientSeq \in clientSeen

=============================================================================
