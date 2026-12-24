import Link from "next/link";
import { Suspense } from "react";
import type { Announcement } from "@/db/schema";
import { getVisibleAnnouncements } from "@/lib/announcements";
import { logout } from "@/app/actions/auth";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { TuiWindow } from "@/components/tui-frame";
import { TuiMenu, TuiMenuHint, type TuiMenuItem } from "@/components/tui-menu";
import { monthDayFormat } from "@/lib/dates";
import { TuiLogin } from "./tui-login";
import { enforceExamLock } from "@/lib/exam";

export default function Home() {
  return (
    <Suspense
      fallback={
        <TuiWindow>
          <p className="text-zinc-400">載入中…</p>
        </TuiWindow>
      }
    >
      <HomeMenu />
    </Suspense>
  );
}

async function HomeMenu() {
  const user = await getCurrentUser();

  if (!user) {
    return <TuiLogin />;
  }
  // During an exam a student stays in it (src/lib/exam.ts).
  await enforceExamLock(user.id, "elsewhere");

  const items: TuiMenuItem[] = isStaff(user)
    ? [
        { label: "管理後台", href: "/dashboard" },
        { label: "課程", href: "/courses" },
        { label: "修改密碼", href: "/password" },
        { label: "登出", action: logout },
      ]
    : [
        { label: "課程", href: "/courses" },
        { label: "修改密碼", href: "/password" },
        { label: "登出", action: logout },
      ];

  const announcements = await getVisibleAnnouncements();

  return (
    <TuiWindow footer={<TuiMenuHint />}>
      <p className="mb-4 text-zinc-400">
        <span className="text-term-accent">{user.account}</span> $
      </p>
      <Announcements list={announcements} />
      <TuiMenu items={items} />
    </TuiWindow>
  );
}

/** How many titles the window has room for; the rest are on 總覽. */
const SHOWN = 3;

/** The titles of the announcements showing now, each a link to it on 總覽. */
function Announcements({ list }: { list: Announcement[] }) {
  if (list.length === 0) return null;
  return (
    <section aria-labelledby="tui-announcements" className="mb-4 border-b border-dashed border-zinc-700 pb-3">
      <h2 id="tui-announcements" className="text-zinc-400">
        公告
      </h2>
      <ul className="mt-1 flex flex-col">
        {list.slice(0, SHOWN).map((a) => (
          <li key={a.id} className="flex gap-3">
            <Link
              href={`/courses#announcement-${a.id}`}
              className="min-w-0 flex-1 truncate text-zinc-200 underline-offset-4 hover:text-white hover:underline"
            >
              {a.pinned && <span className="text-term-yellow">[置頂] </span>}
              {a.title}
            </Link>
            <span className="shrink-0 tabular-nums text-zinc-400">{monthDayFormat.format(a.startsAt)}</span>
          </li>
        ))}
      </ul>
      {list.length > SHOWN && (
        <Link href="/courses#announcements" className="mt-1 block text-zinc-400 underline-offset-4 hover:text-zinc-300 hover:underline">
          還有 {list.length - SHOWN} 則 →
        </Link>
      )}
    </section>
  );
}
