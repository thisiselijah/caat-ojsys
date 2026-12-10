import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { courseInvitations, courseMembers, courses, submissions, users } from "@/db/schema";
import { isTeacher, requireCourseManager } from "@/lib/auth";
import { keptSubmissionCounts } from "@/lib/deletion";
import { PurgeButton } from "@/components/purge-button";
import { CopyField } from "@/components/copy-field";
import { ActionButton, DeleteButton } from "@/components/delete-button";
import { appUrl } from "@/lib/mail";
import { getSettings } from "@/lib/settings";
import { studentEmail } from "@/lib/students";
import { compareMembers, dateFormat, roleLabels, semesterLabels } from "../../constants";
import {
  assignTa,
  cancelInvitation,
  disableJoinLink,
  generateJoinLink,
  importInviteCsv,
  inviteOne,
  deleteStudent,
  removeMember,
  setMemberRole,
} from "./actions";
import { AssignTaForm, ImportCsvForm, InviteOneForm } from "./invite-forms";

const dateTimeFormat = new Intl.DateTimeFormat("zh-TW", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Taipei",
});

export default function CourseMembersPage(props: PageProps<"/dashboard/courses/[id]/members">) {
  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/dashboard/courses"
        className="self-start text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        ← 返回課程列表
      </Link>
      {/* params and the session are request-time data, so they stream in. */}
      <Suspense fallback={<p className="text-sm text-zinc-500">載入中…</p>}>
        <Members params={props.params} />
      </Suspense>
    </div>
  );
}

