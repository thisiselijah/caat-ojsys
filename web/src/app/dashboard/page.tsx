import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isTeacher, requireStaff } from "@/lib/auth";

export default function DashboardPage() {
  return (
    <Suspense>
      <FirstTab />
    </Suspense>
  );
}

// /dashboard opens the first tab the user has.
async function FirstTab(): Promise<null> {
  redirect(isTeacher(await requireStaff()) ? "/dashboard/accounts" : "/dashboard/courses");
}
