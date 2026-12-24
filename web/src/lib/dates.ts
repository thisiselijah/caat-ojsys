// How dates and times are shown: Taiwan time, 24 hours.

const taipei = { hourCycle: "h23", timeZone: "Asia/Taipei" } as const;
// Zero-padded (2026/01/05 09:05): every date is as wide, so they line up in columns.
const padded = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" } as const;

/** 2026/01/05 09:05 */
export const dateTimeFormat = new Intl.DateTimeFormat("zh-TW", { ...padded, ...taipei });

/** 2026/01/05 09:05:07, for submissions. */
export const dateTimeSecondsFormat = new Intl.DateTimeFormat("zh-TW", { ...padded, second: "2-digit", ...taipei });

/** 2026年1月5日 */
export const dateFormat = new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeZone: "Asia/Taipei" });

/** 1月5日 */
export const monthDayFormat = new Intl.DateTimeFormat("zh-TW", { month: "long", day: "numeric", timeZone: "Asia/Taipei" });

/** 09:05:07 */
export const timeFormat = new Intl.DateTimeFormat("zh-TW", { timeStyle: "medium", ...taipei });

/** 09:05 */
export const hourMinuteFormat = new Intl.DateTimeFormat("zh-TW", { hour: "2-digit", minute: "2-digit", ...taipei });
