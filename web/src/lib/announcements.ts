import { and, desc, gt, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { announcements, type Announcement } from "@/db/schema";

/** Showing now: started, not ended. */
const visible = and(
  lte(announcements.startsAt, sql`now()`),
  or(isNull(announcements.endsAt), gt(announcements.endsAt, sql`now()`)),
);

/** What everyone signed in sees: pinned first, then the newest. */
export async function getVisibleAnnouncements(): Promise<Announcement[]> {
  return db
    .select()
    .from(announcements)
    .where(visible)
    .orderBy(desc(announcements.pinned), desc(announcements.startsAt), desc(announcements.id));
}

export type AnnouncementStatus = "scheduled" | "showing" | "ended";

export function announcementStatus(a: Pick<Announcement, "startsAt" | "endsAt">, now = new Date()): AnnouncementStatus {
  if (a.startsAt > now) return "scheduled";
  if (a.endsAt && a.endsAt <= now) return "ended";
  return "showing";
}

export const announcementStatusLabels: Record<AnnouncementStatus, string> = {
  scheduled: "尚未開始",
  showing: "顯示中",
  ended: "已結束",
};

/** "12月11日" in Taiwan: when an announcement went up. */
export const announcementDateFormat = new Intl.DateTimeFormat("zh-TW", {
  month: "long",
  day: "numeric",
  timeZone: "Asia/Taipei",
});
