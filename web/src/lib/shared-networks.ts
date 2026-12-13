import "server-only";

/**
 * Which IPs many accounts use at once: a classroom or a school behind one NAT address.
 * Nginx limits requests per account there, not per IP (scripts/templates/nginx.conf),
 * so they don't slow each other down; the monitor lists them, so that whoever sets up
 * an exam knows the whole class comes from one address.
 *
 * In this process's memory: forgotten on restart, which only shortens the window.
 */
export const SHARED_WINDOW_MINUTES = 10;
/** Accounts on one IP in the window, from which it is listed. */
export const SHARED_MIN_ACCOUNTS = 5;
const WINDOW_MS = SHARED_WINDOW_MINUTES * 60_000;
/** Kept at most: past this, the IP seen least recently goes. */
const MAX_IPS = 10_000;

/** IP → account id → last seen (ms). A Map keeps insertion order: re-inserted on use, the oldest is first. */
const seen = new Map<string, Map<number, number>>();

export function noteClient(ip: string, userId: number) {
  const now = Date.now();
  const accounts = seen.get(ip) ?? new Map<number, number>();
  seen.delete(ip);
  accounts.set(userId, now);
  seen.set(ip, accounts);
  if (seen.size > MAX_IPS) seen.delete(seen.keys().next().value!);
}

/** The IPs with enough accounts, most first, and those accounts' ids. */
export function sharedNetworks(): { ip: string; userIds: number[] }[] {
  const since = Date.now() - WINDOW_MS;
  const shared = [];
  for (const [ip, accounts] of seen) {
    for (const [id, at] of accounts) if (at < since) accounts.delete(id);
    if (accounts.size === 0) seen.delete(ip);
    else if (accounts.size >= SHARED_MIN_ACCOUNTS) shared.push({ ip, userIds: [...accounts.keys()] });
  }
  return shared.sort((a, b) => b.userIds.length - a.userIds.length);
}
