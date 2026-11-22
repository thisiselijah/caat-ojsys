"use client";

import { useActionState } from "react";
import { fieldClass, messageClass, primaryButtonClass } from "@/components/form-styles";
import { Select } from "@/components/select";
import { createCourse } from "./actions";
import { MAX_YEAR, MIN_YEAR } from "./constants";

export function CreateCourseForm({
  defaultYear,
  defaultSemester,
}: {
  defaultYear: number;
  defaultSemester: 1 | 2;
}) {
  const [state, formAction, pending] = useActionState(createCourse, undefined);
  const prev = state?.status === "error" ? state : undefined;

  return (
    <form
      action={formAction}
      className="flex flex-col gap-3 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
    >
      <h2 className="font-medium">新增課程</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm">
          中文名稱
          <input
            name="nameZh"
            required
            maxLength={100}
            autoComplete="off"
            placeholder="程式設計（一）"
            defaultValue={prev?.nameZh}
            className={fieldClass}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          英文名稱
          <input
            name="nameEn"
            required
            maxLength={200}
            autoComplete="off"
            placeholder="Programming I"
            defaultValue={prev?.nameEn}
            className={fieldClass}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          學年度
          <input
            name="year"
            type="number"
            required
            min={MIN_YEAR}
            max={MAX_YEAR}
            defaultValue={prev?.year ?? defaultYear}
            className={`tabular-nums ${fieldClass}`}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          學期
          <Select
            name="semester"
            defaultValue={prev?.semester ?? String(defaultSemester)}
            options={[
              { value: "1", label: "上學期" },
              { value: "2", label: "下學期" },
            ]}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "建立中…" : "建立"}
        </button>
        {state && (
          <p role={state.status === "error" ? "alert" : "status"} className={messageClass(state.status)}>
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
