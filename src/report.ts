import { dayKey, scoreOf } from "./state";
import type { Habit, LocalState } from "./types";

/** One habit's numbers inside a report range. */
export type ReportHabit = {
  habit: Habit;
  /** Sum of the daily scores divided by every day in the range (unrated = 0). */
  pct: number;
  strongDays: number;
  ratedDays: number;
  delta: number | null;
};

export type HabitReport = {
  name: string;
  from: Date;
  to: Date;
  /** Number of days in the range, inclusive. */
  days: number;
  average: number;
  previousAverage: number | null;
  change: number | null;
  habits: ReportHabit[];
};

const MAX_DAYS = 366;

/** Monday-based weeks for the weekly averages panel. */
export type Bucket = { key: string; label: string; pct: number | null; days: number };

function atNoon(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(12, 0, 0, 0);
  return copy;
}

export function addDays(date: Date, amount: number): Date {
  const copy = atNoon(date);
  copy.setDate(copy.getDate() + amount);
  return copy;
}

/** Every calendar day from `from` to `to`, inclusive, clamped to `todayKey`. */
export function rangeDates(from: Date, to: Date, todayKey: string): Date[] {
  let start = atNoon(from);
  let end = atNoon(to);
  const today = parseDayKey(todayKey);

  if (start > today) start = today;
  if (end > today) end = today;
  if (start > end) return [];

  const dates: Date[] = [];
  for (let cursor = start; cursor <= end && dates.length < MAX_DAYS; cursor = addDays(cursor, 1)) {
    dates.push(cursor);
  }
  return dates;
}

export function parseDayKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, (month || 1) - 1, day || 1, 12, 0, 0, 0);
}

export function dayInputValue(date: Date): string {
  return dayKey(date);
}

