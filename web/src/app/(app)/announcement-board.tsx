import type { Announcement } from "@/db/schema";
import { announcementDateFormat } from "@/lib/announcements";
import { Markdown } from "@/components/markdown";

/** The announcements showing now, on 總覽; nothing at all when there are none. */
export function AnnouncementBoard({ list }: { list: Announcement[] }) {
  if (list.length === 0) return null;
  return (
    <section aria-labelledby="announcements" className="flex flex-col gap-3">
      <h2 id="announcements" className="font-medium">
        公告 <span className="text-sm font-normal text-zinc-500">（{list.length}）</span>
      </h2>
      <ul className="flex flex-col gap-3">
        {list.map((a) => (
          <li key={a.id}>
            <article
              id={`announcement-${a.id}`}
              className={
                "flex scroll-mt-6 flex-col gap-2 rounded-xl border px-5 py-4 " +
                (a.pinned ? "border-zinc-400 dark:border-zinc-600" : "border-zinc-200 dark:border-zinc-800")
              }
            >
              <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 className="font-semibold">
                  {a.pinned && <span className="mr-2 rounded border border-zinc-300 px-1.5 py-0.5 align-[0.1em] text-xs font-normal dark:border-zinc-700">置頂</span>}
                  {a.title}
                </h3>
                <time dateTime={a.startsAt.toISOString()} className="text-xs tabular-nums text-zinc-500">
                  {announcementDateFormat.format(a.startsAt)}
                </time>
              </header>
              {a.body && <Markdown>{a.body}</Markdown>}
            </article>
          </li>
        ))}
      </ul>
    </section>
  );
}
