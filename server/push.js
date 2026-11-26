import { randomUUID } from "node:crypto";
import { generateVAPIDKeys, sendNotification, setVapidDetails } from "web-push";
import { getMeta, setMeta } from "./db.js";

const REMINDER_WINDOW_MINUTES = 180;

/** VAPID keys are generated once and kept in the local database. */
export function configureVapid() {
  let publicKey = process.env.VAPID_PUBLIC_KEY || "";
  let privateKey = process.env.VAPID_PRIVATE_KEY || "";

  if (!publicKey || !privateKey) {
    const saved = getMeta("vapid_keys");
    if (saved) {
      const parsed = JSON.parse(saved);
      publicKey = parsed.publicKey;
      privateKey = parsed.privateKey;
    }
  }

  if (!publicKey || !privateKey) {
    const keys = generateVAPIDKeys();
    publicKey = keys.publicKey;
    privateKey = keys.privateKey;
    setMeta("vapid_keys", JSON.stringify(keys));
  }

  const subject =
    process.env.VAPID_SUBJECT ||
    `mailto:${process.env.CONTACT_EMAIL || "habits@localhost"}`;

  try {
    setVapidDetails(subject, publicKey, privateKey);
  } catch (error) {
    console.warn("[push] VAPID setup failed:", error.message);
    return { publicKey: "", ready: false };
  }

  return { publicKey, ready: true };
}

export function localParts(now, tzOffset) {
  const local = new Date(now - Number(tzOffset || 0) * 60_000);
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const mm = String(local.getUTCMinutes()).padStart(2, "0");
  return { day: local.toISOString().slice(0, 10), time: `${hh}:${mm}`, minutes: local.getUTCHours() * 60 + local.getUTCMinutes() };
}

function minutesFromTime(time) {
  const [h, m] = String(time || "08:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function pendingToday(db, userId, day) {
  const habits = db
    .prepare("SELECT COUNT(*) AS n FROM habits WHERE user_id = ? AND deleted_at IS NULL")
    .get(userId).n;
  const rated = db
    .prepare(
      `SELECT COUNT(*) AS n FROM entries e
        JOIN habits h ON h.id = e.habit_id AND h.user_id = e.user_id
       WHERE e.user_id = ? AND e.day = ? AND e.deleted_at IS NULL AND h.deleted_at IS NULL`,
    )
    .get(userId, day).n;
  return Math.max(0, habits - rated);
}

export function reminderPayload(db, userId, tzOffset, now = Date.now()) {
  const { day } = localParts(now, tzOffset);
  const pending = pendingToday(db, userId, day);
  return {
    title: "Daily habits",
    body:
      pending === 0
        ? "Everything is rated today. Nice work."
        : `${pending} habit${pending === 1 ? "" : "s"} still waiting for you today.`,
    url: "/",
    tag: "daily-habits",
  };
}

async function deliver(db, sub, payload) {
  try {
    await sendNotification(
      {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      },
      JSON.stringify(payload),
      { TTL: 3600 },
    );
    return true;
  } catch (error) {
    const status = error?.statusCode;
    if (status === 404 || status === 410) {
      db.prepare("DELETE FROM push_subs WHERE id = ?").run(sub.id);
      console.log(`[push] removed expired subscription ${sub.id}`);
    } else {
      console.warn(`[push] send failed (${status || error.message})`);
    }
    return status === 404 || status === 410;
  }
}

/** Sends one notification per subscription per local day, just after its reminder time. */
export function startReminderLoop(db, intervalMs = 30_000) {
  const timer = setInterval(async () => {
    const now = Date.now();
    const subs = db
      .prepare("SELECT * FROM push_subs WHERE enabled = 1")
      .all();

    for (const sub of subs) {
      const { day, minutes } = localParts(now, sub.tz_offset);
      const target = minutesFromTime(sub.reminder_time);
      const late = minutes - target;
      if (late < 0 || late > REMINDER_WINDOW_MINUTES) continue;
      if (sub.last_sent_day === day) continue;

      const payload = reminderPayload(db, sub.user_id, sub.tz_offset, now);
      const settled = await deliver(db, sub, payload);
      if (settled) {
        db.prepare("UPDATE push_subs SET last_sent_day = ? WHERE id = ?").run(day, sub.id);
      }
    }
  }, intervalMs);

  timer.unref?.();
  return () => clearInterval(timer);
}

export function upsertSubscription(db, userId, body) {
  const sub = body?.subscription;
  const endpoint = typeof sub?.endpoint === "string" ? sub.endpoint : "";
  const p256dh = typeof sub?.keys?.p256dh === "string" ? sub.keys.p256dh : "";
  const auth = typeof sub?.keys?.auth === "string" ? sub.keys.auth : "";
  if (!endpoint || !p256dh || !auth) return null;

  const time = /^\d{2}:\d{2}$/.test(body?.time) ? body.time : "08:00";
  const tzOffset = Number.isFinite(Number(body?.tzOffset))
    ? Math.max(-840, Math.min(840, Math.trunc(Number(body.tzOffset))))
    : 0;

  const existing = db
    .prepare("SELECT id FROM push_subs WHERE endpoint = ?")
    .get(endpoint);

  if (existing) {
    db.prepare(
      `UPDATE push_subs
          SET user_id = ?, p256dh = ?, auth = ?, reminder_time = ?, tz_offset = ?,
              enabled = 1, last_sent_day = NULL
        WHERE id = ?`,
    ).run(userId, p256dh, auth, time, tzOffset, existing.id);
    return existing.id;
  }

  const id = randomUUID();
  db.prepare(
    `INSERT INTO push_subs
       (id, user_id, endpoint, p256dh, auth, reminder_time, tz_offset, enabled, last_sent_day, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, ?)`,
  ).run(id, userId, endpoint, p256dh, auth, time, tzOffset, Date.now());
  return id;
}

export async function sendTest(db, userId, endpoint) {
  const sub = db
    .prepare("SELECT * FROM push_subs WHERE user_id = ? AND endpoint = ?")
    .get(userId, endpoint);
  if (!sub) return false;
  const payload = {
    title: "Reminders are on",
    body: `You'll get a nudge at ${sub.reminder_time}. Tap to open your habits.`,
    url: "/",
    tag: "daily-habits-test",
  };
  return deliver(db, sub, payload);
}
