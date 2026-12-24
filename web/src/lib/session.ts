import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { eq, lt, sql } from "drizzle-orm";
import { SignJWT, jwtVerify } from "jose";
import { db } from "@/db";
import { revokedSessions, users } from "@/db/schema";

const COOKIE_NAME = "session";
// Outlives the session and logout. It never logs anyone in: it only tells a device
// that has signed in before from one that hasn't, see knownDevice().
const DEVICE_COOKIE = "device";
const DEVICE_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days

/**
 * `version` is users.session_version when the token was issued. `sid` names this
 * login: the latest one is users.active_session, the only one valid during an exam.
 */
type SessionPayload = { userId: number; version: number; sid: string | null };
type SessionUser = { id: number; sessionVersion: number };

function getSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET is missing or shorter than 32 characters");
  }
  return secret;
}

const getKey = () => new TextEncoder().encode(getSecret());
// A key of its own, so a device token can't be passed off as a session.
const getDeviceKey = () => new Uint8Array(createHmac("sha256", getSecret()).update("device").digest());

// The same attributes must be used when deleting: browsers refuse to let a
// cookie without `Secure` overwrite an existing `Secure` one (e.g. production
// build served over http://localhost), which would make logout a no-op.
const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
} as const;

export async function createSession(user: SessionUser): Promise<void> {
  const sid = randomUUID();
  // The newest login of the account: during an exam it signs out the others (src/lib/exam.ts).
  // Joining a course and changing the password, which prove who it is too, count as one.
  await db.update(users).set({ activeSession: sid, lastLoginAt: sql`now()` }).where(eq(users.id, user.id));
  const token = await new SignJWT({ userId: user.id, version: user.sessionVersion, sid } satisfies SessionPayload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE_SECONDS}s`)
    .sign(getKey());

  const device = await new SignJWT({ deviceOf: user.id, version: user.sessionVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(randomUUID())
    .setExpirationTime(`${DEVICE_MAX_AGE_SECONDS}s`)
    .sign(getDeviceKey());

  const jar = await cookies();
  jar.set(COOKIE_NAME, token, { ...COOKIE_OPTIONS, maxAge: MAX_AGE_SECONDS });
  jar.set(DEVICE_COOKIE, device, { ...COOKIE_OPTIONS, maxAge: DEVICE_MAX_AGE_SECONDS });
}

/** The id of this browser if this user signed in on it since the last password change. */
export async function knownDevice(user: SessionUser): Promise<string | null> {
  const token = (await cookies()).get(DEVICE_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getDeviceKey(), { algorithms: ["HS256"] });
    return payload.deviceOf === user.id && payload.version === user.sessionVersion ? (payload.jti ?? null) : null;
  } catch {
    return null;
  }
}

export async function getSession(): Promise<SessionPayload | null> {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, getKey(), { algorithms: ["HS256"] });
    if (typeof payload.userId !== "number") return null;
    // Tokens from before versions existed count as version 0, the column's default.
    return {
      userId: payload.userId,
      version: typeof payload.version === "number" ? payload.version : 0,
      sid: typeof payload.sid === "string" ? payload.sid : null,
    };
  } catch {
    return null; // expired or tampered
  }
}

/**
 * Logs this browser out: the cookie goes, and its session is revoked on the
 * server (revoked_sessions), so a copy of the cookie stops working too.
 */
export async function deleteSession(): Promise<void> {
  const session = await getSession();
  if (session?.sid) {
    // Kept as long as the token could still be valid; expired ones are swept here.
    await db
      .insert(revokedSessions)
      .values({ sid: session.sid, expiresAt: sql`now() + make_interval(secs => ${MAX_AGE_SECONDS})` })
      .onConflictDoNothing();
    await db.delete(revokedSessions).where(lt(revokedSessions.expiresAt, sql`now()`));
  }
  (await cookies()).set(COOKIE_NAME, "", { ...COOKIE_OPTIONS, maxAge: 0 });
}
