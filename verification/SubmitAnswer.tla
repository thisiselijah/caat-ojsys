----------------------------- MODULE SubmitAnswer -----------------------------
(***************************************************************************)
(* The answer to a press of 提交 reaching the editor in the tab it was     *)
(* pressed in (tab A), when that tab or another tab of the site (tab B)    *)
(* gets it from the server. One level below Outage.tla, which takes "the   *)
(* editor shows the answer, whichever tab got it" as one step: here the    *)
(* browser's event dispatch and React's re-renders are spelled out.        *)
(*                                                                         *)
(* What the model takes from the browser and React (each one was seen in   *)
(* Chrome when the "old" design lost answers, 2026-12-22):                 *)
(*  - DOM: a dispatch runs over a copy of the listener list made when it   *)
(*    starts; a listener removed since is skipped, one added since is not  *)
(*    called.                                                              *)
(*  - HTML: an event the browser dispatches (storage, from tab B's write)  *)
(*    runs a microtask checkpoint after each listener; one dispatched from *)
(*    script (dispatchEvent, tab A's own write) does not.                  *)
(*  - React: a useSyncExternalStore subscriber that sees a change asks for *)
(*    a synchronous re-render, done in a microtask; its passive effects    *)
(*    run with it. The model lets it happen at any checkpoint, or later.   *)
(*                                                                         *)
(* Design: how the editor listens for its answer                           *)
(* (web/src/app/(app)/problems/[id]/editor-panel.tsx):                     *)
(*   "old"         a useEffect with myKey and startCooldown in its deps;   *)
(*                 startCooldown was a new function every render, so       *)
(*                 every render replaced the listener                      *)
(*   "stableDeps"  the same effect with stable deps: replaced only when    *)
(*                 myKey changes                                           *)
(*   "fixed"       subscribed once at mount, never replaced; it reads the  *)
(*                 latest myKey (useEffectEvent)                           *)
(*                                                                         *)
(* Run by verification/submit_answer.py.                                   *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS Design, Via, MaxRenders

ASSUME Design \in {"old", "stableDeps", "fixed"}
(* Which tab may get the server's answer first. *)
ASSUME Via \subseteq {"thisTab", "otherTab"} /\ Via # {}
ASSUME MaxRenders \in Nat

(* Tab A's listeners for changes of the two stored lists, in the order they were   *)
(* added: PendingSubmissions in the root layout (it sends presses), the            *)
(* useSyncExternalStore subscribers (usePendingSubmissions, the banner), and the   *)
(* editor's listener for its answer, gen telling a replaced one from its successor. *)
Sender    == [kind |-> "sender", gen |-> 0]
Store     == [kind |-> "store", gen |-> 0]
Editor(g) == [kind |-> "editor", gen |-> g]
IsListener(l) == l \in {Sender, Store} \/ (l.kind = "editor" /\ l.gen \in Nat)
IsListeners(s) == \A j \in 1..Len(s) : IsListener(s[j])

Event == [src : {"storage", "sync"}, list : {"answers", "pending"}]

VARIABLES
    listeners,  \* tab A's listeners, in order
    gen,        \* the editor listener's generation
    events,     \* change events tab A still has to dispatch
    disp,       \* the dispatch going on (on): the copied list, the next listener, the kind
    renderDue,  \* React has a synchronous re-render to do
    renders,    \* re-renders for other reasons so far (the cooldown's countdown, polling)
    answer,     \* the answer in localStorage: "none", "stored", or "taken" by the editor
    pending,    \* the press is still in the pending list
    waiting,    \* the editor's myKey, as of the last render: it waits for this answer
    shown,      \* the editor took the answer: the button works again, and the cooldown started
    arrived     \* the server's answer came back to one of the tabs

vars == <<listeners, gen, events, disp, renderDue, renders, answer, pending, waiting, shown, arrived>>

NoDispatch == [on |-> FALSE, clone |-> <<>>, i |-> 1, src |-> "none"]

TypeOK ==
    /\ IsListeners(listeners)
    /\ gen \in Nat
    /\ events \in Seq(Event)
    /\ disp.on \in BOOLEAN /\ IsListeners(disp.clone) /\ disp.i \in Nat /\ disp.src \in {"storage", "sync", "none"}
    /\ renderDue \in BOOLEAN /\ renders \in 0..MaxRenders
    /\ answer \in {"none", "stored", "taken"}
    /\ pending \in BOOLEAN /\ waiting \in BOOLEAN /\ shown \in BOOLEAN /\ arrived \in BOOLEAN

(* Pressed, and the press's render and effects done: React commits a click's      *)
(* update and runs its effects before the click's task ends, long before a server  *)
(* can answer. Every design has the editor's listener last: added after the press, *)
(* or at mount after the store subscribers (they come first in the component).     *)
Init ==
    /\ listeners = <<Sender, Store, Editor(0)>>
    /\ gen = 0
    /\ events = <<>>
    /\ disp = NoDispatch
    /\ renderDue = FALSE
    /\ renders = 0
    /\ answer = "none"
    /\ pending = TRUE
    /\ waiting = TRUE
    /\ shown = FALSE
    /\ arrived = FALSE

Live(l) == \E j \in 1..Len(listeners) : listeners[j] = l
NoEditor == SelectSeq(listeners, LAMBDA l : l.kind # "editor")

(* A re-render. The editor's effect runs again when its deps changed: in "old"     *)
(* always, in "stableDeps" when myKey did; "fixed" never touches its listener.     *)
Render ==
    /\ renderDue' = FALSE
    /\ waiting' = (waiting /\ ~shown)          \* setMyKey(null) when it showed the answer
    /\ IF Design = "old" \/ (Design = "stableDeps" /\ waiting' # waiting)
          THEN IF waiting'
                  THEN listeners' = Append(NoEditor, Editor(gen + 1)) /\ gen' = gen + 1
                  ELSE listeners' = NoEditor /\ gen' = gen
          ELSE UNCHANGED <<listeners, gen>>

(* Between tasks, no write of tab A half dispatched. *)
TaskBoundary == ~disp.on /\ (IF events = <<>> THEN TRUE ELSE Head(events).src = "storage")

(* Tab B gets the answer and settles it (settle in src/lib/pending-submissions.ts):  *)
(* writes the answers, then the pending list; tab A gets a storage event for each,  *)
(* each in a task of its own.                                                       *)
ArriveOther ==
    /\ "otherTab" \in Via /\ ~arrived /\ TaskBoundary
    /\ arrived' = TRUE /\ answer' = "stored" /\ pending' = FALSE
    /\ events' = <<[src |-> "storage", list |-> "answers"], [src |-> "storage", list |-> "pending"]>>
    /\ UNCHANGED <<listeners, gen, disp, renderDue, renders, waiting, shown>>

(* Tab A gets it: the same two writes in one task, each dispatched at once from   *)
(* script (write → dispatchEvent), the second after the first's dispatch is done.  *)
ArriveThis ==
    /\ "thisTab" \in Via /\ ~arrived /\ TaskBoundary
    /\ arrived' = TRUE
    /\ events' = <<[src |-> "sync", list |-> "answers"], [src |-> "sync", list |-> "pending"]>>
    /\ UNCHANGED <<listeners, gen, disp, renderDue, renders, answer, pending, waiting, shown>>

(* A dispatch begins: the listener list is copied. Tab A's own write happens right *)
(* before its dispatch; tab B's happened before the event was queued.              *)
StartDispatch ==
    /\ ~disp.on /\ events # <<>>
    /\ LET e == Head(events) IN
       /\ disp' = [on |-> TRUE, clone |-> listeners, i |-> 1, src |-> e.src]
       /\ events' = Tail(events)
       /\ IF e.src = "sync" /\ e.list = "answers" THEN answer' = "stored" ELSE UNCHANGED answer
       /\ IF e.src = "sync" /\ e.list = "pending" THEN pending' = FALSE ELSE UNCHANGED pending
    /\ UNCHANGED <<listeners, gen, renderDue, renders, waiting, shown, arrived>>

(* The next listener of the copy runs, unless it was removed since the dispatch    *)
(* began. A store subscriber sees the list changed and asks for a re-render. The   *)
(* editor's listener reads localStorage (readAnswers) and takes its answer: in     *)
(* "old" and "stableDeps" by the key it was made with (it exists only while        *)
(* waiting), in "fixed" by the latest myKey. Taking it removes it from the list    *)
(* (dismissAnswer) and sets state, so React re-renders.                            *)
Invoke ==
    /\ disp.on /\ disp.i <= Len(disp.clone)
    /\ LET l     == disp.clone[disp.i]
           runs  == Live(l)
           takes == runs /\ l.kind = "editor" /\ answer = "stored" /\ (Design # "fixed" \/ waiting)
       IN
       /\ IF takes THEN answer' = "taken" /\ shown' = TRUE ELSE UNCHANGED <<answer, shown>>
       /\ renderDue' = (renderDue \/ takes \/ (runs /\ l.kind = "store"))
    /\ disp' = [disp EXCEPT !.i = @ + 1]
    /\ UNCHANGED <<listeners, gen, events, renders, pending, waiting, arrived>>

EndDispatch ==
    /\ disp.on /\ disp.i > Len(disp.clone)
    /\ disp' = NoDispatch
    /\ UNCHANGED <<listeners, gen, events, renderDue, renders, answer, pending, waiting, shown, arrived>>

(* React does the re-render it was asked for: at a microtask checkpoint, which in  *)
(* a browser-dispatched event comes between two listeners, or between tasks.       *)
Flush ==
    /\ renderDue
    /\ IF disp.on THEN disp.src = "storage" ELSE TaskBoundary
    /\ Render
    /\ UNCHANGED <<events, disp, renders, answer, pending, shown, arrived>>

(* A re-render for another reason, between tasks: the countdown, polling. *)
OtherRender ==
    /\ renders < MaxRenders /\ TaskBoundary
    /\ renders' = renders + 1
    /\ Render
    /\ UNCHANGED <<events, disp, answer, pending, shown, arrived>>

Next == ArriveOther \/ ArriveThis \/ StartDispatch \/ Invoke \/ EndDispatch \/ Flush \/ OtherRender

Spec == Init /\ [][Next]_vars

(* Every event the answer caused has been dispatched, and React has nothing left to do. *)
Quiet == arrived /\ events = <<>> /\ ~disp.on /\ ~renderDue

(* By then the editor has shown the answer (and started the cooldown) ... *)
Answered == Quiet => shown
(* ... and taken it out of localStorage: none left behind, unclaimed. *)
NoLeftover == Quiet => answer = "taken"
(* It never shows an answer the server didn't give. *)
OnlyReal == shown => arrived
=============================================================================
