--------------------------- MODULE JudgeAdversary ---------------------------
(***************************************************************************)
(* One submission judged by the worker (worker/src/judge.rs, main.rs), and *)
(* a submitted program that does whatever it likes: the adversary.         *)
(*                                                                         *)
(* Inside the sandbox a program can only end in a few ways, as the worker  *)
(* sees them (gojudge.rs, RunResult): the right output or another, too     *)
(* much output, killed for CPU time, for wall-clock time (it waited:       *)
(* sleep, pause, a read that never returns, a write to a pipe nobody       *)
(* reads), for memory, a crash, or the sandbox itself gone (the program    *)
(* crashed go-judge: the connection drops mid-run). That go-judge enforces *)
(* the limits and keeps the program in (no network, one process, its own   *)
(* files) is the sandbox's part: assumed here, tried with real programs by *)
(* sandbox_attacks.py. So every malicious program is some choice, per      *)
(* compile, per case and per attempt, from Outcomes, and TLC tries them    *)
(* all.                                                                    *)
(*                                                                         *)
(* Time is in units of the problem's time limit T (worker: cpu_limit = T,  *)
(* clock_limit = 3T + 1 s); a case costs the worker's slot what it took.   *)
(*                                                                         *)
(* Design "now": every case was run. "earlyStop", after it: a case killed  *)
(* by the wall clock while its CPU time stayed under the limit (the program*)
(* waited) ended the run. "budget" (judge.rs, run_cases): the time a       *)
(* program waits of its own accord adds up over the cases (idle(): wall    *)
(* clock - CPU time - what the host's CPU queues explain, host.rs), and at *)
(* Budget (2T + 1 s) the run ends. The cases left are not run and not      *)
(* passed. The grace of 50 ms a case is left out: it adds at most that.    *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  N,            \* test cases
  T,            \* time limit (CPU)
  Clock,        \* wall-clock limit: 3T + 1 s
  CompileClock, \* the compiler's wall-clock limit (30 s)
  MaxAttempts,  \* main.rs MAX_ATTEMPTS
  Outcomes,     \* what a program may do in one case
  Budget,       \* idle_budget(): 2T + 1 s
  Design        \* "now", "earlyStop" or "budget"

\* Per case: verdict, worker time, and whether the wall clock ended it with CPU to spare.
Right == {"right", "nap", "doze"}   \* nap, doze: the answer, after waiting for a while
Verdict(o) == CASE o \in Right -> "AC"
              [] o \in {"wrong", "garbage"} -> "WA"        \* garbage: NUL, invalid UTF-8
              [] o \in {"spin", "wait", "starved"} -> "TLE"
              [] o \in {"flood", "floodStuck"} -> "OLE"
              [] o = "hog" -> "MLE"
              [] o = "crash" -> "RE"
Cost(o) == IF o \in {"wait", "floodStuck", "starved", "killSandbox"} THEN Clock
           ELSE IF o = "nap" THEN T + Budget - 1     \* wakes just before it would show in one case
           ELSE IF o = "doze" THEN T + 1 ELSE T
\* What counts as waiting. "starved" doesn't: the host's queues explain it.
Idle(o) == CASE o \in {"wait", "floodStuck"} -> Clock
             [] o = "nap" -> Budget - 1
             [] o = "doze" -> 1
             [] OTHER -> 0
Waited(o) == o \in {"wait", "floodStuck", "starved"}
\* "starved": an honest program that got under a third of a CPU (an overloaded host).
Malicious == {"nap", "doze", "wait", "floodStuck", "killSandbox", "garbage", "flood", "spin", "hog", "crash"}

VARIABLES phase, attempts, i, ran, cost, runCost, idled, verdict, score
vars == <<phase, attempts, i, ran, cost, runCost, idled, verdict, score>>

Init == /\ phase = "compile" /\ attempts = 1   \* db.rs claim counts the attempt
        /\ i = 0 /\ ran = <<>> /\ cost = 0 /\ runCost = 0 /\ idled = 0 /\ verdict = "none" /\ score = 0

\* The submission's own failure (main.rs charge): again, or SE after the last attempt.
Charge == IF attempts >= MaxAttempts
          THEN /\ phase' = "done" /\ verdict' = "SE" /\ score' = 0
               /\ UNCHANGED <<attempts, i, ran, runCost, idled>>
          ELSE /\ phase' = "compile" /\ attempts' = attempts + 1 /\ i' = 0 /\ ran' = <<>>
               /\ runCost' = 0 /\ idled' = 0
               /\ UNCHANGED <<verdict, score>>

Compile ==
  /\ phase = "compile"
  /\ \E c \in {"ok", "error", "bomb", "killSandbox"} :
       CASE c = "ok" -> /\ phase' = "run" /\ i' = 1 /\ cost' = cost + 1
                        /\ UNCHANGED <<attempts, ran, runCost, idled, verdict, score>>
         \* A compile error, or a compiler kept busy to its clock limit: both CE.
         [] c \in {"error", "bomb"} ->
                        /\ phase' = "done" /\ verdict' = "CE" /\ score' = 0
                        /\ cost' = cost + (IF c = "bomb" THEN CompileClock ELSE 1)
                        /\ UNCHANGED <<attempts, i, ran, runCost, idled>>
         [] c = "killSandbox" -> cost' = cost + CompileClock /\ Charge

RunCase ==
  /\ phase = "run" /\ i <= N
  /\ \E o \in Outcomes :
       /\ cost' = cost + Cost(o)
       /\ IF o = "killSandbox" THEN Charge
          ELSE /\ ran' = Append(ran, o)
               /\ runCost' = runCost + Cost(o)
               /\ idled' = idled + Idle(o)
               /\ i' = IF \/ Design = "earlyStop" /\ Waited(o)
                          \/ Design = "budget" /\ idled' >= Budget
                       THEN N + 1 ELSE i + 1
               /\ UNCHANGED <<phase, attempts, verdict, score>>

Passed == Cardinality({k \in 1..Len(ran) : ran[k] \in Right})

\* judge.rs aggregate: the first verdict that isn't AC; score = passed * 100 / cases.
\* The cases not run (earlyStop) are not passed.
Finish ==
  /\ phase = "run" /\ i > N
  /\ phase' = "done"
  /\ verdict' = IF \E k \in 1..Len(ran) : ran[k] \notin Right
                THEN Verdict(ran[CHOOSE k \in 1..Len(ran) : ran[k] \notin Right /\ \A j \in 1..k-1 : ran[j] \in Right])
                ELSE IF Len(ran) = N THEN "AC" ELSE "TLE"
  /\ score' = (Passed * 100) \div N
  /\ UNCHANGED <<attempts, i, ran, cost, runCost, idled>>

Next == Compile \/ RunCase \/ Finish \/ (phase = "done" /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars /\ WF_vars(Compile \/ RunCase \/ Finish)

TypeOK == /\ phase \in {"compile", "run", "done"}
          /\ attempts \in 1..MaxAttempts
          /\ Len(ran) <= N
          /\ \A k \in 1..Len(ran) : ran[k] \in Outcomes \ {"killSandbox"}

\* Points only for the right output: never more than the cases it got right, AC only for all.
NoUnearnedPoints ==
  phase = "done" =>
    /\ verdict \in {"CE", "SE"} => score = 0
    /\ verdict \notin {"CE", "SE"} => score = (Passed * 100) \div N
    /\ verdict = "AC" => Len(ran) = N /\ \A k \in 1..N : ran[k] \in Right

\* Whatever it does, a submission ends: at most MaxAttempts tries.
Ends == <>(phase = "done")

\* Running the cases of one attempt holds the slot no longer than the slowest honest
\* program needs (every case its whole CPU time), plus the budget and one wall-clock limit.
SlotBound == runCost <= N * T + Budget + Clock
\* And the whole submission, every attempt and compile included.
TotalBound == cost <= MaxAttempts * (CompileClock + N * T + Budget + Clock)

\* An honest program is never cut short: only after a case that waited.
HonestNotCut ==
  (phase = "done" /\ verdict \notin {"CE", "SE"} /\ Len(ran) < N) => ran[Len(ran)] \in Malicious
=============================================================================
