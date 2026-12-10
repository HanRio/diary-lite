import { diaryDateOf, parseDateLine, resolveEntry } from "./diary-date.ts";
import { ASK_CRON, askLabelFor, runAskSchedule } from "./ask.ts";
import { safeEqual } from "./init-data.ts";
import type { D1Database } from "./d1.ts";
import { RECENT_DAYS, dayKeyboard, dayMessages, parseDayCallback, recentKeyboard, type DayEntry } from "./read.ts";
import { ensureSchema } from "./schema.ts";

export interface Env {
  DB: D1Database;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_API_BASE: string;
}

interface TelegramUser {
  id: number;
}

interface TelegramMessage {
  message_id: number;
  date: number;
  chat: { id: number; type: string };
  from?: TelegramUser;
  text?: string;
  reply_to_message?: { message_id: number };
  forward_origin?: { date?: number };
  forward_date?: number;
}

interface TelegramCallback {
  id: string;
  from?: TelegramUser;
  data?: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallback;
}

interface TelegramReply {
  ok: boolean;
  reply: { ok?: boolean; result?: unknown } | null;
}

const SECRET_HEADER = "X-Telegram-Bot-Api-Secret-Token";
const ALLOWED_UPDATES = ["message", "callback_query"];
const COMMANDS = [
  { command: "today", description: "오늘 일기 보기" },
  { command: "day", description: "날짜의 일기 보기 (예: /day 12월 9일)" },
  { command: "recent", description: "최근 일기 목록" },
];
const INTRO_TEXT = [
  "일기를 그대로 보내면 저장돼요.",
  "/today 오늘 일기 보기",
  "/day 12월 9일 그날 일기 보기",
  "/recent 최근 일기 목록",
  "질문은 하루 3번, 10시부터 22시 사이에 와요. 질문 메시지에 답장하면 그 칸 이름이 붙어 저장돼요.",
].join("\n");
const DAY_FORMAT_TEXT = "날짜를 이렇게 적어 주세요: /day 12월 9일";
const NO_ENTRIES_TEXT = "아직 쓴 일기가 없어요.";
const TEXT_ONLY_TEXT = "글만 저장돼요";

const isInteger = (value: unknown): value is number => Number.isSafeInteger(value);

// Hex SHA-256 of the token, so the webhook secret is not the token itself.
export async function webhookSecret(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`diary-lite:${token}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// Logs the method and status only: never the URL (it holds the token), the payload, or the reply.
async function telegram(env: Env, method: string, payload: Record<string, unknown>): Promise<TelegramReply> {
  let res: Response;
  try {
    res = await fetch(`${env.TELEGRAM_API_BASE}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    console.error(`telegram ${method} request failed`);
    return { ok: false, reply: null };
  }
  if (!res.ok) {
    console.error(`telegram ${method} failed: ${res.status}`);
    return { ok: false, reply: null };
  }
  const reply = (await res.json().catch(() => null)) as TelegramReply["reply"];
  return { ok: reply?.ok === true, reply };
}

async function sendText(env: Env, chatId: number, text: string, extra: Record<string, unknown> = {}): Promise<TelegramReply> {
  return telegram(env, "sendMessage", { chat_id: chatId, text, ...extra });
}

async function ownerId(db: D1Database): Promise<number | null> {
  const row = await db.prepare("SELECT user_id FROM owner WHERE id = 1").first<{ user_id: number }>();
  return row?.user_id ?? null;
}

// Plain text, no parse_mode: diary text is never interpreted as markup.
async function sendDay(env: Env, chatId: number, date: string, today: string): Promise<void> {
  const rows = await env.DB.prepare("SELECT sent_time, text FROM entries WHERE diary_date = ? ORDER BY update_id")
    .bind(date)
    .all<{ sent_time: string; text: string }>();
  const entries: DayEntry[] = rows.results.map((row) => ({ sentTime: row.sent_time, text: row.text }));
  const chunks = dayMessages(date, entries);
  for (const [index, text] of chunks.entries()) {
    const isLast = index === chunks.length - 1;
    await sendText(env, chatId, text, isLast ? { reply_markup: { inline_keyboard: dayKeyboard(date, today) } } : {});
  }
}

