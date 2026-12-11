import type { Problem, ProblemLanguage } from "@/db/schema";
import { ALL_LANGUAGES, getLanguage, isLanguageId, sortLanguages, type LanguageId } from "@/lib/languages";

/** A function problem's code in one language (problem_languages). */
export const codeParts = { starter: "學生起始碼", driver: "Judge main", reference: "參考解" } as const;
export type CodePart = keyof typeof codeParts;
export type LanguageField = `${CodePart}:${LanguageId}`;

export const languageField = (part: CodePart, language: LanguageId): LanguageField => `${part}:${language}`;

/** The text a workbench edits, as strings ("" = not set). Shared by server and client. */
export const fieldLabels = {
  title: "題目名稱",
  description: "題目敘述",
  timeLimitMs: "時間限制",
  memoryLimitMb: "記憶體限制",
  mode: "題型",
  // A whole program's reference (C++).
  referenceCode: "參考解",
  // A function problem's languages: their ids, comma-separated, in the listed order.
  languages: "函式題語言",
  ...(Object.fromEntries(
    ALL_LANGUAGES.flatMap((l) =>
      (Object.keys(codeParts) as CodePart[]).map((part) => [languageField(part, l), `${getLanguage(l).label} ${codeParts[part]}`]),
    ),
  ) as Record<LanguageField, string>),
};

export type Field = keyof typeof fieldLabels;
export type Fields = Record<Field, string>;
/** `from` is what the edit started from: a save fails if that is no longer what's stored. */
export type Edits = Partial<Record<Field, { from: string; to: string }>>;

export function toFields(p: Problem, rows: Pick<ProblemLanguage, "language" | "starterCode" | "driverCode" | "referenceCode">[]): Fields {
  const fields = {
    title: p.title,
    description: p.description,
    timeLimitMs: String(p.timeLimitMs),
    memoryLimitMb: String(p.memoryLimitKb / 1024),
    mode: p.mode,
    referenceCode: p.referenceCode ?? "",
    languages: sortLanguages(rows.map((r) => r.language)).join(","),
  } as Fields;
  for (const l of ALL_LANGUAGES) {
    const row = rows.find((r) => r.language === l);
    fields[languageField("starter", l)] = row?.starterCode ?? "";
    fields[languageField("driver", l)] = row?.driverCode ?? "";
    fields[languageField("reference", l)] = row?.referenceCode ?? "";
  }
  return fields;
}

/** The languages field as ids: unknown ones dropped, in the listed order. */
export function parseLanguages(value: string): LanguageId[] {
  return sortLanguages(value.split(",").filter(isLanguageId));
}
