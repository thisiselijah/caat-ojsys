"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { checkTikz } from "@/lib/tikz";
import { announcements } from "@/db/schema";
import { requireTeacher } from "@/lib/auth";
import { ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_TITLE_MAX } from "./constants";
import { parseTaipeiInput } from "@/lib/assignments";
import type { DeleteResult } from "@/components/delete-button";

export type AnnouncementValues = {
  title: string;
  body: string;
  /** "YYYY-MM-DDTHH:mm", Taiwan time; empty: now. */
  startsAt: string;
  /** Empty: until it is deleted. */
  endsAt: string;
  pinned: boolean;
};

export type AnnouncementState =
  | ({ status: "error"; message: string } & AnnouncementValues)
  /** id: the one just published. */
  | { status: "success"; message: string; id: number }
  | undefined;

type Parsed =
  | { error: string }
  | { row: { title: string; body: string; pinned: boolean; startsAt: Date; endsAt: Date | null } };

function parse(v: AnnouncementValues): Parsed {
  if (v.title.length < 1 || v.title.length > ANNOUNCEMENT_TITLE_MAX) {
    return { error: `標題長度需為 1–${ANNOUNCEMENT_TITLE_MAX} 字` };
  }
  if (v.body.length > ANNOUNCEMENT_BODY_MAX) {
    return { error: `內容最多 ${ANNOUNCEMENT_BODY_MAX.toLocaleString()} 字` };
  }
  const startsAt = v.startsAt === "" ? new Date() : parseTaipeiInput(v.startsAt);
  if (!startsAt) return { error: "開始時間格式不正確" };
  const endsAt = v.endsAt === "" ? null : parseTaipeiInput(v.endsAt);
  if (v.endsAt !== "" && !endsAt) return { error: "結束時間格式不正確" };
  if (endsAt && endsAt <= startsAt) return { error: "結束時間需晚於開始時間" };
  return { row: { title: v.title, body: v.body, pinned: v.pinned, startsAt, endsAt } };
}

function read(formData: FormData): AnnouncementValues {
  return {
    title: String(formData.get("title") ?? "").trim(),
    // Markdown: keep its indentation, drop only trailing blank lines.
    body: String(formData.get("body") ?? "").replace(/\s+$/, ""),
    startsAt: String(formData.get("startsAt") ?? ""),
    endsAt: String(formData.get("endsAt") ?? ""),
    pinned: formData.get("pinned") === "on",
  };
}

export async function createAnnouncement(
  _prev: AnnouncementState,
  formData: FormData,
): Promise<AnnouncementState> {
  const me = await requireTeacher();
  const values = read(formData);
  const parsed = parse(values);
  if ("error" in parsed) return { status: "error", message: parsed.error, ...values };
  const tikz = await checkTikz(values.body);
  if (tikz) return { status: "error", message: tikz, ...values };

  const [made] = await db
    .insert(announcements)
    .values({ ...parsed.row, createdBy: me.id })
    .returning({ id: announcements.id });
  refresh(); // re-render the list
  return { status: "success", message: `已發布公告「${values.title}」`, id: made.id };
}

/** Bound: `updateAnnouncement.bind(null, id)`. Back to the list once saved. */
export async function updateAnnouncement(
  announcementId: number,
  _prev: AnnouncementState,
  formData: FormData,
): Promise<AnnouncementState> {
  await requireTeacher();
  // Bound arguments come back from the client, so don't trust their type.
  if (!Number.isInteger(announcementId)) return { status: "error", message: "參數錯誤", ...read(formData) };
  const values = read(formData);
  const parsed = parse(values);
  if ("error" in parsed) return { status: "error", message: parsed.error, ...values };
  const tikz = await checkTikz(values.body);
  if (tikz) return { status: "error", message: tikz, ...values };

  const saved = await db
    .update(announcements)
    .set(parsed.row)
    .where(eq(announcements.id, announcementId))
    .returning({ id: announcements.id });
  if (saved.length === 0) return { status: "error", message: "這則公告已被刪除", ...values };
  redirect("/dashboard/announcements");
}

/** Bound: `deleteAnnouncement.bind(null, id)`. */
export async function deleteAnnouncement(announcementId: number): Promise<DeleteResult> {
  await requireTeacher();
  if (!Number.isInteger(announcementId)) return { error: "參數錯誤" };
  await db.delete(announcements).where(eq(announcements.id, announcementId));
  refresh();
  return undefined;
}
