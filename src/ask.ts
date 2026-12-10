import type { D1Database } from "./d1.ts";
import { diaryDateOf } from "./diary-date.ts";
import { addDays } from "./review-flow.ts";

// Every hour from 10:00 to 21:00 KST (01..12 UTC). Three of these hours are picked each day.
export const ASK_CRON = "0 1-12 * * *";
export const FIRST_HOUR = 10;
export const LAST_HOUR = 21;
export const ASKS_PER_DAY = 3;
// Plan rows older than this are deleted.
const ASK_KEEP_DAYS = 30;
const KST_OFFSET_S = 9 * 60 * 60;
const HOURS: readonly number[] = Array.from({ length: LAST_HOUR - FIRST_HOUR + 1 }, (_, index) => FIRST_HOUR + index);

export type AskField = { key: string; label: string; question: string };
export type PlannedAsk = { hour: number; field: string }; // field = AskField.key

export const ASK_FIELDS: readonly AskField[] = [
  { key: "verse", label: "말씀", question: "오늘 마음에 남은 말씀이 있나요?" },
  { key: "event", label: "사건", question: "오늘 하루는 어땠나요?" },
  { key: "feeling", label: "감정", question: "지금 드는 감정은 어떤 것인가요?" },
  { key: "thought", label: "생각", question: "지금 무슨 생각을 하고 있나요?" },
  { key: "action", label: "행동", question: "오늘 어떤 걸 해냈나요?" },
  { key: "thanks", label: "감사", question: "오늘 감사한 일은 무엇인가요?" },
  { key: "prayer", label: "기도", question: "지금 어떤 기도를 드리고 싶나요?" },
];

const FIELD_BY_KEY = new Map(ASK_FIELDS.map((field) => [field.key, field]));

// Fisher-Yates on a copy, so the caller's array is not changed.
function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let index = out.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [out[index], out[other]] = [out[other], out[index]];
  }
  return out;
}

// Three distinct hours from fromHour on, sorted, each with a distinct field. Fewer when fewer hours are left.
export function pickPlan(random: () => number = Math.random, fromHour: number = FIRST_HOUR): PlannedAsk[] {
  const hours = shuffled(HOURS.filter((hour) => hour >= fromHour), random).slice(0, ASKS_PER_DAY).sort((a, b) => a - b);
  const fields = shuffled(ASK_FIELDS.map((field) => field.key), random).slice(0, ASKS_PER_DAY);
  return hours.map((hour, index) => ({ hour, field: fields[index] }));
}

// The KST hour (0..23) of a unix-seconds time.
export function kstHour(unixSeconds: number): number {
  return new Date((unixSeconds + KST_OFFSET_S) * 1000).getUTCHours();
}

// The questions are fixed strings, so they need no escaping.
export function questionHtml(field: string): string {
  return `<blockquote>${FIELD_BY_KEY.get(field)?.question ?? ""}</blockquote>`;
}

export function labelOf(field: string): string | null {
  return FIELD_BY_KEY.get(field)?.label ?? null;
}

export interface AskDeps {
  db: D1Database;
  chatId: number;
  telegram(method: string, payload: Record<string, unknown>): Promise<{ ok: boolean; reply: { result?: unknown } | null }>;
}

// Telegram returns the sent message in result.
function messageIdOf(reply: { result?: unknown } | null): number | null {
  const id = (reply?.result as { message_id?: unknown } | undefined)?.message_id;
  return typeof id === "number" && Number.isSafeInteger(id) ? id : null;
}

// Writes the day's plan once. Later hours of the same day find it and add nothing.
// A first run after 10:00 (a deploy mid-day) plans only the hours still ahead.
async function planDay(db: D1Database, date: string, hour: number): Promise<void> {
  const existing = await db.prepare("SELECT 1 FROM asks WHERE ask_date = ? LIMIT 1").bind(date).first();
  if (existing !== null) return;
  const statements = pickPlan(Math.random, hour).map((entry) =>
    db.prepare("INSERT OR IGNORE INTO asks (ask_date, hour, field) VALUES (?, ?, ?)").bind(date, entry.hour, entry.field),
  );
  await db.batch(statements);
}

// Called by the hourly cron. Sends the question when this hour is in the day's plan.
export async function runAskSchedule(deps: AskDeps, scheduledMs: number): Promise<void> {
  const seconds = scheduledMs / 1000;
  const date = diaryDateOf(seconds);
  const hour = kstHour(seconds);
  await deps.db.prepare("DELETE FROM asks WHERE ask_date < ?").bind(addDays(date, -ASK_KEEP_DAYS)).run();
  await planDay(deps.db, date, hour);

  // 0 marks "being sent". The claim makes a repeated or overlapping run send nothing.
  const claimed = await deps.db
    .prepare("UPDATE asks SET message_id = 0 WHERE ask_date = ? AND hour = ? AND message_id IS NULL")
    .bind(date, hour)
    .run();
  if (claimed.meta.changes !== 1) return;

  const row = await deps.db
    .prepare("SELECT field FROM asks WHERE ask_date = ? AND hour = ?")
    .bind(date, hour)
    .first<{ field: string }>();
  if (row === null) return;

  const sent = await deps.telegram("sendMessage", {
    chat_id: deps.chatId,
    text: questionHtml(row.field),
    parse_mode: "HTML",
  });
  const messageId = messageIdOf(sent.reply);
  if (!sent.ok || messageId === null) {
    // Left at 0: one missed question is accepted.
    console.error("ask send failed");
    return;
  }
  await deps.db
    .prepare("UPDATE asks SET message_id = ? WHERE ask_date = ? AND hour = ?")
    .bind(messageId, date, hour)
    .run();
}

// The label of the question this message replies to, or null for any other message.
export async function askLabelFor(db: D1Database, replyToId: number | null): Promise<string | null> {
  if (replyToId === null || replyToId === 0) return null;
  const row = await db.prepare("SELECT field FROM asks WHERE message_id = ?").bind(replyToId).first<{ field: string }>();
  return row === null ? null : labelOf(row.field);
}
