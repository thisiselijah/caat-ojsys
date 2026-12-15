------------------------------ MODULE Sessions ------------------------------
(***************************************************************************)
(* A stolen login cookie (a shared classroom computer, a copied browser    *)
(* profile): which ways out actually shut it out.                          *)
(*                                                                         *)
(* The attacker has a copy of EVERY session cookie the account was ever    *)
(* given, and may try any of them at any moment. It cannot sign a cookie   *)
(* of its own (that needs SESSION_SECRET: HS256).                          *)
(*                                                                         *)
(* A cookie (src/lib/session.ts createSession) carries sid, version (the   *)
(* account's session_version then) and its expiry, MAX_AGE after it was    *)
(* made. getCurrentUser (src/lib/auth.ts) lets it in when:                 *)
(*   - not expired (jwtVerify)                                             *)
(*   - the account exists, with that session_version                      *)
(*   - its sid isn't in revoked_sessions                                   *)
(* The ways out:                                                           *)
(*   Logout     deleteSession: revoked_sessions gets the sid until         *)
(*              now() + MAX_AGE; old rows are swept at any logout          *)
(*   Password   /password, or a reset link (setPassword): version + 1,     *)
(*              every reset link of the account deleted; the browser that  *)
(*              changed it gets a new cookie                               *)
(*   Delete     the teacher deletes the account                            *)
(* (During an exam only the latest login gets in too: Deadline.tla,       *)
(* ExamVisibility.tla.)                                                    *)
(* Reset links: made by 忘記密碼, used once (DELETE ... RETURNING in the    *)
(* transaction that sets the password).                                    *)
(*                                                                         *)
(* Designs (what the checks are for):                                      *)
(*   "now"         the code                                                *)
(*   "shortRevoke" a logout remembered for 1 unit of time, not TTL         *)
(*   "noVersion"   a new password doesn't bump session_version             *)
(*   "keepLinks"   a new password leaves the other reset links alive       *)
(*   "notOnce"     a reset link checked, then used, not deleted            *)
(* ClockBack: the web server's clock may be set back, after the fact, by   *)
(* this much (0: the web app and PostgreSQL read one clock: one VM).       *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS MaxTime,   \* the clock runs 0..MaxTime
          TTL,       \* MAX_AGE: a cookie's life, and how long a logout is remembered
          MaxSids,   \* logins (a password change is one too), at most
          MaxLinks,  \* reset links, at most
          ClockBack, \* how far the web server's clock may be set back, once
          Design

ASSUME Design \in {"now", "shortRevoke", "noVersion", "keepLinks", "notOnce"}

VARIABLES now,      \* PostgreSQL's clock
          web,      \* the web server's clock (cookies are signed and checked by it)
          jumped,   \* was it set back yet
          version,  \* users.session_version
          active,   \* users.active_session: the latest login
          exists,   \* the account
          cookies,  \* every cookie ever given out: the attacker has them all
          revoked,  \* revoked_sessions: [sid, until]
          links,    \* live reset links: [id, ver] (ver: session_version when made)
          made,     \* reset links made so far
          claimed,  \* "notOnce": links checked, not yet used
          \* ghosts, for the properties
          loggedOut,  \* sids logged out
          uses,       \* link id -> passwords it set
          stale,      \* a link set the password though another password came after it was made
          pw          \* passwords set so far

vars == <<now, web, jumped, version, active, exists, cookies, revoked, links, made, claimed,
          loggedOut, uses, stale, pw>>

Sids == 1..MaxSids
Links == 1..MaxLinks

Init == /\ now = 0 /\ web = 0 /\ jumped = FALSE
        /\ version = 0 /\ active = 0 /\ exists = TRUE
        /\ cookies = {} /\ revoked = {} /\ links = {} /\ made = 0 /\ claimed = {}
        /\ loggedOut = {} /\ uses = [l \in Links |-> 0] /\ stale = FALSE /\ pw = 0

\* getCurrentUser, for a cookie, now.
LetsIn(c) == /\ web < c.exp
             /\ exists
             /\ c.ver = version
             /\ ~\E r \in revoked : r.sid = c.sid

NextSid == Cardinality(cookies) + 1

\* createSession: a new sid, the latest login.
NewCookie(ver, p) == [sid |-> NextSid, ver |-> ver, exp |-> web + TTL, pw |-> p]

Tick == /\ now < MaxTime
        /\ now' = now + 1 /\ web' = web + 1
        /\ UNCHANGED <<jumped, version, active, exists, cookies, revoked, links, made, claimed, loggedOut, uses, stale, pw>>

SetBack == /\ ClockBack > 0 /\ ~jumped /\ web >= ClockBack
           /\ web' = web - ClockBack /\ jumped' = TRUE
           /\ UNCHANGED <<now, version, active, exists, cookies, revoked, links, made, claimed, loggedOut, uses, stale, pw>>

Login == /\ exists /\ NextSid <= MaxSids
         /\ cookies' = cookies \cup {NewCookie(version, pw)}
         /\ active' = NextSid
         /\ UNCHANGED <<now, web, jumped, version, exists, revoked, links, made, claimed, loggedOut, uses, stale, pw>>

\* deleteSession, by the browser holding c (whether or not c still lets anyone in).
Logout(c) == /\ revoked' = {r \in revoked : r.until >= now}   \* the sweep
                           \cup {[sid |-> c.sid, until |-> now + (IF Design = "shortRevoke" THEN 1 ELSE TTL)]}
             /\ loggedOut' = loggedOut \cup {c.sid}
             /\ UNCHANGED <<now, web, jumped, version, active, exists, cookies, links, made, claimed, uses, stale, pw>>

\* setPassword, then (from /password) a new cookie for the browser that did it.
NewVersion == IF Design = "noVersion" THEN version ELSE version + 1
\* kept: the links left if setPassword didn't delete them.
SetPassword(newCookie, kept) ==
  /\ version' = NewVersion
  /\ pw' = pw + 1
  /\ links' = IF Design = "keepLinks" THEN kept ELSE {}
  /\ IF newCookie /\ NextSid <= MaxSids
       THEN cookies' = cookies \cup {NewCookie(NewVersion, pw + 1)} /\ active' = NextSid
       ELSE UNCHANGED <<cookies, active>>

ChangePassword(c) == /\ LetsIn(c)
                     /\ SetPassword(TRUE, links)
                     /\ UNCHANGED <<now, web, jumped, exists, revoked, made, claimed, loggedOut, uses, stale>>

RequestLink == /\ exists /\ made < MaxLinks
               /\ made' = made + 1
               /\ links' = links \cup {[id |-> made + 1, pw |-> pw]}
               /\ UNCHANGED <<now, web, jumped, version, active, exists, cookies, revoked, claimed, loggedOut, uses, stale, pw>>

\* completeReset. The code: DELETE the link RETURNING, and set the password, in one transaction.
UseLink(l) == /\ exists /\ Design # "notOnce" /\ l \in links
              /\ SetPassword(FALSE, links \ {l})
              /\ uses' = [uses EXCEPT ![l.id] = @ + 1]
              /\ stale' = (stale \/ l.pw # pw)
              /\ UNCHANGED <<cookies, active>>
              /\ UNCHANGED <<now, web, jumped, exists, cookies, revoked, made, claimed, loggedOut>>
\* "notOnce": the link looked up, then (another request meanwhile) used.
Check(l) == /\ Design = "notOnce" /\ exists /\ l \in links
            /\ claimed' = claimed \cup {l}
            /\ UNCHANGED <<now, web, jumped, version, active, exists, cookies, revoked, links, made, loggedOut, uses, stale, pw>>
Apply(l) == /\ l \in claimed
            /\ claimed' = claimed \ {l}
            /\ SetPassword(FALSE, links)
            /\ uses' = [uses EXCEPT ![l.id] = @ + 1]
            /\ stale' = (stale \/ l.pw # pw)
            /\ UNCHANGED <<cookies, active>>
            /\ UNCHANGED <<now, web, jumped, exists, revoked, made, loggedOut>>

Delete == /\ exists /\ exists' = FALSE
          /\ UNCHANGED <<now, web, jumped, version, active, cookies, revoked, links, made, claimed, loggedOut, uses, stale, pw>>

\* Named, so a counterexample says which.
LogOut == \E c \in cookies : Logout(c)
NewPassword == \E c \in cookies : ChangePassword(c)
ResetLink == \E l \in links : UseLink(l)
LookUpLink == \E l \in links : Check(l)
SetByLink == \E l \in claimed : Apply(l)

Next == \/ Tick \/ SetBack \/ Login \/ RequestLink \/ Delete
        \/ LogOut \/ NewPassword \/ ResetLink \/ LookUpLink \/ SetByLink

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
TypeOK == /\ now \in 0..MaxTime /\ version \in Nat /\ active \in 0..MaxSids
          /\ \A c \in cookies : c.sid \in Sids

(* A logged-out cookie, every copy of it, never gets in again.             *)
LoggedOutStaysOut == \A c \in cookies : c.sid \in loggedOut => ~LetsIn(c)

(* After a new password, only the cookie of the browser that set it gets   *)
(* in: every cookie from before is out.                                    *)
NewPasswordEndsOthers == \A c \in cookies : c.pw < pw => ~LetsIn(c)

(* A deleted account: nobody gets in with any cookie.                      *)
DeletedStaysOut == ~exists => \A c \in cookies : ~LetsIn(c)

(* A reset link sets the password once, and never after another password  *)
(* came after it was sent.                                                 *)
LinkOnce == /\ \A l \in Links : uses[l] <= 1
            /\ ~stale
=============================================================================
