import { randomUUID } from "node:crypto";
import { db, bumpRev, currentRev } from "./db.js";
import { decide, isStaleConflict } from "./lww.js";

const MAX_HABITS = 500;
const MAX_ENTRIES = 5000;
const MAX_FUTURE_MS = 1000 * 60 * 5;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function clampTimestamp(value, now) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(Math.max(0, Math.trunc(n)), now + MAX_FUTURE_MS);
}

function cleanText(value, max) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

export function validateHabit(raw, now) {
  if (!raw || typeof raw !== "object") return null;
  const id = cleanText(raw.id, 64);
  if (!id) return null;
  const name = cleanText(raw.name, 120);
  const createdAt = clampTimestamp(raw.createdAt, now);
  const updatedAt = clampTimestamp(raw.updatedAt, now);
  if (!name || createdAt === null || updatedAt === null) return null;
  const deletedAt = raw.deletedAt == null ? null : clampTimestamp(raw.deletedAt, now);
  const position = Number.isFinite(Number(raw.position)) ? Number(raw.position) : 0;
  return {
    id,
    emoji: cleanText(raw.emoji, 16) || "✨",
    name,
    position,
    createdAt,
    updatedAt,
    deletedAt,
    deviceId: cleanText(raw.deviceId, 64),
  };
}

export function validateEntry(raw, now) {
  if (!raw || typeof raw !== "object") return null;
  const habitId = cleanText(raw.habitId, 64);
  const day = cleanText(raw.day, 10);
  const updatedAt = clampTimestamp(raw.updatedAt, now);
  if (!habitId || !DAY_RE.test(day) || updatedAt === null) return null;
  const deletedAt = raw.deletedAt == null ? null : clampTimestamp(raw.deletedAt, now);
  const value = Math.min(100, Math.max(0, Math.round(Number(raw.value) || 0)));
  return {
    habitId,
    day,
    value,
    updatedAt,
    deletedAt,
    deviceId: cleanText(raw.deviceId, 64),
  };
}

export function habitRow(row) {
  return {
    id: row.id,
    emoji: row.emoji,
    name: row.name,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    deviceId: row.device_id,
    rev: row.rev,
  };
}

export function entryRow(row) {
  return {
    habitId: row.habit_id,
    day: row.day,
    value: row.value,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    deviceId: row.device_id,
    rev: row.rev,
  };
}

/**
 * Merge a batch of client changes into the database and return everything the
 * client has not seen yet. Runs in a single SQLite transaction so a cursor is
 * never handed out for a half-applied batch.
 */
