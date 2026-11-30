import { dayKey, daysBefore, scoreOf, streakOf } from "./state";
import type { Habit, LocalState } from "./types";

/** One day of the analysis range. `pct` is null when nothing was rated. */
export type DayScore = { key: string; date: Date; pct: number | null; rated: number };

export function rangeDays(end: Date, count: number): Date[] {
  return Array.from({ length: count }, (_, index) => daysBefore(end, count - 1 - index));
}

/**
 * Daily completion across every active habit. Unrated habits count as 0 so the
 * line matches the percentage ring on the Today screen.
 */
export function dayScores(state: LocalState, habits: Habit[], days: Date[]): DayScore[] {
  return days.map((date) => {
    const key = dayKey(date);
    let sum = 0;
    let rated = 0;

    for (const habit of habits) {
      const score = scoreOf(state, habit.id, key);
      if (score === null) continue;
      rated += 1;
      sum += score;
    }

    return {
      key,
      date,
      pct: habits.length && rated ? Math.round(sum / habits.length) : null,
      rated,
    };
  });
}

export function mean(values: (number | null)[]): number | null {
  const numbers = values.filter((value): value is number => value !== null);
  if (!numbers.length) return null;
  return Math.round(numbers.reduce((total, value) => total + value, 0) / numbers.length);
}

export function ratedDays(scores: DayScore[]): number {
  return scores.filter((score) => score.pct !== null).length;
}

export function strongDays(scores: DayScore[], threshold = 50): number {
  return scores.filter((score) => score.pct !== null && score.pct >= threshold).length;
}

export function perfectDays(scores: DayScore[]): number {
  return scores.filter((score) => score.pct !== null && score.pct >= 100).length;
}

/** Share of days in the range with at least one rating. */
export function consistency(scores: DayScore[]): number | null {
  if (!scores.length) return null;
  return Math.round((ratedDays(scores) / scores.length) * 100);
}

/** The strongest single day in the range. */
export function bestDay(scores: DayScore[]): DayScore | null {
  let best: DayScore | null = null;
  for (const score of scores) {
    if (score.pct === null) continue;
    if (!best || score.pct > (best.pct ?? 0)) best = score;
  }
  return best;
}

export type WeeklyBucket = {
  key: string;
  label: string;
  pct: number | null;
  days: number;
};

/** Average per Monday-to-Sunday week, oldest first. */
export function weeklyAverages(scores: DayScore[]): WeeklyBucket[] {
  const buckets = new Map<string, { start: Date; values: number[] }>();

  for (const score of scores) {
    if (score.pct === null) continue;
    const start = new Date(score.date);
    start.setHours(12, 0, 0, 0);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const key = dayKey(start);
    const bucket = buckets.get(key) ?? { start, values: [] };
    bucket.values.push(score.pct);
    buckets.set(key, bucket);
  }

  return [...buckets.entries()]
    .sort((a, b) => a[1].start.getTime() - b[1].start.getTime())
    .map(([key, bucket]) => ({
      key,
      label: bucket.start.toLocaleDateString(undefined, { day: "numeric", month: "short" }),
      days: bucket.values.length,
      pct: Math.round(
        bucket.values.reduce((total, value) => total + value, 0) / bucket.values.length,
      ),
    }));
}

export type Weekday = { label: string; index: number; pct: number | null; days: number };

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function weekdayAverages(scores: DayScore[]): Weekday[] {
  const buckets: number[][] = Array.from({ length: 7 }, () => []);

  for (const score of scores) {
    if (score.pct === null) continue;
    buckets[(score.date.getDay() + 6) % 7].push(score.pct);
  }

  return WEEKDAYS.map((label, index) => {
    const bucket = buckets[index];
    return {
      label,
      index,
      days: bucket.length,
      pct: bucket.length
        ? Math.round(bucket.reduce((total, value) => total + value, 0) / bucket.length)
        : null,
    };
  });
}

export type HabitStat = {
  habit: Habit;
  current: number | null;
  previous: number | null;
  delta: number | null;
  rated: number;
  streak: number;
};

function habitAverage(state: LocalState, habitId: string, days: Date[]) {
  let sum = 0;
  let rated = 0;

  for (const date of days) {
    const score = scoreOf(state, habitId, dayKey(date));
    if (score === null) continue;
    rated += 1;
    sum += score;
  }

  return { pct: rated ? Math.round(sum / rated) : null, rated };
}

export function habitStats(
  state: LocalState,
  habits: Habit[],
  currentDays: Date[],
  previousDays: Date[],
  todayKey: string,
): HabitStat[] {
  return habits.map((habit) => {
    const current = habitAverage(state, habit.id, currentDays);
    const previous = habitAverage(state, habit.id, previousDays);
    return {
      habit,
      current: current.pct,
      previous: previous.pct,
      delta:
        current.pct !== null && previous.pct !== null
          ? current.pct - previous.pct
          : null,
      rated: current.rated,
      streak: streakOf(state, habit.id, todayKey),
    };
  });
}

export function bestStreak(
  state: LocalState,
  habits: Habit[],
  todayKey: string,
): { habit: Habit; days: number } | null {
  let best: { habit: Habit; days: number } | null = null;

  for (const habit of habits) {
    const days = streakOf(state, habit.id, todayKey);
    if (days > 0 && (!best || days > best.days)) best = { habit, days };
  }

  return best;
}
