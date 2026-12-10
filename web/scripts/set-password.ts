// Set a user's password from the command line: the way back in for a teacher who forgot it.
//   npm run user:password -- <account>
// The password is prompted for (hidden), so it never lands in shell history.
import { argv, exit } from "node:process";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { loginThrottles, passwordResets, users } from "../src/db/schema.ts";
import { hashPassword } from "../src/lib/password.ts";
import { promptPassword } from "./prompt-password.ts";

const [account] = argv.slice(2);

if (!account) {
  console.error("Usage: npm run user:password -- <account>");
  exit(1);
}

const password = await promptPassword("New password: ");
if (password.length < 8 || password.length > 256) {
  console.error("Password must be 8 to 256 characters.");
  exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle({ client: pool });

try {
  const hash = await hashPassword(password);
  // Same effects as src/lib/set-password.ts, which can't be imported outside Next.js.
  const user = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(users)
      .set({ password: hash, sessionVersion: sql`${users.sessionVersion} + 1` })
      .where(sql`lower(${users.account}) = lower(${account})`)
      .returning({ id: users.id, account: users.account });
    if (!row) return null;
    await tx.delete(passwordResets).where(sql`${passwordResets.userId} = ${row.id}`);
    await tx.delete(loginThrottles).where(sql`${loginThrottles.key} IN (${`user:${row.id}`}, ${`change:${row.id}`})`);
    return row;
  });
  if (user) {
    console.log(`Password of "${user.account}" changed; their sessions were signed out.`);
  } else {
    console.error(`No account "${account}".`);
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
