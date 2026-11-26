import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const DB_PATH = process.env.DB_PATH || resolve("data", "habits.db");

mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS users (
    id         TEXT PRIMARY KEY,
    username   TEXT NOT NULL UNIQUE,
    pass_hash  TEXT NOT NULL,
    pass_salt  TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS habits (
    id         TEXT NOT NULL,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji      TEXT NOT NULL,
    name       TEXT NOT NULL,
    position   REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    device_id  TEXT NOT NULL DEFAULT '',
    rev        INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (id, user_id)
  );
  CREATE INDEX IF NOT EXISTS habits_sync ON habits (user_id, rev);

  CREATE TABLE IF NOT EXISTS entries (
    habit_id   TEXT NOT NULL,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day        TEXT NOT NULL,
    value      INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    device_id  TEXT NOT NULL DEFAULT '',
    rev        INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (habit_id, user_id, day)
  );
  CREATE INDEX IF NOT EXISTS entries_sync ON entries (user_id, rev);

  CREATE TABLE IF NOT EXISTS user_state (
    user_id      TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    rev          INTEGER NOT NULL DEFAULT 0,
    last_sync_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS push_subs (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint      TEXT NOT NULL UNIQUE,
    p256dh        TEXT NOT NULL,
    auth          TEXT NOT NULL,
    reminder_time TEXT NOT NULL,
    tz_offset     INTEGER NOT NULL DEFAULT 0,
    enabled       INTEGER NOT NULL DEFAULT 1,
    last_sent_day TEXT,
    created_at    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

export function getMeta(key) {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
  return row ? row.value : null;
}

export function setMeta(key, value) {
  db.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

/** Per-user monotonic revision counter used as the sync cursor. */
export function bumpRev(userId, by = 1) {
  db.prepare(
    `INSERT INTO user_state (user_id, rev) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET rev = rev + ?`,
  ).run(userId, by, by);
  return db.prepare("SELECT rev FROM user_state WHERE user_id = ?").get(userId).rev;
}

export function currentRev(userId) {
  const row = db.prepare("SELECT rev FROM user_state WHERE user_id = ?").get(userId);
  return row ? row.rev : 0;
}
