------------------------------ MODULE Guessing ------------------------------
(***************************************************************************)
(* Guessing a password at the login form (src/app/actions/auth.ts login,   *)
(* src/lib/throttle.ts).                                                   *)
(*                                                                         *)
(* Every attempt is counted under a key before the password is looked at:  *)
(*   device:<id>   a browser that has signed in as this user before (its   *)
(*                 own signed "device" cookie)                             *)
(*   user:<id>     any other browser                                       *)
(*   unknown:<h>   an account that doesn't exist                           *)
(* allowAttempt: DELETE rows started more than the window ago; then one    *)
(* INSERT ... ON CONFLICT DO UPDATE attempts = least(attempts + 1, Max+1); *)
(* allowed while attempts <= Max. A sign-in that succeeds deletes its key's *)
(* row. Two separate statements: parallel requests interleave between them. *)
(*                                                                         *)
(* The attacker sends any number of guesses, Par of them at a time, from   *)
(* browsers the account never signed in on; none is the password. The     *)
(* owner signs in now and then from the known device, and (OwnerNew times) *)
(* from a new browser.                                                     *)
(*                                                                         *)
(* World B runs beside it: the same attacker, the same timing, but the     *)
(* account doesn't exist (key unknown:). If the attacker's answers ever    *)
(* differ, it can tell whether an account exists.                         *)
(*                                                                         *)
(* Designs:                                                                *)
(*   "now"           the code                                              *)
(*   "readThenWrite" count read, then written back (not one statement)    *)
(*   "checkFirst"    the password looked at before the attempt is counted *)
(*   "sharedKey"     one key per account: no device key                   *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Max,       \* MAX_ATTEMPTS
          Window,    \* WINDOW_MINUTES, in ticks
          MaxTime,
          Par,       \* the attacker's requests in flight at once
          OwnerNew,  \* the owner's sign-ins from a new browser, at most
          Design

ASSUME Design \in {"now", "readThenWrite", "checkFirst", "sharedKey"}

Reqs == 1..Par
None == [n |-> 0, at |-> 0]         \* no row

VARIABLES now,
          user,     \* the row of user:<id>
          device,   \* the row of device:<the owner's browser>
          ghost,    \* world B: the row of unknown:<h>
          req,      \* the attacker's requests: phase, and what readThenWrite read
          \* ghosts
          checks,   \* the attacker's guesses whose password was compared
          made,     \* rows of user:<id> started
          clears,   \* rows of user:<id> deleted by the owner signing in
          news,     \* the owner's sign-ins from a new browser
          ownerOut, \* the owner, on the known device, was refused
          differs   \* the attacker got different answers in the two worlds

vars == <<now, user, device, ghost, req, checks, made, clears, news, ownerOut, differs>>

Init == /\ now = 0 /\ user = None /\ device = None /\ ghost = None
        /\ req = [r \in Reqs |-> [phase |-> "idle", readA |-> 0, readB |-> 0]]
        /\ checks = 0 /\ made = 0 /\ clears = 0 /\ news = 0 /\ ownerOut = FALSE /\ differs = FALSE

Swept(row) == IF row.n > 0 /\ row.at + Window < now THEN None ELSE row
\* The upsert: from what is there (n), the row after it.
Bump(row, n) == IF n = 0 THEN [n |-> 1, at |-> now] ELSE [row EXCEPT !.n = IF n + 1 <= Max + 1 THEN n + 1 ELSE Max + 1]
Allowed(n) == n + 1 <= Max

Tick == /\ now < MaxTime /\ now' = now + 1
        /\ UNCHANGED <<user, device, ghost, req, checks, made, clears, news, ownerOut, differs>>

\* A guess: sweep, count (or check first), compare the password.
Start(r) == /\ req[r].phase = "idle"
            /\ req' = [req EXCEPT ![r].phase = IF Design = "checkFirst" THEN "early" ELSE "sweep"]
            /\ UNCHANGED <<now, user, device, ghost, checks, made, clears, news, ownerOut, differs>>
Early(r) == /\ req[r].phase = "early"
            /\ checks' = checks + 1
            /\ req' = [req EXCEPT ![r].phase = "sweep"]
            /\ UNCHANGED <<now, user, device, ghost, made, clears, news, ownerOut, differs>>
Sweep(r) == /\ req[r].phase = "sweep"
            /\ user' = Swept(user) /\ ghost' = Swept(ghost)
            /\ req' = [req EXCEPT ![r].phase = IF Design = "readThenWrite" THEN "read" ELSE "count"]
            /\ UNCHANGED <<now, device, checks, made, clears, news, ownerOut, differs>>
\* Counted from n (world A) and m (world B).
Counted(r, n, m) == /\ user' = Bump(user, n) /\ ghost' = Bump(ghost, m)
                    /\ made' = made + (IF n = 0 THEN 1 ELSE 0)
                    /\ differs' = (differs \/ Allowed(n) # Allowed(m))
                    /\ req' = [req EXCEPT ![r].phase =
                                 IF Allowed(n) /\ Design # "checkFirst" THEN "check" ELSE "idle"]
Count(r) == /\ req[r].phase = "count"
            /\ Counted(r, user.n, ghost.n)
            /\ UNCHANGED <<now, device, checks, clears, news, ownerOut>>
Read(r) == /\ req[r].phase = "read"
           /\ req' = [req EXCEPT ![r] = [phase |-> "write", readA |-> user.n, readB |-> ghost.n]]
           /\ UNCHANGED <<now, user, device, ghost, checks, made, clears, news, ownerOut, differs>>
Write(r) == /\ req[r].phase = "write"
            /\ Counted(r, req[r].readA, req[r].readB)
            /\ UNCHANGED <<now, device, checks, clears, news, ownerOut>>
Check(r) == /\ req[r].phase = "check"
            /\ checks' = checks + 1
            /\ req' = [req EXCEPT ![r].phase = "idle"]
            /\ UNCHANGED <<now, user, device, ghost, made, clears, news, ownerOut, differs>>

\* The owner on the known device (sharedKey: there is only user:<id>): the right password.
OwnerDevice == IF Design = "sharedKey"
  THEN LET row == Swept(user) IN
       /\ ownerOut' = (ownerOut \/ ~Allowed(row.n))
       /\ user' = IF Allowed(row.n) THEN None ELSE Bump(row, row.n)
       /\ clears' = clears + (IF Allowed(row.n) /\ row.n > 0 THEN 1 ELSE 0)
       /\ UNCHANGED <<now, device, ghost, req, checks, made, news, differs>>
  ELSE LET row == Swept(device) IN
       /\ ownerOut' = (ownerOut \/ ~Allowed(row.n))
       /\ device' = IF Allowed(row.n) THEN None ELSE Bump(row, row.n)
       /\ UNCHANGED <<now, user, ghost, req, checks, made, clears, news, differs>>

\* The owner from a new browser: user:<id>, like the attacker. Signed in: the row goes.
OwnerNewBrowser == LET row == Swept(user) IN
  /\ news < OwnerNew
  /\ news' = news + 1
  /\ user' = IF Allowed(row.n) THEN None ELSE Bump(row, row.n)
  /\ clears' = clears + (IF Allowed(row.n) /\ row.n > 0 THEN 1 ELSE 0)
  /\ UNCHANGED <<now, device, ghost, req, checks, made, ownerOut, differs>>

Next == \/ Tick \/ OwnerDevice \/ OwnerNewBrowser
        \/ \E r \in Reqs : Start(r) \/ Early(r) \/ Sweep(r) \/ Count(r) \/ Read(r) \/ Write(r) \/ Check(r)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* At most Max guesses are compared per row of user:<id>, however many are *)
(* sent at once.                                                           *)
MaxPerRow == checks <= Max * made

(* A row starts at most once a window, apart from the owner signing in     *)
(* from a new browser: so the guesses are at most Max per window.          *)
RowsPerWindow == made <= 1 + now \div (Window + 1) + clears

(* The attacker can't lock the owner out of the browser they use.          *)
OwnerKeepsDevice == ~ownerOut

(* The attacker's answers don't tell whether the account exists.           *)
NoEnumeration == ~differs
=============================================================================
