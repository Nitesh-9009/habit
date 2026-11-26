import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const SESSION_COOKIE = "hd_session";
const SESSION_TTL = 1000 * 60 * 60 * 24 * 30;

export function hashPasscode(passcode, salt = randomBytes(16).toString("hex")) {
  return {
    salt,
    hash: scryptSync(passcode, salt, 64).toString("hex"),
  };
}

export function verifyPasscode(passcode, salt, expectedHex) {
  const actual = scryptSync(passcode, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function digest(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function createSession(db, userId) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
  ).run(digest(token), userId, now, now + SESSION_TTL);
  // Opportunistic cleanup keeps the table small.
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  return token;
}

export function destroySession(db, token) {
  if (!token) return;
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(digest(token));
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export function readSessionToken(req) {
  return parseCookies(req.headers.cookie)[SESSION_COOKIE] || null;
}

export function sessionCookie(req, token, maxAgeSeconds = SESSION_TTL / 1000) {
  const secure =
    req.secure || req.headers["x-forwarded-proto"] === "https";
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
    secure ? "Secure" : null,
  ]
    .filter(Boolean)
    .join("; ");
}

export function clearCookie(req) {
  return sessionCookie(req, "", 0);
}

/** Attach req.user when a valid session cookie is present. */
export function attachUser(db) {
  return (req, _res, next) => {
    const token = readSessionToken(req);
    if (!token) return next();
    const row = db
      .prepare(
        `SELECT u.id, u.username, s.expires_at
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ?`,
      )
      .get(digest(token));
    if (row && row.expires_at > Date.now()) {
      req.user = { id: row.id, username: row.username };
      req.sessionToken = token;
    }
    next();
  };
}

export function requireUser(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Not signed in." });
  }
  next();
}
