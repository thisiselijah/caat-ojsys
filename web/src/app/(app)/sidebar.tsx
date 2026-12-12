import { unlessDatabaseDown } from "@/db/errors";
import { getCurrentUser, isStaff, isTeacher, userLabel } from "@/lib/auth";
import { examLock } from "@/lib/exam";
import { getListedCourses } from "@/lib/student";
import { SidebarShell } from "./sidebar-shell";

/**
 * Loads the viewer's courses + assignments for the sidebar. Reads cookies: render inside <Suspense>.
 * Without the database, the empty sidebar: the page below still says what happened.
 */
export async function Sidebar() {
  return unlessDatabaseDown(loadSidebar, <SidebarSkeleton />);
}

async function loadSidebar() {
  const user = await getCurrentUser();
  if (!user) return null; // pages redirect logged-out visitors themselves

  // During an exam: the exam only (src/lib/exam.ts).
  const lock = await examLock(user.id);
  const examIds = new Set(lock?.exams.map((e) => e.id));
  const courses = (await getListedCourses(user))
    .map((c) => (lock ? { ...c, assignments: c.assignments.filter((a) => examIds.has(a.id)) } : c))
    .filter((c) => !lock || c.assignments.length > 0);

  return (
    <SidebarShell
      account={user.account}
      identityLabel={userLabel(user)}
      staff={isStaff(user)}
      allCourses={isTeacher(user)}
      exam={lock !== null}
      courses={courses.map((c) => ({
        id: c.id,
        name: c.nameZh,
        term: `${c.year}-${c.semester}`,
        role: c.role,
        assignments: c.assignments.map((a) => ({ id: a.id, title: a.title, kind: a.kind, status: a.status })),
      }))}
    />
  );
}

/** Same footprint as the real sidebar while it loads (desktop only). */
export function SidebarSkeleton() {
  return (
    <aside className="sticky top-0 hidden h-screen w-72 shrink-0 border-r border-zinc-200 bg-zinc-50 md:block dark:border-zinc-800 dark:bg-zinc-950" />
  );
}
