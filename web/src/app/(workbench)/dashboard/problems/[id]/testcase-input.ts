import "server-only";
import { TESTCASE_MAX_BYTES } from "@/app/dashboard/problems/constants";

/**
 * One side of a test case: an uploaded file wins over the textarea. Text is
 * kept as-is except CRLF → LF (files saved on Windows); files must be UTF-8.
 */
export async function readSide(formData: FormData, name: "input" | "output"): Promise<string | { error: string }> {
  const side = name === "input" ? "輸入" : "輸出";
  const file = formData.get(`${name}File`);
  if (file instanceof File && file.size > 0) return readFile(file, `${side}檔`);
  return checkText(String(formData.get(name) ?? ""), side);
}

/** An uploaded file's text; `label` names it in the error. */
export async function readFile(file: File, label: string): Promise<string | { error: string }> {
  if (file.size > TESTCASE_MAX_BYTES) return { error: `${label}超過 3 MB` };
  try {
    return checkText(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()), label);
  } catch {
    return { error: `${label}不是 UTF-8 文字檔` };
  }
}

function checkText(text: string, label: string): string | { error: string } {
  // PostgreSQL text can't hold NUL (a binary file, usually): say so instead of a 500.
  if (text.includes("\0")) return { error: `${label}含有 NUL 字元，不是文字測資` };
  return text.replace(/\r\n/g, "\n");
}
