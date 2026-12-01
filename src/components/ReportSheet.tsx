import { useMemo, useState } from "react";
import {
  buildReport,
  dayInputValue,
  downloadBlob,
  parseDayInput,
  renderReport,
  reportFileName,
} from "../report";
import { saveReportOnDevice } from "../nativeSave";
import { dayKey, daysBefore } from "../state";
import type { Habit, LocalState } from "../types";
import { Sheet } from "./Sheet";

type Props = {
  state: LocalState;
  habits: Habit[];
  now: Date;
  name: string;
  onClose: () => void;
};

/** Default report window: the last 21 days of history. */
const REPORT_DAYS = 21;

/** One-tap windows offered above the custom date fields. */
const PRESETS = [
  { days: 1, label: "Today" },
  { days: 7, label: "Last 7 days" },
  { days: 21, label: "Last 21 days" },
] as const;

type ShareCapable = {
  canShare?: (data: { files: File[] }) => boolean;
  share?: (data: { files: File[]; title: string }) => Promise<void>;
};

function formatRange(from: Date, to: Date): string {
  const format = (date: Date) =>
    `${date.getDate()} ${date.toLocaleDateString(undefined, { month: "short" })} ${date.getFullYear()}`;
  return `From ${format(from)} to ${format(to)}`;
}

export function ReportSheet({ state, habits, now, name, onClose }: Props) {
  const todayKey = dayKey(now);
  const [from, setFrom] = useState(() => dayInputValue(daysBefore(now, REPORT_DAYS - 1)));
  const [to, setTo] = useState(todayKey);
  const [presetDays, setPresetDays] = useState<number | null>(REPORT_DAYS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const report = useMemo(() => {
    const start = parseDayInput(from);
    const end = parseDayInput(to);
    if (!start || !end || start > end) return null;
    return buildReport(state, habits, start, end, name, todayKey);
  }, [state, habits, from, to, name, todayKey]);

  function preset(days: number) {
    setFrom(dayInputValue(daysBefore(now, days - 1)));
    setTo(todayKey);
    setPresetDays(days);
    setError("");
  }

  async function exportImage(share: boolean) {
    if (!report) {
      setError("Pick a start date on or before the end date.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const blob = await renderReport(report);
      const file = new File([blob], reportFileName(report), { type: "image/png" });

      // Inside the installed app, the system share sheet saves the PNG.
      if (await saveReportOnDevice(blob, file.name)) return;

      const browser = navigator as unknown as ShareCapable;
      const canShareFiles =
        typeof browser.share === "function" &&
        typeof browser.canShare === "function" &&
        browser.canShare({ files: [file] });

      if (share && canShareFiles && browser.share) {
        await browser.share({ files: [file], title: "Daily Habits report" });
      } else {
        downloadBlob(blob, file.name);
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not create the image.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open onClose={onClose} label="Export report" wide>
      <h3>Share your report</h3>
      <p className="sheet-sub">
        Pick the dates to include, then save the card as a PNG or share it straight
        away.
      </p>

      <div className="report-tools">
        <div className="field">
          <label htmlFor="report-from">From</label>
          <input
            id="report-from"
            className="date-input"
            type="date"
            max={todayKey}
            value={from}
            onChange={(event) => {
              setFrom(event.target.value);
              setPresetDays(null);
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="report-to">To</label>
          <input
            id="report-to"
            className="date-input"
            type="date"
            max={todayKey}
            value={to}
            onChange={(event) => {
              setTo(event.target.value);
              setPresetDays(null);
            }}
          />
        </div>
      </div>

      <div className="report-presets">
        {PRESETS.map((item) => (
          <button
            key={item.days}
            type="button"
            className={presetDays === item.days ? "is-active" : ""}
            aria-pressed={presetDays === item.days}
            onClick={() => preset(item.days)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {report ? (
        <div className="report-card">
          <div className="report-card-inner">
            <p className="report-title">Daily Habits report</p>
            <p className="report-name">{report.name}</p>
            <p className="report-range">{formatRange(report.from, report.to)}</p>

            <div className="report-average">
              <span className="report-avg-num">{report.habits.length ? `${report.average}%` : "–"}</span>
              <span className="report-avg-label">average across all habits</span>
            </div>

            {report.change !== null ? (
              <p className="report-delta">
                {report.change === 0
                  ? `Level with the previous ${report.days === 1 ? "day" : `${report.days} days`}`
                  : `${report.change > 0 ? "Up" : "Down"} ${Math.abs(report.change)} ${Math.abs(report.change) === 1 ? "point" : "points"} vs the previous ${report.days === 1 ? "day" : `${report.days} days`}`}
              </p>
            ) : null}

            <div className="report-habits">
              {report.habits.length === 0 ? (
                <p className="report-caption">No habits were tracked in this range.</p>
              ) : (
                report.habits.map((item) => (
                  <div key={item.habit.id} className="report-habit">
                    <div className="report-habit-head">
                      <span className="report-habit-name">
                        <span aria-hidden="true">{item.habit.emoji}</span> {item.habit.name}
                      </span>
                      <span className="report-habit-pct">{item.pct}%</span>
                    </div>
                    <span className="report-bar" aria-hidden="true">
                      <i style={{ width: `${item.pct}%` }} />
                    </span>
                    <p className="report-caption">
                      {item.strongDays} of {report.days} {report.days === 1 ? "day" : "days"} rated
                      Half or higher
                    </p>
                  </div>
                ))
              )}
            </div>

            <p className="report-foot">Made with Daily Habits</p>
          </div>
        </div>
      ) : (
        <p className="form-error" role="alert">
          Pick a start date on or before the end date.
        </p>
      )}

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="report-sheet-actions">
        <button
          type="button"
          className="btn primary"
          onClick={() => void exportImage(false)}
          disabled={busy || !report}
        >
          {busy ? "Creating…" : "Save image"}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => void exportImage(true)}
          disabled={busy || !report}
        >
          Share
        </button>
      </div>
    </Sheet>
  );
}
