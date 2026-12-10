import { isRealDate } from "./diary-date.ts";

// Shared by the Worker (alarm buttons) and the Mac (note writing). Pure: no I/O.
export type FieldKey = "verse" | "event" | "feeling" | "thought" | "action" | "thanks" | "prayer";

export const REVIEW_FIELDS: readonly { key: FieldKey; label: string }[] = [
  { key: "verse", label: "📖 말씀" },
  { key: "event", label: "💬 사건" },
  { key: "feeling", label: "💗 감정" },
  { key: "thought", label: "💭 생각" },
  { key: "action", label: "💪 행동" },
  { key: "thanks", label: "😊 감사" },
  { key: "prayer", label: "🙏 기도" },
];
export const LAST_FIELD = 6;

const FIELD_KEYS: readonly string[] = REVIEW_FIELDS.map((field) => field.key);

export function isFieldKey(value: string): value is FieldKey {
  return FIELD_KEYS.includes(value);
}

// Plain UTC arithmetic: a diary date has no time zone, so UTC keeps it free of DST gaps.
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// The review buttons. Alarm buttons: start, snooze (23:30 again), skip (ends the day).
// Chat buttons: stop (그만), save, fix (칸 고치기), cancel (그만두기). next, pass and pick carry the 칸 index (0..6).
export type ReviewTap =
  | { kind: "start" | "snooze" | "skip" | "stop" | "save" | "fix" | "cancel"; date: string }
  | { kind: "next" | "pass" | "pick"; date: string; field: number };

const TAP_CODE: Record<ReviewTap["kind"], string> = {
  start: "s",
  snooze: "z",
  skip: "k",
  stop: "q",
  save: "v",
  fix: "e",
  cancel: "c",
  next: "n",
  pass: "j",
  pick: "f",
};
const TAP_PATTERN = /^r:([a-z]):(\d{4}-\d{2}-\d{2})(?::(\d))?$/;

export function parseReviewTap(raw: string): ReviewTap | null {
  const match = TAP_PATTERN.exec(raw);
  if (!match || !isRealDate(match[2])) return null;
  const [, code, date, digit] = match;
  const kind = (Object.keys(TAP_CODE) as ReviewTap["kind"][]).find((key) => TAP_CODE[key] === code);
  if (kind === undefined) return null;
  const field = digit === undefined ? null : Number(digit);
  if (kind === "next" || kind === "pass" || kind === "pick") {
    return field === null || field > LAST_FIELD ? null : { kind, date, field };
  }
  return field === null ? { kind, date } : null;
}

export function formatReviewTap(tap: ReviewTap): string {
  const suffix = tap.kind === "next" || tap.kind === "pass" || tap.kind === "pick" ? `:${tap.field}` : "";
  return `r:${TAP_CODE[tap.kind]}:${tap.date}${suffix}`;
}

// The one action the Worker queues for the Mac in log_requests.action: save the day's form into the note.
export interface MacReview {
  kind: "save";
  date: string;
}

const MAC_PATTERN = /^rv:(\d{4}-\d{2}-\d{2})$/;

export function parseMacReview(raw: string): MacReview | null {
  const match = MAC_PATTERN.exec(raw);
  if (!match || !isRealDate(match[1])) return null;
  return { kind: "save", date: match[1] };
}

export function formatMacReview(action: MacReview): string {
  return `rv:${action.date}`;
}