async function sendRecent(env: Env, chatId: number): Promise<void> {
  const rows = await env.DB.prepare("SELECT DISTINCT diary_date FROM entries ORDER BY diary_date DESC LIMIT ?")
    .bind(RECENT_DAYS)
    .all<{ diary_date: string }>();
  const dates = rows.results.map((row) => row.diary_date);
  if (dates.length === 0) {
    await sendText(env, chatId, NO_ENTRIES_TEXT);
    return;
  }
  await sendText(env, chatId, "최근 일기", { reply_markup: { inline_keyboard: recentKeyboard(dates) } });
}

// "/day 12월 9일" → "/day"; the rest is the argument.
function commandOf(text: string): { command: string; arg: string } {
  const [command = "", ...rest] = text.trim().split(/\s+/);
  return { command, arg: rest.join(" ") };
}

async function handleDayCommand(env: Env, chatId: number, arg: string, messageDate: number, nowSeconds: number): Promise<void> {
  const parsed = parseDateLine(arg, messageDate);
  if (parsed === null || parsed === "invalid") {
    await sendText(env, chatId, DAY_FORMAT_TEXT);
    return;
  }
  await sendDay(env, chatId, parsed, diaryDateOf(nowSeconds));
}

async function handleCommand(env: Env, message: TelegramMessage, text: string, nowSeconds: number): Promise<void> {
  const chatId = message.chat.id;
  const { command, arg } = commandOf(text);
  if (command === "/today") {
    await sendDay(env, chatId, diaryDateOf(nowSeconds), diaryDateOf(nowSeconds));
  } else if (command === "/day") {
    await handleDayCommand(env, chatId, arg, message.date, nowSeconds);
  } else if (command === "/recent") {
    await sendRecent(env, chatId);
  } else {
    await sendText(env, chatId, INTRO_TEXT);
  }
}

// The entry keeps the update_id, so a repeated update is saved once.
async function saveEntry(env: Env, message: TelegramMessage, updateId: number, text: string): Promise<void> {
  const chatId = message.chat.id;
  const label = await askLabelFor(env.DB, message.reply_to_message?.message_id ?? null);
  const body = label ? `${label}: ${text}` : text;
  const forwardDate = [message.forward_origin?.date, message.forward_date].find(isInteger);
  const resolved = resolveEntry(body, forwardDate ?? message.date);
  if (!resolved.ok) {
    const notice = resolved.reason === "invalid-date" ? `없는 날짜입니다: ${resolved.firstLine}` : "본문이 없습니다";
    await sendText(env, chatId, notice);
    return;
  }
  const result = await env.DB.prepare("INSERT OR IGNORE INTO entries (update_id, diary_date, sent_time, text) VALUES (?, ?, ?, ?)")
    .bind(updateId, resolved.diaryDate, resolved.sentTime, resolved.body)
    .run();
  if (result.meta.changes === 1) await sendText(env, chatId, `${resolved.diaryDate}에 저장`);
}

// Claims the owner on the first /start. Returns false when the message is not from the owner.
async function isOwnerMessage(env: Env, message: TelegramMessage, fromId: number): Promise<boolean> {
  let owner = await ownerId(env.DB);
  if (owner === null && commandOf(message.text ?? "").command === "/start") {
    const claimed = await env.DB.prepare("INSERT OR IGNORE INTO owner (id, user_id) VALUES (1, ?)").bind(fromId).run();
    if (claimed.meta.changes === 1) {
      await sendText(env, message.chat.id, INTRO_TEXT);
      return false;
    }
    owner = await ownerId(env.DB);
  }
  return owner === fromId;
}

async function handleMessage(env: Env, message: TelegramMessage, updateId: number, nowSeconds: number): Promise<void> {
  if (message.chat.type !== "private" || !isInteger(message.message_id) || !isInteger(message.date)) return;
  const fromId = message.from?.id;
  if (!isInteger(fromId)) return;
  if (!(await isOwnerMessage(env, message, fromId))) return;

  const text = message.text;
  if (typeof text !== "string") {
    await sendText(env, message.chat.id, TEXT_ONLY_TEXT);
    return;
  }
  if (text.trim().startsWith("/")) {
    await handleCommand(env, message, text, nowSeconds);
    return;
  }
  await saveEntry(env, message, updateId, text);
}

