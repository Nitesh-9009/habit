/**
 * Supabase client for the installed app (Android and iOS).
 *
 * The website talks to its own Node server, which is not reachable from a
 * phone, so the app speaks to Supabase directly: Supabase Auth for accounts and
 * the `habit_backups` table for the cloud copy of the habits. Only the
 * publishable key is used, exactly like the server does.
 */

import { entryKey, loadState, saveState } from "./state";
import type { Entry, Habit, LocalState, Reward, User } from "./types";

const SUPABASE_URL = "https://sjpdankdsldlroyngake.supabase.co";
const SUPABASE_KEY = "sb_publishable_KGwRGjJc9bJyO8TEsbGNBQ_Ps3yITcH";
const SESSION_KEY = "daily-habits:supabase-session";
const TABLE = "habit_backups";
const TIMEOUT_MS = 15_000;

type StoredSession = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: { id: string; email: string };
};

export type CloudStatus = {
  configured: boolean;
  ok: boolean;
  hasBackup?: boolean;
  updatedAt?: string | null;
  habitCount?: number;
  entryCount?: number;
  code?: string;
  message?: string;
};

const AUTH_MESSAGES: Record<string, string> = {
  invalid_credentials: "Email or password is incorrect.",
  email_not_confirmed:
    "Confirm your email address first — open the link Supabase emailed you, then sign in.",
  user_already_exists: "An account with this email already exists. Sign in instead.",
  email_exists: "An account with this email already exists. Sign in instead.",
  weak_password: "Use a password with at least 6 characters.",
  email_address_invalid: "That email address does not look valid.",
  signup_disabled: "New sign-ups are disabled for this project.",
  provider_disabled: "Email sign-in is disabled for this project.",
  over_request_rate_limit: "Too many attempts. Wait a minute and try again.",
  over_email_send_rate_limit: "Too many emails were sent. Wait a minute and try again.",
};

function friendly(status: number, body: unknown): string {
  const record = (body ?? {}) as Record<string, unknown>;
  const code = String(record.error_code || record.code || "");
  if (AUTH_MESSAGES[code]) return AUTH_MESSAGES[code];
  if (status === 429) return AUTH_MESSAGES.over_request_rate_limit;
  if (status >= 500) return "Supabase could not handle that request. Try again in a moment.";
  const message = record.msg || record.message || record.error_description;
  if (typeof message === "string" && message) return message;
  return `Supabase request failed (${status}).`;
}

