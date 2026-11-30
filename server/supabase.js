/**
 * Small PostgREST client for the Supabase project.
 *
 * The app uses the publishable (anon) key, so every request is governed by the
 * row level security policies in supabase/schema.sql. Set SUPABASE_URL and
 * SUPABASE_SERVICE_KEY to override the defaults; a service key bypasses RLS and
 * should only ever live in the server environment.
 */

const DEFAULT_URL = "https://sjpdankdsldlroyngake.supabase.co";
const DEFAULT_KEY = "sb_publishable_KGwRGjJc9bJyO8TEsbGNBQ_Ps3yITcH";
const TABLE = "habit_backups";
const TIMEOUT_MS = 10_000;

export const supabaseUrl = (process.env.SUPABASE_URL || DEFAULT_URL).replace(/\/+$/, "");
export const supabaseKey =
  process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_ANON_KEY || DEFAULT_KEY;

/** Public key for Supabase Auth. The service key must never be used here. */
export const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || DEFAULT_KEY;

export function supabaseConfigured() {
  return Boolean(supabaseUrl && supabaseKey);
}

export class SupabaseError extends Error {
  constructor(message, status = 0, code = "") {
    super(message);
    this.name = "SupabaseError";
    this.status = status;
    this.code = code;
  }
}

function parseBody(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function request(path, init = {}) {
  if (!supabaseConfigured()) {
    throw new SupabaseError("Supabase is not configured.", 0, "not_configured");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json",
        ...(init.headers || {}),
      },
    });

    const body = parseBody(await response.text());

    if (!response.ok) {
      throw new SupabaseError(
        body?.message || `Supabase request failed (${response.status}).`,
        response.status,
        body?.code || "",
      );
    }

    return body;
  } catch (error) {
    if (error instanceof SupabaseError) throw error;
    if (error?.name === "AbortError") {
      throw new SupabaseError("Supabase did not answer in time.", 0, "timeout");
    }
    throw new SupabaseError(error?.message || "Could not reach Supabase.", 0, "network");
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchBackup(userId) {
  const rows = await request(
    `${TABLE}?user_id=eq.${encodeURIComponent(userId)}&select=*&limit=1`,
  );
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

// --- auth (email + password) -------------------------------------------------

const AUTH_MESSAGES = {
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

function authMessage(body, status) {
  const code = body?.error_code || body?.code || "";
  if (AUTH_MESSAGES[code]) return AUTH_MESSAGES[code];
  if (status === 429) return AUTH_MESSAGES.over_request_rate_limit;
  if (status >= 500) return "Supabase could not handle that request. Try again in a moment.";
  return body?.msg || body?.message || `Supabase sign-in failed (${status}).`;
}

async function authRequest(path, init = {}) {
  if (!supabaseConfigured()) {
    throw new SupabaseError("Supabase is not configured.", 0, "not_configured");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
        "Content-Type": "application/json",
        ...(init.headers || {}),
      },
    });

    const body = parseBody(await response.text());

    if (!response.ok) {
      throw new SupabaseError(
        authMessage(body, response.status),
        response.status,
        body?.error_code || body?.code || "",
      );
    }

    return body;
  } catch (error) {
    if (error instanceof SupabaseError) throw error;
    if (error?.name === "AbortError") {
      throw new SupabaseError("Supabase did not answer in time.", 0, "timeout");
    }
    throw new SupabaseError("Could not reach Supabase.", 0, "network");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Create an account with Supabase Auth. When the project requires email
 * confirmation there is no session yet, so `session` is null.
 */
export async function signUpWithPassword(email, password) {
  const body = await authRequest("signup", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  return {
    user: body?.user || null,
    session: body?.access_token ? body : null,
  };
}

export async function signInWithPassword(email, password) {
  const body = await authRequest("token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  return {
    user: body?.user || null,
    session: body?.access_token ? body : null,
  };
}

export async function saveBackup(userId, username, state) {
  const row = {
    user_id: userId,
    username,
    habit_count: state.habits.length,
    entry_count: state.entries.length,
    state,
    updated_at: new Date().toISOString(),
  };

  await request(TABLE, {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(row),
  });

  return row;
}
