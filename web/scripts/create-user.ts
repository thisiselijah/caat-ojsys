// Create a user from the command line.
//   npm run user:create -- <account> [student|teacher|ta]
// The password is prompted for (hidden), so it never lands in shell history.
import { argv, exit, stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { identityEnum, users, type Identity } from "../src/db/schema.ts";
import { hashPassword } from "../src/lib/password.ts";
import { isUniqueViolation } from "../src/db/errors.ts";

async function promptPassword(question: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout, terminal: stdin.isTTY });
  if (stdin.isTTY) {
    stdout.write(question);
    // Hide what the user types.
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => {};
    const answer = await rl.question("");
    stdout.write("\n");
    rl.close();
    return answer;
  }
  const answer = await rl.question(question);
  rl.close();
  return answer;
}

const [account, identity = "student"] = argv.slice(2);

if (!account) {
  console.error("Usage: npm run user:create -- <account> [student|teacher|ta]");
  exit(1);
}
if (!(identityEnum.enumValues as readonly string[]).includes(identity)) {
  console.error(`Invalid identity "${identity}". Use one of: ${identityEnum.enumValues.join(", ")}`);
  exit(1);
}

const password = await promptPassword("Password: ");
if (password.length < 8) {
  console.error("Password must be at least 8 characters.");
  exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle({ client: pool });

try {
  const [user] = await db
    .insert(users)
    .values({ account, password: await hashPassword(password), identity: identity as Identity })
    .returning({ id: users.id, account: users.account, identity: users.identity });
  console.log(`Created user #${user.id}: ${user.account} (${user.identity})`);
} catch (err) {
  console.error(isUniqueViolation(err) ? `Account "${account}" already exists.` : err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
