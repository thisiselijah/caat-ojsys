import { Suspense } from "react";
import { logout } from "@/app/actions/auth";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { TuiWindow } from "@/components/tui-frame";
import { TuiMenu, TuiMenuHint, type TuiMenuItem } from "@/components/tui-menu";
import { TuiLogin } from "./tui-login";
import { enforceExamLock } from "@/lib/exam";

export default function Home() {
  return (
    <Suspense
      fallback={
        <TuiWindow>
          <p className="text-zinc-500">載入中…</p>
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

  return (
    <TuiWindow footer={<TuiMenuHint />}>
      <p className="mb-4 text-zinc-400">
        <span className="text-green-400">{user.account}</span> $
      </p>
      <TuiMenu items={items} />
    </TuiWindow>
  );
}
