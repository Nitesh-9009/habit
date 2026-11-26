import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const dbPath = join(tmpdir(), `habits-test-${randomUUID()}.db`);
process.env.DB_PATH = dbPath;

const { db } = await import("./db.js");
const { decide, compareVersions } = await import("./lww.js");
const { mergeChanges, seedHabits } = await import("./sync.js");
const { localParts } = await import("./push.js");

const userId = randomUUID();
const day = "2026-11-26";
let habitId = "";

before(() => {
  db.prepare(
    "INSERT INTO users (id, username, pass_hash, pass_salt, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(userId, "tester", "hash", "salt", Date.now());
  seedHabits(userId);
  habitId = db
    .prepare("SELECT id FROM habits WHERE user_id = ? ORDER BY position LIMIT 1")
    .get(userId).id;
});

after(() => {
  db.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(dbPath + suffix, { force: true });
  }
});

describe("version ordering", () => {
  test("newer timestamp wins", () => {
    assert.equal(compareVersions({ updatedAt: 200 }, { updatedAt: 100 }), 1);
    assert.equal(decide({ updatedAt: 200 }, { updatedAt: 100 }), "update");
  });

  test("older timestamp is rejected", () => {
    assert.equal(decide({ updatedAt: 100 }, { updatedAt: 200 }), "keep");
  });

  test("equal clocks break ties by device id", () => {
    assert.equal(
      decide({ updatedAt: 500, deviceId: "bbb" }, { updatedAt: 500, deviceId: "aaa" }),
      "update",
    );
    assert.equal(
      decide({ updatedAt: 500, deviceId: "aaa" }, { updatedAt: 500, deviceId: "bbb" }),
      "keep",
    );
  });

  test("a brand new record is inserted", () => {
    assert.equal(decide({ updatedAt: 1 }, null), "insert");
  });
});

describe("reminder clock", () => {
  const utc = Date.UTC(2026, 10, 26, 18, 45);

  test("timezone offsets map to the subscriber's wall clock", () => {
    assert.deepEqual(
      { time: localParts(utc, 0).time, day: localParts(utc, 0).day },
      { time: "18:45", day: "2026-11-26" },
    );
    // UTC+05:30 -> getTimezoneOffset() returns -330
    assert.deepEqual(
      { time: localParts(utc, -330).time, day: localParts(utc, -330).day },
      { time: "00:15", day: "2026-11-27" },
    );
    // UTC-05:00 -> 300
    assert.equal(localParts(utc, 300).time, "13:45");
  });
});

