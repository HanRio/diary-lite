import type { D1Database } from "./d1.ts";

// The asks table is copied from the root schema.sql.
export const SCHEMA: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS entries (
  update_id  INTEGER PRIMARY KEY,
  diary_date TEXT NOT NULL,
  sent_time  TEXT NOT NULL,
  text       TEXT NOT NULL
)`,
  "CREATE INDEX IF NOT EXISTS entries_diary_date ON entries(diary_date)",
  `CREATE TABLE IF NOT EXISTS asks (
  ask_date   TEXT NOT NULL,
  hour       INTEGER NOT NULL,
  field      TEXT NOT NULL,
  message_id INTEGER,
  PRIMARY KEY (ask_date, hour)
)`,
  "CREATE INDEX IF NOT EXISTS asks_message ON asks(message_id)",
  `CREATE TABLE IF NOT EXISTS owner (
  id      INTEGER PRIMARY KEY CHECK (id = 1),
  user_id INTEGER NOT NULL
)`,
];

export async function ensureSchema(db: D1Database): Promise<void> {
  await db.batch(SCHEMA.map((statement) => db.prepare(statement)));
}
