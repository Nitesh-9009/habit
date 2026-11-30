import "./env.js";
import express from "express";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { db } from "./db.js";
import {
  attachUser,
  clearCookie,
  createSession,
  destroySession,
  requireUser,
  sessionCookie,
  verifyPasscode,
} from "./auth.js";
import { signInWithPassword, signUpWithPassword } from "./supabase.js";
import { mergeChanges, seedHabits } from "./sync.js";
import { backupUser, cloudStatus, restoreUser } from "./cloud.js";
import {
  configureVapid,
  sendTest,
  startReminderLoop,
  upsertSubscription,
} from "./push.js";

const PORT = Number(process.env.PORT) || 8788;
// `npm run dev` sets NODE_ENV=development; everything else serves the build.
const IS_PROD = process.env.NODE_ENV !== "development";

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use(attachUser(db));

// --- simple in-memory throttle for credential checks -------------------------
const attempts = new Map();
const WINDOW = 15 * 60_000;
function throttled(key) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.reset < now) {
    attempts.set(key, { count: 1, reset: now + WINDOW });
    return false;
  }
  entry.count += 1;
  return entry.count > 20;
}
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of attempts) if (entry.reset < now) attempts.delete(key);
}, 60_000).unref();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normalizeEmail(value) {
  return String(value || "").normalize("NFKC").trim().toLowerCase();
}

function normalizeUsername(value) {
  return String(value || "").normalize("NFKC").trim().toLowerCase();
}

function publicUser(user) {
  const name = user.username.includes("@")
    ? user.username.split("@")[0]
    : user.username;
  return { id: user.id, username: user.username, name };
}

/**
 * The local SQLite row that owns this account's habits. Accounts created by
 * Supabase Auth get a row keyed by their Supabase user id; a pre-existing
 * username account with the same name keeps its history instead of a copy.
 */
function ensureLocalUser(id, username) {
  const byId = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
  if (byId) return byId;

  const byName = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
  if (byName) return byName;

  db.prepare(
    "INSERT INTO users (id, username, pass_hash, pass_salt, created_at) VALUES (?, ?, '', '', ?)",
  ).run(id, username, Date.now());
  seedHabits(id);
  return { id, username };
}

function authFailure(res, error, fallbackStatus) {
  const status =
    error?.status === 429 ? 429 : error?.status >= 500 || !error?.status ? 502 : fallbackStatus;
  return res.status(status).json({ error: error?.message || "Sign-in failed." });
}

// --- auth --------------------------------------------------------------------
// Accounts live in Supabase Auth (email + password). SQLite keeps the per-user
// habit data, and the session cookie works exactly as before.
app.post("/api/auth/register", async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = String(req.body?.password || "");

  if (!EMAIL_RE.test(email)) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: "Use a password with at least 6 characters." });
  }
  if (throttled(`reg:${req.ip}:${email}`)) {
    return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
  }

  let result;
  try {
    result = await signUpWithPassword(email, password);
  } catch (error) {
    console.warn(`[auth] signup failed for ${email}:`, error?.message);
    return authFailure(res, error, 400);
  }

  if (!result.session?.user) {
    // The project has "Confirm email" turned on, so Supabase sent a link
    // instead of a session. The client shows this message.
    return res.status(202).json({
      pending: true,
      message: `Almost there. Supabase emailed a confirmation link to ${email}. Open it, then sign in.`,
    });
  }

  const user = ensureLocalUser(result.session.user.id, email);
  const token = createSession(db, user.id);
  res.setHeader("Set-Cookie", sessionCookie(req, token));
  res.status(201).json({ user: publicUser(user) });
});

app.post("/api/auth/login", async (req, res) => {
  const identifier = String(req.body?.email || "").normalize("NFKC").trim();
  const password = String(req.body?.password || "");

  if (!identifier || !password) {
    return res.status(400).json({ error: "Enter your email and password." });
  }

  // Legacy accounts created before Supabase sign-in used a username + passcode.
  if (!identifier.includes("@")) {
    const username = normalizeUsername(identifier);
    const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
    if (!user?.pass_hash || !verifyPasscode(password, user.pass_salt, user.pass_hash)) {
      return res.status(401).json({ error: "Username or passcode is incorrect." });
    }
    const token = createSession(db, user.id);
    res.setHeader("Set-Cookie", sessionCookie(req, token));
    return res.json({ user: publicUser(user) });
  }

  const email = normalizeEmail(identifier);
  if (throttled(`login:${req.ip}:${email}`)) {
    return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
  }

  let result;
  try {
    result = await signInWithPassword(email, password);
  } catch (error) {
    console.warn(`[auth] login failed for ${email}:`, error?.message);
    return authFailure(res, error, 401);
  }

  const supabaseUser = result.session?.user;
  if (!supabaseUser) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }

  const user = ensureLocalUser(supabaseUser.id, email);
  const token = createSession(db, user.id);
  res.setHeader("Set-Cookie", sessionCookie(req, token));
  res.json({ user: publicUser(user) });
});

