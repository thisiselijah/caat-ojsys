import { redirect } from "next/navigation";

// /dashboard opens the first tab.
export default function DashboardPage() {
  redirect("/dashboard/accounts");
}
