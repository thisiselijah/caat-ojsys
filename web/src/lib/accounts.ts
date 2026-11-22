import "server-only";
import { sql } from "drizzle-orm";
import { users } from "@/db/schema";

/** WHERE: the user with this account name, ignoring case (users_account_lower_idx). */
export const sameAccount = (account: string) => sql`lower(${users.account}) = lower(${account})`;
