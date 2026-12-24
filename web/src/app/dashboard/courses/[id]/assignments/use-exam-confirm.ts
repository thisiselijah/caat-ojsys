"use client";

import { useRef, useState, type FormEvent } from "react";
import { examLocksSoon, parseTaipeiInput } from "@/lib/assignments";
import { dateTimeFormat } from "@/lib/dates";
import type { Schedule } from "./assignment-fields";

/**
 * Saving an exam that is on now, or starts within the hour, locks the course's
 * students in at once (src/lib/exam.ts): the first submit only says so, the second
 * goes through. Changing anything in the form asks again.
 * `stored`: what the assignment was before (editing). Already locking then = no question.
 */
export function useExamConfirm(stored?: Schedule & { kind: string }) {
  const [question, setQuestion] = useState<string | null>(null);
  const asked = useRef(false);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    const elements = e.currentTarget.elements;
    const value = (name: string) => (elements.namedItem(name) as HTMLInputElement | RadioNodeList | null)?.value ?? "";
    const [kind, startsAt, endsAt] = [value("kind"), value("startsAt"), value("endsAt")];
    const now = Date.now();
    const already = stored !== undefined && examLocksSoon(stored.kind, stored.startsAt, stored.endsAt, now);
    if (!examLocksSoon(kind, startsAt, endsAt, now) || already || asked.current) {
      asked.current = false;
      setQuestion(null);
      return;
    }
    e.preventDefault(); // React then doesn't run the form's action
    asked.current = true;
    const start = parseTaipeiInput(startsAt) as Date;
    const end = dateTimeFormat.format(parseTaipeiInput(endsAt) as Date);
    const minutes = Math.ceil((start.getTime() - now) / 60_000);
    setQuestion(
      minutes <= 0
        ? `這場考試現在就在開放時間內：儲存後，這門課的學生會立刻被鎖在考試裡，直到 ${end}。`
        : `這場考試 ${minutes} 分鐘後開始：屆時這門課的學生會被鎖在考試裡，直到 ${end}。`,
    );
  }

  function onChange() {
    if (!asked.current) return;
    asked.current = false;
    setQuestion(null);
  }

  return { question, onSubmit, onChange };
}
