import express from "express";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { db } from "./db.js";
import {
  attachUser,
  clearCookie,
  createSession,
  destroySession,
  hashPasscode,
  requireUser,
  sessionCookie,
  verifyPasscode,
} from "./auth.js";
import { mergeChanges, seedHabits } from "./sync.js";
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

function normalizeUsername(value) {
  return String(value || "").normalize("NFKC").trim().toLowerCase();
}

function publicUser(user) {
  return { id: user.id, username: user.username };
}

// --- auth --------------------------------------------------------------------
app.post("/api/auth/register", (req, res) => {
  const username = normalizeUsername(req.body?.username);
  const passcode = String(req.body?.passcode || "");

  if (!username || !passcode) {
    return res.status(400).json({ error: "Enter a username and a passcode." });
  }
  if (passcode.length < 4) {
    return res.status(400).json({ error: "Use a passcode with at least 4 characters." });
  }
  if (!/^[a-z0-9][a-z0-9._-]{1,23}$/.test(username)) {
    return res.status(400).json({
      error: "Use 2–24 characters: letters, numbers, dots, dashes or underscores.",
    });
  }
  if (throttled(`reg:${req.ip}:${username}`)) {
    return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
  }

  const existing = db.prepare("SELECT id FROM users WHERE username = ?").get(username);
  if (existing) {
    return res.status(409).json({ error: "That username is taken. Try signing in instead." });
  }

  const { salt, hash } = hashPasscode(passcode);
  const id = randomUUID();
  db.prepare(
    "INSERT INTO users (id, username, pass_hash, pass_salt, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(id, username, hash, salt, Date.now());
  seedHabits(id);

  const token = createSession(db, id);
  res.setHeader("Set-Cookie", sessionCookie(req, token));
  res.status(201).json({ user: publicUser({ id, username }) });
});

app.post("/api/auth/login", (req, res) => {
  const username = normalizeUsername(req.body?.username);
  const passcode = String(req.body?.passcode || "");

  if (!username || !passcode) {
    return res.status(400).json({ error: "Enter a username and a passcode." });
  }
  if (passcode.length < 4) {
    return res.status(400).json({ error: "Use a passcode with at least 4 characters." });
  }
  if (throttled(`login:${req.ip}:${username}`)) {
    return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
  }

  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
  if (!user || !verifyPasscode(passcode, user.pass_salt, user.pass_hash)) {
    return res.status(401).json({ error: "Username or passcode is incorrect." });
  }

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
