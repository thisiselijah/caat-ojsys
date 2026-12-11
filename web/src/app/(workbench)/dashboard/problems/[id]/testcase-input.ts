import "server-only";
import { TESTCASE_MAX_BYTES } from "@/app/dashboard/problems/constants";

/**
 * One side of a test case: an uploaded file wins over the textarea. Text is
 * kept as-is except CRLF → LF (files saved on Windows); files must be UTF-8.
 */
export async function readSide(formData: FormData, name: "input" | "output"): Promise<string | { error: string }> {
  const side = name === "input" ? "輸入" : "輸出";
  let text: string;
  const file = formData.get(`${name}File`);
  if (file instanceof File && file.size > 0) {
    if (file.size > TESTCASE_MAX_BYTES) return { error: `${side}檔超過 3 MB` };
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      return { error: `${side}檔不是 UTF-8 文字檔` };
    }
  } else {
    text = String(formData.get(name) ?? "");
  }
  // PostgreSQL text can't hold NUL (a binary file, usually): say so instead of a 500.
  if (text.includes("\0")) return { error: `${side}${file instanceof File && file.size > 0 ? "檔" : ""}含有 NUL 字元，不是文字測資` };
  return text.replace(/\r\n/g, "\n");
}
