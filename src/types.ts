export type User = { id: string; username: string; name?: string };

export type Habit = {
  id: string;
  emoji: string;
  name: string;
  position: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  deviceId: string;
  rev: number;
  dirty?: boolean;
};

export type Entry = {
  habitId: string;
  day: string;
  value: number;
  updatedAt: number;
  deletedAt: number | null;
  deviceId: string;
  rev: number;
  dirty?: boolean;
};

export type Reward = {
  id: string;
  /** The habit whose streak unlocks the reward. */
  habitId: string;
  title: string;
  emoji: string;
  /** Consecutive days rated Half or higher to unlock it. */
  days: number;
  createdAt: number;
  updatedAt: number;
  claimedAt: number | null;
  deviceId: string;
};

export type LocalState = {
  habits: Habit[];
  entries: Record<string, Entry>;
  rewards: Reward[];
  cursor: number;
};

export type Conflict = {
  entity: "habit" | "entry";
  id: string;
  day: string | null;
  winner: "server";
  server: Habit | Entry;
};

export type SyncResponse = {
  cursor: number;
  serverTime: number;
  habits: Habit[];
  entries: Entry[];
  conflicts: Conflict[];
  conflictCount: number;
  applied: number;
  rejected: number;
};

export type SyncStatus = "idle" | "syncing" | "synced" | "offline" | "error";

export type Theme = "light" | "dark";

export type Level = { v: number; f: string; t: string };
