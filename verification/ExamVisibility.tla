---------------------------- MODULE ExamVisibility ----------------------------
(***************************************************************************)
(* Who sees an exam's problems, when a teacher changes someone's role in   *)
(* a course while they have the site open: the server (every request) and  *)
(* the browser (what the open tab shows) together.                         *)
(*                                                                         *)
(* One person, an ordinary account (users.identity = 'student'), and an    *)
(* exam in course "A" with one problem. A teacher may change their role in *)
(* each course at any moment (setMemberRole and the member list: none,     *)
(* student, ta), the exam goes before -> during -> after, and the person   *)
(* may walk in and out of the exam room (its allowed IPs).                 *)
(*                                                                         *)
(* The person opens pages:                                                 *)
(*   "problem"    /problems/<id>             the statement (problem page)  *)
(*   "workbench"  /dashboard/problems/<id>   the statement and test data   *)
(*   "elsewhere"  any other page, which shows no statement                 *)
(* by a full load (the whole page, the sidebar too), a client-side         *)
(* navigation (the page only: layouts are kept, so the sidebar's role is   *)
(* not redrawn), or Back (the router restores the page from its cache,     *)
(* asking the server nothing).                                             *)
(*                                                                         *)
(* Design "old" is the code before the fix: a TA of any course saw every   *)
(* problem, and the dashboard had no exam lock. "fixed" is the code now    *)
(* (see exam_visibility.py for the lines it stands for): a student of the  *)
(* exam's course gets the student's rules for that exam's problems even    *)
(* when they are a TA elsewhere, and the dashboard is under the exam lock. *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Courses,     \* {"A"}, or {"A", "B"}: a second course to be a TA of
          MaxChanges,  \* role changes the teacher makes, at most
          Design       \* "old" or "fixed"

ASSUME "A" \in Courses /\ Design \in {"old", "fixed"}

VARIABLES role,     \* course -> "none" | "student" | "ta" (course_members.role)
          phase,    \* the exam: "before" | "during" | "after"
          inRoom,   \* the client's IP is one of the exam's allowed IPs
          changes,  \* role changes made so far
          tab,      \* what the open tab shows
          prev,     \* the page Back returns to
          last      \* the server's latest answer, and whether it was allowed

vars == <<role, phase, inRoom, changes, tab, prev, last>>

Roles == {"none", "student", "ta"}
Pages == {"problem", "workbench", "elsewhere"}
Blank == [page |-> "none", shows |-> FALSE, ok |-> TRUE, label |-> "none", via |-> "none", at |-> 0]

-----------------------------------------------------------------------------
(* What the server reads on each request: the roles from the database      *)
(* (getCurrentUser, taCourseIdsSql), the time from the database (now()).   *)

\* isStaff: a TA of any course gets the dashboard and the whole problem bank.
Staff == \E c \in Courses : role[c] = "ta"
StudentOfA == role["A"] = "student"
MemberOfA == role["A"] # "none"
\* openExamsFor: an exam going on in a course where the role is "student".
Locked == StudentOfA /\ phase = "during"
\* userLabel, in the sidebar: 助教 or 學生.
Label == IF Staff THEN "ta" ELSE "student"

(* The rule: what should be. A student of the exam's course sees its       *)
(* problems only as a student: during the exam from the exam room, or once *)
(* it is over; whatever else they are. Anyone else: staff see the shared   *)
(* bank (a decision of this project), others nothing.                      *)
MayRead == IF StudentOfA THEN (phase = "during" /\ inRoom) \/ phase = "after"
                         ELSE Staff

(* Whether the answer to a page carries the exam's problem.                *)
ShowsOld(p) ==
  CASE p = "workbench" -> Staff                         \* requireStaff only
    [] p = "problem" ->
         \* enforceExamLock + blockedForProblem: locked and outside the room
         \* gets the 考場 message; then getVisibleProblem (visibleTo).
         ~(Locked /\ ~inRoom) /\ (Staff \/ (MemberOfA /\ phase # "before"))
    [] OTHER -> FALSE

\* heldBackSql (before), outsideExam in requireStaff (during), as the code now.
ShowsFixed(p) ==
  CASE p = "workbench" -> Staff /\ ~(StudentOfA /\ phase \in {"before", "during"})
    [] p = "problem" ->
         ~(Locked /\ ~inRoom) /\ ((Staff /\ ~StudentOfA) \/ (MemberOfA /\ phase # "before"))
    [] OTHER -> FALSE

Shows(p) == IF Design = "fixed" THEN ShowsFixed(p) ELSE ShowsOld(p)

-----------------------------------------------------------------------------
Init == /\ role \in [Courses -> Roles]
        /\ phase = "before"
        /\ inRoom \in BOOLEAN
        /\ changes = 0
        /\ tab = Blank
        /\ prev = Blank
        /\ last = [shows |-> FALSE, ok |-> TRUE, outside |-> FALSE]

\* `at`: the role changes made so far, when the tab got this page.
Served(p, label, via) == [page |-> p, shows |-> Shows(p), ok |-> MayRead, label |-> label, via |-> via, at |-> changes]

\* The answer, judged at the time it is made: allowed? sent to a locked student outside the room?
Answer(p) == [shows |-> Shows(p), ok |-> MayRead, outside |-> Locked /\ ~inRoom]

\* A full load: the server draws the page and the sidebar.
Load(p) == /\ tab' = Served(p, Label, "load")
           /\ prev' = tab
           /\ last' = Answer(p)
           /\ UNCHANGED <<role, phase, inRoom, changes>>

\* A link inside the site: the server draws the page; the sidebar stays as it was.
Navigate(p) == /\ tab.page # "none"
               /\ tab' = Served(p, tab.label, "navigate")
               /\ prev' = tab
               /\ last' = Answer(p)
               /\ UNCHANGED <<role, phase, inRoom, changes>>

\* Back: the page as it was, from the router's cache; the server isn't asked.
Back == /\ prev.page # "none"
        /\ tab' = [prev EXCEPT !.label = tab.label, !.via = "back", !.at = changes]
        /\ prev' = tab
        /\ UNCHANGED <<role, phase, inRoom, changes, last>>

\* A teacher changes the role in a course (TA -> student included). Nothing
\* tells the open tab.
SetRole(c, r) == /\ changes < MaxChanges
                 /\ role[c] # r
                 /\ role' = [role EXCEPT ![c] = r]
                 /\ changes' = changes + 1
                 /\ UNCHANGED <<phase, inRoom, tab, prev, last>>

Tick == /\ phase # "after"
        /\ phase' = IF phase = "before" THEN "during" ELSE "after"
        /\ UNCHANGED <<role, inRoom, changes, tab, prev, last>>

Move == /\ inRoom' = ~inRoom
        /\ UNCHANGED <<role, phase, changes, tab, prev, last>>

Next == \/ \E p \in Pages : Load(p) \/ Navigate(p)
        \/ Back
        \/ \E c \in Courses, r \in Roles : SetRole(c, r)
        \/ Tick
        \/ Move

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
TypeOK == /\ role \in [Courses -> Roles]
          /\ phase \in {"before", "during", "after"}
          /\ inRoom \in BOOLEAN
          /\ changes \in 0..MaxChanges
          /\ tab.page \in Pages \cup {"none"} /\ prev.page \in Pages \cup {"none"}

(* The server never sends the problem to someone the rule doesn't allow,   *)
(* judged by the roles and the time at that request.                       *)
ServerSafe == last.shows => last.ok

(* Whatever the tab shows was allowed when it was fetched: after a change, *)
(* nothing new arrives that the new role doesn't allow.                    *)
DisplayHonest == tab.shows => tab.ok

(* Stronger: what the tab shows is allowed now. A page can't be taken back *)
(* from a screen, so this is not expected to hold.                         *)
DisplayFresh == tab.shows => MayRead

(* The sidebar's role is the current one.                                  *)
LabelFresh == tab.page # "none" => tab.label = Label

(* The question itself, as properties that fail exactly in its story: a    *)
(* former TA, now a student of the exam's course, before it starts.        *)
Demoted == StudentOfA /\ ~Staff /\ phase = "before"
\* ... has the problem on the screen, from before the change.
NotOnScreenAfterDemotion == ~(Demoted /\ tab.shows)
\* ... gets it back with Back, pressed after the change, from another page.
NotBackAfterDemotion == ~(Demoted /\ tab.shows /\ tab.via = "back" /\ tab.at = changes /\ prev.page = "elsewhere")
\* ... still sees 助教 in the sidebar.
NotTaLabelAfterDemotion == ~(Demoted /\ tab.page # "none" /\ tab.label = "ta")
\* During the exam, outside the exam room, a student of its course gets the problem.
NoProblemOutsideRoom == ~(last.shows /\ last.outside)
=============================================================================