app.post("/api/auth/logout", (req, res) => {
  destroySession(db, req.sessionToken);
  res.setHeader("Set-Cookie", clearCookie(req));
  res.json({ ok: true });
});

app.get("/api/auth/me", (req, res) => {
  if (!req.user) return res.status(401).json({ error: "Not signed in." });
  res.setHeader("Cache-Control", "no-store");
  res.json({ user: publicUser(req.user) });
});

// --- sync --------------------------------------------------------------------
app.post("/api/sync", requireUser, (req, res) => {
  try {
    const result = mergeChanges(req.user.id, req.body || {});
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
    // Mirror the new state into Supabase. Throttled, and it never blocks or
    // fails the sync response.
    void backupUser(req.user.id);
  } catch (error) {
    console.error("[sync] failed:", error);
    res.status(500).json({ error: "Sync failed." });
  }
});

// --- push --------------------------------------------------------------------
const vapid = configureVapid();
if (vapid.ready) startReminderLoop(db);
else console.warn("[push] notifications disabled: VAPID keys unavailable");

app.get("/api/push/config", requireUser, (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ publicKey: vapid.publicKey, ready: vapid.ready });
});

app.post("/api/push/subscribe", requireUser, (req, res) => {
  const id = upsertSubscription(db, req.user.id, req.body);
  if (!id) return res.status(400).json({ error: "Invalid push subscription." });
  if (!vapid.ready) {
    return res.status(503).json({ error: "Notifications are not configured on this server." });
  }
  res.json({ ok: true, id });
});

app.post("/api/push/unsubscribe", requireUser, (req, res) => {
  const endpoint = String(req.body?.endpoint || "");
  if (endpoint) {
    db.prepare("DELETE FROM push_subs WHERE user_id = ? AND endpoint = ?").run(
      req.user.id,
      endpoint,
    );
  }
  res.json({ ok: true });
});

app.post("/api/push/state", requireUser, (req, res) => {
  const endpoint = String(req.body?.endpoint || "");
  const sub = db
    .prepare("SELECT enabled, reminder_time FROM push_subs WHERE user_id = ? AND endpoint = ?")
    .get(req.user.id, endpoint);
  res.json(
    sub
      ? { enabled: Boolean(sub.enabled), time: sub.reminder_time }
      : { enabled: false, time: null },
  );
});

app.post("/api/push/test", requireUser, async (req, res) => {
  const endpoint = String(req.body?.endpoint || "");
  const sub = db
    .prepare("SELECT id FROM push_subs WHERE user_id = ? AND endpoint = ?")
    .get(req.user.id, endpoint);
  if (!sub) return res.status(404).json({ error: "This device is not subscribed." });
  const ok = await sendTest(db, req.user.id, endpoint);
  if (!ok) return res.status(502).json({ error: "The push service rejected the message." });
  res.json({ ok: true });
});

// --- cloud backup (Supabase) -------------------------------------------------
app.get("/api/cloud/status", requireUser, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(await cloudStatus(req.user.id));
});

app.post("/api/cloud/backup", requireUser, async (req, res) => {
  const result = await backupUser(req.user.id, { force: true });
  res.status(result.ok ? 200 : 502).json(result);
});

app.post("/api/cloud/restore", requireUser, async (req, res) => {
  const result = await restoreUser(req.user.id);
  res.status(result.ok ? 200 : 502).json(result);
});

app.get("/api/health", (_req, res) => res.json({ ok: true }));

// --- static app --------------------------------------------------------------
const dist = resolve("dist");
if (IS_PROD) {
  if (!existsSync(join(dist, "index.html"))) {
    console.warn("[server] dist/index.html missing — run `npm run build` first.");
  }
  app.use(
    express.static(dist, {
      index: false,
      setHeaders(res, path) {
        if (path.endsWith("sw.js") || path.endsWith(".webmanifest")) {
          res.setHeader("Cache-Control", "no-cache");
        } else {
          res.setHeader("Cache-Control", "public, max-age=3600");
        }
      },
    }),
  );
  // Client-side routes fall back to the app shell; unknown API paths stay 404.
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(join(dist, "index.html"));
  });
}

app.use((req, res) => {
  res.status(404).json({ error: "Not found." });
});

app.use((error, _req, res, _next) => {
  console.error("[server] unhandled:", error);
  res.status(500).json({ error: "Something went wrong." });
});

app.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT}`);
  if (IS_PROD) console.log("[server] serving built app from dist/");
});