async function call<T>(
  url: string,
  init: RequestInit = {},
  token?: string,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${token ?? SUPABASE_KEY}`,
        "Content-Type": "application/json",
        ...(init.headers || {}),
      },
    });
    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    if (!response.ok) throw new Error(friendly(response.status, body));
    return body as T;
  } catch (error) {
    if (error instanceof Error) {
      if (error.name === "AbortError") throw new Error("Supabase did not answer in time.");
      throw error;
    }
    throw new Error("Could not reach Supabase. Check your connection.");
  } finally {
    clearTimeout(timer);
  }
}

function readSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    return parsed?.accessToken && parsed?.user?.id ? parsed : null;
  } catch {
    return null;
  }
}

function writeSession(session: StoredSession | null) {
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage unavailable: the session lasts for this launch only.
  }
}

function toStored(body: {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user?: { id: string; email?: string };
}): StoredSession | null {
  if (!body?.access_token || !body.user?.id) return null;
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? "",
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
    user: { id: body.user.id, email: body.user.email ?? "" },
  };
}

export function userFromSession(session: StoredSession): User {
  const email = session.user.email || session.user.id;
  return {
    id: session.user.id,
    username: email,
    name: email.split("@")[0] || "You",
  };
}

const AUTH_URL = `${SUPABASE_URL}/auth/v1`;

export async function cloudSignIn(
  email: string,
  password: string,
): Promise<{ user: User }> {
  const body = await call<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    user?: { id: string; email?: string };
  }>(`${AUTH_URL}/token?grant_type=password`, {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });

  const session = toStored(body);
  if (!session) throw new Error("Supabase did not return a session. Try again.");
  writeSession(session);
  return { user: userFromSession(session) };
}

export async function cloudSignUp(
  email: string,
  password: string,
): Promise<{ user?: User; pending?: boolean; message?: string }> {
  const body = await call<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    user?: { id: string; email?: string };
  }>(`${AUTH_URL}/signup`, {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });

  const session = toStored(body);
  if (!session) {
    return {
      pending: true,
      message:
        "Check your email — open the confirmation link from Supabase, then sign in.",
    };
  }
  writeSession(session);
  return { user: userFromSession(session) };
}

export function cloudSignOut() {
  writeSession(null);
}

/** The signed-in account, refreshing an expired token when needed. */
export async function restoreCloudSession(): Promise<User | null> {
  const session = readSession();
  if (!session) return null;
  if (session.expiresAt - 60_000 > Date.now()) return userFromSession(session);
  if (!session.refreshToken) {
    writeSession(null);
    return null;
  }

  try {
    const body = await call<{
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      user?: { id: string; email?: string };
    }>(`${AUTH_URL}/token?grant_type=refresh_token`, {
      method: "POST",
      body: JSON.stringify({ refresh_token: session.refreshToken }),
    });
    const next = toStored({
      ...body,
      user: body.user ?? session.user,
    });
    if (!next) {
      writeSession(null);
      return null;
    }
    writeSession(next);
    return userFromSession(next);
  } catch {
    writeSession(null);
    return null;
  }
}

// --- cloud copy of the habits ------------------------------------------------

type Source = { username: string; getState: () => LocalState };

let source: Source | null = null;

/** Where backups are read from. The dashboard registers it after sign-in. */
export function bindCloudSource(next: Source | null) {
  source = next;
}

function token(): string | undefined {
  return readSession()?.accessToken;
}

type BackupRow = {
  user_id: string;
  username: string;
  habit_count: number;
  entry_count: number;
  state: {
    habits?: Habit[];
    entries?: Entry[];
    rewards?: Reward[];
    cursor?: number;
  } | null;
  updated_at: string;
};

async function findBackup(email: string): Promise<BackupRow | null> {
  const session = readSession();
  if (!session) throw new Error("Sign in to use cloud backup.");

  const own = await call<BackupRow[]>(
    `${SUPABASE_URL}/rest/v1/${TABLE}?user_id=eq.${encodeURIComponent(
      session.user.id,
    )}&select=*&limit=1`,
    { method: "GET" },
    token(),
  );
  if (Array.isArray(own) && own.length) return own[0];

  // A copy written by the website is keyed by its own user id, so look it up by
  // email as well: signing in on the phone can then pick the website's data up.
  if (email) {
    const shared = await call<BackupRow[]>(
      `${SUPABASE_URL}/rest/v1/${TABLE}?username=eq.${encodeURIComponent(
        email,
      )}&select=*&order=updated_at.desc&limit=1`,
      { method: "GET" },
      token(),
    );
    if (Array.isArray(shared) && shared.length) return shared[0];
  }

  return null;
}

export async function cloudStatus(): Promise<CloudStatus> {
  const session = readSession();
  if (!session) {
    return { configured: true, ok: false, code: "signed-out", message: "Sign in to use cloud backup." };
  }
  try {
    const row = await findBackup(session.user.email);
    return {
      configured: true,
      ok: true,
      hasBackup: Boolean(row),
      updatedAt: row?.updated_at ?? null,
      habitCount: row?.habit_count ?? 0,
      entryCount: row?.entry_count ?? 0,
      message: row ? "" : "No cloud backup yet.",
    };
  } catch (error) {
    return {
      configured: true,
      ok: false,
      hasBackup: false,
      code: "error",
      message: error instanceof Error ? error.message : "Cloud backup failed.",
    };
  }
}

export async function cloudBackup(): Promise<{
  ok: boolean;
  habits?: number;
  entries?: number;
  updatedAt?: string;
  message?: string;
}> {
  const session = readSession();
  if (!session) return { ok: false, message: "Sign in to use cloud backup." };
  if (!source) return { ok: false, message: "Nothing to back up yet." };

  const state = source.getState();
  const entries = Object.values(state.entries);
  const row = {
    user_id: session.user.id,
    username: session.user.email,
    habit_count: state.habits.length,
    entry_count: entries.length,
    state: {
      habits: state.habits,
      entries,
      rewards: state.rewards,
      cursor: state.cursor,
    },
    updated_at: new Date().toISOString(),
  };

  try {
    await call(`${SUPABASE_URL}/rest/v1/${TABLE}`, {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(row),
    }, token());
    return {
      ok: true,
      habits: row.habit_count,
      entries: row.entry_count,
      updatedAt: row.updated_at,
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Cloud backup failed.",
    };
  }
}

export async function cloudRestore(): Promise<{
  ok: boolean;
  habitCount?: number;
  entryCount?: number;
  updatedAt?: string;
  message?: string;
}> {
  const session = readSession();
  if (!session || !source) return { ok: false, message: "Sign in to use cloud backup." };

  try {
    const row = await findBackup(session.user.email);
    if (!row) return { ok: false, message: "There is no cloud backup for this account yet." };

    const habits = Array.isArray(row.state?.habits) ? (row.state.habits as Habit[]) : [];
    const list = Array.isArray(row.state?.entries) ? (row.state.entries as Entry[]) : [];
    if (!habits.length && !list.length) {
      return { ok: false, message: "The cloud backup is empty." };
    }

    const entries: Record<string, Entry> = {};
    for (const entry of list) {
      if (!entry?.habitId || !entry?.day) continue;
      entries[entryKey(entry.habitId, entry.day)] = { ...entry, dirty: false };
    }

    // Backups written by the website's server carry no rewards: keep the ones
    // already on this phone instead of wiping them.
    const rewards = Array.isArray(row.state?.rewards)
      ? row.state.rewards
      : loadState(source.username).rewards;

    const next: LocalState = {
      habits: habits.map((habit) => ({ ...habit, dirty: false })),
      entries,
      rewards,
      cursor: Number(row.state?.cursor ?? 0) || 0,
    };

    saveState(source.username, next);
    return {
      ok: true,
      habitCount: next.habits.length,
      entryCount: Object.keys(entries).length,
      updatedAt: row.updated_at,
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Could not restore from the cloud.",
    };
  }
}

/** Read the last saved state for an account (used after a restore). */
export function reloadLocalState(username: string): LocalState {
  return loadState(username);
}
