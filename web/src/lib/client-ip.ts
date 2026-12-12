import "server-only";
import { isIP } from "node:net";
import { headers } from "next/headers";

/**
 * The client's IP. Only Nginx's X-Real-IP is trusted: it overwrites whatever the
 * client sent (proxy_set_header X-Real-IP $remote_addr), and the web app listens
 * on 127.0.0.1 only, so nothing else reaches it. Without a proxy there is none.
 */
export async function clientIp(): Promise<string | null> {
  const ip = (await headers()).get("x-real-ip")?.trim() ?? "";
  return isIP(ip) ? ip : null;
}
