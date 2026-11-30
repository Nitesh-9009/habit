import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import {
  bestDay,
  bestStreak,
  consistency,
  dayScores,
  habitStats,
  mean,
  perfectDays,
  rangeDays,
  ratedDays,
  strongDays,
  weekdayAverages,
  weeklyAverages,
  type Weekday,
} from "../analytics";
import { ReportSheet } from "../components/ReportSheet";
import { TrendChart } from "../components/TrendChart";
import { cloudBackup, cloudRestore, cloudStatus } from "../cloudClient";
import { dayKey, daysBefore } from "../state";
import type { Habit, LocalState } from "../types";

type Props = {
  state: LocalState;
  habits: Habit[];
  now: Date;
  name: string;
  notify: (message: string) => void;
  onPulled: () => void;
  /** The installed app talks to Supabase directly instead of the Node server. */
  native?: boolean;
};

type CloudStatus = {
  configured: boolean;
  ok: boolean;
  hasBackup?: boolean;
  updatedAt?: string | null;
  habitCount?: number;
  entryCount?: number;
  code?: string;
  message?: string;
};

/** How much history the Insights page looks at, in days. */
const HISTORY_DAYS = 21;

function shortDate(date: Date): string {
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function fullDate(value: string): string {
  return new Date(value).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function messageOf(error: unknown): string {
  return error instanceof ApiError || error instanceof Error
    ? error.message
    : "Something went wrong.";
}

export function Analysis({ state, habits, now, name, notify, onPulled, native }: Props) {
  const range = HISTORY_DAYS;
  const [cloud, setCloud] = useState<CloudStatus | null>(null);
  const [cloudBusy, setCloudBusy] = useState<"" | "backup" | "restore">("");
  const [reportOpen, setReportOpen] = useState(false);

  const todayKey = dayKey(now);
  const days = useMemo(() => rangeDays(now, range), [now, range]);
  const previousDays = useMemo(
    () => rangeDays(daysBefore(now, range), range),
    [now, range],
  );

  const scores = useMemo(() => dayScores(state, habits, days), [state, habits, days]);
  const previousScores = useMemo(
    () => dayScores(state, habits, previousDays),
    [state, habits, previousDays],
  );

  const average = mean(scores.map((score) => score.pct));
  const previousAverage = mean(previousScores.map((score) => score.pct));
  const change =
    average !== null && previousAverage !== null ? average - previousAverage : null;

  const rated = ratedDays(scores);
  const strong = strongDays(scores);
  const perfect = perfectDays(scores);
  const consistencyPct = consistency(scores);
  const best = bestDay(scores);
  const weeks = useMemo(() => weeklyAverages(scores), [scores]);

  const weekdays = useMemo(() => weekdayAverages(scores), [scores]);
  const rankedWeekdays = weekdays
    .filter((day): day is Weekday & { pct: number } => day.pct !== null)
    .sort((a, b) => b.pct - a.pct);

  const stats = useMemo(
    () => habitStats(state, habits, days, previousDays, todayKey),
    [state, habits, days, previousDays, todayKey],
  );
  const streak = bestStreak(state, habits, todayKey);

  const insights = useMemo(() => {
    const lines: string[] = [];

    if (!habits.length) {
      return ["Add a habit on the Today tab and your history will appear here."];
    }

    if (average !== null) {
      lines.push(
        change === null
          ? `You average ${average}% over the last ${range} days.`
          : change === 0
            ? `You average ${average}%, exactly level with the ${range} days before.`
            : `You average ${average}%, ${change > 0 ? "up" : "down"} ${Math.abs(change)} points on the ${range} days before.`,
      );
    }

    lines.push(
      `You rated something on ${rated} of ${range} days${perfect ? `, and hit 100% on ${perfect}` : ""}.`,
    );

    if (rankedWeekdays.length >= 2) {
      const best = rankedWeekdays[0];
      const worst = rankedWeekdays[rankedWeekdays.length - 1];
      lines.push(
        best.index === worst.index
          ? `${best.label} averages ${best.pct}%.`
          : `${best.label} is your strongest day at ${best.pct}%; ${worst.label} is the weakest at ${worst.pct}%.`,
      );
    }

    const improved = stats
      .filter((stat) => stat.delta !== null && stat.delta >= 5)
      .sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0))[0];
    if (improved) {
      lines.push(
        `${improved.habit.emoji} ${improved.habit.name} is improving: ${improved.current}% now, ${improved.delta} points up.`,
      );
    }

    const slipping = stats
      .filter((stat) => stat.delta !== null && stat.delta <= -5)
      .sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0))[0];
    if (slipping) {
      lines.push(
        `${slipping.habit.emoji} ${slipping.habit.name} slipped ${Math.abs(slipping.delta ?? 0)} points to ${slipping.current}%. A small restart helps.`,
      );
    }

    const unrated = stats.filter((stat) => stat.rated < Math.ceil(range * 0.2));
    if (unrated.length) {
      lines.push(
        `You rarely rate ${unrated
          .slice(0, 3)
          .map((stat) => stat.habit.name)
          .join(", ")}. Rating it is what turns it into a trend.`,
      );
    }

    if (best) {
      lines.push(
        `Your best day was ${best.date.toLocaleDateString(undefined, { day: "numeric", month: "short" })} at ${best.pct}%.`,
      );
    }

    const mostTracked = [...stats].sort((a, b) => b.rated - a.rated)[0];
    if (mostTracked && mostTracked.rated > 0) {
      lines.push(
        `${mostTracked.habit.emoji} ${mostTracked.habit.name} is your most tracked habit: ${mostTracked.rated} of ${range} days.`,
      );
    }

    return lines.slice(0, 6);
  }, [habits, average, change, range, rated, perfect, rankedWeekdays, stats, best]);

  const loadCloud = useCallback(async () => {
    try {
      setCloud(native ? await cloudStatus() : await api.cloudStatus());
    } catch {
      setCloud(null);
    }
  }, [native]);

  useEffect(() => {
    void loadCloud();
  }, [loadCloud]);

  async function backUp() {
    setCloudBusy("backup");
    try {
      const result = native ? await cloudBackup() : await api.cloudBackup();
      notify(
        result.ok
          ? `Backed up ${result.habits ?? 0} habits and ${result.entries ?? 0} scores to Supabase.`
          : result.message || "Cloud backup failed.",
      );
      await loadCloud();
    } catch (error) {
      notify(messageOf(error));
    } finally {
      setCloudBusy("");
    }
  }

  async function restore() {
    if (
      native &&
      !window.confirm(
        "Replace the habits and scores on this phone with the cloud copy?",
      )
    ) {
      return;
    }
    setCloudBusy("restore");
    try {
      const result = native ? await cloudRestore() : await api.cloudRestore();
      if (result.ok) {
        onPulled();
        notify(
          `Restored ${result.habitCount ?? 0} habits and ${result.entryCount ?? 0} scores from Supabase.`,
        );
      } else {
        notify(result.message || "Nothing to restore.");
      }
      await loadCloud();
    } catch (error) {
      notify(messageOf(error));
    } finally {
      setCloudBusy("");
    }
  }

  const sortedStats = [...stats].sort(
    (a, b) => (b.current ?? -1) - (a.current ?? -1),
  );

  return (
    <div className="analysis">
      <section className="intro">
        <p className="eyebrow">Insights</p>
        <h1>Your pattern, over time.</h1>
        <p className="analysis-range">
          Last {HISTORY_DAYS} days, compared with the {HISTORY_DAYS} days before.
        </p>
      </section>

      <dl className="summary-grid">
        <div className="summary-cell">
          <dt>Average</dt>
          <dd>
            {average ?? "–"}
            <small>{average === null ? "" : "%"}</small>
          </dd>
        </div>
        <div className="summary-cell">
          <dt>Change</dt>
          <dd>
            {change === null ? "–" : `${change > 0 ? "+" : ""}${change}`}
            <small>{change === null ? "" : "pts"}</small>
          </dd>
        </div>
        <div className="summary-cell">
          <dt>Half or more</dt>
          <dd>
            {strong}
            <small>of {range} days</small>
          </dd>
        </div>
        <div className="summary-cell">
          <dt>Best streak</dt>
          <dd>
            {streak?.days ?? 0}
            <small>{streak ? streak.habit.emoji : "days"}</small>
          </dd>
        </div>
        <div className="summary-cell">
          <dt>Consistency</dt>
          <dd>
            {consistencyPct ?? "–"}
            <small>{consistencyPct === null ? "" : "%"}</small>
          </dd>
        </div>
        <div className="summary-cell">
          <dt>Perfect days</dt>
          <dd>
            {perfect}
            <small>of {range}</small>
          </dd>
        </div>
      </dl>

      <section className="panel">
        <div className="panel-head">
          <h2>Daily score</h2>
          <span className="panel-note">Last {range} days</span>
        </div>
        <TrendChart
          points={scores}
          startLabel={shortDate(days[0])}
          endLabel={shortDate(days[days.length - 1])}
          ariaLabel={`Daily completion over the last ${range} days`}
        />
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Week by week</h2>
          <span className="panel-note">
            {weeks.length ? `${weeks.length} weeks rated` : "No data yet"}
          </span>
        </div>
        {weeks.length === 0 ? (
          <p className="panel-note">Rate a few days to build weekly averages.</p>
        ) : (
          <div className="weekly-bars">
            {weeks.map((week) => (
              <div className="weekly-col" key={week.key}>
                <span className="weekly-value">{week.pct ?? "–"}</span>
                <span
                  className="weekly-bar"
                  role="img"
                  aria-label={`Week of ${week.label}: ${week.pct ?? 0}%`}
                >
                  <i style={{ height: `${week.pct ?? 0}%` }} />
                </span>
                <span className="weekly-label">{week.label}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Best days of the week</h2>
          <span className="panel-note">
            {rankedWeekdays.length ? `${rankedWeekdays[0].label} leads` : "No data yet"}
          </span>
        </div>
        <div className="weekday">
          {weekdays.map((day) => {
            const isBest = rankedWeekdays.length > 0 && rankedWeekdays[0].index === day.index;
            return (
              <div key={day.label} className={`weekday-col${isBest ? " is-best" : ""}`}>
                <span className="weekday-value">{day.pct === null ? "–" : day.pct}</span>
                <span className="weekday-bar" role="img" aria-label={`${day.label} ${day.pct ?? 0}%`}>
                  <i style={{ height: `${day.pct ?? 0}%` }} />
                </span>
                <span className="weekday-label">{day.label}</span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Habits and improvements</h2>
          <span className="panel-note">vs previous {range} days</span>
        </div>

        {sortedStats.length === 0 ? (
          <p className="panel-note">No habits to compare yet.</p>
        ) : (
          <div className="hrows">
            {sortedStats.map((stat) => (
              <div className="hrow" key={stat.habit.id}>
                <span className="hrow-name">
                  {stat.habit.emoji} {stat.habit.name}
                </span>
                <span className="hrow-meta">
                  {stat.delta === null ? null : (
                    <span
                      className={`delta${stat.delta > 0 ? " up" : stat.delta < 0 ? " down" : " flat"}`}
                    >
                      {stat.delta > 0 ? "↑" : stat.delta < 0 ? "↓" : "→"}{" "}
                      {Math.abs(stat.delta)}pts
                    </span>
                  )}
                  <span className="hrow-days">
                    {stat.rated} of {range} days
                  </span>
                  <span>{stat.current === null ? "–" : `${stat.current}%`}</span>
                </span>
                <span className="hrow-track" aria-hidden="true">
                  <i style={{ width: `${stat.current ?? 0}%` }} />
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>What stands out</h2>
        </div>
        <ul className="insights">
          {insights.map((line) => (
            <li className="insight" key={line}>
              <span aria-hidden="true">◆</span>
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Share your progress</h2>
          <span className="panel-note">Image export</span>
        </div>
        <p className="panel-note">
          Pick any date range and save the report as a PNG, or share it straight from
          your phone.
        </p>
        <div className="cloud-actions">
          <button type="button" className="text-btn" onClick={() => setReportOpen(true)}>
            Create report
          </button>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Cloud backup</h2>
          <span className="cloud-status">
            <span
              className={`sync-dot ${cloud?.ok ? "synced" : cloud ? "error" : ""}`}
              aria-hidden="true"
            />
            {cloud ? (cloud.ok ? "Supabase connected" : "Needs setup") : "Checking…"}
          </span>
        </div>

        {cloud?.updatedAt ? (
          <p className="panel-note">
            Last backup {fullDate(cloud.updatedAt)} · {cloud.habitCount ?? 0} habits ·{" "}
            {cloud.entryCount ?? 0} scores
          </p>
        ) : null}

        {cloud && !cloud.ok && cloud.message ? (
          <p className="notice">{cloud.message}</p>
        ) : null}

        <div className="cloud-actions">
          <button
            type="button"
            className="text-btn"
            onClick={() => void backUp()}
            disabled={Boolean(cloudBusy) || !cloud?.configured}
          >
            {cloudBusy === "backup" ? "Backing up…" : "Back up now"}
          </button>
          <button
            type="button"
            className="text-btn"
            onClick={() => void restore()}
            disabled={Boolean(cloudBusy)}
          >
            {cloudBusy === "restore" ? "Restoring…" : "Restore from cloud"}
          </button>
        </div>

        <p className="note">
          {native
            ? "Every change is saved on this phone first, then backed up to Supabase. Restoring replaces this phone's copy with the cloud copy."
            : "Every change is saved to the device first, then synced to your server and mirrored to Supabase. Restoring keeps the newest version of each record."}
        </p>
      </section>

      {reportOpen ? (
        <ReportSheet
          state={state}
          habits={habits}
          now={now}
          name={name}
          onClose={() => setReportOpen(false)}
        />
      ) : null}
    </div>
  );
}
