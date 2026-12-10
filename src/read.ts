import { isRealDate } from "./diary-date.ts";
import { addDays } from "./review-flow.ts";

export const MAX_MESSAGE_CHARS = 4000; // under Telegram's 4096
export const RECENT_DAYS = 10;
const RECENT_PER_ROW = 2;
const BLOCK_SEPARATOR = "\n\n";
const EMPTY_DAY_TEXT = "아직 쓴 일기가 없어요.";
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const DAY_CALLBACK = /^d:(\d{4}-\d{2}-\d{2})$/;

export type DayEntry = { sentTime: string; text: string }; // "HH:mm", stored text
export type Button = { text: string; callback_data: string };

function weekdayOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

// "2026-12-09 (수)", weekday in Korean from the date itself (UTC math, no time zone).
export function dayTitle(date: string): string {
  return `${date} (${weekdayOf(date)})`;
}

function blockOf(entry: DayEntry): string {
  return `${entry.sentTime}\n${entry.text}`;
}

// A high surrogate at the cut would split an emoji, so the cut moves back one unit.
function cutIndex(text: string): number {
  const code = text.charCodeAt(MAX_MESSAGE_CHARS - 1);
  return code >= 0xd800 && code <= 0xdbff ? MAX_MESSAGE_CHARS - 1 : MAX_MESSAGE_CHARS;
}

// Header line, then one block per entry: "HH:mm\n<text>", blocks separated by a blank line.
// No entries: "<title>\n\n아직 쓴 일기가 없어요."
// Split into chunks of at most MAX_MESSAGE_CHARS, breaking only between blocks;
// a single block longer than the limit is cut at the limit.
export function dayMessages(date: string, entries: readonly DayEntry[]): string[] {
  const units = [dayTitle(date), ...(entries.length === 0 ? [EMPTY_DAY_TEXT] : entries.map(blockOf))];
  const chunks: string[] = [];
  let current = "";
  for (const unit of units) {
    const joined = current === "" ? unit : `${current}${BLOCK_SEPARATOR}${unit}`;
    if (joined.length <= MAX_MESSAGE_CHARS) {
      current = joined;
      continue;
    }
    if (current !== "") chunks.push(current);
    let rest = unit;
    while (rest.length > MAX_MESSAGE_CHARS) {
      const cut = cutIndex(rest);
      chunks.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    current = rest;
  }
  if (current !== "") chunks.push(current);
  return chunks;
}

// Inline keyboard for the last message of a day: [◀ MM-DD] always, [MM-DD ▶] only when date < today.
// callback_data is "d:YYYY-MM-DD".
export function dayKeyboard(date: string, today: string): Button[][] {
  const row: Button[] = [{ text: `◀ ${addDays(date, -1).slice(5)}`, callback_data: `d:${addDays(date, -1)}` }];
  if (date < today) row.push({ text: `${addDays(date, 1).slice(5)} ▶`, callback_data: `d:${addDays(date, 1)}` });
  return [row];
}

// One button per date, two per row, label "MM-DD (요일)", callback_data "d:YYYY-MM-DD".
export function recentKeyboard(dates: readonly string[]): Button[][] {
  const buttons: Button[] = dates.map((date) => ({ text: `${date.slice(5)} (${weekdayOf(date)})`, callback_data: `d:${date}` }));
  const rows: Button[][] = [];
  for (let index = 0; index < buttons.length; index += RECENT_PER_ROW) {
    rows.push(buttons.slice(index, index + RECENT_PER_ROW));
  }
  return rows;
}

// "d:YYYY-MM-DD" with a real date → the date, else null.
export function parseDayCallback(data: string): string | null {
  const match = DAY_CALLBACK.exec(data);
  if (match === null) return null;
  return isRealDate(match[1]) ? match[1] : null;
}
