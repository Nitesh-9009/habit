import { db, currentRev } from "./db.js";
import { mergeChanges, habitRow, entryRow } from "./sync.js";
import {
  fetchBackup,
  saveBackup,
  supabaseConfigured,
  SupabaseError,
} from "./supabase.js";

/** Backups are throttled so a burst of syncs in one user session writes once. */
const MIN_INTERVAL_MS = 15_000;

const state = new Map();

function entry(userId) {
  if (!state.has(userId)) {
    state.set(userId, {
      lastBackupAt: 0,
      lastSuccessAt: 0,
      lastError: null,
      lastErrorAt: 0,
      habits: 0,
      entries: 0,
    });
  }
  return state.get(userId);
}

/** Turn a Supabase failure into something the app can explain. */
function describe(error) {
  if (!(error instanceof SupabaseError)) {
    return { code: "unknown", message: error?.message || "Cloud backup failed." };
  }
  if (error.code === "PGRST205" || error.status === 404) {
    return {
      code: "missing-table",
      message:
        "The habit_backups table is missing. Run supabase/schema.sql in the Supabase SQL editor.",
    };
  }
  if (error.status === 401 || error.status === 403) {
    return {
      code: "unauthorized",
      message:
        "Supabase rejected the key. Check the row level security policies in supabase/schema.sql.",
    };
  }
  if (error.code === "timeout" || error.code === "network") {
    return { code: "unreachable", message: "Could not reach Supabase. It will retry later." };
  }
  return { code: error.code || "error", message: error.message };
}

export function snapshot(userId) {
  const habits = db
    .prepare("SELECT * FROM habits WHERE user_id = ? ORDER BY position, created_at")
    .all(userId)
    .map(habitRow);
  const entries = db
    .prepare("SELECT * FROM entries WHERE user_id = ?")
    .all(userId)
    .map(entryRow);

  return { habits, entries, cursor: currentRev(userId) };
}

/** Mirror the user's records into Supabase. Never throws at the caller. */
export async function backupUser(userId, options = {}) {
  const memo = entry(userId);

  if (!supabaseConfigured()) {
    return { ok: false, code: "not-configured", message: "Supabase is not configured." };
  }

  const now = Date.now();
  if (!options.force && now - memo.lastBackupAt < MIN_INTERVAL_MS) {
    return { ok: true, skipped: true, lastBackupAt: memo.lastBackupAt };
  }

  memo.lastBackupAt = now;

  try {
    const user = db.prepare("SELECT username FROM users WHERE id = ?").get(userId);
    const data = snapshot(userId);
    const row = await saveBackup(userId, user?.username || "unknown", data);

    memo.lastSuccessAt = now;
    memo.lastError = null;
    memo.habits = data.habits.length;
    memo.entries = data.entries.length;

    return {
      ok: true,
      habits: row.habit_count,
      entries: row.entry_count,
      updatedAt: row.updated_at,
    };
  } catch (error) {
    const detail = describe(error);
    memo.lastError = detail;
    memo.lastErrorAt = now;
    console.warn(`[cloud] backup failed (${detail.code}): ${detail.message}`);
    return { ok: false, ...detail };
  }
}

/** Pull the Supabase copy back into SQLite (last-write-wins decides conflicts). */
export async function restoreUser(userId) {
  if (!supabaseConfigured()) {
    return { ok: false, code: "not-configured", message: "Supabase is not configured." };
  }

  let row;
  try {
    row = await fetchBackup(userId);
  } catch (error) {
    const detail = describe(error);
    console.warn(`[cloud] restore failed (${detail.code}): ${detail.message}`);
    return { ok: false, ...detail };
  }

  if (!row) {
    return { ok: false, code: "empty", message: "There is no cloud backup for this account yet." };
  }

  const data = row.state || {};
  const habits = Array.isArray(data.habits) ? data.habits : [];
  const entries = Array.isArray(data.entries) ? data.entries : [];

  if (!habits.length && !entries.length) {
    return { ok: false, code: "empty", message: "The cloud backup is empty." };
  }

  const result = mergeChanges(userId, { cursor: 0, habits, entries });

  return {
    ok: true,
    updatedAt: row.updated_at,
    applied: result.applied,
    rejected: result.rejected,
    habitCount: habits.length,
    entryCount: entries.length,
  };
}

/** Status for the app's cloud card. */
export async function cloudStatus(userId) {
  const memo = entry(userId);

  if (!supabaseConfigured()) {
    return {
      configured: false,
      ok: false,
      code: "not-configured",
      message: "Set SUPABASE_URL and SUPABASE_ANON_KEY to turn on cloud backups.",
    };
  }

  try {
    const row = await fetchBackup(userId);
    return {
      configured: true,
      ok: true,
      hasBackup: Boolean(row),
      updatedAt: row?.updated_at ?? null,
      habitCount: row?.habit_count ?? 0,
      entryCount: row?.entry_count ?? 0,
      lastSuccessAt: memo.lastSuccessAt || null,
      message: row ? "" : "No cloud backup yet.",
    };
  } catch (error) {
    const detail = describe(error);
    return {
      configured: true,
      ok: false,
      hasBackup: false,
      code: detail.code,
      message: detail.message,
      lastErrorAt: memo.lastErrorAt || null,
    };
  }
}
