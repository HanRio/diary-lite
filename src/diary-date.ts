export type ResolvedEntry =
  | { ok: true; diaryDate: string; sentTime: string; body: string; dated: boolean }
  | { ok: false; reason: "invalid-date" | "empty-body"; firstLine: string };

export interface Parents {
  week: string;
  month: string;
  quarter: string;
  year: string;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
// Time zone is fixed at Asia/Seoul (UTC+9, no DST).
const KST_OFFSET_MS = 9 * HOUR_MS;
// Entries sent before 06:30 KST belong to the previous diary day.
const DAY_BOUNDARY_MS = 6.5 * HOUR_MS;
// A continuation sent within this many seconds of a dated message keeps its date.
export const STICKY_WINDOW_S = 60;
const WEEKDAY = "(?:[월화수목금토일](?:요일)?|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun))";
// A weekday after the date, as "(월)" or " 월", "(Mon)" or " Monday".
const WEEKDAY_SUFFIX = new RegExp(`(?:\\s*\\(${WEEKDAY}\\)|\\s+${WEEKDAY})$`, "i");
const FULL_DATE_FORMS = [
  /^(\d{4})-(\d{1,2})-(\d{1,2})$/,
  /^(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\.?$/,
  /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/,
  /^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일$/,
];
const MONTH_DAY_FORM = /^(\d{1,2})\s*월\s*(\d{1,2})\s*일$/;

const pad = (n: number): string => String(n).padStart(2, "0");

function formatDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function formatTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function isRealDate(date: string): boolean {
  const [y, m, d] = date.split("-").map(Number);
  return formatDate(Date.UTC(y, m - 1, d)) === date;
}

export interface ResolveOptions {
  // Media captions may be empty: the entry then keeps body "" and the date and time still apply.
  allowEmpty?: boolean;
}

// The diary day of a message sent at `unixSeconds`: the day starts at 06:30 KST.
export function diaryDateOf(unixSeconds: number): string {
  return formatDate(unixSeconds * 1000 + KST_OFFSET_MS - DAY_BOUNDARY_MS);
}

export function sentTimeOf(unixSeconds: number): string {
  return formatTime(unixSeconds * 1000 + KST_OFFSET_MS);
}

function normalizeDate(year: string, month: string, day: string): string {
  return `${year}-${pad(Number(month))}-${pad(Number(day))}`;
}

// The whole line must be a date, optionally with a weekday. Returns "invalid" for a date that does not exist.
export function parseDateLine(line: string, refUnixSeconds: number): string | null | "invalid" {
  const text = line.trim().replace(WEEKDAY_SUFFIX, "").trim();
  const full = FULL_DATE_FORMS.map((form) => form.exec(text)).find((match) => match !== null);
  let date: string;
  if (full) {
    date = normalizeDate(full[1], full[2], full[3]);
  } else {
    const monthDay = MONTH_DAY_FORM.exec(text);
    if (!monthDay) return null;
    // No year: this year, or the year before when that day is still to come.
    const today = diaryDateOf(refUnixSeconds);
    const thisYear = today.slice(0, 4);
    const current = normalizeDate(thisYear, monthDay[1], monthDay[2]);
    date = current > today ? normalizeDate(String(Number(thisYear) - 1), monthDay[1], monthDay[2]) : current;
  }
  return isRealDate(date) ? date : "invalid";
}

// A continuation of a dated message (the rest of a split paste) keeps that date.
export function stickyDate(last: { diaryDate: string; sentAt: number } | null, messageDate: number): string | null {
  if (last === null) return null;
  const gap = messageDate - last.sentAt;
  return gap >= 0 && gap <= STICKY_WINDOW_S ? last.diaryDate : null;
}

export function resolveEntry(text: string, unixSeconds: number, options: ResolveOptions = {}): ResolvedEntry {
  const newline = text.indexOf("\n");
  const firstLine = (newline === -1 ? text : text.slice(0, newline)).trimEnd();
  const parsed = parseDateLine(firstLine, unixSeconds);
  if (parsed === "invalid") return { ok: false, reason: "invalid-date", firstLine };
  const isDated = parsed !== null;

  const body = isDated ? (newline === -1 ? "" : text.slice(newline + 1).trim()) : text;
  if (body.trim() === "" && !options.allowEmpty) return { ok: false, reason: "empty-body", firstLine };

  const diaryDate = parsed ?? diaryDateOf(unixSeconds);
  return { ok: true, diaryDate, sentTime: sentTimeOf(unixSeconds), body, dated: isDated };
}

export function parentsOf(date: string): Parents {
  const [y, m, d] = date.split("-").map(Number);
  const day = Date.UTC(y, m - 1, d);
  // Monday = 0 ... Sunday = 6. The ISO week's Thursday decides every parent.
  const isoDow = (new Date(day).getUTCDay() + 6) % 7;
  const thursday = new Date(day + (3 - isoDow) * DAY_MS);
  const year = thursday.getUTCFullYear();
  const month = thursday.getUTCMonth() + 1;
  const dayOfYear = (thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS + 1;
  const week = Math.floor((dayOfYear - 1) / 7) + 1;
  return {
    week: `${year}-W${pad(week)}`,
    month: `${year}-${pad(month)}`,
    quarter: `${year}-Q${Math.ceil(month / 3)}`,
    year: String(year),
  };
}
