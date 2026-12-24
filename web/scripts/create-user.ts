// Create a user from the command line.
//   npm run user:create -- <account> [student|teacher]
// The password is prompted for (hidden), so it never lands in shell history.
import { argv, exit } from "node:process";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { identityEnum, users, type Identity } from "../src/db/schema.ts";
import { weakPasswordError } from "../src/lib/new-password.ts";
import { hashPassword } from "../src/lib/password.ts";
import { isUniqueViolation } from "../src/db/errors.ts";
import { normalizeStudentId } from "../src/lib/students.ts";
import { promptPassword } from "./prompt-password.ts";

const [account, identity = "student"] = argv.slice(2);

if (!account) {
  console.error("Usage: npm run user:create -- <account> [student|teacher]");
  exit(1);
}
if (!(identityEnum.enumValues as readonly string[]).includes(identity)) {
  console.error(`Invalid identity "${identity}". Use one of: ${identityEnum.enumValues.join(", ")}`);
  exit(1);
}

const password = await promptPassword("Password: ");
const weak = weakPasswordError(password, { account, identity: identity as Identity });
if (weak) {
  console.error(weak);
  exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle({ client: pool });

try {
  const [user] = await db
    .insert(users)
    .values({
      account: (identity === "student" && normalizeStudentId(account)) || account,
      password: await hashPassword(password),
      identity: identity as Identity,
    })
    .returning({ id: users.id, account: users.account, identity: users.identity });
  console.log(`Created user #${user.id}: ${user.account} (${user.identity})`);
} catch (err) {
  console.error(isUniqueViolation(err) ? `Account "${account}" already exists.` : err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