export function parseDayInput(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = parseDayKey(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function habitRange(state: LocalState, habitId: string, dates: Date[]) {
  let sum = 0;
  let rated = 0;
  let strong = 0;

  for (const date of dates) {
    const score = scoreOf(state, habitId, dayKey(date));
    if (score === null) continue;
    rated += 1;
    sum += score;
    if (score >= 50) strong += 1;
  }

  return {
    pct: dates.length ? Math.round(sum / dates.length) : 0,
    rated,
    strong,
  };
}

function averageOf(values: number[]): number | null {
  if (!values.length) return null;
  return Math.round(values.reduce((total, value) => total + value, 0) / values.length);
}

/**
 * Build a shareable report for any date range. Scores are averaged over every
 * day in the range, so a missed day counts as 0 — the same maths as the report
 * card the app shows.
 */
export function buildReport(
  state: LocalState,
  habits: Habit[],
  from: Date,
  to: Date,
  name: string,
  todayKey: string,
): HabitReport | null {
  const dates = rangeDates(from, to, todayKey);
  if (!dates.length) return null;

  const length = dates.length;
  const previousEnd = addDays(dates[0], -1);
  const previousStart = addDays(previousEnd, -(length - 1));
  const previousDates = rangeDates(previousStart, previousEnd, todayKey);

  const habitsReport: ReportHabit[] = habits.map((habit) => {
    const current = habitRange(state, habit.id, dates);
    const previous = habitRange(state, habit.id, previousDates);
    return {
      habit,
      pct: current.pct,
      ratedDays: current.rated,
      strongDays: current.strong,
      delta: current.pct - previous.pct,
    };
  });

  const average = averageOf(habitsReport.map((item) => item.pct)) ?? 0;
  const previousAverage = previousDates.length
    ? averageOf(habitsReport.map((item) => item.pct - (item.delta ?? 0)))
    : null;

  return {
    name,
    from: dates[0],
    to: dates[dates.length - 1],
    days: length,
    average,
    previousAverage,
    change: previousAverage === null ? null : average - previousAverage,
    habits: habitsReport,
  };
}

export function reportFileName(report: HabitReport): string {
  return `daily-habits-${dayKey(report.from)}-to-${dayKey(report.to)}.png`;
}

// --- image rendering ---------------------------------------------------------

const SANS = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
const EMOJI = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';

const INK = "#1b2545";
const MUTED = "#6b7280";
const FAINT = "#8a93a8";
const ACCENT = "#f2a63b";
const TRACK = "#e4e9f5";
const CARD = "#ffffff";
const BACKDROP = "#eef1fa";

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut.trimEnd()}…`;
}

function longDate(date: Date): string {
  const month = date.toLocaleDateString(undefined, { month: "short" });
  return `${date.getDate()} ${month} ${date.getFullYear()}`;
}

/** Draw the report card and return it as a PNG. */
export async function renderReport(report: HabitReport): Promise<Blob> {
  const width = 880;
  const scale = 2;
  const pad = 24;
  const cardWidth = width - pad * 2;
  const left = pad + 36;
  const right = width - pad - 36;
  const innerWidth = right - left;

  const hasHabits = report.habits.length > 0;
  const rowHeight = 92;
  const bodyTop = 330;
  const bodyHeight = hasHabits ? report.habits.length * rowHeight : 60;
  const height = bodyTop + bodyHeight + 84;

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the report image.");
  ctx.scale(scale, scale);
  ctx.textBaseline = "alphabetic";

  ctx.fillStyle = BACKDROP;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = CARD;
  roundRect(ctx, pad, pad, cardWidth, height - pad * 2, 24);
  ctx.fill();

  ctx.fillStyle = INK;
  ctx.font = `700 34px ${SANS}`;
  ctx.fillText("Daily Habits report", left, 96);

  ctx.fillStyle = MUTED;
  ctx.font = `500 17px ${SANS}`;
  ctx.fillText(fit(ctx, report.name, innerWidth * 0.8), left, 124);

  ctx.fillStyle = INK;
  ctx.font = `600 19px ${SANS}`;
  ctx.fillText(`From ${longDate(report.from)} to ${longDate(report.to)}`, left, 166);

  const avgText = hasHabits ? String(report.average) : "–";
  ctx.font = `800 84px ${SANS}`;
  ctx.fillStyle = ACCENT;
  ctx.fillText(avgText, left, 262);
  const avgWidth = ctx.measureText(avgText).width;

  if (hasHabits) {
    ctx.font = `700 42px ${SANS}`;
    ctx.fillText("%", left + avgWidth + 2, 262);
    const pctWidth = ctx.measureText("%").width;
    ctx.fillStyle = MUTED;
    ctx.font = `500 16px ${SANS}`;
    ctx.fillText("average across all habits", left + avgWidth + pctWidth + 18, 262);
  }

  if (report.change !== null) {
    ctx.fillStyle = MUTED;
    ctx.font = `500 14px ${SANS}`;
    const direction = report.change > 0 ? "up" : report.change < 0 ? "down" : "level";
    const amount = Math.abs(report.change);
    const detail =
      report.change === 0
        ? `Level with the previous ${report.days === 1 ? "day" : `${report.days} days`}`
        : `${direction} ${amount} ${amount === 1 ? "point" : "points"} vs the previous ${report.days === 1 ? "day" : `${report.days} days`}`;
    ctx.fillText(detail, left, 292);
  }

  if (!hasHabits) {
    ctx.fillStyle = MUTED;
    ctx.font = `500 16px ${SANS}`;
    ctx.fillText("No habits were tracked in this range.", left, bodyTop + 6);
  }

  let y = bodyTop;
  for (const item of report.habits) {
    const pctText = `${item.pct}%`;
    ctx.font = `600 19px ${SANS}`;
    const pctWidth = ctx.measureText(pctText).width;

    ctx.font = `16px ${EMOJI}`;
    ctx.fillStyle = INK;
    ctx.fillText(item.habit.emoji, left, y + 18);

    ctx.font = `600 19px ${SANS}`;
    ctx.fillStyle = INK;
    ctx.fillText(
      fit(ctx, item.habit.name, innerWidth - pctWidth - 56),
      left + 30,
      y + 18,
    );
    ctx.fillText(pctText, right - pctWidth, y + 18);

    ctx.fillStyle = TRACK;
    roundRect(ctx, left, y + 30, innerWidth, 10, 5);
    ctx.fill();

    if (item.pct > 0) {
      ctx.fillStyle = ACCENT;
      const fillWidth = Math.max(6, (innerWidth * Math.min(item.pct, 100)) / 100);
      roundRect(ctx, left, y + 30, fillWidth, 10, 5);
      ctx.fill();
    }

    ctx.fillStyle = MUTED;
    ctx.font = `500 14px ${SANS}`;
    ctx.fillText(
      `${item.strongDays} of ${report.days} ${report.days === 1 ? "day" : "days"} rated Half or higher`,
      left,
      y + 66,
    );

    y += rowHeight;
  }

  ctx.fillStyle = FAINT;
  ctx.font = `500 14px ${SANS}`;
  const footer = "Made with Daily Habits";
  ctx.fillText(footer, (width - ctx.measureText(footer).width) / 2, height - 52);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not create the image."));
    }, "image/png");
  });
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
