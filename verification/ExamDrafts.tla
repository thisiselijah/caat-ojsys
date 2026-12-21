------------------------------ MODULE ExamDrafts ------------------------------
(***************************************************************************)
(* The code a student types during an exam, in the browser: the editor of  *)
(* each tab that has the problem open (what it shows), and the draft in    *)
(* localStorage (web/src/app/(app)/problems/[id]/editor-panel.tsx: every   *)
(* edit saves the whole text under the problem's key; a page that opens    *)
(* loads it). Tabs, reloads, closing a tab, the idle logout                *)
(* (web/src/components/idle-logout.tsx: clearDrafts, then the login page,  *)
(* which clears them again) and logging in again, in every order.          *)
(*                                                                         *)
(* A text is the set of edits it holds. Typing adds one edit to what the   *)
(* tab shows; the tab then saves what it shows, the whole of it.           *)
(*                                                                         *)
(* Design:                                                                 *)
(*   "now"         as the code is: no tab hears of another's saves; the   *)
(*                 idle logout clears every draft                          *)
(*   "syncTabs"    a tab takes up the draft when another tab saves it      *)
(*                 (the storage event), the idle logout as now             *)
(*   "keepInExam"  syncTabs, and drafts are not cleared during an exam     *)
(*   "noIdleInExam" syncTabs, and no idle logout during an exam            *)
(*                                                                         *)
(* syncTabs assumes the student can't type in a tab before it has heard    *)
(* of the other tab's last save: switching tabs takes a person far longer  *)
(* than a storage event takes to arrive.                                   *)
(*                                                                         *)
(* Run by verification/exam_drafts.py.                                     *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Design, Tabs, MaxEdits, MaxLogouts

ASSUME Design \in {"now", "syncTabs", "keepInExam", "noIdleInExam"}

Sync == Design # "now"
Edits == 1..MaxEdits

VARIABLES
    open,     \* the tab shows the problem (logged in, page loaded)
    mem,      \* what each tab's editor shows: a set of edits
    disk,     \* the draft in localStorage
    heard,    \* syncTabs: the tab has taken up the last save made in another tab
    typed,    \* every edit the student has made
    exam,     \* the exam is still open
    loggedIn, \* the browser has a session
    logouts   \* idle logouts so far

vars == <<open, mem, disk, heard, typed, exam, loggedIn, logouts>>

TypeOK ==
    /\ open \in [Tabs -> BOOLEAN]
    /\ mem \in [Tabs -> SUBSET Edits]
    /\ disk \subseteq Edits
    /\ heard \in [Tabs -> BOOLEAN]
    /\ typed \subseteq Edits
    /\ exam \in BOOLEAN /\ loggedIn \in BOOLEAN
    /\ logouts \in 0..MaxLogouts

(* The exam is on, the student logged in, one tab has the problem open. *)
Init ==
    /\ \E t \in Tabs : open = [u \in Tabs |-> u = t]
    /\ mem = [t \in Tabs |-> {}]
    /\ disk = {}
    /\ heard = [t \in Tabs |-> TRUE]
    /\ typed = {}
    /\ exam = TRUE
    /\ loggedIn = TRUE
    /\ logouts = 0

(* Type in tab t, which then saves the whole text it shows. With syncTabs only  *)
(* once it has heard of the other tabs' last save (the assumption above). The   *)
(* other open tabs are told (a storage event on its way).                       *)
Type(t) ==
    /\ open[t] /\ Cardinality(typed) < MaxEdits
    /\ Sync => heard[t]
    /\ LET e == Cardinality(typed) + 1 IN
       /\ typed' = typed \cup {e}
       /\ mem' = [mem EXCEPT ![t] = @ \cup {e}]
       /\ disk' = mem[t] \cup {e}
       /\ heard' = [u \in Tabs |-> IF u = t \/ ~open[u] THEN heard[u] ELSE ~Sync]
    /\ UNCHANGED <<open, exam, loggedIn, logouts>>

(* syncTabs: the storage event arrives; the tab shows the saved draft. *)
Hear(t) ==
    /\ Sync /\ open[t] /\ ~heard[t]
    /\ mem' = [mem EXCEPT ![t] = disk]
    /\ heard' = [heard EXCEPT ![t] = TRUE]
    /\ UNCHANGED <<open, disk, typed, exam, loggedIn, logouts>>

(* A tab opens the problem, or is reloaded: it loads the draft. *)
Load(t) ==
    /\ loggedIn
    /\ open' = [open EXCEPT ![t] = TRUE]
    /\ mem' = [mem EXCEPT ![t] = disk]
    /\ heard' = [heard EXCEPT ![t] = TRUE]
    /\ UNCHANGED <<disk, typed, exam, loggedIn, logouts>>

Close(t) ==
    /\ open[t]
    /\ open' = [open EXCEPT ![t] = FALSE]
    /\ mem' = [mem EXCEPT ![t] = {}]
    /\ UNCHANGED <<disk, heard, typed, exam, loggedIn, logouts>>

(* Ten minutes without mouse or keyboard (reading, thinking on paper): every    *)
(* tab goes to the login page. "now" and "syncTabs" clear the drafts first.     *)
IdleLogout ==
    /\ loggedIn /\ logouts < MaxLogouts
    /\ ~(Design = "noIdleInExam" /\ exam)
    /\ loggedIn' = FALSE
    /\ logouts' = logouts + 1
    /\ open' = [t \in Tabs |-> FALSE]
    /\ mem' = [t \in Tabs |-> {}]
    /\ disk' = IF Design = "keepInExam" /\ exam THEN disk ELSE {}
    /\ UNCHANGED <<heard, typed, exam>>

LogIn ==
    /\ ~loggedIn
    /\ loggedIn' = TRUE
    /\ UNCHANGED <<open, mem, disk, heard, typed, exam, logouts>>

ExamEnds ==
    /\ exam
    /\ exam' = FALSE
    /\ UNCHANGED <<open, mem, disk, heard, typed, loggedIn, logouts>>

Next ==
    \/ \E t \in Tabs : Type(t) \/ Hear(t) \/ Load(t) \/ Close(t)
    \/ IdleLogout \/ LogIn \/ ExamEnds

Spec == Init /\ [][Next]_vars

(* While the exam is open, every edit the student made is still somewhere: in  *)
(* the draft, or on screen in an open tab. Closing the tab that holds it is the *)
(* student's choice, so an edit only in a closed tab's editor doesn't count:    *)
(* the draft must have it.                                                      *)
Kept(e) == e \in disk \/ \E t \in Tabs : open[t] /\ e \in mem[t]
NoLostWork == exam => \A e \in typed : Kept(e)

(* Stronger: one copy holds all of it, so reopening the problem shows all of it. *)
OneCopy == exam => typed \subseteq disk
=============================================================================
