"use client";

import { useSearchParams } from "next/navigation";
import { messageClass } from "@/components/form-styles";

/** Shown after an existing account joins a course from an email link. */
export function JoinedNotice() {
  if (useSearchParams().get("joined") !== "1") return null;
  return (
    <p role="status" className={`mb-4 ${messageClass("success")}`}>
      已加入課程，請用原本的密碼登入。
    </p>
  );
}
