// Telegram Mini App initData check. https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app

const MAX_AUTH_AGE_SECONDS = 24 * 60 * 60;
const MAX_CLOCK_SKEW_SECONDS = 5 * 60;
const INTEGER_TEXT = /^\d+$/;

const encoder = new TextEncoder();

interface TimingSafeSubtle {
  timingSafeEqual(a: ArrayBufferView | ArrayBuffer, b: ArrayBufferView | ArrayBuffer): boolean;
}

const subtle = crypto.subtle as unknown as TimingSafeSubtle;

// Constant-time compare. An empty expected value never matches.
export function safeEqual(given: string, expected: string): boolean {
  const a = encoder.encode(given);
  const b = encoder.encode(expected);
  if (b.byteLength === 0) return false;
  // Different lengths: self-compare to spend the same time, then answer false.
  if (a.byteLength !== b.byteLength) return !subtle.timingSafeEqual(a, a);
  return subtle.timingSafeEqual(a, b);
}

async function hmacSha256(key: ArrayBuffer | Uint8Array, message: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message)));
}

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

// Every field except hash, sorted by name, as key=value lines.
function dataCheckString(params: URLSearchParams): string {
  const pairs: [string, string][] = [];
  for (const pair of params) if (pair[0] !== "hash") pairs.push(pair);
  return pairs
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}

function isFreshAuthDate(authDate: string | null, nowSeconds: number): boolean {
  if (authDate === null || !INTEGER_TEXT.test(authDate)) return false;
  const age = nowSeconds - Number(authDate);
  return age <= MAX_AUTH_AGE_SECONDS && age >= -MAX_CLOCK_SKEW_SECONDS;
}

function ownerUserId(userJson: string | null, ownerId: string): number | null {
  if (userJson === null) return null;
  let user: unknown;
  try {
    user = JSON.parse(userJson);
  } catch {
    return null;
  }
  const id = (user as { id?: unknown } | null)?.id;
  if (!Number.isSafeInteger(id) || String(id) !== ownerId) return null;
  return id as number;
}

// Returns the owner's user id when the initData is signed by the bot, fresh, and for the owner.
// An unset (undefined) or empty bot token never passes, since both encode to empty bytes.
export async function verifyInitData(
  raw: string,
  botToken: string,
  ownerId: string,
  nowSeconds: number,
): Promise<{ userId: number } | null> {
  if (!botToken) return null;
  const params = new URLSearchParams(raw);
  const hashes = params.getAll("hash");
  if (hashes.length !== 1) return null;

  const secretKey = await hmacSha256(encoder.encode("WebAppData"), botToken);
  const expected = toHex(await hmacSha256(secretKey, dataCheckString(params)));
  if (!safeEqual(hashes[0], expected)) return null;

  if (!isFreshAuthDate(params.get("auth_date"), nowSeconds)) return null;
  const userId = ownerUserId(params.get("user"), ownerId);
  return userId === null ? null : { userId };
}