export function mergeChanges(userId, body) {
  const now = Date.now();
  const requestedCursor =
    Number.isInteger(body?.cursor) && body.cursor > 0 ? body.cursor : 0;

  const habits = (Array.isArray(body?.habits) ? body.habits : [])
    .slice(0, MAX_HABITS)
    .map((h) => validateHabit(h, now))
    .filter(Boolean);
  const entries = (Array.isArray(body?.entries) ? body.entries : [])
    .slice(0, MAX_ENTRIES)
    .map((e) => validateEntry(e, now))
    .filter(Boolean);

  const conflicts = [];
  let applied = 0;
  let rejected = 0;

  db.exec("BEGIN IMMEDIATE");
  try {
    const selectHabit = db.prepare(
      "SELECT * FROM habits WHERE id = ? AND user_id = ?",
    );
    const selectEntry = db.prepare(
      "SELECT * FROM entries WHERE habit_id = ? AND day = ? AND user_id = ?",
    );

    let rev = currentRev(userId);
    // A cursor can only lag behind; clamping also recovers a client whose
    // cursor is ahead of the database (for example after a restore).
    const cursor = Math.min(requestedCursor, rev);
    const nextRev = () => {
      rev += 1;
      return rev;
    };

    for (const incoming of habits) {
      const existing = selectHabit.get(incoming.id, userId);
      const existingVersion = existing
        ? { updatedAt: existing.updated_at, deviceId: existing.device_id }
        : null;
      const action = decide(incoming, existingVersion);

      if (action === "keep") {
        if (isStaleConflict(incoming, existingVersion)) {
          rejected += 1;
          conflicts.push({
            entity: "habit",
            id: incoming.id,
            day: null,
            winner: "server",
            server: habitRow(existing),
          });
        }
        continue;
      }

      const rowRev = nextRev();
      db.prepare(
        `INSERT INTO habits
           (id, user_id, emoji, name, position, created_at, updated_at, deleted_at, device_id, rev)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id, user_id) DO UPDATE SET
           emoji = excluded.emoji,
           name = excluded.name,
           position = excluded.position,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at,
           device_id = excluded.device_id,
           rev = excluded.rev`,
      ).run(
        incoming.id,
        userId,
        incoming.emoji,
        incoming.name,
        incoming.position,
        incoming.createdAt,
        incoming.updatedAt,
        incoming.deletedAt,
        incoming.deviceId,
        rowRev,
      );
      applied += 1;
    }

    for (const incoming of entries) {
      const existing = selectEntry.get(incoming.habitId, incoming.day, userId);
      const existingVersion = existing
        ? { updatedAt: existing.updated_at, deviceId: existing.device_id }
        : null;
      const action = decide(incoming, existingVersion);

      if (action === "keep") {
        if (isStaleConflict(incoming, existingVersion)) {
          rejected += 1;
          conflicts.push({
            entity: "entry",
            id: incoming.habitId,
            day: incoming.day,
            winner: "server",
            server: entryRow(existing),
          });
        }
        continue;
      }

      const rowRev = nextRev();
      db.prepare(
        `INSERT INTO entries
           (habit_id, user_id, day, value, updated_at, deleted_at, device_id, rev)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(habit_id, user_id, day) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at,
           device_id = excluded.device_id,
           rev = excluded.rev`,
      ).run(
        incoming.habitId,
        userId,
        incoming.day,
        incoming.value,
        incoming.updatedAt,
        incoming.deletedAt,
        incoming.deviceId,
        rowRev,
      );
      applied += 1;
    }

    const finalRev = rev;
    db.prepare(
      `INSERT INTO user_state (user_id, rev, last_sync_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET rev = excluded.rev, last_sync_at = excluded.last_sync_at`,
    ).run(userId, finalRev, now);
    db.exec("COMMIT");

    const changedHabits = db
      .prepare(
        "SELECT * FROM habits WHERE user_id = ? AND rev > ? ORDER BY position, created_at",
      )
      .all(userId, cursor);
    const changedEntries = db
      .prepare("SELECT * FROM entries WHERE user_id = ? AND rev > ?")
      .all(userId, cursor);

    return {
      cursor: finalRev,
      serverTime: now,
      habits: changedHabits.map(habitRow),
      entries: changedEntries.map(entryRow),
      conflicts: conflicts.slice(0, 50),
      conflictCount: conflicts.length,
      applied,
      rejected,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const SEED_HABITS = [
  ["💧", "Drink 8 glasses of water"],
  ["🚶", "Walk for 30 minutes"],
  ["📖", "Read 20 pages"],
  ["🧘", "Meditate for 10 minutes"],
];

/** Copy the sample app's starter habits for a fresh account. */
export function seedHabits(userId) {
  const now = Date.now();
  const insert = db.prepare(
    `INSERT INTO habits
       (id, user_id, emoji, name, position, created_at, updated_at, deleted_at, device_id, rev)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
  );

  db.exec("BEGIN IMMEDIATE");
  try {
    let rev = currentRev(userId);
    SEED_HABITS.forEach(([emoji, name], i) => {
      rev += 1;
      insert.run(randomUUID(), userId, emoji, name, i + 1, now, now, "server", rev);
    });
    db.prepare(
      `INSERT INTO user_state (user_id, rev, last_sync_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET rev = excluded.rev`,
    ).run(userId, rev, now);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return bumpRev(userId, 0);
}
