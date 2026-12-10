import { getCurrentUser } from "@/lib/auth";
import { IdleLogout } from "./idle-logout";

/** The idle logout, for logged-in users only. Reads the session: render inside <Suspense>. */
export async function IdleLogoutGate() {
  const user = await getCurrentUser();
  return user ? <IdleLogout /> : null;
}
