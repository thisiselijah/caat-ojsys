import "server-only";
import { TESTCASE_MAX_BYTES } from "./constants";

/**
 * One side of a test case: an uploaded file wins over the textarea. Text is
 * kept as-is except CRLF → LF (files saved on Windows); files must be UTF-8.
 */
export async function readSide(formData: FormData, name: "input" | "output"): Promise<string | { error: string }> {
  const file = formData.get(`${name}File`);
  if (file instanceof File && file.size > 0) {
    if (file.size > TESTCASE_MAX_BYTES) return { error: `${name === "input" ? "輸入" : "輸出"}檔超過 3 MB` };
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      return text.replace(/\r\n/g, "\n");
    } catch {
      return { error: `${name === "input" ? "輸入" : "輸出"}檔不是 UTF-8 文字檔` };
    }
  }
  return String(formData.get(name) ?? "").replace(/\r\n/g, "\n");
}
