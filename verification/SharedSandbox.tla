---------------------------- MODULE SharedSandbox ----------------------------
(***************************************************************************)
(* go-judge as shared by the worker (judging) and the site (測試), in time. *)
(*                                                                         *)
(* go-judge runs Slots commands at once, the others wait first come first  *)
(* served, judging and tests alike. A worker loop (one of Judges) sends one*)
(* command at a time: a health check before each claim, compiles, cases.   *)
(* A user (one of Users) sends one test at a time, a test being any number *)
(* of commands one after the other; the site runs at most MaxTests tests   *)
(* (web/src/lib/test-slots.ts; its own queue is TestSlots.tla).            *)
(*                                                                         *)
(* Every program takes any time up to its wall-clock limit: this covers a  *)
(* student who sleeps, loops, or answers right just before the limit. Time *)
(* is in ticks of 10 s, rounded against the code: a case judged takes up to*)
(* 3 (31 s: 3 x 10 s + 1), a command of a test up to 2 (15 s).             *)
(*                                                                         *)
(* What must hold: judging always has a slot tests can't take; a sandbox   *)
(* that is only busy is never taken for a broken one, by the worker (health*)
(* check) or by a test; nobody holds more than about half a slot for long. *)
(***************************************************************************)
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS Slots,       \* go-judge -parallelism
          Judges,      \* WORKER_CONCURRENCY loops
          Users,
          MaxTests,    \* MAX_RUNNING of test-slots.ts
          HealthWait,  \* ticks a health check may wait before the worker says "not healthy"
          TestWait,    \* ticks a command of a test may wait before the site gives up on it
          Rest         \* "fixed": 2 s after a test (1 tick here: kinder than the code was);
                       \* "asUsed": as long as its programs ran

JudgeMax == 3
TestMax == 2
HealthMax == 1
\* Sandbox time after which a test starts nothing more (compile, then TOTAL_BUDGET_MS).
Budget == 2
LongestTest == Budget - 1 + TestMax

Procs == Judges \cup Users

VARIABLES pc,     \* Procs -> "idle" | "queued" | "running": its command in go-judge
          kind,   \* Procs -> "health" | "judge" | "test"
          age,    \* Procs -> ticks its command has waited in go-judge
          ran,    \* Procs -> ticks it has run
          queue,  \* go-judge's, oldest first
          open,   \* users with a test in progress (holding one of MaxTests)
          used,   \* Users -> ticks the programs of the test have run
          rest,   \* Users -> ticks until the next test is taken
          lead    \* ghost: ticks holding a sandbox slot minus ticks not, never below 0

vars == <<pc, kind, age, ran, queue, open, used, rest, lead>>

Init == /\ pc = [p \in Procs |-> "idle"]
        /\ kind = [p \in Procs |-> IF p \in Judges THEN "health" ELSE "test"]
        /\ age = [p \in Procs |-> 0] /\ ran = [p \in Procs |-> 0]
        /\ queue = <<>> /\ open = {}
        /\ used = [u \in Users |-> 0] /\ rest = [u \in Users |-> 0] /\ lead = [u \in Users |-> 0]

Running == {p \in Procs : pc[p] = "running"}
Limit(p) == CASE kind[p] = "health" -> HealthMax [] kind[p] = "judge" -> JudgeMax [] OTHER -> TestMax

Send(p, k) == /\ pc' = [pc EXCEPT ![p] = "queued"]
              /\ kind' = [kind EXCEPT ![p] = k]
              /\ queue' = Append(queue, p)

\* Any order of health checks, compiles and cases: more than the worker does.
JudgeSends(j) == /\ pc[j] = "idle"
                 /\ \E k \in {"health", "judge"} : Send(j, k)
                 /\ UNCHANGED <<age, ran, open, used, rest, lead>>

TestOpens(u) == /\ u \notin open /\ rest[u] = 0 /\ Cardinality(open) < MaxTests
                /\ open' = open \cup {u}
                /\ UNCHANGED <<pc, kind, age, ran, queue, used, rest, lead>>

TestSends(u) == /\ u \in open /\ pc[u] = "idle" /\ used[u] < Budget
                /\ Send(u, "test")
                /\ UNCHANGED <<age, ran, open, used, rest, lead>>

TestCloses(u) == /\ u \in open /\ pc[u] = "idle"
                 /\ open' = open \ {u}
                 /\ rest' = [rest EXCEPT ![u] = IF Rest = "fixed" THEN 1 ELSE used[u]]
                 /\ used' = [used EXCEPT ![u] = 0]
                 /\ UNCHANGED <<pc, kind, age, ran, queue, lead>>

\* go-judge takes the next one as soon as a slot is free.
Starts == /\ Len(queue) > 0 /\ Cardinality(Running) < Slots
          /\ pc' = [pc EXCEPT ![Head(queue)] = "running"]
          /\ queue' = Tail(queue)
          /\ UNCHANGED <<kind, age, ran, open, used, rest, lead>>

Ends(p) == /\ pc[p] = "running"
           /\ pc' = [pc EXCEPT ![p] = "idle"]
           /\ age' = [age EXCEPT ![p] = 0] /\ ran' = [ran EXCEPT ![p] = 0]
           /\ UNCHANGED <<kind, queue, open, used, rest, lead>>

Tick == /\ ~(Len(queue) > 0 /\ Cardinality(Running) < Slots)
        /\ \A p \in Running : ran[p] < Limit(p)
        /\ age' = [p \in Procs |-> IF pc[p] = "queued" THEN age[p] + 1 ELSE age[p]]
        /\ ran' = [p \in Procs |-> IF pc[p] = "running" THEN ran[p] + 1 ELSE ran[p]]
        /\ used' = [u \in Users |-> IF pc[u] = "running" THEN used[u] + 1 ELSE used[u]]
        /\ rest' = [u \in Users |-> IF rest[u] > 0 THEN rest[u] - 1 ELSE 0]
        /\ lead' = [u \in Users |-> IF pc[u] = "running" THEN lead[u] + 1
                                    ELSE IF lead[u] > 0 THEN lead[u] - 1 ELSE 0]
        /\ UNCHANGED <<pc, kind, queue, open>>

Next == \/ \E j \in Judges : JudgeSends(j)
        \/ \E u \in Users : TestOpens(u) \/ TestSends(u) \/ TestCloses(u)
        \/ \E p \in Procs : Ends(p)
        \/ Starts \/ Tick

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
\* Tests never hold every slot, so judging goes on whatever they do.
JudgingKeepsASlot == Cardinality(Running \cap Users) < Slots

\* A health check gets its turn before the worker gives up: busy is not broken.
BusyIsNotBroken == \A j \in Judges : kind[j] = "health" => age[j] <= HealthWait

\* So does each command of a test: the student isn't told the sandbox is broken.
TestsGetTheirTurn == \A u \in Users : age[u] <= TestWait

\* Nobody waits in go-judge longer than the longest command: one round.
OneRound == \A p \in Procs : age[p] <= JudgeMax

\* Over any stretch of time a user holds a sandbox slot at most half of it, plus one test.
FairShare == \A u \in Users : lead[u] <= LongestTest
=============================================================================
