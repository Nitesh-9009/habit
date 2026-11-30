import { compareVersions, entryKey } from "./state";
import type { Entry, Habit, LocalState, SyncResponse } from "./types";

/**
 * Fold a server sync response into local state without losing edits that were
 * made while the request was in flight.
 *
 * Server rows win unless the local copy is dirty and strictly newer; those stay
 * queued for the next push. Only records that were sent and came back unchanged
 * have their dirty flag cleared.
 */
export function mergeSync(
  previous: LocalState,
  response: SyncResponse,
  sentHabits: Map<string, number>,
  sentEntries: Map<string, number>,
): LocalState {
  const habits = previous.habits.map((habit) => ({ ...habit }));
  const habitIndex = new Map(habits.map((habit, index) => [habit.id, index]));

  const applyHabit = (row: Habit) => {
    const index = habitIndex.get(row.id);
    if (index === undefined) {
      habitIndex.set(row.id, habits.length);
      habits.push({ ...row, dirty: false });
      return;
    }
    const local = habits[index];
    // Keep an edit that happened after this request was sent; anything that was
    // part of the request adopts the server's copy (which may have a clamped
    // timestamp) so clocks converge instead of drifting.
    const sentAt = sentHabits.get(row.id);
    const editedDuringFlight = local.dirty && (sentAt === undefined || local.updatedAt > sentAt);
    if (editedDuringFlight && compareVersions(local, row) > 0) return;
    habits[index] = { ...row, dirty: false };
  };

  const entries = { ...previous.entries };
  const applyEntry = (row: Entry) => {
    const key = entryKey(row.habitId, row.day);
    const local = entries[key];
    const sentAt = sentEntries.get(key);
    const editedDuringFlight = local?.dirty && (sentAt === undefined || local.updatedAt > sentAt);
    if (editedDuringFlight && local && compareVersions(local, row) > 0) return;
    entries[key] = { ...row, dirty: false };
  };

  for (const row of response.habits) applyHabit(row);
  for (const row of response.entries) applyEntry(row);

  for (const conflict of response.conflicts) {
    if (conflict.entity === "habit") applyHabit(conflict.server as Habit);
    else applyEntry(conflict.server as Entry);
  }

  for (const habit of habits) {
    if (!habit.dirty) continue;
    if (sentHabits.get(habit.id) === habit.updatedAt) habit.dirty = false;
  }
  for (const entry of Object.values(entries)) {
    if (!entry.dirty) continue;
    if (sentEntries.get(entryKey(entry.habitId, entry.day)) === entry.updatedAt) {
      entry.dirty = false;
    }
  }

  // Rewards stay on the device: the server does not sync them.
  return { habits, entries, rewards: previous.rewards, cursor: response.cursor };
}
