import type { Entry, Habit, Level, LocalState, Reward } from "./types";

const PREFIX = "daily-habits:v1";
const DEVICE_KEY = `${PREFIX}:device`;

const STARTER_HABITS: [string, string][] = [
  ["💧", "Drink 8 glasses of water"],
  ["🚶", "Walk for 30 minutes"],
  ["📖", "Read 20 pages"],
  ["🧘", "Meditate for 10 minutes"],
];

export const LEVELS: Level[] = [
  { v: 0, f: "😶", t: "Skipped" },
  { v: 25, f: "🌱", t: "A little" },
  { v: 50, f: "🌗", t: "Half" },
  { v: 75, f: "💪", t: "Mostly" },
  { v: 100, f: "🌟", t: "Fully" },
];

/** Stable per-install id used as the last-write-wins tiebreaker. */
export function deviceId(): string {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved) return saved;
    const id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return "unknown-device";
  }
}

export function emptyState(): LocalState {
  return { habits: [], entries: {}, rewards: [], cursor: 0 };
}

export function loadState(username: string): LocalState {
  try {
    const raw = localStorage.getItem(`${PREFIX}:state:${username}`);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as LocalState;
    if (!parsed || !Array.isArray(parsed.habits)) return emptyState();
    return {
      habits: parsed.habits,
      entries: parsed.entries && typeof parsed.entries === "object" ? parsed.entries : {},
      rewards: Array.isArray(parsed.rewards) ? parsed.rewards : [],
      cursor: Number(parsed.cursor) || 0,
    };
  } catch {
    return emptyState();
  }
}

/**
 * Give a brand-new on-device account the same starter habits a fresh sign-up
 * gets from the server. Runs once per device; deleting them all stays deleted.
 */
export function seedIfEmpty(
  state: LocalState,
  username: string,
  device: string,
): LocalState {
  if (state.habits.length || Object.keys(state.entries).length) return state;

  const seededKey = `${PREFIX}:seeded:${username}`;
  try {
    if (localStorage.getItem(seededKey)) return state;
  } catch {
    // No storage: seed in memory.
  }

  const stamp = nextTimestamp();
  const habits = STARTER_HABITS.map(([emoji, name], index) =>
    makeHabit(name, emoji, index + 1, device, stamp + index, `seed-${index + 1}`),
  );

  try {
    localStorage.setItem(seededKey, "1");
  } catch {
    // ignore
  }

  return { ...state, habits };
}

export function saveState(username: string, state: LocalState): void {
  try {
    localStorage.setItem(`${PREFIX}:state:${username}`, JSON.stringify(state));
  } catch {
    // Storage full or unavailable: the app keeps working in memory.
  }
}

let lastTimestamp = 0;

/** Monotonic client clock so two quick edits never tie. */
export function nextTimestamp(floor = 0): number {
  lastTimestamp = Math.max(Date.now(), lastTimestamp + 1, floor + 1);
  return lastTimestamp;
}

export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function daysBefore(base: Date, count: number): Date {
  const date = new Date(base);
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() - count);
  return date;
}

export function weekDays(base: Date): Date[] {
  const offset = (base.getDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, i) => daysBefore(base, offset - i));
}

export function entryKey(habitId: string, day: string): string {
  return `${habitId}|${day}`;
}

export function compareVersions(
  a: { updatedAt: number; deviceId?: string | null },
  b: { updatedAt: number; deviceId?: string | null },
): number {
  const at = Number(a.updatedAt) || 0;
  const bt = Number(b.updatedAt) || 0;
  if (at !== bt) return at > bt ? 1 : -1;
  const ad = String(a.deviceId || "");
  const bd = String(b.deviceId || "");
  if (ad !== bd) return ad > bd ? 1 : -1;
  return 0;
}

export function scoreOf(state: LocalState, habitId: string, day: string): number | null {
  const entry = state.entries[entryKey(habitId, day)];
  if (!entry || entry.deletedAt) return null;
  return entry.value;
}

export function levelOf(score: number | null): Level | undefined {
  if (score === null) return undefined;
  return LEVELS.find((level) => level.v === score);
}

export function streakOf(state: LocalState, habitId: string, todayKey: string): number {
  const today = scoreOf(state, habitId, todayKey);
  let index = today !== null && today >= 50 ? 0 : 1;
  let count = 0;
  const base = new Date();

  while (true) {
    const key = index === 0 ? todayKey : dayKey(daysBefore(base, index));
    const score = scoreOf(state, habitId, key);
    if (score === null || score < 50) break;
    count += 1;
    index += 1;
  }
  return count;
}

export function dayRate(state: LocalState, habits: Habit[], date: Date): number {
  if (!habits.length) return 0;
  const key = dayKey(date);
  const sum = habits.reduce((total, habit) => total + (scoreOf(state, habit.id, key) ?? 0), 0);
  return sum / habits.length / 100;
}

export function activeHabits(state: LocalState): Habit[] {
  return state.habits
    .filter((habit) => !habit.deletedAt)
    .sort((a, b) => a.position - b.position || a.createdAt - b.createdAt);
}

export function hasDirty(state: LocalState): boolean {
  return (
    state.habits.some((habit) => habit.dirty) ||
    Object.values(state.entries).some((entry) => entry.dirty)
  );
}

export function dirtySignature(state: LocalState): string {
  const parts: string[] = [];
  for (const habit of state.habits) if (habit.dirty) parts.push(`h:${habit.id}:${habit.updatedAt}`);
  for (const entry of Object.values(state.entries)) {
    if (entry.dirty) parts.push(`e:${entryKey(entry.habitId, entry.day)}:${entry.updatedAt}`);
  }
  return parts.join(",");
}

export function makeHabit(
  name: string,
  emoji: string,
  position: number,
  device: string,
  timestamp: number,
  id?: string,
): Habit {
  return {
    id: id ?? (crypto.randomUUID ? crypto.randomUUID() : `h-${timestamp}`),
    emoji: emoji.trim() || "✨",
    name,
    position,
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: null,
    deviceId: device,
    rev: 0,
    dirty: true,
  };
}

export function makeReward(
  input: { habitId: string; title: string; emoji: string; days: number },
  device: string,
  timestamp: number,
  id: string,
): Reward {
  return {
    id,
    habitId: input.habitId,
    title: input.title.trim(),
    emoji: input.emoji.trim() || "🎁",
    days: Math.min(365, Math.max(1, Math.round(input.days))),
    createdAt: timestamp,
    updatedAt: timestamp,
    claimedAt: null,
    deviceId: device,
  };
}

export function makeEntry(
  habitId: string,
  day: string,
  value: number,
  device: string,
  timestamp: number,
  previous?: Entry,
): Entry {
  return {
    habitId,
    day,
    value,
    updatedAt: timestamp,
    deletedAt: null,
    deviceId: device,
    rev: previous?.rev ?? 0,
    dirty: true,
  };
}

export function greeting(date: Date): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}
