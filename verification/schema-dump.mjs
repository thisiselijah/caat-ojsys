// The schema as PostgreSQL has it after every migration, as JSON on stdout: what
// orphans.py proves things about. A throwaway database (Docker), like the e2e tests.
import { startDatabase } from "../e2e/harness.mjs";

const db = await startDatabase();
try {
  const columns = await db.rows(`
    select c.table_name as table, c.column_name as column, c.data_type as type, c.udt_name as udt,
           c.is_nullable = 'YES' as nullable, c.is_identity = 'YES' as identity
    from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
    order by 1, c.ordinal_position`);
  const foreignKeys = await db.rows(`
    select con.conname as name, child.relname as child, parent.relname as parent,
           array(select a.attname from unnest(con.conkey) with ordinality k(n, i)
                 join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.n order by k.i)::text[] as columns,
           array(select a.attname from unnest(con.confkey) with ordinality k(n, i)
                 join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.n order by k.i)::text[] as parent_columns,
           case con.confdeltype when 'a' then 'no action' when 'r' then 'restrict' when 'c' then 'cascade'
                                when 'n' then 'set null' when 'd' then 'set default' end as on_delete,
           case con.confupdtype when 'a' then 'no action' when 'r' then 'restrict' when 'c' then 'cascade'
                                when 'n' then 'set null' when 'd' then 'set default' end as on_update,
           con.convalidated as validated, con.condeferrable as deferrable
    from pg_constraint con
    join pg_class child on child.oid = con.conrelid
    join pg_class parent on parent.oid = con.confrelid
    join pg_namespace n on n.oid = child.relnamespace
    where con.contype = 'f' and n.nspname = 'public'
    order by 2, 1`);
  const checks = await db.rows(`
    select rel.relname as table, con.conname as name, pg_get_constraintdef(con.oid) as def
    from pg_constraint con join pg_class rel on rel.oid = con.conrelid
    join pg_namespace n on n.oid = rel.relnamespace
    where con.contype = 'c' and n.nspname = 'public' order by 1, 2`);
  // Triggers people wrote (not the ones PostgreSQL makes for foreign keys), and any
  // trigger turned off: a disabled foreign-key trigger stops enforcing it.
  const triggers = await db.rows(`
    select rel.relname as table, tg.tgname as name, tg.tgisinternal as internal, tg.tgenabled as enabled
    from pg_trigger tg join pg_class rel on rel.oid = tg.tgrelid
    join pg_namespace n on n.oid = rel.relnamespace
    where n.nspname = 'public' and (not tg.tgisinternal or tg.tgenabled <> 'O') order by 1, 2`);
  process.stdout.write(JSON.stringify({ columns, foreignKeys, checks, triggers }));
} finally {
  await db.close();
}
