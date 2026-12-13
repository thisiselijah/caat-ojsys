---------------------------- MODULE GoJudgeFiles ----------------------------
(***************************************************************************)
(* Files a compile leaves in go-judge's file store (copyOutCached): the    *)
(* compiled program, until whoever compiled it frees it (DELETE /file/:id). *)
(* Outside the database, so no foreign key looks after them.               *)
(*                                                                         *)
(* Clients are the worker's judging tasks and the web's 測試 runs: each     *)
(* compiles, keeps the file ids while it runs the cases, then frees them   *)
(* (worker: CachedExe's Drop; web: the finally in testOnSamples), also     *)
(* when the run fails. What can go wrong, each switchable:                 *)
(*   LoseAnswer  go-judge cached the file but the answer never arrived     *)
(*               (the client gave up waiting, or the connection broke)     *)
(*   FailFree    the DELETE failed or timed out (only logged)              *)
(*   Crash       the client's process died holding ids (a restart, OOM)    *)
(* Sweep: go-judge runs with -file-timeout, which deletes every file TTL   *)
(* after it was made, held or not.                                         *)
(*                                                                         *)
(* Time is in ticks; a client holds its files at most MaxHold ticks (the   *)
(* longest judging can take: orphans.py works it out from the limits).     *)
(* Run by orphans.py, which checks this against the code.                  *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Clients, TTL, MaxHold, MaxTime, Files,
          LoseAnswer, FailFree, Crash, Sweep

VARIABLES
  now,      \* the clock
  store,    \* files in go-judge: a set of [id, born]
  cl,       \* per client: [st |-> "idle" | "compiling" | "holding", ids, since]
  made,     \* files made so far (ids are never reused)
  swept     \* a file was swept while its client still held it

vars == <<now, store, cl, made, swept>>

File(id) == [id |-> id, born |-> now]
Held(id) == \E c \in Clients : id \in cl[c].ids

Init ==
  /\ now = 0
  /\ store = {}
  /\ cl = [c \in Clients |-> [st |-> "idle", ids |-> {}, since |-> 0]]
  /\ made = 0
  /\ swept = FALSE

Idle == [st |-> "idle", ids |-> {}, since |-> 0]
Remove(ids) == {f \in store : f.id \notin ids}

\* A request to compile goes out.
Send(c) ==
  /\ cl[c].st = "idle"
  /\ cl' = [cl EXCEPT ![c].st = "compiling"]
  /\ UNCHANGED <<now, store, made, swept>>

\* It didn't compile, or go-judge was unreachable: nothing was cached.
NoFile(c) ==
  /\ cl[c].st = "compiling"
  /\ cl' = [cl EXCEPT ![c] = Idle]
  /\ UNCHANGED <<now, store, made, swept>>

\* Compiled: the file is cached and its id comes back.
Compiled(c) ==
  /\ cl[c].st = "compiling"
  /\ made < Files
  /\ store' = store \cup {File(made)}
  /\ cl' = [cl EXCEPT ![c] = [st |-> "holding", ids |-> {made}, since |-> now]]
  /\ made' = made + 1
  /\ UNCHANGED <<now, swept>>

\* Compiled, but the answer is lost on the way: nobody knows the id.
Lost(c) ==
  /\ LoseAnswer
  /\ cl[c].st = "compiling"
  /\ made < Files
  /\ store' = store \cup {File(made)}
  /\ cl' = [cl EXCEPT ![c] = Idle]
  /\ made' = made + 1
  /\ UNCHANGED <<now, swept>>

\* Done judging (or judging failed): the ids are freed.
Free(c) ==
  /\ cl[c].st = "holding"
  /\ store' = Remove(cl[c].ids)
  /\ cl' = [cl EXCEPT ![c] = Idle]
  /\ UNCHANGED <<now, made, swept>>

\* The same, but the DELETE fails: the files stay.
FreeFailed(c) ==
  /\ FailFree
  /\ cl[c].st = "holding"
  /\ cl' = [cl EXCEPT ![c] = Idle]
  /\ UNCHANGED <<now, store, made, swept>>

\* The process dies: whatever it held, nobody frees.
Die(c) ==
  /\ Crash
  /\ cl[c].st # "idle"
  /\ cl' = [cl EXCEPT ![c] = Idle]
  /\ UNCHANGED <<now, store, made, swept>>

\* Time passes; nobody holds files longer than MaxHold. With Sweep, go-judge
\* deletes the files that reach TTL.
Tick ==
  /\ now < MaxTime
  /\ \A c \in Clients : cl[c].st = "holding" => now + 1 - cl[c].since <= MaxHold
  /\ now' = now + 1
  /\ LET old == {f \in store : now' - f.born >= TTL}
     IN /\ store' = IF Sweep THEN store \ old ELSE store
        /\ swept' = (swept \/ (Sweep /\ \E f \in old : Held(f.id)))
  /\ UNCHANGED <<cl, made>>

Next ==
  \/ \E c \in Clients : Send(c) \/ NoFile(c) \/ Compiled(c) \/ Lost(c)
                        \/ Free(c) \/ FreeFailed(c) \/ Die(c)
  \/ Tick

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ now \in 0..MaxTime
  /\ \A c \in Clients : cl[c].st \in {"idle", "compiling", "holding"}

(* No orphan: a file nobody holds any more is gone. *)
NoOrphan == \A f \in store : Held(f.id)

(* Orphans are reclaimed: none lives past TTL. *)
OrphansExpire == \A f \in store : ~Held(f.id) => now - f.born < TTL

(* The sweep never takes a file still in use. *)
NeverSweptInUse == ~swept
=============================================================================