async function handleCallback(env: Env, callback: TelegramCallback, nowSeconds: number): Promise<void> {
  const owner = await ownerId(env.DB);
  if (callback.from?.id !== owner) return;
  await telegram(env, "answerCallbackQuery", { callback_query_id: callback.id });
  const date = parseDayCallback(callback.data ?? "");
  if (date === null || owner === null) return;
  await sendDay(env, owner, date, diaryDateOf(nowSeconds));
}

async function handleUpdate(env: Env, update: TelegramUpdate): Promise<void> {
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (update.callback_query) {
    await handleCallback(env, update.callback_query, nowSeconds);
    return;
  }
  if (update.message) await handleMessage(env, update.message, update.update_id, nowSeconds);
}

function htmlPage(message: string, status = 200): Response {
  return new Response(`<!doctype html><meta charset="utf-8"><title>일기봇 설정</title><p>${message}</p>`, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

// Each step reports its own failure. The token is never part of a message.
async function setup(request: Request, env: Env): Promise<Response> {
  if (!env.TELEGRAM_BOT_TOKEN) return htmlPage("TELEGRAM_BOT_TOKEN 비밀값이 없어요.", 500);
  try {
    await ensureSchema(env.DB);
  } catch {
    console.error("setup schema failed");
    return htmlPage("데이터베이스 준비에 실패했어요.", 500);
  }
  const origin = new URL(request.url).origin;
  const hook = await telegram(env, "setWebhook", {
    url: `${origin}/telegram`,
    secret_token: await webhookSecret(env.TELEGRAM_BOT_TOKEN),
    allowed_updates: ALLOWED_UPDATES,
  });
  if (!hook.ok) return htmlPage("텔레그램 웹훅 설정에 실패했어요.", 502);
  const commands = await telegram(env, "setMyCommands", { commands: COMMANDS });
  if (!commands.ok) return htmlPage("텔레그램 명령어 등록에 실패했어요.", 502);
  const owner = await ownerId(env.DB);
  const ready = owner === null
    ? "준비됐어요. 텔레그램에서 봇에게 /start 를 보내세요. 처음 /start 를 보낸 사람이 주인이 돼요."
    : "준비됐어요. 이미 주인이 정해져 있어요.";
  return htmlPage(ready);
}

// Telegram always gets 200 once the secret is checked, so it does not retry a bad update.
async function handleTelegram(request: Request, env: Env): Promise<Response> {
  const unauthorized = new Response("unauthorized", { status: 401 });
  if (!env.TELEGRAM_BOT_TOKEN) return unauthorized;
  const given = request.headers.get(SECRET_HEADER) ?? "";
  if (!safeEqual(given, await webhookSecret(env.TELEGRAM_BOT_TOKEN))) return unauthorized;

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return new Response("ok");
  }
  if (typeof update !== "object" || update === null || !isInteger(update.update_id)) return new Response("ok");
  try {
    await handleUpdate(env, update);
  } catch {
    // 500 makes Telegram retry; the update_id key keeps a retried save from doubling.
    console.error("update handling failed");
    return new Response("retry", { status: 500 });
  }
  return new Response("ok");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const route = `${request.method} ${pathname}`;
    if (route === "GET /") {
      const origin = new URL(request.url).origin;
      return new Response(`일기봇이 설치됐어요. 처음 한 번 ${origin}/setup 을 열어 주세요.`, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    if (route === "GET /setup") return setup(request, env);
    if (route === "POST /telegram") return handleTelegram(request, env);
    return new Response("not found", { status: 404 });
  },
  async scheduled(controller: { cron: string; scheduledTime: number }, env: Env): Promise<void> {
    if (controller.cron !== ASK_CRON) return;
    // The cron can fire before anyone opened /setup.
    await ensureSchema(env.DB);
    const owner = await ownerId(env.DB);
    if (owner === null) return;
    await runAskSchedule(
      { db: env.DB, chatId: owner, telegram: (method, payload) => telegram(env, method, payload) },
      controller.scheduledTime,
    );
  },
};