async function Members({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) notFound();
  const me = await requireCourseManager(courseId);
  const teacher = isTeacher(me);

  const [course] = await db.select().from(courses).where(eq(courses.id, courseId)).limit(1);
  if (!course) notFound();

  const members = (
    await db
      .select({
        userId: users.id,
        account: users.account,
        role: courseMembers.role,
        identity: users.identity,
        joinAt: courseMembers.joinAt,
      })
      .from(courseMembers)
      .innerJoin(users, eq(courseMembers.userId, users.id))
      .where(eq(courseMembers.courseId, courseId))
  ).sort(compareMembers);

  // For deleting a student's account: what goes with it, and whether a TA may.
  const studentIds = members.filter((m) => m.role === "student" && m.identity === "student").map((m) => m.userId);
  const kept = await keptSubmissionCounts(submissions.userId, studentIds);
  const elsewhere = Map.groupBy(
    studentIds.length === 0
      ? []
      : await db
          .select({ userId: courseMembers.userId, courseId: courseMembers.courseId, course: courses.nameZh })
          .from(courseMembers)
          .innerJoin(courses, eq(courses.id, courseMembers.courseId))
          .where(inArray(courseMembers.userId, studentIds)),
    (r) => r.userId,
  );

  const invitations = await db
    .select({
      account: courseInvitations.account,
      role: courseInvitations.role,
      emailSentAt: courseInvitations.emailSentAt,
      expiresAt: courseInvitations.expiresAt,
      expired: sql<boolean>`${courseInvitations.expiresAt} < now()`,
    })
    .from(courseInvitations)
    .where(eq(courseInvitations.courseId, courseId))
    .orderBy(asc(courseInvitations.createdAt));

  const { student_email_domain: emailDomain } = await getSettings();
  const joinUrl = course.joinToken ? await appUrl(`/join/${course.joinToken}`) : null;

  return (
    <>
      <header className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold tracking-tight">{course.nameZh}</h2>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {course.nameEn} · {course.year} 學年度 {semesterLabels[course.semester]}
        </p>
      </header>

      <section className="flex flex-col gap-3 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
        <div>
          <h3 className="font-medium">邀請連結</h3>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            把連結發給學生。學生輸入學號後，<strong>只有在下方邀請名單中的學號</strong>
            會收到寄往學校信箱的驗證信；驗證並設定密碼後即完成註冊並加入本課程。
          </p>
        </div>
        {joinUrl ? (
          <>
            <CopyField value={joinUrl} label="課程邀請連結" />
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <ActionButton
                action={generateJoinLink.bind(null, course.id)}
                label="重新產生"
                confirmText="舊連結將失效，確定？"
              />
              <DeleteButton
                action={disableJoinLink.bind(null, course.id)}
                label="停用連結"
                confirmText="停用後無法再用此連結申請，確定？"
              />
            </div>
          </>
        ) : (
          <div className="flex items-center gap-4 text-sm text-zinc-500 dark:text-zinc-400">
            <span>目前沒有啟用的邀請連結。</span>
            <ActionButton action={generateJoinLink.bind(null, course.id)} label="產生邀請連結" />
          </div>
        )}
      </section>

      {teacher && (
        <section className="flex flex-col gap-3 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
          <div>
            <h3 className="font-medium">指派助教</h3>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              把已有的帳號直接設為本課程的助教，不需驗證信。助教能管理本課程的作業與學生名單，並使用全站共用的題庫。
            </p>
          </div>
          <AssignTaForm action={assignTa.bind(null, course.id)} />
        </section>
      )}

      <section className="flex flex-col gap-4 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
        <div>
          <h3 className="font-medium">
            邀請名單 <span className="text-sm font-normal text-zinc-500">（{invitations.length}）</span>
          </h3>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            名單上的學號完成驗證後，會依指定角色加入課程並從名單移除。{!teacher && "助教只能邀請學生。"}已有帳號的人也一樣透過驗證信加入。
          </p>
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <InviteOneForm action={inviteOne.bind(null, course.id)} canInviteTa={teacher} />
          <ImportCsvForm action={importInviteCsv.bind(null, course.id)} canInviteTa={teacher} />
        </div>
        {invitations.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-left text-sm">
              <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                <tr>
                  <th className="px-4 py-2 font-medium">學號</th>
                  <th className="px-4 py-2 font-medium">角色</th>
                  <th className="px-4 py-2 font-medium">狀態</th>
                  <th className="px-4 py-2 font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {invitations.map((inv) => (
                  <tr key={inv.account}>
                    <td className="px-4 py-2 font-medium">{inv.account}</td>
                    <td className="px-4 py-2">{roleLabels[inv.role]}</td>
                    <td className="px-4 py-2 text-zinc-500">
                      {!inv.emailSentAt || !inv.expiresAt ? (
                        "尚未申請"
                      ) : inv.expired ? (
                        <span className="text-zinc-400">驗證信已過期</span>
                      ) : (
                        <span title={studentEmail(inv.account, emailDomain)}>
                          已寄驗證信（{dateTimeFormat.format(inv.expiresAt)} 前有效）
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      {teacher || inv.role === "student" ? (
                        <DeleteButton
                          action={cancelInvitation.bind(null, course.id, inv.account)}
                          label="移除"
                          confirmText={`把「${inv.account}」移出邀請名單？`}
                        />
                      ) : (
                        <span className="text-zinc-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="font-medium">
          修課名單 <span className="text-sm font-normal text-zinc-500">（{members.length}）</span>
        </h3>
        {members.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
            尚無成員。把學號加入邀請名單並發出邀請連結後，學生完成驗證即會出現在這裡。
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-left text-sm">
              <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                <tr>
                  <th className="px-4 py-2 font-medium">帳號</th>
                  <th className="px-4 py-2 font-medium">角色</th>
                  <th className="px-4 py-2 font-medium">加入日期</th>
                  <th className="px-4 py-2 font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {members.map((m) => (
                  <tr key={m.userId}>
                    <td className="px-4 py-2 font-medium">{m.account}</td>
                    <td className="px-4 py-2">{roleLabels[m.role]}</td>
                    <td className="px-4 py-2 tabular-nums text-zinc-500">
                      {dateFormat.format(m.joinAt)}
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 whitespace-nowrap">
                        {teacher && m.role === "student" && m.identity !== "teacher" && (
                          <ActionButton
                            action={setMemberRole.bind(null, course.id, m.userId, "ta")}
                            label="設為助教"
                            confirmText={`讓「${m.account}」管理本課程並使用題庫？`}
                          />
                        )}
                        {teacher && m.role === "ta" && (
                          <ActionButton
                            action={setMemberRole.bind(null, course.id, m.userId, "student")}
                            label="改為學生"
                            confirmText={`取消「${m.account}」的助教？`}
                          />
                        )}
                        {teacher || m.role === "student" ? (
                          <DeleteButton
                            action={removeMember.bind(null, course.id, m.userId)}
                            label="移出課程"
                            confirmText={`把「${m.account}」移出本課程？（帳號與提交紀錄保留）`}
                          />
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                        {studentIds.includes(m.userId) && (
                          <StudentDelete
                            courseId={course.id}
                            student={m}
                            submissions={kept.get(m.userId) ?? 0}
                            others={(elsewhere.get(m.userId) ?? []).filter((r) => r.courseId !== course.id)}
                            teacher={teacher}
                            assisting={me.taCourseIds}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function StudentDelete({
  courseId,
  student,
  submissions,
  others,
  teacher,
  assisting,
}: {
  courseId: number;
  student: { userId: number; account: string };
  submissions: number;
  others: { courseId: number; course: string }[];
  teacher: boolean;
  assisting: number[];
}) {
  const blocked = teacher
    ? false
    : submissions > 0
      ? "有提交，只有老師能刪帳號"
      : others.some((o) => !assisting.includes(o.courseId)) && "也修其他課，只有老師能刪帳號";
  return (
    <PurgeButton
      action={deleteStudent.bind(null, courseId, student.userId)}
      label="刪除帳號"
      title={`刪除學生帳號「${student.account}」？`}
      blocked={blocked}
      consequences={[
        `帳號「${student.account}」：無法再登入，所有課程的修課資料一併移除`,
        ...(submissions > 0 ? [`${submissions} 筆提交紀錄與它們的成績（所有課程）`] : []),
        ...(others.length > 0 ? [`也會從 ${others.map((o) => `「${o.course}」`).join("")}移除`] : []),
      ]}
      confirmName={submissions > 0 ? student.account : undefined}
    />
  );
}