describe("sync merge", () => {
  test("seeded habits are returned to a fresh client", () => {
    const result = mergeChanges(userId, { cursor: 0, habits: [], entries: [] });
    assert.equal(result.habits.length, 4);
    assert.ok(result.cursor > 0);
  });

  test("a newer rating wins and is returned with a cursor", () => {
    const base = Date.now();
    const first = mergeChanges(userId, {
      cursor: 0,
      habits: [],
      entries: [
        { habitId, day, value: 75, updatedAt: base, deletedAt: null, deviceId: "aaa" },
      ],
    });
    const entry = first.entries.find((row) => row.day === day);
    assert.equal(entry.value, 75);
    assert.equal(first.applied, 1);

    const repeat = mergeChanges(userId, { cursor: first.cursor, habits: [], entries: [] });
    assert.equal(repeat.entries.length, 0, "cursor must not resend known rows");
  });

  test("a stale offline write is rejected and reported as a conflict", () => {
    const current = mergeChanges(userId, { cursor: 0, habits: [], entries: [] });
    const latest = current.entries.find((row) => row.day === day);

    const stale = mergeChanges(userId, {
      cursor: current.cursor,
      habits: [],
      entries: [
        {
          habitId,
          day,
          value: 25,
          updatedAt: latest.updatedAt - 1000,
          deletedAt: null,
          deviceId: "zzz",
        },
      ],
    });

    assert.equal(stale.applied, 0);
    assert.equal(stale.conflictCount, 1);
    assert.equal(stale.conflicts[0].server.value, 75);
    assert.equal(stale.conflicts[0].winner, "server");
  });

  test("equal timestamps converge on one value", () => {
    const stamp = Date.now() + 50;
    mergeChanges(userId, {
      cursor: 0,
      habits: [],
      entries: [{ habitId, day: "2026-11-24", value: 50, updatedAt: stamp, deviceId: "aaa" }],
    });
    const second = mergeChanges(userId, {
      cursor: 0,
      habits: [],
      entries: [{ habitId, day: "2026-11-24", value: 100, updatedAt: stamp, deviceId: "bbb" }],
    });
    const row = second.entries.find((entry) => entry.day === "2026-11-24");
    assert.equal(row.value, 100);

    const third = mergeChanges(userId, {
      cursor: 0,
      habits: [],
      entries: [{ habitId, day: "2026-11-24", value: 0, updatedAt: stamp, deviceId: "aaa" }],
    });
    const settled = third.entries.find((entry) => entry.day === "2026-11-24");
    assert.equal(settled.value, 100);
  });

  test("deleting is a tombstone that an older edit cannot undo", () => {
    const before = mergeChanges(userId, { cursor: 0, habits: [], entries: [] });
    const cleared = before.cursor;

    const removal = mergeChanges(userId, {
      cursor: cleared,
      habits: [],
      entries: [
        {
          habitId,
          day: "2026-11-25",
          value: 50,
          updatedAt: Date.now() + 100,
          deletedAt: Date.now() + 100,
          deviceId: "aaa",
        },
      ],
    });
    assert.equal(removal.applied, 1);

    const staleEdit = mergeChanges(userId, {
      cursor: removal.cursor,
      habits: [],
      entries: [
        {
          habitId,
          day: "2026-11-25",
          value: 100,
          updatedAt: Date.now() - 5000,
          deletedAt: null,
          deviceId: "bbb",
        },
      ],
    });

    assert.equal(staleEdit.conflictCount, 1);
    const row = db
      .prepare("SELECT * FROM entries WHERE habit_id = ? AND user_id = ? AND day = ?")
      .get(habitId, userId, "2026-11-25");
    assert.ok(row.deleted_at, "tombstone must survive the stale edit");
  });

  test("deleted habits stay deleted for an older client", () => {
    const current = mergeChanges(userId, { cursor: 0, habits: [], entries: [] });
    const stamp = Date.now() + 1000;

    const deletion = mergeChanges(userId, {
      cursor: current.cursor,
      habits: [
        {
          id: habitId,
          emoji: "💧",
          name: "Drink 8 glasses of water",
          position: 1,
          createdAt: current.habits[0].createdAt,
          updatedAt: stamp,
          deletedAt: stamp,
          deviceId: "aaa",
        },
      ],
      entries: [],
    });
    assert.equal(deletion.applied, 1);

    const stale = mergeChanges(userId, {
      cursor: deletion.cursor,
      habits: [
        {
          id: habitId,
          emoji: "💧",
          name: "Drink 8 glasses of water",
          position: 1,
          createdAt: current.habits[0].createdAt,
          updatedAt: stamp - 500,
          deletedAt: null,
          deviceId: "bbb",
        },
      ],
      entries: [],
    });

    assert.equal(stale.conflictCount, 1);
    const row = db
      .prepare("SELECT deleted_at FROM habits WHERE id = ? AND user_id = ?")
      .get(habitId, userId);
    assert.ok(row.deleted_at);
  });

  test("invalid records are dropped instead of throwing", () => {
    const result = mergeChanges(userId, {
      cursor: 0,
      habits: [{ id: "x", name: "", updatedAt: Date.now() }],
      entries: [{ habitId: "missing", day: "not-a-day", value: 50, updatedAt: Date.now() }],
    });
    assert.equal(result.applied, 0);
    assert.equal(result.conflictCount, 0);
  });
});
