# Daily Habits

A minimal daily habit tracker that runs as an installable app on phones and as a
website on desktop. It keeps working offline, syncs through a small Node server
with a SQLite database, resolves conflicting edits deterministically, and can
send a daily web push reminder.

## Run it

```bash
npm install
npm run dev
```

- App: http://localhost:5173
- API: http://localhost:8788

Create an account and the four starter habits from the original design are added
automatically. The first sign-in creates the local cache; every change is saved
on the device immediately and pushed to the server in the background.

Production build:

```bash
npm run build
npm start        # http://localhost:8788, serves dist/ and the API
```

Data lives in `data/habits.db` (SQLite, WAL mode). Delete that file to start
over. Set `DB_PATH` to put it elsewhere.

## Using it on a phone

The app is a PWA, so there is no separate mobile build. Serve it over **HTTPS**
and open it in the phone's browser, then use "Add to Home Screen" (iOS Safari:
Share → Add to Home Screen). HTTPS is required for the service worker, offline
mode, installation and push notifications — plain HTTP on a LAN address will not
work for those. For a quick phone test, put `npm start` behind a TLS tunnel or
reverse proxy (`npm run build` first).

On desktop, Chrome/Edge show an **Install app** button in the footer when the
browser offers it.

## Features

Everything from the sample tracker:

- username + passcode accounts, 30-day httpOnly session cookie
- daily percentage ring, longest current streak, weekly average
- Monday-first week strip with per-day completion bars
- five-level rating sheet (Skipped, A little, Half, Mostly, Fully; 0–100)
- streaks count consecutive days rated Half or higher, today optional
- last-7-days dots per habit, delete habit, add habit with emoji
- weekly summary with per-habit cells, average and "days Half or higher"
- light/dark toggle, persisted per device, system default

Added for this version:

- **Database** — users, habits, ratings, sessions and push subscriptions in
  SQLite via the built-in `node:sqlite` driver (no native packages).
- **Offline-first sync** — local cache plus a revision cursor; failed requests
  are retried, pending edits survive reloads and are flushed on reconnect.
- **Conflict resolution** — last-write-wins per record with a device-id
  tiebreaker and tombstones for deletes (details below).
- **Push notifications** — VAPID web push, one reminder per local day at a time
  you choose, plus a test button. Works in Chrome/Edge/Firefox/Android and in
  installed PWAs on iOS 16.4+.
- **Installable PWA** — manifest, generated icons, service worker app-shell
  caching, safe-area layout, standalone display.

## How conflicts are resolved

Each habit and rating is an independent record carrying:

- `updatedAt`: the writing device's clock (clamped to five minutes ahead of the
  server, so a bad clock cannot pin a record forever)
- `deviceId`: a stable random id for the browser profile
- `deletedAt`: a tombstone instead of a hard delete

On sync the server keeps the version with the greater `(updatedAt, deviceId)`
tuple. If the incoming version loses, the server returns its own copy plus a
conflict note, and the client adopts it; if it wins, the new revision is
returned to every other device on their next pull. A deleted record is just a
newer version, so an offline edit made before the delete cannot resurrect it.
Clients merge the same way, and keep any local edit that happened while the
request was in flight for the next push.

Because the tiebreaker is deterministic, every replica converges on one value
without a central clock. The trade-off is that a device with a badly wrong clock
can win ties; the server clamps future timestamps to limit the damage. For
calendars and counters this is the usual, simple choice; if you need field-level
merges later, the record boundary is already in place.

## Push notifications

The server generates a VAPID key pair on first boot and stores it in the
database, so reminders keep working across restarts. To use your own keys:

```bash
VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:you@example.com npm start
```

Push requires HTTPS in production (`localhost` is treated as secure). A
background loop checks every 30 seconds whether a subscription's local time has
reached its reminder time (within a three-hour catch-up window) and sends at most
one notification per local day. Expired subscriptions are removed
automatically. Reminders only arrive while the server is running.

On iPhone, notifications require iOS 16.4+ and the app must be added to the Home
Screen first; the reminder sheet says so when it detects Safari on iOS.

## Project layout

```
server/
  index.js      Express app, auth, sync and push routes, static hosting
  db.js         schema and revision counter
  auth.js       scrypt passcodes, hashed session tokens, cookies
  sync.js       validation, transactional merge, starter habits
  lww.js        last-write-wins ordering (shared logic, unit tested)
  push.js       VAPID setup, subscriptions, reminder loop
src/
  App.tsx       session restore, theme, toast
  screens/      Auth, Dashboard
  components/   rating, weekly summary, reminders, sheet, icons
  state.ts      persistence, dates, streaks, percentages
  sync.ts       client merge of server responses
public/         manifest, service worker, generated icons
scripts/        dev runner, icon generator
```

## Checks

```bash
npm test     # conflict resolution and tombstone behaviour
npm run build
```
