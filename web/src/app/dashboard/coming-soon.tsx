import { requireStaff } from "@/lib/auth";

/** Placeholder for tabs whose tables don't exist yet. Still staff-only. */
export async function ComingSoon({ title, description }: { title: string; description: string }) {
  await requireStaff();

  return (
    <div className="rounded-xl border border-dashed border-zinc-300 p-10 text-center dark:border-zinc-700">
      <h2 className="font-medium">{title}</h2>
      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{description}</p>
    </div>
  );
}
