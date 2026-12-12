import { getSession } from "@/lib/session";
import { IdleLogout } from "./idle-logout";

/**
 * The idle logout, for browsers with a session. Only the cookie is read, not the
 * database: this is in the root layout, which must render while the database is
 * down (else every page, the error page included, goes). Reads cookies: render
 * inside <Suspense>.
 */
export async function IdleLogoutGate() {
  return (await getSession()) ? <IdleLogout /> : null;
}
